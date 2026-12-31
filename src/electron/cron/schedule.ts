/**
 * Schedule computation for cron jobs
 * Supports: at (one-shot), every (interval), cron (cron expressions)
 */

import type { CronSchedule } from "./types";

/**
 * Compute the next run time in milliseconds for a given schedule
 * Returns undefined if the schedule has no future runs
 */
export function computeNextRunAtMs(schedule: CronSchedule, nowMs: number): number | undefined {
  const next = computeScheduledRunAtMs(schedule, nowMs);
  // A repeating schedule with an end date has no runs after it.
  if (
    next !== undefined &&
    schedule.kind !== "at" &&
    typeof schedule.endAtMs === "number" &&
    next > schedule.endAtMs
  ) {
    return undefined;
  }
  return next;
}

function computeScheduledRunAtMs(schedule: CronSchedule, nowMs: number): number | undefined {
  switch (schedule.kind) {
    case "at":
      // One-shot: run at specific time, or undefined if already passed
      return schedule.atMs > nowMs ? schedule.atMs : undefined;

    case "every": {
      // Interval: compute next run based on anchor
      const everyMs = Math.max(1, Math.floor(schedule.everyMs));
      const anchor = Math.max(0, Math.floor(schedule.anchorMs ?? nowMs));

      // If we're before the anchor, the next run is at the anchor
      if (nowMs < anchor) return anchor;

      // Calculate how many intervals have passed since anchor
      const elapsed = nowMs - anchor;
      const steps = Math.max(1, Math.floor((elapsed + everyMs - 1) / everyMs));

      return anchor + steps * everyMs;
    }

    case "cron": {
      // Cron expression: parse and compute next run
      const expr = schedule.expr.trim();
      if (!expr) return undefined;

      return computeNextCronRun(expr, new Date(nowMs), schedule.tz);
    }
  }
}

/**
 * Simple cron expression parser
 * Supports standard 5-field cron: minute hour day-of-month month day-of-week
 *
 * Examples:
 * - "* * * * *" - Every minute
 * - "0 * * * *" - Every hour
 * - "0 9 * * *" - Daily at 9:00 AM
 * - "0 9 * * 1-5" or "0 9 * * MON-FRI" - Weekdays at 9:00 AM
 * - "0 9 * * 0", "0 9 * * 7" or "0 9 * * SUN" - Sundays at 9:00 AM
 * - "0 0 1 * *" - First of every month
 * - "0/15 * * * *" - Every 15 minutes (step syntax)
 */
