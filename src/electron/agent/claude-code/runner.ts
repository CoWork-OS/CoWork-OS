/**
 * Runs one task's turns in the person's own installed Claude Code. It has the same shape as
 * AcpxRuntimeRunner, so the executor treats both alike, but no adapter sits in between: CoWork
 * starts the unmodified program, gives it the prompt on stdin, and answers its permission
 * requests over a loopback connection. docs/claude-code-runtime.md explains every flag.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  CLAUDE_CODE_MODEL_IDS,
  type ClaudeCodeAccess,
  type ClaudeCodeOptions,
} from "../../../shared/claude-code-runtime";
import {
  CLAUDE_CODE_EFFORTS,
  CLAUDE_CODE_MODELS,
  type RequestUserInputArgs,
  type Workspace,
} from "../../../shared/types";
import { AgentFileChanges } from "../../turn-changes/agent-file-changes";
import { createLogger } from "../../utils/logger";
import {
  recreateMissingTempWorkspaceDirectorySync,
  TEMP_FOLDER_LOST_MESSAGE,
  TEMP_FOLDER_LOST_NOTE,
} from "../../utils/temp-workspace";
import type { LLMImageContent } from "../llm/types";
import type { AcpxPromptResult } from "../AcpxRuntimeRunner";
import {
  APPROVAL_SERVER_NAME,
  APPROVAL_TOOL_NAME,
  startApprovalServer,
  type DecideRequest,
  type HookAnswer,
  type HookEvent,
} from "./approval-server";
import { buildClaudeEnvironment } from "./environment";
import { CommandOutputs } from "./command-outputs";
import { ClaudeCodeError, claudeCodeErrors } from "./errors";
import { knownWorkspaceRoots, locateClaude } from "./locate";
import {
  checkHardLimits,
  CLAUDE_CODE_PLAN_TOOLS,
  CLAUDE_CODE_REVIEW_TOOLS,
  CLAUDE_CODE_TOOLS,
  credentialStoreDenyRules,
  decidePermission,
  neutralizeMentions,
  type PermissionQuestion,
} from "./permission";
import {
  BackgroundGroups,
  redactForHistory,
  redactForLog,
  spawnClaude,
  stopClaude,
  stopCommand,
} from "./process";
import { ClaudeCodeProgress } from "./progress";
import { projectInstructionsMessage, readProjectInstructions } from "./project-instructions";
import { ClaudeCodeSettingsManager } from "./settings";
import { isSupportedVersion, readClaudeVersion } from "./status";
import {
  CLAUDE_CODE_STUDIO_TOOLS,
  allowedStudioTools,
  studioInputForHistory,
  studioToolOf,
  type StudioTurnTools,
} from "./studio-tools";
import { sharedCallForHistory } from "../shared-tools/history";
import type { SharedTurnTools } from "../shared-tools/turn-tools";
import { CLAUDE_CODE_SHARED_TOOLS, sharedToolOf } from "./shared-tools";
import { resolveInWorkspace, TurnFiles } from "./turn-files";
import { claudeCodeUsageLimits, type ClaudeCodeUsageLimits } from "./usage-limits";

const log = createLogger("ClaudeCodeRunner");

const STARTUP_TIMEOUT_MS = 90_000;
/** No output for this long, with no question open, means it hangs. */
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
/** A background command may be a long, silent job, or a server that nobody will stop. */
const BACKGROUND_IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/** After a background command ended, the model normally goes on at once. */
const GO_ON_WAIT_MS = 5_000;
/** How long a message sent during a turn may stay unread after the turn's answer. */
const UNREAD_WAIT_MS = 60_000;
const MAX_LINE_CHARS = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_STDERR_CHARS = 64 * 1024;
const MAX_EVENT_TEXT = 20_000;
/** The program drops a permission call after 5 silent minutes unless told otherwise. */
export const APPROVAL_WAIT_MS = 24 * 60 * 60 * 1000;

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isClaudeSessionId = (value: unknown): value is string =>
  typeof value === "string" && SESSION_ID.test(value);

/**
 * Settings that only add limits. They rank above the person's own settings, so an "always allow"
 * rule or a hook there cannot skip CoWork's question.
 */
export function buildClaudeSettings(): Record<string, unknown> {
  // Also used in Full access: there CoWork answers the question itself, after its hard limits.
  return {
    disableAllHooks: true,
    sandbox: { autoAllowBashIfSandboxed: false },
    // Otherwise recent models send no reasoning at all, only its end.
    showThinkingSummaries: true,
    permissions: {
      ask: CLAUDE_CODE_TOOLS.filter((tool) => tool !== "AskUserQuestion"),
      deny: credentialStoreDenyRules(),
      disableBypassPermissionsMode: "disable",
    },
  };
}

/**
 * Settings for Claude Code's auto mode, where it decides itself. An "ask" rule would send every
 * action back to the person, so CoWork's hard limits come first through a hook instead. A hook
 * that can't be reached blocks the action. This also lets the person's own hooks run, as they do
 * in a terminal; none of them can lift a refusal.
 */
export function buildAutoModeSettings(hook: {
  url: string;
  token: string;
}): Record<string, unknown> {
  const hooks = [
    {
      type: "http",
      url: hook.url,
      headers: { Authorization: `Bearer ${hook.token}` },
      timeout: 60,
      onFailure: "block",
    },
  ];
  return {
    disableAllHooks: false,
    sandbox: { autoAllowBashIfSandboxed: false },
    // Otherwise recent models send no reasoning at all, only its end.
    showThinkingSummaries: true,
    permissions: { deny: credentialStoreDenyRules(), disableBypassPermissionsMode: "disable" },
    hooks: { PreToolUse: [{ matcher: "*", hooks }], UserPromptSubmit: [{ hooks }] },
  };
}

const usesCloudProvider = (env: NodeJS.ProcessEnv): boolean =>
  Object.entries(env).some(
    ([name, value]) =>
      name.startsWith("CLAUDE_CODE_USE_") && !/^(?:|0|false|no|off)$/i.test(value ?? ""),
  );

