import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

// Reviewed 2026-12-16 against developers.openai.com/api/docs/pricing and
// /api/docs/models/gpt-realtime-2.1: audio $32 in / $64 out per 1M tokens, text
// $4 / $24, 128k context, 32k max output, no deprecation listed. This is the
// current replacement model, not the deprecated original gpt-realtime alias.
// Unknown models/endpoints have no budget bypass. Past RATE_EXPIRY no new
// billable voice work starts until the prices are re-verified and this moves.
export const MODEL = "gpt-realtime-2.1";
export const RATE_EXPIRY = Date.parse("2027-01-20T00:00:00Z");
export const PRICING_REVIEW_REASON =
  "Voice pricing needs re-review; update CoWork OS to continue voice sessions";
// Entire documented context and maximum output, each at its highest modality
// price. No reliance on tokenizer estimates, cache discounts or prompt length.
export const RESERVE_MICROS = 128_000 * 32 + 32_000 * 64;
const MAX_CAP_MICROS = 1_000_000_000_000;
export type Usage = { input_tokens: number; output_tokens: number };
type Entry = {
  reserved: number;
  charged: number;
  responseId?: string;
  usage?: Usage;
};
type State = {
  version: 1;
  enabled: boolean;
  cap: number;
  blocked: boolean;
  entries: Record<string, Entry>;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function validUsage(value: unknown): value is Usage {
  return (
    record(value) &&
    nonnegativeInteger(value.input_tokens) &&
    nonnegativeInteger(value.output_tokens)
  );
}
function usageCost(usage: Usage): number {
  return usage.input_tokens * 32 + usage.output_tokens * 64;
}
function total(state: State): number {
  return Object.values(state.entries).reduce((sum, entry) => sum + entry.charged, 0);
}

/** Validate every persisted financial field before trusting any remaining budget. */
function parseState(value: unknown): State {
  const invalid = () => {
    throw new Error("Voice ledger invalid; operator recovery required");
  };
  if (
    !record(value) ||
    value.version !== 1 ||
    typeof value.enabled !== "boolean" ||
    typeof value.blocked !== "boolean" ||
    !nonnegativeInteger(value.cap) ||
    value.cap > MAX_CAP_MICROS ||
    !record(value.entries)
  )
    return invalid();
  const responseIds = new Set<string>();
  for (const [id, entry] of Object.entries(value.entries)) {
    if (
      !/^[\da-f-]{36}$/.test(id) ||
      !record(entry) ||
      entry.reserved !== RESERVE_MICROS ||
      !nonnegativeInteger(entry.charged) ||
      entry.charged > RESERVE_MICROS
    )
      return invalid();
    if (entry.responseId !== undefined) {
      if (
        typeof entry.responseId !== "string" ||
        !entry.responseId ||
        responseIds.has(entry.responseId) ||
        !validUsage(entry.usage) ||
        entry.usage.input_tokens > 128_000 ||
        entry.usage.output_tokens > 32_000 ||
        entry.charged !== usageCost(entry.usage)
      )
        return invalid();
      responseIds.add(entry.responseId);
    } else if (entry.charged !== RESERVE_MICROS || entry.usage !== undefined) return invalid();
  }
  const state = value as State;
  if (!Number.isSafeInteger(total(state)) || total(state) > state.cap) return invalid();
  return state;
}

/** Durable profile/instance ledger. Uncertain operations retain their full hold.
 * Lock-directory creation serializes independent processes sharing this local
 * ledger. No stale-lock stealing: a crashed lock requires operator recovery.
 * The file and its containing directory are synced before billable work starts.
 */
export class VoiceBudget {
  constructor(
    readonly file: string,
    private now = Date.now,
  ) {}

  private async transaction<T>(
    fn: (state: State | null) => { result: T; state?: State },
  ): Promise<T> {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const lock = this.file + ".lock";
    try {
      await fs.mkdir(lock, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(
          "Voice budget is busy or requires lock recovery; no billable work admitted",
        );
      throw error;
    }
    let temporary: string | undefined;
    try {
      let state: State | null = null;
      try {
        state = parseState(JSON.parse(await fs.readFile(this.file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const update = fn(state);
      if (update.state) {
        temporary = this.file + "." + randomUUID();
        const handle = await fs.open(temporary, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify(update.state));
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.rename(temporary, this.file);
        temporary = undefined;
        const directory = await fs.open(path.dirname(this.file), "r");
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      }
      return update.result;
    } finally {
      // A failed persistence attempt never authorizes provider work. If rename
      // succeeded but fsync failed, the possibly durable hold is kept, not refunded.
      try {
        if (temporary) await fs.rm(temporary, { force: true });
      } finally {
        await fs.rmdir(lock);
      }
    }
  }

  async configure(capUsd: number, enabled: boolean): Promise<void> {
    const cap = Math.floor(capUsd * 1e6);
    if (
      typeof capUsd !== "number" ||
      !Number.isFinite(capUsd) ||
      capUsd < 0 ||
      !Number.isSafeInteger(cap) ||
      cap > MAX_CAP_MICROS ||
      typeof enabled !== "boolean"
    )
      throw new Error("Invalid USD cap or enabled setting");
    return this.transaction((state) => {
      if (!state)
        return {
          result: undefined,
          state: { version: 1, enabled, cap, blocked: false, entries: {} },
        };
      if (cap < total(state))
        throw new Error("Cap cannot be below accounted usage and reservations");
      state.cap = cap;
      state.enabled = enabled;
      return { result: undefined, state };
    });
  }

  async status() {
    return this.transaction((state) => {
      if (!state) throw new Error("Configure the voice budget first");
      return {
        result: {
          enabled: state.enabled,
          capUsd: state.cap / 1e6,
          accountedUsd: total(state) / 1e6,
          availableUsd: (state.cap - total(state)) / 1e6,
          reservationUsd: RESERVE_MICROS / 1e6,
          blocked: state.blocked,
          pricingValid: this.now() < RATE_EXPIRY,
        },
      };
    });
  }

  async reserve(): Promise<string> {
    return this.transaction((state) => {
      if (this.now() >= RATE_EXPIRY) throw new Error(PRICING_REVIEW_REASON);
      if (!state || !state.enabled || state.blocked)
        throw new Error("Voice disabled or pricing unavailable; no billable input accepted");
      if (state.cap - total(state) < RESERVE_MICROS) throw new Error("Voice USD hard stop reached");
      const id = randomUUID();
      state.entries[id] = { reserved: RESERVE_MICROS, charged: RESERVE_MICROS };
      return { result: id, state };
    });
  }

  async reconcile(id: string, responseId: string, usage: Usage | undefined): Promise<void> {
    return this.transaction((state) => {
      const entry = state && Object.hasOwn(state.entries, id) ? state.entries[id] : undefined;
      if (!state || !entry) throw new Error("Unknown voice reservation");
      if (entry.responseId) return { result: undefined }; // finalization is exactly once
      if (!validUsage(usage) || typeof responseId !== "string" || !responseId)
        return { result: undefined }; // malformed/unknown => retain full reservation
      if (
        usage.input_tokens > 128_000 ||
        usage.output_tokens > 32_000 ||
        Object.values(state.entries).some((other) => other.responseId === responseId)
      ) {
        state.blocked = true;
        return { result: undefined, state };
      }
      // All input at audio input price; all output, including reasoning/text, at
      // audio output price. This is conservative accounting, not an invoice.
      entry.charged = usageCost(usage);
      entry.responseId = responseId;
      entry.usage = { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens };
      return { result: undefined, state };
    });
  }
}
