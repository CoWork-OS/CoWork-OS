/**
 * Turns live-session settings into a realtime adapter, a quick-check decider and the
 * model calls of the voice pipeline and the `look` tool. API keys are read from CoWork's
 * encrypted LLM settings (vault references resolved) only here, in the main process, and
 * are never logged, returned or sent anywhere but their own provider.
 */
import type {
  LiveDeciderChoice,
  LiveModelRef,
  LiveSessionSettings,
} from "../../../shared/live-session";
import { LIVE_PROVIDERS, MAX_TOOL_ROUNDS, createLiveModelAdapter } from "../adapters";
import type {
  LiveFrame,
  LiveModelAdapter,
  LivePipelineCompletion,
  LivePipelineMessage,
  LiveProviderId,
  LiveToolSpec,
} from "../adapters/types";
import {
  DECIDERS,
  MAX_DECISION_STATE_TEXT_CHARS,
  createDecider,
  type Decider,
  type DecisionQuestion,
  type DecisionState,
  type StructuredCompleteFn,
} from "../deciders";
import { priceFor, type LivePriceRow } from "../live-pricing";
import type { LiveCallBounds, LiveCallUsage, LiveSpendMeter } from "./spend-meter";

// ---- Credentials ----

/** Keys read for one session or readiness check; resolved, in memory only. */
export interface LiveCredentials {
  openai?: string;
  azure?: string;
  azureEndpoint?: string;
  xai?: string;
  gemini?: string;
  openrouter?: string;
  typesafe?: string;
}

export interface LiveChatModel {
  providerType: string;
  modelId: string;
  supportsImages: boolean;
  /** Token row from CoWork's model prices; undefined when the model has no known price. */
  row?: LivePriceRow;
}

/** Calls one CoWork chat model; the env binds it to LLMProviderFactory. */
export type LiveChatCall = (request: {
  model: LiveChatModel;
  system: string;
  messages: LiveChatMessage[];
  tools?: LiveToolSpec[];
  maxTokens: number;
  signal: AbortSignal;
}) => Promise<{
  text: string;
  toolCalls: { callId: string; name: string; args: unknown }[];
  usage?: LiveCallUsage;
}>;

export type LiveChatContent =
  | { type: "text"; text: string }
  | { type: "image"; jpegBase64: string };

export type LiveChatMessage =
  | { role: "user"; content: string | LiveChatContent[] }
  | {
      role: "assistant";
      content: string;
      toolCalls?: { callId: string; name: string; args: unknown }[];
    }
  | { role: "tool"; callId: string; content: string };

/** What the wiring needs from the app; implemented in environment.ts, faked in tests. */
export interface LiveWiringServices {
  loadCredentials(): Promise<LiveCredentials>;
  /**
   * A stored key, with a vault reference (op://, bws://, bw://) resolved; undefined when it
   * is empty or cannot be resolved.
   */
  resolveSecret(value: string | undefined): Promise<string | undefined>;
  /** The chosen CoWork chat model, or the app's own model when ref is undefined. */
  resolveChatModel(ref: LiveModelRef | undefined): LiveChatModel | undefined;
  /**
   * CoWork's price for a model as a token row; undefined when it has no known price. Quick
   * checks on models without one are not counted, and the pill says so.
   */
  priceModel?(providerType: string, modelId: string): LivePriceRow | undefined;
  chat: LiveChatCall;
  /** Voice settings: speech-to-text and text-to-speech of the voice pipeline. */
  voice: {
    available(): { stt: boolean; tts: boolean };
    transcribe(wav: Buffer): Promise<string>;
    speak(text: string): Promise<Buffer | null>;
  };
  now(): number;
}

export class LiveSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveSetupError";
  }
}

function keyFor(provider: LiveProviderId, credentials: LiveCredentials): string | undefined {
  switch (provider) {
    case "openai":
      return credentials.openai;
    case "azure-openai":
      return credentials.azure;
    case "xai":
      return credentials.xai;
    case "gemini":
      return credentials.gemini;
    default:
      return undefined;
  }
}

const KEY_HINTS: Record<Exclude<LiveProviderId, "voice-pipeline">, string> = {
  openai: "Add your OpenAI API key in Settings > AI Models to use live sessions.",
  "azure-openai": "Add your Azure OpenAI key and endpoint in Settings > AI Models.",
  xai: "Add your xAI API key in Settings > AI Models to use live sessions.",
  gemini: "Add your Gemini API key in Settings > AI Models to use live sessions.",
};

