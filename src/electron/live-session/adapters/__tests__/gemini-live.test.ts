import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GEMINI_LIVE_URL,
  GEMINI_USAGE_GRACE_MS,
  GeminiLiveAdapter,
  mapGeminiUsage,
  toGeminiSchema,
  turnUsage,
} from "../gemini-live";
import type { LiveRealtimeAdapterDeps, LiveSessionConfig } from "../types";
import { feed, jpegFrame, recorder, silence, socketFactory, tone, type Loose } from "./fakes";

const TOOLS = [
  {
    name: "type_text",
    description: "Type text into the focused field",
    parameters: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        text: { type: "string", description: "Text to type" },
        submit: { type: ["boolean", "null"] },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

function config(overrides: Partial<LiveSessionConfig> = {}): LiveSessionConfig {
  return {
    model: "gemini-4-live",
    instructions: "Operate the app the user is looking at.",
    tools: TOOLS,
    voice: "Puck",
    maxContextTokens: 32_000,
    maxOutputTokens: 1024,
    outputAudio: true,
    ...overrides,
  };
}

async function connected(
  cfg: LiveSessionConfig = config(),
  deps: Partial<LiveRealtimeAdapterDeps> = {},
) {
  const sockets = socketFactory();
  const rec = recorder();
  const adapter = new GeminiLiveAdapter({
    apiKey: "test key/+",
    model: cfg.model,
    createSocket: sockets.create,
    ...deps,
  });
  const ready = adapter.connect(cfg, rec.onEvent);
  const socket = sockets.socket;
  socket.open();
  socket.receive({ setupComplete: {} }, true);
  await ready;
  return { adapter, socket, rec };
}

const audioPart = (bytes: number) => ({
  inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(bytes, 2).toString("base64") },
});

afterEach(() => vi.useRealTimers());

describe("Gemini Live adapter: setup", () => {
  it("sends the setup and becomes ready on setupComplete", async () => {
    const { socket, rec, adapter } = await connected();
    expect(socket.url).toBe(`${GEMINI_LIVE_URL}?key=test%20key%2F%2B`);
    expect(socket.headers).toEqual({});
    const setup = socket.sent[0].setup as Loose;
    expect(setup).toMatchObject({
      model: "models/gemini-4-live",
      generationConfig: {
        responseModalities: ["AUDIO"],
        maxOutputTokens: 1024,
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } },
      },
      systemInstruction: { parts: [{ text: "Operate the app the user is looking at." }] },
      realtimeInputConfig: {
        automaticActivityDetection: { disabled: false },
        activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { triggerTokens: "32000", slidingWindow: {} },
    });
    expect(setup.tools[0].functionDeclarations[0]).toEqual({
      name: "type_text",
      description: "Type text into the focused field",
      behavior: "BLOCKING",
      parameters: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING", description: "Text to type" },
          submit: { type: "BOOLEAN", nullable: true },
        },
        required: ["text"],
      },
    });
    expect(rec.ofType("ready")[0].capabilities).toMatchObject({
      imageInput: "stream",
      inputSampleRate: 16000,
      outputSampleRate: 24000,
      serverVad: true,
    });
    expect(adapter.capabilities.imageInput).toBe("stream");
  });

  it("rejects when anything but setupComplete arrives first", async () => {
    const sockets = socketFactory();
    const rec = recorder();
    const adapter = new GeminiLiveAdapter({
      apiKey: "k",
      model: "gemini-4-live",
      createSocket: sockets.create,
    });
    const ready = adapter.connect(config(), rec.onEvent);
    sockets.socket.open();
    sockets.socket.receive({ serverContent: { turnComplete: true } });
    await expect(ready).rejects.toMatchObject({ code: "config_mismatch" });
    expect(sockets.socket.closeCalls).toBe(1);
    expect(rec.ofType("closed")).toHaveLength(1);
  });

  it("rejects when the provider closes during setup, without echoing the key", async () => {
    const sockets = socketFactory();
    const adapter = new GeminiLiveAdapter({
      apiKey: "AIzaSECRETSECRETSECRET",
      model: "gemini-4-live",
      createSocket: sockets.create,
    });
    const ready = adapter.connect(config(), () => {});
    sockets.socket.open();
    sockets.socket.emit("close", 1007, Buffer.from("Invalid key=AIzaSECRETSECRETSECRET"));
    const error = await ready.catch((e) => e);
    expect(error.code).toBe("closed_during_setup");
    expect(error.message).toContain("1007");
    expect(error.message).not.toContain("AIzaSECRET");
  });

  it("refuses limits above the model's", async () => {
    const adapter = new GeminiLiveAdapter({
      apiKey: "k",
      model: "gemini-4-live",
      createSocket: socketFactory().create,
    });
    await expect(
      adapter.connect(config({ maxContextTokens: 200_000 }), () => {}),
    ).rejects.toMatchObject({ code: "invalid_config" });
  });
});

