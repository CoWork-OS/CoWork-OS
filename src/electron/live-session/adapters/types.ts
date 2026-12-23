/**
 * Contract between the realtime model adapters and the Live session runtime.
 *
 * A Live session streams microphone audio (PCM16 mono) and frames of one app
 * window to a realtime model that answers with speech and calls computer-use
 * tools. Every adapter turns one provider protocol into this event stream so the
 * runtime never handles provider wire formats, keys or URLs.
 *
 * Fields marked "Added" are optional extensions of the original contract.
 */

export type LiveProviderId = "openai" | "azure-openai" | "xai" | "gemini" | "voice-pipeline";

export interface LiveAdapterCapabilities {
  /**
   * stream = continuous video frames (sendFrame is paced by the adapter),
   * items = discrete image items kept in the model context,
   * none = the model cannot see frames; use a look tool instead.
   */
  imageInput: "stream" | "items" | "none";
  /** PCM16 mono sample rate sendAudio() expects. */
  inputSampleRate: number;
  /** PCM16 mono sample rate of "audio" events unless the event says otherwise. */
  outputSampleRate: number;
  /** True when the model keeps talking while a tool call is outstanding. */
  asyncTools: boolean;
  /** True when turn detection runs on the provider; false when the adapter runs a local VAD. */
  serverVad: boolean;
  /**
   * Added. False when holdResponses cannot be honoured; releaseResponse() and
   * discardTurn() are then no-ops and the model answers on its own.
   */
  canHoldResponses?: boolean;
  /**
   * Added. True when the final user transcript of a held turn arrives before
   * releaseResponse(); false when the provider only transcribes after release.
   */
  userTranscriptBeforeRelease?: boolean;
  /**
   * Added. True when holding every turn costs nothing extra (turn detection keeps running
   * as it does without a hold) and addContext() reaches the model before the held response,
   * so the runtime may always hold a turn to add the current view of the window first.
   */
  preloadContext?: boolean;
}

export interface LiveToolSpec {
  name: string;
  description: string;
  /** JSON schema object describing the arguments. */
  parameters: Record<string, unknown>;
}

export interface LiveSessionConfig {
  /** Must equal the model the adapter was constructed with. */
  model: string;
  instructions: string;
  tools: LiveToolSpec[];
  voice?: string;
  /** Upper bound for the provider-side context; used for truncation and worst-case holds. */
  maxContextTokens: number;
  maxOutputTokens: number;
  /**
   * When true, after a user turn ends the adapter does NOT let the model respond
   * until releaseResponse(); discardTurn() drops that turn instead.
   */
  holdResponses?: boolean;
  /**
   * Added. False: the model answers in text only and no reply is spoken. Adapters whose
   * provider documents text-only output for the model ask for it; the others keep
   * receiving audio, which the runtime never plays, and caption from its transcript.
   */
  outputAudio: boolean;
  /**
   * Added (OpenAI and Azure only). Model used to transcribe user speech. On Azure
   * this is a deployment name. null turns input transcription off. The model must work
   * with turn detection (gpt-live-transcribe does not). Input transcription is billed by
   * the transcription model, outside response usage.
   */
  inputTranscriptionModel?: string | null;
}

/**
 * Token usage of one response. Per-modality input counts EXCLUDE cached tokens;
 * cachedInputTokens holds every cached input token of any modality and is priced
 * at the row's cachedIn rate.
 */
export interface LiveUsage {
  inputTextTokens: number;
  inputAudioTokens: number;
  inputImageTokens: number;
  cachedInputTokens: number;
  outputTextTokens: number;
  outputAudioTokens: number;
  connectedMs?: number;
}

export interface LiveFrame {
  jpeg: Buffer;
  width: number;
  height: number;
  capturedAt: number;
  reason: "speech" | "action" | "change" | "keyframe";
}

/** Added: usage reported by the provider for transcribing one user turn. */
export interface LiveTranscriptionUsage {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  seconds?: number;
}

