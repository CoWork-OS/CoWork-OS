import { randomUUID } from "node:crypto";
import { z } from "zod";
import { EnergyVad, type EnergyVadEvent } from "./energy-vad";
import {
  LiveAdapterError,
  MAX_CONTEXT_CHARS,
  MAX_ID_CHARS,
  MAX_TEXT_CHARS,
  MAX_TOOL_ARGS_CHARS,
  decodeBase64,
  isPlainObject,
  isValidFrame,
  isValidPcm16,
  pcm16Ms,
  sameStringSet,
  sanitizeProviderText,
  serializeToolResult,
} from "./shared";
import { SocketLiveAdapter } from "./socket";
import type {
  LiveAdapterCapabilities,
  LiveFrame,
  LiveRealtimeAdapterDeps,
  LiveSessionConfig,
  LiveTranscriptionUsage,
  LiveUsage,
} from "./types";

/**
 * One adapter for three endpoints that speak the Realtime WebSocket protocol.
 *
 * OpenAI (verified 2026-12-15, https://developers.openai.com/api/reference/resources/realtime/client-events
 * and .../server-events): wss://api.openai.com/v1/realtime?model=..., Bearer key,
 * GA session shape (session.type "realtime", audio.input/output, semantic_vad with
 * create_response), input_image items, conversation.item.truncate/delete,
 * response.done usage with input/output token details.
 *
 * Azure OpenAI (verified 2026-12-15,
 * https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/realtime-audio-websockets):
 * wss://<resource>.openai.azure.com/openai/v1/realtime?model=<deployment>, no
 * api-version, key in the "api-key" header. Same GA event protocol.
 *
 * xAI (verified 2026-12-15, https://docs.grok.com/developers/model-capabilities/audio/speech-to-speech
 * and https://docs.grok.com/developers/rest-api-reference/inference/voice; docs.x.ai
 * redirects there): wss://api.x.ai/v1/realtime?model=..., Bearer key. Differences
 * from OpenAI: voice and turn_detection sit at the session top level, turn
 * detection is server_vad or null and has no create_response, no max_output_tokens
 * or truncation settings are documented, and image input is not documented.
 * Holding responses on xAI therefore uses manual turns (turn_detection null) with a
 * local VAD: speech is appended live, then committed on release or cleared on
 * discard. The user transcript of a held turn only arrives after release.
 *
 * Silent replies (config.outputAudio false, checked 2026-12-15 against the same OpenAI
 * references): OpenAI and Azure take session.output_modalities ["text"] ("["text"] can be
 * used to make the model respond with text only") and answer with
 * response.output_text.delta / response.output_text.done, which become agent transcript
 * events. xAI documents no way to choose text output (its session parameters have no
 * modalities field), so an xAI session keeps audio output; the runtime never plays it and
 * captions from response.output_audio_transcript.*. xAI also lists response.text.delta and
 * response.output_text.delta, which are handled the same way.
 */
export type RealtimeProviderId = "openai" | "azure-openai" | "xai";

export const OPENAI_REALTIME_URL = "wss://api.openai.com/v1/realtime";
export const XAI_REALTIME_URL = "wss://api.x.ai/v1/realtime";
export const REALTIME_SAMPLE_RATE = 24000;
/** session.max_output_tokens accepts 1..4096 (OpenAI client-events reference). */
export const REALTIME_MAX_OUTPUT_TOKENS = 4096;
/** gpt-realtime-2 / 2.1 context window (OpenAI model page; Azure realtime-audio page). */
export const REALTIME_MAX_CONTEXT_TOKENS = 128_000;
export const MAX_IMAGE_ITEMS = 3;
const MAX_AUDIO_DELTA_BYTES = 2 * 1024 * 1024;
/**
 * Transcribes each user turn after semantic_vad commits it. Checked 2026-12-21:
 * - gpt-transcribe is for "committed turns in Realtime sessions over WebSocket"
 *   (https://developers.openai.com/api/docs/models/gpt-transcribe). It replaces
 *   gpt-4o-mini-transcribe, which shuts down 2027-02-26
 *   (https://developers.openai.com/api/docs/deprecations).
 * - gpt-live-transcribe and gpt-realtime-whisper need turn_detection null
 *   (https://developers.openai.com/api/docs/guides/realtime-vad), so they can't be used here.
 * A language hint, if one is ever sent, goes in `languages` (a list), not `language`.
 */