describe("Gemini Live adapter: conversation", () => {
  it("streams 16 kHz audio in and 24 kHz audio out", async () => {
    const { adapter, socket, rec } = await connected();
    const pcm = tone(20, 16000);
    adapter.sendAudio(pcm);
    expect(socket.sent[1]).toEqual({
      realtimeInput: { audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" } },
    });
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(4800)] } } }, true);
    socket.receive({ serverContent: { generationComplete: true } });
    const started = rec.ofType("response_started")[0];
    const audio = rec.ofType("audio")[0];
    expect(audio).toMatchObject({ format: "pcm16", sampleRate: 24000, itemId: started.responseId });
    expect(audio.data).toEqual(Buffer.alloc(4800, 2));
    expect(rec.ofType("audio_done")[0]).toEqual({ type: "audio_done", itemId: started.responseId });
  });

  it("reports user and agent transcripts and finishes the turn", async () => {
    const { socket, rec } = await connected();
    socket.receive({ serverContent: { inputTranscription: { text: "open " } } });
    socket.receive({ serverContent: { inputTranscription: { text: "settings" } } });
    socket.receive({ serverContent: { outputTranscription: { text: "Opening" } } });
    socket.receive({ serverContent: { outputTranscription: { text: " it." } } });
    socket.receive({
      serverContent: { turnComplete: true },
      usageMetadata: {
        promptTokenCount: 120,
        responseTokenCount: 50,
        totalTokenCount: 170,
        promptTokensDetails: [
          { modality: "TEXT", tokenCount: 20 },
          { modality: "AUDIO", tokenCount: 60 },
          { modality: "VIDEO", tokenCount: 40 },
        ],
        responseTokensDetails: [{ modality: "AUDIO", tokenCount: 50 }],
      },
    });
    const transcripts = rec
      .ofType("transcript")
      .map(({ role, text, final }) => ({ role, text, final }));
    expect(transcripts).toEqual([
      { role: "user", text: "open ", final: false },
      { role: "user", text: "settings", final: false },
      { role: "user", text: "open settings", final: true },
      { role: "agent", text: "Opening", final: false },
      { role: "agent", text: " it.", final: false },
      { role: "agent", text: "Opening it.", final: true },
    ]);
    expect(rec.ofType("user_turn_ended")).toHaveLength(1);
    expect(rec.ofType("response_done")[0].usage).toEqual({
      inputTextTokens: 20,
      inputAudioTokens: 60,
      inputImageTokens: 40,
      cachedInputTokens: 0,
      outputTextTokens: 0,
      outputAudioTokens: 50,
    });
  });

  it("runs a blocking tool call and shows the post-action frame first", async () => {
    vi.useFakeTimers();
    let now = 10_000;
    const { adapter, socket, rec } = await connected(config(), { now: () => now });
    socket.receive({
      toolCall: { functionCalls: [{ id: "fc1", name: "type_text", args: { text: "hi" } }] },
    });
    expect(rec.ofType("tool_call")[0]).toEqual({
      type: "tool_call",
      callId: "fc1",
      name: "type_text",
      args: { text: "hi" },
    });
    adapter.sendFrame(jpegFrame()); // starts the 1 fps window
    adapter.sendToolResult("fc1", "typed", { frame: jpegFrame(80, "action") });
    const kinds = () => socket.sent.slice(1).map((m) => Object.keys(m)[0]);
    expect(kinds()).toEqual(["realtimeInput"]);
    now += 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(kinds()).toEqual(["realtimeInput", "realtimeInput", "toolResponse"]);
    expect(socket.sent.at(-1)).toEqual({
      toolResponse: {
        functionResponses: [{ id: "fc1", name: "type_text", response: { output: "typed" } }],
      },
    });
  });

  it("answers unknown tools itself and reports cancellations", async () => {
    const { adapter, socket, rec } = await connected();
    socket.receive({ toolCall: { functionCalls: [{ id: "x", name: "format_disk", args: {} }] } });
    expect(rec.ofType("tool_call")).toHaveLength(0);
    expect(socket.sent.at(-1)).toEqual({
      toolResponse: {
        functionResponses: [{ id: "x", name: "format_disk", response: { error: "Unknown tool" } }],
      },
    });
    socket.receive({
      toolCall: { functionCalls: [{ id: "y", name: "type_text", args: { text: "a" } }] },
    });
    socket.receive({ toolCallCancellation: { ids: ["y"] } });
    expect(rec.ofType("error").map((e) => e.code)).toEqual(["unknown_tool", "tool_call_cancelled"]);
    adapter.sendToolResult("y", "late");
    expect(rec.ofType("error").at(-1)?.code).toBe("unknown_call");
  });

  it("paces video frames to one per second, latest frame wins", async () => {
    vi.useFakeTimers();
    let now = 0;
    const { adapter, socket } = await connected(config(), { now: () => now });
    const first = jpegFrame(64);
    const second = jpegFrame(70);
    const third = jpegFrame(90);
    adapter.sendFrame(first);
    adapter.sendFrame(second);
    adapter.sendFrame(third);
    const videos = () => socket.sent.filter((m) => (m.realtimeInput as Loose | undefined)?.video);
    expect(videos()).toHaveLength(1);
    now = 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(videos()).toHaveLength(2);
    expect((videos()[1].realtimeInput as Loose).video).toEqual({
      data: third.jpeg.toString("base64"),
      mimeType: "image/jpeg",
    });
  });

  it("drops frames, not audio, under backpressure", async () => {
    const { adapter, socket } = await connected();
    socket.bufferedAmount = 5 * 1024 * 1024;
    adapter.sendFrame(jpegFrame());
    adapter.sendAudio(tone(20, 16000));
    expect(socket.sent.filter((m) => (m.realtimeInput as Loose | undefined)?.video)).toHaveLength(
      0,
    );
    expect(socket.sent.filter((m) => (m.realtimeInput as Loose | undefined)?.audio)).toHaveLength(
      1,
    );
  });

  it("stops forwarding audio when interrupted by the server or the client", async () => {
    const { adapter, socket, rec } = await connected();
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    socket.receive({ serverContent: { interrupted: true } });
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    expect(rec.ofType("audio")).toHaveLength(1);
    expect(rec.ofType("audio_done")[0]).toMatchObject({ interrupted: true });
    socket.receive({
      serverContent: { turnComplete: true },
      usageMetadata: { promptTokenCount: 5 },
    });

    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    adapter.interrupt(100);
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    expect(rec.ofType("audio")).toHaveLength(2);
    expect(rec.ofType("audio_done").at(-1)).toMatchObject({ interrupted: true });
  });

  it("waits briefly for trailing usage, then keeps the hold if none came", async () => {
    vi.useFakeTimers();
    const { socket, rec } = await connected();
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    socket.receive({ serverContent: { turnComplete: true } });
    expect(rec.ofType("response_done")).toHaveLength(0);
    socket.receive({ usageMetadata: { promptTokenCount: 10, responseTokenCount: 4 } });
    expect(rec.ofType("response_done")[0].usage).toMatchObject({
      inputAudioTokens: 10,
      outputAudioTokens: 4,
    });

    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    socket.receive({ serverContent: { turnComplete: true } });
    await vi.advanceTimersByTimeAsync(GEMINI_USAGE_GRACE_MS + 1);
    expect(rec.ofType("response_done")[1].usage).toBeUndefined();
  });

  it("keeps the hold for malformed usage", async () => {
    const { socket, rec } = await connected();
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    socket.receive({ usageMetadata: { promptTokenCount: -4 } });
    socket.receive({ serverContent: { turnComplete: true } });
    expect(rec.ofType("response_done")[0].usage).toBeUndefined();
  });

  it("reports goAway and treats non-JSON frames as fatal", async () => {
    const { socket, rec } = await connected();
    socket.receive({ goAway: { timeLeft: "30s" } });
    expect(rec.ofType("error")[0]).toMatchObject({ code: "go_away", fatal: false });
    expect(rec.ofType("error")[0].message).toContain("30s");
    socket.emit("message", Buffer.from([0xff, 0x00]), true);
    expect(rec.ofType("error")[1]).toMatchObject({ code: "protocol_error", fatal: true });
    expect(rec.ofType("closed")).toHaveLength(1);
  });

  it("flags malformed server content without closing", async () => {
    const { socket, rec } = await connected();
    socket.receive({ serverContent: { modelTurn: { parts: "nope" } } });
    socket.receive({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "@@@" } }] },
      },
    });
    expect(rec.ofType("error").map((e) => e.code)).toEqual(["invalid_event", "invalid_event"]);
    expect(rec.ofType("audio")).toHaveLength(0);
    expect(rec.ofType("closed")).toHaveLength(0);
  });
});

