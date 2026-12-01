import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODEL, RESERVE_MICROS, VoiceBudget, type Usage } from "../budget";
import { LiveVoiceSession, VOICE_CONFIG } from "../session";

// Real persistent accounting/session state with mocked provider transport only.
// Token vectors include context; these fixtures are not measured API charges.
const NOW = Date.parse("2026-12-01T12:00:00Z");
let dir: string, budget: VoiceBudget, session: LiveVoiceSession;
let send: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "voice-ten-dollar-"));
  budget = new VoiceBudget(path.join(dir, "ledger.json"), () => NOW);
  await budget.configure(10, true);
  send = vi.fn();
  close = vi.fn();
  session = new LiveVoiceSession(
    budget,
    await budget.reserve(),
    () => true,
    vi.fn(),
    () => NOW,
  );
  session.attach({ send, close }, [{ id: "task1", title: "Prepare report", status: "blocked" }]);
  await session.event({ type: "session.updated", session: VOICE_CONFIG });
});
afterEach(async () => {
  session.close();
  await fs.rm(dir, { recursive: true, force: true });
});
async function turn(id: string, usage?: Usage) {
  await session.begin();
  session.audio(Buffer.alloc(4800).toString("base64"));
  session.commit();
  await session.event({ type: "response.created", response: { id } });
  await session.event({
    type: "response.done",
    response: { id, status: "completed", usage, output: [] },
  });
}
function responseCount() {
  return send.mock.calls.filter(([e]) => e.type === "response.create").length;
}
describe("$10 tap-to-talk offline release gate", () => {
  it("releases unused holds across two normal final-usage events", async () => {
    expect(MODEL).toBe("gpt-realtime-2.1");
    expect(VOICE_CONFIG.model).toBe(MODEL);
    expect(RESERVE_MICROS).toBe(6_144_000);
    expect(await budget.status()).toMatchObject({
      capUsd: 10,
      accountedUsd: 6.144,
      availableUsd: 3.856,
    });
    await turn("summary", { input_tokens: 1000, output_tokens: 100 });
    expect(await budget.status()).toMatchObject({ accountedUsd: 0.0384, availableUsd: 9.9616 });
    await turn("only-blocked", { input_tokens: 1500, output_tokens: 150 });
    expect(await budget.status()).toMatchObject({ accountedUsd: 0.096, availableUsd: 9.904 });
    expect(responseCount()).toBe(2);
    expect(close).not.toHaveBeenCalled();
  });
  it("retains the second hold when final usage is missing and blocks further input/restart", async () => {
    await turn("summary", { input_tokens: 1000, output_tokens: 100 });
    await turn("only-blocked");
    expect(await budget.status()).toMatchObject({
      capUsd: 10,
      accountedUsd: 6.1824,
      availableUsd: 3.8176,
    });
    expect(close).toHaveBeenCalledOnce();
    await expect(session.begin()).rejects.toThrow();
    expect(() => session.audio(Buffer.alloc(4800).toString("base64"))).toThrow();
    await expect(new VoiceBudget(budget.file, () => NOW).reserve()).rejects.toThrow();
    expect(responseCount()).toBe(2);
  });
  it("does not admit the second turn when the first final event never arrives", async () => {
    await session.begin();
    session.audio(Buffer.alloc(4800).toString("base64"));
    session.commit();
    await session.event({ type: "response.created", response: { id: "lost-final" } });
    session.close("Disconnected before final usage");
    const restarted = new VoiceBudget(budget.file, () => NOW);
    expect(await restarted.status()).toMatchObject({ accountedUsd: 6.144, availableUsd: 3.856 });
    await expect(restarted.reserve()).rejects.toThrow();
    expect(responseCount()).toBe(1);
  });
});
