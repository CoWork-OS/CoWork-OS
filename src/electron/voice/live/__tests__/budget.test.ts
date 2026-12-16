import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODEL, PRICING_REVIEW_REASON, RATE_EXPIRY, RESERVE_MICROS, VoiceBudget } from "../budget";

let dir: string, budget: VoiceBudget;
const now = () => RATE_EXPIRY - 10000;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "voice-budget-"));
  budget = new VoiceBudget(path.join(dir, "ledger.json"), now);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("persistent conservative voice hard stop", () => {
  it("locks the reviewed model/price contract and requires explicit configuration", async () => {
    expect(MODEL).toBe("gpt-realtime-2.1");
    expect(RESERVE_MICROS).toBe(6_144_000);
    await expect(budget.reserve()).rejects.toThrow();
    await expect(budget.status()).rejects.toThrow("Configure");
    await budget.configure(1, true);
    await expect(budget.reserve()).rejects.toThrow("hard stop");
    expect((await budget.status()).accountedUsd).toBe(0);
  });

  it("releases unused holds across two normal $10 turns", async () => {
    await budget.configure(10, true);
    const first = await budget.reserve();
    expect(await budget.status()).toMatchObject({ accountedUsd: 6.144, availableUsd: 3.856 });
    await budget.reconcile(first, "first", { input_tokens: 1000, output_tokens: 100 });
    expect(await budget.status()).toMatchObject({ accountedUsd: 0.0384, availableUsd: 9.9616 });
    const second = await budget.reserve();
    expect(await budget.status()).toMatchObject({ accountedUsd: 6.1824, availableUsd: 3.8176 });
    await budget.reconcile(second, "second", { input_tokens: 1500, output_tokens: 150 });
    expect(await budget.status()).toMatchObject({ accountedUsd: 0.096, availableUsd: 9.904 });
  });

  it("retains missing second-turn usage and denies another turn after restart", async () => {
    await budget.configure(10, true);
    const first = await budget.reserve();
    await budget.reconcile(first, "first", { input_tokens: 1000, output_tokens: 100 });
    const second = await budget.reserve();
    await budget.reconcile(second, "second", undefined);
    const restarted = new VoiceBudget(budget.file, now);
    expect(await restarted.status()).toMatchObject({ accountedUsd: 6.1824, availableUsd: 3.8176 });
    await expect(restarted.reserve()).rejects.toThrow("hard stop");
  });

  it("retains a lost first final event across restart and refuses the second turn", async () => {
    await budget.configure(10, true);
    await budget.reserve();
    const restarted = new VoiceBudget(budget.file, now);
    expect(await restarted.status()).toMatchObject({ accountedUsd: 6.144, availableUsd: 3.856 });
    await expect(restarted.reserve()).rejects.toThrow("hard stop");
  });

  it("settles valid delayed usage once and refuses duplicate refunds", async () => {
    await budget.configure(10, true);
    const id = await budget.reserve();
    await budget.reconcile(id, "r1", undefined);
    await budget.reconcile(id, "r1", { input_tokens: 1000, output_tokens: 100 });
    await budget.reconcile(id, "r1", { input_tokens: 0, output_tokens: 0 });
    expect((await budget.status()).accountedUsd).toBe(0.0384);
  });

  it("does not oversubscribe independent ledgers sharing a file", async () => {
    await budget.configure(10, true);
    const other = new VoiceBudget(budget.file, now);
    const results = await Promise.allSettled([budget.reserve(), other.reserve()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await budget.status()).accountedUsd).toBe(6.144);
  });

  it("cannot reset holds through configuration or lower the cap below them", async () => {
    await budget.configure(10, true);
    await budget.reserve();
    await expect(budget.configure(1, true)).rejects.toThrow("below accounted");
    await budget.configure(100, false);
    expect((await budget.status()).accountedUsd).toBe(6.144);
    await expect(budget.reserve()).rejects.toThrow();
  });

  it("pins the reviewed rate date so moving it is a deliberate edit", () => {
    // Re-verify gpt-realtime-2.1 prices and limits on OpenAI's pricing page before
    // changing this date or RESERVE_MICROS.
    expect(new Date(RATE_EXPIRY).toISOString()).toBe("2027-01-20T00:00:00.000Z");
  });

  it("admits a reservation 1 ms before the rate expiry and refuses one at it", async () => {
    await budget.configure(100, true);
    const before = new VoiceBudget(budget.file, () => RATE_EXPIRY - 1);
    expect((await before.status()).pricingValid).toBe(true);
    await expect(before.reserve()).resolves.toMatch(/^[\da-f-]{36}$/);
    const at = new VoiceBudget(budget.file, () => RATE_EXPIRY);
    expect((await at.status()).pricingValid).toBe(false);
    await expect(at.reserve()).rejects.toThrow(PRICING_REVIEW_REASON);
    expect((await before.status()).accountedUsd).toBe(6.144);
  });

  it("fails closed for expired pricing and a crash-held lock", async () => {
    await budget.configure(100, true);
    await expect(new VoiceBudget(budget.file, () => RATE_EXPIRY).reserve()).rejects.toThrow();
    await fs.mkdir(budget.file + ".lock");
    await expect(budget.reserve()).rejects.toThrow("lock recovery");
  });

  it.each([
    null,
    { version: 2 },
    {
      version: 1,
      enabled: true,
      cap: 10_000_000,
      blocked: false,
      entries: { invalid: { reserved: RESERVE_MICROS, charged: 0 } },
    },
  ])("refuses corrupted accounting, including configuration attempts: %j", async (state) => {
    await fs.writeFile(budget.file, JSON.stringify(state));
    await expect(budget.reserve()).rejects.toThrow("ledger invalid");
    await expect(budget.configure(100, true)).rejects.toThrow("ledger invalid");
  });

  it("keeps malformed usage reserved and latches shut on provider limit violations", async () => {
    await budget.configure(100, true);
    const id = await budget.reserve();
    await budget.reconcile(id, "r1", { input_tokens: -1, output_tokens: 1 });
    expect((await budget.status()).accountedUsd).toBe(6.144);
    await budget.reconcile(id, "r1", { input_tokens: 128001, output_tokens: 1 });
    expect((await budget.status()).blocked).toBe(true);
    await budget.configure(100, true);
    await expect(budget.reserve()).rejects.toThrow();
  });

  it("does not assign one final response to multiple reservations", async () => {
    await budget.configure(100, true);
    const first = await budget.reserve(),
      second = await budget.reserve();
    await budget.reconcile(first, "r1", { input_tokens: 1000, output_tokens: 100 });
    await budget.reconcile(second, "r1", { input_tokens: 1000, output_tokens: 100 });
    expect(await budget.status()).toMatchObject({ accountedUsd: 6.1824, blocked: true });
    await expect(budget.reserve()).rejects.toThrow();
  });

  it("does not admit work if durable replacement fails", async () => {
    await budget.configure(10, true);
    const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk failure"));
    await expect(budget.reserve()).rejects.toThrow("disk failure");
    rename.mockRestore();
    expect((await budget.status()).accountedUsd).toBe(0);
  });

  it("retains a possibly durable hold when directory fsync fails after rename", async () => {
    await budget.configure(10, true);
    const originalOpen = fs.open;
    const open = vi.spyOn(fs, "open").mockImplementation(async (file, flags, mode) => {
      const handle = await originalOpen(file, flags, mode);
      if (file === dir)
        handle.sync = async () => {
          throw new Error("directory sync failed");
        };
      return handle;
    });
    await expect(budget.reserve()).rejects.toThrow("directory sync failed");
    open.mockRestore();
    const restarted = new VoiceBudget(budget.file, now);
    expect((await restarted.status()).accountedUsd).toBe(6.144);
    await expect(restarted.reserve()).rejects.toThrow("hard stop");
  });

  it("does not rewrite the ledger for status or unknown usage", async () => {
    await budget.configure(10, true);
    const id = await budget.reserve();
    const rename = vi.spyOn(fs, "rename");
    await budget.status();
    await budget.reconcile(id, "r1", undefined);
    expect(rename).not.toHaveBeenCalled();
  });

  it("rejects invalid limits and rounds sub-microdollars downward", async () => {
    await expect(budget.configure(Number.NaN, true)).rejects.toThrow();
    await expect(budget.configure(-1, true)).rejects.toThrow();
    await budget.configure(0.0000009, true);
    expect((await budget.status()).capUsd).toBe(0);
    await expect(budget.reserve()).rejects.toThrow();
  });
});