/** The program assumes a terminal, where a finished file needs a command to copy and open it. */
const WINDOW_NOTE = [
  "The person reads this conversation in the CoWork OS desktop app, not in a terminal.",
  "Files you make in the working folder are listed under your answer and open from there with a click; a video that your answer names by its file name, or a picture you just made, is shown right there.",
  "So name the result and don't give commands to copy, open or play it, unless they ask for one.",
  "If the working folder is a temporary one, say so in one short sentence and offer to copy the result to a folder they choose.",
].join(" ");

/** Its plan mode asks for a plan file, which needs a tool that this turn doesn't have. */
const PLAN_NOTE =
  "The user asked for a plan first. No tool in this turn writes files, so don't keep a plan file: put the whole plan in your reply. They start the work with a button or tell you what to change, so don't ask whether to begin.";

const systemNote = (planning?: boolean): string =>
  planning ? `${WINDOW_NOTE}\n\n${PLAN_NOTE}` : WINDOW_NOTE;

/** The tools a turn is started with, before those CoWork adds. */
const ownTools = (turn: { review?: boolean; planning?: boolean }): readonly string[] =>
  turn.review
    ? CLAUDE_CODE_REVIEW_TOOLS
    : turn.planning
      ? CLAUDE_CODE_PLAN_TOOLS
      : CLAUDE_CODE_TOOLS;

export function buildClaudeArgs(input: {
  mcpConfigPath: string;
  /** Holds the window note and the project's instructions: they don't belong in the process list. */
  systemPromptPath?: string;
  /** Starts auto mode with this settings file, which holds the turn's token. */
  autoSettingsPath?: string;
  resume?: string;
  options?: ClaudeCodeOptions;
  /** Only reads: a second opinion. */
  review?: boolean;
  /** Only plans: its own plan mode, without the tools that change something. */
  planning?: boolean;
  /** Bedrock and the like name models their own way; Claude Code translates only the family. */
  cloud?: boolean;
  /** Tools CoWork offers and checks itself: the Studio's (`true`: all of them), or the shared ones. */
  studio?: boolean | ReadonlySet<string>;
}): string[] {
  // Saved tasks are read back unchecked, so only known names ever reach the command line.
  const model = CLAUDE_CODE_MODELS.find((name) => name === input.options?.model);
  const effort = CLAUDE_CODE_EFFORTS.find((name) => name === input.options?.effort);
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // Reports each message once it is read, so one sent during a turn is known to have arrived.
    "--replay-user-messages",
    "--permission-mode",
    input.planning ? "plan" : input.autoSettingsPath ? "auto" : "manual",
    "--setting-sources",
    "user",
    "--strict-mcp-config",
    "--mcp-config",
    input.mcpConfigPath,
    "--permission-prompt-tool",
    `mcp__${APPROVAL_SERVER_NAME}__${APPROVAL_TOOL_NAME}`,
    // It is about files the person opens, and a second opinion makes none.
    ...(input.review
      ? []
      : input.systemPromptPath
        ? ["--append-system-prompt-file", input.systemPromptPath]
        : ["--append-system-prompt", systemNote(input.planning)]),
    "--disable-slash-commands",
    "--no-chrome",
    "--tools",
    ownTools(input).join(","),
    // "--tools" names only the program's own tools; those of a connection are allowed by name.
    ...(input.studio && !input.review && !input.planning
      ? [
          "--allowedTools",
          [...(input.studio === true ? CLAUDE_CODE_STUDIO_TOOLS : input.studio)].join(","),
        ]
      : []),
    "--settings",
    input.autoSettingsPath ?? JSON.stringify(buildClaudeSettings()),
    ...(model ? ["--model", input.cloud ? model : CLAUDE_CODE_MODEL_IDS[model]] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(input.resume ? ["--resume", input.resume] : []),
  ];
}

type Message = Record<string, unknown>;
const isRecord = (value: unknown): value is Message =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * It reports the "manual" mode it was started with as "default". Auto mode falls back to that
 * one when it isn't available; the hook then asks the person for every action.
 */
const isExpectedMode = (mode: unknown, auto: boolean, planning: boolean): boolean =>
  planning ? mode === "plan" : mode === "default" || mode === "manual" || (auto && mode === "auto");

/** Why this start is unsafe, or null when every check CoWork relies on is in place. */
export function findUnsafeStart(
  init: Message,
  auto = false,
  review = false,
  /** Only for a turn that was given tools of CoWork's own. */
  studio: boolean | ReadonlySet<string> = false,
  planning = false,
): string | null {
  const servers = Array.isArray(init.mcp_servers) ? init.mcp_servers.filter(isRecord) : [];
  const ours = servers.find((server) => server.name === APPROVAL_SERVER_NAME);
  if (ours?.status !== "connected") return "the approval connection is missing";
  if (servers.length !== 1) return "another tool server is loaded";
  if (!isExpectedMode(init.permissionMode, auto, planning)) {
    return "the permission mode is different";
  }
  const allowed = new Set<string>(ownTools({ review, planning }));
  if (studio && !review && !planning)
    for (const name of studio === true ? CLAUDE_CODE_STUDIO_TOOLS : studio) allowed.add(name);
  if (!Array.isArray(init.tools) || init.tools.some((tool) => !allowed.has(String(tool)))) {
    return "unexpected tools are available";
  }
  if (!isSupportedVersion(text(init.claude_code_version))) return "the version is different";
  if (!isClaudeSessionId(init.session_id)) return "it reported no conversation id";
  return null;
}

/** Tool names and inputs as the native tools show them, so the timeline reads the same. */
function describeToolUse(
  name: string,
  input: Message,
  cwd: string,
): { tool: string; input: Message } {
  const cut = (value: unknown) => text(value).slice(0, MAX_EVENT_TEXT);
  switch (name) {
    case "Bash":
      return { tool: "run_command", input: { command: cut(input.command), cwd } };
    case "Read":
      return { tool: "read_file", input: { path: cut(input.file_path) } };
    case "Write":
      return {
        tool: "write_file",
        input: { path: cut(input.file_path), content: cut(input.content) },
      };
    case "Edit":
      return {
        tool: "edit_file",
        input: {
          file_path: cut(input.file_path),
          old_string: cut(input.old_string),
          new_string: cut(input.new_string),
        },
      };
    case "NotebookEdit":
      return { tool: "edit_file", input: { file_path: cut(input.notebook_path) } };
    case "Glob":
      return { tool: "glob", input: { pattern: cut(input.pattern), path: cut(input.path) } };
    case "Grep":
      return { tool: "grep", input: { pattern: cut(input.pattern), path: cut(input.path) } };
    case "WebFetch":
      return { tool: "web_fetch", input: { url: cut(input.url) } };
    case "WebSearch":
      return { tool: "web_search", input: { query: cut(input.query) } };
    default: {
      const studio = studioToolOf(name);
      if (studio) return { tool: studio, input: studioInputForHistory(input) };
      const shared = sharedToolOf(name);
      if (shared) return sharedCallForHistory(shared, input);
      return { tool: name.slice(0, 80), input: {} };
    }
  }
}

