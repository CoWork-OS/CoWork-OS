import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { LiveUsage } from "./adapters/types";
import { perMillionMicros, perMinuteMicros, type LivePriceRow } from "./live-pricing";

/**
 * Durable USD ledger for Live sessions, in integer micro-USD.
 *
 * - Token-priced providers: reserve() a worst-case hold before the model may
 *   respond, then reconcile() it exactly once with the reported usage. Missing or
 *   malformed usage keeps the full hold. Usage above the hold is charged and
 *   latches the ledger shut (the worst-case bound was wrong).
 * - Minute-priced providers: chargeMinutes() records connected time as it passes.
 * - Every write is a temp file + fsync + rename + directory fsync under a lock
 *   directory shared by all processes. Writers in one process queue; another
 *   process holding the lock is waited for briefly, then the call fails closed.
 *   A crashed lock is never stolen: it requires operator recovery.
 */

export const MAX_CAP_MICROS = 1_000_000_000_000;
const MAX_SESSION_MINUTES = 24 * 60;
const MAX_SESSIONS = 5000;
const ARCHIVE_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_CHARGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LOCK_WAIT_MS = 2000;

export type LiveBudgetErrorCode =
  | "not_configured"
  | "blocked"
  | "unknown_session"
  | "session_exists"
  | "unknown_reservation"
  | "duplicate_reservation"
  | "lifetime_cap"
  | "session_cap"
  | "session_time"
  | "busy"
  | "invalid_ledger"
  | "invalid_argument";

export class LiveBudgetError extends Error {
  constructor(
    readonly code: LiveBudgetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LiveBudgetError";
  }
}

const Micros = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const Entry = z.strictObject({ reserved: Micros, charged: Micros, settled: z.boolean() });
const Session = z.strictObject({
  openedAt: Micros,
  connectedMs: Micros,
  minuteMicros: Micros,
  entries: z.record(Key, Entry),
});
const State = z.strictObject({
  version: z.literal(1),
  lifetimeCap: Micros.max(MAX_CAP_MICROS),
  sessionCap: Micros.max(MAX_CAP_MICROS),
  sessionMaxMs: Micros.max(MAX_SESSION_MINUTES * 60_000),
  blocked: z.boolean(),
  archivedMicros: Micros,
  sessions: z.record(Key, Session),
});
type LedgerState = z.infer<typeof State>;
type LedgerSession = z.infer<typeof Session>;

const Tokens = z.number().int().nonnegative().max(100_000_000);
const UsageSchema = z.object({
  inputTextTokens: Tokens,
  inputAudioTokens: Tokens,
  inputImageTokens: Tokens,
  cachedInputTokens: Tokens,
  outputTextTokens: Tokens,
  outputAudioTokens: Tokens,
  connectedMs: z.number().nonnegative().optional(),
});

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function toSafeMicros(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new LiveBudgetError("invalid_argument", "Amount exceeds the ledger range");
  return Number(value);
}

/** Exact cost of reported usage, rounded up to the next micro-USD. */
export function usageCostMicros(usage: LiveUsage, row: LivePriceRow): number {
  const r = perMillionMicros(row);
  const total =
    BigInt(usage.inputTextTokens) * BigInt(r.textIn) +
    BigInt(usage.inputAudioTokens) * BigInt(r.audioIn) +
    BigInt(usage.inputImageTokens) * BigInt(r.imageIn) +
    BigInt(usage.cachedInputTokens) * BigInt(r.cachedIn) +
    BigInt(usage.outputTextTokens) * BigInt(r.textOut) +
    BigInt(usage.outputAudioTokens) * BigInt(r.audioOut);
  return toSafeMicros(ceilDiv(total, 1_000_000n));
}

/**
 * Hold for one response: the whole context at the dearest input rate plus the
 * maximum output at the dearest output rate. No tokenizer estimates or cache
 * discounts are relied on.
 */
