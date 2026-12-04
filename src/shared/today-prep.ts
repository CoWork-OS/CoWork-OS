/**
 * Morning prep for Today (opt-in): once a day, at a time the user picks, CoWork runs a few
 * suggestions as read-only background tasks, so the card can open a finished result. The
 * tasks can read and research only; Start on the card still runs the suggestion's own prompt
 * with the user's normal access.
 */

export interface TodayPrepSettings {
  enabled: boolean;
  /** Local time of day, "HH:MM" (24-hour). */
  time: string;
}

export const DEFAULT_TODAY_PREP_SETTINGS: TodayPrepSettings = { enabled: false, time: "07:00" };

/** At most this many suggestions are prepared a day. */
export const TODAY_PREP_MAX_PER_DAY = 3;

/** How a prepared suggestion's background task stands. */
export type TodayPrepState = "running" | "ready" | "failed";

/** A suggestion prepared this morning, as the queue reports it. */
export interface TodayPrepCard {
  suggestionId: string;
  workspaceId: string;
  taskId: string;
  state: TodayPrepState;
  /** When the prep task was started. */
  at: number;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidPrepTime(value: unknown): value is string {
  return typeof value === "string" && TIME_PATTERN.test(value);
}

/** The local calendar day of a moment, e.g. "2026-12-01", so prep runs once per day. */
export function localDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The moment today's prep is due, in local time. */
export function prepDueAt(now: number, time: string): number {
  const match = TIME_PATTERN.exec(time) ?? TIME_PATTERN.exec(DEFAULT_TODAY_PREP_SETTINGS.time)!;
  const due = new Date(now);
  due.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return due.getTime();
}
