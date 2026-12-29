/**
 * Recognizes "you have used up your plan for now" among provider errors, and reads when it
 * resets. A reset time is only ever what the provider stated: a guess would start a session
 * too early, or make a person wait for nothing.
 */

import { USAGE_LIMIT_TEXT } from "../../../shared/usage-limit-wait";

const MINUTE_MS = 60_000;
/** A longer wait than this is not a throttle that a retry in the same turn could sit out. */
export const LONG_LIMIT_WAIT_MS = 5 * MINUTE_MS;
/** Monthly allowances are the longest known. Anything later is a misread number. */
const MAX_RESET_AHEAD_MS = 32 * 24 * 60 * MINUTE_MS;
const MAX_NODES = 40;

const USAGE_LIMIT_CODES = new Set([
  "usage_limit_reached",
  "subscription_sharing_usage_limit_exceeded",
  "subscription_sharing_workplace_individual_usage_limit_exceeded",
  "gousagelimiterror",
  "freeusagelimiterror",
]);

const RESET_AT_KEYS = new Set(["limitresetsat", "resets_at", "resetsat", "reset_at", "resetat"]);
const RESET_IN_KEYS = new Set([
  "resets_in_seconds",
  "reset_after_seconds",
  "resetsinseconds",
  "resetafterseconds",
]);
const RESET_HEADERS = ["anthropic-ratelimit-unified-reset", "x-ratelimit-reset"];

type Entry = Record<string, unknown>;

const asRecord = (value: unknown): Entry | null =>
  value !== null && typeof value === "object" ? (value as Entry) : null;

function header(headers: unknown, name: string): string | undefined {
  const record = asRecord(headers);
  if (!record) return undefined;
  const raw =
    typeof record.get === "function"
      ? (record.get as (key: string) => unknown)(name)
      : Object.entries(record).find(([key]) => key.toLowerCase() === name)?.[1];
  return raw === null || raw === undefined ? undefined : String(raw).trim() || undefined;
}

/** A moment given as an ISO date with its time zone, or as Unix seconds or milliseconds. */
function moment(value: unknown): number | undefined {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/i.test(value))
    return Date.parse(value);
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)
        ? Number(value)
        : Number.NaN;
  if (number >= 1e12) return number;
  if (number >= 1e9) return number * 1000;
  return undefined;
}

const UNIT_MS: Record<string, number> = {
  d: 24 * 60 * MINUTE_MS,
  h: 60 * MINUTE_MS,
  m: MINUTE_MS,
  s: 1000,
};
const DURATION_PART =
  /(\d+(?:\.\d+)?)\s*(milliseconds?|ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/gi;

/** "7m12.5s", "1 hour 5 minutes", "~94 min". */
function duration(text: string): number | undefined {
  let total: number | undefined;
  for (const [, amount, unit] of text.matchAll(DURATION_PART)) {
    const size = /^m(?:s|illi)/i.test(unit) ? 1 : UNIT_MS[unit[0].toLowerCase()];
    total = (total ?? 0) + Number(amount) * size;
  }
  return total;
}

function resetFromText(text: string, now: number): number | undefined {
  const field = /["']?resets?_?at["']?\s*[:=]\s*["']?([\dT:.Z+-]+)/i.exec(text);
  const stated = field && moment(field[1]);
  if (stated) return stated;
  const seconds = /["']?resets?_(?:in|after)_seconds["']?\s*[:=]\s*(\d+(?:\.\d+)?)/i.exec(text);
  if (seconds) return now + Number(seconds[1]) * 1000;
  // A date without a time zone could be off by most of a day, so only UTC ones count.
  const date =
    /\b(?:regain access|resets?|try again)\b[^.\n]{0,30}?(\d{4}-\d{2}-\d{2})(?:T|\s+(?:at\s+)?)(\d{2}:\d{2}(?::\d{2})?)\s*(?:UTC|Z)\b/i.exec(
      text,
    );
  if (date) return Date.parse(`${date[1]}T${date[2]}Z`);
  const wait =
    /\b(?:try again|retry|resets?|reset after)\s+(?:in|after)\s+(?:about\s+|~\s*)?((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?){1,4})/i.exec(
      text,
    );
  const ms = wait && duration(wait[1]);
  return ms === null || ms === undefined ? undefined : now + ms;
}

function resetFromHeaders(headers: unknown, now: number): number | undefined {
  // How long to wait is the answer to this request. The others describe a window, which may not
  // be the one that refused it, so they count only while that window is used up.
  const ms = Number(header(headers, "retry-after-ms") ?? Number.NaN);
  if (Number.isFinite(ms)) return now + ms;
  const after = header(headers, "retry-after");
  if (after !== undefined) {
    const seconds = Number(after);
    const at = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(after);
    if (Number.isFinite(at)) return at;
  }
  if (Number(header(headers, "x-ratelimit-remaining") ?? 0) > 0) return undefined;
  for (const name of RESET_HEADERS) {
    const at = moment(header(headers, name));
    if (at !== undefined) return at;
  }
  return undefined;
}

/** When the limit behind this error resets, if the provider said so. */
export function readLimitReset(error: unknown, now = Date.now()): number | undefined {
  const inRange = (at: number | undefined): number | undefined =>
    at !== undefined &&
    Number.isFinite(at) &&
    at >= now - MINUTE_MS &&
    at <= now + MAX_RESET_AHEAD_MS
      ? Math.round(at)
      : undefined;
  if (typeof error === "string") return inRange(resetFromText(error, now));

  // Structured fields are exact and headers nearly so. Words are often rounded to minutes.
  const texts: string[] = [];
  let fromHeaders: number | undefined;
  const pending: unknown[] = [error];
  for (let index = 0; index < pending.length && index < MAX_NODES; index += 1) {
    const entry = asRecord(pending[index]);
    if (!entry) continue;
    for (const [key, value] of Object.entries(entry)) {
      const name = key.toLowerCase();
      const at = RESET_AT_KEYS.has(name)
        ? inRange(moment(value))
        : RESET_IN_KEYS.has(name) && Number.isFinite(Number(value))
          ? inRange(now + Number(value) * 1000)
          : undefined;
      if (at !== undefined) return at;
    }
    fromHeaders ??= inRange(resetFromHeaders(entry.headers, now));
    if (typeof entry.message === "string") texts.push(entry.message);
    for (const key of ["cause", "error", "errorData", "metadata", "data", "body", "response"]) {
      const child = asRecord(entry[key]);
      if (child && !pending.includes(child)) pending.push(child);
    }
  }
  if (fromHeaders !== undefined) return fromHeaders;
  for (const text of texts) {
    const at = inRange(resetFromText(text, now));
    if (at !== undefined) return at;
  }
  return undefined;
}

/** Whether a provider's code or words say that a plan's allowance is used up. */
export function saysUsageLimitReached(identifiers: ReadonlySet<string>, text: string): boolean {
  for (const code of USAGE_LIMIT_CODES) if (identifiers.has(code)) return true;
  return USAGE_LIMIT_TEXT.test(text);
}