const DEFAULT_OPENAI_TRANSCRIPTION_MODEL = "gpt-transcribe";

/**
 * Models verified to accept input_image content (checked 2026-12-15, retirements 2026-12-21):
 * - gpt-realtime-2.1: "Image input: Yes" at https://developers.openai.com/api/docs/models/gpt-realtime-2.1
 * - gpt-realtime-2.1-mini: image input row at https://developers.openai.com/api/docs/pricing
 * - gpt-realtime-2, gpt-realtime: "support image input" at
 *   https://developers.openai.com/api/docs/guides/realtime-conversations
 * OpenAI shuts gpt-realtime down on 2027-01-20, so it is listed for Azure only, where it
 * retires on 2027-03-02 (https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule).
 * Azure states "The GPT real-time models support image input as part of the
 * conversation" (https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/realtime-audio),
 * so the same catalog models qualify there; an Azure deployment name is matched via
 * deps.baseModel when it differs from the catalog name. xAI documents no image input.
 */
export const REALTIME_IMAGE_MODELS: Record<RealtimeProviderId, readonly string[]> = {
  openai: ["gpt-realtime-2.1", "gpt-realtime-2.1-mini", "gpt-realtime-2"],
  "azure-openai": ["gpt-realtime-2.1", "gpt-realtime-2.1-mini", "gpt-realtime-2", "gpt-realtime"],
  xai: [],
};

const PCM_FORMAT = { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE } as const;

const Id = z.string().min(1).max(MAX_ID_CHARS);
const Text = z.string().max(MAX_TEXT_CHARS);
const Count = z.number().int().nonnegative().max(100_000_000);

const ErrorEvent = z.object({
  error: z.object({
    type: z.string().max(200).nullish(),
    code: z.string().max(200).nullish(),
    message: z.string().nullish(),
  }),
});
const SessionUpdated = z.object({ session: z.record(z.string(), z.unknown()) });
const ItemEvent = z.object({ item_id: Id });
const TranscriptionDelta = z.object({ item_id: Id, delta: Text.optional() });
const TranscriptionCompleted = z.object({
  item_id: Id,
  transcript: Text,
  usage: z.unknown().optional(),
});
const ResponseCreated = z.object({ response: z.object({ id: Id }) });
const AudioDelta = z.object({ response_id: Id, item_id: Id, delta: z.string() });
const ResponseItemEvent = z.object({ response_id: Id, item_id: Id });
const TranscriptDelta = z.object({ response_id: Id, item_id: Id, delta: Text });
const TranscriptDone = z.object({ response_id: Id, item_id: Id, transcript: Text });
const TextDone = z.object({ response_id: Id, item_id: Id, text: Text });
const FunctionCallDone = z.object({
  response_id: Id.optional(),
  call_id: Id,
  name: z.string().max(200),
  arguments: z.string().max(MAX_TOOL_ARGS_CHARS),
});
const ResponseDone = z.object({
  response: z.object({ id: Id, status: z.string().max(64).optional(), usage: z.unknown() }),
});
const ItemAdded = z.object({
  item: z.object({
    id: Id.optional(),
    role: z.string().max(32).optional(),
    content: z.array(z.object({ type: z.string().max(64) })).optional(),
  }),
});

const RealtimeUsage = z.object({
  input_tokens: Count,
  output_tokens: Count,
  input_token_details: z
    .object({
      text_tokens: Count.optional(),
      audio_tokens: Count.optional(),
      image_tokens: Count.optional(),
      cached_tokens: Count.optional(),
      cached_tokens_details: z
        .object({
          text_tokens: Count.optional(),
          audio_tokens: Count.optional(),
          image_tokens: Count.optional(),
        })
        .optional(),
    })
    .optional(),
  output_token_details: z
    .object({ text_tokens: Count.optional(), audio_tokens: Count.optional() })
    .optional(),
});

const TranscriptionUsage = z.union([
  z.object({
    type: z.literal("tokens"),
    input_tokens: Count.optional(),
    output_tokens: Count.optional(),
  }),
  z.object({ type: z.literal("duration"), seconds: z.number().nonnegative().max(86_400) }),
]);

