/**
 * Continues sessions that stopped at a plan's usage limit, or reminds the person, once the wait
 * they asked for is over. The rules are in src/shared/usage-limit-wait.ts; the executor reports
 * each limit through the daemon, and a restart brings the waits back.
 */

import { createHash } from "crypto";
import {
  describeUsageLimit,
  formatLimitTime,
  limitHasReset,
  planName,
} from "../../shared/usage-limit-text";
import type { ClaudeCodeLimits } from "../../shared/claude-code-runtime";
import {
  answerEndsLimit,
  CLAUDE_CODE_PLAN,
  continueAfterLimitMessage,
  figuresEndLimit,
  liftEarly,
  limitReached,
  MAX_USAGE_LIMITS,
  MAX_WAIT_MS,
  planWait,
  readStoredUsageLimits,
  TOO_LATE_TO_CONTINUE_MS,
  type ModelAnswer,
  type OtherFailure,
  type UsageLimitHit,
  type UsageLimitState,
  type UsageLimitWait,
} from "../../shared/usage-limit-wait";
import type { WatchedSession } from "../../shared/pull-request-watch";
import { createLogger } from "../utils/logger";

const logger = createLogger("UsageLimit");

/** Nothing continues while the app is still starting. */
const FIRST_LOOK_DELAY_MS = 20_000;
/** A sleeping computer stops timers, so the clock is read again at least this often. */
const MAX_TIMER_MS = 60_000;
const MIN_TIMER_MS = 250;
/** Sessions that share a plan would otherwise all start in the same second. */
const BETWEEN_STARTS_MS = 20_000;
const BUSY_RETRY_MS = 60_000;
/** How often Claude Code is asked whether its plan has room again while a reminder is set. */
export const READ_FIGURES_MS = 15 * 60_000;

export interface UsageLimitServiceDeps {
  load(): unknown;
  save(value: UsageLimitState): boolean;
  /** What the session can take now; null when it is gone or isn't the person's to continue. */
  session(taskId: string): WatchedSession | null;
  /** Its last run ended with the whole result, so there is nothing to continue. */
  finished(taskId: string): boolean;
  continue(taskId: string, message: string, messageId: string): Promise<void>;
  tell(taskId: string, notice: { title: string; message: string }): void | Promise<void>;
  changed(state: UsageLimitState): void;
  /** Reads Claude Code's plan figures again; they come back through `figures`. */
  readClaudeCodeFigures?(): Promise<unknown>;
  now?: () => number;
}

