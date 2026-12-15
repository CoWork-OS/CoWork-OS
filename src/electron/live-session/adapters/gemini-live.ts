import { randomUUID } from "node:crypto";
import { z } from "zod";
import { EnergyVad, type EnergyVadEvent } from "./energy-vad";
import {
  LiveAdapterError,
  MAX_ID_CHARS,
  MAX_TEXT_CHARS,
  decodeBase64,
  isPlainObject,
  isValidFrame,
  isValidPcm16,
  serializeToolResult,
} from "./shared";
import { SocketLiveAdapter } from "./socket";
import type {
  LiveAdapterCapabilities,
  LiveFrame,
  LiveRealtimeAdapterDeps,
  LiveSessionConfig,
  LiveUsage,
} from "./types";

/**
 * Gemini Live over the raw BidiGenerateContent WebSocket.
 *
 * Verified 2026-12-15 against https://aistudio.google.com/docs/live-api/get-started-websocket,
 * https://aistudio.google.com/api-reference/live, .../docs/live-api/capabilities,
 * .../docs/live-api/tools, .../docs/live-api/session-management and
 * .../docs/models/gemini-4-live (ai.google.dev redirects to aistudio.google.com):
 * - URL .../ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent
 *   with the key in the "key" query parameter (the only documented way for API
 *   keys), so the URL is never logged.
 * - First message is { setup }; the server answers { setupComplete } and echoes
 *   nothing else, so the confirmation check is "setupComplete arrives first".
 * - Input audio is 16 kHz PCM16 in realtimeInput.audio; output is 24 kHz PCM16 in
 *   serverContent.modelTurn.parts[].inlineData. Video frames are JPEGs in
 *   realtimeInput.video at most 1 frame per second (the adapter paces them).
 * - Tool calls arrive in toolCall.functionCalls and are answered with
 *   toolResponse.functionResponses matched by id. Declarations are sent with
 *   behavior BLOCKING so the model waits for the result (supported in the
 *   default thinking mode of gemini-4-live, which is what this setup uses).
 * - The API cannot defer a response once automatic activity detection ends a
 *   turn. holdResponses is emulated with manual activity detection: a local VAD
 *   buffers the user's speech; releaseResponse() sends activityStart, the audio
 *   and activityEnd; discardTurn() drops the buffer. The user transcript of a held
 *   turn therefore only arrives after release.
 * - Client interrupt stops forwarding the current turn's audio. With manual
 *   activity detection (holdResponses) it also sends activityStart, which
 *   interrupts generation (activityHandling START_OF_ACTIVITY_INTERRUPTS); with
 *   automatic detection there is no client message for it, and the server's own
 *   barge-in is reported via serverContent.interrupted.
 * - Without context window compression, audio+video sessions end after 2 minutes;
 *   compression with triggerTokens = maxContextTokens keeps the context bounded.
 * - Silent replies (config.outputAudio false): the docs show only AUDIO response
 *   modalities for this model (native audio models answer in audio only), so the setup
 *   keeps AUDIO. The runtime never plays it and captions from
 *   serverContent.outputTranscription, which outputAudioTranscription turns on.
 * - addContext() is a no-op: clientContent turns append text without a reply, but the
 *   API has no way to remove an earlier one, so older views of the window would pile up
 *   in the context. The model reads the window with its observe tool instead.
 */
export const GEMINI_LIVE_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
export const GEMINI_INPUT_SAMPLE_RATE = 16000;
export const GEMINI_OUTPUT_SAMPLE_RATE = 24000;
export const GEMINI_FRAME_INTERVAL_MS = 1000;
/** gemini-4-live limits (https://aistudio.google.com/docs/models/gemini-4-live). */
export const GEMINI_MAX_CONTEXT_TOKENS = 131_072;
export const GEMINI_MAX_OUTPUT_TOKENS = 65_536;
/** How long a finished turn waits for a trailing usageMetadata message. */
export const GEMINI_USAGE_GRACE_MS = 2000;
const MAX_HELD_AUDIO_BYTES = 60 * GEMINI_INPUT_SAMPLE_RATE * 2;
const RELEASE_CHUNK_BYTES = GEMINI_INPUT_SAMPLE_RATE * 2;
const MAX_AUDIO_PART_BYTES = 2 * 1024 * 1024;
const INPUT_MIME = `audio/pcm;rate=${GEMINI_INPUT_SAMPLE_RATE}`;

