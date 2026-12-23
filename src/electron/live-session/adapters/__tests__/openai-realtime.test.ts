import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_ITEMS,
  OpenAIRealtimeAdapter,
  mapRealtimeUsage,
  realtimeUrl,
  type RealtimeProviderId,
} from "../openai-realtime";
import type { LiveRealtimeAdapterDeps, LiveSessionConfig } from "../types";
import { feed, jpegFrame, recorder, silence, socketFactory, tone, type Loose } from "./fakes";

const TOOLS = [
  {
    name: "click",
    description: "Click a point in the window",
    parameters: {
      type: "object",
      properties: { x: { type: "number" }, y: { type: "number" } },
      required: ["x", "y"],
      additionalProperties: false,
    },
  },
];

function config(overrides: Partial<LiveSessionConfig> = {}): LiveSessionConfig {
  return {
    model: "gpt-realtime-2.1",
    instructions: "Operate the app the user is looking at.",
    tools: TOOLS,
    voice: "marin",
    maxContextTokens: 32_000,
    maxOutputTokens: 1024,
    outputAudio: true,
    ...overrides,
  };
}

async function connected(
  provider: RealtimeProviderId = "openai",
  cfg: LiveSessionConfig = config(),
  deps: Partial<LiveRealtimeAdapterDeps> = {},
) {
  const sockets = socketFactory();
  const rec = recorder();
  const adapter = new OpenAIRealtimeAdapter(provider, {
    apiKey: "test-key",
    model: cfg.model,
    createSocket: sockets.create,
    ...deps,
  });
  const ready = adapter.connect(cfg, rec.onEvent);
  const socket = sockets.socket;
  socket.open();
  const update = socket.ofType("session.update")[0];
  socket.receive({ type: "session.updated", session: update.session });
  await ready;
  return { adapter, socket, rec };
}

function audioDelta(responseId: string, itemId: string, bytes: number) {
  return {
    type: "response.output_audio.delta",
    response_id: responseId,
    item_id: itemId,
    delta: Buffer.alloc(bytes, 1).toString("base64"),
  };
}

afterEach(() => vi.useRealTimers());

