import {
  claudeCodeLimitLabel,
  type ClaudeCodeLimitNotice,
  type ClaudeCodeLimits,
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
  const current = limits.windows.filter(
    (window) => window.resetsAt === undefined || window.resetsAt > now,
  );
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
  return {
    text: `${claudeCodeLimitLabel(fullest)} ${Math.round(fullest.percent)}% used`,
    tone: current.some((window) => window.severity !== "normal") ? "warning" : "normal",
    percent,
  };
}