export type LiveAdapterEvent =
  | { type: "ready"; capabilities: LiveAdapterCapabilities }
  | { type: "speech_started" }
  | { type: "speech_stopped" }
  /** Fired when a user turn is complete (and, with holdResponses, awaiting release/discard). */
  | { type: "user_turn_ended"; itemId?: string }
  /**
   * Non-final events carry the newly transcribed fragment; the final event carries
   * the whole text of the item. transcriptionUsage is Added.
   */
  | {
      type: "transcript";
      role: "user" | "agent";
      text: string;
      final: boolean;
      itemId?: string;
      transcriptionUsage?: LiveTranscriptionUsage;
    }
  | {
      type: "audio";
      data: Buffer;
      format: "pcm16" | "encoded";
      sampleRate?: number;
      itemId: string;
    }
  /** interrupted (Added) = playback of this item should stop and queued audio be dropped. */
  | { type: "audio_done"; itemId: string; interrupted?: boolean }
  | { type: "tool_call"; callId: string; name: string; args: unknown }
  | { type: "response_started"; responseId: string }
  /** usage is absent when the provider did not report valid usage; budgets keep the hold. */
  | { type: "response_done"; responseId: string; usage?: LiveUsage }
  | { type: "error"; code: string; message: string; fatal: boolean }
  /** connectedMs (Added) = time since the socket opened, for per-minute billing. */
  | { type: "closed"; reason: string; connectedMs?: number };

export interface LiveModelAdapter {
  readonly provider: LiveProviderId;
  /** Effective capabilities; reflects holdResponses once connect() resolved. */
  readonly capabilities: LiveAdapterCapabilities;
  /**
   * Resolves after the provider confirms the session config; rejects (and closes)
   * if the echoed config/capabilities don't match.
   */
  connect(config: LiveSessionConfig, onEvent: (e: LiveAdapterEvent) => void): Promise<void>;
  sendAudio(pcm16: Buffer): void;
  sendFrame(frame: LiveFrame): void;
  /** Then lets the model continue. */
  sendToolResult(callId: string, result: unknown, opts?: { frame?: LiveFrame }): void;
  /**
   * Added. Puts text (and a frame, when the model takes images) into the conversation
   * without asking for a response, for the response a held turn releases next. Only the
   * latest context is kept: an older one is removed. A no-op where the provider has no
   * clean way to do this.
   */
  addContext(text: string, frame?: LiveFrame): void;
  releaseResponse(): void;
  discardTurn(): void;
  /** Stop the current response; OpenAI-style: truncate the assistant audio item to playedMs. */
  interrupt(playedMs?: number): void;
  close(reason?: string): void;
}

/** Minimal WebSocket surface the socket adapters use; tests inject a fake. */
export interface WebSocketLike {
  /** 0 connecting, 1 open, 2 closing, 3 closed (WHATWG values). */
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: unknown, isBinary?: boolean) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code?: number, reason?: unknown) => void): unknown;
}

export type LiveSocketFactory = (url: string, headers: Record<string, string>) => WebSocketLike;

/** Injected dependencies of the socket-based adapters (OpenAI, Azure, xAI, Gemini). */
export interface LiveRealtimeAdapterDeps {
  apiKey: string;
  /** Azure: https://<resource>.openai.azure.com (required). Others: optional wss:// override. */
  endpoint?: string;
  /** Model id; for Azure the deployment name. */
  model: string;
  createSocket?: LiveSocketFactory;
  now?: () => number;
  /** Added (Azure): catalog model behind the deployment, checked against the image allowlist. */
  baseModel?: string;
  /** Added: how long connect() waits for the provider to confirm the session. Default 15 s. */
  connectTimeoutMs?: number;
}

export type LivePipelineMessage =
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string;
      toolCalls?: { callId: string; name: string; args: unknown }[];
    }
  | { role: "tool"; callId: string; name: string; content: string };

export interface LivePipelineCompletion {
  text: string;
  toolCalls: { callId: string; name: string; args: unknown }[];
  usage?: { inputTokens: number; outputTokens: number };
}

/** Injected dependencies of the speech-to-text -> LLM -> text-to-speech cascade. */
export interface LiveVoicePipelineDeps {
  transcribe: (wav: Buffer) => Promise<string>;
  speak: (
    text: string,
  ) => Promise<{ data: Buffer; format: "pcm16" | "encoded"; sampleRate?: number }>;
  complete: (request: {
    instructions: string;
    messages: LivePipelineMessage[];
    tools: LiveToolSpec[];
    frame?: LiveFrame;
    signal: AbortSignal;
  }) => Promise<LivePipelineCompletion>;
  /** Model label checked against config.model; defaults to config.model. */
  model?: string;
  /** Whether the completion model accepts images. Default true. */
  supportsImages?: boolean;
  now?: () => number;
}