describe("OpenAI realtime adapter: session setup", () => {
  it("connects with the key in a header and confirms the echoed session", async () => {
    const { adapter, socket, rec } = await connected();
    expect(socket.url).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1");
    expect(socket.headers).toEqual({ Authorization: "Bearer test-key" });
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session).toMatchObject({
      type: "realtime",
      model: "gpt-realtime-2.1",
      output_modalities: ["audio"],
      max_output_tokens: 1024,
      tool_choice: "auto",
      truncation: { type: "retention_ratio", token_limits: { post_instructions: 32_000 } },
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          turn_detection: { type: "semantic_vad", create_response: true, interrupt_response: true },
          transcription: { model: "gpt-transcribe" },
        },
        output: { format: { type: "audio/pcm", rate: 24000 }, voice: "marin" },
      },
    });
    // gpt-transcribe takes `languages`, not `language`; the adapter sends no hint at all.
    expect(session.audio.input.transcription).toEqual({ model: "gpt-transcribe" });
    expect(session.tools).toEqual([{ type: "function", ...TOOLS[0] }]);
    expect(rec.ofType("ready")[0].capabilities).toMatchObject({
      imageInput: "items",
      inputSampleRate: 24000,
      outputSampleRate: 24000,
      serverVad: true,
      canHoldResponses: true,
    });
    expect(adapter.capabilities.imageInput).toBe("items");
  });

  it.each([
    ["tools", (s: Loose) => ({ ...s, tools: [] })],
    ["model", (s: Loose) => ({ ...s, model: "gpt-realtime" })],
    [
      "turn_detection",
      (s: Loose) => ({
        ...s,
        audio: { ...s.audio, input: { ...s.audio.input, turn_detection: null } },
      }),
    ],
    [
      "transcription",
      (s: Loose) => ({
        ...s,
        audio: {
          ...s.audio,
          input: { ...s.audio.input, transcription: { model: "gpt-4o-mini-transcribe" } },
        },
      }),
    ],
    ["max_output_tokens", (s: Loose) => ({ ...s, max_output_tokens: "inf" })],
    [
      "output format",
      (s: Loose) => ({
        ...s,
        audio: { ...s.audio, output: { ...s.audio.output, format: { type: "audio/pcmu" } } },
      }),
    ],
  ])("rejects and closes when the echoed %s differs", async (label, mutate) => {
    const sockets = socketFactory();
    const rec = recorder();
    const adapter = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: sockets.create,
    });
    const ready = adapter.connect(config(), rec.onEvent);
    sockets.socket.open();
    const session = sockets.socket.ofType("session.update")[0].session as Loose;
    sockets.socket.receive({ type: "session.updated", session: mutate(session) });
    await expect(ready).rejects.toMatchObject({ code: "config_mismatch" });
    expect(String((await ready.catch((e) => e)).message)).toContain(label);
    expect(sockets.socket.closeCalls).toBe(1);
    expect(rec.ofType("closed")).toHaveLength(1);
    expect(rec.ofType("ready")).toHaveLength(0);
  });

  it("rejects a provider error during setup and a config for another model", async () => {
    const sockets = socketFactory();
    const adapter = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: sockets.create,
    });
    await expect(adapter.connect(config({ model: "other" }), () => {})).rejects.toMatchObject({
      code: "invalid_config",
    });
    const second = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: sockets.create,
    });
    const ready = second.connect(config(), () => {});
    sockets.socket.open();
    sockets.socket.receive({
      type: "error",
      error: { type: "invalid_request_error", code: "invalid_value", message: "bad voice" },
    });
    await expect(ready).rejects.toMatchObject({ code: "invalid_value" });
  });

  it("times out when the provider never confirms", async () => {
    vi.useFakeTimers();
    const sockets = socketFactory();
    const adapter = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: sockets.create,
      connectTimeoutMs: 1000,
    });
    const ready = adapter.connect(config(), () => {});
    const settled = expect(ready).rejects.toMatchObject({ code: "connect_timeout" });
    sockets.socket.open();
    await vi.advanceTimersByTimeAsync(1001);
    await settled;
    expect(sockets.socket.closeCalls).toBe(1);
  });

  it("refuses output limits the provider cannot honour", async () => {
    const adapter = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: socketFactory().create,
    });
    await expect(
      adapter.connect(config({ maxOutputTokens: 5000 }), () => {}),
    ).rejects.toMatchObject({
      code: "invalid_config",
    });
  });
});