/** What a step's row names: the file it read, the page it fetched or the words it looked for. */
function whatItWasFor(call: { tool: string; input: Message }): Message {
  if (!["read_file", "web_fetch", "web_search", "grep", "glob"].includes(call.tool)) return {};
  return Object.fromEntries(
    Object.entries(call.input).map(([key, value]) => [key, redactForHistory(text(value), 2_000)]),
  );
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isRecord)
    .map((block) => (block.type === "text" ? text(block.text) : `[${text(block.type)}]`))
    .join("\n");
}

/** When a command last wrote to its output file. Nothing in it yet says nothing. */
function lastWrittenAt(file?: string): number | undefined {
  if (!file) return undefined;
  try {
    const stats = fsSync.statSync(file);
    return stats.size > 0 ? stats.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The end of a command's output, which can be very long. Read at once, because the program can
 * exit right after it says that the command ended.
 */
function readTail(file: string): string {
  let handle: number | undefined;
  try {
    handle = fsSync.openSync(file, "r");
    const { size } = fsSync.fstatSync(handle);
    const buffer = Buffer.alloc(Math.min(size, MAX_EVENT_TEXT));
    const read = fsSync.readSync(handle, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8", 0, read);
  } catch {
    return "";
  } finally {
    if (handle !== undefined) fsSync.closeSync(handle);
  }
}

export interface ClaudeCodeRunnerInput {
  taskId: string;
  /** Read again for every request, so a change of access counts at once. */
  getWorkspace: () => Workspace;
  /** What the task's access allows now. Throws when it no longer allows this runtime at all. */
  getAccess: () => ClaudeCodeAccess;
  delegated: boolean;
  /** A second opinion: started with reading tools only, and held to them like a delegated run. */
  review?: boolean;
  /** Whether the turn that starts now only plans. */
  isPlanning?: () => boolean;
  emitEvent: (type: string, payload: Record<string, unknown>) => void;
  /** In Full access the answer may come from CoWork's own rules, without a card. */
  ask: (
    question: PermissionQuestion,
    signal: AbortSignal,
    access: ClaudeCodeAccess,
  ) => Promise<boolean>;
  askQuestions: (
    args: RequestUserInputArgs,
    signal: AbortSignal,
  ) => Promise<Record<string, { optionLabel?: string; otherText?: string }> | null>;
  loadSessionId: () => string | undefined;
  saveSessionId: (sessionId: string) => void;
  /** The task's first message, repeated when an old conversation can't be continued. */
  originalPrompt: () => string;
  /** The running turn takes messages from now on. */
  onReady?: () => void;
  /** The model and effort the person chose, read again for every turn. */
  getOptions?: () => ClaudeCodeOptions | undefined;
  /** The messages a forked task was created with, which Claude Code has not seen; else "". */
  earlierHistory?: () => string;
  /** The Studio tools when the session is an agent of a film's crew; asked for every turn. */
  getStudio?: () => Promise<StudioTurnTools | null>;
  /** The person's connectors and skills, when they turned that on; asked for every turn. */
  getShared?: (turn: {
    oneAtATime: <T>(action: () => Promise<T>) => Promise<T>;
  }) => Promise<SharedTurnTools | null>;
  limits?: Pick<ClaudeCodeUsageLimits, "observe" | "refresh">;
  isEnabled?: () => boolean;
  env?: NodeJS.ProcessEnv;
  timeouts?: { startupMs?: number; idleMs?: number; backgroundIdleMs?: number };
}

/** Told once whether Claude Code read a message that was sent during a turn. */
export type OnMessageRead = (read: boolean) => void;

/** One line of input: what the person wrote and the pictures they attached. */
function userMessage(
  prompt: string,
  images: readonly LLMImageContent[],
  workspace: Workspace,
  uuid: string,
  review?: boolean,
): string {
  const content = [
    { type: "text", text: neutralizeMentions(prompt, workspace, review) },
    ...images.map((image) => ({
      type: "image",
      source: { type: "base64", media_type: image.mimeType, data: image.data },
    })),
  ];
  return `${JSON.stringify({ type: "user", uuid, message: { role: "user", content } })}\n`;
}

/** The file that a tool of Claude Code writes, or "". */
const fileWrittenBy = (tool: string, input: Record<string, unknown>): string =>
  tool === "Write" || tool === "Edit"
    ? text(input.file_path)
    : tool === "NotebookEdit"
      ? text(input.notebook_path)
      : "";

interface TurnOutcome {
  result: AcpxPromptResult;
  /** The saved conversation is gone from Claude Code's own storage. */
  missingSession?: boolean;
}

export class ClaudeCodeRunner {
  /** "stopped": the person stopped the turn after it was let through and before it began. */
  private admitted: "no" | "yes" | "stopped" = "no";
  /** Messages can be added to a running turn. */
  readonly takesMessages = true;
  private sessionId?: string;
  private active: {
    child?: ChildProcessWithoutNullStreams;
    abort: AbortController;
    /** Ends the command with this id, if it runs. */
    stopCommand?: (id: string, force?: boolean) => Promise<boolean>;
    /** Adds a message to the turn, while it still takes one. */
    addMessage?: (line: string, uuid: string, onRead: OnMessageRead) => boolean;
    /** It answered, and only its own background commands keep the turn open. */
    onlyWaits?: () => boolean;
  } | null = null;

  constructor(private readonly input: ClaudeCodeRunnerInput) {}

  /** Lets exactly one prompt() through. Call it only after admitClaudeCodeTurn has passed. */
  admitTurn(): void {
    this.admitted = "yes";
  }

  async createSession(): Promise<AcpxPromptResult> {
    return { assistantText: "" };
  }

  async ensureSession(): Promise<AcpxPromptResult> {
    return { assistantText: "" };
  }

  async cancel(): Promise<void> {
    const active = this.active;
    if (!active) {
      if (this.admitted === "yes") this.admitted = "stopped";
      return;
    }
    active.abort.abort();
    if (active.child) await stopClaude(active.child);
  }

  /** Ends one command of the running turn. Claude Code sees that it was stopped and goes on. */
  async stopCommand(id: string, force = false): Promise<boolean> {
    return (await this.active?.stopCommand?.(id, force)) ?? false;
  }

  /**
   * Adds a message to the running turn. Claude Code reads it when the current step ends, or at
   * once while it only waits for background commands. False when the turn takes no message now;
   * otherwise `onRead` tells whether it was read before the turn ended.
   */
  addMessage(prompt: string, images: readonly LLMImageContent[], onRead: OnMessageRead): boolean {
    const uuid = randomUUID();
    const line = userMessage(prompt, images, this.input.getWorkspace(), uuid, this.input.review);
    return this.active?.addMessage?.(line, uuid, onRead) ?? false;
  }

  /** Whether the turn has nothing left to do but wait for its background commands. */
  get onlyWaits(): boolean {
    return this.active?.onlyWaits?.() ?? false;
  }

  /** Ends a running turn. The conversation stays in Claude Code's own history for follow-ups. */
  async closeSession(): Promise<void> {
    await this.cancel();
  }

  /** Whether there is a conversation of its own to go on with. */
  hasConversation(): boolean {
    return isClaudeSessionId(this.sessionId ?? this.input.loadSessionId());
  }

  async prompt(prompt: string, images: readonly LLMImageContent[] = []): Promise<AcpxPromptResult> {
    const { admitted } = this;
    this.admitted = "no";
    if (admitted === "stopped") return { assistantText: "", stopReason: "cancelled" };
    if (admitted === "no") throw claudeCodeErrors.notPersonStarted();
    if (this.active) throw claudeCodeErrors.startup("another turn is still running.");
    const active: NonNullable<ClaudeCodeRunner["active"]> = { abort: new AbortController() };
    this.active = active;
    let finished = false;
    try {
      const saved = this.sessionId ?? this.input.loadSessionId();
      const resume = isClaudeSessionId(saved) ? saved : undefined;
      const history = resume ? "" : (this.input.earlierHistory?.() ?? "");
      if (history) {
        this.input.emitEvent("progress_update", {
          phase: "claude_code_runtime",
          message:
            "Claude Code starts a new conversation for this session. It gets the text of the earlier messages, but not what its tools returned.",
          state: "active",
        });
      }
      const { isTemp, path: folder } = this.input.getWorkspace();
      if (isTemp && recreateMissingTempWorkspaceDirectorySync(folder)) {
        this.input.emitEvent("progress_update", {
          phase: "claude_code_runtime",
          message: TEMP_FOLDER_LOST_MESSAGE,
          state: "active",
        });
        prompt = `${TEMP_FOLDER_LOST_NOTE}\n\n${prompt}`;
      }
      const first = history
        ? `This conversation continues from an earlier one. Its messages were:\n\n${history}\n\nThe user's new message is:\n\n${prompt}`
        : prompt;
      let outcome = await this.runTurn(first, images, resume, active, Boolean(history));
      if (outcome.missingSession && !active.abort.signal.aborted) {
        this.input.emitEvent("progress_update", {
          phase: "claude_code_runtime",
          message:
            "Claude Code no longer has the earlier conversation, so a new one was started. Your first message and this one are included.",
          state: "active",
        });
        const original = this.input.originalPrompt().trim();
        const restarted =
          original && original !== prompt.trim()
            ? `The earlier conversation is not available. The user's first message was:\n\n${original}\n\nTheir new message is:\n\n${prompt}`
            : prompt;
        outcome = await this.runTurn(restarted, images, undefined, active, true);
      }
      finished = outcome.result.stopReason !== "cancelled";
      return outcome.result;
    } finally {
      if (this.active === active) this.active = null;
      // At most one read after a turn; the limiter skips it when the last one is recent. The
      // person may have turned the runtime off during the turn; then nothing is started again.
      const enabled = this.input.isEnabled ?? (() => ClaudeCodeSettingsManager.isEnabled());
      if (finished && enabled()) {
        void (this.input.limits ?? claudeCodeUsageLimits).refresh("automatic").catch(() => {});
      }
    }
  }

  /** The Studio tools for this turn. Without an answer the turn still runs, and says so. */
  private async studioForTurn(planning: boolean): Promise<StudioTurnTools | "no answer" | null> {
    // A second opinion, a plan and a brief of another agent only read.
    if (this.input.review || this.input.delegated || planning) return null;
    try {
      return (await this.input.getStudio?.()) ?? null;
    } catch (error) {
      log.warn("Could not ask the Studio about this session:", error);
      this.input.emitEvent("progress_update", {
        phase: "claude_code_runtime",
        message: "The Studio did not answer, so Claude Code works without its tools this time.",
        state: "active",
      });
      return "no answer";
    }
  }

  private async runTurn(
    prompt: string,
    images: readonly LLMImageContent[],
    resume: string | undefined,
    active: NonNullable<ClaudeCodeRunner["active"]>,
    restoreContext: boolean,
  ): Promise<TurnOutcome> {
    const workspace = this.input.getWorkspace();
    // Cards of this turn are withdrawn when the turn ends for any reason.
    const turn = new AbortController();
    const stopTurn = () => turn.abort();
    active.abort.signal.addEventListener("abort", stopTurn, { once: true });
    if (active.abort.signal.aborted) turn.abort();
    const { signal } = turn;
    const source = this.input.env ?? process.env;
    const launcher = locateClaude({
      env: source,
      excludedRoots: [workspace.path, ...(await knownWorkspaceRoots())],
    });
    if (!launcher) throw claudeCodeErrors.notInstalled();
    const env = buildClaudeEnvironment(source, { binDir: launcher.binDir });
    const version = await readClaudeVersion(launcher, env);
    if (!isSupportedVersion(version)) throw claudeCodeErrors.version(version);

    let openRequests = 0;
    let touch = () => {};
    // CoWork shows one card at a time in a task.
    let queue: Promise<unknown> = Promise.resolve();
    const oneAtATime = <T>(action: () => Promise<T>): Promise<T> => {
      const next = queue.then(action, action);
      queue = next.catch(() => {});
      return next;
    };
    const allowedCalls = new Set<string>();
    const commandOutputs = new Set<string>();
    const changes = new AgentFileChanges(this.input.taskId);
    let onAllowed = (_id: string) => {};
    const allow = async (tool: string, input: Record<string, unknown>, id?: string) => {
      // Claude Code waits for the answer, so the file is still as it was.
      const file = fileWrittenBy(tool, input);
      if (file) {
        const target = resolveInWorkspace(this.input.getWorkspace().path, file);
        await changes.allowed(id || target, [target]);
      } else if (tool === "Bash") {
        await changes.allowedCommand(text(input.command), this.input.getWorkspace().path);
      }
      if (!id) return;
      allowedCalls.add(id);
      onAllowed(id);
    };
    const review = this.input.review === true;
    const planning = !review && this.input.isPlanning?.() === true;
    const readsOnly = this.input.delegated || review;
    // A brief from another agent keeps its own, narrower rules in every profile.
    const currentAccess = (): ClaudeCodeAccess => {
      const access = this.input.getAccess();
      // In plan mode Claude Code can't decide itself, so the person is asked what it may look at.
      return readsOnly || (planning && access === "auto") ? "ask" : access;
    };
    const auto = currentAccess() === "auto";
    const asked = await this.studioForTurn(planning);
    const studio = asked === "no answer" ? null : asked;
    if (restoreContext && studio?.briefing) {
      prompt = `Current Studio project context:\n${await studio.briefing()}\n\n${prompt}`;
    }
    // A crew works with the project's own tools only, also when the Studio could not say whether
    // this session is in one. What only reads gets none.
    const shared =
      asked || readsOnly || planning
        ? null
        : ((await this.input.getShared?.({ oneAtATime })) ?? null);
    const studioTools = studio
      ? allowedStudioTools(studio)
      : shared
        ? CLAUDE_CODE_SHARED_TOOLS
        : undefined;
    let hookSeen = false;
    const onHook = async (event: HookEvent): Promise<HookAnswer> => {
      hookSeen = true;
      if (event.event !== "PreToolUse") return { decision: null };
      const checked = await checkHardLimits(event.tool, event.input, {
        workspace: this.input.getWorkspace(),
        signal,
        studioTools,
      });
      if (checked.refusal !== null) return { decision: "deny", reason: checked.refusal };
      // The person changed the access during the turn, or auto mode is not running after all.
      if (currentAccess() !== "auto" || event.permissionMode !== "auto") {
        return { decision: "ask", reason: "The user decides this in CoWork OS." };
      }
      await allow(event.tool, checked.input, event.toolUseId);
      return { decision: null, updatedInput: checked.input };
    };
    const decide: DecideRequest = async ({ tool, input, toolUseId }) => {
      openRequests += 1;
      try {
        const access = currentAccess();
        // It was started without the others, so this only holds if a start let one through.
        if (planning && !ownTools({ planning }).includes(tool)) {
          return { behavior: "deny", message: "This turn only plans. The user starts the work." };
        }
        const decision = await decidePermission(tool, input, {
          workspace: this.input.getWorkspace(),
          delegated: readsOnly,
          unattended: access === "full",
          commandOutputs,
          studioTools,
          signal,
          ask: (question) =>
            oneAtATime(async () => !signal.aborted && this.input.ask(question, signal, access)),
          askQuestions: (args) =>
            oneAtATime(async () => (signal.aborted ? null : this.input.askQuestions(args, signal))),
        });
        // The person may have narrowed the access while the card was open.
        this.input.getAccess();
        if (decision.behavior === "allow") await allow(tool, decision.updatedInput, toolUseId);
        return decision;
      } finally {
        openRequests -= 1;
        touch();
      }
    };
    const callOffered = async <Tool extends string>(
      offered: {
        call(
          tool: Tool,
          input: unknown,
          signal: AbortSignal,
        ): Promise<{ ok: boolean; text: string }>;
      },
      tool: Tool,
      input: unknown,
      gone: AbortSignal,
    ) => {
      // While an agent waits for a message or an answer, its turn is not silent.
      openRequests += 1;
      try {
        // Throws when the person took the access away during the turn.
        this.input.getAccess();
        return await offered.call(tool, input, AbortSignal.any([gone, signal]));
      } catch (error) {
        if (!signal.aborted) log.warn(`${tool} failed:`, error);
        throw error;
      } finally {
        openRequests -= 1;
        touch();
      }
    };
    const server = await startApprovalServer(decide, {
      ...(auto ? { onHook } : {}),
      ...(studio
        ? { studio: { tools: studio.tools, call: (...call) => callOffered(studio, ...call) } }
        : {}),
      ...(shared ? { shared: { ...shared, call: (...call) => callOffered(shared, ...call) } } : {}),
    });

    let directory: string | undefined;
    try {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-claude-"));
      const mcpConfigPath = path.join(directory, "mcp.json");
      const config = {
        mcpServers: {
          [APPROVAL_SERVER_NAME]: {
            type: "http",
            url: server.url,
            headers: { Authorization: `Bearer ${server.token}` },
            timeout: APPROVAL_WAIT_MS,
          },
        },
      };
      await fs.writeFile(mcpConfigPath, JSON.stringify(config), { mode: 0o600, flag: "wx" });
      const autoSettingsPath = auto ? path.join(directory, "settings.json") : undefined;
      if (autoSettingsPath) {
        const settings = buildAutoModeSettings({ url: server.hookUrl, token: server.token });
        await fs.writeFile(autoSettingsPath, JSON.stringify(settings), { mode: 0o600, flag: "wx" });
      }
      // A second opinion judges one reply and gets nothing else.
      const instructions = review ? null : readProjectInstructions(workspace);
      const systemPromptPath = instructions ? path.join(directory, "instructions.md") : undefined;
      if (instructions && systemPromptPath) {
        const text = `${systemNote(planning)}\n\n${instructions.text}\n`;
        await fs.writeFile(systemPromptPath, text, { mode: 0o600, flag: "wx" });
      }
      if (signal.aborted) return { result: { assistantText: "", stopReason: "cancelled" } };
      if (instructions && !resume) {
        this.input.emitEvent("progress_update", {
          phase: "claude_code_runtime",
          message: projectInstructionsMessage(instructions),
          state: "active",
        });
        // That line goes when the turn ends. As files it read, they stay among its steps.
        for (const name of instructions.files) {
          const step = { tool: "read_file", toolUseId: randomUUID(), ownRow: true };
          const input = { path: path.join(workspace.path, name) };
          this.input.emitEvent("tool_call", { ...step, input });
          this.input.emitEvent("tool_result", {
            ...step,
            success: true,
            result: { output: "", ...whatItWasFor({ tool: step.tool, input }) },
          });
        }
      }

      const child = spawnClaude(
        launcher,
        buildClaudeArgs({
          mcpConfigPath,
          systemPromptPath,
          autoSettingsPath,
          review,
          planning,
          resume,
          options: this.input.getOptions?.(),
          cloud: usesCloudProvider(env),
          studio: studioTools ?? false,
        }),
        {
          cwd: workspace.path,
          env,
        },
      );
      active.child = child;
      const files = new TurnFiles(workspace.path, this.input.emitEvent);
      const promptId = randomUUID();
      const reading = this.readStream(child, {
        active,
        files,
        changes,
        commandOutputs,
        resume,
        cancelled: active.abort.signal,
        onExit: stopTurn,
        allowedCalls,
        onAllowed: (callback) => {
          onAllowed = callback;
        },
        auto,
        review,
        planning,
        studio: studioTools ?? false,
        checksMissing: () => auto && !hookSeen,
        promptId,
        hasOpenRequest: () => openRequests > 0,
        onTouch: (callback) => {
          touch = callback;
        },
      });
      // Stays open for messages the person adds; readStream closes it when the turn is done.
      child.stdin.write(userMessage(prompt, images, workspace, promptId, review));
      const outcome = await reading;
      const { result } = outcome;
      // Files that appear meanwhile are the work of somebody else.
      if (!review && !planning && !outcome.missingSession && !active.abort.signal.aborted) {
        const made = await files.finish(result.assistantText).catch((error: unknown) => {
          log.warn("Could not look for the files this turn made:", error);
          return [];
        });
        if (made.length > 0) result.changedPaths = [...(result.changedPaths ?? []), ...made];
      }
      return outcome;
    } finally {
      active.stopCommand = undefined;
      active.addMessage = undefined;
      stopTurn();
      await changes.settle();
      shared?.end();
      active.abort.signal.removeEventListener("abort", stopTurn);
      await server.close();
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  private readStream(
    child: ChildProcessWithoutNullStreams,
    options: {
      active: NonNullable<ClaudeCodeRunner["active"]>;
      files: TurnFiles;
      changes: AgentFileChanges;
      /** Filled with the files that hold the output of background commands. */
      commandOutputs: Set<string>;
      resume?: string;
      cancelled: AbortSignal;
      onExit: () => void;
      allowedCalls: ReadonlySet<string>;
      onAllowed: (callback: (id: string) => void) => void;
      auto: boolean;
      review: boolean;
      planning: boolean;
      studio: boolean | ReadonlySet<string>;
      /** The hook reports before the first model call, so it is in place or the turn ends. */
      checksMissing: () => boolean;
      /** The id of the message that started the turn. */
      promptId: string;
      hasOpenRequest: () => boolean;
      onTouch: (callback: () => void) => void;
    },
  ): Promise<TurnOutcome> {
    const { emitEvent } = this.input;
    const limits = this.input.limits ?? claudeCodeUsageLimits;
    const cwd = this.input.getWorkspace().path;
    let started = false;
    let signedOut = false;
    let lastText = "";
    let apiError = "";
    let result: Message | undefined;
    let stderr = "";
    let failure: Error | undefined;
    let limitResetsAt: number | undefined;
    let limitRejected = false;
    const progress = new ClaudeCodeProgress((payload) => {
      if (!failure && !options.cancelled.aborted) emitEvent("llm_streaming", payload);
    });
    let received = 0;
    const calls = new Map<
      string,
      {
        tool: string;
        name?: string;
        description?: string;
        path?: string;
        isNew?: boolean;
        input: Message;
      }
    >();
    const changedPaths = new Set<string>();
    const commands = new CommandOutputs((payload) => {
      options.files.command(payload);
      emitEvent("command_output", payload);
    });
    const stopOne = async (id: string, force = false) => {
      const command = commands.commandOf(id);
      if (!child.pid || command === undefined) return false;
      return stopCommand(child.pid, command, force, undefined, commands.othersThan(id));
    };
    options.active.stopCommand = stopOne;
    // The program ends once its input is closed and its work is done.
    // After a restart it may first end a short turn about a command that was cut off. The turn is
    // not done before it has read the message that started it.
    const unread = new Map<string, OnMessageRead>([[options.promptId, () => {}]]);
    let answered = false;
    let inputOpen = true;
    let inputTimer: NodeJS.Timeout | undefined;
    const closeInput = () => {
      clearTimeout(inputTimer);
      if (!inputOpen) return;
      inputOpen = false;
      child.stdin.end();
    };
    const closeInputWhenDone = (goesOn = false) => {
      clearTimeout(inputTimer);
      if (!answered || background.size > 0) return;
      if (unread.size > 0) inputTimer = setTimeout(closeInput, UNREAD_WAIT_MS);
      else if (goesOn) inputTimer = setTimeout(closeInput, GO_ON_WAIT_MS);
      else closeInput();
    };
    options.active.addMessage = (line, uuid, onRead) => {
      if (!started || !inputOpen || failure || options.cancelled.aborted) return false;
      unread.set(uuid, onRead);
      child.stdin.write(line);
      return true;
    };
    // Commands that go on while Claude Code does something else, by the id of their call.
    const background = new Map<string, { name: string; outputFile?: string }>();
    options.active.onlyWaits = () => answered && background.size > 0 && unread.size === 0;
    const groups = new BackgroundGroups();
    // The permission and the call itself arrive over two channels, in either order.
    const startCommand = (id: string) => {
      const call = calls.get(id);
      if (call?.tool !== "run_command" || !options.allowedCalls.has(id)) return;
      commands.start(id, text(call.input.command), cwd, call.description);
    };
    options.onAllowed(startCommand);

    const fail = (error: Error) => {
      if (failure) return;
      failure = error;
      void stopClaude(child);
    };

    const onInit = (message: Message) => {
      const { auto, review, studio, planning } = options;
      const problem = findUnsafeStart(message, auto, review, studio, planning);
      if (problem) return fail(claudeCodeErrors.unsafeStart(problem));
      if (started) return;
      started = true;
      this.sessionId = message.session_id as string;
      this.input.saveSessionId(this.sessionId);
      this.input.onReady?.();
    };

    const onAssistant = (message: Message) => {
      const body = isRecord(message.message) ? message.message : {};
      const blocks = Array.isArray(body.content) ? body.content.filter(isRecord) : [];
      const error = text(message.error);
      // Messages of a nested agent; none is available, so there is nothing to show.
      if (message.parent_tool_use_id) return;
      // It went on after an earlier problem, so that one no longer decides how the turn ended.
      if (!error && blocks.length > 0) {
        apiError = "";
        signedOut = false;
      }
      for (const block of blocks) {
        if (block.type === "text" && text(block.text).trim()) {
          if (error) {
            apiError = text(block.text).trim();
            if (/^Not logged in\b/i.test(apiError)) signedOut = true;
            continue;
          }
          lastText = text(block.text).trim();
          emitEvent("assistant_message", { message: lastText });
        } else if (block.type === "tool_use" && text(block.id)) {
          const name = text(block.name);
          const input = isRecord(block.input) ? block.input : {};
          const shown = describeToolUse(name, input, cwd);
          const file = fileWrittenBy(name, input);
          calls.set(text(block.id), {
            ...shown,
            name: text(input.description).trim() || text(input.command),
            description: redactForHistory(
              text(input.description).split(/\s+/).join(" ").trim(),
              200,
            ),
            ...(file ? { path: file, isNew: name === "Write" && !options.files.exists(file) } : {}),
          });
          emitEvent("tool_call", {
            ...shown,
            toolUseId: text(block.id),
            // A command and a changed file have rows of their own.
            ...(shown.tool === "run_command" || file ? {} : { ownRow: true }),
          });
          startCommand(text(block.id));
        } else if (block.type === "thinking") {
          emitEvent("progress_update", {
            phase: "claude_code_runtime",
            message: "Thinking",
            state: "active",
          });
        }
      }
      if (error === "authentication_failed" || error === "oauth_org_not_allowed") signedOut = true;
    };

    const onUser = (message: Message) => {
      const body = isRecord(message.message) ? message.message : {};
      if (!Array.isArray(body.content)) return;
      for (const block of body.content.filter(isRecord)) {
        const call = calls.get(text(block.tool_use_id));
        if (block.type !== "tool_result" || !call) continue;
        calls.delete(text(block.tool_use_id));
        const output = redactForHistory(toolResultText(block.content), MAX_EVENT_TEXT);
        const success = block.is_error !== true;
        const id = text(block.tool_use_id);
        const waitedFor = background.get(id);
        if (waitedFor) {
          // The program's own words, not the command's: this result has no command output in it.
          const file = /Output is being written to: (\S.*?\.output)\b/.exec(output)?.[1];
          if (file) {
            options.commandOutputs.add(file);
            waitedFor.outputFile = file;
          }
          commands.start(id, text(call.input.command), cwd, call.description);
        } else if (call.tool === "run_command") {
          // It ran, so it is shown, even if its permission was never seen here.
          if (success) commands.start(id, text(call.input.command), cwd, call.description);
          commands.finish(id, output, success);
        }
        const image = Array.isArray(block.content)
          ? block.content.find((part) => isRecord(part) && part.type === "image")
          : undefined;
        const imageSource = isRecord(image?.source) ? image.source : {};
        const picture =
          image && call.tool === "read_file"
            ? options.files.lookedAt(text(call.input.path), {
                mediaType: text(imageSource.media_type),
                data: text(imageSource.data),
              })
            : undefined;
        emitEvent("tool_result", {
          tool: call.tool,
          toolUseId: id,
          ...(call.tool === "run_command" || (call.path && success) ? {} : { ownRow: true }),
          success,
          ...picture,
          ...(success ? { result: { output, ...whatItWasFor(call) } } : { error: output }),
        });
        options.changes.finished(id, success);
        // Only a change the person allowed, and that worked, counts.
        if (call.path && success && options.allowedCalls.has(id)) {
          changedPaths.add(path.resolve(cwd, call.path));
          options.files.changed(call.path, call.isNew === true);
        }
      }
    };

    const onBackgroundTask = async (message: Message) => {
      const id = text(message.tool_use_id);
      if (message.subtype === "task_started") {
        const call = calls.get(id);
        if (message.is_backgrounded !== true || call?.tool !== "run_command") return;
        background.set(id, { name: call.name ?? "" });
        if (child.pid) await groups.remember(child.pid);
        return;
      }
      if (message.subtype !== "task_notification" || !background.delete(id)) return;
      closeInputWhenDone(true);
      const file = text(message.output_file);
      const output = options.commandOutputs.has(file) ? readTail(file) : "";
      const success = message.status === "completed";
      const summary = text(message.summary);
      const code = /exit code \d+/i.exec(summary)?.[0];
      commands.finish(
        id,
        redactForHistory(success || !code ? output : `${output}\n${code}`, MAX_EVENT_TEXT),
        success,
      );
    };

    const onLine = (line: string) => {
      if (!line.trim() || failure) return;
      let message: Message;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!isRecord(parsed)) return;
        message = parsed;
      } catch {
        return;
      }
      if (message.type === "system") {
        if (message.subtype === "init") {
          // Again when a background command ended or a message came in: the model goes on.
          answered = false;
          if (unread.has(options.promptId)) result = undefined;
          clearTimeout(inputTimer);
          if (started) progress.waiting();
          return onInit(message);
        }
        void onBackgroundTask(message).catch((error: unknown) =>
          log.warn("Could not follow a background command:", error),
        );
        const mode = message.permissionMode;
        if (mode !== undefined && !isExpectedMode(mode, options.auto, options.planning)) {
          return fail(claudeCodeErrors.unsafeStart("the permission mode changed"));
        }
        return;
      }
      if (message.type === "result") {
        result = message;
        answered = true;
        closeInputWhenDone();
        if (background.size > 0) {
          progress.waitingForCommands(
            [...background.values()].map((command) => ({
              name: command.name,
              lastOutputAt: () => lastWrittenAt(command.outputFile),
            })),
          );
        } else progress.clear();
        return;
      }
      if (message.type === "stream_event") {
        // Pieces of a message that follows in full: shown, never acted on, and not counted twice.
        received -= line.length;
        if (started && !options.checksMissing() && !message.parent_tool_use_id) {
          progress.observe(message.event, calls.size > 0);
        }
        return;
      }
      if (message.type === "rate_limit_event") {
        const notice = limits.observe(message.rate_limit_info);
        if (notice) {
          limitRejected = notice.status === "rejected" && !notice.usingExtraUsage;
          limitResetsAt = notice.resetsAt;
        }
        return;
      }
      if (message.type !== "assistant" && message.type !== "user") return;
      if (message.type === "user" && message.isReplay === true) {
        const onRead = unread.get(text(message.uuid));
        unread.delete(text(message.uuid));
        onRead?.(true);
        return;
      }
      // Nothing may happen in the conversation before the checks have been seen in place.
      if (!started) return fail(claudeCodeErrors.unsafeStart("it began without reporting them"));
      if (options.checksMissing()) {
        return fail(claudeCodeErrors.unsafeStart("CoWork OS's own checks are not running"));
      }
      progress.clear();
      if (message.type === "assistant") onAssistant(message);
      else onUser(message);
      // While a tool runs, its own row shows it. Otherwise the model has the turn.
      if (calls.size === 0) progress.waiting();
    };

    return new Promise<TurnOutcome>((resolve, reject) => {
      const startupTimer = setTimeout(() => {
        if (!started) fail(claudeCodeErrors.startup("it did not answer in time."));
      }, this.input.timeouts?.startupMs ?? STARTUP_TIMEOUT_MS);
      let idleTimer: NodeJS.Timeout | undefined;
      const idleMs = this.input.timeouts?.idleMs ?? IDLE_TIMEOUT_MS;
      const backgroundIdleMs = this.input.timeouts?.backgroundIdleMs ?? BACKGROUND_IDLE_TIMEOUT_MS;
      let lastActive = Date.now();
      const watch = (wait: number) => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(checkIdle, wait);
      };
      const touch = () => {
        lastActive = Date.now();
        watch(idleMs);
      };
      const checkIdle = () => {
        if (options.hasOpenRequest()) return touch();
        if (background.size === 0 || !child.pid) return fail(claudeCodeErrors.timeout());
        const left = lastActive + backgroundIdleMs - Date.now();
        if (left > 0) return watch(left);
        // The answer may already be there, so only what it waits for is ended.
        for (const id of background.keys()) {
          void stopOne(id).then((stopped) => {
            if (!stopped) fail(claudeCodeErrors.timeout());
          });
        }
        touch();
      };
      options.onTouch(touch);
      touch();

      const decoder = new StringDecoder("utf8");
      let buffer = "";
      child.stdout.on("data", (chunk: Buffer) => {
        // A sign of life every half minute says nothing about progress.
        if (!/^\{"type":"keep_alive"[^\n]*\}\n$/.test(chunk.toString("utf8", 0, 200))) touch();
        received += chunk.length;
        const pieces = decoder.write(chunk).split("\n");
        for (const [index, piece] of pieces.entries()) {
          buffer += piece;
          if (buffer.length > MAX_LINE_CHARS || received > MAX_TOTAL_BYTES) {
            buffer = "";
            return fail(
              new ClaudeCodeError(
                "crashed",
                "Claude Code sent more output than CoWork OS accepts, so CoWork OS ended it.",
              ),
            );
          }
          if (index < pieces.length - 1) {
            const line = buffer;
            buffer = "";
            onLine(line);
          }
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-MAX_STDERR_CHARS);
      });
      let settled = false;
      const settle = (action: () => void) => {
        if (settled) return;
        settled = true;
        options.onExit();
        progress.clear();
        options.onAllowed(() => {});
        commands.stop();
        void groups.end();
        inputOpen = false;
        clearTimeout(inputTimer);
        for (const onRead of unread.values()) onRead(false);
        unread.clear();
        clearTimeout(startupTimer);
        clearTimeout(idleTimer);
        options.onTouch(() => {});
        action();
      };
      child.once("error", (error: NodeJS.ErrnoException) =>
        settle(() => {
          log.warn(`Claude Code could not be started (${error.code ?? "unknown"}).`);
          reject(claudeCodeErrors.startup("the program could not be run."));
        }),
      );
      child.once("close", (code) =>
        settle(() => {
          if (buffer) onLine(buffer);
          if (stderr.trim()) log.warn(`Claude Code (exit ${code}): ${redactForLog(stderr)}`);
          if (options.cancelled.aborted) {
            return resolve({ result: { assistantText: lastText, stopReason: "cancelled" } });
          }
          if (failure) return reject(failure);
          if (
            !started &&
            options.resume &&
            /No conversation found with session ID/i.test(
              `${stderr}\n${JSON.stringify(result?.errors ?? "")}`,
            )
          ) {
            return resolve({ result: { assistantText: "" }, missingSession: true });
          }
          const errored =
            !result ||
            result.is_error === true ||
            Boolean(apiError) ||
            (result.terminal_reason !== undefined && result.terminal_reason === "api_error");
          if (errored && signedOut) return reject(claudeCodeErrors.signedOut());
          if (errored && limitRejected) return reject(claudeCodeErrors.limitReached(limitResetsAt));
          if (!started) return reject(claudeCodeErrors.startup("it ended before it was ready."));
          if (!result) return reject(claudeCodeErrors.crashed());
          const reported = text(result.stop_reason);
          const stopReason =
            result.subtype === "error_max_turns"
              ? "max_turn_requests"
              : reported === "refusal" || reported === "max_tokens"
                ? reported
                : "end_turn";
          if (errored && stopReason !== "max_turn_requests") {
            const detail = apiError || text(result.result) || "it gave no reason.";
            return reject(claudeCodeErrors.api(redactForLog(detail, 500)));
          }
          resolve({
            result: {
              assistantText: text(result.result).trim() || lastText,
              stopReason,
              sessionId: this.sessionId,
              ...(changedPaths.size > 0 ? { changedPaths: [...changedPaths] } : {}),
            },
          });
        }),
      );
    });
  }
}
