import {
  claudeCodeLimitLabel,
  type ClaudeCodeLimitNotice,
  type ClaudeCodeLimits,
  type ClaudeCodeLimitWindow,
} from "../../shared/claude-code-runtime";

/** "3:40 PM" today, "Mon 9:00 AM" this week, "Jan 4, 9:00 AM" later. Local time. */
export function formatLimitTime(at: number, now = Date.now(), locale?: string): string {
  const date = new Date(at);
  const time: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  if (date.toDateString() === new Date(now).toDateString()) {
    return date.toLocaleTimeString(locale, time);
  }
  return Math.abs(at - now) < 6 * 24 * 60 * 60 * 1000
    ? date.toLocaleString(locale, { weekday: "short", ...time })
    : date.toLocaleString(locale, { month: "short", day: "numeric", ...time });
}

/** A notice about a window that has reset since says nothing about now. */
export function currentLimitNotice(
  limits: ClaudeCodeLimits,
  now = Date.now(),
): ClaudeCodeLimitNotice | undefined {
  const { notice } = limits;
  return notice && (notice.resetsAt === undefined || notice.resetsAt > now) ? notice : undefined;
}

/** Figures older than this are read again while they are on screen. */
const STALE_AFTER_MS = 5 * 60 * 1000;

/** Whether this limit has reset since its figure was read, so the figure is wrong now. */
export function hasReset(window: ClaudeCodeLimitWindow, now: number): boolean {
  return window.resetsAt !== undefined && window.resetsAt <= now;
}

/** Whether to ask for new figures now. The main process has the last word. */
export function limitsAreDue(limits: ClaudeCodeLimits | undefined, now: number): boolean {
  if (!limits || limits.stopped) return false;
  if (limits.retryAt !== undefined) return now >= limits.retryAt;
  return (
    limits.checkedAt === undefined ||
    now - limits.checkedAt >= STALE_AFTER_MS ||
    limits.windows.some((window) => hasReset(window, now))
  );
}

/** "less than a minute ago", "4 minutes ago", "3 hours ago", "2 days ago". */
export function formatLimitAge(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 48 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / (24 * 60)), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

export interface ClaudeCodeLimitSummary {
  text: string;
  tone: "normal" | "warning";
  /** Used share of the fullest current limit, 0 to 100. */
  percent: number;
}

/** One short line for a task, or null when nothing was reported. Never a made-up number. */
export function summarizeClaudeCodeLimits(
  limits: ClaudeCodeLimits,
  now = Date.now(),
): ClaudeCodeLimitSummary | null {
  // Figures of a window that has reset since they were read are out of date.
  const current = limits.windows.filter((window) => !hasReset(window, now));
  const percent = Math.max(0, ...current.map((window) => window.percent));
  const notice = currentLimitNotice(limits, now);
  const reset = notice?.resetsAt ? `, resets ${formatLimitTime(notice.resetsAt, now)}` : "";
  const which = notice?.window ?? "Plan limit";
  if (notice?.usingExtraUsage)
    return { text: "Using extra usage, billed separately", tone: "warning", percent: 100 };
  if (notice?.status === "rejected") {
    return { text: `${which} reached${reset}`, tone: "warning", percent: 100 };
  }
  if (notice?.status === "allowed_warning") {
    // The notice can be newer than the figures, so the ring never looks less than nearly full.
    return {
      text: `${which} almost reached${reset}`,
      tone: "warning",
      percent: Math.max(percent, 90),
    };
  }
  if (current.length === 0) return null;
  const fullest = current.reduce((most, window) => (window.percent > most.percent ? window : most));
  const old =
    limits.checkedAt !== undefined && now - limits.checkedAt >= 2 * STALE_AFTER_MS
      ? `, read ${formatLimitAge(limits.checkedAt, now)}`
      : "";
  const missing = limits.unreadable ? "; another limit could not be read" : "";
  return {
    text: `${claudeCodeLimitLabel(fullest)} ${Math.round(fullest.percent)}% used${old}${missing}`,
    tone: current.some((window) => window.severity !== "normal") ? "warning" : "normal",
    percent,
  };
}
