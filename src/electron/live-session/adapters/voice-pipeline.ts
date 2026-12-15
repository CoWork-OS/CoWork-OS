import { z } from "zod";
import { createLogger } from "../../utils/logger";
import { EnergyVad } from "./energy-vad";
import {
  LiveAdapterError,
  MAX_CONTEXT_CHARS,
  MAX_TEXT_CHARS,
  isValidFrame,
  isValidPcm16,
  pcm16ToWav,
  serializeToolResult,
  validateSessionConfig,
} from "./shared";
import type {
  LiveAdapterCapabilities,
  LiveAdapterEvent,
  LiveFrame,
  LiveModelAdapter,
  LivePipelineMessage,
  LiveSessionConfig,
  LiveUsage,
  LiveVoicePipelineDeps,
} from "./types";

/**
 * "Any model" cascade: local energy VAD -> speech-to-text -> a text model with
 * tools (and the latest frame when it accepts images) -> text-to-speech.
 *
 * Tool calls run one at a time: each is emitted as tool_call and the loop waits
 * for sendToolResult() before continuing, for at most MAX_TOOL_ROUNDS model
 * rounds per user turn. Speech while a response is generating, waiting on a tool
 * or playing aborts it (AbortSignal) and stops further audio for it.
 */
export const PIPELINE_INPUT_SAMPLE_RATE = 16000;
export const PIPELINE_OUTPUT_SAMPLE_RATE = 24000;
export const MAX_TOOL_ROUNDS = 8;
const MAX_HISTORY_MESSAGES = 40;
const MAX_SPEECH_BYTES = 32 * 1024 * 1024;

const logger = createLogger("LiveSession:voice-pipeline");

const Count = z.number().int().nonnegative().max(100_000_000);
const Completion = z.object({
  text: z.string().max(MAX_TEXT_CHARS),
  toolCalls: z
    .array(
      z.object({
        callId: z.string().min(1).max(256),
        name: z.string().max(200),
        args: z.unknown(),
      }),
    )
    .max(16),
  usage: z.object({ inputTokens: Count, outputTokens: Count }).optional(),
});

type ToolMessage = Extract<LivePipelineMessage, { role: "tool" }>;
type Run = {
  responseId: string;
  itemId: string;
  controller: AbortController;
};
type ToolOutcome = { result: unknown; frame?: LiveFrame };

export class VoicePipelineAdapter implements LiveModelAdapter {
  readonly provider = "voice-pipeline" as const;
  private phase: "idle" | "ready" | "closed" = "idle";
  private config?: LiveSessionConfig;
  private listener?: (event: LiveAdapterEvent) => void;
  private readonly vad = new EnergyVad({ sampleRate: PIPELINE_INPUT_SAMPLE_RATE });
  private readonly now: () => number;
  private readonly toolNames = new Set<string>();
  private connectedAt?: number;
  private latestFrame?: LiveFrame;
  private history: LivePipelineMessage[] = [];
  private utterances: Promise<void> = Promise.resolve();
  private turnCount = 0;
  private responseCount = 0;
  private held?: { itemId: string; text: string };
  /** The one context message addContext() keeps in the history. */
  private context?: LivePipelineMessage;
  private active?: Run;
  private lastSpokenItemId?: string;
  private readonly pendingResults = new Map<string, (outcome: ToolOutcome | undefined) => void>();
  private readonly placeholders = new Map<string, ToolMessage>();

  constructor(private readonly deps: LiveVoicePipelineDeps) {
    if (
      typeof deps?.transcribe !== "function" ||
      typeof deps.speak !== "function" ||
      typeof deps.complete !== "function"
    )
      throw new LiveAdapterError("invalid_config", "transcribe, speak and complete are required");
    this.now = deps.now ?? Date.now;
  }

