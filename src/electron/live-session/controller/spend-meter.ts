/**
 * Spending and time limits of one live session, on top of LiveBudget.
 *
 * - Token-priced realtime models: a worst-case hold is reserved for every response (before
 *   it is released when responses are held, else when it starts) and reconciled once with
 *   the reported usage; missing usage keeps the hold.
 * - Minute-priced models: connected time is charged as it passes.
 * - Voice pipeline, `look` and quick checks: each model call reserves its own bounded hold
 *   and is reconciled with that call's usage; a call that reports no usage is charged its
 *   whole hold. A call to an unpriced model can't be counted: the pill then says spend isn't
 *   fully tracked, and the session relies on the minutes cap for it.
 * - A response whose hold was refused at a limit is still recorded when it finishes: the
 *   provider ran it, so its usage (or its hold) is charged even past the cap.
 * - Every provider counts connected time toward the session minutes cap.
 * Any failure to admit spend ends the session (onLimit); nothing is admitted on error.
 */
import { LiveBudgetError, worstCaseResponseMicros, type LiveBudget } from "../live-budget";
import type { LivePriceRow } from "../live-pricing";
import type { LiveUsage } from "../adapters/types";

export type LiveBudgetLike = Pick<
  LiveBudget,
  | "configure"
  | "openSession"
  | "reserve"
  | "reconcile"
  | "recordUnheld"
  | "chargeMinutes"
  | "status"
>;

/**
 * tokens: per-response holds; minutes: charged by connected time; per_call: each model call
 * is metered (voice pipeline); untracked: no reviewed price, minutes cap only.
 */
export type LiveSpendMode = "tokens" | "minutes" | "per_call" | "untracked";

/** Usage of one CoWork model call (inclusive input count, cached is a subset). */
export interface LiveCallUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
}

export interface LiveCallBounds {
  /** Most input tokens the call can send (already enforced by the caller). */
  maxInputTokens: number;
  maxOutputTokens: number;
}

/** A row that only counts connected time (no money). */
export function timeOnlyRow(provider: LivePriceRow["provider"], model: string): LivePriceRow {
  return {
    provider,
    model,
    reviewedAt: "",
    expiresAt: "",
    source: "time only",
    perMillion: { textIn: 0, audioIn: 0, imageIn: 0, cachedIn: 0, textOut: 0, audioOut: 0 },
  };
}

/** Whether a token row charges anything at all (local models are free). */
export function isPaidTokenRow(row: LivePriceRow | undefined): row is LivePriceRow {
  const p = row?.perMillion;
  return Boolean(
    p && [p.textIn, p.audioIn, p.imageIn, p.cachedIn, p.textOut, p.audioOut].some((r) => r > 0),
  );
}

/**
 * The largest provider context whose worst-case response fits `capShare` of the session cap,
 * between minContextTokens and maxContextTokens. `overheadTokens` (instructions and tool
 * specs, which sit outside the provider's truncation limit) is added to every hold.
 * Undefined when even the smallest context does not fit the whole cap.
 */
export function chooseHoldContext(
  row: LivePriceRow,
  options: {
    sessionCapUsd: number;
    maxOutputTokens: number;
    overheadTokens: number;
    maxContextTokens: number;
    minContextTokens?: number;
    capShare?: number;
  },
): { maxContextTokens: number; holdMicros: number } | undefined {
  const min = options.minContextTokens ?? 4096;
  const capMicros = Math.floor(options.sessionCapUsd * 1_000_000);
  const share = Math.floor(capMicros * (options.capShare ?? 0.25));
  const hold = (context: number) =>
    worstCaseResponseMicros(row, context + options.overheadTokens, options.maxOutputTokens);
  let low = min;
  let high = Math.max(min, options.maxContextTokens);
  if (hold(low) > capMicros) return undefined;
  if (hold(low) > share) return { maxContextTokens: low, holdMicros: hold(low) };
  // Largest context with hold <= share.
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (hold(mid) <= share) low = mid;
    else high = mid - 1;
  }
  return { maxContextTokens: low, holdMicros: hold(low) };
}

function toLiveUsage(usage: LiveCallUsage): LiveUsage {
  const input = Math.max(0, Math.floor(usage.inputTokens));
  const cached = Math.min(input, Math.max(0, Math.floor(usage.cachedTokens ?? 0)));
  return {
    inputTextTokens: input - cached,
    inputAudioTokens: 0,
    inputImageTokens: 0,
    cachedInputTokens: cached,
    outputTextTokens: Math.max(0, Math.floor(usage.outputTokens)),
    outputAudioTokens: 0,
  };
}

