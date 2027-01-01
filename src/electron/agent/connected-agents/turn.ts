/** Turns what an agent reports during one turn into the events of the conversation. */
import { AcpxChangedPathTracker } from "../AcpxRuntimeRunner";
import { CommandOutputs } from "../claude-code/command-outputs";
import { redactForHistory } from "../claude-code/process";
import { ClaudeCodeProgress } from "../claude-code/progress";
import { resolveInWorkspace, TurnFiles } from "../claude-code/turn-files";
import { studioInputForHistory } from "../claude-code/studio-tools";
import { sharedCallForHistory } from "../shared-tools/history";
import type { AgentFileChanges } from "../../turn-changes/agent-file-changes";
import { isStudioToolName, studioToolsFor, type StudioToolName } from "../../studio/tools";
import type { AgentConnection } from "./connection";
import { isServerToolCall } from "./permission";
import { isRecord, text } from "./rpc";
import { sharedInputOf, sharedToolCallOf } from "./shared-tools";
import {
  changesFiles,
  describeToolCall,
  mergeUpdate,
  readToolCall,
  type AgentToolCall,
} from "./tool-calls";

const MAX_EVENT_TEXT = 20_000;
const MAX_MESSAGE_CHARS = 1_000_000;

interface KnownCall {
  update: Record<string, unknown>;
  announced?: { tool: string; input: Record<string, unknown> };
  /** Files that were not there before. */
  fresh: Set<string>;
  done: boolean;
}

export class AgentTurn {
  readonly commands: CommandOutputs;
  private readonly files: TurnFiles;
  private readonly progress: ClaudeCodeProgress;
  private readonly calls = new Map<string, KnownCall>();
  private readonly changed = new AcpxChangedPathTracker();
  private readonly changedPaths = new Set<string>();
  /** The files of each action, by full path, and whether they were there when first named. */
  private readonly before = new Map<string, Map<string, boolean>>();
  /** The files that an allowed request named. */
  private readonly asked = new Map<string, string[]>();
  private kind: "text" | "thinking" | undefined;
  private messageId = "";
  private message = "";
  private lastText = "";
  /** How full the conversation is, as the agent last said. */
  private size: { promptTokens: number; windowTokens: number } | undefined;
  private ended = false;

  constructor(
    private readonly cwd: string,
    private readonly emit: (type: string, payload: Record<string, unknown>) => void,
    /** Names of the servers CoWork offered: the Studio's, or the person's connectors and skills. */
    private readonly offered: Partial<
      Pick<AgentConnection, "sharedServer" | "studioServer" | "studioKind">
    > = {},
    private readonly changes?: AgentFileChanges,
  ) {
    this.files = new TurnFiles(cwd, emit);
    this.commands = new CommandOutputs((payload) => {
      this.files.command(payload);
      emit("command_output", payload);
    });
    this.progress = new ClaudeCodeProgress((payload) => {
      if (!this.ended) emit("llm_streaming", payload);
    });
    this.progress.waiting();
  }