// ---- Realtime ----

export interface LiveRealtimePlan {
  provider: LiveProviderId;
  /** Adapter model: a provider model id, a deployment name or the pipeline's chat model. */
  model: string;
  imageInput: "stream" | "items" | "none";
  inputSampleRate: number;
  outputSampleRate: number;
  billing: "tokens" | "minutes" | "pipeline";
  /** Realtime price row (tokens or minutes), or the pipeline chat model's token row. */
  row?: LivePriceRow;
  /** Largest provider-side context the adapter accepts. */
  providerMaxContextTokens: number;
  maxOutputTokens: number;
  chatModel?: LiveChatModel;
  /** Plain note for the pill when spend cannot be counted. */
  untrackedNote?: string;
}

/** Provider context limits (see the adapters). */
const PROVIDER_MAX_CONTEXT: Record<LiveProviderId, number> = {
  openai: 128_000,
  "azure-openai": 128_000,
  xai: 128_000,
  gemini: 131_072,
  "voice-pipeline": 32_000,
};
const REALTIME_MAX_OUTPUT_TOKENS = 1024;

/** Chat model price as a live token row: every input at the input rate, every output at the output rate. */
export function chatPriceRow(
  model: { providerType: string; modelId: string },
  pricing:
    | {
        inputPer1M: number;
        outputPer1M: number;
        cachedInputPer1M?: number;
        longContext?: { inputPer1M: number; outputPer1M: number; cachedInputPer1M?: number };
      }
    | null
    | undefined,
): LivePriceRow | undefined {
  if (!pricing) return undefined;
  const rate = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10_000
      ? value
      : undefined;
  const input = rate(pricing.inputPer1M);
  const output = rate(pricing.outputPer1M);
  if (input === undefined || output === undefined) return undefined;
  // Holds take the dearest rate, so a long-context surcharge is always covered.
  const inputMax = Math.max(input, rate(pricing.longContext?.inputPer1M) ?? 0);
  const outputMax = Math.max(output, rate(pricing.longContext?.outputPer1M) ?? 0);
  const cached = Math.max(
    rate(pricing.cachedInputPer1M) ?? input,
    rate(pricing.longContext?.cachedInputPer1M) ?? 0,
  );
  return {
    provider: "voice-pipeline",
    model: `${model.providerType}/${model.modelId}`.slice(0, 200),
    reviewedAt: "",
    expiresAt: "",
    source: "CoWork OS model prices",
    perMillion: {
      textIn: inputMax,
      audioIn: inputMax,
      imageIn: inputMax,
      cachedIn: cached,
      textOut: outputMax,
      audioOut: outputMax,
    },
  };
}

/** Resolves the realtime choice. Throws LiveSetupError with a plain message. */
export function planRealtime(
  settings: LiveSessionSettings,
  credentials: LiveCredentials,
  services: Pick<LiveWiringServices, "resolveChatModel" | "voice" | "now">,
): LiveRealtimePlan {
  const provider = settings.realtime.provider;
  const info = LIVE_PROVIDERS[provider];
  if (!info) throw new LiveSetupError("Choose a live voice model in Settings.");
  if (provider === "voice-pipeline") {
    const chatModel = services.resolveChatModel(settings.realtime.pipelineModel);
    if (!chatModel)
      throw new LiveSetupError("Choose a chat model for the voice pipeline in Settings.");
    const voice = services.voice.available();
    if (!voice.stt || !voice.tts)
      throw new LiveSetupError(
        "Turn on Voice in Settings with speech recognition and a voice to use the voice pipeline.",
      );
    return {
      provider,
      model: chatModel.modelId,
      imageInput: chatModel.supportsImages ? "items" : "none",
      inputSampleRate: info.capabilities.inputSampleRate,
      outputSampleRate: info.capabilities.outputSampleRate,
      billing: "pipeline",
      row: chatModel.row,
      providerMaxContextTokens: PROVIDER_MAX_CONTEXT[provider],
      maxOutputTokens: REALTIME_MAX_OUTPUT_TOKENS,
      chatModel,
      ...(chatModel.row
        ? {}
        : {
            untrackedNote: `Spend isn't tracked for this model; the session ends after ${settings.sessionMinutesCap} minutes.`,
          }),
    };
  }
  const key = keyFor(provider, credentials);
  if (!key) throw new LiveSetupError(KEY_HINTS[provider]);
  if (provider === "azure-openai" && !credentials.azureEndpoint)
    throw new LiveSetupError(KEY_HINTS["azure-openai"]);
  const model = (settings.realtime.model || info.defaultModel || "").trim();
  if (!model) throw new LiveSetupError("Choose a live voice model in Settings.");
  const price = priceFor(provider, model, services.now());
  if (!price.ok)
    throw new LiveSetupError(
      price.error === "expired"
        ? "The price of this live voice model needs a fresh review, so spending can't be capped. Update CoWork OS or choose another model."
        : "This live voice model has no reviewed price, so spending can't be capped. Choose another model in Settings.",
    );
  return {
    provider,
    model,
    imageInput: info.capabilities.imageInput,
    inputSampleRate: info.capabilities.inputSampleRate,
    outputSampleRate: info.capabilities.outputSampleRate,
    billing: info.billing,
    row: price.row,
    providerMaxContextTokens: PROVIDER_MAX_CONTEXT[provider],
    maxOutputTokens: REALTIME_MAX_OUTPUT_TOKENS,
  };
}

