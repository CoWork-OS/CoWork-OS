/**
 * Decides each permission request Claude Code sends. Reading in the workspace is the only thing
 * allowed without asking; hard limits are refused without asking; everything else goes to `ask`,
 * which is one card for one action unless the person chose Full access. Unknown tools are
 * refused. In Claude Code's auto mode only the hard limits are applied here (checkHardLimits).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ApprovalType, RequestUserInputArgs, Workspace } from "../../../shared/types";
import { MAX_APPROVAL_PREVIEW_LENGTH } from "../../../shared/approval-draft-presentation";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { HOME_CREDENTIAL_STORE_PATHS } from "../../security/credential-store-paths";
import { isPathInside } from "../../utils/path-containment";
import { markLines } from "../approval-file-changes";

/** The only tools the program is started with. Everything else is left out of the run. */
export const CLAUDE_CODE_TOOLS = [
  "AskUserQuestion",
  "Bash",
  "Edit",
  "Glob",
  "Grep",
  "NotebookEdit",
  "Read",
  "WebFetch",
  "WebSearch",
  "Write",
] as const;

/** All that a second opinion is started with. */
export const CLAUDE_CODE_REVIEW_TOOLS = ["Glob", "Grep", "Read"] as const;

export type PermissionDecision =
  | { behavior: "allow"; updatedInput: Record<string, unknown> }
  | { behavior: "deny"; message: string };

export interface PermissionQuestion {
  type: ApprovalType;
  description: string;
  details: Record<string, unknown>;
}

export interface PermissionDeps {
  workspace: Workspace;
  /** A child another agent started: its brief was approved, further requests are refused. */
  delegated: boolean;
  /** Nobody reads this request, so it need not fit on a card. */
  unattended?: boolean;
  signal: AbortSignal;
  /** Where the program keeps the output of this turn's background commands. */
  commandOutputs?: ReadonlySet<string>;
  /** Full names of the Studio tools, only in a turn of an agent in a film's crew. */
  studioTools?: ReadonlySet<string>;
  /** One card for one action. Anything but a clear yes is false. */
  ask: (question: PermissionQuestion) => Promise<boolean>;
  /** Null when the person dismissed the question. */
  askQuestions: (
    args: RequestUserInputArgs,
  ) => Promise<Record<string, { optionLabel?: string; otherText?: string }> | null>;
}

const NOT_APPROVED =
  "This was not approved. Don't try another way to do the same thing; continue without it or explain what you need.";
const NOBODY_ANSWERED =
  "The user is away and did not answer, so this was not done. Don't try another way to do the same thing. Go on with everything that doesn't need it, without deleting files, and say at the end what you left out.";
const DELEGATED =
  "This run may only read files in the workspace. Report what you would change in your reply instead.";
const ASK_IN_REPLY =
  "Ask this in your reply as plain text and end your turn; the user will answer.";

/** Thrown by `ask` when the time to answer ran out, so Claude Code can be told to go on. */
export class NobodyAnswered extends Error {}

/** Outside the workspace is a question for `ask`, not a refusal. Hard limits still refuse. */
const ASKED_FOR = { externalApprovalGranted: true } as const;

const deny = (message: string): PermissionDecision => ({ behavior: "deny", message });
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function pathRefusal(target: string, reason: string): PermissionDecision {
  return deny(
    `CoWork OS does not allow access to ${target} (${reason.replace(/_/g, " ")}). This can't be approved.`,
  );
}

/** The first credential store a search starting at `root` would walk into. */
export function credentialStoreUnder(root: string): string | undefined {
  const home = os.homedir();
  return HOME_CREDENTIAL_STORE_PATHS.map((relative) => path.join(home, relative)).find(
    (store) => isPathInside(root, store) && fs.existsSync(store),
  );
}

/**
 * The absolute form of a path in a request, read the way the program may read it (`~` and outer
 * spaces included). The same absolute path goes back in the answer, so what was judged is what
 * is used. Null when it can't be told where the path leads.
 */
export function absoluteTarget(raw: string, base: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^~(?:[\\/]|$)/.test(value)) return path.join(os.homedir(), value.slice(1));
  if (value.startsWith("~")) return null;
  return path.resolve(base, value);
}

