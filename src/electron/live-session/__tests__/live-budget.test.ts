import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveUsage } from "../adapters/types";
import {
  LiveBudget,
  minuteCostMicros,
  usageCostMicros,
  worstCaseResponseMicros,
} from "../live-budget";
import { LIVE_PRICE_ROWS, type LivePriceRow } from "../live-pricing";

const OPENAI = LIVE_PRICE_ROWS.find((r) => r.model === "gpt-realtime-2.1") as LivePriceRow;
const XAI = LIVE_PRICE_ROWS.find((r) => r.provider === "xai") as LivePriceRow;
const GEMINI = LIVE_PRICE_ROWS.find((r) => r.model === "gemini-4-live") as LivePriceRow;

function usage(overrides: Partial<LiveUsage> = {}): LiveUsage {
  return {
    inputTextTokens: 0,
    inputAudioTokens: 1000,
    inputImageTokens: 0,
    cachedInputTokens: 0,
    outputTextTokens: 0,
    outputAudioTokens: 100,
    ...overrides,
  };
}

let dir: string;
let file: string;
let now: number;
const clock = () => now;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "live-budget-"));
  file = path.join(dir, "live-ledger.json");
  now = Date.parse("2026-12-15T12:00:00Z");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

async function configured(
  limits = { lifetimeCapUsd: 10, sessionCapUsd: 5, sessionMinutesCap: 30 },
) {
  const budget = new LiveBudget(file, { now: clock });
  await budget.configure(limits);
  return budget;
}

describe("cost math", () => {
  it("prices the worst case at the dearest modalities in integer micros", () => {
    // 128k context at the 32 USD/M audio rate + 4096 output at the 64 USD/M audio rate.
    expect(worstCaseResponseMicros(OPENAI, 128_000, 4096)).toBe(128_000 * 32 + 4096 * 64);
    // Gemini: 3 USD/M (audio/cached) input, 12 USD/M audio output.
    expect(worstCaseResponseMicros(GEMINI, 32_000, 1024)).toBe(32_000 * 3 + 1024 * 12);
    expect(() => worstCaseResponseMicros(XAI, 1000, 100)).toThrow();
    expect(() => worstCaseResponseMicros(OPENAI, 0, 100)).toThrow();
  });

  it("charges each modality at its own rate and rounds up", () => {
    expect(usageCostMicros(usage(), OPENAI)).toBe(1000 * 32 + 100 * 64);
    expect(
      usageCostMicros(
        usage({ inputAudioTokens: 0, outputAudioTokens: 0, cachedInputTokens: 3 }),
        OPENAI,
      ),
    ).toBe(2); // 3 x 0.5 micros = 1.5, rounded up
    expect(minuteCostMicros(90_000, XAI)).toBe(120_000);
    expect(minuteCostMicros(1, XAI)).toBe(2); // 80000/60000 rounded up
  });
});