  observe(update: Record<string, unknown>): void {
    if (this.ended) return;
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        return this.write("text", update);
      case "agent_thought_chunk":
        return this.write("thinking", update);
      case "tool_call":
      case "tool_call_update":
        return this.onToolCall(update);
      case "usage_update": {
        const [promptTokens, windowTokens] = [Number(update.used), Number(update.size)];
        if (promptTokens > 0 && windowTokens > 0) this.size = { promptTokens, windowTokens };
      }
    }
  }

  /** The person's message was read in the middle of the turn. What was said before stays before it. */
  messageRead(): void {
    if (!this.ended) this.flush();
  }

  /** The size of the conversation after this turn, for the meter in the composer. */
  takeSize(): { promptTokens: number; windowTokens: number } | undefined {
    const { size } = this;
    this.size = undefined;
    return size;
  }

  /** What is known about the action a permission request is for. */
  describe(toolCall: unknown): AgentToolCall {
    const update = isRecord(toolCall) ? toolCall : {};
    return readToolCall(mergeUpdate(this.calls.get(text(update.toolCallId))?.update, update));
  }

  /**
   * An action got its yes and the agent waits for it: the last moment to see the files as they
   * were. A patch of OpenCode names its files only here.
   */
  async allowed(toolCall: unknown): Promise<void> {
    const call = this.describe(toolCall);
    if (!changesFiles(call)) return;
    const files = this.look(call);
    this.asked.set(call.id, files);
    await this.changes?.allowed(call.id, files);
  }

  /** An action got a no, so later changes of its files are not its own. */
  refused(toolCall: unknown): void {
    this.changes?.refused(this.describe(toolCall).id);
  }

  /** The action's files by full path. */
  private look(call: AgentToolCall): string[] {
    const before = this.before.get(call.id) ?? new Map<string, boolean>();
    this.before.set(call.id, before);
    const files = [...new Set(call.paths.map((file) => resolveInWorkspace(this.cwd, file)))];
    for (const file of files) if (!before.has(file)) before.set(file, this.files.exists(file));
    return files;
  }

  private write(kind: "text" | "thinking", update: Record<string, unknown>): void {
    const piece = isRecord(update.content) ? text(update.content.text) : "";
    if (!piece) return;
    const messageId = text(update.messageId);
    if (this.kind !== kind || messageId !== this.messageId) {
      this.flush();
      this.kind = kind;
      this.messageId = messageId;
      this.progress.observe({ type: "content_block_start", content_block: { type: kind } });
    }
    if (kind === "text" && this.message.length < MAX_MESSAGE_CHARS) this.message += piece;
    this.progress.observe({ type: "content_block_delta", delta: { text: piece } });
  }

  /** The message is complete: something else began, or the turn ended. */
  private flush(): void {
    const message = this.message.trim();
    this.message = "";
    this.kind = undefined;
    if (!message) return;
    this.progress.clear();
    this.lastText = message;
    this.emit("assistant_message", { message });
  }

  private onToolCall(update: Record<string, unknown>): void {
    const id = text(update.toolCallId);
    if (!id) return;
    this.flush();
    const known: KnownCall = this.calls.get(id) ?? { update: {}, fresh: new Set(), done: false };
    this.calls.set(id, known);
    if (known.done) return;
    known.update = mergeUpdate(known.update, update);
    this.changed.observe(update);
    const read = readToolCall(known.update);
    const studio = this.studioToolOf(read);
    // The command of a Studio job runs on the job's machine, not in this session.
    const call = studio ? { ...read, command: "" } : read;
    const finished = call.status === "completed" || call.status === "failed";
    if (changesFiles(call)) this.changes?.reported(id, this.look(call));
    if (!known.announced && (finished || isReady(call))) this.announce(known, call, studio);
    if (finished) this.finishCall(known, call);
    if ([...this.calls.values()].every((entry) => entry.done)) this.progress.waiting();
    else this.progress.clear();
  }

  /** The Studio tool a report is about, or undefined for anything else. */
  private studioToolOf(call: AgentToolCall): StudioToolName | undefined {
    const { studioServer, studioKind } = this.offered;
    return studioServer
      ? isServerToolCall(call, studioServer, studioToolsFor(studioKind))
      : undefined;
  }

  private announce(known: KnownCall, call: AgentToolCall, studio?: StudioToolName): void {
    for (const { path: file, before } of call.changes) {
      if (before === undefined) known.fresh.add(file);
    }
    if (changesFiles(call) && call.status !== "completed") {
      for (const file of call.paths) if (!this.files.exists(file)) known.fresh.add(file);
    }
    const { sharedServer } = this.offered;
    const shared = sharedServer && sharedToolCallOf(call, sharedServer);
    known.announced = studio
      ? // By the tool's own name, which the session and the crew page know, not the server's random one.
        { tool: studio, input: studioInputForHistory(sharedInputOf(call)) }
      : shared
        ? sharedCallForHistory(shared, sharedInputOf(call))
        : describeToolCall(call, this.cwd, known.fresh.has(call.paths[0]));
    this.emit("tool_call", {
      ...known.announced,
      toolUseId: call.id,
      // A command and a changed file have rows of their own.
      ...(call.command || changesFiles(call) ? {} : { ownRow: true }),
    });
    if (call.command) this.commands.start(call.id, call.command, this.cwd);
  }

  private finishCall(known: KnownCall, call: AgentToolCall): void {
    known.done = true;
    const failedCommand = Boolean(call.exitCode);
    const success = call.status === "completed" && !failedCommand;
    const output = redactForHistory(call.output, MAX_EVENT_TEXT);
    const tool = known.announced?.tool ?? call.kind;
    if (call.command) {
      // It may have named its command only now.
      this.commands.start(call.id, call.command, this.cwd);
      const code = failedCommand ? `\nexit code ${call.exitCode}` : "";
      this.commands.finish(call.id, `${output}${code}`, success);
    }
    const files = changesFiles(call);
    const targets = files
      ? [...new Set([...this.look(call), ...(this.asked.get(call.id) ?? [])])]
      : [];
    this.changes?.finished(call.id, success, targets);
    this.emit("tool_result", {
      tool,
      toolUseId: call.id,
      ...(call.command || (files && success) ? {} : { ownRow: true }),
      success,
      ...(success
        ? {
            result: {
              output,
              ...(files || call.command || isStudioToolName(tool) ? {} : subjectOf(known)),
            },
          }
        : { error: output || "The action did not work." }),
    });
    if (!files || !success) return;
    for (const { path: file, before } of call.changes) {
      if (before === undefined) known.fresh.add(file);
    }
    const fresh = new Set([...known.fresh].map((file) => resolveInWorkspace(this.cwd, file)));
    for (const target of targets) {
      const wasThere = this.before.get(call.id)?.get(target) === true;
      if (this.files.exists(target)) {
        this.changedPaths.add(target);
        this.files.changed(target, fresh.has(target) || !wasThere);
      } else if (wasThere) {
        this.files.deleted(target); // Or moved away.
      }
    }
  }

  /** The turn is over; reports what it said last and which files it made or changed. */
  async finish(cancelled: boolean): Promise<{ assistantText: string; changedPaths: string[] }> {
    this.stop();
    const made = cancelled ? [] : await this.files.finish(this.lastText).catch(() => []);
    const reported = this.changed.changedPaths().map((file) => resolveInWorkspace(this.cwd, file));
    return {
      assistantText: this.lastText,
      changedPaths: [...new Set([...this.changedPaths, ...reported, ...made])],
    };
  }

  /** Also after a crash, so what the agent said until then stays in the conversation. */
  stop(): void {
    if (!this.ended) this.flush();
    this.ended = true;
    this.progress.clear();
    this.commands.stop();
  }
}

/** The first report often comes before the agent knows the input, such as a command's text. */
const isReady = (call: AgentToolCall): boolean =>
  call.kind === "execute"
    ? Boolean(call.command)
    : call.status === "in_progress" || Boolean(call.url || call.query || call.paths.length > 0);

/** What a step's row names: the file it read, the page it fetched or the words it looked for. */
const subjectOf = ({ announced }: KnownCall): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(announced?.input ?? {}).map(([key, value]) => [
      key,
      redactForHistory(text(value), 2_000),
    ]),
  );