function limitMessage(error: unknown): string {
  if (error instanceof LiveBudgetError) {
    switch (error.code) {
      case "session_cap":
        return "Reached this session's spending cap.";
      case "lifetime_cap":
        return "Reached your Live session spending limit.";
      case "session_time":
        return "Reached this session's time limit.";
      case "blocked":
      case "invalid_ledger":
        return "Live session spending is blocked. Check the spending ledger in Settings.";
      default:
        return "Couldn't record Live session spending, so the session stopped.";
    }
  }
  return "Couldn't record Live session spending, so the session stopped.";
}

export class LiveSpendMeter {
  private keySeq = 0;
  /** A hold reserved before a held turn was released, until its response starts. */
  private readonly heldKeys: Promise<string | undefined>[] = [];
  private responseHoldMicros?: number;
  private readonly responses = new Map<string, Promise<string | undefined>>();
  private readonly pending = new Set<Promise<unknown>>();
  private lastTick: number;
  private spend = 0;
  private accounted = 0;
  private stopped = false;
  /** A call went to a model without a price, so its spend is missing from the total. */
  private unpricedCalls = false;

  constructor(
    private readonly options: {
      budget: LiveBudgetLike;
      sessionId: string;
      mode: LiveSpendMode;
      /** The realtime row (tokens or minutes); unused for per_call and untracked. */
      row?: LivePriceRow;
      /** The row connected time is charged against. */
      timeRow: LivePriceRow;
      onLimit: (message: string) => void;
      onChange?: (spendUsd: number) => void;
      now?: () => number;
    },
  ) {
    this.lastTick = this.now();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** What the session has cost so far; a reply's hold counts only once it is settled. */
  get spendUsd(): number {
    return this.spend;
  }

  /** Spend plus open holds, as the caps see it; at the end, holds without usage stay in. */
  get accountedUsd(): number {
    return this.accounted;
  }

  /** False when this session's spend can't be counted (unpriced model). */
  get tracked(): boolean {
    return this.options.mode !== "untracked";
  }

  /** False when any of the session's spend couldn't be counted (an unpriced model ran). */
  get fullyTracked(): boolean {
    return this.tracked && !this.unpricedCalls;
  }

  /** Notes a model call that can't be priced; the pill then says spend isn't fully tracked. */
  markUnpricedCall(): void {
    if (this.unpricedCalls) return;
    this.unpricedCalls = true;
    this.options.onChange?.(this.spend);
  }

  get mode(): LiveSpendMode {
    return this.options.mode;
  }

  /** The hold reserved for each realtime response (tokens mode), from the chosen context. */
  setResponseHold(micros: number): void {
    if (!Number.isSafeInteger(micros) || micros <= 0)
      throw new RangeError("A response hold must be a positive integer of micro-USD.");
    this.responseHoldMicros = micros;
  }

  async open(): Promise<void> {
    await this.options.budget.openSession(this.options.sessionId);
    this.lastTick = this.now();
  }

  /** Stops admitting new work; later limit errors are not reported again. */
  close(): void {
    this.stopped = true;
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise)).catch(() => undefined);
    return promise;
  }

  private fail(error: unknown): void {
    if (this.stopped) return;
    this.stopped = true;
    this.options.onLimit(limitMessage(error));
  }

  private nextKey(prefix: string): string {
    this.keySeq += 1;
    return `${prefix}${this.keySeq}`;
  }

  private async reserve(prefix: string, micros: number): Promise<string | undefined> {
    const key = this.nextKey(prefix);
    try {
      await this.options.budget.reserve(this.options.sessionId, key, micros);
      await this.refresh();
      return key;
    } catch (error) {
      this.fail(error);
      return undefined;
    }
  }

  /**
   * Reserves the hold for a held turn before it is released. False means the turn must be
   * discarded (the limit was reached and the session is ending).
   */
  async reserveHeldTurn(): Promise<boolean> {
    if (this.stopped) return false;
    if (this.options.mode !== "tokens" || !this.responseHoldMicros) return true;
    // A hold whose response has not started yet covers this release too: a release while
    // an earlier one is still pending may start no response of its own, and a second hold
    // would then never be settled.
    const waiting = this.heldKeys[0];
    if (waiting) return (await waiting) !== undefined;
    const key = this.track(this.reserve("r", this.responseHoldMicros));
    this.heldKeys.push(key);
    return (await key) !== undefined;
  }

  responseStarted(responseId: string): void {
    if (this.options.mode !== "tokens" || !this.responseHoldMicros) return;
    if (this.responses.has(responseId)) return;
    // A response the controller asked for uses the hold reserved for it; any other
    // response (one the provider started on its own) reserves now.
    const held = this.heldKeys.shift();
    this.responses.set(responseId, held ?? this.track(this.reserve("r", this.responseHoldMicros)));
  }

  responseDone(responseId: string, usage: LiveUsage | undefined): void {
    const key = this.responses.get(responseId);
    if (!key || !this.options.row) return;
    this.responses.delete(responseId);
    const row = this.options.row;
    const holdMicros = this.responseHoldMicros ?? 0;
    void this.track(
      key.then(async (reserved) => {
        try {
          if (reserved)
            await this.options.budget.reconcile(this.options.sessionId, reserved, usage, row);
          // The hold was refused, but the provider ran the response: record what it cost.
          else
            await this.options.budget.recordUnheld(
              this.options.sessionId,
              this.nextKey("u"),
              usage,
              row,
              holdMicros,
            );
          await this.refresh();
        } catch (error) {
          this.fail(error);
        }
      }),
    );
  }

  /**
   * Runs one metered model call (voice pipeline, look, quick checks). With a paid row, a
   * bounded hold is reserved first and reconciled with the call's usage. A call that fails,
   * is aborted or reports no usage is charged its whole input bound plus the maximum output,
   * never refunded to zero. Without a row (no known price) the call runs and is noted as
   * unpriced; a free row (local model) costs nothing.
   */
  async meteredCall<T>(
    row: LivePriceRow | undefined,
    bounds: LiveCallBounds,
    run: () => Promise<{ value: T; usage?: LiveCallUsage }>,
  ): Promise<T> {
    if (this.stopped) throw new Error("The live session is ending.");
    if (!row) this.markUnpricedCall();
    if (!isPaidTokenRow(row)) return (await run()).value;
    const hold = worstCaseResponseMicros(row, bounds.maxInputTokens, bounds.maxOutputTokens);
    const key = await this.track(this.reserve("c", hold));
    if (!key) throw new Error("The live session reached its spending limit.");
    let usage: LiveUsage = toLiveUsage({
      inputTokens: bounds.maxInputTokens,
      outputTokens: bounds.maxOutputTokens,
    });
    try {
      const result = await run();
      if (result.usage) usage = toLiveUsage(result.usage);
      return result.value;
    } finally {
      await this.track(
        this.options.budget
          .reconcile(this.options.sessionId, key, usage, row)
          .then(() => this.refresh())
          .catch((error) => this.fail(error)),
      );
    }
  }

  private async chargeElapsed(): Promise<number> {
    const now = this.now();
    const elapsed = Math.max(0, Math.min(Math.floor(now - this.lastTick), 24 * 60 * 60 * 1000));
    this.lastTick = now;
    const { remainingMs } = await this.track(
      this.options.budget.chargeMinutes(this.options.sessionId, elapsed, this.options.timeRow),
    );
    await this.refresh();
    return remainingMs;
  }

  /** Charges connected time since the last tick; ends the session at the limits. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    try {
      const remainingMs = await this.chargeElapsed();
      if (remainingMs <= 0) {
        const status = await this.options.budget
          .status(this.options.sessionId, this.options.timeRow)
          .catch(() => undefined);
        const outOfTime =
          status?.session !== undefined &&
          status.session.connectedMs >= status.sessionMinutesCap * 60_000;
        if (!this.stopped) {
          this.stopped = true;
          this.options.onLimit(
            outOfTime
              ? "Reached this session's time limit."
              : "Reached this session's spending cap.",
          );
        }
      }
    } catch (error) {
      this.fail(error);
    }
  }

  /**
   * At the end: stops admitting work, charges the last seconds of connected time and waits
   * for reservations and reconciliations in flight. Holds without usage stay (fail closed).
   */
  async settle(): Promise<void> {
    this.stopped = true;
    try {
      await this.chargeElapsed();
    } catch {
      // The last seconds could not be recorded; the session ends either way.
    }
    while (this.pending.size > 0) await Promise.allSettled(this.pending);
  }

  private async refresh(): Promise<void> {
    try {
      const status = await this.options.budget.status(this.options.sessionId, this.options.timeRow);
      this.accounted = status.session?.accountedUsd ?? this.accounted;
      // The pill shows what was spent: a hold is reserved for every reply and is often
      // far above what the reply costs.
      const spend = status.session?.spentUsd ?? this.spend;
      if (spend !== this.spend) {
        this.spend = spend;
        this.options.onChange?.(spend);
      }
    } catch {
      // Display only; limits are enforced by reserve and chargeMinutes.
    }
  }
}