function computeNextCronRun(expr: string, now: Date, tz?: string): number | undefined {
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) {
    console.warn("[Cron] Invalid cron expression (expected 5 fields):", expr);
    return undefined;
  }

  const [minuteExpr, hourExpr, dayExpr, monthExpr, dowExpr] = parts;

  // Parse each field into allowed values
  const minutes = parseField(minuteExpr, 0, 59);
  const hours = parseField(hourExpr, 0, 23);
  const days = parseField(dayExpr, 1, 31);
  const months = parseMonthField(monthExpr);
  const dows = parseDayOfWeekField(dowExpr);

  if (!minutes || !hours || !days || !months || !dows) {
    console.warn("[Cron] Failed to parse cron expression:", expr);
    return undefined;
  }

  // Search by epoch minute so a DST fold in the host timezone cannot skip or
  // repeat candidates. Cron fields are matched in the requested timezone below.
  const candidate = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + 60_000);
  // Use native local date fields for the host's own zone, including when a routine
  // explicitly pins that zone for a future runner. Avoid an Intl call per minute.
  const matchZone = tz && tz !== Intl.DateTimeFormat().resolvedOptions().timeZone ? tz : undefined;
  const dayOfMonthUnrestricted = dayExpr === "*";
  const dayOfWeekUnrestricted = dowExpr === "*";
  const matchesDate = (month: number, day: number, dow: number) =>
    months.has(month) &&
    (dayOfMonthUnrestricted || dayOfWeekUnrestricted
      ? days.has(day) && dows.has(dow)
      : days.has(day) || dows.has(dow));

  // Search up to 2 years ahead
  const dayMs = 86_400_000;
  const stop = candidate.getTime() + 730 * dayMs;
  let nextUtcDay = -Infinity;
  while (candidate.getTime() < stop) {
    if (candidate.getTime() >= nextUtcDay) {
      // On a given UTC day any IANA zone can observe only this date or one of its
      // neighbours. Skip the whole day when all three dates are ineligible. On
      // eligible days still inspect epoch minutes so DST folds and gaps are exact.
      const utcDay = Math.floor(candidate.getTime() / dayMs) * dayMs;
      nextUtcDay = utcDay + dayMs;
      const civilDatePossible = [-dayMs, 0, dayMs].some((offset) => {
        const date = new Date(utcDay + offset);
        return matchesDate(date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCDay());
      });
      if (!civilDatePossible) {
        candidate.setTime(nextUtcDay);
        continue;
      }
    }
    const parts = getCronDateParts(candidate, matchZone);
    if (!parts) return undefined;
    const { month, day, dow, hour, minute } = parts;

    // Check if this time matches the cron expression
    if (matchesDate(month, day, dow) && hours.has(hour) && minutes.has(minute)) {
      return candidate.getTime();
    }

    // Move to the next absolute minute. Local Date setters can skip an hour
    // when the machine timezone leaves a DST fold, even for another schedule TZ.
    candidate.setTime(candidate.getTime() + 60_000);
  }

  // No valid time found within 2 years
  return undefined;
}

type CronDateParts = {
  month: number;
  day: number;
  dow: number;
  hour: number;
  minute: number;
};

const cronFormatterCache = new Map<string, Intl.DateTimeFormat>();
const DOW_BY_SHORT_NAME: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getCronDateParts(date: Date, timeZone?: string): CronDateParts | null {
  if (!timeZone) {
    return {
      month: date.getMonth() + 1,
      day: date.getDate(),
      dow: date.getDay(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    };
  }

  try {
    let formatter = cronFormatterCache.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        month: "numeric",
        day: "numeric",
        weekday: "short",
        hour: "numeric",
        minute: "numeric",
      });
      // Invalid IANA zones throw when the formatter is first used.
      formatter.format(date);
      cronFormatterCache.set(timeZone, formatter);
    }
    const values = Object.fromEntries(
      formatter
        .formatToParts(date)
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]),
    );
    return {
      month: Number(values.month),
      day: Number(values.day),
      dow: DOW_BY_SHORT_NAME[values.weekday],
      hour: Number(values.hour),
      minute: Number(values.minute),
    };
  } catch {
    console.warn(`[Cron] Invalid timezone: ${timeZone}`);
    return null;
  }
}

const MONTH_NAMES = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const DAY_NAMES = "sun mon tue wed thu fri sat".split(" ");

/** Writes three-letter names as numbers, in any case. Other words stay, so the field is refused. */
function namesToNumbers(field: string, names: string[], first: number): string {
  return field.replace(/(?<![a-z\d])[a-z]{3}(?![a-z\d])/gi, (word) => {
    const index = names.indexOf(word.toLowerCase());
    return index < 0 ? word : String(index + first);
  });
}

function parseMonthField(field: string): Set<number> | null {
  return parseField(namesToNumbers(field, MONTH_NAMES, 1), 1, 12);
}

/** Sunday is 0. It is also 7, which lets a range end on it: "5-7" and "FRI-SUN". */
function parseDayOfWeekField(field: string): Set<number> | null {
  const numeric = namesToNumbers(field.replace(/-sun(?![a-z\d])/gi, "-7"), DAY_NAMES, 0);
  const days = parseField(numeric.replace(/(?<![\d/-])7(?![\d/-])/g, "0"), 0, 6, 7);
  if (days?.delete(7)) days.add(0);
  return days;
}

/**
 * Parse a cron field into a set of allowed values
 * Supports: *, N, N-M, N/step, *, /step
 */
