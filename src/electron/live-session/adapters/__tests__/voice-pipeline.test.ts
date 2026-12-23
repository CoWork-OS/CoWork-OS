import { describe, expect, it, vi } from "vitest";
import { EnergyVad } from "../energy-vad";
import { MAX_TOOL_ROUNDS, VoicePipelineAdapter } from "../voice-pipeline";
import type {
  LivePipelineCompletion,
  LivePipelineMessage,
  LiveSessionConfig,
  LiveVoicePipelineDeps,
} from "../types";
import { feed, flush, jpegFrame, recorder, silence, tone } from "./fakes";

const RATE = 16000;
const TOOLS = [
  {
    name: "click",
    description: "Click a point",
    parameters: { type: "object", properties: { x: { type: "number" } } },
  },
];

function config(overrides: Partial<LiveSessionConfig> = {}): LiveSessionConfig {
  return {
    model: "app-model",
    instructions: "Operate the app.",
    tools: TOOLS,
    maxContextTokens: 32_000,
    maxOutputTokens: 1024,
    outputAudio: true,
    ...overrides,
  };
}

type CompleteRequest = Parameters<LiveVoicePipelineDeps["complete"]>[0];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function setup(
  complete: (request: CompleteRequest) => Promise<LivePipelineCompletion>,
  overrides: Partial<LiveVoicePipelineDeps> = {},
  cfg: LiveSessionConfig = config(),
) {
  const rec = recorder();
  const deps: LiveVoicePipelineDeps = {
    transcribe: vi.fn(async () => "open the settings"),
    speak: vi.fn(async () => ({ data: Buffer.alloc(4800, 3), format: "pcm16" as const })),
    complete: vi.fn(complete),
    ...overrides,
  };
  const adapter = new VoicePipelineAdapter(deps);
  await adapter.connect(cfg, rec.onEvent);
  const say = async (ms = 600) => {
    feed((pcm) => adapter.sendAudio(pcm), tone(ms, RATE), RATE);
    feed((pcm) => adapter.sendAudio(pcm), silence(800, RATE), RATE);
    await flush();
    await flush();
  };
  return { adapter, deps, rec, say };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await flush();
};

describe("energy VAD", () => {
  it("detects one turn in tone + silence and ignores a short click", () => {
    const vad = new EnergyVad({ sampleRate: RATE });
    const events = [
      ...vad.push(silence(500, RATE)),
      ...vad.push(tone(100, RATE)), // shorter than the 200 ms minimum
      ...vad.push(silence(500, RATE)),
    ];
    expect(events).toHaveLength(0);
    const turn = [...vad.push(tone(500, RATE)), ...vad.push(silence(800, RATE))];
    const types = turn.map((e) => e.type);
    expect(types[0]).toBe("speech_start");
    expect(types.at(-1)).toBe("speech_end");
    expect(types.filter((t) => t === "speech_end")).toHaveLength(1);
    const end = turn.at(-1) as Extract<(typeof turn)[number], { type: "speech_end" }>;
    expect(end.speechMs).toBeGreaterThanOrEqual(480);
    // pre-roll + speech + ~700 ms of trailing silence
    expect(end.audio.length / 2 / RATE).toBeGreaterThan(1.1);
  });

  it("ends a turn only after 700 ms of silence and adapts to steady noise", () => {
    const vad = new EnergyVad({ sampleRate: RATE });
    const noise = tone(2000, RATE, 300); // below the floor threshold
    expect(vad.push(noise)).toHaveLength(0);
    const events = [...vad.push(tone(400, RATE)), ...vad.push(silence(600, RATE))];
    expect(events.some((e) => e.type === "speech_end")).toBe(false);
    expect(vad.push(silence(200, RATE)).some((e) => e.type === "speech_end")).toBe(true);
  });

  it("caps an utterance at the maximum length", () => {
    const vad = new EnergyVad({ sampleRate: RATE, maxUtteranceMs: 1000 });
    const events = vad.push(tone(1500, RATE));
    expect(events.filter((e) => e.type === "speech_end")).toHaveLength(1);
  });
});