export function worstCaseResponseMicros(
  row: LivePriceRow,
  maxContextTokens: number,
  maxOutputTokens: number,
): number {
  if (
    !Number.isSafeInteger(maxContextTokens) ||
    !Number.isSafeInteger(maxOutputTokens) ||
    maxContextTokens <= 0 ||
    maxOutputTokens <= 0 ||
    maxContextTokens > 10_000_000 ||
    maxOutputTokens > 10_000_000
  )
    throw new LiveBudgetError("invalid_argument", "Token limits must be positive integers");
  const r = perMillionMicros(row);
  const input = Math.max(r.textIn, r.audioIn, r.imageIn, r.cachedIn);
  const output = Math.max(r.textOut, r.audioOut);
  return toSafeMicros(
    ceilDiv(
      BigInt(maxContextTokens) * BigInt(input) + BigInt(maxOutputTokens) * BigInt(output),
      1_000_000n,
    ),
  );
}

/** Cost of connected time on a minute-priced row, rounded up. */
export function minuteCostMicros(ms: number, row: LivePriceRow): number {
  return toSafeMicros(ceilDiv(BigInt(ms) * BigInt(perMinuteMicros(row)), 60_000n));
}

function sessionTotal(session: LedgerSession): number {
  let total = session.minuteMicros;
  for (const entry of Object.values(session.entries)) total += entry.charged;
  return total;
}

/** Connected time and settled entries: open holds left out. */
function sessionSpent(session: LedgerSession): number {
  let total = session.minuteMicros;
  for (const entry of Object.values(session.entries)) if (entry.settled) total += entry.charged;
  return total;
}

function lifetimeTotal(state: LedgerState): number {
  let total = state.archivedMicros;
  for (const session of Object.values(state.sessions)) total += sessionTotal(session);
  return total;
}

function toUsd(micros: number): number {
  return micros / 1_000_000;
}

function capMicros(usd: unknown, label: string): number {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0)
    throw new LiveBudgetError("invalid_argument", `${label} must be a non-negative number`);
  const micros = Math.floor(usd * 1_000_000);
  if (!Number.isSafeInteger(micros) || micros > MAX_CAP_MICROS)
    throw new LiveBudgetError("invalid_argument", `${label} is too large`);
  return micros;
}

function checkKey(value: unknown, label: string): string {
  if (!Key.safeParse(value).success)
    throw new LiveBudgetError("invalid_argument", `${label} must be 1-128 safe characters`);
  return value as string;
}

/** Parse and cross-check every persisted financial field before trusting it. */
function parseState(raw: unknown): LedgerState {
  const parsed = State.safeParse(raw);
  const invalid = () =>
    new LiveBudgetError("invalid_ledger", "Live ledger invalid; operator recovery required");
  if (!parsed.success) throw invalid();
  const state = parsed.data;
  if (Object.keys(state.sessions).length > MAX_SESSIONS) throw invalid();
  for (const session of Object.values(state.sessions))
    for (const entry of Object.values(session.entries))
      if (!entry.settled && entry.charged !== entry.reserved) throw invalid();
  if (!Number.isSafeInteger(lifetimeTotal(state))) throw invalid();
  return state;
}

// Writers in this process queue per ledger file; the lock directory covers others.
const queues = new Map<string, Promise<unknown>>();

export interface LiveBudgetStatus {
  configured: boolean;
  blocked: boolean;
  lifetimeCapUsd: number;
  lifetimeAccountedUsd: number;
  lifetimeAvailableUsd: number;
  sessionCapUsd: number;
  sessionMinutesCap: number;
  session?: {
    /** Spent plus what open holds keep back: what the caps are checked against. */
    accountedUsd: number;
    /** Connected time and settled responses only: what the session has actually cost. */
    spentUsd: number;
    availableUsd: number;
    connectedMs: number;
    remainingMs: number;
    openHolds: number;
  };
}

export class LiveBudget {
  private readonly now: () => number;
  private readonly lockWaitMs: number;

  constructor(
    readonly filePath: string,
    options: { now?: () => number; lockWaitMs?: number } = {},
  ) {
    this.filePath = path.resolve(filePath);
    this.now = options.now ?? Date.now;
    this.lockWaitMs = options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
  }