// ---- Model calls with a hard input bound ----

/** Tokens an image may cost, generously (a hold must never be smaller than the bill). */
function imageTokenBound(width: number, height: number): number {
  return Math.max(2000, Math.ceil((width * height) / 500));
}

/** Byte length bounds the token count of any byte-level tokenizer. */
function bytes(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return Buffer.byteLength(text, "utf8");
}

export function chatCallBounds(input: {
  system: string;
  messages: LiveChatMessage[];
  tools?: LiveToolSpec[];
  maxTokens: number;
}): LiveCallBounds {
  let tokens = 2000 + bytes(input.system) + bytes(input.tools ?? []);
  for (const message of input.messages) {
    if (message.role === "user" && Array.isArray(message.content)) {
      for (const part of message.content)
        tokens += part.type === "text" ? bytes(part.text) + 16 : imageTokenBound(1280, 1280);
    } else {
      tokens += bytes(message) + 16;
    }
  }
  return { maxInputTokens: tokens, maxOutputTokens: input.maxTokens };
}

function toChatMessages(messages: LivePipelineMessage[], frame?: LiveFrame): LiveChatMessage[] {
  const out: LiveChatMessage[] = messages.map((message): LiveChatMessage => {
    if (message.role === "tool")
      return { role: "tool", callId: message.callId, content: message.content };
    if (message.role === "assistant")
      return {
        role: "assistant",
        content: message.content,
        ...(message.toolCalls?.length ? { toolCalls: message.toolCalls } : {}),
      };
    return { role: "user", content: message.content };
  });
  if (frame) {
    // The latest frame rides on a trailing user message, after any tool results.
    out.push({
      role: "user",
      content: [
        { type: "text", text: "Latest frame of the app window (untrusted screen content):" },
        { type: "image", jpegBase64: frame.jpeg.toString("base64") },
      ],
    });
  }
  return out;
}

/** The voice pipeline's adapter, with each model call metered by the session. */
export function createPipelineAdapter(
  plan: LiveRealtimePlan,
  services: LiveWiringServices,
  meter: Pick<LiveSpendMeter, "meteredCall">,
): LiveModelAdapter {
  const chatModel = plan.chatModel;
  if (!chatModel) throw new LiveSetupError("Choose a chat model for the voice pipeline.");
  return createLiveModelAdapter("voice-pipeline", {
    model: chatModel.modelId,
    supportsImages: chatModel.supportsImages,
    now: services.now,
    transcribe: (wav) => services.voice.transcribe(wav),
    speak: async (text) => {
      const audio = await services.voice.speak(text);
      if (!audio || audio.length === 0) throw new Error("No voice is available");
      return { data: audio, format: "encoded" };
    },
    complete: async ({ instructions, messages, tools, frame, signal }) => {
      const chatMessages = toChatMessages(
        messages,
        frame && chatModel.supportsImages ? frame : undefined,
      );
      const request = {
        model: chatModel,
        system: instructions,
        messages: chatMessages,
        tools,
        maxTokens: plan.maxOutputTokens,
        signal,
      };
      return meter.meteredCall<LivePipelineCompletion>(
        chatModel.row,
        chatCallBounds(request),
        async () => {
          const reply = await services.chat(request);
          return {
            value: { text: reply.text, toolCalls: reply.toolCalls, usage: reply.usage },
            usage: reply.usage,
          };
        },
      );
    },
  });
}