describe("OpenAI realtime adapter: conversation", () => {
  it("streams audio in and out", async () => {
    const { adapter, socket, rec } = await connected();
    const pcm = tone(100, 24000);
    adapter.sendAudio(pcm);
    expect(socket.ofType("input_audio_buffer.append")[0].audio).toBe(pcm.toString("base64"));

    socket.receive({ type: "response.created", response: { id: "resp_1" } });
    socket.receive(audioDelta("resp_1", "item_a", 4800));
    socket.receive({
      type: "response.output_audio.done",
      response_id: "resp_1",
      item_id: "item_a",
    });
    expect(rec.ofType("response_started")[0]).toEqual({
      type: "response_started",
      responseId: "resp_1",
    });
    const audio = rec.ofType("audio")[0];
    expect(audio).toMatchObject({ format: "pcm16", sampleRate: 24000, itemId: "item_a" });
    expect(audio.data).toEqual(Buffer.alloc(4800, 1));
    expect(rec.ofType("audio_done")[0]).toEqual({ type: "audio_done", itemId: "item_a" });
  });

  it("reports speech, user and agent transcripts", async () => {
    const { socket, rec } = await connected();
    socket.receive({ type: "input_audio_buffer.speech_started", audio_start_ms: 0, item_id: "u1" });
    socket.receive({ type: "input_audio_buffer.speech_stopped", audio_end_ms: 900, item_id: "u1" });
    socket.receive({ type: "input_audio_buffer.committed", item_id: "u1" });
    socket.receive({
      type: "conversation.item.input_audio_transcription.delta",
      item_id: "u1",
      delta: "open ",
    });
    socket.receive({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "u1",
      content_index: 0,
      transcript: "open settings",
      languages: [{ code: "en" }],
      usage: { type: "duration", seconds: 0.9 },
    });
    socket.receive({
      type: "response.output_audio_transcript.delta",
      response_id: "r",
      item_id: "a1",
      delta: "Sure",
    });
    socket.receive({
      type: "response.output_audio_transcript.done",
      response_id: "r",
      item_id: "a1",
      transcript: "Sure, opening it.",
    });
    expect(rec.events.map((e) => e.type)).toEqual([
      "ready",
      "speech_started",
      "speech_stopped",
      "user_turn_ended",
      "transcript",
      "transcript",
      "transcript",
      "transcript",
    ]);
    expect(rec.ofType("transcript")).toEqual([
      { type: "transcript", role: "user", text: "open ", final: false, itemId: "u1" },
      {
        type: "transcript",
        role: "user",
        text: "open settings",
        final: true,
        itemId: "u1",
        transcriptionUsage: { model: "gpt-transcribe", seconds: 0.9 },
      },
      { type: "transcript", role: "agent", text: "Sure", final: false, itemId: "a1" },
      { type: "transcript", role: "agent", text: "Sure, opening it.", final: true, itemId: "a1" },
    ]);
  });

  it("runs a tool call and continues once the response finished", async () => {
    const { adapter, socket, rec } = await connected();
    socket.receive({ type: "response.created", response: { id: "resp_1" } });
    socket.receive({
      type: "response.function_call_arguments.done",
      response_id: "resp_1",
      item_id: "fc_1",
      call_id: "call_1",
      name: "click",
      arguments: '{"x":10,"y":20}',
    });
    expect(rec.ofType("tool_call")[0]).toEqual({
      type: "tool_call",
      callId: "call_1",
      name: "click",
      args: { x: 10, y: 20 },
    });
    adapter.sendToolResult("call_1", { ok: true }, { frame: jpegFrame() });
    const output = socket.ofType("conversation.item.create")[0].item as Record<string, unknown>;
    expect(output).toEqual({
      type: "function_call_output",
      call_id: "call_1",
      output: '{"ok":true}',
    });
    const image = socket.ofType("conversation.item.create")[1].item as Loose;
    expect(image.content[0].type).toBe("input_image");
    // The response is still open: continuing now would collide with it.
    expect(socket.ofType("response.create")).toHaveLength(0);
    socket.receive({ type: "response.done", response: { id: "resp_1", status: "completed" } });
    expect(socket.ofType("response.create")).toHaveLength(1);
    // The continuation response sees the output; it must not trigger another.
    socket.receive({ type: "response.created", response: { id: "resp_2" } });
    socket.receive({ type: "response.done", response: { id: "resp_2", status: "completed" } });
    expect(socket.ofType("response.create")).toHaveLength(1);
  });

  it("answers unknown tools and invalid arguments itself", async () => {
    const { socket, rec } = await connected();
    socket.receive({ type: "response.created", response: { id: "resp_1" } });
    socket.receive({
      type: "response.function_call_arguments.done",
      call_id: "call_x",
      name: "rm_rf",
      arguments: "{}",
    });
    socket.receive({
      type: "response.function_call_arguments.done",
      call_id: "call_y",
      name: "click",
      arguments: "{not json",
    });
    expect(rec.ofType("tool_call")).toHaveLength(0);
    expect(rec.ofType("error").map((e) => e.code)).toEqual([
      "unknown_tool",
      "invalid_tool_arguments",
    ]);
    const outputs = socket.ofType("conversation.item.create").map((m) => (m.item as Loose).call_id);
    expect(outputs).toEqual(["call_x", "call_y"]);
    expect(socket.ofType("response.create")).toHaveLength(0);
    socket.receive({ type: "response.done", response: { id: "resp_1", status: "completed" } });
    expect(socket.ofType("response.create")).toHaveLength(1);
  });

  it("interrupts: cancels, truncates to the played audio and drops the rest", async () => {
    const { adapter, socket, rec } = await connected();
    socket.receive({ type: "response.created", response: { id: "resp_1" } });
    socket.receive(audioDelta("resp_1", "item_a", 48_000)); // 1000 ms at 24 kHz
    adapter.interrupt(400);
    expect(socket.ofType("response.cancel")).toHaveLength(1);
    expect(socket.ofType("conversation.item.truncate")[0]).toEqual({
      type: "conversation.item.truncate",
      item_id: "item_a",
      content_index: 0,
      audio_end_ms: 400,
    });
    expect(rec.ofType("audio_done").at(-1)).toEqual({
      type: "audio_done",
      itemId: "item_a",
      interrupted: true,
    });
    socket.receive(audioDelta("resp_1", "item_a", 4800));
    expect(rec.ofType("audio")).toHaveLength(1);
    socket.receive({
      type: "error",
      error: { type: "invalid_request_error", code: "response_cancel_not_active" },
    });
    expect(rec.ofType("error")).toHaveLength(0);
    socket.receive({
      type: "response.done",
      response: {
        id: "resp_1",
        status: "cancelled",
        usage: { input_tokens: 10, output_tokens: 5 },
      },
    });
    expect(rec.ofType("response_done")[0].usage).toBeDefined();
  });

  it("never truncates past the audio that arrived", async () => {
    const { adapter, socket } = await connected();
    socket.receive({ type: "response.created", response: { id: "resp_1" } });
    socket.receive(audioDelta("resp_1", "item_a", 4800)); // 100 ms
    socket.receive({ type: "response.done", response: { id: "resp_1", status: "completed" } });
    adapter.interrupt(5000);
    expect(socket.ofType("response.cancel")).toHaveLength(0);
    expect(socket.ofType("conversation.item.truncate")[0].audio_end_ms).toBe(100);
  });

  it("keeps at most three image items in context", async () => {
    const { adapter, socket } = await connected();
    for (let i = 0; i < 5; i++) adapter.sendFrame(jpegFrame());
    const creates = socket.ofType("conversation.item.create").map((m) => m.item as Loose);
    expect(creates).toHaveLength(5);
    expect(creates[0].content[0].image_url).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    const deleted = socket.ofType("conversation.item.delete").map((m) => m.item_id);
    expect(deleted).toEqual([creates[0].id, creates[1].id]);
    expect(creates.length - deleted.length).toBe(MAX_IMAGE_ITEMS);
  });

  it("prunes by the id the provider assigned when it differs", async () => {
    const { adapter, socket } = await connected();
    adapter.sendFrame(jpegFrame());
    socket.receive({
      type: "conversation.item.added",
      item: {
        id: "server_img_1",
        type: "message",
        role: "user",
        content: [{ type: "input_image" }],
      },
    });
    for (let i = 0; i < 3; i++) adapter.sendFrame(jpegFrame());
    expect(socket.ofType("conversation.item.delete")[0].item_id).toBe("server_img_1");
  });

  it("drops frames, not audio, under backpressure and closes when stalled", async () => {
    const { adapter, socket, rec } = await connected();
    socket.bufferedAmount = 5 * 1024 * 1024;
    adapter.sendFrame(jpegFrame());
    adapter.sendAudio(tone(20, 24000));
    expect(socket.ofType("conversation.item.create")).toHaveLength(0);
    expect(socket.ofType("input_audio_buffer.append")).toHaveLength(1);
    socket.bufferedAmount = 13 * 1024 * 1024;
    adapter.sendAudio(tone(20, 24000));
    expect(rec.ofType("error")[0]).toMatchObject({ code: "backpressure", fatal: true });
    expect(rec.ofType("closed")).toHaveLength(1);
  });

  it("maps response usage with modality and cache details", async () => {
    const { socket, rec } = await connected();
    socket.receive({
      type: "response.done",
      response: {
        id: "resp_1",
        status: "completed",
        usage: {
          total_tokens: 1700,
          input_tokens: 1500,
          output_tokens: 200,
          input_token_details: {
            text_tokens: 500,
            audio_tokens: 700,
            image_tokens: 300,
            cached_tokens: 250,
            cached_tokens_details: { text_tokens: 200, audio_tokens: 50, image_tokens: 0 },
          },
          output_token_details: { text_tokens: 40, audio_tokens: 160 },
        },
      },
    });
    expect(rec.ofType("response_done")[0]).toEqual({
      type: "response_done",
      responseId: "resp_1",
      usage: {
        inputTextTokens: 300,
        inputAudioTokens: 650,
        inputImageTokens: 300,
        cachedInputTokens: 250,
        outputTextTokens: 40,
        outputAudioTokens: 160,
      },
    });
  });

  it("charges unattributed tokens as audio and drops malformed usage", () => {
    expect(mapRealtimeUsage({ input_tokens: 100, output_tokens: 10 })).toEqual({
      inputTextTokens: 0,
      inputAudioTokens: 100,
      inputImageTokens: 0,
      cachedInputTokens: 0,
      outputTextTokens: 0,
      outputAudioTokens: 10,
    });
    // Cached tokens without a modality breakdown get no discount.
    expect(
      mapRealtimeUsage({
        input_tokens: 100,
        output_tokens: 0,
        input_token_details: { text_tokens: 100, cached_tokens: 80 },
      })?.cachedInputTokens,
    ).toBe(0);
    expect(mapRealtimeUsage({ input_tokens: -1, output_tokens: 1 })).toBeUndefined();
    expect(mapRealtimeUsage({ input_tokens: 1.5, output_tokens: 1 })).toBeUndefined();
    expect(mapRealtimeUsage(undefined)).toBeUndefined();
  });

  it("reports provider errors without closing", async () => {
    const { socket, rec } = await connected();
    socket.receive({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "item_not_found",
        message: "Item api_key=sk-abcdefghijklmnop missing",
      },
    });
    const error = rec.ofType("error")[0];
    expect(error).toMatchObject({ code: "item_not_found", fatal: false });
    expect(error.message).not.toContain("sk-abcdefghijklmnop");
    expect(rec.ofType("closed")).toHaveLength(0);
  });

  it("treats malformed frames as fatal and malformed events as ignorable", async () => {
    const { socket, rec } = await connected();
    socket.receive({
      type: "response.output_audio.delta",
      response_id: "r",
      item_id: "i",
      delta: "%%%",
    });
    expect(rec.ofType("error")[0]).toMatchObject({ code: "invalid_event", fatal: false });
    expect(rec.ofType("audio")).toHaveLength(0);
    socket.emit("message", "this is not json", false);
    expect(rec.ofType("error")[1]).toMatchObject({ code: "protocol_error", fatal: true });
    expect(rec.ofType("closed")).toHaveLength(1);
  });

  it("reports connected time when closed and ignores later messages", async () => {
    let now = 1000;
    const { adapter, socket, rec } = await connected("openai", config(), { now: () => now });
    now = 61_000;
    adapter.close("user ended the session");
    expect(rec.ofType("closed")[0]).toEqual({
      type: "closed",
      reason: "user ended the session",
      connectedMs: 60_000,
    });
    socket.receive({ type: "response.created", response: { id: "late" } });
    adapter.close();
    expect(rec.ofType("closed")).toHaveLength(1);
    expect(rec.ofType("response_started")).toHaveLength(0);
  });
});

