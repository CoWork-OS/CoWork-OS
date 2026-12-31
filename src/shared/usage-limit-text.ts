import { getModelAccessDescriptor } from "./model-access";
import type { LLMProviderType } from "./types";
import {
  agentOfPlan,
  CHATGPT_PLAN,
  CLAUDE_CODE_PLAN,
  type UsageLimitWait,
} from "./usage-limit-wait";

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

/** Keeps "2 h 10 min" on one line. */
const NBSP = String.fromCharCode(160);

/** "less than a minute", "25 min", "2 h 10 min", "3 days". */
export function formatWait(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes}${NBSP}min`;
  if (minutes >= 48 * 60) return `${Math.round(minutes / (24 * 60))}${NBSP}days`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}${NBSP}h${rest ? `${NBSP}${rest}${NBSP}min` : ""}`;
}

/** The plan or provider in the words the rest of the app uses. */
export function planName(provider: string): string {
  if (provider === CHATGPT_PLAN) return "ChatGPT";
  if (provider === CLAUDE_CODE_PLAN) return "Claude Code";
  const agent = agentOfPlan(provider);
  if (agent !== undefined) return agent;
  return getModelAccessDescriptor(provider as LLMProviderType).name;
}

export function limitHasReset(wait: UsageLimitWait, now: number): boolean {
  return wait.resetsAt !== undefined && wait.resetsAt <= now;
}

/** One line on where the session stands, for lists and notifications. */
export function describeUsageLimit(wait: UsageLimitWait, now = Date.now()): string {
  if (wait.next && wait.next.at > now) {
    const at = formatLimitTime(wait.next.at, now);
    return wait.next.how === "continue" ? `Continues at ${at}` : `Reminder at ${at}`;
  }
  if (wait.next)
    return wait.next.how === "continue" ? "Continues in a moment" : "The limit has reset";
  if (limitHasReset(wait, now)) return "The limit has reset";
  return wait.resetsAt === undefined
    ? "Usage limit reached"
    : `Limit resets at ${formatLimitTime(wait.resetsAt, now)}`;
}