/** Where a read starts, and the input with that place written out in full. */
function readTarget(
  tool: string,
  input: Record<string, unknown>,
  root: string,
): { target: string; input: Record<string, unknown> } | null {
  if (tool === "Read") {
    const target = absoluteTarget(text(input.file_path), root);
    return target ? { target, input: { ...input, file_path: target } } : null;
  }
  const given = text(input.path).trim();
  const base = given ? absoluteTarget(given, root) : root;
  if (!base) return null;
  const resolved = given ? { ...input, path: base } : input;
  if (tool !== "Glob") return { target: base, input: resolved };
  // A glob may itself name another folder; take the part before the first wildcard. The rest
  // must not be able to leave that folder again.
  const pattern = text(input.pattern).trim();
  const fixed = pattern.split(/[*?[{]/)[0];
  const rest = pattern.slice(fixed.length);
  if (rest.includes("..") || /[{,]\s*[~\\/]/.test(rest)) return null;
  const target = fixed ? absoluteTarget(fixed, base) : base;
  return target
    ? { target, input: { ...resolved, pattern: fixed.startsWith("~") ? target + rest : pattern } }
    : null;
}

async function decideRead(
  tool: string,
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  const read = readTarget(tool, input, deps.workspace.path);
  if (!read) return deny("CoWork OS can't tell which files this would read. Use an absolute path.");
  const { target } = read;
  const access = evaluateWorkspaceFilesystemAccess(deps.workspace, target, "read", ASKED_FOR);
  if (access.decision !== "allow") return pathRefusal(target, access.reason);
  if (tool !== "Read") {
    const store = credentialStoreUnder(access.path);
    if (store) {
      return deny(`${store} holds credentials. Search a narrower folder that does not contain it.`);
    }
  }
  if (access.reason === "workspace_path") return { behavior: "allow", updatedInput: read.input };
  // The output of a command the person already allowed. A link in its place leads elsewhere.
  if (
    tool === "Read" &&
    deps.commandOutputs?.has(target) &&
    path.basename(access.path) === path.basename(target)
  ) {
    return { behavior: "allow", updatedInput: read.input };
  }
  if (deps.delegated) return deny(DELEGATED);
  const approved = await deps.ask({
    type: "external_file_access",
    description: `Claude Code wants to read outside this workspace: ${access.path}.`,
    details: {
      tool: tool === "Read" ? "read_file" : tool === "Glob" ? "glob" : "grep",
      path: access.path,
      operation: "read",
      params: { path: access.path },
      approvalPreview: { label: "Path", text: access.path },
    },
  });
  return approved ? { behavior: "allow", updatedInput: read.input } : deny(NOT_APPROVED);
}

function editPreview(tool: string, input: Record<string, unknown>): string {
  if (tool === "Write") return text(input.content);
  if (tool === "NotebookEdit") {
    const mode = text(input.edit_mode) || "replace";
    return `${mode} cell ${text(input.cell_id)}\n\n${text(input.new_source)}`;
  }
  return `${input.replace_all === true ? "Replace every match\n\n" : ""}${markLines(input.old_string, "-")}\n${markLines(input.new_string, "+")}`;
}

async function decideWrite(
  tool: string,
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  const field = tool === "NotebookEdit" ? "notebook_path" : "file_path";
  const target = absoluteTarget(text(input[field]), deps.workspace.path);
  if (!target) return deny("The request did not say which file to change.");
  const evaluate = () =>
    evaluateWorkspaceFilesystemAccess(deps.workspace, target, "write", ASKED_FOR);
  const access = evaluate();
  if (access.decision !== "allow") return pathRefusal(target, access.reason);
  if (deps.delegated) return deny(DELEGATED);
  const inside = access.reason === "workspace_path";
  const preview = `${access.path}\n\n${editPreview(tool, input)}`;
  if (!deps.unattended && preview.length > MAX_APPROVAL_PREVIEW_LENGTH) {
    return deny(
      "The change is too long for the user to review in one card. Make it in several smaller edits.",
    );
  }
  const verb = tool === "Write" ? "write" : "edit";
  const shown =
    path.relative(deps.workspace.path, path.resolve(deps.workspace.path, target)) || target;
  const approved = await deps.ask({
    type: inside ? "workspace_write" : "external_file_access",
    description: inside
      ? `Claude Code wants to ${verb} ${shown}.`
      : `Claude Code wants to ${verb} a file outside this workspace: ${access.path}.`,
    details: {
      tool: tool === "Write" ? "write_file" : "edit_file",
      path: access.path,
      operation: "write",
      params: { path: access.path },
      approvalPreview: {
        label: tool === "Write" ? "New content" : "Change",
        text: preview,
        ...(tool === "NotebookEdit"
          ? {}
          : {
              changes: [
                {
                  path: inside ? shown : access.path,
                  target: access.path,
                  ...(tool === "Edit" ? { before: text(input.old_string) } : {}),
                  after: text(tool === "Write" ? input.content : input.new_string),
                  ...(input.replace_all === true ? { everyMatch: true } : {}),
                },
              ],
            }),
      },
    },
  });
  if (!approved) return deny(NOT_APPROVED);
  // A link swapped in while the card was open would move the write somewhere else.
  const after = evaluate();
  if (after.decision !== "allow" || after.path !== access.path || after.reason !== access.reason) {
    return deny("The file's location changed while the user was deciding. Ask again.");
  }
  return { behavior: "allow", updatedInput: { ...input, [field]: target } };
}

async function decideCommand(
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  const command = text(input.command);
  if (!command.trim()) return deny("The request did not contain a command.");
  const blocked = GuardrailManager.isCommandBlocked(command);
  if (blocked.blocked) {
    return deny("This command is on CoWork OS's blocked list and can't be approved.");
  }
  if (deps.delegated) return deny(DELEGATED);
  if (!deps.unattended && command.length > MAX_APPROVAL_PREVIEW_LENGTH) {
    return deny("The command is too long for the user to review. Write a script file instead.");
  }
  const approved = await deps.ask({
    type: "run_command",
    // It can run on while Claude Code works, but the runner ends it with the task.
    description:
      input.run_in_background === true
        ? "Claude Code wants to run a command in the background, outside CoWork OS's sandbox."
        : "Claude Code wants to run a command outside CoWork OS's sandbox.",
    details: {
      tool: "run_command",
      command,
      cwd: deps.workspace.path,
      params: { command, cwd: deps.workspace.path },
      approvalPreview: { label: "Command", text: command, purpose: text(input.description) },
    },
  });
  if (!approved) return deny(NOT_APPROVED);
  return { behavior: "allow", updatedInput: input };
}

async function decideWeb(
  tool: string,
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  const subject = text(tool === "WebFetch" ? input.url : input.query);
  if (!subject) return deny("The request did not say what to fetch.");
  if (tool === "WebFetch" && !GuardrailManager.isDomainAllowed(subject)) {
    return deny("CoWork OS's network settings do not allow this address.");
  }
  if (deps.delegated) return deny(DELEGATED);
  const approved = await deps.ask({
    type: "network_access",
    description:
      tool === "WebFetch"
        ? "Claude Code wants to open a web page."
        : "Claude Code wants to search the web.",
    details: {
      tool: tool === "WebFetch" ? "web_fetch" : "web_search",
      params: tool === "WebFetch" ? { url: subject } : { query: subject },
      ...(tool === "WebFetch" ? { url: subject } : {}),
      approvalPreview: { label: tool === "WebFetch" ? "Address" : "Search", text: subject },
    },
  });
  return approved ? { behavior: "allow", updatedInput: input } : deny(NOT_APPROVED);
}

/** One to three single-choice questions with two or three options; anything else is refused. */
async function decideQuestion(
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  const raw = Array.isArray(input.questions) ? input.questions : [];
  if (deps.delegated || raw.length < 1 || raw.length > 3) return deny(ASK_IN_REPLY);
  const questions: RequestUserInputArgs["questions"] = [];
  for (const [index, item] of raw.entries()) {
    const question = (item ?? {}) as Record<string, unknown>;
    const options = Array.isArray(question.options) ? question.options : [];
    const parsed = options.map((option) => ({
      label: text((option as Record<string, unknown>)?.label).trim(),
      description: text((option as Record<string, unknown>)?.description).trim(),
    }));
    const labels = new Set(parsed.map((option) => option.label.toLowerCase()));
    if (
      question.multiSelect === true ||
      !text(question.question).trim() ||
      parsed.length < 2 ||
      parsed.length > 3 ||
      parsed.some((option) => !option.label) ||
      labels.size !== parsed.length
    ) {
      return deny(ASK_IN_REPLY);
    }
    questions.push({
      header: text(question.header).trim().slice(0, 12) || "Question",
      id: `claude_question_${index + 1}`,
      question: text(question.question).trim(),
      options: parsed.map((option) => ({
        label: option.label,
        description: option.description || option.label,
      })),
    });
  }
  const answers = await deps.askQuestions({ questions });
  if (!answers)
    return deny("The user dismissed the question. Continue with a safe default or stop.");
  const byQuestion: Record<string, string> = {};
  for (const question of questions) {
    const answer = answers[question.id];
    const reply = answer?.otherText?.trim() || answer?.optionLabel?.trim();
    if (!reply)
      return deny("The user did not answer every question. Continue with a safe default.");
    byQuestion[question.question] = reply;
  }
  return { behavior: "allow", updatedInput: { ...input, answers: byQuestion } };
}

export async function decidePermission(
  tool: string,
  input: Record<string, unknown>,
  deps: PermissionDeps,
): Promise<PermissionDecision> {
  try {
    if (deps.signal.aborted) return deny("The task was stopped.");
    // The Studio's act only inside the film, and it checks what this agent may do there. The
    // shared ones ask in CoWork's own way when they are called.
    if (!deps.delegated && deps.studioTools?.has(tool)) {
      return { behavior: "allow", updatedInput: input };
    }
    const decision = await (() => {
      switch (tool) {
        case "Read":
        case "Glob":
        case "Grep":
          return decideRead(tool, input, deps);
        case "Write":
        case "Edit":
        case "NotebookEdit":
          return decideWrite(tool, input, deps);
        case "Bash":
          return decideCommand(input, deps);
        case "WebFetch":
        case "WebSearch":
          return decideWeb(tool, input, deps);
        case "AskUserQuestion":
          return decideQuestion(input, deps);
        default:
          return Promise.resolve(deny(`CoWork OS does not allow the tool ${tool.slice(0, 80)}.`));
      }
    })();
    return deps.signal.aborted ? deny("The task was stopped.") : decision;
  } catch (error) {
    if (error instanceof NobodyAnswered && !deps.signal.aborted) return deny(NOBODY_ANSWERED);
    return deny("CoWork OS could not get a decision for this, so it was not allowed.");
  }
}

/**
 * The limits that hold whoever decides: null when there is nothing against the request, else
 * why it is refused. `input` names the exact places that were checked.
 */
export async function checkHardLimits(
  tool: string,
  input: Record<string, unknown>,
  deps: Pick<PermissionDeps, "workspace" | "signal" | "studioTools">,
): Promise<{ refusal: string } | { refusal: null; input: Record<string, unknown> }> {
  // Claude Code always sends a question to the person itself.
  if (tool === "AskUserQuestion") return { refusal: null, input };
  const decision = await decidePermission(tool, input, {
    ...deps,
    delegated: false,
    unattended: true,
    ask: async () => true,
    askQuestions: async () => null,
  });
  return decision.behavior === "deny"
    ? { refusal: decision.message }
    : { refusal: null, input: decision.updatedInput };
}

/** `@path` in a prompt attaches a file before any permission check (see neutralizeMentions). */
const MENTION = /(^|[^A-Za-z0-9._%+\-`'"(])@("[^"\n]*"|[^\s"]+)/g;

/**
 * Claude Code reads a file named as `@path` straight into the conversation, without asking. A
 * mention is left alone only when it can't reach anything the person would be asked about: it
 * names nothing on disk, or something in the workspace that may be read. Any other one gets a
 * space after the @, which turns it into plain text; the agent can still ask to read the file.
 * In a second opinion no file may be named this way: the text quotes a reply and files, so the
 * person didn't choose what it mentions.
 */
export function neutralizeMentions(prompt: string, workspace: Workspace, review = false): string {
  return prompt.replace(MENTION, (whole, before: string, raw: string) => {
    const bare = raw.replace(/^"|"$/g, "");
    const plain = `${before}@ ${raw}`;
    if (/^[~/\\]|^[A-Za-z]:|\.\.|:\/\//.test(bare)) return plain;
    const candidates = [bare, bare.replace(/#.*$/, ""), bare.replace(/[.,;:!?)\]}]+$/, "")];
    for (const candidate of candidates) {
      const file = path.resolve(workspace.path, candidate);
      if (!fs.existsSync(file)) continue;
      if (review) return plain;
      const access = evaluateWorkspaceFilesystemAccess(workspace, file, "read");
      if (access.decision !== "allow" || access.reason !== "workspace_path") return plain;
    }
    return whole;
  });
}

/** Read rules for the credential stores, as a second line behind decideRead. */
export function credentialStoreDenyRules(): string[] {
  return HOME_CREDENTIAL_STORE_PATHS.flatMap((relative) => [
    `Read(~/${relative})`,
    `Read(~/${relative}/**)`,
  ]);
}