describe("OpenAI realtime adapter: silent replies", () => {
  it("asks for text only, without audio output, and captions output_text", async () => {
    const { socket, rec, adapter } = await connected("openai", config({ outputAudio: false }));
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.output_modalities).toEqual(["text"]);
    expect(session.audio.output).toBeUndefined();
    expect(session.audio.input).toMatchObject({
      format: { type: "audio/pcm", rate: 24000 },
      turn_detection: { type: "semantic_vad" },
    });
    expect(adapter.capabilities.preloadContext).toBe(true);
    const part = { response_id: "r1", item_id: "i1", output_index: 0, content_index: 0 };
    socket.receive({ type: "response.output_text.delta", ...part, delta: "14" });
    socket.receive({ type: "response.output_text.delta", ...part, delta: "4" });
    socket.receive({ type: "response.output_text.done", ...part, text: "144" });
    expect(rec.ofType("transcript")).toEqual([
      { type: "transcript", role: "agent", text: "14", final: false, itemId: "i1" },
      { type: "transcript", role: "agent", text: "4", final: false, itemId: "i1" },
      { type: "transcript", role: "agent", text: "144", final: true, itemId: "i1" },
    ]);
    expect(rec.ofType("audio")).toHaveLength(0);
  });

  it("rejects a text-only session the provider echoes with audio output", async () => {
    const sockets = socketFactory();
    const adapter = new OpenAIRealtimeAdapter("openai", {
      apiKey: "test-key",
      model: "gpt-realtime-2.1",
      createSocket: sockets.create,
    });
    const ready = adapter.connect(config({ outputAudio: false }), () => {});
    sockets.socket.open();
    const session = sockets.socket.ofType("session.update")[0].session as Loose;
    sockets.socket.receive({
      type: "session.updated",
      session: { ...session, output_modalities: ["audio"] },
    });
    await expect(ready).rejects.toMatchObject({ code: "config_mismatch" });
    expect(String((await ready.catch((e) => e)).message)).toContain("output modalities");
  });

  it("keeps xAI on audio, which has no text-only output", async () => {
    const { socket, adapter } = await connected(
      "xai",
      config({ model: "grok-voice-3.0", voice: "eve", outputAudio: false }),
    );
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.voice).toBe("eve");
    expect(session.output_modalities).toBeUndefined();
    expect(adapter.capabilities.preloadContext).toBe(false);
  });
});