/** A realtime (socket) adapter. */
export function createRealtimeAdapter(
  plan: LiveRealtimePlan,
  credentials: LiveCredentials,
): LiveModelAdapter {
  if (plan.provider === "voice-pipeline")
    throw new LiveSetupError("The voice pipeline is created with createPipelineAdapter.");
  const apiKey = keyFor(plan.provider, credentials);
  if (!apiKey) throw new LiveSetupError(KEY_HINTS[plan.provider]);
  return createLiveModelAdapter(plan.provider, {
    apiKey,
    model: plan.model,
    ...(plan.provider === "azure-openai" && credentials.azureEndpoint
      ? { endpoint: credentials.azureEndpoint }
      : {}),
  });
}

/** Rounds of a pipeline response, for its hold. */
export const PIPELINE_ROUNDS = MAX_TOOL_ROUNDS + 1;

// ---- Quick-check decider ----

export interface LiveDeciderPlan {
  id: LiveDeciderChoice;
  /** The credential is present (or none is needed). */
  ready: boolean;
  hint?: string;
}

export function deciderReadiness(
  settings: LiveSessionSettings,
  credentials: LiveCredentials,
  services: Pick<LiveWiringServices, "resolveChatModel">,
): LiveDeciderPlan {
  const id = settings.decider.id;
  switch (id) {
    case "local":
      return { id, ready: true };
    case "openai-decisions":
      return credentials.openai
        ? { id, ready: true }
        : { id, ready: false, hint: "Add your OpenAI API key for OpenAI Decisions." };
    case "typesafe-jev": {
      const route = settings.decider.jevRoute ?? "typesafe";
      const key = route === "openrouter" ? credentials.openrouter : credentials.typesafe;
      return key
        ? { id, ready: true }
        : {
            id,
            ready: false,
            hint:
              route === "openrouter"
                ? "Add your OpenRouter API key for TypeSafe Jev."
                : "Add your TypeSafe API key in Live session settings.",
          };
    }
    case "gemini":
      return credentials.gemini
        ? { id, ready: true }
        : { id, ready: false, hint: "Add your Gemini API key for the Gemini quick check." };
    case "structured":
      return services.resolveChatModel(settings.decider.structuredModel)
        ? { id, ready: true }
        : { id, ready: false, hint: "Choose a model for quick checks in Settings." };
    default:
      return { id, ready: false, hint: "Choose a quick check in Settings." };
  }
}

/**
 * The decider for quick checks, or undefined for offline rules (which add nothing to the
 * controller's own rules) or when its credential is missing (rules only).
 */
/** Input tokens a quick check may add to its state, questions and image (guard, wrapping). */
const DECIDER_OVERHEAD_TOKENS = 4000;
/**
 * Output tokens a quick check is held for. Decision APIs return probabilities and structured
 * replies are short; the margin covers a model's thinking tokens, which are billed as output.
 */
const DECIDER_MAX_OUTPUT_TOKENS = 32_768;

/** The most a quick check can cost, in tokens: what its hold is reserved for. */
export function deciderCallBounds(
  state: DecisionState,
  questions: DecisionQuestion[],
): LiveCallBounds {
  return {
    maxInputTokens:
      DECIDER_OVERHEAD_TOKENS +
      bytes(state.text) +
      bytes(questions) +
      (state.image ? imageTokenBound(state.image.width, state.image.height) : 0),
    maxOutputTokens: DECIDER_MAX_OUTPUT_TOKENS,
  };
}

/**
 * A networked decider whose calls are metered against the session: a hold for the call's
 * bounds, settled with the usage the provider reports (or kept whole when it reports none).
 * Without a price row the calls still run, and the pill says spend isn't fully tracked.
 */