  get capabilities(): LiveAdapterCapabilities {
    return {
      imageInput: this.deps.supportsImages === false ? "none" : "items",
      inputSampleRate: PIPELINE_INPUT_SAMPLE_RATE,
      outputSampleRate: PIPELINE_OUTPUT_SAMPLE_RATE,
      asyncTools: false,
      serverVad: false,
      canHoldResponses: true,
      userTranscriptBeforeRelease: true,
      // Turns are transcribed here before any response, so holding costs nothing.
      preloadContext: true,
    };
  }

  async connect(
    config: LiveSessionConfig,
    onEvent: (event: LiveAdapterEvent) => void,
  ): Promise<void> {
    if (this.phase !== "idle")
      throw new LiveAdapterError("already_connected", "Adapter already used");
    validateSessionConfig(config, this.deps.model ?? config.model);
    this.config = config;
    this.listener = onEvent;
    for (const tool of config.tools) this.toolNames.add(tool.name);
    this.connectedAt = this.now();
    this.phase = "ready";
    this.emit({ type: "ready", capabilities: this.capabilities });
  }

  private emit(event: LiveAdapterEvent): void {
    if (this.phase === "closed" && event.type !== "closed") return;
    try {
      this.listener?.(event);
    } catch {
      logger.warn(`Live session listener threw on ${event.type}`);
    }
  }

  private emitError(code: string, message: string): void {
    this.emit({ type: "error", code, message, fatal: false });
  }

  sendAudio(pcm16: Buffer): void {
    if (this.phase !== "ready") return;
    if (!isValidPcm16(pcm16)) {
      this.emitError("invalid_audio", "Audio chunk must be bounded PCM16");
      return;
    }
    for (const event of this.vad.push(pcm16)) {
      if (event.type === "speech_start") {
        this.emit({ type: "speech_started" });
        this.bargeIn();
      } else if (event.type === "speech_end") {
        this.emit({ type: "speech_stopped" });
        const audio = event.audio;
        // Serialize transcription so turns keep their spoken order.
        this.utterances = this.utterances
          .then(() => this.onUtterance(audio))
          .catch(() => this.emitError("turn_failed", "A spoken turn could not be handled"));
      }
    }
  }

  private async onUtterance(pcm: Buffer): Promise<void> {
    const itemId = `pipeline-user-${++this.turnCount}`;
    let text: string;
    try {
      const raw = await this.deps.transcribe(pcm16ToWav(pcm, PIPELINE_INPUT_SAMPLE_RATE));
      text = typeof raw === "string" ? raw.trim().slice(0, MAX_TEXT_CHARS) : "";
    } catch {
      this.emitError("transcription_failed", "User speech could not be transcribed");
      return;
    }
    if (this.phase !== "ready" || !text) return;
    if (this.config?.holdResponses) {
      // A follow-up utterance before release extends the held turn.
      const combined = this.held ? `${this.held.text} ${text}` : text;
      this.held = { itemId, text: combined };
      this.emit({ type: "transcript", role: "user", text: combined, final: true, itemId });
      this.emit({ type: "user_turn_ended", itemId });
      return;
    }
    this.emit({ type: "transcript", role: "user", text, final: true, itemId });
    this.emit({ type: "user_turn_ended", itemId });
    this.startResponse(text);
  }

  private startResponse(userText: string): void {
    this.abortActive();
    this.history.push({ role: "user", content: userText });
    this.trimHistory();
    const id = ++this.responseCount;
    const run: Run = {
      responseId: `pipeline-response-${id}`,
      itemId: `pipeline-agent-${id}`,
      controller: new AbortController(),
    };
    this.active = run;
    void this.runResponse(run)
      .catch(() => this.emitError("response_failed", "The response could not be completed"))
      .finally(() => {
        if (this.active === run) this.active = undefined;
      });
  }