describe("Gemini Live adapter: silent replies and context", () => {
  it("keeps audio output, captioned by its transcription, and adds no context", async () => {
    const { socket, adapter } = await connected(config({ outputAudio: false }));
    const setup = socket.sent[0].setup as Loose;
    expect(setup.generationConfig.responseModalities).toEqual(["AUDIO"]);
    expect(setup.outputAudioTranscription).toEqual({});
    expect(adapter.capabilities.preloadContext).toBe(false);
    const sent = socket.sent.length;
    adapter.addContext("view one", jpegFrame());
    expect(socket.sent).toHaveLength(sent);
  });
});

describe("Gemini Live adapter: held responses", () => {
  it("buffers speech locally and sends it only on release", async () => {
    const { adapter, socket, rec } = await connected(config({ holdResponses: true }));
    const setup = socket.sent[0].setup as Loose;
    expect(setup.realtimeInputConfig.automaticActivityDetection.disabled).toBe(true);
    expect(adapter.capabilities).toMatchObject({
      serverVad: false,
      userTranscriptBeforeRelease: false,
    });

    feed((pcm) => adapter.sendAudio(pcm), silence(300, 16000), 16000);
    feed((pcm) => adapter.sendAudio(pcm), tone(800, 16000), 16000);
    feed((pcm) => adapter.sendAudio(pcm), silence(900, 16000), 16000);
    expect(rec.events.map((e) => e.type)).toEqual([
      "ready",
      "speech_started",
      "speech_stopped",
      "user_turn_ended",
    ]);
    expect(socket.sent).toHaveLength(1); // only the setup so far

    adapter.releaseResponse();
    const inputs = socket.sent.slice(1).map((m) => m.realtimeInput as Loose);
    expect(inputs[0]).toEqual({ activityStart: {} });
    expect(inputs.at(-1)).toEqual({ activityEnd: {} });
    const bytes = inputs
      .slice(1, -1)
      .reduce((sum, input) => sum + Buffer.from(String(input.audio.data), "base64").length, 0);
    expect(bytes).toBeGreaterThanOrEqual(800 * 32); // at least the spoken 800 ms
    adapter.releaseResponse();
    expect(socket.sent.slice(1)).toHaveLength(inputs.length);
  });

  it("barges in with activityStart and keeps that activity open until release", async () => {
    const { adapter, socket, rec } = await connected(config({ holdResponses: true }));
    socket.receive({ serverContent: { modelTurn: { parts: [audioPart(960)] } } });
    adapter.interrupt(50);
    expect(socket.sent.slice(1)).toEqual([{ realtimeInput: { activityStart: {} } }]);
    expect(rec.ofType("audio_done").at(-1)).toMatchObject({ interrupted: true });
    feed((pcm) => adapter.sendAudio(pcm), tone(600, 16000), 16000);
    feed((pcm) => adapter.sendAudio(pcm), silence(900, 16000), 16000);
    adapter.releaseResponse();
    const inputs = socket.sent.slice(1).map((m) => Object.keys(m.realtimeInput as Loose)[0]);
    expect(inputs.filter((kind) => kind === "activityStart")).toHaveLength(1);
    expect(inputs.at(-1)).toBe("activityEnd");
  });

  it("drops a discarded turn without sending anything", async () => {
    const { adapter, socket, rec } = await connected(config({ holdResponses: true }));
    feed((pcm) => adapter.sendAudio(pcm), tone(600, 16000), 16000);
    feed((pcm) => adapter.sendAudio(pcm), silence(900, 16000), 16000);
    expect(rec.ofType("user_turn_ended")).toHaveLength(1);
    adapter.discardTurn();
    adapter.releaseResponse();
    expect(socket.sent).toHaveLength(1);
  });
});

