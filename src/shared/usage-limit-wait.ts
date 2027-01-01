/**
 * What CoWork does about a session that stopped because a plan's usage limit was reached.
 *
 * - A session continues without the person only if they asked for it, in the session or for every
 *   session, and only at a time that the provider stated or the person picked, or as soon as the
 *   plan is seen to work again before the stated time.
 * - Agents that take messages only from the person are never started: they get a reminder.
 * - Continuing never changes the model. Sending the conversation elsewhere is the person's choice.
 */

import { isClaudeCodeRuntime, type ClaudeCodeLimits } from "./claude-code-runtime";
import { isPersonalRuntime, personalRuntimeName } from "./connected-agents";
import { formatUsageLimitNoticeMessage } from "./runtime-notice-message";
import type { Task } from "./types";

export const USAGE_LIMIT_CHANNELS = {
  GET: "usage-limits:get",
  WAIT: "usage-limits:wait",
  CANCEL: "usage-limits:cancel",
  SET_ALWAYS: "usage-limits:set-always",
  CHANGED: "usage-limits:changed",
} as const;

/** The daemon's event: a task id and a UsageLimitHit, an OtherFailure, or null once the model answers. */
export const USAGE_LIMIT_EVENT = "usage_limit";

/**
 * A provider's words for "this plan is used up". "Usage limit" on its own also names a setting,
 * so the text must say that it was reached. A machine's memory or CPU limit is no plan.
 */
export const USAGE_LIMIT_TEXT =
  /\b(?:hit|reached|exceeded|exhausted)\b[^.\n]{0,60}\b(?<!\b(?:memory|ram|heap|swap|cpu|gpu|disk|storage|resource) )usage limits?\b|\b(?<!\b(?:memory|ram|heap|swap|cpu|gpu|disk|storage|resource) )usage limits?\b[^.\n]{0,40}\b(?:hit|reached|exceeded|exhausted)\b|\b(?:usage_limit_reached|subscription_sharing_\w*usage_limit_exceeded|gousagelimiterror|freeusagelimiterror)\b|free-models-per-day/i;

/** Plans that aren't a model provider's own name. */
export const CHATGPT_PLAN = "chatgpt";
export const CLAUDE_CODE_PLAN = "claude-code";
const AGENT_PLAN = "agent:";
/** The account behind an agent the person added, by the name they see. */
export const agentPlan = (name: string): string => `${AGENT_PLAN}${name}`;
export const agentOfPlan = (provider: string): string | undefined =>
  provider.startsWith(AGENT_PLAN) ? provider.slice(AGENT_PLAN.length) : undefined;

/** Resets are often rounded to a minute, and a request that comes too early is refused again. */
export const AFTER_RESET_MS = 60_000;
/** Continued this often without one answer from the model, the wait is over. */
export const MAX_CONTINUED_IN_A_ROW = 3;
/** The furthest a person can pick; monthly allowances are the longest limits there are. */
export const MAX_WAIT_MS = 32 * 24 * 60 * 60_000;
/**
 * CoWork was closed when the wait ended. Later than this, the person has moved on, so they are
 * reminded instead of finding a session at work that they no longer had in mind.
 */
export const TOO_LATE_TO_CONTINUE_MS = 12 * 60 * 60_000;
/** Without a wait, a limit this old says nothing about today. */
const FORGET_AFTER_MS = 35 * 24 * 60 * 60_000;
export const MAX_USAGE_LIMITS = 200;

/** What the main process learned from the refused request. */
export interface UsageLimitHit {
  /** A provider type, CHATGPT_PLAN, CLAUDE_CODE_PLAN or an agentPlan. */
  provider: string;
  modelKey?: string;
  /** When it resets. Missing when the provider didn't say. */
  resetsAt?: number;
}

/** A later run ended for a reason other than the plan. */
export interface OtherFailure {
  failed: true;
  modelKey?: string;
}

/** The model answered, so its plan isn't used up, whatever an earlier refusal said. */
export interface ModelAnswer {
  answered: true;
  /** A provider type. */
  provider: string;
  modelKey?: string;
  /** When the answered request was sent. */
  askedAt: number;
}

export interface UsageLimitWait extends UsageLimitHit {
  taskId: string;
  hitAt: number;
  /** What happens next without the person, and when. */
  next?: { at: number; how: "continue" | "remind" };
  /** How often CoWork continued since the model last answered. */
  continued: number;
  /** Why a wait ended without the session going on. */
  problem?: "still_limited" | "not_sent" | "too_late" | "stopped" | "reminded";
}

export interface UsageLimitState {
  waits: UsageLimitWait[];
  /** Every session that stops at a limit continues after the reset, without being asked. */
  always: boolean;
}

/** The next wait, or undefined when it has no time to wait for. */
export function planWait(
  wait: UsageLimitWait,
  canContinue: boolean,
  now: number,
  at?: number,
): UsageLimitWait {
  const reset = wait.resetsAt === undefined ? undefined : wait.resetsAt + AFTER_RESET_MS;
  const when = at ?? reset;
  if (when === undefined) return wait;
  const { problem: _problem, ...rest } = wait;
  return {
    ...rest,
    next: { at: Math.max(when, now), how: canContinue ? "continue" : "remind" },
  };
}

/**
 * Whether an answer in some session shows that this limit is over. The plan alone isn't enough:
 * many plans have a limit of their own for a single model.
 */
