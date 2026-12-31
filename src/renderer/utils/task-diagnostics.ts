import { EXTERNAL_RUNTIME_AGENTS, type Task, type TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType, getTimelineErrorText } from "./task-event-compat";

/**
 * A plain-text diagnostics report for a session that failed or stopped, for copying into a
 * bug report. It names the app, the model and the failure, never the messages, files or
 * keys: user folder names are masked and anything shaped like a key is replaced.
 */

export const ISSUE_TRACKER_NEW_ISSUE_URL = "https://github.com/CoWork-OS/CoWork-OS/issues/new";
const MAX_ERROR_CHARS = 600;
/** Error text is cut to this before redaction, so a huge message can't stall the patterns. */
const MAX_REDACT_INPUT_CHARS = 10_000;
const MAX_MODEL_CHARS = 120;
const MAX_ERRORS = 3;

export interface DiagnosticsAppInfo {
  version?: string;
  isDev?: boolean;
  gitCommit?: string;
}

function redactEmailAddresses(text: string): string {
  let redacted = "";
  let copiedThrough = 0;
  const wordBoundary = /\b/y;
  // Start at @ so an invalid address never makes us retry every possible local part.
  for (const domain of text.matchAll(/@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g)) {
    let start = domain.index;
    while (start > copiedThrough && /[\w.%+-]/.test(text[start - 1])) start -= 1;
    while (start < domain.index) {
      wordBoundary.lastIndex = start;
      if (wordBoundary.test(text)) break;
      start += 1;
    }
    if (start === domain.index) continue;
    redacted += text.slice(copiedThrough, start) + "[email]";
    copiedThrough = domain.index + domain[0].length;
  }
  return redacted + text.slice(copiedThrough);
}

/**
 * Masks folder names in paths, sign-ins in links, email addresses, and strings that look like
 * keys or tokens. Error text can still quote other parts of the work, which the dialog says.
 */