export class UsageLimitService {
  private readonly waits = new Map<string, UsageLimitWait>();
  /** Not before this moment, whatever the wait says. */
  private readonly notBefore = new Map<string, number>();
  private always = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private looking = false;
  private nextStartAt = 0;
  private figuresReadAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: UsageLimitServiceDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const stored = readStoredUsageLimits(this.deps.load(), this.now());
    this.always = stored.always;
    for (const wait of stored.waits) this.waits.set(wait.taskId, wait);
    this.nextStartAt = this.now() + FIRST_LOOK_DELAY_MS;
    this.schedule();
  }

  stop(): void {
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  state(): UsageLimitState {
    return {
      waits: [...this.waits.values()].sort((a, b) => b.hitAt - a.hitAt),
      always: this.always,
    };
  }

  find(taskId: string): UsageLimitWait | undefined {
    return this.waits.get(taskId);
  }

  /** A small request beside the answer can be refused although the session did its work. */
  ended(taskId: string): void {
    if (this.waits.has(taskId) && this.deps.finished(taskId) && this.drop(taskId)) this.publish();
  }

  /** What the session's model just did: refused at a limit, answered, or failed otherwise. */
  report(taskId: string, hit: UsageLimitHit | OtherFailure | ModelAnswer | null): void {
    if (hit && "answered" in hit) {
      const answer = hit;
      const ended = this.drop(taskId);
      const lifted = this.lift((wait) => answerEndsLimit(wait, answer));
      if (ended && !lifted) this.publish();
      return;
    }
    if (hit && "failed" in hit) {
      // A wait the person set for this same model still stands.
      const wait = this.waits.get(taskId);
      if (wait?.next && (!wait.modelKey || wait.modelKey === hit.modelKey)) return;
      hit = null;
    }
    if (!hit) {
      if (this.drop(taskId)) this.publish();
      return;
    }
    const session = this.deps.session(taskId);
    if (!session || (session.state === "idle" && this.deps.finished(taskId))) return;
    const previous = this.waits.get(taskId);
    const wait = limitReached({
      taskId,
      hit,
      previous,
      always: this.always,
      canContinue: session.canAsk,
      now: this.now(),
    });
    this.put(wait);
    if (wait.problem === "still_limited" && !previous?.problem)
      void this.tell(taskId, {
        title: `Still at the ${planName(wait.provider)} limit`,
        message:
          "CoWork OS continued this session, and it was refused again. Open it to choose another model or a later time.",
      });
  }

  /** All figures of a plan were read. They can show that its limit ended early. */
  figures(provider: string, limits: ClaudeCodeLimits): void {
    this.lift((wait) => wait.provider === provider && figuresEndLimit(wait.hitAt, limits));
  }

  private lift(over: (wait: UsageLimitWait) => boolean): boolean {
    let lifted = false;
    for (const wait of this.waits.values()) {
      const next = over(wait) ? liftEarly(wait, this.now()) : undefined;
      if (!next) continue;
      // In place, so the order of the list stays.
      this.waits.set(wait.taskId, next);
      lifted = true;
    }
    if (lifted) {
      this.publish();
      this.schedule();
    }
    return lifted;
  }

  /** Nobody may be looking at the figures, and the person asked to be told. */
  private readFigures(): void {
    const now = this.now();
    const asked = [...this.waits.values()].some(
      (wait) =>
        wait.provider === CLAUDE_CODE_PLAN &&
        wait.next !== undefined &&
        wait.resetsAt !== undefined &&
        wait.resetsAt > now,
    );
    if (!asked || now - this.figuresReadAt < READ_FIGURES_MS) return;
    this.figuresReadAt = now;
    void this.deps
      .readClaudeCodeFigures?.()
      .catch((error: unknown) => logger.warn("Claude Code's figures could not be read:", error));
  }

  /** The person asks to go on after the reset, or at a time they picked. */
  wait(taskId: string, at?: number): UsageLimitState {
    const session = this.deps.session(taskId);
    const current = this.waits.get(taskId);
    if (!session || !current) throw new Error("This session isn't stopped at a limit any more.");
    if (at !== undefined && at > this.now() + MAX_WAIT_MS)
      throw new Error("Pick a time within the next month.");
    const next = planWait({ ...current, continued: 0 }, session.canAsk, this.now(), at);
    if (!next.next) throw new Error("The provider didn't say when the limit resets. Pick a time.");
    this.put(next);
    return this.state();
  }

  cancel(taskId: string): UsageLimitState {
    const current = this.waits.get(taskId);
    if (current?.next) {
      const { next: _next, ...rest } = current;
      this.put({ ...rest, continued: 0 });
    }
    return this.state();
  }

  /** Turning it on includes the sessions that are stopped at a limit right now. */
  setAlways(always: boolean): UsageLimitState {
    this.always = always;
    if (always) {
      const now = this.now();
      for (const wait of this.waits.values()) {
        const session = this.deps.session(wait.taskId);
        const upcoming = wait.resetsAt !== undefined && wait.resetsAt > now;
        if (!wait.next && !wait.problem && upcoming && session?.canAsk)
          this.waits.set(wait.taskId, planWait(wait, true, now));
      }
    }
    this.publish();
    this.schedule();
    return this.state();
  }

  private dueAt(wait: UsageLimitWait): number {
    const at = Math.max(wait.next?.at ?? Infinity, this.notBefore.get(wait.taskId) ?? 0);
    return wait.next?.how === "continue" ? Math.max(at, this.nextStartAt) : at;
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.started || this.looking) return;
    const next = Math.min(...[...this.waits.values()].map((wait) => this.dueAt(wait)));
    if (!Number.isFinite(next)) return;
    const delay = Math.min(MAX_TIMER_MS, Math.max(MIN_TIMER_MS, next - this.now()));
    this.timer = setTimeout(() => void this.lookAtDue(), delay);
    this.timer.unref?.();
  }

  async lookAtDue(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      // A copy, because finishing a wait changes the map.
      const waiting = [...this.waits.keys()];
      for (const taskId of waiting) {
        const wait = this.waits.get(taskId);
        if (!this.started) return;
        if (!wait?.next || this.dueAt(wait) > this.now()) continue;
        try {
          await this.finish(wait, wait.next);
        } catch (error) {
          logger.warn(`The wait of session ${taskId} could not be finished:`, error);
          this.notBefore.set(taskId, this.now() + BUSY_RETRY_MS);
        }
      }
      this.readFigures();
    } finally {
      this.looking = false;
      this.schedule();
    }
  }

  private async finish(
    wait: UsageLimitWait,
    next: NonNullable<UsageLimitWait["next"]>,
  ): Promise<void> {
    const { taskId } = wait;
    const plan = planName(wait.provider);
    const session = this.deps.session(taskId);
    if (!session) {
      if (this.drop(taskId)) this.publish();
      return;
    }
    // The person went on by themselves. If the model answers, the wait goes away with it.
    if (session.state === "busy" || session.state === "waiting") {
      this.notBefore.set(taskId, this.now() + BUSY_RETRY_MS);
      return;
    }
    const { next: _next, problem: _problem, ...rest } = wait;
    if (next.how === "remind" || !session.canAsk) {
      const reset = limitHasReset(rest, this.now());
      this.put(reset ? rest : { ...rest, problem: "reminded" });
      await this.tell(taskId, {
        title: reset ? `The ${plan} limit has reset` : `The wait for the ${plan} limit is over`,
        message: "Open the session and press Continue to go on.",
      });
      return;
    }
    const problem =
      session.state === "stopped"
        ? "stopped"
        : this.now() - next.at > TOO_LATE_TO_CONTINUE_MS
          ? "too_late"
          : undefined;
    if (problem) {
      this.put({ ...rest, problem });
      await this.tell(taskId, {
        title: `The wait for the ${plan} limit is over`,
        message:
          problem === "stopped"
            ? "You stopped this session, so CoWork OS didn't continue it. Open it to go on."
            : "CoWork OS wasn't running at the time, so it didn't continue this session. Open it to go on.",
      });
      return;
    }
    // Stored before the message goes out: after a crash the session isn't continued twice.
    const continuing: UsageLimitWait = { ...rest, continued: wait.continued + 1 };
    this.put(continuing);
    this.nextStartAt = this.now() + BETWEEN_STARTS_MS;
    const messageId = `usage-limit-${createHash("sha256")
      .update(`${taskId}\n${next.at}\n${continuing.continued}`)
      .digest("hex")
      .slice(0, 32)}`;
    try {
      await this.deps.continue(taskId, continueAfterLimitMessage(plan), messageId);
    } catch (error) {
      logger.warn(`Couldn't continue session ${taskId}:`, error);
      if (this.waits.get(taskId) !== continuing) return;
      this.put({ ...continuing, problem: "not_sent" });
      await this.tell(taskId, {
        title: "Couldn't continue a session",
        message: `The wait for the ${plan} limit is over, but the session didn't take the message. Open it to go on.`,
      });
    }
  }

  private async tell(taskId: string, notice: { title: string; message: string }): Promise<void> {
    try {
      await this.deps.tell(taskId, notice);
    } catch (error) {
      logger.warn("Couldn't show a usage limit notice:", error);
    }
  }

  private put(wait: UsageLimitWait): void {
    this.waits.delete(wait.taskId);
    this.waits.set(wait.taskId, wait);
    this.notBefore.delete(wait.taskId);
    // The oldest one nobody waits for makes room.
    if (this.waits.size > MAX_USAGE_LIMITS) {
      const spare = [...this.waits.values()].find((entry) => !entry.next && entry !== wait);
      if (spare) this.waits.delete(spare.taskId);
    }
    this.publish();
    this.schedule();
  }

  private drop(taskId: string): boolean {
    this.notBefore.delete(taskId);
    return this.waits.delete(taskId);
  }

  private publish(): void {
    const state = this.state();
    try {
      if (!this.deps.save(state)) logger.warn("Usage limit waits could not be saved.");
    } catch (error) {
      logger.warn("Usage limit waits could not be saved:", error);
    }
    this.deps.changed(state);
  }
}

let current: UsageLimitService | null = null;

export function setUsageLimitService(service: UsageLimitService | null): void {
  current = service;
}

/** For those who read a plan's figures; see UsageLimitService.figures. */
export function reportPlanFigures(provider: string, limits: ClaudeCodeLimits): void {
  current?.figures(provider, limits);
}

/** What to say about a session that ended at a usage limit, in place of "Failed". */
export function usageLimitAlert(
  taskId: string,
  now = Date.now(),
): { label: string; message: string } | undefined {
  const wait = current?.find(taskId);
  if (!wait) return undefined;
  const plan = planName(wait.provider);
  const reset =
    wait.resetsAt !== undefined && wait.resetsAt > now
      ? ` It resets at ${formatLimitTime(wait.resetsAt, now)}.`
      : "";
  return {
    label: `${plan} limit reached`,
    message: wait.next
      ? `${describeUsageLimit(wait, now)}.`
      : `The session stopped before it was finished.${reset} Open it to continue later or with another model.`,
  };
}