describe("OpenAI realtime adapter: added context", () => {
  it("adds one user item without asking for a response, and keeps only the latest", async () => {
    const { adapter, socket } = await connected();
    adapter.addContext("view one", jpegFrame());
    const first = socket.ofType("conversation.item.create")[0].item as Loose;
    expect(first).toMatchObject({ type: "message", role: "user" });
    expect(first.content).toEqual([
      { type: "input_text", text: "view one" },
      { type: "input_image", image_url: expect.stringMatching(/^data:image\/jpeg;base64,/) },
    ]);
    // The provider assigned its own id: that is the one deleted next time.
    socket.receive({
      type: "conversation.item.added",
      item: {
        id: "server_ctx_1",
        type: "message",
        role: "user",
        content: [{ type: "input_text" }, { type: "input_image" }],
      },
    });
    adapter.addContext("view two");
    const second = socket.ofType("conversation.item.create")[1].item as Loose;
    expect(second.content).toEqual([{ type: "input_text", text: "view two" }]);
    adapter.addContext("x".repeat(40_000));
    const third = socket.ofType("conversation.item.create")[2].item as Loose;
    expect(String(third.content[0].text)).toHaveLength(32 * 1024);
    expect(socket.ofType("conversation.item.delete").map((m) => m.item_id)).toEqual([
      "server_ctx_1",
      second.id,
    ]);
    expect(socket.ofType("response.create")).toHaveLength(0);
    // Context is not an image item: frames still prune only frames.
    for (let i = 0; i < MAX_IMAGE_ITEMS; i++) adapter.sendFrame(jpegFrame());
    expect(socket.ofType("conversation.item.delete")).toHaveLength(2);
    adapter.addContext("   ");
    expect(socket.ofType("conversation.item.create")).toHaveLength(3 + MAX_IMAGE_ITEMS);
  });
});