const Id = z.string().min(1).max(MAX_ID_CHARS);
const Count = z.number().int().nonnegative().max(100_000_000);
const ModalityCounts = z
  .array(z.object({ modality: z.string().max(32).optional(), tokenCount: Count.optional() }))
  .max(16)
  .optional();
const UsageMetadata = z.object({
  promptTokenCount: Count.optional(),
  cachedContentTokenCount: Count.optional(),
  responseTokenCount: Count.optional(),
  toolUsePromptTokenCount: Count.optional(),
  thoughtsTokenCount: Count.optional(),
  totalTokenCount: Count.optional(),
  promptTokensDetails: ModalityCounts,
  responseTokensDetails: ModalityCounts,
  toolUsePromptTokensDetails: ModalityCounts,
});
const ServerContent = z.object({
  modelTurn: z
    .object({
      parts: z
        .array(
          z.object({
            inlineData: z.object({ mimeType: z.string().max(100), data: z.string() }).optional(),
            text: z.string().max(MAX_TEXT_CHARS).optional(),
          }),
        )
        .max(64)
        .optional(),
    })
    .optional(),
  turnComplete: z.boolean().optional(),
  generationComplete: z.boolean().optional(),
  interrupted: z.boolean().optional(),
  inputTranscription: z.object({ text: z.string().max(MAX_TEXT_CHARS).optional() }).optional(),
  outputTranscription: z.object({ text: z.string().max(MAX_TEXT_CHARS).optional() }).optional(),
});
const ToolCall = z.object({
  functionCalls: z
    .array(
      z.object({
        id: Id,
        name: z.string().max(200),
        args: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(32),
});
const ToolCallCancellation = z.object({ ids: z.array(Id).max(32) });
const GoAway = z.object({ timeLeft: z.string().max(32).optional() });
const VoiceActivity = z.object({ type: z.string().max(32).optional() });

type UsageSample = { usage: LiveUsage; total: number };
type Turn = {
  responseId: string;
  itemId: string;
  samples: UsageSample[];
  usageInvalid: boolean;
  agentText: string;
  audioStarted: boolean;
  audioDone: boolean;
  suppressed: boolean;
};

function countsByModality(details: z.infer<typeof ModalityCounts>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of details ?? []) {
    const key = (entry.modality ?? "UNKNOWN").toUpperCase();
    counts[key] = (counts[key] ?? 0) + (entry.tokenCount ?? 0);
  }
  return counts;
}

/**
 * Map one usageMetadata into LiveUsage. No cache price is published for Live
 * models, so cached tokens are charged as regular input (cachedInputTokens = 0).
 * Tokens the provider did not attribute to a modality are charged as audio, the
 * dearest modality; thinking tokens are charged as text output.
 */
export function mapGeminiUsage(raw: unknown): LiveUsage | undefined {
  const parsed = UsageMetadata.safeParse(raw);
  if (!parsed.success) return undefined;
  const usage = parsed.data;
  const prompt = countsByModality(usage.promptTokensDetails);
  const tool = countsByModality(usage.toolUsePromptTokensDetails);
  const response = countsByModality(usage.responseTokensDetails);
  const text =
    (prompt.TEXT ?? 0) + (prompt.DOCUMENT ?? 0) + (tool.TEXT ?? 0) + (tool.DOCUMENT ?? 0);
  const audio = (prompt.AUDIO ?? 0) + (tool.AUDIO ?? 0);
  const image = (prompt.IMAGE ?? 0) + (prompt.VIDEO ?? 0) + (tool.IMAGE ?? 0) + (tool.VIDEO ?? 0);
  const inputTotal = (usage.promptTokenCount ?? 0) + (usage.toolUsePromptTokenCount ?? 0);
  const residualIn = Math.max(0, inputTotal - (text + audio + image));
  const outText = (response.TEXT ?? 0) + (usage.thoughtsTokenCount ?? 0);
  const outAudio = response.AUDIO ?? 0;
  const residualOut = Math.max(
    0,
    (usage.responseTokenCount ?? 0) - ((response.TEXT ?? 0) + outAudio),
  );
  return {
    inputTextTokens: text,
    inputAudioTokens: audio + residualIn,
    inputImageTokens: image,
    cachedInputTokens: 0,
    outputTextTokens: outText,
    outputAudioTokens: outAudio + residualOut,
  };
}

function sumUsage(samples: UsageSample[]): LiveUsage {
  const total: LiveUsage = {
    inputTextTokens: 0,
    inputAudioTokens: 0,
    inputImageTokens: 0,
    cachedInputTokens: 0,
    outputTextTokens: 0,
    outputAudioTokens: 0,
  };
  for (const { usage } of samples) {
    total.inputTextTokens += usage.inputTextTokens;
    total.inputAudioTokens += usage.inputAudioTokens;
    total.inputImageTokens += usage.inputImageTokens;
    total.cachedInputTokens += usage.cachedInputTokens;
    total.outputTextTokens += usage.outputTextTokens;
    total.outputAudioTokens += usage.outputAudioTokens;
  }
  return total;
}

/**
 * The reference does not say whether several usageMetadata messages within one
 * turn are running totals or increments. Running totals never decrease, so a
 * non-decreasing series is read as totals (last wins); anything else is summed.
 */
export function turnUsage(samples: UsageSample[]): LiveUsage | undefined {
  if (samples.length === 0) return undefined;
  const monotonic = samples.every((sample, i) => i === 0 || sample.total >= samples[i - 1].total);
  return monotonic ? { ...samples[samples.length - 1].usage } : sumUsage(samples);
}

const SCHEMA_KEYS = new Set([
  "type",
  "format",
  "title",
  "description",
  "nullable",
  "enum",
  "maxItems",
  "minItems",
  "properties",
  "required",
  "minProperties",
  "maxProperties",
  "minLength",
  "maxLength",
  "pattern",
  "anyOf",
  "items",
  "minimum",
  "maximum",
  "propertyOrdering",
]);

/** Reduce a JSON schema to the OpenAPI subset function declarations accept. */
export function toGeminiSchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (!isPlainObject(schema) || depth > 12) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!SCHEMA_KEYS.has(key)) continue;
    if (key === "type") {
      const types = (Array.isArray(value) ? value : [value]).filter(
        (t): t is string => typeof t === "string",
      );
      const concrete = types.filter((t) => t !== "null");
      if (concrete.length > 0) out.type = concrete[0].toUpperCase();
      if (types.includes("null")) out.nullable = true;
    } else if (key === "properties" && isPlainObject(value)) {
      out.properties = Object.fromEntries(
        Object.entries(value).map(([name, sub]) => [name, toGeminiSchema(sub, depth + 1)]),
      );
    } else if (key === "items") out.items = toGeminiSchema(value, depth + 1);
    else if (key === "anyOf" && Array.isArray(value))
      out.anyOf = value.map((sub) => toGeminiSchema(sub, depth + 1));
    else out[key] = value;
  }
  return out;
}