export function answerEndsLimit(wait: UsageLimitWait, answer: ModelAnswer): boolean {
  return (
    (wait.provider === CHATGPT_PLAN ? "openai" : wait.provider) === answer.provider &&
    wait.modelKey !== undefined &&
    wait.modelKey === answer.modelKey &&
    answer.askedAt > wait.hitAt
  );
}

/** A plan that lets work through again has room on every limit, not a rounded-off last percent. */
const ROOM_BELOW_PERCENT = 90;

/** Whether all figures of a plan, read at `checkedAt`, show that this limit is over. */
export function figuresEndLimit(wait: UsageLimitWait, limits: ClaudeCodeLimits): boolean {
  return (
    limits.state === "available" &&
    !limits.unreadable &&
    limits.failedAt === undefined &&
    limits.checkedAt !== undefined &&
    limits.checkedAt > wait.hitAt &&
    limits.windows.length > 0 &&
    limits.windows.every(({ percent }) => percent < ROOM_BELOW_PERCENT)
  );
}

/**
 * The limit ended before the stated time. A wait for that time ends now; a time the person picked
 * stays. Undefined when nothing changes: CoWork goes on early only once, because a refusal after
 * that shows that the sign was wrong.
 */
export function liftEarly(wait: UsageLimitWait, now: number): UsageLimitWait | undefined {
  const { resetsAt, next } = wait;
  if (wait.continued > 0 || (resetsAt !== undefined && resetsAt <= now)) return undefined;
  if (resetsAt === undefined && next) return undefined;
  const picked = next !== undefined && next.at !== (resetsAt ?? 0) + AFTER_RESET_MS;
  return { ...wait, resetsAt: now, ...(next && !picked ? { next: { ...next, at: now } } : {}) };
}

/** A session was refused at a limit: for the first time, or again after it continued. */
export function limitReached(input: {
  taskId: string;
  hit: UsageLimitHit;
  previous?: UsageLimitWait;
  always: boolean;
  canContinue: boolean;
  now: number;
}): UsageLimitWait {
  const { hit, previous, now } = input;
  const continued = previous?.continued ?? 0;
  const wait: UsageLimitWait = {
    taskId: input.taskId,
    provider: hit.provider,
    ...(hit.modelKey ? { modelKey: hit.modelKey } : {}),
    ...(hit.resetsAt !== undefined ? { resetsAt: hit.resetsAt } : {}),
    hitAt: now,
    continued,
  };
  if (continued >= MAX_CONTINUED_IN_A_ROW) return { ...wait, problem: "still_limited" };
  // The person tried early while a wait was set: it still stands, at the newer reset if known.
  const asked =
    (input.always && input.canContinue) || continued > 0 || previous?.next !== undefined;
  if (!asked) return wait;
  if (hit.resetsAt !== undefined) return planWait(wait, input.canContinue, now);
  if (previous?.next && previous.next.at > now) return { ...wait, next: previous.next };
  return continued > 0 ? { ...wait, problem: "still_limited" } : wait;
}

/**
 * Whether the person moved the session to another model or program since it was refused. Only their own
 * choice for this conversation counts; without one, the default may be written differently.
 */
export function choseAnotherModel(
  task: Pick<Task, "agentConfig"> | null | undefined,
  wait: UsageLimitWait,
): boolean {
  const config = task?.agentConfig;
  // In the person's own program, that program counts and not a model picked earlier.
  if (isPersonalRuntime(config))
    return (
      wait.provider !==
      (isClaudeCodeRuntime(config) ? CLAUDE_CODE_PLAN : agentPlan(personalRuntimeName(config)))
    );
  if (!config?.modelPinned) return false;
  if (wait.provider === CLAUDE_CODE_PLAN || agentOfPlan(wait.provider) !== undefined) return true;
  const refused = wait.provider === CHATGPT_PLAN ? "openai" : wait.provider;
  return (
    (config.providerType !== undefined && config.providerType !== refused) ||
    (config.modelKey !== undefined &&
      wait.modelKey !== undefined &&
      config.modelKey !== wait.modelKey)
  );
}

/** Waits that a restart brings back: whatever can't be read is left out. */
export function readStoredUsageLimits(value: unknown, now: number): UsageLimitState {
  const stored = value as { waits?: unknown; always?: unknown } | undefined;
  const time = (at: unknown): at is number => typeof at === "number" && Number.isFinite(at);
  const waits = (Array.isArray(stored?.waits) ? stored.waits : []).filter(
    (wait: Partial<UsageLimitWait> | null): wait is UsageLimitWait =>
      !!wait &&
      typeof wait.taskId === "string" &&
      typeof wait.provider === "string" &&
      time(wait.hitAt) &&
      time(wait.continued) &&
      (wait.resetsAt === undefined || time(wait.resetsAt)) &&
      (wait.next === undefined ||
        (time(wait.next?.at) && (wait.next.how === "continue" || wait.next.how === "remind"))) &&
      (wait.next !== undefined || now - wait.hitAt < FORGET_AFTER_MS),
  );
  return { waits: waits.slice(-MAX_USAGE_LIMITS), always: stored?.always === true };
}

/** The message that continues the session. */
export function continueAfterLimitMessage(plan: string): string {
  return formatUsageLimitNoticeMessage(plan);
}

/** Sent as the person's own message when they press Continue. */
export const CONTINUE_AFTER_LIMIT =
  "A usage limit stopped you before you finished. Continue from where you left off.";