describe("Gemini usage helpers", () => {
  it("charges unattributed and tool-use tokens conservatively", () => {
    expect(
      mapGeminiUsage({
        promptTokenCount: 100,
        toolUsePromptTokenCount: 10,
        cachedContentTokenCount: 50,
        responseTokenCount: 30,
        thoughtsTokenCount: 7,
        promptTokensDetails: [{ modality: "TEXT", tokenCount: 40 }],
        responseTokensDetails: [{ modality: "TEXT", tokenCount: 5 }],
      }),
    ).toEqual({
      inputTextTokens: 40,
      inputAudioTokens: 70,
      inputImageTokens: 0,
      cachedInputTokens: 0,
      outputTextTokens: 12,
      outputAudioTokens: 25,
    });
  });

  it("reads running totals as totals and increments as a sum", () => {
    const sample = (n: number) => ({
      usage: {
        inputTextTokens: n,
        inputAudioTokens: 0,
        inputImageTokens: 0,
        cachedInputTokens: 0,
        outputTextTokens: 0,
        outputAudioTokens: 0,
      },
      total: n,
    });
    expect(turnUsage([sample(10), sample(30)])?.inputTextTokens).toBe(30);
    expect(turnUsage([sample(30), sample(10)])?.inputTextTokens).toBe(40);
    expect(turnUsage([])).toBeUndefined();
  });

  it("keeps only supported schema keys", () => {
    expect(
      toGeminiSchema({
        type: "object",
        additionalProperties: false,
        properties: { list: { type: "array", items: { type: "integer", examples: [1] } } },
      }),
    ).toEqual({
      type: "OBJECT",
      properties: { list: { type: "ARRAY", items: { type: "INTEGER" } } },
    });
  });
});