export function geminiLiveUrl(apiKey: string, endpoint?: string): string {
  const base = endpoint ?? GEMINI_LIVE_URL;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new LiveAdapterError("invalid_endpoint", "Gemini Live endpoint is not a valid URL");
  }
  if (parsed.protocol !== "wss:" || parsed.search || parsed.username || parsed.password)
    throw new LiveAdapterError("invalid_endpoint", "Gemini Live endpoint must be a plain wss URL");
  return `${base}?key=${encodeURIComponent(apiKey)}`;
}

export class GeminiLiveAdapter extends SocketLiveAdapter {
  readonly provider = "gemini" as const;
  private hold = false;
  private vad?: EnergyVad;
  private readonly toolNames = new Set<string>();
  private readonly pendingCalls = new Map<string, string>();
  private readonly tag = randomUUID().slice(0, 8);
  private turnCount = 0;
  private turn?: Turn;
  private awaiting?: Turn;
  private awaitTimer?: ReturnType<typeof setTimeout>;
  private userText = "";
  private userItemCount = 0;
  private userActivity = false;
  private heldChunks: Buffer[] = [];
  private heldBytes = 0;
  private heldTurnId?: string;
  private heldOverflow = false;
  private activityOpen = false;
  private pendingFrame?: LiveFrame;
  private afterFrame: (() => void)[] = [];
  private frameTimer?: ReturnType<typeof setTimeout>;
  private lastFrameAt = Number.NEGATIVE_INFINITY;