/**
 * Map response.done usage into LiveUsage. Anything the provider did not break
 * down is charged at the dearest modality (audio), and cached tokens are only
 * discounted when the provider says which modality they belong to.
 */
export function mapRealtimeUsage(raw: unknown): LiveUsage | undefined {
  const parsed = RealtimeUsage.safeParse(raw);
  if (!parsed.success) return undefined;
  const usage = parsed.data;
  const input = usage.input_token_details;
  const cached = input?.cached_tokens_details;
  const text = input?.text_tokens ?? 0;
  const audio = input?.audio_tokens ?? 0;
  const image = input?.image_tokens ?? 0;
  let cachedText = 0;
  let cachedAudio = 0;
  let cachedImage = 0;
  if (cached && (input?.cached_tokens ?? 0) > 0) {
    cachedText = Math.min(cached.text_tokens ?? 0, text);
    cachedAudio = Math.min(cached.audio_tokens ?? 0, audio);
    cachedImage = Math.min(cached.image_tokens ?? 0, image);
  }
  const residualIn = Math.max(0, usage.input_tokens - (text + audio + image));
  const outText = usage.output_token_details?.text_tokens ?? 0;
  const outAudio = usage.output_token_details?.audio_tokens ?? 0;
  const residualOut = Math.max(0, usage.output_tokens - (outText + outAudio));
  return {
    inputTextTokens: text - cachedText,
    inputAudioTokens: audio - cachedAudio + residualIn,
    inputImageTokens: image - cachedImage,
    cachedInputTokens: cachedText + cachedAudio + cachedImage,
    outputTextTokens: outText,
    outputAudioTokens: outAudio + residualOut,
  };
}

function mapTranscriptionUsage(raw: unknown, model?: string): LiveTranscriptionUsage | undefined {
  const parsed = TranscriptionUsage.safeParse(raw);
  if (!parsed.success) return undefined;
  if (parsed.data.type === "duration") return { model, seconds: parsed.data.seconds };
  return {
    model,
    inputTokens: parsed.data.input_tokens,
    outputTokens: parsed.data.output_tokens,
  };
}

function record(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function isPcmFormat(value: unknown): boolean {
  const format = record(value);
  return format.type === PCM_FORMAT.type && format.rate === PCM_FORMAT.rate;
}

/** Build the provider URL. Azure endpoints must be https/wss resource roots. */
export function realtimeUrl(
  provider: RealtimeProviderId,
  model: string,
  endpoint?: string,
): string {
  const query = `?model=${encodeURIComponent(model)}`;
  if (provider === "azure-openai") {
    if (!endpoint) throw new LiveAdapterError("invalid_endpoint", "Azure endpoint is required");
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new LiveAdapterError("invalid_endpoint", "Azure endpoint is not a valid URL");
    }
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "wss:") ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    )
      throw new LiveAdapterError("invalid_endpoint", "Azure endpoint must be a plain https URL");
    const base = parsed.pathname.replace(/\/+$/, "");
    if (base !== "" && base !== "/openai" && base !== "/openai/v1")
      throw new LiveAdapterError("invalid_endpoint", "Azure endpoint must be the resource root");
    return `wss://${parsed.host}/openai/v1/realtime${query}`;
  }
  const fallback = provider === "xai" ? XAI_REALTIME_URL : OPENAI_REALTIME_URL;
  const base = endpoint ?? fallback;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new LiveAdapterError("invalid_endpoint", "Realtime endpoint is not a valid URL");
  }
  if (parsed.protocol !== "wss:" || parsed.username || parsed.password || parsed.search)
    throw new LiveAdapterError("invalid_endpoint", "Realtime endpoint must be a plain wss URL");
  return `${base.replace(/\/+$/, "")}${query}`;
}

export class OpenAIRealtimeAdapter extends SocketLiveAdapter {
  readonly provider: RealtimeProviderId;
  private readonly imageInput: LiveAdapterCapabilities["imageInput"];
  private readonly toolNames = new Set<string>();
  private transcriptionModel: string | null = null;
  private hold = false;
  private vad?: EnergyVad;
  private localHeld = false;
  private activeResponseId?: string;
  private readonly suppressed = new Set<string>();
  private lastAudio?: { itemId: string; bytes: number };
  private imageItems: { id: string; confirmed: boolean }[] = [];
  private readonly pendingCalls = new Map<string, string>();
  private continueAfterTools = false;
  private heldItems: string[] = [];
  /** Text-only output (OpenAI and Azure with config.outputAudio false). */
  private textOnly = false;
  /** The one context item addContext() keeps in the conversation. */
  private contextItem?: { id: string; confirmed: boolean };