export function redactDiagnosticsText(text: string): string {
  // Start at each candidate scheme once, even when it contains many word boundaries.
  const withoutLinkSignIns = text
    .slice(0, MAX_REDACT_INPUT_CHARS)
    .replace(
      /(?<![a-z0-9+.-])([a-z0-9+.-]+:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi,
      (match: string, scheme: string, offset: number, input: string) => {
        const previous = offset === 0 ? "" : input[offset - 1];
        return /\b[a-z]/i.test(previous + scheme) ? `${scheme}[redacted]@` : match;
      },
    );
  return redactEmailAddresses(withoutLinkSignIns)
    .replace(/\/(Users|home|Volumes)\/[^/\s"'`]+/g, "/$1/…")
    .replace(/\/private\/var\/folders\/[^\s"'`]+/g, "/private/var/folders/…")
    .replace(/([A-Za-z]:[\\/]Users[\\/])[^\\/\s"'`]+/g, "$1…")
    .replace(/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, "[redacted]")
    .replace(
      /([?&](?:[a-z_]*(?:token|key|secret|sig|signature|auth|password|code|credential)[a-z_]*)=)[^&\s"'#]+/gi,
      "$1[redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(
      /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bxox[abposr]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}/g,
      "[redacted]",
    )
    .replace(
      /\b(api[_-]?key|access[_-]?token|token|secret|password|passwd|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]{3,}/gi,
      "$1$2[redacted]",
    )
    // Long unbroken runs of letters and digits are usually keys or signed URLs.
    .replace(/(?<![\w-])(-*)(\w[\w-]{38,}\w)\b/g, (match: string, prefix: string, token: string) =>
      /\d/.test(token) && /[a-z]/i.test(token) ? `${prefix}[redacted]` : match,
    );
}

function clip(text: string): string {
  const flat = text.replace(/\s+\n/g, "\n").trim();
  return flat.length > MAX_ERROR_CHARS ? `${flat.slice(0, MAX_ERROR_CHARS - 1)}…` : flat;
}

function eventErrorText(event: TaskEvent): string {
  const payload = event.payload ?? {};
  const value = payload.error ?? payload.message ?? payload.reason;
  return typeof value === "string" ? value : "";
}

/** The model the session last used, from its events, or the one pinned to it. */
function lastModel(task: Task, events: readonly TaskEvent[]): string {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const payload = events[index]?.payload ?? {};
    const model = payload.activeModel ?? payload.modelId ?? payload.modelKey ?? payload.model;
    const provider = payload.activeProvider ?? payload.providerType ?? payload.provider;
    if (typeof model === "string" && model.trim()) {
      const label =
        typeof provider === "string" && provider.trim()
          ? `${provider.trim()} / ${model.trim()}`
          : model.trim();
      return redactDiagnosticsText(label).slice(0, MAX_MODEL_CHARS);
    }
  }
  const config = task.agentConfig;
  if (config?.modelKey) {
    const label = config.providerType
      ? `${config.providerType} / ${config.modelKey}`
      : config.modelKey;
    return redactDiagnosticsText(label).slice(0, MAX_MODEL_CHARS);
  }
  return "app default";
}

/** True when the session ended in a way worth reporting. */
export function hasTaskDiagnostics(task: Task | null | undefined): boolean {
  if (!task) return false;
  return task.status === "failed" || Boolean(task.error) || Boolean(task.failureClass);
}

/** The system's name only: Chromium reports the same frozen macOS and Windows version everywhere. */
function osLabel(): string {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent;
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/Windows NT/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return navigator.platform || "unknown";
}

function versionLabel(app: DiagnosticsAppInfo): string {
  return `${app.version ?? "unknown"}${app.isDev ? " (development build)" : ""}`;
}

/** The latest errors of the session, masked and each named once. */
export function sessionErrors(task: Task, events: readonly TaskEvent[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const addError = (text: string) => {
    const cleaned = clip(redactDiagnosticsText(text));
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    errors.push(cleaned);
  };
  if (task.error) addError(task.error);
  for (let index = events.length - 1; index >= 0 && errors.length < MAX_ERRORS; index -= 1) {
    const event = events[index];
    if (!event) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "timeline_error") addError(getTimelineErrorText(event));
    else if (type === "error" || type === "step_failed") addError(eventErrorText(event));
  }
  return errors;
}

/** Codes that a system or a server gives an error, such as ENOENT or 429. They quote no work. */
function errorCodes(errors: readonly string[]): string {
  const codes = new Set<string>();
  for (const error of errors) {
    for (const [code] of error.matchAll(
      /\b(?:E(?:ACCES|ADDRINUSE|BUSY|CONNREFUSED|CONNRESET|EXIST|HOSTUNREACH|INVAL|ISDIR|MFILE|NETUNREACH|NOENT|NOSPC|NOTDIR|NOTEMPTY|NOTFOUND|PERM|PIPE|TIMEDOUT)|EAI_AGAIN|UND_ERR_[A-Z_]{3,30}|SQLITE_[A-Z_]{3,30}|ERR_(?:DLOPEN_FAILED|MODULE_NOT_FOUND|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK|(?:CERT|CONNECTION|INVALID|SOCKET|STREAM)_[A-Z_]{3,30}))\b/g,
    ))
      codes.add(code);
    for (const [, status] of error.matchAll(
      /\b(?:status(?: code)?|http|error|returned)[ :=]{1,3}([45]\d\d)\b/gi,
    ))
      codes.add(status);
  }
  return [...codes].slice(0, 6).join(", ");
}

/** How far the session came before its last error. */
function lastStage(events: readonly TaskEvent[]): string {
  let running = false;
  let stage = "before the first reply";
  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") {
      running = false;
      stage = "before the first reply";
    } else if (type === "tool_call") {
      running = true;
      stage = "while a tool ran";
    } else if (type === "tool_result" || type === "tool_error") {
      running = false;
      stage = "after a tool ran";
    } else if (type === "assistant_message" && !running) {
      stage = "after a reply";
    }
  }
  return stage;
}

function agentLabel(task: Task): string {
  const runtime = task.agentConfig?.externalRuntime;
  if (!runtime) return "CoWork OS";
  // The name of an agent that the person added is their own text.
  if (runtime.kind === "agent") return "added agent";
  return EXTERNAL_RUNTIME_AGENTS.find((name) => name === runtime.agent) ?? "other";
}

export function buildTaskDiagnostics(
  task: Task,
  events: readonly TaskEvent[],
  app: DiagnosticsAppInfo,
  now: number = Date.now(),
): string {
  const lines: string[] = [];
  const add = (label: string, value: string | number | null | undefined) => {
    if (value === undefined || value === null || value === "") return;
    lines.push(`${label}: ${value}`);
  };

  // First, so the person sees what they would share before they choose to.
  const errors = sessionErrors(task, events);
  lines.push("## Errors (latest first)");
  if (errors.length === 0) lines.push("None recorded");
  for (const error of errors) lines.push("", "```", error, "```");

  lines.push("", "## App");
  add("Version", `${versionLabel(app)}${app.gitCommit ? ` @ ${app.gitCommit.slice(0, 9)}` : ""}`);
  add("System", osLabel());

  lines.push("", "## Session");
  add("Session ID", task.id);
  add("Status", task.terminalStatus ? `${task.status} (${task.terminalStatus})` : task.status);
  add("Failure class", task.failureClass);
  add("Recovery class", task.recoveryClass);
  add("Failure areas", task.failureDomains?.join(", "));
  add("Stop reasons", task.stopReasons?.join(", "));
  if (task.currentAttempt) add("Attempt", `${task.currentAttempt} of ${task.maxAttempts ?? 3}`);
  add("Model", lastModel(task, events));
  add("Access", task.agentConfig?.accessProfileId ?? task.agentConfig?.permissionMode);
  add("Started", new Date(task.createdAt).toISOString());
  add(
    "Last update",
    `${new Date(task.updatedAt).toISOString()} (${Math.max(0, Math.round((now - task.updatedAt) / 60_000))} min ago)`,
  );
  add("Compactions", task.compactionCount);

  add("Agent", agentLabel(task));
  add("Stopped", lastStage(events));

  return lines.join("\n");
}

/**
 * Keeps only the short codes the app sets itself, such as "provider_quota", so a value that
 * turns out to hold free text never reaches a link.
 */
function fixedCodes(...values: (string | null | undefined)[]): string[] {
  return values.filter(
    (value): value is string =>
      typeof value === "string" && value.length <= 40 && /^[a-z]+(?:_[a-z]+)*$/.test(value),
  );
}

export interface IssueReportDetails {
  events?: readonly TaskEvent[];
  /** What the person wrote about it. */
  note?: string;
  /** The person ticked that the masked error text may go into the public issue. */
  includeErrors?: boolean;
}

/** Browsers and GitHub refuse much longer addresses. */
const MAX_ISSUE_URL_CHARS = 7_000;
export const MAX_ISSUE_NOTE_CHARS = 1_000;

/**
 * The new-issue page with a title, an outline, and the version, system and status codes, so a
 * report sent without pasting still says something. The error text is in the link only when the
 * person chose that. The model and the session ID never are: the dialog copies the whole
 * diagnostics to the clipboard for the reader to check and paste.
 */
export function buildIssueReportUrl(
  task: Task,
  app: DiagnosticsAppInfo = {},
  { events = [], note = "", includeErrors = false }: IssueReportDetails = {},
): string {
  const errors = sessionErrors(task, events);
  const [failureClass] = fixedCodes(task.failureClass);
  let title = "Session failed";
  if (failureClass && failureClass !== "unknown") title += `: ${failureClass}`;
  else if (app.version) title += ` (CoWork OS ${app.version})`;

  const details: [label: string, value: string][] = [
    ["Version", versionLabel(app)],
    ["System", osLabel()],
    ["Status", [...new Set(fixedCodes(task.status, task.terminalStatus))].join(", ")],
    ["Agent", agentLabel(task)],
    ["Stopped", events.length > 0 ? lastStage(events) : ""],
    ["Error codes", errorCodes(errors)],
    ["Failure class", failureClass ?? ""],
    ["Recovery class", fixedCodes(task.recoveryClass).join(", ")],
    ["Failure areas", fixedCodes(...(task.failureDomains ?? [])).join(", ")],
    ["Stop reasons", fixedCodes(...(task.stopReasons ?? [])).join(", ")],
  ];
  let written = [...note.trim()].slice(0, MAX_ISSUE_NOTE_CHARS);
  const link = (shown: readonly string[]) => {
    const body = [
      "## What happened",
      "",
      written.join("") || "(Replace this line: what did you ask for, and what went wrong?)",
      "",
      "## Diagnostics",
      "",
      ...shown.flatMap((error) => ["```", error.replace(/```/g, "'''"), "```", ""]),
      shown.length > 0
        ? "(CoWork OS also copied the full diagnostics to your clipboard. You can replace this line with them.)"
        : "(Replace this line: CoWork OS copied the diagnostics to your clipboard. Paste them here with Cmd+V or Ctrl+V, and check them before you submit.)",
      "",
      "## Filled in by CoWork OS",
      "",
      ...details.filter(([, value]) => value).map(([label, value]) => `- ${label}: ${value}`),
      "",
    ].join("\n");
    return `${ISSUE_TRACKER_NEW_ISSUE_URL}?${new URLSearchParams({ title, body }).toString()}`;
  };
  const shown = includeErrors ? errors : [];
  const tooLong = () => link(shown).length > MAX_ISSUE_URL_CHARS;
  const shorter = (text: readonly string[]) => [
    ...text.slice(0, Math.floor(text.length * 0.8)),
    "…",
  ];
  // Letters outside the Latin alphabet take up to nine characters each in an address. Older
  // errors go first, then the end of the note. The latest error says the most, so some of it
  // always stays: the person chose to share it.
  while (shown.length > 1 && tooLong()) shown.pop();
  while (written.length > 100 && tooLong()) written = shorter(written);
  while (shown[0] && shown[0].length > 100 && tooLong()) shown[0] = shorter([...shown[0]]).join("");
  return link(shown);
}

export const TASK_DIAGNOSTICS_EVENT = "cowork:task-diagnostics";

/** Opens the diagnostics of the session on screen (from a failure row or the command menu). */
export function requestTaskDiagnostics(): void {
  window.dispatchEvent(new CustomEvent(TASK_DIAGNOSTICS_EVENT));
}