  constructor(deps: LiveRealtimeAdapterDeps) {
    super(deps, "LiveSession:gemini");
  }

  get capabilities(): LiveAdapterCapabilities {
    return {
      imageInput: "stream",
      inputSampleRate: GEMINI_INPUT_SAMPLE_RATE,
      outputSampleRate: GEMINI_OUTPUT_SAMPLE_RATE,
      asyncTools: false,
      serverVad: !this.hold,
      canHoldResponses: true,
      userTranscriptBeforeRelease: false,
      preloadContext: false,
    };
  }

  protected validateProviderConfig(config: LiveSessionConfig): void {
    if (config.maxContextTokens > GEMINI_MAX_CONTEXT_TOKENS)
      throw new LiveAdapterError("invalid_config", "maxContextTokens exceeds the model context");
    if (config.maxOutputTokens > GEMINI_MAX_OUTPUT_TOKENS)
      throw new LiveAdapterError("invalid_config", "maxOutputTokens exceeds the model limit");
  }

  protected connection(config: LiveSessionConfig) {
    this.hold = config.holdResponses === true;
    if (this.hold) this.vad = new EnergyVad({ sampleRate: GEMINI_INPUT_SAMPLE_RATE });
    for (const tool of config.tools) this.toolNames.add(tool.name);
    // The key stays in the `key` query parameter: the Live API's WebSocket guide
    // (aistudio.google.com/docs/live-api/get-started-websocket, checked 2026-12-15) documents
    // only that, and no `x-goog-api-key` header on the upgrade. The socket never logs its URL
    // and refuses redirects, so the key goes only to the endpoint above.
    return { url: geminiLiveUrl(this.deps.apiKey, this.deps.endpoint), headers: {} };
  }