  constructor(provider: RealtimeProviderId, deps: LiveRealtimeAdapterDeps) {
    super(deps, `LiveSession:${provider}`);
    this.provider = provider;
    const catalogModel = provider === "azure-openai" ? (deps.baseModel ?? deps.model) : deps.model;
    this.imageInput = REALTIME_IMAGE_MODELS[provider].includes(catalogModel) ? "items" : "none";
    if (provider === "openai") this.transcriptionModel = DEFAULT_OPENAI_TRANSCRIPTION_MODEL;
  }

  get capabilities(): LiveAdapterCapabilities {
    const local = this.provider === "xai" && this.hold;
    return {
      imageInput: this.imageInput,
      inputSampleRate: REALTIME_SAMPLE_RATE,
      outputSampleRate: REALTIME_SAMPLE_RATE,
      asyncTools: false,
      serverVad: !local,
      canHoldResponses: true,
      userTranscriptBeforeRelease: this.provider !== "xai" && this.transcriptionModel !== null,
      // OpenAI and Azure hold with server turn detection still running; xAI needs a local VAD.
      preloadContext: this.provider !== "xai",
    };
  }

  protected validateProviderConfig(config: LiveSessionConfig): void {
    if (config.maxContextTokens > REALTIME_MAX_CONTEXT_TOKENS)
      throw new LiveAdapterError("invalid_config", "maxContextTokens exceeds the model context");
    if (this.provider !== "xai" && config.maxOutputTokens > REALTIME_MAX_OUTPUT_TOKENS)
      throw new LiveAdapterError("invalid_config", "maxOutputTokens must be at most 4096");
  }

  protected connection(config: LiveSessionConfig) {
    this.hold = config.holdResponses === true;
    this.textOnly = config.outputAudio === false && this.provider !== "xai";
    for (const tool of config.tools) this.toolNames.add(tool.name);
    if (this.provider === "openai")
      this.transcriptionModel =
        config.inputTranscriptionModel === undefined
          ? DEFAULT_OPENAI_TRANSCRIPTION_MODEL
          : config.inputTranscriptionModel;
    else if (this.provider === "azure-openai")
      this.transcriptionModel = config.inputTranscriptionModel ?? null;
    if (this.provider === "xai" && this.hold) this.vad = new EnergyVad({ sampleRate: 24000 });
    const headers: Record<string, string> =
      this.provider === "azure-openai"
        ? { "api-key": this.deps.apiKey }
        : { Authorization: `Bearer ${this.deps.apiKey}` };
    return { url: realtimeUrl(this.provider, this.deps.model, this.deps.endpoint), headers };
  }

  protected onSocketOpen(): void {
    if (!this.sendJson({ type: "session.update", session: this.sessionPayload() }))
      throw new LiveAdapterError("setup_failed", "Could not send session.update");
  }