  private transaction<T>(
    fn: (state: LedgerState | null) => { result: T; state?: LedgerState },
  ): Promise<T> {
    const previous = queues.get(this.filePath) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.locked(fn));
    const tail = run.catch(() => undefined);
    queues.set(this.filePath, tail);
    void tail.then(() => {
      if (queues.get(this.filePath) === tail) queues.delete(this.filePath);
    });
    return run;
  }

  private async acquireLock(lock: string): Promise<void> {
    const deadline = Date.now() + this.lockWaitMs;
    for (;;) {
      try {
        await fs.mkdir(lock, { mode: 0o700 });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (Date.now() >= deadline)
          throw new LiveBudgetError(
            "busy",
            "Live budget is busy or requires lock recovery; no billable work admitted",
          );
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }
  }

  private async locked<T>(
    fn: (state: LedgerState | null) => { result: T; state?: LedgerState },
  ): Promise<T> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const lock = this.filePath + ".lock";
    await this.acquireLock(lock);
    let temporary: string | undefined;
    try {
      let state: LedgerState | null = null;
      try {
        state = parseState(JSON.parse(await fs.readFile(this.filePath, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          if (error instanceof LiveBudgetError) throw error;
          throw new LiveBudgetError(
            "invalid_ledger",
            "Live ledger invalid; operator recovery required",
          );
        }
      }
      const update = fn(state);
      if (update.state) {
        temporary = `${this.filePath}.${randomUUID()}`;
        const handle = await fs.open(temporary, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify(update.state));
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.rename(temporary, this.filePath);
        temporary = undefined;
        const directory = await fs.open(path.dirname(this.filePath), "r");
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      }
      return update.result;
    } finally {
      // A failed write never authorizes work. If the rename landed but the
      // directory fsync failed, the possibly durable hold is kept, not refunded.
      try {
        if (temporary) await fs.rm(temporary, { force: true });
      } finally {
        await fs.rmdir(lock);
      }
    }
  }

  async configure(limits: {
    lifetimeCapUsd: number;
    sessionCapUsd: number;
    sessionMinutesCap: number;
  }): Promise<void> {
    const lifetimeCap = capMicros(limits?.lifetimeCapUsd, "lifetimeCapUsd");
    const sessionCap = capMicros(limits?.sessionCapUsd, "sessionCapUsd");
    const minutes = limits?.sessionMinutesCap;
    if (
      typeof minutes !== "number" ||
      !Number.isFinite(minutes) ||
      minutes < 0 ||
      minutes > MAX_SESSION_MINUTES
    )
      throw new LiveBudgetError("invalid_argument", "sessionMinutesCap must be 0-1440 minutes");
    const sessionMaxMs = Math.floor(minutes * 60_000);
    return this.transaction((state) => {
      if (!state)
        return {
          result: undefined,
          state: {
            version: 1,
            lifetimeCap,
            sessionCap,
            sessionMaxMs,
            blocked: false,
            archivedMicros: 0,
            sessions: {},
          },
        };
      if (lifetimeCap < lifetimeTotal(state))
        throw new LiveBudgetError(
          "invalid_argument",
          "Cap cannot be below accounted usage and reservations",
        );
      state.lifetimeCap = lifetimeCap;
      state.sessionCap = sessionCap;
      state.sessionMaxMs = sessionMaxMs;
      return { result: undefined, state };
    });
  }

  async openSession(sessionId: string): Promise<void> {
    const id = checkKey(sessionId, "sessionId");
    return this.transaction((state) => {
      if (!state) throw new LiveBudgetError("not_configured", "Configure the Live budget first");
      if (state.blocked)
        throw new LiveBudgetError("blocked", "Live budget is blocked; operator recovery required");
      if (Object.hasOwn(state.sessions, id))
        throw new LiveBudgetError("session_exists", "Live session id already used");
      this.archiveOldSessions(state);
      if (Object.keys(state.sessions).length >= MAX_SESSIONS)
        throw new LiveBudgetError("busy", "Too many Live sessions hold unsettled usage");
      if (lifetimeTotal(state) >= state.lifetimeCap)
        throw new LiveBudgetError("lifetime_cap", "Live USD lifetime cap reached");
      state.sessions[id] = { openedAt: this.now(), connectedMs: 0, minuteMicros: 0, entries: {} };
      return { result: undefined, state };
    });
  }

  /** Fold day-old sessions without open holds into one archived total. */
  private archiveOldSessions(state: LedgerState): void {
    const cutoff = this.now() - ARCHIVE_AFTER_MS;
    for (const [id, session] of Object.entries(state.sessions)) {
      if (session.openedAt >= cutoff) continue;
      if (Object.values(session.entries).some((entry) => !entry.settled)) continue;
      state.archivedMicros += sessionTotal(session);
      delete state.sessions[id];
    }
  }

  async reserve(sessionId: string, responseKey: string, worstCaseMicros: number): Promise<void> {
    const id = checkKey(sessionId, "sessionId");
    const key = checkKey(responseKey, "responseKey");
    if (
      !Number.isSafeInteger(worstCaseMicros) ||
      worstCaseMicros <= 0 ||
      worstCaseMicros > MAX_CAP_MICROS
    )
      throw new LiveBudgetError("invalid_argument", "worstCaseMicros must be a positive integer");
    return this.transaction((state) => {
      if (!state) throw new LiveBudgetError("not_configured", "Configure the Live budget first");
      if (state.blocked)
        throw new LiveBudgetError("blocked", "Live budget is blocked; operator recovery required");
      const session = Object.hasOwn(state.sessions, id) ? state.sessions[id] : undefined;
      if (!session) throw new LiveBudgetError("unknown_session", "Unknown Live session");
      if (Object.hasOwn(session.entries, key))
        throw new LiveBudgetError("duplicate_reservation", "Response key already reserved");
      if (session.connectedMs >= state.sessionMaxMs)
        throw new LiveBudgetError("session_time", "Live session time limit reached");
      if (lifetimeTotal(state) + worstCaseMicros > state.lifetimeCap)
        throw new LiveBudgetError("lifetime_cap", "Live USD lifetime cap reached");
      if (sessionTotal(session) + worstCaseMicros > state.sessionCap)
        throw new LiveBudgetError("session_cap", "Live USD session cap reached");
      session.entries[key] = {
        reserved: worstCaseMicros,
        charged: worstCaseMicros,
        settled: false,
      };
      return { result: undefined, state };
    });
  }

  /**
   * Settle a hold exactly once. Malformed or missing usage keeps the full hold
   * (and can be settled later). Returns the charged micros, or undefined when
   * nothing changed.
   */
  async reconcile(
    sessionId: string,
    responseKey: string,
    usage: LiveUsage | undefined,
    row: LivePriceRow,
  ): Promise<number | undefined> {
    const id = checkKey(sessionId, "sessionId");
    const key = checkKey(responseKey, "responseKey");
    if (!row?.perMillion)
      throw new LiveBudgetError("invalid_argument", "Reconcile needs a token-priced row");
    const parsed = UsageSchema.safeParse(usage);
    return this.transaction((state) => {
      if (!state) throw new LiveBudgetError("not_configured", "Configure the Live budget first");
      const session = Object.hasOwn(state.sessions, id) ? state.sessions[id] : undefined;
      const entry =
        session && Object.hasOwn(session.entries, key) ? session.entries[key] : undefined;
      if (!entry) throw new LiveBudgetError("unknown_reservation", "Unknown Live reservation");
      if (entry.settled) return { result: undefined }; // exactly once
      if (!parsed.success) return { result: undefined }; // keep the full hold
      const cost = usageCostMicros(parsed.data, row);
      // Above the worst case means the bound was wrong: charge it and stop.
      if (cost > entry.reserved) state.blocked = true;
      entry.charged = cost;
      entry.settled = true;
      return { result: cost, state };
    });
  }

  /**
   * Record a response that ran without a hold (its hold was refused at a limit, but the
   * provider produced it anyway). The money is already spent, so it is charged even past the
   * caps, like connected time. Missing or malformed usage charges `fallbackMicros`, the hold
   * the response should have had. Exactly once per key; returns the charged micros, or
   * undefined when the key was already recorded.
   */
  async recordUnheld(
    sessionId: string,
    responseKey: string,
    usage: LiveUsage | undefined,
    row: LivePriceRow,
    fallbackMicros: number,
  ): Promise<number | undefined> {
    const id = checkKey(sessionId, "sessionId");
    const key = checkKey(responseKey, "responseKey");
    if (!row?.perMillion)
      throw new LiveBudgetError("invalid_argument", "Recording usage needs a token-priced row");
    if (
      !Number.isSafeInteger(fallbackMicros) ||
      fallbackMicros < 0 ||
      fallbackMicros > MAX_CAP_MICROS
    )
      throw new LiveBudgetError(
        "invalid_argument",
        "fallbackMicros must be a non-negative integer",
      );
    const parsed = UsageSchema.safeParse(usage);
    const cost = parsed.success ? usageCostMicros(parsed.data, row) : fallbackMicros;
    return this.transaction((state) => {
      if (!state) throw new LiveBudgetError("not_configured", "Configure the Live budget first");
      const session = Object.hasOwn(state.sessions, id) ? state.sessions[id] : undefined;
      if (!session) throw new LiveBudgetError("unknown_session", "Unknown Live session");
      if (Object.hasOwn(session.entries, key)) return { result: undefined };
      session.entries[key] = { reserved: cost, charged: cost, settled: true };
      return { result: cost, state };
    });
  }

  /**
   * Record connected time. Minute-priced rows are charged for it (rounded up to
   * the micro-USD); token-priced rows only count toward the session time cap.
   * Time already spent is always recorded, even past a cap. Returns how much
   * longer the session may stay connected.
   */
  async chargeMinutes(
    sessionId: string,
    ms: number,
    row: LivePriceRow,
  ): Promise<{ remainingMs: number }> {
    const id = checkKey(sessionId, "sessionId");
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_CHARGE_MS)
      throw new LiveBudgetError("invalid_argument", "ms must be a non-negative integer");
    const cost = row?.perMinute !== undefined ? minuteCostMicros(ms, row) : 0;
    return this.transaction((state) => {
      if (!state) throw new LiveBudgetError("not_configured", "Configure the Live budget first");
      const session = Object.hasOwn(state.sessions, id) ? state.sessions[id] : undefined;
      if (!session) throw new LiveBudgetError("unknown_session", "Unknown Live session");
      session.connectedMs += ms;
      session.minuteMicros += cost;
      return { result: { remainingMs: this.remainingMs(state, session, row) }, state };
    });
  }

  private remainingMs(state: LedgerState, session: LedgerSession, row?: LivePriceRow): number {
    if (state.blocked) return 0;
    let remaining = Math.max(0, state.sessionMaxMs - session.connectedMs);
    if (row?.perMinute !== undefined) {
      const rate = perMinuteMicros(row);
      const money = Math.min(
        state.lifetimeCap - lifetimeTotal(state),
        state.sessionCap - sessionTotal(session),
      );
      remaining = Math.min(
        remaining,
        rate > 0 ? Math.max(0, Math.floor((money * 60_000) / rate)) : 0,
      );
    }
    return remaining;
  }

  async status(sessionId?: string, row?: LivePriceRow): Promise<LiveBudgetStatus> {
    const id = sessionId === undefined ? undefined : checkKey(sessionId, "sessionId");
    return this.transaction((state) => {
      if (!state)
        return {
          result: {
            configured: false,
            blocked: false,
            lifetimeCapUsd: 0,
            lifetimeAccountedUsd: 0,
            lifetimeAvailableUsd: 0,
            sessionCapUsd: 0,
            sessionMinutesCap: 0,
          },
        };
      const lifetime = lifetimeTotal(state);
      const result: LiveBudgetStatus = {
        configured: true,
        blocked: state.blocked,
        lifetimeCapUsd: toUsd(state.lifetimeCap),
        lifetimeAccountedUsd: toUsd(lifetime),
        lifetimeAvailableUsd: toUsd(Math.max(0, state.lifetimeCap - lifetime)),
        sessionCapUsd: toUsd(state.sessionCap),
        sessionMinutesCap: state.sessionMaxMs / 60_000,
      };
      if (id !== undefined) {
        const session = Object.hasOwn(state.sessions, id) ? state.sessions[id] : undefined;
        if (!session) throw new LiveBudgetError("unknown_session", "Unknown Live session");
        const total = sessionTotal(session);
        result.session = {
          accountedUsd: toUsd(total),
          spentUsd: toUsd(sessionSpent(session)),
          availableUsd: toUsd(
            Math.max(0, Math.min(state.sessionCap - total, state.lifetimeCap - lifetime)),
          ),
          connectedMs: session.connectedMs,
          remainingMs: this.remainingMs(state, session, row),
          openHolds: Object.values(session.entries).filter((entry) => !entry.settled).length,
        };
      }
      return { result };
    });
  }
}