describe("LiveBudget", () => {
  it("refuses work before configuration", async () => {
    const budget = new LiveBudget(file, { now: clock });
    expect((await budget.status()).configured).toBe(false);
    await expect(budget.openSession("s1")).rejects.toMatchObject({ code: "not_configured" });
    await expect(budget.reserve("s1", "r1", 100)).rejects.toMatchObject({ code: "not_configured" });
  });

  it("enforces the session and lifetime caps", async () => {
    const budget = await configured();
    const hold = worstCaseResponseMicros(OPENAI, 128_000, 4096); // ~4.36 USD
    await budget.openSession("s1");
    await budget.reserve("s1", "r1", hold);
    await expect(budget.reserve("s1", "r2", hold)).rejects.toMatchObject({ code: "session_cap" });
    await budget.openSession("s2");
    await budget.reserve("s2", "r1", hold);
    await budget.openSession("s3");
    await expect(budget.reserve("s3", "r1", hold)).rejects.toMatchObject({ code: "lifetime_cap" });
    await expect(budget.reserve("s1", "r1", 1)).rejects.toMatchObject({
      code: "duplicate_reservation",
    });
    await expect(budget.reserve("nope", "r1", 1)).rejects.toMatchObject({
      code: "unknown_session",
    });
    const status = await budget.status("s1");
    expect(status.lifetimeAccountedUsd).toBeCloseTo((2 * hold) / 1e6, 6);
    // An open hold counts against the caps but isn't spent yet.
    expect(status.session).toMatchObject({ openHolds: 1, accountedUsd: hold / 1e6, spentUsd: 0 });
  });

  it("enforces the session time cap", async () => {
    const budget = await configured({ lifetimeCapUsd: 10, sessionCapUsd: 5, sessionMinutesCap: 1 });
    await budget.openSession("s1");
    expect(await budget.chargeMinutes("s1", 45_000, OPENAI)).toEqual({ remainingMs: 15_000 });
    await budget.reserve("s1", "r1", 100);
    await budget.chargeMinutes("s1", 15_000, OPENAI);
    await expect(budget.reserve("s1", "r2", 100)).rejects.toMatchObject({ code: "session_time" });
    // Token-priced time is not money.
    expect((await budget.status("s1")).session?.accountedUsd).toBe(0.0001);
  });

  it("charges per-minute providers for connected time", async () => {
    const budget = await configured({ lifetimeCapUsd: 1, sessionCapUsd: 1, sessionMinutesCap: 30 });
    await budget.openSession("s1");
    const { remainingMs } = await budget.chargeMinutes("s1", 90_000, XAI);
    // 0.88 USD left at 0.08 USD/min = 11 minutes, below the 28.5 minutes of time left.
    expect(remainingMs).toBe(660_000);
    const status = await budget.status("s1", XAI);
    expect(status.session).toMatchObject({
      accountedUsd: 0.12,
      connectedMs: 90_000,
      remainingMs: 660_000,
    });
    // Time already spent is recorded even past the cap.
    expect((await budget.chargeMinutes("s1", 900_000, XAI)).remainingMs).toBe(0);
    expect((await budget.status()).lifetimeAccountedUsd).toBeCloseTo(1.32, 6);
  });

  it("reconciles a hold exactly once", async () => {
    const budget = await configured();
    await budget.openSession("s1");
    await budget.reserve("s1", "r1", worstCaseResponseMicros(OPENAI, 32_000, 1024));
    expect(await budget.reconcile("s1", "r1", usage(), OPENAI)).toBe(38_400);
    expect(
      await budget.reconcile("s1", "r1", usage({ inputAudioTokens: 0 }), OPENAI),
    ).toBeUndefined();
    expect(
      await budget.reconcile("s1", "r1", usage({ inputAudioTokens: 9999 }), OPENAI),
    ).toBeUndefined();
    const status = await budget.status("s1");
    expect(status.session).toMatchObject({ accountedUsd: 0.0384, openHolds: 0 });
    await expect(budget.reconcile("s1", "zz", usage(), OPENAI)).rejects.toMatchObject({
      code: "unknown_reservation",
    });
    await expect(budget.reconcile("s1", "r1", usage(), XAI)).rejects.toMatchObject({
      code: "invalid_argument",
    });
  });

  it("keeps the full hold for missing or malformed usage", async () => {
    const budget = await configured();
    const hold = worstCaseResponseMicros(OPENAI, 32_000, 1024);
    await budget.openSession("s1");
    await budget.reserve("s1", "r1", hold);
    const rename = vi.spyOn(fs, "rename");
    expect(await budget.reconcile("s1", "r1", undefined, OPENAI)).toBeUndefined();
    expect(
      await budget.reconcile("s1", "r1", usage({ inputTextTokens: -1 }), OPENAI),
    ).toBeUndefined();
    expect(
      await budget.reconcile("s1", "r1", { ...usage(), outputAudioTokens: 1.5 }, OPENAI),
    ).toBeUndefined();
    expect(rename).not.toHaveBeenCalled();
    expect((await budget.status("s1")).session).toMatchObject({
      accountedUsd: hold / 1e6,
      openHolds: 1,
    });
    rename.mockRestore();
    // Valid usage arriving later still settles it.
    expect(await budget.reconcile("s1", "r1", usage(), OPENAI)).toBe(38_400);
  });

  it("latches shut when usage exceeds the worst-case hold", async () => {
    const budget = await configured();
    await budget.openSession("s1");
    await budget.reserve("s1", "r1", 100);
    expect(await budget.reconcile("s1", "r1", usage(), OPENAI)).toBe(38_400);
    expect((await budget.status()).blocked).toBe(true);
    await expect(budget.reserve("s1", "r2", 100)).rejects.toMatchObject({ code: "blocked" });
    await budget.configure({ lifetimeCapUsd: 100, sessionCapUsd: 50, sessionMinutesCap: 30 });
    await expect(budget.openSession("s2")).rejects.toMatchObject({ code: "blocked" });
  });

  it("survives a reload from the file", async () => {
    const budget = await configured();
    await budget.openSession("s1");
    await budget.reserve("s1", "r1", 500_000);
    await budget.reserve("s1", "r2", 500_000);
    await budget.reconcile("s1", "r1", usage(), OPENAI);
    const reloaded = new LiveBudget(file, { now: clock });
    const status = await reloaded.status("s1");
    expect(status.session).toMatchObject({ accountedUsd: 0.5384, spentUsd: 0.0384, openHolds: 1 });
    await expect(reloaded.reserve("s1", "r1", 1)).rejects.toMatchObject({
      code: "duplicate_reservation",
    });
    expect(await reloaded.reconcile("s1", "r2", usage(), OPENAI)).toBe(38_400);
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    expect(raw.version).toBe(1);
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it("serializes concurrent writers on one file", async () => {
    const first = await configured({ lifetimeCapUsd: 1, sessionCapUsd: 1, sessionMinutesCap: 30 });
    const second = new LiveBudget(file, { now: clock });
    await first.openSession("s1");
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) => (i % 2 ? first : second).reserve("s1", `r${i}`, 10_000)),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect((await first.status("s1")).session?.openHolds).toBe(12);

    // With room for exactly one more hold, exactly one racer wins.
    const racers = await Promise.allSettled([
      first.reserve("s1", "big-a", 880_000),
      second.reserve("s1", "big-b", 880_000),
    ]);
    expect(racers.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await second.status()).lifetimeAccountedUsd).toBeCloseTo(1, 6);
  });

  it("fails closed while another process holds the lock", async () => {
    const budget = await configured();
    await budget.openSession("s1");
    await fs.mkdir(`${file}.lock`);
    const blocked = new LiveBudget(file, { now: clock, lockWaitMs: 50 });
    await expect(blocked.reserve("s1", "r1", 100)).rejects.toMatchObject({ code: "busy" });
    await fs.rmdir(`${file}.lock`);
    await blocked.reserve("s1", "r1", 100);
  });

  it("does not admit work when the durable write fails", async () => {
    const budget = await configured();
    await budget.openSession("s1");
    vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk failure"));
    await expect(budget.reserve("s1", "r1", 100)).rejects.toThrow("disk failure");
    expect((await budget.status("s1")).session?.openHolds).toBe(0);
  });

  it.each([
    "not json",
    JSON.stringify({ version: 2 }),
    JSON.stringify({
      version: 1,
      lifetimeCap: 1,
      sessionCap: 1,
      sessionMaxMs: 1,
      blocked: false,
      archivedMicros: 0,
      sessions: {
        s1: {
          openedAt: 0,
          connectedMs: 0,
          minuteMicros: 0,
          entries: { r: { reserved: 5, charged: 1, settled: false } },
        },
      },
    }),
  ])("refuses a corrupted ledger: %s", async (content) => {
    await fs.writeFile(file, content);
    const budget = new LiveBudget(file, { now: clock });
    await expect(budget.status()).rejects.toMatchObject({ code: "invalid_ledger" });
    await expect(
      budget.configure({ lifetimeCapUsd: 1, sessionCapUsd: 1, sessionMinutesCap: 1 }),
    ).rejects.toMatchObject({ code: "invalid_ledger" });
  });

  it("validates arguments and never lowers the cap below accounted usage", async () => {
    const budget = await configured();
    await expect(
      budget.configure({ lifetimeCapUsd: Number.NaN, sessionCapUsd: 1, sessionMinutesCap: 1 }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(budget.openSession("../etc")).rejects.toMatchObject({ code: "invalid_argument" });
    await budget.openSession("s1");
    await expect(budget.openSession("s1")).rejects.toMatchObject({ code: "session_exists" });
    await expect(budget.reserve("s1", "r1", 1.5)).rejects.toMatchObject({
      code: "invalid_argument",
    });
    await expect(budget.chargeMinutes("s1", -1, XAI)).rejects.toMatchObject({
      code: "invalid_argument",
    });
    await budget.reserve("s1", "r1", 2_000_000);
    await expect(
      budget.configure({ lifetimeCapUsd: 1, sessionCapUsd: 1, sessionMinutesCap: 1 }),
    ).rejects.toThrow("below accounted");
  });

  it("archives settled day-old sessions without losing their spend", async () => {
    const budget = await configured();
    await budget.openSession("old");
    await budget.reserve("old", "r1", 100_000);
    await budget.reconcile("old", "r1", usage(), OPENAI);
    await budget.openSession("held");
    await budget.reserve("held", "r1", 100_000);
    now += 2 * 24 * 60 * 60 * 1000;
    await budget.openSession("new");
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    expect(Object.keys(raw.sessions).sort()).toEqual(["held", "new"]);
    expect(raw.archivedMicros).toBe(38_400);
    expect((await budget.status()).lifetimeAccountedUsd).toBeCloseTo(0.1384, 6);
  });
});
