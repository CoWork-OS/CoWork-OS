import type { Task, TaskEvent } from "../../shared/types";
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
  return (
    redactEmailAddresses(withoutLinkSignIns)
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
      .replace(
        /(?<![\w-])(-*)(\w[\w-]{38,}\w)\b/g,
        (match: string, prefix: string, token: string) =>
          /\d/.test(token) && /[a-z]/i.test(token) ? `${prefix}[redacted]` : match,
      )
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

  lines.push("## App");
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
  lines.push("", "## Errors (latest first)");
  if (errors.length === 0) lines.push("None recorded");
  for (const error of errors) lines.push("", "```", error, "```");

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

/**
 * The new-issue page with a title, an outline, and the version, system and status codes, so a
 * report sent without pasting still says something. The diagnostics themselves (error text,
 * model, session ID) are not put in the link: the dialog copies them to the clipboard for the
 * reader to check and paste.
 */
export function buildIssueReportUrl(task: Task, app: DiagnosticsAppInfo = {}): string {
  const [failureClass] = fixedCodes(task.failureClass);
  let title = "Session failed";
  if (failureClass && failureClass !== "unknown") title += `: ${failureClass}`;
  else if (app.version) title += ` (CoWork OS ${app.version})`;

  const details: [label: string, value: string][] = [
    ["Version", versionLabel(app)],
    ["System", osLabel()],
    ["Status", [...new Set(fixedCodes(task.status, task.terminalStatus))].join(", ")],
    ["Failure class", failureClass ?? ""],
    ["Recovery class", fixedCodes(task.recoveryClass).join(", ")],
    ["Failure areas", fixedCodes(...(task.failureDomains ?? [])).join(", ")],
    ["Stop reasons", fixedCodes(...(task.stopReasons ?? [])).join(", ")],
  ];
  const body = [
    "## What happened",
    "",
    "(Replace this line: what did you ask for, and what went wrong?)",
    "",
    "## Diagnostics",
    "",
    "(Replace this line: CoWork copied the diagnostics to your clipboard. Paste them here with Cmd+V or Ctrl+V, and check them before you submit.)",
    "",
    "## Filled in by CoWork",
    "",
    ...details.filter(([, value]) => value).map(([label, value]) => `- ${label}: ${value}`),
    "",
  ].join("\n");
  const params = new URLSearchParams({ title, body });
  return `${ISSUE_TRACKER_NEW_ISSUE_URL}?${params.toString()}`;
}

export const TASK_DIAGNOSTICS_EVENT = "cowork:task-diagnostics";

/** Opens the diagnostics of the session on screen (from a failure row or the command menu). */
export function requestTaskDiagnostics(): void {
  window.dispatchEvent(new CustomEvent(TASK_DIAGNOSTICS_EVENT));
}
