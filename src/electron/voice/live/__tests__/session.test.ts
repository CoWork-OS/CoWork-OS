import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveVoiceSession, VOICE_CONFIG } from "../session";
import { PRICING_REVIEW_REASON, RATE_EXPIRY, type VoiceBudget } from "../budget";
const NOW = Date.parse("2026-12-01T12:00:00Z");
let budget: {
  reserve: ReturnType<typeof vi.fn>;
  reconcile: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
};
let send: ReturnType<typeof vi.fn>, emit: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>;
let session: LiveVoiceSession, allowed: boolean, writeAllowed: boolean;
beforeEach(() => {
  allowed = true;
  writeAllowed = true;
  budget = {
    reserve: vi.fn().mockResolvedValue("next"),
    reconcile: vi.fn().mockResolvedValue(undefined),
    status: vi.fn().mockResolvedValue({
      enabled: true,
      pricingValid: true,
      availableUsd: 10,
      reservationUsd: 6.144,
    }),
  };
  send = vi.fn();
  emit = vi.fn();
  close = vi.fn();
  session = new LiveVoiceSession(
    budget as unknown as VoiceBudget,
    "first",
    (write) => allowed && (!write || writeAllowed),
    emit,
    () => NOW,
  );
  session.attach({ send, close }, [{ id: "t1", title: "Task", status: "blocked" }]);
});
afterEach(() => session.close());
async function ready() {
  await session.event({ type: "session.updated", session: VOICE_CONFIG });
}
async function turn() {
  await ready();
  await session.begin();
  session.audio(Buffer.alloc(4800).toString("base64"));
  session.commit();
  await session.event({ type: "response.created", response: { id: "r1" } });
}
async function done(output: unknown[] = []) {
  await session.event({
    type: "response.done",
    response: {
      id: "r1",
      status: "completed",
      usage: { input_tokens: 100, output_tokens: 10 },
      output,
    },
  });
}
const draftCall = {
  type: "function_call",
  call_id: "call1",
  name: "propose_task_draft",
  arguments: '{"title":"Draft","prompt":"Prepare a report"}',
};
describe("bounded live voice session", () => {
  it("streams matched audio/text and reserves before the next turn", async () => {
    await turn();
    await session.event({ type: "response.output_audio.delta", response_id: "r1", delta: "AQI=" });
    await session.event({
      type: "response.output_audio_transcript.delta",
      response_id: "r1",
      delta: "Hello",
    });
    expect(emit).toHaveBeenCalledWith({ type: "audio", audio: "AQI=" });
    expect(emit).toHaveBeenCalledWith({ type: "transcript", text: "Hello" });
    await done();
    expect(budget.reconcile).toHaveBeenCalledWith("first", "r1", {
      input_tokens: 100,
      output_tokens: 10,
    });
    await session.begin();
    expect(budget.reserve).toHaveBeenCalledOnce();
  });
  it("cancels output, removes unheard content and suppresses late audio/drafts", async () => {
    await turn();
    await session.event({
      type: "response.output_item.added",
      response_id: "r1",
      item: { type: "message", id: "item1" },
    });
    session.interrupt();
    await session.event({ type: "response.output_audio.delta", response_id: "r1", delta: "late" });
    await done([draftCall]);
    expect(send).toHaveBeenCalledWith({ type: "response.cancel" });
    expect(send).toHaveBeenCalledWith({ type: "conversation.item.delete", item_id: "item1" });
    expect(emit.mock.calls.some(([event]) => ["audio", "draft"].includes(event.type))).toBe(false);
    await session.begin();
    expect(budget.reserve).toHaveBeenCalledOnce();
  });
  it("can interrupt playback after generation completes", async () => {
    await turn();
    await session.event({
      type: "response.output_item.added",
      response_id: "r1",
      item: { type: "message", id: "item1" },
    });
    await done();
    session.interrupt();
    expect(send).toHaveBeenCalledWith({ type: "conversation.item.delete", item_id: "item1" });
  });
  it("does not render a stale response or unreserved audio", async () => {
    await turn();
    await session.event({ type: "response.output_audio.delta", response_id: "old", delta: "late" });
    await done();
    await session.event({ type: "response.output_audio.delta", response_id: "r1", delta: "late" });
    expect(emit.mock.calls.some(([event]) => event.type === "audio")).toBe(false);
  });
  it("proposes only an inert draft, requires explicit review and rejects replay", async () => {
    await turn();
    await done([draftCall]);
    const draft = emit.mock.calls.find(([event]) => event.type === "draft")![0].draft;
    expect(() => session.reviewDraft("wrong")).toThrow();
    expect(session.reviewDraft(draft.id)).toEqual(draft);
    expect(() => session.reviewDraft(draft.id)).toThrow();
    expect(send.mock.calls.some(([event]) => event.type === "task.create")).toBe(false);
  });
  it("rechecks write permission before draft generation and review", async () => {
    await turn();
    await done([draftCall]);
    const draft = emit.mock.calls.find(([event]) => event.type === "draft")![0].draft;
    writeAllowed = false;
    expect(() => session.reviewDraft(draft.id)).toThrow();
  });
  it("closes when the next reservation fails without forwarding more audio", async () => {
    await turn();
    await done();
    budget.reserve.mockRejectedValueOnce(new Error("hard stop"));
    await expect(session.begin()).rejects.toThrow("hard stop");
    expect(close).toHaveBeenCalled();
    expect(() => session.audio("AAAA")).toThrow();
  });
  it("blocks overlapping turns and unsolicited responses", async () => {
    await ready();
    await session.begin();
    await expect(session.begin()).rejects.toThrow();
    await session.event({ type: "response.created", response: { id: "unexpected" } });
    expect(close).toHaveBeenCalled();
  });
  it("checks read permission on every audio input", async () => {
    await ready();
    await session.begin();
    allowed = false;
    expect(() => session.audio(Buffer.alloc(4800).toString("base64"))).toThrow();
    expect(close).toHaveBeenCalled();
  });
  it.each([
    {
      audio: { ...VOICE_CONFIG.audio, input: { ...VOICE_CONFIG.audio.input, turn_detection: {} } },
    },
    {
      audio: {
        ...VOICE_CONFIG.audio,
        input: { ...VOICE_CONFIG.audio.input, transcription: { model: "extra-cost" } },
      },
    },
    { model: "unknown" },
    { max_output_tokens: "inf" },
    { tools: [{ type: "mcp", name: "propose_task_draft" }] },
  ])("fails closed when the provider settings differ: %j", async (patch) => {
    await expect(session.begin()).rejects.toThrow();
    await session.event({ type: "session.updated", session: { ...VOICE_CONFIG, ...patch } });
    expect(close).toHaveBeenCalled();
  });
  it("retains unknown usage after disconnect and does not replay", async () => {
    await turn();
    session.close();
    await done();
    expect(budget.reconcile).not.toHaveBeenCalled();
    expect(() => session.commit()).toThrow();
  });
  it("rejects unknown tools without delegation", async () => {
    await turn();
    await done([{ ...draftCall, name: "execute_task" }]);
    expect(close).toHaveBeenCalled();
    expect(emit.mock.calls.some(([event]) => event.type === "draft")).toBe(false);
  });
  it("closes on a provider send failure without leaking its raw error", async () => {
    await ready();
    await session.begin();
    send.mockImplementationOnce(() => {
      throw new Error("sensitive header");
    });
    expect(() => session.audio(Buffer.alloc(4800).toString("base64"))).toThrow(
      "Voice transport unavailable",
    );
    expect(JSON.stringify(emit.mock.calls)).not.toContain("sensitive");
    expect(close).toHaveBeenCalled();
  });
  it("does not revive a session closed while its next reservation was pending", async () => {
    await turn();
    await done();
    let release!: (id: string) => void;
    budget.reserve.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = session.begin();
    session.close();
    release("late-hold");
    await expect(pending).rejects.toThrow();
    expect(() => session.audio("AAAA")).toThrow();
  });
  it("expires the rate contract before sending input", async () => {
    session.close();
    session = new LiveVoiceSession(
      budget as unknown as VoiceBudget,
      "first",
      () => true,
      emit,
      () => RATE_EXPIRY,
    );
    expect(() => session.attach({ send, close }, [])).toThrow();
  });
  it("closes an open session on the next send once the rate expiry passes", async () => {
    session.close();
    let clock = RATE_EXPIRY - 1;
    session = new LiveVoiceSession(
      budget as unknown as VoiceBudget,
      "first",
      () => true,
      emit,
      () => clock,
    );
    session.attach({ send, close }, []);
    await ready();
    await session.begin();
    session.audio(Buffer.alloc(4800).toString("base64"));
    const sent = send.mock.calls.length;
    clock = RATE_EXPIRY;
    expect(() => session.audio(Buffer.alloc(4800).toString("base64"))).toThrow(
      "Voice session unavailable",
    );
    expect(send).toHaveBeenCalledTimes(sent);
    expect(close).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith({ type: "closed", reason: PRICING_REVIEW_REASON });
  });
  it("closes an open session on the next provider event once the rate expiry passes", async () => {
    session.close();
    let clock = RATE_EXPIRY - 1;
    session = new LiveVoiceSession(
      budget as unknown as VoiceBudget,
      "first",
      () => true,
      emit,
      () => clock,
    );
    session.attach({ send, close }, []);
    await ready();
    clock = RATE_EXPIRY;
    await session.event({ type: "response.created", response: { id: "r1" } });
    expect(close).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith({ type: "closed", reason: PRICING_REVIEW_REASON });
    await expect(session.begin()).rejects.toThrow();
    expect(budget.reserve).not.toHaveBeenCalled();
  });
  it("terminates a pending handshake on timeout", () => {
    vi.useFakeTimers();
    session.close();
    session = new LiveVoiceSession(
      budget as unknown as VoiceBudget,
      "first",
      () => true,
      emit,
      () => NOW,
    );
    session.bindTransport({ send, close });
    vi.advanceTimersByTime(15000);
    expect(close).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