  protected onSocketOpen(): void {
    const config = this.config as LiveSessionConfig;
    const generationConfig: Record<string, unknown> = {
      responseModalities: ["AUDIO"],
      maxOutputTokens: config.maxOutputTokens,
    };
    if (config.voice)
      generationConfig.speechConfig = {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice } },
      };
    const setup: Record<string, unknown> = {
      model: config.model.startsWith("models/") ? config.model : `models/${config.model}`,
      generationConfig,
      systemInstruction: { parts: [{ text: config.instructions }] },
      realtimeInputConfig: {
        automaticActivityDetection: { disabled: this.hold },
        activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: {
        triggerTokens: String(config.maxContextTokens),
        slidingWindow: {},
      },
    };
    if (config.tools.length > 0)
      setup.tools = [
        {
          functionDeclarations: config.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: toGeminiSchema(tool.parameters),
            behavior: "BLOCKING",
          })),
        },
      ];
    if (!this.sendJson({ setup }))
      throw new LiveAdapterError("setup_failed", "Could not send the setup message");
  }

  protected onProviderMessage(message: Record<string, unknown>): void {
    if (this.phase === "connecting") {
      if (message.setupComplete !== undefined) this.markReady();
      else
        this.failConnect(
          "config_mismatch",
          "Provider did not confirm the session setup before sending other messages",
        );
      return;
    }
    if (!this.isReady) return;
    // Usage first: it can share a message with turnComplete.
    if (message.usageMetadata !== undefined) this.onUsage(message.usageMetadata);
    if (message.serverContent !== undefined) this.onServerContent(message.serverContent);
    if (message.toolCall !== undefined) this.onToolCall(message.toolCall);
    if (message.toolCallCancellation !== undefined)
      this.onToolCallCancellation(message.toolCallCancellation);
    if (message.voiceActivity !== undefined) this.onVoiceActivity(message.voiceActivity);
    if (message.goAway !== undefined) {
      const parsed = GoAway.safeParse(message.goAway);
      const left =
        parsed.success && parsed.data.timeLeft && /^\d+(\.\d+)?s$/.test(parsed.data.timeLeft)
          ? ` in ${parsed.data.timeLeft}`
          : " soon";
      this.emitError("go_away", `Provider will end the connection${left}`, false);
    }
  }

  private invalid(kind: string): void {
    this.log.debug(`Ignoring malformed ${kind}`);
    this.emitError("invalid_event", `Provider sent a malformed ${kind} message`, false);
  }

  private ensureTurn(): Turn {
    if (this.turn) return this.turn;
    if (this.awaiting) this.flushAwaiting();
    this.finalizeUserTranscript();
    if (!this.hold && this.userActivity) this.emit({ type: "user_turn_ended" });
    this.userActivity = false;
    const id = `gemini-${this.tag}-${++this.turnCount}`;
    this.turn = {
      responseId: id,
      itemId: id,
      samples: [],
      usageInvalid: false,
      agentText: "",
      audioStarted: false,
      audioDone: false,
      suppressed: false,
    };
    this.emit({ type: "response_started", responseId: id });
    return this.turn;
  }

  private finalizeUserTranscript(): void {
    if (!this.userText) return;
    this.emit({
      type: "transcript",
      role: "user",
      text: this.userText,
      final: true,
      itemId: `gemini-${this.tag}-user-${this.userItemCount}`,
    });
    this.userText = "";
    this.userItemCount++;
  }

  private onUsage(raw: unknown): void {
    const target = this.turn ?? this.awaiting ?? this.ensureTurn();
    const usage = mapGeminiUsage(raw);
    if (!usage) {
      target.usageInvalid = true;
      this.invalid("usageMetadata");
    } else {
      const total = Object.values(usage).reduce((sum, value) => sum + (value ?? 0), 0);
      target.samples.push({ usage, total });
    }
    if (target === this.awaiting) this.flushAwaiting();
  }

  private onServerContent(raw: unknown): void {
    const parsed = ServerContent.safeParse(raw);
    if (!parsed.success) {
      this.invalid("serverContent");
      return;
    }
    const content = parsed.data;
    const userText = content.inputTranscription?.text;
    if (userText) {
      this.userText += userText;
      this.userActivity = true;
      this.emit({
        type: "transcript",
        role: "user",
        text: userText,
        final: false,
        itemId: `gemini-${this.tag}-user-${this.userItemCount}`,
      });
    }
    for (const part of content.modelTurn?.parts ?? []) {
      if (!part.inlineData) continue;
      const turn = this.ensureTurn();
      const { mimeType, data } = part.inlineData;
      if (!mimeType.startsWith("audio/pcm")) continue;
      const rate = Number(/rate=(\d+)/.exec(mimeType)?.[1] ?? GEMINI_OUTPUT_SAMPLE_RATE);
      const audio = decodeBase64(data, MAX_AUDIO_PART_BYTES);
      if (!audio || audio.length % 2 !== 0 || !Number.isInteger(rate) || rate <= 0) {
        this.invalid("audio");
        continue;
      }
      if (turn.suppressed) continue;
      turn.audioStarted = true;
      this.emit({
        type: "audio",
        data: audio,
        format: "pcm16",
        sampleRate: rate,
        itemId: turn.itemId,
      });
    }
    const agentText = content.outputTranscription?.text;
    if (agentText) {
      const turn = this.ensureTurn();
      turn.agentText += agentText;
      if (!turn.suppressed)
        this.emit({
          type: "transcript",
          role: "agent",
          text: agentText,
          final: false,
          itemId: turn.itemId,
        });
    }
    if (content.interrupted && this.turn) {
      const turn = this.turn;
      if (turn.audioStarted && !turn.audioDone && !turn.suppressed)
        this.emit({ type: "audio_done", itemId: turn.itemId, interrupted: true });
      turn.audioDone = true;
      turn.suppressed = true;
    }
    if (content.generationComplete && this.turn) this.endAudio(this.turn);
    if (content.turnComplete) this.finishTurn();
  }

  private endAudio(turn: Turn): void {
    if (turn.audioStarted && !turn.audioDone && !turn.suppressed)
      this.emit({ type: "audio_done", itemId: turn.itemId });
    turn.audioDone = true;
  }

  private finishTurn(): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = undefined;
    this.endAudio(turn);
    if (turn.agentText && !turn.suppressed)
      this.emit({
        type: "transcript",
        role: "agent",
        text: turn.agentText,
        final: true,
        itemId: turn.itemId,
      });
    if (turn.samples.length > 0 || turn.usageInvalid) {
      this.emitResponseDone(turn);
      return;
    }
    this.awaiting = turn;
    this.awaitTimer = setTimeout(() => this.flushAwaiting(), GEMINI_USAGE_GRACE_MS);
  }

  private flushAwaiting(): void {
    clearTimeout(this.awaitTimer);
    this.awaitTimer = undefined;
    const turn = this.awaiting;
    this.awaiting = undefined;
    if (turn && this.isReady) this.emitResponseDone(turn);
  }

  private emitResponseDone(turn: Turn): void {
    this.emit({
      type: "response_done",
      responseId: turn.responseId,
      usage: turn.usageInvalid ? undefined : turnUsage(turn.samples),
    });
  }

  private onToolCall(raw: unknown): void {
    const parsed = ToolCall.safeParse(raw);
    if (!parsed.success) {
      this.invalid("toolCall");
      return;
    }
    const turn = this.ensureTurn();
    for (const call of parsed.data.functionCalls) {
      if (turn.suppressed) {
        this.sendFunctionResponse(call.id, call.name, {
          error: "Cancelled because the user interrupted",
        });
      } else if (!this.toolNames.has(call.name)) {
        this.emitError("unknown_tool", "Model called a tool that is not offered", false);
        this.sendFunctionResponse(call.id, call.name, { error: "Unknown tool" });
      } else {
        this.pendingCalls.set(call.id, call.name);
        this.emit({ type: "tool_call", callId: call.id, name: call.name, args: call.args ?? {} });
      }
    }
  }

  private onToolCallCancellation(raw: unknown): void {
    const parsed = ToolCallCancellation.safeParse(raw);
    if (!parsed.success) {
      this.invalid("toolCallCancellation");
      return;
    }
    const ids = parsed.data.ids.filter((id) => this.pendingCalls.delete(id));
    if (ids.length > 0)
      this.emitError(
        "tool_call_cancelled",
        `Provider cancelled tool calls: ${ids.join(",")}`,
        false,
      );
  }

  private onVoiceActivity(raw: unknown): void {
    if (this.hold) return; // server VAD is off; the local VAD reports speech
    const parsed = VoiceActivity.safeParse(raw);
    if (!parsed.success) return;
    if (parsed.data.type === "ACTIVITY_START") {
      this.userActivity = true;
      this.emit({ type: "speech_started" });
    } else if (parsed.data.type === "ACTIVITY_END") this.emit({ type: "speech_stopped" });
  }

  private sendFunctionResponse(id: string, name: string, result: unknown): void {
    let response: unknown;
    try {
      response = JSON.parse(serializeToolResult(result));
    } catch {
      response = { error: "Tool result could not be serialized" };
    }
    this.sendJson({
      toolResponse: {
        functionResponses: [
          { id, name, response: isPlainObject(response) ? response : { output: response } },
        ],
      },
    });
  }

  sendAudio(pcm16: Buffer): void {
    if (!this.isReady) return;
    if (!isValidPcm16(pcm16)) {
      this.emitError("invalid_audio", "Audio chunk must be bounded PCM16", false);
      return;
    }
    if (!this.vad) {
      this.sendJson(
        { realtimeInput: { audio: { data: pcm16.toString("base64"), mimeType: INPUT_MIME } } },
        "audio",
      );
      return;
    }
    for (const event of this.vad.push(pcm16)) this.onLocalVad(event);
  }

  private onLocalVad(event: EnergyVadEvent): void {
    if (event.type === "speech_start") {
      this.emit({ type: "speech_started" });
      this.bufferHeld(event.audio);
    } else if (event.type === "speech_audio") this.bufferHeld(event.audio);
    else {
      this.emit({ type: "speech_stopped" });
      if (this.heldTurnId) this.emit({ type: "user_turn_ended", itemId: this.heldTurnId });
    }
  }

  /** Buffer speech of a held turn until release or discard. */
  private bufferHeld(pcm: Buffer): void {
    if (this.heldBytes + pcm.length > MAX_HELD_AUDIO_BYTES) {
      if (!this.heldOverflow)
        this.emitError("held_turn_too_long", "Held speech exceeded 60 seconds", false);
      this.heldOverflow = true;
      return;
    }
    this.heldTurnId ??= `gemini-${this.tag}-held-${this.turnCount + 1}-${this.userItemCount}`;
    this.heldChunks.push(pcm);
    this.heldBytes += pcm.length;
  }

  private clearHeld(): void {
    this.heldChunks = [];
    this.heldBytes = 0;
    this.heldTurnId = undefined;
    this.heldOverflow = false;
  }

  releaseResponse(): void {
    if (!this.isReady || !this.hold || this.heldChunks.length === 0) return;
    const audio = Buffer.concat(this.heldChunks);
    this.clearHeld();
    if (!this.activityOpen) this.sendJson({ realtimeInput: { activityStart: {} } });
    for (let offset = 0; offset < audio.length; offset += RELEASE_CHUNK_BYTES) {
      const chunk = audio.subarray(offset, offset + RELEASE_CHUNK_BYTES);
      this.sendJson(
        { realtimeInput: { audio: { data: chunk.toString("base64"), mimeType: INPUT_MIME } } },
        "audio",
      );
    }
    this.sendJson({ realtimeInput: { activityEnd: {} } });
    this.activityOpen = false;
  }

  discardTurn(): void {
    if (!this.isReady || !this.hold) return;
    this.clearHeld();
  }

  sendFrame(frame: LiveFrame): void {
    if (!this.isReady) return;
    if (!isValidFrame(frame)) {
      this.emitError("invalid_frame", "Frame must be a bounded JPEG", false);
      return;
    }
    // Latest frame wins; the adapter keeps the documented 1 frame per second.
    this.pendingFrame = frame;
    this.pumpFrames();
  }

  private pumpFrames(): void {
    if (!this.pendingFrame || !this.isReady) return;
    const wait = this.lastFrameAt + GEMINI_FRAME_INTERVAL_MS - this.now();
    if (wait > 0) {
      this.frameTimer ??= setTimeout(() => {
        this.frameTimer = undefined;
        this.pumpFrames();
      }, wait);
      return;
    }
    const frame = this.pendingFrame;
    this.pendingFrame = undefined;
    const sent = this.sendJson(
      { realtimeInput: { video: { data: frame.jpeg.toString("base64"), mimeType: "image/jpeg" } } },
      "frame",
    );
    if (sent) this.lastFrameAt = this.now();
    else this.log.debug("Dropped a frame under backpressure");
    const callbacks = this.afterFrame;
    this.afterFrame = [];
    for (const callback of callbacks) callback();
  }

  /** No-op: see the notes at the top of this file. */
  addContext(_text: string, _frame?: LiveFrame): void {}

  sendToolResult(callId: string, result: unknown, opts?: { frame?: LiveFrame }): void {
    if (!this.isReady) return;
    const name = this.pendingCalls.get(callId);
    if (name === undefined) {
      this.emitError("unknown_call", "No pending tool call with that id", false);
      return;
    }
    this.pendingCalls.delete(callId);
    const respond = () => this.sendFunctionResponse(callId, name, result);
    if (opts?.frame && isValidFrame(opts.frame)) {
      // The model must see the post-action frame before it resumes.
      this.pendingFrame = opts.frame;
      this.afterFrame.push(respond);
      this.pumpFrames();
      return;
    }
    if (opts?.frame) this.emitError("invalid_frame", "Frame must be a bounded JPEG", false);
    respond();
  }

  interrupt(_playedMs?: number): void {
    if (!this.isReady || !this.turn) return;
    const turn = this.turn;
    if (turn.audioStarted && !turn.audioDone && !turn.suppressed)
      this.emit({ type: "audio_done", itemId: turn.itemId, interrupted: true });
    turn.audioDone = true;
    turn.suppressed = true;
    // With manual activity detection, starting an activity is the documented
    // barge-in; it stays open until the next release sends audio and activityEnd.
    if (this.hold && !this.activityOpen) {
      this.sendJson({ realtimeInput: { activityStart: {} } });
      this.activityOpen = true;
    }
  }

  protected onClosed(): void {
    clearTimeout(this.frameTimer);
    clearTimeout(this.awaitTimer);
    this.frameTimer = undefined;
    this.awaitTimer = undefined;
    this.awaiting = undefined;
    this.afterFrame = [];
    this.pendingFrame = undefined;
    this.pendingCalls.clear();
    this.vad?.reset();
    this.clearHeld();
  }
}