  private async runResponse(run: Run): Promise<void> {
    const config = this.config as LiveSessionConfig;
    const signal = run.controller.signal;
    this.emit({ type: "response_started", responseId: run.responseId });
    let usage: LiveUsage | undefined = {
      inputTextTokens: 0,
      inputAudioTokens: 0,
      inputImageTokens: 0,
      cachedInputTokens: 0,
      outputTextTokens: 0,
      outputAudioTokens: 0,
    };
    const done = () => this.emit({ type: "response_done", responseId: run.responseId, usage });
    let finalText = "";
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const lastRound = round === MAX_TOOL_ROUNDS;
      let raw: unknown;
      try {
        raw = await this.deps.complete({
          instructions: config.instructions,
          messages: this.history.map((message) => ({ ...message })),
          // After MAX_TOOL_ROUNDS the model must answer in words.
          tools: lastRound ? [] : config.tools,
          frame: this.capabilities.imageInput === "items" ? this.latestFrame : undefined,
          signal,
        });
      } catch {
        if (!signal.aborted) this.emitError("completion_failed", "The model request failed");
        usage = undefined; // unknown usage keeps any budget hold
        return done();
      }
      const parsed = Completion.safeParse(raw);
      if (!parsed.success) {
        if (!signal.aborted)
          this.emitError("invalid_completion", "The model returned an invalid completion");
        usage = undefined;
        return done();
      }
      const completion = parsed.data;
      if (usage && completion.usage) {
        usage.inputTextTokens += completion.usage.inputTokens;
        usage.outputTextTokens += completion.usage.outputTokens;
      } else usage = undefined;
      if (signal.aborted || this.phase !== "ready") return done();

      const calls = lastRound ? [] : completion.toolCalls;
      if (lastRound && completion.toolCalls.length > 0)
        this.emitError("tool_round_limit", `Stopped after ${MAX_TOOL_ROUNDS} tool rounds`);
      if (calls.length === 0) {
        finalText = completion.text;
        this.history.push({ role: "assistant", content: finalText });
        break;
      }
      this.history.push({ role: "assistant", content: completion.text, toolCalls: calls });
      for (const call of calls) {
        const message: ToolMessage = {
          role: "tool",
          callId: call.callId,
          name: call.name,
          content: JSON.stringify({ error: "Interrupted before the result arrived" }),
        };
        this.history.push(message);
        if (!this.toolNames.has(call.name)) {
          this.emitError("unknown_tool", "Model called a tool that is not offered");
          message.content = JSON.stringify({ error: "Unknown tool" });
          continue;
        }
        if (signal.aborted) continue;
        this.placeholders.set(call.callId, message);
        this.emit({ type: "tool_call", callId: call.callId, name: call.name, args: call.args });
        const outcome = await this.waitForResult(call.callId, signal);
        if (!outcome) continue; // a late result still replaces the placeholder
        this.placeholders.delete(call.callId);
        message.content = serializeToolResult(outcome.result);
        if (outcome.frame) this.latestFrame = outcome.frame;
      }
      if (signal.aborted || this.phase !== "ready") return done();
    }