describe("voice pipeline adapter", () => {
  it("turns speech into a spoken reply", async () => {
    const { rec, deps, say } = await setup(async () => ({
      text: "Opening settings.",
      toolCalls: [],
      usage: { inputTokens: 100, outputTokens: 12 },
    }));
    await say();
    await settle();
    const wav = vi.mocked(deps.transcribe).mock.calls[0][0];
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(RATE);
    expect(rec.events.map((e) => e.type)).toEqual([
      "ready",
      "speech_started",
      "speech_stopped",
      "transcript",
      "user_turn_ended",
      "response_started",
      "transcript",
      "audio",
      "audio_done",
      "response_done",
    ]);
    expect(rec.ofType("audio")[0]).toMatchObject({ format: "pcm16", sampleRate: 24000 });
    expect(rec.ofType("response_done")[0].usage).toEqual({
      inputTextTokens: 100,
      inputAudioTokens: 0,
      inputImageTokens: 0,
      cachedInputTokens: 0,
      outputTextTokens: 12,
      outputAudioTokens: 0,
    });
  });

  it("runs tool calls one at a time and feeds results back", async () => {
    const requests: LivePipelineMessage[][] = [];
    let call = 0;
    const { adapter, rec, say } = await setup(async (request) => {
      requests.push(request.messages);
      call++;
      if (call === 1)
        return { text: "", toolCalls: [{ callId: "c1", name: "click", args: { x: 1 } }] };
      return { text: "Done.", toolCalls: [] };
    });
    await say();
    await settle();
    expect(rec.ofType("tool_call")[0]).toEqual({
      type: "tool_call",
      callId: "c1",
      name: "click",
      args: { x: 1 },
    });
    expect(requests).toHaveLength(1);
    adapter.sendToolResult("c1", { clicked: true }, { frame: jpegFrame() });
    await settle();
    expect(requests).toHaveLength(2);
    expect(requests[1].at(-1)).toEqual({
      role: "tool",
      callId: "c1",
      name: "click",
      content: '{"clicked":true}',
    });
    expect(rec.ofType("response_done")).toHaveLength(1);
    expect(rec.ofType("response_done")[0].usage).toBeUndefined(); // no usage reported
  });

  it("stops after the tool round limit and asks for a spoken answer", async () => {
    let n = 0;
    const tools: number[] = [];
    const { adapter, rec, say } = await setup(async (request) => {
      tools.push(request.tools.length);
      n++;
      return { text: "still going", toolCalls: [{ callId: `c${n}`, name: "click", args: {} }] };
    });
    await say();
    for (let i = 1; i <= MAX_TOOL_ROUNDS; i++) {
      await settle();
      adapter.sendToolResult(`c${i}`, "ok");
    }
    await settle();
    expect(tools).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(tools.at(-1)).toBe(0);
    expect(rec.ofType("tool_call")).toHaveLength(MAX_TOOL_ROUNDS);
    expect(rec.ofType("error").map((e) => e.code)).toContain("tool_round_limit");
    expect(rec.ofType("response_done")).toHaveLength(1);
  });

  it("aborts generation when the user talks over it", async () => {
    const pending = deferred<LivePipelineCompletion>();
    const signals: AbortSignal[] = [];
    const { rec, say, deps } = await setup(async (request) => {
      signals.push(request.signal);
      return pending.promise;
    });
    await say();
    await settle();
    expect(signals[0].aborted).toBe(false);
    // The user speaks again while the model is still thinking.
    await say();
    expect(signals[0].aborted).toBe(true);
    pending.resolve({
      text: "too late",
      toolCalls: [],
      usage: { inputTokens: 5, outputTokens: 1 },
    });
    await settle();
    expect(rec.ofType("audio").filter((e) => e.itemId === "pipeline-agent-1")).toHaveLength(0);
    const first = rec.ofType("response_done").find((e) => e.responseId === "pipeline-response-1");
    expect(first?.usage?.inputTextTokens).toBe(5);
    expect(vi.mocked(deps.complete).mock.calls).toHaveLength(2);
  });

  it("aborts a pending tool wait on barge-in and records a late result", async () => {
    let call = 0;
    const seen: LivePipelineMessage[][] = [];
    const { adapter, rec, say } = await setup(async (request) => {
      seen.push(request.messages);
      call++;
      if (call === 1) return { text: "", toolCalls: [{ callId: "c1", name: "click", args: {} }] };
      return { text: "ok", toolCalls: [] };
    });
    await say();
    await settle();
    expect(rec.ofType("tool_call")).toHaveLength(1);
    await say(); // barge-in while the tool runs; starts a new turn
    await settle();
    const toolMessage = (messages: LivePipelineMessage[]) =>
      messages.find((m) => m.role === "tool") as Extract<LivePipelineMessage, { role: "tool" }>;
    expect(toolMessage(seen[1]).content).toContain("Interrupted");
    // The click still happened: its late result replaces the placeholder.
    adapter.sendToolResult("c1", { clicked: true });
    await settle();
    expect(rec.ofType("error").map((e) => e.code)).not.toContain("unknown_call");
    await say();
    await settle();
    expect(toolMessage(seen[2]).content).toBe('{"clicked":true}');
  });

  it("stops playback of the last reply when the user starts speaking", async () => {
    const { rec, say } = await setup(async () => ({ text: "Hello there.", toolCalls: [] }));
    await say();
    await settle();
    await say();
    await settle();
    const interrupted = rec.ofType("audio_done").filter((e) => e.interrupted);
    expect(interrupted).toEqual([
      { type: "audio_done", itemId: "pipeline-agent-1", interrupted: true },
    ]);
  });

  it("holds the turn until release and drops it on discard", async () => {
    const { adapter, rec, deps, say } = await setup(
      async () => ({ text: "Sure.", toolCalls: [] }),
      {},
      config({ holdResponses: true }),
    );
    await say();
    await settle();
    expect(rec.ofType("user_turn_ended")).toHaveLength(1);
    expect(rec.ofType("transcript")[0]).toMatchObject({
      role: "user",
      final: true,
      text: "open the settings",
    });
    expect(deps.complete).not.toHaveBeenCalled();
    adapter.releaseResponse();
    await settle();
    expect(deps.complete).toHaveBeenCalledTimes(1);
    await say();
    await settle();
    adapter.discardTurn();
    adapter.releaseResponse();
    await settle();
    expect(deps.complete).toHaveBeenCalledTimes(1);
  });

  it("answers in text alone when replies are silent", async () => {
    const { rec, deps, say } = await setup(
      async () => ({ text: "144", toolCalls: [] }),
      {},
      config({ outputAudio: false }),
    );
    await say();
    await settle();
    expect(deps.speak).not.toHaveBeenCalled();
    expect(rec.ofType("audio")).toHaveLength(0);
    expect(rec.ofType("transcript").at(-1)).toMatchObject({
      role: "agent",
      text: "144",
      final: true,
    });
    expect(rec.ofType("response_done")).toHaveLength(1);
  });

  it("puts the added context before the held request and keeps only the latest", async () => {
    const requests: Array<{ messages: LivePipelineMessage[]; frame: unknown }> = [];
    const { adapter, say } = await setup(
      async (request) => {
        requests.push({ messages: request.messages, frame: request.frame });
        return { text: "", toolCalls: [] };
      },
      {},
      config({ holdResponses: true }),
    );
    expect(adapter.capabilities.preloadContext).toBe(true);
    const frame = jpegFrame(90);
    await say();
    await settle();
    adapter.addContext("view one");
    adapter.addContext("view two", frame);
    adapter.releaseResponse();
    await settle();
    expect(requests[0]?.messages).toEqual([
      { role: "user", content: "view two" },
      { role: "user", content: "open the settings" },
    ]);
    expect(requests[0]?.frame).toBe(frame);
    await say();
    await settle();
    adapter.addContext("view three");
    adapter.releaseResponse();
    await settle();
    const contexts = requests[1]?.messages.filter((m) => m.content.startsWith("view"));
    expect(contexts).toEqual([{ role: "user", content: "view three" }]);
  });

  it("passes the latest frame only when the model accepts images", async () => {
    const frames: unknown[] = [];
    const { adapter, say } = await setup(async (request) => {
      frames.push(request.frame);
      return { text: "ok", toolCalls: [] };
    });
    const latest = jpegFrame(90);
    adapter.sendFrame(jpegFrame(64));
    adapter.sendFrame(latest);
    await say();
    await settle();
    expect(frames[0]).toBe(latest);

    const blind = await setup(
      async (request) => {
        frames.push(request.frame);
        return { text: "ok", toolCalls: [] };
      },
      { supportsImages: false },
    );
    expect(blind.adapter.capabilities.imageInput).toBe("none");
    blind.adapter.sendFrame(latest);
    await blind.say();
    await settle();
    expect(frames[1]).toBeUndefined();
  });

  it("reports failures without crashing the session", async () => {
    const { rec, say } = await setup(
      async () => {
        throw new Error("upstream secret detail");
      },
      { transcribe: vi.fn(async () => "hello") },
    );
    await say();
    await settle();
    const error = rec.ofType("error")[0];
    expect(error).toMatchObject({ code: "completion_failed", fatal: false });
    expect(error.message).not.toContain("secret");
    expect(rec.ofType("response_done")[0].usage).toBeUndefined();
  });

  it("emits nothing after close", async () => {
    const pending = deferred<LivePipelineCompletion>();
    const { adapter, rec, say } = await setup(async () => pending.promise);
    await say();
    await settle();
    adapter.close("done");
    pending.resolve({ text: "late", toolCalls: [] });
    await settle();
    expect(rec.events.at(-1)).toMatchObject({ type: "closed", reason: "done" });
  });
});
