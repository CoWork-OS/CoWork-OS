/**
 * Cron schedule shapes shared by the scheduler and the routine editor.
 *
 * - "at": Run once at a specific timestamp
 * - "every": Run at regular intervals
 * - "cron": Use standard cron expression
 */
export type CronSchedule =
  | { kind: "at"; atMs: number }
  | { kind: "every"; everyMs: number; anchorMs?: number; endAtMs?: number }
  | { kind: "cron"; expr: string; tz?: string; endAtMs?: number };

export const MAX_CRON_EXPRESSION_LENGTH = 120;

export interface CronSchedulerObservation {
  profileScope: "current_profile" | "unknown";
  runnerKind: "desktop" | "daemon" | "unknown";
  runnerHost?: string;
  state: "running" | "disabled" | "not_started" | "unavailable";
  observedAtMs: number;
  timeZone: string;
  /** Concurrent desktop/daemon processes sharing a profile are not detected here. */
  runnerExclusivity: "not_verified" | "unknown";
}

/** A read-only scheduling decision. Save the returned schedule to retain its zone or anchor. */
export interface CronSchedulePreview {
  status: "scheduled" | "invalid" | "unavailable";
  schedule: CronSchedule;
  nextRunAtMs: number | null;
  timeZone: string | null;
  scheduler: CronSchedulerObservation | null;
  error?: string;
}