    if (finalText.trim()) {
      this.emit({
        type: "transcript",
        role: "agent",
        text: finalText,
        final: true,
        itemId: run.itemId,
      });
      // Silent replies: the text is the reply, with no text-to-speech.
      if (config.outputAudio === false) return done();
      try {
        const speech = await this.deps.speak(finalText);
        if (!signal.aborted && this.phase === "ready") {
          if (
            !speech ||
            !Buffer.isBuffer(speech.data) ||
            speech.data.length === 0 ||
            speech.data.length > MAX_SPEECH_BYTES ||
            (speech.format !== "pcm16" && speech.format !== "encoded") ||
            (speech.format === "pcm16" && speech.data.length % 2 !== 0)
          )
            this.emitError("speech_failed", "Text-to-speech returned invalid audio");
          else {
            this.lastSpokenItemId = run.itemId;
            this.emit({
              type: "audio",
              data: speech.data,
              format: speech.format,
              sampleRate:
                speech.sampleRate ??
                (speech.format === "pcm16" ? PIPELINE_OUTPUT_SAMPLE_RATE : undefined),
              itemId: run.itemId,
            });
            this.emit({ type: "audio_done", itemId: run.itemId });
          }
        }
      } catch {
        if (!signal.aborted) this.emitError("speech_failed", "Text-to-speech failed");
      }
    }
    done();
  }

  private waitForResult(callId: string, signal: AbortSignal): Promise<ToolOutcome | undefined> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(undefined);
        return;
      }
      const settle = (outcome: ToolOutcome | undefined) => {
        this.pendingResults.delete(callId);
        resolve(outcome);
      };
      this.pendingResults.set(callId, settle);
      signal.addEventListener("abort", () => settle(undefined), { once: true });
    });
  }

  private trimHistory(): void {
    while (
      this.history.length > MAX_HISTORY_MESSAGES ||
      (this.history.length > 0 && this.history[0].role !== "user")
    )
      this.history.shift();
  }

  private abortActive(): void {
    const run = this.active;
    if (!run) return;
    this.active = undefined;
    run.controller.abort();
  }

  /** Speech or interrupt(): stop generation, tool waits and playback of the last reply. */
  private bargeIn(): void {
    this.abortActive();
    if (this.lastSpokenItemId) {
      this.emit({ type: "audio_done", itemId: this.lastSpokenItemId, interrupted: true });
      this.lastSpokenItemId = undefined;
    }
  }

  sendFrame(frame: LiveFrame): void {
    if (this.phase !== "ready" || this.capabilities.imageInput === "none") return;
    if (!isValidFrame(frame)) {
      this.emitError("invalid_frame", "Frame must be a bounded JPEG");
      return;
    }
    this.latestFrame = frame;
  }

  addContext(text: string, frame?: LiveFrame): void {
    if (this.phase !== "ready" || typeof text !== "string" || !text.trim()) return;
    // Only the latest context stays: the older one describes a window that has changed.
    if (this.context) {
      const index = this.history.indexOf(this.context);
      if (index >= 0) this.history.splice(index, 1);
    }
    this.context = { role: "user", content: text.slice(0, MAX_CONTEXT_CHARS) };
    this.history.push(this.context);
    this.trimHistory();
    if (frame && this.capabilities.imageInput === "items" && isValidFrame(frame))
      this.latestFrame = frame;
  }

  sendToolResult(callId: string, result: unknown, opts?: { frame?: LiveFrame }): void {
    if (this.phase !== "ready") return;
    const frame = opts?.frame && isValidFrame(opts.frame) ? opts.frame : undefined;
    const settle = this.pendingResults.get(callId);
    if (settle) {
      settle({ result, frame });
      return;
    }
    const late = this.placeholders.get(callId);
    if (late) {
      // The turn was interrupted, but the action ran: keep the history truthful.
      this.placeholders.delete(callId);
      late.content = serializeToolResult(result);
      if (frame) this.latestFrame = frame;
      return;
    }
    this.emitError("unknown_call", "No pending tool call with that id");
  }

  releaseResponse(): void {
    if (this.phase !== "ready" || !this.held) return;
    const held = this.held;
    this.held = undefined;
    this.startResponse(held.text);
  }

  discardTurn(): void {
    this.held = undefined;
  }

  interrupt(_playedMs?: number): void {
    if (this.phase !== "ready") return;
    this.bargeIn();
  }

  close(reason = "Live session closed"): void {
    if (this.phase === "closed") return;
    const wasReady = this.phase === "ready";
    this.phase = "closed";
    this.abortActive();
    for (const settle of Array.from(this.pendingResults.values())) settle(undefined);
    this.vad.reset();
    this.held = undefined;
    this.emit({
      type: "closed",
      reason,
      connectedMs:
        wasReady && this.connectedAt !== undefined
          ? Math.max(0, this.now() - this.connectedAt)
          : undefined,
    });
  }
}