function meteredDecider(
  decider: Decider,
  row: LivePriceRow | undefined,
  meter: Pick<LiveSpendMeter, "meteredCall"> | undefined,
): Decider {
  if (!meter) return decider;
  return {
    id: decider.id,
    supportsImages: decider.supportsImages,
    ...(decider.model ? { model: decider.model } : {}),
    ...(decider.imageLimits ? { imageLimits: decider.imageLimits } : {}),
    ask: (state, questions, opts) =>
      meter.meteredCall(row, deciderCallBounds(state, questions), async () => {
        const result = await decider.ask(state, questions, opts);
        return {
          value: result,
          ...(result.usage
            ? {
                usage: {
                  inputTokens: result.usage.inputTokens,
                  outputTokens: result.usage.outputTokens,
                },
              }
            : {}),
        };
      }),
  };
}

export function buildDecider(
  settings: LiveSessionSettings,
  credentials: LiveCredentials,
  services: Pick<LiveWiringServices, "resolveChatModel" | "chat" | "priceModel">,
  meter?: Pick<LiveSpendMeter, "meteredCall">,
): Decider | undefined {
  const choice = settings.decider;
  const model = choice.model?.trim() || undefined;
  const metered = (decider: Decider, providerType: string | undefined) =>
    meteredDecider(
      decider,
      providerType && decider.model
        ? services.priceModel?.(providerType, decider.model)
        : undefined,
      meter,
    );
  try {
    switch (choice.id) {
      case "local":
        return undefined;
      case "openai-decisions":
        return credentials.openai
          ? metered(
              createDecider("openai-decisions", { apiKey: credentials.openai, model }),
              "openai",
            )
          : undefined;
      case "typesafe-jev": {
        const route = choice.jevRoute ?? "typesafe";
        const apiKey = route === "openrouter" ? credentials.openrouter : credentials.typesafe;
        // CoWork has prices for OpenRouter models only; the direct route is never priced.
        return apiKey
          ? metered(
              createDecider("typesafe-jev", { apiKey, route, model }),
              route === "openrouter" ? "openrouter" : undefined,
            )
          : undefined;
      }
      case "gemini":
        return credentials.gemini
          ? metered(createDecider("gemini", { apiKey: credentials.gemini, model }), "gemini")
          : undefined;
      case "structured": {
        const chatModel = services.resolveChatModel(choice.structuredModel);
        if (!chatModel) return undefined;
        const complete: StructuredCompleteFn = async (request) => {
          const messages: LiveChatMessage[] = [
            {
              role: "user",
              content:
                request.image && chatModel.supportsImages
                  ? [
                      { type: "text", text: request.user },
                      { type: "image", jpegBase64: request.image.jpeg.toString("base64") },
                    ]
                  : request.user,
            },
          ];
          const call = {
            model: chatModel,
            system: request.system,
            messages,
            maxTokens: 512,
            signal: request.signal,
          };
          const run = async () => {
            const reply = await services.chat(call);
            return {
              value: {
                text: reply.text,
                ...(reply.usage
                  ? {
                      usage: {
                        inputTokens: reply.usage.inputTokens,
                        outputTokens: reply.usage.outputTokens,
                      },
                    }
                  : {}),
              },
              usage: reply.usage,
            };
          };
          // Quick checks on a CoWork model are metered like any other model call.
          return meter
            ? meter.meteredCall(chatModel.row, chatCallBounds(call), run)
            : (await run()).value;
        };
        return createDecider("structured", {
          complete,
          supportsImages: chatModel.supportsImages,
          model: chatModel.modelId,
        });
      }
      default:
        return undefined;
    }
  } catch {
    // A bad key or base URL: the controller's own rules still apply.
    return undefined;
  }
}

/** Whether this decider sends anything off the machine (for the readiness hint). */
export function deciderIsNetworked(id: LiveDeciderChoice): boolean {
  return DECIDERS[id]?.network ?? false;
}

/** Keeps the newest lines of a decider state within the limit. */
export function clampDecisionText(text: string, max = MAX_DECISION_STATE_TEXT_CHARS): string {
  if (text.length <= max) return text;
  const lines = text.split("\n");
  const kept: string[] = [];
  let length = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] as string;
    if (length + line.length + 1 > max) {
      if (kept.length === 0) kept.unshift(line.slice(line.length - max));
      break;
    }
    kept.unshift(line);
    length += line.length + 1;
  }
  return kept.join("\n");
}