function parseField(
  field: string,
  min: number,
  max: number,
  maxRangeEnd = max,
): Set<number> | null {
  const values = new Set<number>();

  // Split by comma for multiple values
  const parts = field.split(",");

  for (const part of parts) {
    const trimmed = part.trim();

    // Wildcard with optional step: * or */N
    if (trimmed === "*" || trimmed.startsWith("*/")) {
      if (trimmed !== "*" && !/^\*\/\d+$/.test(trimmed)) return null;
      const step = trimmed === "*" ? 1 : Number(trimmed.slice(2));
      if (!Number.isSafeInteger(step) || step < 1) return null;

      for (let i = min; i <= max; i += step) {
        values.add(i);
      }
      continue;
    }

    // Range with optional step: N-M or N-M/step
    const rangeMatch = trimmed.match(/^(\d+)-(\d+)(?:\/(\d+))?$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      const step = rangeMatch[3] ? parseInt(rangeMatch[3], 10) : 1;

      if (isNaN(start) || isNaN(end) || isNaN(step) || step < 1) return null;
      if (start < min || end > maxRangeEnd || start > end) return null;

      for (let i = start; i <= end; i += step) {
        values.add(i);
      }
      continue;
    }

    // Single value with optional step: N or N/step
    const singleMatch = trimmed.match(/^(\d+)(?:\/(\d+))?$/);
    if (singleMatch) {
      const value = parseInt(singleMatch[1], 10);

      if (isNaN(value) || value < min || value > max) return null;

      if (singleMatch[2]) {
        // N/step means starting from N, every step
        const step = parseInt(singleMatch[2], 10);
        if (isNaN(step) || step < 1) return null;

        for (let i = value; i <= max; i += step) {
          values.add(i);
        }
      } else {
        values.add(value);
      }
      continue;
    }

    // Invalid field
    return null;
  }

  return values.size > 0 ? values : null;
}

/**
 * Validate a cron expression
 * Returns true if valid, false otherwise
 */
export function validateCronExpression(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;

  const [minute, hour, day, month, dow] = parts;

  return (
    parseField(minute, 0, 59) !== null &&
    parseField(hour, 0, 23) !== null &&
    parseField(day, 1, 31) !== null &&
    parseMonthField(month) !== null &&
    parseDayOfWeekField(dow) !== null
  );
}

export function validateCronTimeZone(timeZone?: string): boolean {
  if (!timeZone?.trim()) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timeZone.trim() }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function getCronScheduleError(schedule: CronSchedule): string | undefined {
  if (schedule.kind !== "cron") return undefined;
  if (!validateCronExpression(schedule.expr))
    return "Schedule must be a valid five-field cron expression.";
  if (!validateCronTimeZone(schedule.tz)) return "Schedule timezone must be a valid IANA timezone.";
  return undefined;
}

/**
 * Common cron presets for the UI
 */
export const CRON_PRESETS = [
  { label: "Every minute", value: "* * * * *" },
  { label: "Every 5 minutes", value: "*/5 * * * *" },
  { label: "Every 15 minutes", value: "*/15 * * * *" },
  { label: "Every 30 minutes", value: "*/30 * * * *" },
  { label: "Every hour", value: "0 * * * *" },
  { label: "Every 2 hours", value: "0 */2 * * *" },
  { label: "Every 6 hours", value: "0 */6 * * *" },
  { label: "Daily at midnight", value: "0 0 * * *" },
  { label: "Daily at 9:00 AM", value: "0 9 * * *" },
  { label: "Daily at 6:00 PM", value: "0 18 * * *" },
  { label: "Weekdays at 9:00 AM", value: "0 9 * * 1-5" },
  { label: "Weekly on Sunday", value: "0 0 * * 0" },
  { label: "Weekly on Monday", value: "0 0 * * 1" },
  { label: "Monthly on the 1st", value: "0 0 1 * *" },
  { label: "Monthly on the 15th", value: "0 0 15 * *" },
] as const;
