/**
 * Lifecycle hooks: commands a workspace runs at points in the agent's work, defined in
 * `.cowork/policy/hooks.json` (a folder the agent can never write). A hook runs only after the
 * person approved its exact content in Settings; any change needs approval again.
 *
 *   { "hooks": [
 *     { "event": "before_tool", "match": "run_command", "command": "./scripts/check.sh \"$4\"" },
 *     { "event": "after_file_edit", "match": "src/**\/*.ts", "command": "npx prettier --write \"$3\"" },
 *     { "event": "before_finish", "command": "npm test", "timeoutSeconds": 120 },
 *     { "event": "session_end", "command": "./scripts/notify.sh" }
 *   ] }
 *
 * The command runs with `sh -c` in the workspace, in the OS sandbox, without network, with
 * $1 = the event, $2 = the tool name, $3 = the file (after_file_edit), $4 = the command a
 * run_command call would run or the path a file tool works on. A before_tool hook that exits
 * non-zero stops the tool; its first lines of output say why. A before_finish hook that exits
 * non-zero sends its output to the agent, which works on it before the session finishes (a few
 * rounds at most). A session_end hook runs once the session has finished.
 */

export type LifecycleHookEvent =
  | "before_tool"
  | "after_tool"
  | "after_file_edit"
  | "before_finish"
  | "session_end";

export const LIFECYCLE_HOOK_EVENTS: readonly LifecycleHookEvent[] = [
  "before_tool",
  "after_tool",
  "after_file_edit",
  "before_finish",
  "session_end",
];

export const LIFECYCLE_HOOKS_FILE = ".cowork/policy/hooks.json";
export const MAX_LIFECYCLE_HOOKS = 20;
export const MAX_HOOK_COMMAND_CHARS = 1000;
export const DEFAULT_HOOK_TIMEOUT_SECONDS = 30;
export const MAX_HOOK_TIMEOUT_SECONDS = 120;

export interface LifecycleHook {
  event: LifecycleHookEvent;
  /** Tool name pattern (before_tool, after_tool) or file pattern (after_file_edit); `*` wildcards. */
  match?: string;
  command: string;
  timeoutSeconds: number;
  description?: string;
}

/** A hook as Settings shows it: its content, fingerprint and whether it is approved. */
export interface LifecycleHookEntry extends LifecycleHook {
  index: number;
  fingerprint: string;
  approved: boolean;
}

export interface LifecycleHooksStatus {
  workspaceId: string;
  file: string;
  exists: boolean;
  /** Why the file couldn't be read, when it couldn't. */
  error?: string;
  /** Hooks run only where the workspace allows shell commands. */
  shellAllowed: boolean;
  hooks: LifecycleHookEntry[];
}

export const LIFECYCLE_HOOK_EVENT_LABEL: Record<LifecycleHookEvent, string> = {
  before_tool: "Before a tool runs",
  after_tool: "After a tool runs",
  after_file_edit: "After a file is edited",
  before_finish: "Before a session finishes",
  session_end: "After a session finishes",
};

function cleanLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .trim()
    .slice(0, max);
}

/** Reads the hooks file's content; invalid entries are left out and counted. */
export function parseLifecycleHooks(raw: unknown): { hooks: LifecycleHook[]; skipped: number } {
  const list =
    raw && typeof raw === "object" && Array.isArray((raw as { hooks?: unknown }).hooks)
      ? ((raw as { hooks: unknown[] }).hooks as unknown[])
      : [];
  const hooks: LifecycleHook[] = [];
  let skipped = 0;
  for (const entry of list.slice(0, MAX_LIFECYCLE_HOOKS)) {
    const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const event = record?.event;
    const command = typeof record?.command === "string" ? record.command.trim() : "";
    if (
      !record ||
      !LIFECYCLE_HOOK_EVENTS.includes(event as LifecycleHookEvent) ||
      !command ||
      command.length > MAX_HOOK_COMMAND_CHARS ||
      // One command line; a control or invisible format character could hide part of it.
      /(?!\t)\p{Cc}|\p{Cf}/u.test(command)
    ) {
      skipped += 1;
      continue;
    }
    const timeout = Number(record.timeoutSeconds);
    const match = cleanLine(record.match, 200);
    const description = cleanLine(record.description, 200);
    hooks.push({
      event: event as LifecycleHookEvent,
      ...(match ? { match } : {}),
      command,
      timeoutSeconds:
        Number.isFinite(timeout) && timeout >= 1
          ? Math.min(Math.floor(timeout), MAX_HOOK_TIMEOUT_SECONDS)
          : DEFAULT_HOOK_TIMEOUT_SECONDS,
      ...(description ? { description } : {}),
    });
  }
  skipped += Math.max(0, list.length - MAX_LIFECYCLE_HOOKS);
  return { hooks, skipped };
}

/** The canonical content a hook's approval covers. */
export function lifecycleHookCanonical(hook: LifecycleHook): string {
  return JSON.stringify([hook.event, hook.match ?? "", hook.command, hook.timeoutSeconds]);
}

function wildcardRegExp(pattern: string, segmentAware: boolean): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === "*") {
      if (segmentAware && pattern[i + 1] === "*") {
        source += ".*";
        i += 1;
        if (pattern[i + 1] === "/") i += 1;
      } else source += segmentAware ? "[^/]*" : ".*";
    } else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/** Whether a hook applies to a tool (no pattern: every tool). */
export function hookMatchesTool(hook: Pick<LifecycleHook, "match">, toolName: string): boolean {
  if (!hook.match) return true;
  return wildcardRegExp(hook.match, false).test(toolName);
}

/** Whether a hook applies to a file, by its path relative to the workspace (no pattern: every file). */
export function hookMatchesFile(hook: Pick<LifecycleHook, "match">, relativePath: string): boolean {
  if (!hook.match) return true;
  const path = relativePath.replace(/\\/g, "/");
  const pattern = wildcardRegExp(hook.match, true);
  // A pattern without a folder matches the file name in any folder, like "*.ts".
  return pattern.test(path) || (!hook.match.includes("/") && pattern.test(path.split("/").pop()!));
}