describe("OpenAI realtime adapter: held responses", () => {
  it("waits for release before responding and deletes discarded turns", async () => {
    const { adapter, socket, rec } = await connected("openai", config({ holdResponses: true }));
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.audio.input.turn_detection.create_response).toBe(false);
    expect(adapter.capabilities.userTranscriptBeforeRelease).toBe(true);

    socket.receive({ type: "input_audio_buffer.committed", item_id: "u1" });
    expect(rec.ofType("user_turn_ended")[0]).toEqual({ type: "user_turn_ended", itemId: "u1" });
    expect(socket.ofType("response.create")).toHaveLength(0);
    adapter.releaseResponse();
    expect(socket.ofType("response.create")).toHaveLength(1);
    adapter.releaseResponse();
    expect(socket.ofType("response.create")).toHaveLength(1);

    socket.receive({ type: "input_audio_buffer.committed", item_id: "u2" });
    adapter.discardTurn();
    expect(socket.ofType("conversation.item.delete")).toEqual([
      { type: "conversation.item.delete", item_id: "u2" },
    ]);
    expect(socket.ofType("response.create")).toHaveLength(1);
  });
});

describe("Azure and xAI endpoints", () => {
  it("uses the GA Azure path with the api-key header", async () => {
    const { socket, adapter } = await connected("azure-openai", config({ model: "my-realtime" }), {
      endpoint: "https://contoso.openai.azure.com/",
      baseModel: "gpt-realtime-2.1",
    });
    expect(socket.url).toBe("wss://contoso.openai.azure.com/openai/v1/realtime?model=my-realtime");
    expect(socket.headers).toEqual({ "api-key": "test-key" });
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.model).toBeUndefined();
    expect(session.audio.input.transcription).toBeNull();
    expect(adapter.capabilities.imageInput).toBe("items");
    expect(adapter.capabilities.userTranscriptBeforeRelease).toBe(false);
  });

  it("transcribes with the configured Azure deployment and reads token usage", async () => {
    const { socket, adapter, rec } = await connected(
      "azure-openai",
      config({ model: "my-realtime", inputTranscriptionModel: "my-transcribe" }),
      { endpoint: "https://contoso.openai.azure.com/", baseModel: "gpt-realtime-2.1" },
    );
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.audio.input.transcription).toEqual({ model: "my-transcribe" });
    expect(adapter.capabilities.userTranscriptBeforeRelease).toBe(true);
    socket.receive({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "u1",
      content_index: 0,
      transcript: "open settings",
      usage: { type: "tokens", input_tokens: 12, output_tokens: 3 },
    });
    expect(rec.ofType("transcript")[0].transcriptionUsage).toEqual({
      model: "my-transcribe",
      inputTokens: 12,
      outputTokens: 3,
    });
  });

  it("offers images on gpt-realtime only where it is still served", () => {
    const imageInput = (provider: RealtimeProviderId) =>
      new OpenAIRealtimeAdapter(provider, { apiKey: "k", model: "gpt-realtime" }).capabilities
        .imageInput;
    expect(imageInput("openai")).toBe("none");
    expect(imageInput("azure-openai")).toBe("items");
  });

  it("keeps images off for deployments that are not allowlisted", () => {
    const adapter = new OpenAIRealtimeAdapter("azure-openai", {
      apiKey: "k",
      model: "my-realtime",
      endpoint: "https://contoso.openai.azure.com",
    });
    expect(adapter.capabilities.imageInput).toBe("none");
  });

  it.each([
    "http://contoso.openai.azure.com",
    "https://user:pw@contoso.openai.azure.com",
    "https://contoso.openai.azure.com/?api-version=2025-04-01-preview",
    "https://contoso.openai.azure.com/somewhere/else",
  ])("rejects unsafe Azure endpoint %s", (endpoint) => {
    expect(() => realtimeUrl("azure-openai", "d", endpoint)).toThrow();
  });

  it("speaks the xAI session dialect without images", async () => {
    const { socket, adapter } = await connected(
      "xai",
      config({ model: "grok-voice-3.0", voice: "eve" }),
    );
    expect(socket.url).toBe("wss://api.x.ai/v1/realtime?model=grok-voice-3.0");
    expect(socket.headers).toEqual({ Authorization: "Bearer test-key" });
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session).toMatchObject({
      voice: "eve",
      turn_detection: { type: "server_vad" },
      audio: { input: { format: { type: "audio/pcm", rate: 24000 } } },
    });
    expect(session.type).toBeUndefined();
    expect(adapter.capabilities.imageInput).toBe("none");
    adapter.sendFrame(jpegFrame());
    expect(socket.ofType("conversation.item.create")).toHaveLength(0);
  });

  it("holds xAI turns with a local VAD and commits or clears the buffer", async () => {
    const { adapter, socket, rec } = await connected(
      "xai",
      config({ model: "grok-voice-3.0", holdResponses: true }),
    );
    const session = socket.ofType("session.update")[0].session as Loose;
    expect(session.turn_detection).toBeNull();
    expect(adapter.capabilities).toMatchObject({
      serverVad: false,
      userTranscriptBeforeRelease: false,
    });

    feed((pcm) => adapter.sendAudio(pcm), silence(400, 24000), 24000);
    expect(socket.ofType("input_audio_buffer.append")).toHaveLength(0);
    feed((pcm) => adapter.sendAudio(pcm), tone(600, 24000), 24000);
    feed((pcm) => adapter.sendAudio(pcm), silence(900, 24000), 24000);
    expect(rec.events.map((e) => e.type)).toEqual([
      "ready",
      "speech_started",
      "speech_stopped",
      "user_turn_ended",
    ]);
    expect(socket.ofType("input_audio_buffer.append").length).toBeGreaterThan(0);
    adapter.releaseResponse();
    expect(socket.ofType("input_audio_buffer.commit")).toHaveLength(1);
    expect(socket.ofType("response.create")).toHaveLength(1);

    feed((pcm) => adapter.sendAudio(pcm), tone(600, 24000), 24000);
    feed((pcm) => adapter.sendAudio(pcm), silence(900, 24000), 24000);
    adapter.discardTurn();
    expect(socket.ofType("input_audio_buffer.clear")).toHaveLength(1);
    expect(socket.ofType("response.create")).toHaveLength(1);
  });
});