  private sessionPayload(): Record<string, unknown> {
    const config = this.config as LiveSessionConfig;
    const tools = config.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));
    if (this.provider === "xai") {
      const session: Record<string, unknown> = {
        instructions: config.instructions,
        turn_detection: this.vad ? null : { type: "server_vad" },
        audio: { input: { format: PCM_FORMAT }, output: { format: PCM_FORMAT } },
        tools,
      };
      if (config.voice) session.voice = config.voice;
      return session;
    }
    const audio: Record<string, unknown> = {
      input: {
        format: PCM_FORMAT,
        turn_detection: {
          type: "semantic_vad",
          create_response: !this.hold,
          interrupt_response: true,
        },
        transcription: this.transcriptionModel ? { model: this.transcriptionModel } : null,
      },
    };
    // Text-only sessions ask for no audio output at all, so no voice or output format.
    if (!this.textOnly)
      audio.output = config.voice
        ? { format: PCM_FORMAT, voice: config.voice }
        : { format: PCM_FORMAT };
    const session: Record<string, unknown> = {
      type: "realtime",
      instructions: config.instructions,
      output_modalities: [this.textOnly ? "text" : "audio"],
      max_output_tokens: config.maxOutputTokens,
      audio,
      tools,
      tool_choice: "auto",
      // Keep the provider-side context inside the bound the budget reserved for.
      truncation: {
        type: "retention_ratio",
        retention_ratio: 0.8,
        token_limits: { post_instructions: config.maxContextTokens },
      },
    };
    // Azure selects the deployment in the URL; the session carries no model there.
    if (this.provider === "openai") session.model = config.model;
    return session;
  }

  /** Returns a short mismatch label, or undefined when the echo matches the request. */
  private echoMismatch(session: Record<string, unknown>): string | undefined {
    const config = this.config as LiveSessionConfig;
    const audio = record(session.audio);
    const input = record(audio.input);
    const output = record(audio.output);
    const names = config.tools.map((tool) => tool.name);
    const echoedNames = Array.isArray(session.tools)
      ? session.tools.map((tool) => record(tool).name)
      : undefined;
    const toolsMatch =
      echoedNames !== undefined &&
      echoedNames.every((name) => typeof name === "string") &&
      sameStringSet(echoedNames as string[], names);

    if (this.provider === "xai") {
      // xAI documents session.updated as an echo but not its full schema, so only
      // fields that are present are compared; tools must always match.
      if (session.tools !== undefined && !toolsMatch) return "tools";
      if (session.turn_detection !== undefined) {
        const turn = session.turn_detection;
        if (this.vad ? turn !== null : record(turn).type !== "server_vad") return "turn_detection";
      }
      if (input.format !== undefined && !isPcmFormat(input.format)) return "input format";
      if (output.format !== undefined && !isPcmFormat(output.format)) return "output format";
      if (config.voice && session.voice !== undefined && session.voice !== config.voice)
        return "voice";
      return undefined;
    }

    if (session.type !== "realtime") return "session type";
    if (this.provider === "openai" && session.model !== config.model) return "model";
    const modalities = session.output_modalities;
    const wanted = this.textOnly ? "text" : "audio";
    if (!Array.isArray(modalities) || modalities.length !== 1 || modalities[0] !== wanted)
      return "output modalities";
    if (!isPcmFormat(input.format)) return "input format";
    if (!this.textOnly && !isPcmFormat(output.format)) return "output format";
    const turn = record(input.turn_detection);
    if (turn.type !== "semantic_vad" || (turn.create_response ?? true) !== !this.hold)
      return "turn_detection";
    if (this.transcriptionModel) {
      if (record(input.transcription).model !== this.transcriptionModel) return "transcription";
    } else if (input.transcription != null) return "transcription";
    if (!this.textOnly && config.voice && output.voice !== config.voice) return "voice";
    if (!toolsMatch) return "tools";
    if (session.max_output_tokens !== config.maxOutputTokens) return "max_output_tokens";
    return undefined;
  }

  protected onProviderMessage(message: Record<string, unknown>): void {
    const type = typeof message.type === "string" ? message.type : "";
    if (this.phase === "connecting") {
      if (type === "session.updated") {
        const parsed = SessionUpdated.safeParse(message);
        const mismatch = parsed.success ? this.echoMismatch(parsed.data.session) : "session";
        if (mismatch) {
          this.failConnect(
            "config_mismatch",
            `Provider did not confirm the requested session (${mismatch})`,
          );
          return;
        }
        this.markReady();
      } else if (type === "error") {
        const error = this.providerError(message);
        this.failConnect(error.code, error.message);
      }
      return;
    }
    if (!this.isReady) return;

    switch (type) {
      case "error": {
        const error = this.providerError(message);
        // Benign race: server VAD already cancelled the response we tried to cancel.
        if (error.code === "response_cancel_not_active") return;
        this.emitError(error.code, error.message, false);
        return;
      }
      case "input_audio_buffer.speech_started":
        this.emit({ type: "speech_started" });
        return;
      case "input_audio_buffer.speech_stopped":
        this.emit({ type: "speech_stopped" });
        return;
      case "input_audio_buffer.committed": {
        if (this.vad) return; // local turns already reported user_turn_ended
        const parsed = ItemEvent.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.hold) this.heldItems.push(parsed.data.item_id);
        this.emit({ type: "user_turn_ended", itemId: parsed.data.item_id });
        return;
      }
      case "conversation.item.input_audio_transcription.delta": {
        const parsed = TranscriptionDelta.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (parsed.data.delta)
          this.emit({
            type: "transcript",
            role: "user",
            text: parsed.data.delta,
            final: false,
            itemId: parsed.data.item_id,
          });
        return;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const parsed = TranscriptionCompleted.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        this.emit({
          type: "transcript",
          role: "user",
          text: parsed.data.transcript,
          final: true,
          itemId: parsed.data.item_id,
          transcriptionUsage: mapTranscriptionUsage(
            parsed.data.usage,
            this.transcriptionModel ?? undefined,
          ),
        });
        return;
      }
      case "conversation.item.input_audio_transcription.failed":
        this.emitError("transcription_failed", "User speech could not be transcribed", false);
        return;
      case "conversation.item.added":
      case "conversation.item.created":
        this.confirmImageItem(message);
        return;
      case "response.created": {
        const parsed = ResponseCreated.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        this.activeResponseId = parsed.data.response.id;
        // This response already sees every submitted tool output.
        if (this.pendingCalls.size === 0) this.continueAfterTools = false;
        this.emit({ type: "response_started", responseId: parsed.data.response.id });
        return;
      }
      case "response.output_audio.delta":
      case "response.audio.delta": {
        const parsed = AudioDelta.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        const data = decodeBase64(parsed.data.delta, MAX_AUDIO_DELTA_BYTES);
        if (!data || data.length % 2 !== 0) return this.invalid(type);
        const itemId = parsed.data.item_id;
        this.lastAudio =
          this.lastAudio?.itemId === itemId
            ? { itemId, bytes: this.lastAudio.bytes + data.length }
            : { itemId, bytes: data.length };
        this.emit({
          type: "audio",
          data,
          format: "pcm16",
          sampleRate: REALTIME_SAMPLE_RATE,
          itemId,
        });
        return;
      }
      case "response.output_audio.done":
      case "response.audio.done": {
        const parsed = ResponseItemEvent.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        this.emit({ type: "audio_done", itemId: parsed.data.item_id });
        return;
      }
      case "response.output_audio_transcript.delta":
      case "response.audio_transcript.delta": {
        const parsed = TranscriptDelta.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        this.emit({
          type: "transcript",
          role: "agent",
          text: parsed.data.delta,
          final: false,
          itemId: parsed.data.item_id,
        });
        return;
      }
      case "response.output_audio_transcript.done":
      case "response.audio_transcript.done": {
        const parsed = TranscriptDone.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        this.emit({
          type: "transcript",
          role: "agent",
          text: parsed.data.transcript,
          final: true,
          itemId: parsed.data.item_id,
        });
        return;
      }
      case "response.output_text.delta":
      case "response.text.delta": {
        const parsed = TranscriptDelta.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        this.emit({
          type: "transcript",
          role: "agent",
          text: parsed.data.delta,
          final: false,
          itemId: parsed.data.item_id,
        });
        return;
      }
      case "response.output_text.done":
      case "response.text.done": {
        const parsed = TextDone.safeParse(message);
        if (!parsed.success) return this.invalid(type);
        if (this.suppressed.has(parsed.data.response_id)) return;
        this.emit({
          type: "transcript",
          role: "agent",
          text: parsed.data.text,
          final: true,
          itemId: parsed.data.item_id,
        });
        return;
      }
      case "response.function_call_arguments.done":
        this.onFunctionCall(message);
        return;
      case "response.done": {
        const parsed = ResponseDone.safeParse(message);
        if (!parsed.success) {
          // Without an id the response can't be matched; any budget hold stays.
          this.activeResponseId = undefined;
          this.invalid(type);
          this.maybeContinue();
          return;
        }
        const id = parsed.data.response.id;
        if (this.activeResponseId === id) this.activeResponseId = undefined;
        this.suppressed.delete(id);
        this.emit({
          type: "response_done",
          responseId: id,
          usage: mapRealtimeUsage(parsed.data.response.usage),
        });
        this.maybeContinue();
        return;
      }
      default:
        return;
    }
  }

  private providerError(message: Record<string, unknown>): { code: string; message: string } {
    const parsed = ErrorEvent.safeParse(message);
    const code = parsed.success ? (parsed.data.error.code ?? parsed.data.error.type) : undefined;
    return {
      code: code && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : "provider_error",
      message: sanitizeProviderText(
        parsed.success ? parsed.data.error.message : undefined,
        "Provider reported an error",
      ),
    };
  }

  private invalid(type: string): void {
    this.log.debug(`Ignoring malformed ${type}`);
    this.emitError("invalid_event", `Provider sent a malformed ${type} event`, false);
  }

  private onFunctionCall(message: Record<string, unknown>): void {
    const parsed = FunctionCallDone.safeParse(message);
    if (!parsed.success) {
      this.invalid("response.function_call_arguments.done");
      return;
    }
    const { call_id: callId, name, response_id: responseId } = parsed.data;
    if (responseId && this.suppressed.has(responseId)) {
      // The user interrupted: close the call without running it or continuing.
      this.sendToolOutput(callId, { error: "Cancelled because the user interrupted" });
      return;
    }
    if (!this.toolNames.has(name)) {
      this.emitError("unknown_tool", "Model called a tool that is not offered", false);
      this.sendToolOutput(callId, { error: "Unknown tool" });
      this.continueAfterTools = true;
      this.maybeContinue();
      return;
    }
    let args: unknown;
    try {
      args = parsed.data.arguments.trim() ? JSON.parse(parsed.data.arguments) : {};
    } catch {
      this.emitError(
        "invalid_tool_arguments",
        "Model sent tool arguments that are not JSON",
        false,
      );
      this.sendToolOutput(callId, { error: "Arguments were not valid JSON" });
      this.continueAfterTools = true;
      this.maybeContinue();
      return;
    }
    this.pendingCalls.set(callId, name);
    this.emit({ type: "tool_call", callId, name, args });
  }

  private sendToolOutput(callId: string, result: unknown): void {
    this.sendJson({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output: serializeToolResult(result) },
    });
  }

  /** Continue once every call of the finished response has its output. */
  private maybeContinue(): void {
    if (!this.continueAfterTools || this.pendingCalls.size > 0 || this.activeResponseId) return;
    this.continueAfterTools = false;
    this.sendJson({ type: "response.create" });
  }

  private confirmImageItem(message: Record<string, unknown>): void {
    const parsed = ItemAdded.safeParse(message);
    if (!parsed.success) return;
    const { id, role, content } = parsed.data.item;
    if (!id || role !== "user") return;
    if (content?.[0]?.type === "input_text") {
      // Only addContext() adds user text items.
      const context = this.contextItem;
      if (context && (context.id === id || !context.confirmed)) {
        // The provider assigned its own id: track that one so the next context deletes it.
        context.id = id;
        context.confirmed = true;
      }
      return;
    }
    if (content?.[0]?.type !== "input_image") return;
    const known = this.imageItems.find((item) => item.id === id);
    if (known) {
      known.confirmed = true;
      return;
    }
    // The provider assigned its own id: track that one so pruning deletes it.
    const pending = this.imageItems.find((item) => !item.confirmed);
    if (pending) {
      pending.id = id;
      pending.confirmed = true;
    }
  }

  sendAudio(pcm16: Buffer): void {
    if (!this.isReady) return;
    if (!isValidPcm16(pcm16)) {
      this.emitError("invalid_audio", "Audio chunk must be bounded PCM16", false);
      return;
    }
    if (!this.vad) {
      this.appendAudio(pcm16);
      return;
    }
    for (const event of this.vad.push(pcm16)) this.onLocalVad(event);
  }

  private onLocalVad(event: EnergyVadEvent): void {
    if (event.type === "speech_start") {
      this.emit({ type: "speech_started" });
      this.appendAudio(event.audio);
    } else if (event.type === "speech_audio") this.appendAudio(event.audio);
    else {
      this.emit({ type: "speech_stopped" });
      this.localHeld = true;
      this.emit({ type: "user_turn_ended" });
    }
  }

  private appendAudio(pcm: Buffer): void {
    this.sendJson({ type: "input_audio_buffer.append", audio: pcm.toString("base64") }, "audio");
  }

  sendFrame(frame: LiveFrame): void {
    if (!this.isReady || this.imageInput !== "items") return;
    if (!isValidFrame(frame)) {
      this.emitError("invalid_frame", "Frame must be a bounded JPEG", false);
      return;
    }
    const id = `img_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const sent = this.sendJson(
      {
        type: "conversation.item.create",
        item: {
          id,
          type: "message",
          role: "user",
          content: [
            {
              type: "input_image",
              image_url: `data:image/jpeg;base64,${frame.jpeg.toString("base64")}`,
            },
          ],
        },
      },
      "frame",
    );
    if (!sent) {
      this.log.debug("Dropped a frame under backpressure");
      return;
    }
    this.imageItems.push({ id, confirmed: false });
    while (this.imageItems.length > MAX_IMAGE_ITEMS) {
      const oldest = this.imageItems.shift();
      if (oldest) this.sendJson({ type: "conversation.item.delete", item_id: oldest.id });
    }
  }

  addContext(text: string, frame?: LiveFrame): void {
    if (!this.isReady || typeof text !== "string" || !text.trim()) return;
    const content: Record<string, unknown>[] = [
      { type: "input_text", text: text.slice(0, MAX_CONTEXT_CHARS) },
    ];
    if (frame && this.imageInput === "items") {
      if (isValidFrame(frame))
        content.push({
          type: "input_image",
          image_url: `data:image/jpeg;base64,${frame.jpeg.toString("base64")}`,
        });
      else this.emitError("invalid_frame", "Frame must be a bounded JPEG", false);
    }
    // Only the latest context stays: the older one describes a window that has changed.
    const previous = this.contextItem;
    this.contextItem = undefined;
    if (previous) this.sendJson({ type: "conversation.item.delete", item_id: previous.id });
    const id = `ctx_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const sent = this.sendJson({
      type: "conversation.item.create",
      item: { id, type: "message", role: "user", content },
    });
    if (sent) this.contextItem = { id, confirmed: false };
  }

  sendToolResult(callId: string, result: unknown, opts?: { frame?: LiveFrame }): void {
    if (!this.isReady) return;
    if (!this.pendingCalls.has(callId)) {
      this.emitError("unknown_call", "No pending tool call with that id", false);
      return;
    }
    this.pendingCalls.delete(callId);
    this.sendToolOutput(callId, result);
    if (opts?.frame) this.sendFrame(opts.frame);
    this.continueAfterTools = true;
    this.maybeContinue();
  }

  releaseResponse(): void {
    if (!this.isReady || !this.hold) return;
    if (this.vad) {
      if (!this.localHeld) return;
      this.localHeld = false;
      this.sendJson({ type: "input_audio_buffer.commit" });
      this.sendJson({ type: "response.create" });
      return;
    }
    if (this.heldItems.length === 0) return;
    this.heldItems = [];
    this.sendJson({ type: "response.create" });
  }

  discardTurn(): void {
    if (!this.isReady || !this.hold) return;
    if (this.vad) {
      if (!this.localHeld) return;
      this.localHeld = false;
      this.sendJson({ type: "input_audio_buffer.clear" });
      return;
    }
    for (const itemId of this.heldItems)
      this.sendJson({ type: "conversation.item.delete", item_id: itemId });
    this.heldItems = [];
  }

  interrupt(playedMs?: number): void {
    if (!this.isReady) return;
    const responseId = this.activeResponseId;
    if (responseId && !this.suppressed.has(responseId)) {
      this.suppressed.add(responseId);
      this.sendJson({ type: "response.cancel" });
    }
    const last = this.lastAudio;
    if (!last) return;
    this.lastAudio = undefined;
    if (typeof playedMs === "number" && Number.isFinite(playedMs) && playedMs >= 0) {
      // audio_end_ms past the generated audio is an error, so clamp to what arrived.
      this.sendJson({
        type: "conversation.item.truncate",
        item_id: last.itemId,
        content_index: 0,
        audio_end_ms: Math.min(Math.floor(playedMs), pcm16Ms(last.bytes, REALTIME_SAMPLE_RATE)),
      });
    }
    this.emit({ type: "audio_done", itemId: last.itemId, interrupted: true });
  }

  protected onClosed(): void {
    this.vad?.reset();
    this.pendingCalls.clear();
    this.heldItems = [];
    this.imageItems = [];
    this.contextItem = undefined;
  }
}
