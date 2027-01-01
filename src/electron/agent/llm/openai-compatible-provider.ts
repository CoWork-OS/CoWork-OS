import { assertNotAnthropicSubscriptionToken } from "../../../shared/anthropic-subscription-token";
import { throwIfProviderBlocked } from "./provider-error-classifier";
import type { ProviderDiagnosticFetch } from "./provider-diagnostic-fetch";
import { LLMProvider, LLMProviderType, LLMRequest, LLMResponse, LLMProviderError } from "./types";
import {
  GEMINI_NEON_MODEL,
  isGeminiNeonModel,
  isGpt63Astra,
  isQwen4MaxModel,
} from "../../../shared/llm-provider-catalog";
import { getProviderImageCaps } from "./image-utils";
import { reasoningFromChatCompletionMessage } from "./reasoning-replay";
import { unreachableEndpointMessage } from "./unreachable-endpoint-message";
import {
  getDiscontinuedKimiModel,
  kimiBareModelId,
  normalizeKimiModelId,
  requiresKimiReasoningReplay,
} from "../../../shared/kimi-models";
import { createLogger } from "../../utils/logger";
import {
  toOpenAICompatibleMessages,
  toOpenAICompatibleTools,
  fromOpenAICompatibleResponse,
  type OpenAICompatibleToolOptions,
} from "./openai-compatible";
import { buildOpenAIPromptCacheFields, isPromptCacheRequestUnsupportedError } from "./prompt-cache";
import { OPENAI_TOOL_NAME_MAX_LENGTH, withProviderSafeToolNames } from "./provider-tool-names";
import {
  applyTextToolCallFallback,
  recordTextToolProtocolActivation,
} from "./text-tool-call-parser";
import {
  areNativeToolsUnsupported,
  isNativeToolsUnsupportedError,
  isTextToolCallFallbackEnabledByDefault,
  markNativeToolsUnsupported,
  nativeToolSupportKey,
  toTextToolProtocolMessages,
  withTextToolProtocolInstructions,
} from "./text-tool-protocol";

const OPENCODE_GO_KIMI_MAX_COMPLETION_TOKENS = 32_768;
const logger = createLogger("openai-compatible-provider");
const warnedDiscontinuedKimiModels = new Set<string>();

export type AtomicChatErrorCode =
  | "cancelled"
  | "timeout"
  | "unreachable"
  | "authentication"
  | "model_unavailable"
  | "context_limit"
  | "unsupported_parameter"
  | "invalid_response"
  | "invalid_tool_call"
  | "temporarily_busy";

export type AtomicChatDiscoveryStatus =
  | "success"
  | "valid_empty"
  | "unreachable"
  | "authentication_rejected"
  | "invalid_response"
  | "cancelled"
  | "timeout";

export interface AtomicChatModelDiscoveryResult {
  status: AtomicChatDiscoveryStatus;
  models: Array<{ id: string; name: string }>;
  durationMs: number;
  error?: string;
}

export class AtomicChatProviderError extends Error implements LLMProviderError {
  readonly code: AtomicChatErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly providerMessage?: string;

  constructor(
    code: AtomicChatErrorCode,
    message: string,
    options?: { status?: number; providerMessage?: string; cause?: unknown },
  ) {
    super(message);
    // The executor treats AbortError as a terminal cancellation and will not
    // retry or fail over it. Preserve that contract while retaining the typed
    // Atomic error code for diagnostics.
    this.name = code === "cancelled" ? "AbortError" : "AtomicChatProviderError";
    this.code = code;
    this.retryable = code === "timeout" || code === "unreachable" || code === "temporarily_busy";
    this.status = options?.status;
    this.providerMessage = options?.providerMessage;
    if (options && "cause" in options) {
      this.cause = options.cause;
    }
  }
}

/** Internal signal: the server rejected native tools; resend with the text protocol. */
class NativeToolsUnsupportedRetry extends Error {
  constructor() {
    super("Native tools unsupported; retrying with the text tool protocol");
    this.name = "NativeToolsUnsupportedRetry";
  }
}

const ATOMIC_CHAT_DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const ATOMIC_CHAT_DEFAULT_DISCOVERY_TIMEOUT_MS = 5_000;

interface RequestDeadline {
  signal?: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
}

function createRequestDeadline(
  parent: AbortSignal | undefined,
  timeoutMs?: number,
): RequestDeadline {
  const normalizedTimeout =
    typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.floor(timeoutMs)
      : undefined;
  if (!normalizedTimeout) {
    return { signal: parent, didTimeout: () => false, cleanup: () => undefined };
  }

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) {
      abortFromParent();
    } else {
      parent.addEventListener("abort", abortFromParent, { once: true });
    }
  }
  timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("request deadline exceeded"));
  }, normalizedTimeout);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (parent) parent.removeEventListener("abort", abortFromParent);
    },
  };
}

function joinUrl(baseUrl: string, path: string): string {
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  const trimmedPath = path.startsWith("/") ? path : `/${path}`;
  return `${trimmedBase}${trimmedPath}`;
}

function normalizeBaseUrl(baseUrl: string, providerType?: LLMProviderType): string {
  const trimmedBase = baseUrl.trim().replace(/\/+$/, "");
  const lowerBase = trimmedBase.toLowerCase();
  let normalizedBase = trimmedBase;
  if (lowerBase.endsWith("/chat/completions")) {
    normalizedBase = trimmedBase.slice(0, -"/chat/completions".length);
  } else if (lowerBase.endsWith("/models")) {
    normalizedBase = trimmedBase.slice(0, -"/models".length);
  }

  // MLX-LM, hf-agents, oMLX and Rapid-MLX expose the OpenAI-compatible API below /v1. Keep
  // accepting the legacy localhost:8080 value so existing saved settings do
  // not silently call the wrong endpoint.
  if (
    (providerType === "mlx" ||
      providerType === "hf-agents" ||
      providerType === "omlx" ||
      providerType === "rapid-mlx") &&
    !normalizedBase.toLowerCase().endsWith("/v1")
  ) {
    return joinUrl(normalizedBase, "/v1");
  }
  return normalizedBase;
}

function resolveChatCompletionsUrl(baseUrl: string, providerType?: LLMProviderType): string {
  return joinUrl(normalizeBaseUrl(baseUrl, providerType), "/chat/completions");
}

function resolveModelsUrl(baseUrl: string, providerType?: LLMProviderType): string {
  const url = joinUrl(normalizeBaseUrl(baseUrl, providerType), "/models");
  // TrustedRouter's list also holds image, audio and embedding models unless text is asked for.
  return providerType === "trustedrouter" ? `${url}?output_modalities=text&view=compact` : url;
}

export interface OpenAICompatibleProviderOptions {
  diagnosticFetch?: ProviderDiagnosticFetch;
  type: LLMProviderType;
  providerName: string;
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  extraHeaders?: Record<string, string>;
  /** Optional request deadline used by local/embedded servers. */
  requestTimeoutMs?: number;
  /** Optional /models deadline used by local/embedded servers. */
  discoveryTimeoutMs?: number;
  /**
   * Recover tool calls the model writes as text and fall back to a
   * prompt-described tool protocol when the server rejects native tools.
   * Defaults to on for local model providers, off for hosted APIs.
   */
  textToolCallFallback?: boolean;
  /** Sent as `chat_template_kwargs`, for servers that render the model's own chat template. */
  chatTemplateOptions?: Record<string, boolean>;
  /** Sends the chat requests in place of the global `fetch`, for a server with other time limits. */
  chatFetch?: typeof fetch;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly type: LLMProviderType;
  private diagnosticFetch?: ProviderDiagnosticFetch;
  private apiKey: string;
  private chatCompletionsUrl: string;
  private modelsUrl: string;
  private normalizedBaseUrl: string;
  private defaultModel: string;
  private providerName: string;
  private extraHeaders?: Record<string, string>;
  private requestTimeoutMs?: number;
  private discoveryTimeoutMs?: number;
  private readonly textToolCallFallback: boolean;
  private readonly chatTemplateOptions?: Record<string, boolean>;
  private readonly chatFetch?: typeof fetch;
  private vertexResponsesProvider?: LLMProvider;

  constructor(options: OpenAICompatibleProviderOptions) {
    // The endpoint may be Anthropic's own OpenAI-compatible one.
    assertNotAnthropicSubscriptionToken(options.apiKey);
    this.type = options.type;
    this.diagnosticFetch = options.diagnosticFetch;
    this.apiKey = options.apiKey;
    this.normalizedBaseUrl = normalizeBaseUrl(options.baseUrl, options.type);
    this.chatCompletionsUrl = resolveChatCompletionsUrl(options.baseUrl, options.type);
    this.modelsUrl = resolveModelsUrl(options.baseUrl, options.type);
    this.defaultModel = options.defaultModel;
    this.providerName = options.providerName;
    this.extraHeaders = options.extraHeaders;
    this.requestTimeoutMs = options.requestTimeoutMs;
    this.discoveryTimeoutMs = options.discoveryTimeoutMs;
    this.chatTemplateOptions = options.chatTemplateOptions;
    this.chatFetch = options.chatFetch;
    this.textToolCallFallback =
      options.textToolCallFallback ?? isTextToolCallFallbackEnabledByDefault(options.type);
  }

  private isAtomicChatProvider(): boolean {
    return this.type === "atomic-chat";
  }

  private buildAtomicError(
    code: AtomicChatErrorCode,
    message: string,
    options?: { status?: number; providerMessage?: string; cause?: unknown },
  ): AtomicChatProviderError {
    return new AtomicChatProviderError(code, message, options);
  }

  private addAuthHeaders(headers: Record<string, string>): void {
    if (!this.apiKey) return;
    headers.Authorization = `Bearer ${this.apiKey}`;
    // Atomic Chat accepts either form when proxy authentication is enabled.
    // Keep Authorization for all compatible servers and add X-Api-Key only for
    // Atomic so generic endpoints do not receive an unexpected header.
    if (this.isAtomicChatProvider()) {
      headers["X-Api-Key"] = this.apiKey;
    }
  }

  private classifyAtomicHttpError(
    status: number,
    message: string | undefined,
    cause?: unknown,
  ): AtomicChatProviderError {
    const normalized = String(message || "").toLowerCase();
    let code: AtomicChatErrorCode = "invalid_response";
    if (status === 401 || status === 403) {
      code = "authentication";
    } else if (status === 404 || /model.*(not found|unknown|unavailable)/.test(normalized)) {
      code = "model_unavailable";
    } else if (
      status === 409 ||
      status === 429 ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      /busy|overload|temporar|no model available/.test(normalized)
    ) {
      code = "temporarily_busy";
    } else if (/context|token limit|maximum.*tokens|too long/.test(normalized)) {
      code = "context_limit";
    } else if (/unsupported|unknown parameter|does not support/.test(normalized)) {
      code = "unsupported_parameter";
    }

    return this.buildAtomicError(
      code,
      `${this.providerName} API error: ${status}${message ? ` - ${message}` : ""}`,
      { status, providerMessage: message, cause },
    );
  }

  private async resolveModelForRequest(model: string, signal?: AbortSignal): Promise<string> {
    const normalized = this.normalizeModelForEndpoint(model || this.defaultModel);
    if (!this.isAtomicChatProvider() || (normalized && normalized !== "auto")) {
      return normalized;
    }

    const discovery = await this.getAvailableModelsDetailed({ signal });
    const selected = discovery.models[0]?.id?.trim();
    if (selected) return selected;

    const code: AtomicChatErrorCode =
      discovery.status === "cancelled"
        ? "cancelled"
        : discovery.status === "timeout"
          ? "timeout"
          : discovery.status === "authentication_rejected"
            ? "authentication"
            : discovery.status === "unreachable"
              ? "unreachable"
              : "model_unavailable";
    throw this.buildAtomicError(
      code,
      discovery.error || "Atomic Chat did not report a loaded model.",
    );
  }

  private normalizeModelForEndpoint(model: string): string {
    const trimmed = model.trim();
    if (
      (this.type === "mlx" || this.type === "hf-agents") &&
      trimmed.toLowerCase().startsWith("mlx://")
    ) {
      return trimmed.slice("mlx://".length);
    }
    const lowerBase = this.normalizedBaseUrl.toLowerCase();
    if (lowerBase.includes("opencode.ai/zen/go/") && trimmed.startsWith("opencode-go/")) {
      return trimmed.slice("opencode-go/".length);
    }
    if (lowerBase.includes("opencode.ai/zen/") && trimmed.startsWith("opencode/")) {
      return trimmed.slice("opencode/".length);
    }
    if (this.isMoonshotEndpoint()) {
      return this.replaceDiscontinuedKimiModel(trimmed);
    }
    return trimmed;
  }

  private isMoonshotEndpoint(): boolean {
    try {
      const host = new URL(this.normalizedBaseUrl).hostname.toLowerCase();
      return host === "api.moonshot.ai" || host === "api.moonshot.cn";
    } catch {
      return false;
    }
  }

  /**
   * Moonshot answers discontinued model ids with an error, so a saved, pinned
   * or bot-specific choice of one is sent as its replacement instead.
   */
  private replaceDiscontinuedKimiModel(model: string): string {
    const discontinued = getDiscontinuedKimiModel(model);
    if (!discontinued) return model;
    if (!warnedDiscontinuedKimiModels.has(model)) {
      warnedDiscontinuedKimiModels.add(model);
      logger.warn(
        `${this.providerName} model "${model}" was discontinued by Moonshot on ${discontinued.discontinuedOn}; using "${discontinued.replacement}". Pick a current model in Settings.`,
      );
    }
    return normalizeKimiModelId(model);
  }

  private isKimiK2Model(model: string): boolean {
    const withoutVariant = kimiBareModelId(model);
    return (
      withoutVariant === "kimi-k2.6" ||
      withoutVariant === "kimi-k2.5" ||
      withoutVariant === "kimi-k2" ||
      withoutVariant === "kimi-k2-thinking" ||
      withoutVariant.startsWith("kimi-k2.")
    );
  }

  private isKimiK3Model(model: string): boolean {
    const bare = kimiBareModelId(model);
    return bare === "kimi-k3" || bare.startsWith("kimi-k3-") || bare.startsWith("kimi-k3.");
  }

  private isOpenCodeGoEndpoint(): boolean {
    return this.normalizedBaseUrl.toLowerCase().includes("opencode.ai/zen/go/");
  }

  // The Google Cloud OpenAI publisher exposes Responses only. User-configured
  // Vertex gateways with other base URLs still use Chat Completions.
  private usesVertexResponses(model: string): boolean {
    return (
      this.type === "google-vertex" &&
      this.normalizedBaseUrl.endsWith("/publishers/openai/v1") &&
      isGpt63Astra(model)
    );
  }

  private getOutputTokenField(model: string): "max_tokens" | "max_completion_tokens" {
    return isGpt63Astra(model) || this.isKimiK2Model(model) || this.isKimiK3Model(model)
      ? "max_completion_tokens"
      : "max_tokens";
  }

  private getMaxOutputTokens(model: string, requestedMaxTokens: number): number {
    if (
      this.isOpenCodeGoEndpoint() &&
      this.isKimiK2Model(model) &&
      Number.isFinite(requestedMaxTokens) &&
      requestedMaxTokens > 0
    ) {
      return Math.min(Math.floor(requestedMaxTokens), OPENCODE_GO_KIMI_MAX_COMPLETION_TOKENS);
    }

    return requestedMaxTokens;
  }

  private getToolOptions(model: string): OpenAICompatibleToolOptions | undefined {
    if (!this.isKimiK2Model(model) && !this.isKimiK3Model(model)) return undefined;
    return { functionStrict: false };
  }

  private getToolRequestExtras(model: string, tools?: Any[]): Record<string, Any> {
    if (!tools?.length || !this.isKimiK2Model(model)) return {};
    // K2.7 Code (like K3) cannot turn thinking off and rejects `disabled`; its
    // reasoning_content is replayed instead (see replaysReasoningContent).
    if (requiresKimiReasoningReplay(model)) return {};

    // K2.5/K2.6 thinking-mode tool turns would also need reasoning_content
    // replay; those models allow thinking off, so disable it for tool calls.
    return { thinking: { type: "disabled" } };
  }

  /**
   * Kimi K3 and K2.7 Code always think and require every assistant message to
   * be resent with its reasoning_content, so this route keeps that field.
   */
  private replaysReasoningContent(model: string): boolean {
    return requiresKimiReasoningReplay(model);
  }

  /**
   * Hook for route-specific capability evidence. The base adapter deliberately
   * does not infer support from a model name or from an ordinary response.
   */
  protected observeResponse(_model: string, _request: LLMRequest, _data: Any): void {
    // Provider subclasses may record tested observations without changing the
    // common request/response path.
  }

  private getErrorMessage(errorData: Any): string | undefined {
    if (!errorData || typeof errorData !== "object") return undefined;
    if (typeof errorData.error === "string") return errorData.error;
    if (typeof errorData.error?.message === "string") return errorData.error.message;
    if (typeof errorData.message === "string") return errorData.message;
    return undefined;
  }

  /**
   * Messages for a model that cannot take native tools: tool history replayed
   * as text and the tool protocol appended to the last leading system message,
   * since many local chat templates accept only one system message.
   */
  private buildTextToolProtocolMessages(
    request: LLMRequest,
    supportsImages: boolean,
  ): ReturnType<typeof toOpenAICompatibleMessages> {
    const messages = toOpenAICompatibleMessages(
      toTextToolProtocolMessages(request.messages),
      request.system,
      { supportsImages, systemBlocks: request.systemBlocks },
    );
    const instructions = withTextToolProtocolInstructions("", request.tools, request.toolChoice);
    if (!instructions) return messages;
    let lastSystem = -1;
    while (messages[lastSystem + 1]?.role === "system") lastSystem += 1;
    if (lastSystem < 0) {
      return [{ role: "system", content: instructions }, ...messages];
    }
    const target = messages[lastSystem];
    messages[lastSystem] = { ...target, content: `${target.content}\n\n${instructions}` };
    return messages;
  }

  async createMessage(request: LLMRequest): Promise<LLMResponse> {
    const model = request.model || this.defaultModel;
    if (this.usesVertexResponses(model)) {
      const { OpenAIProvider } = await import("./openai-provider");
      this.vertexResponsesProvider ??= new OpenAIProvider({
        type: "openai",
        model,
        openaiApiKey: this.apiKey,
        openaiBaseUrl: this.normalizedBaseUrl,
        openaiResponsesApi: true,
      });
      return this.vertexResponsesProvider.createMessage({ ...request, model });
    }
    return withProviderSafeToolNames(request, OPENAI_TOOL_NAME_MAX_LENGTH, (safeRequest) =>
      this.createMessageWithSafeToolNames(safeRequest),
    );
  }

  private async createMessageWithSafeToolNames(request: LLMRequest): Promise<LLMResponse> {
    const offeredTools = request.tools && request.tools.length > 0 ? request.tools : undefined;

    const deadline = createRequestDeadline(
      request.signal,
      this.isAtomicChatProvider()
        ? (this.requestTimeoutMs ?? ATOMIC_CHAT_DEFAULT_REQUEST_TIMEOUT_MS)
        : this.requestTimeoutMs,
    );

    try {
      const model = await this.resolveModelForRequest(
        request.model || this.defaultModel,
        deadline.signal,
      );
      const isNeon = isGeminiNeonModel(model);
      const isVertexNeon = this.type === "google-vertex" && isNeon;
      const isQwenCloudMax = this.type === "qwencloud" && isQwen4MaxModel(model);
      const effort = request.reasoningEffort;
      const supportsImages = getProviderImageCaps(this.type, model).supportsImages;
      const replaysReasoningContent =
        isQwenCloudMax || request.replayReasoning === true || this.replaysReasoningContent(model);
      const toolSupportKey = nativeToolSupportKey(this.type, this.normalizedBaseUrl, model);
      const useTextProtocol =
        this.textToolCallFallback && areNativeToolsUnsupported(toolSupportKey);
      const messages = useTextProtocol
        ? this.buildTextToolProtocolMessages(request, supportsImages)
        : toOpenAICompatibleMessages(request.messages, request.system, {
            supportsImages,
            systemBlocks: request.systemBlocks,
            replayVertexThoughtSignatures: isVertexNeon,
            ...(replaysReasoningContent ? { replayReasoningContentForModel: model } : {}),
          });
      const tools =
        request.tools && !useTextProtocol
          ? toOpenAICompatibleTools(request.tools, this.getToolOptions(model))
          : undefined;
      const outputTokenField = this.getOutputTokenField(model);
      const maxOutputTokens = isNeon
        ? Math.min(request.maxTokens, GEMINI_NEON_MODEL.maxOutputTokens)
        : this.getMaxOutputTokens(model, request.maxTokens);
      console.log(`[${this.providerName}] Calling API with model: ${model}`);

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...this.extraHeaders,
      };
      this.addAuthHeaders(headers);

      const response = await (this.chatFetch ?? fetch)(this.chatCompletionsUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages,
          [outputTokenField]: maxOutputTokens,
          ...(this.isAtomicChatProvider() ? { stream: false } : {}),
          ...(isGpt63Astra(model) && effort
            ? { reasoning_effort: effort === "none" ? "low" : effort === "ultra" ? "max" : effort }
            : {}),
          ...(isQwenCloudMax && effort === "none" ? { enable_thinking: false } : {}),
          ...(isQwenCloudMax && effort && effort !== "none"
            ? { reasoning_effort: effort === "ultra" || effort === "max" ? "xhigh" : effort }
            : {}),
          // The task named this effort, so it goes out as written.
          ...(request.sendReasoningEffort && effort && !isGpt63Astra(model) && !isQwenCloudMax
            ? { reasoning_effort: effort }
            : {}),
          ...(tools && tools.length > 0
            ? {
                tools,
                tool_choice: request.toolChoice || "auto",
              }
            : {}),
          ...this.getToolRequestExtras(model, tools),
          ...(this.chatTemplateOptions ? { chat_template_kwargs: this.chatTemplateOptions } : {}),
          ...buildOpenAIPromptCacheFields(request.promptCache, request.model),
        }),
        ...(deadline.signal ? { signal: deadline.signal } : {}),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throwIfProviderBlocked(errorData);
        const errorMessage = this.getErrorMessage(errorData);
        if (
          this.textToolCallFallback &&
          tools &&
          tools.length > 0 &&
          isNativeToolsUnsupportedError(response.status, errorMessage)
        ) {
          markNativeToolsUnsupported(toolSupportKey);
          recordTextToolProtocolActivation(this.type, model);
          throw new NativeToolsUnsupportedRetry();
        }
        if (this.isAtomicChatProvider()) {
          throw this.classifyAtomicHttpError(response.status, errorMessage);
        }
        const error = new Error(
          `${this.providerName} API error: ${response.status} ${response.statusText}` +
            (errorMessage ? ` - ${errorMessage}` : ""),
        ) as LLMProviderError;
        error.status = response.status;
        error.providerMessage = errorMessage || undefined;
        error.errorData = errorData;
        throw error;
      }

      let data: Any;
      try {
        data = (await response.json()) as Any;
      } catch (error) {
        if (this.isAtomicChatProvider()) {
          throw this.buildAtomicError(
            "invalid_response",
            `${this.providerName} returned invalid JSON.`,
            { cause: error },
          );
        }
        throw error;
      }

      const result = fromOpenAICompatibleResponse(data, {
        captureVertexThoughtSignatures: isVertexNeon,
      });
      if (result.stopReason === "refusal") return result;
      if (this.isAtomicChatProvider()) {
        const choice = data?.choices?.[0];
        if (!choice || !choice.message || typeof choice.message !== "object") {
          throw this.buildAtomicError(
            "invalid_response",
            `${this.providerName} returned no assistant message.`,
          );
        }
        const hasMessageContent =
          typeof choice.message.content === "string" ||
          (Array.isArray(choice.message.tool_calls) && choice.message.tool_calls.length > 0);
        if (!hasMessageContent) {
          throw this.buildAtomicError(
            "invalid_response",
            `${this.providerName} returned an empty assistant message.`,
          );
        }
        if (
          Array.isArray(choice.message.tool_calls) &&
          choice.message.tool_calls.some(
            (toolCall: Any) =>
              toolCall?.type !== "function" ||
              typeof toolCall?.id !== "string" ||
              typeof toolCall?.function?.name !== "string",
          )
        ) {
          throw this.buildAtomicError(
            "invalid_tool_call",
            `${this.providerName} returned an invalid tool call envelope.`,
          );
        }
        this.observeResponse(model, request, data);
      }

      if (replaysReasoningContent && result.stopReason !== "malformed") {
        const reasoning = reasoningFromChatCompletionMessage(data?.choices?.[0]?.message, model);
        if (reasoning.length > 0) result.reasoning = reasoning;
      }
      if (!this.textToolCallFallback || !offeredTools) return result;
      return applyTextToolCallFallback(result, request, {
        providerType: this.type,
        model,
        mode: useTextProtocol ? "text_protocol" : "native_tools",
      });
    } catch (error: Any) {
      throwIfProviderBlocked(error);
      if (error instanceof NativeToolsUnsupportedRetry) {
        // The model is now marked, so this request goes out once more with the
        // tools described in the prompt instead of the tools field.
        return await this.createMessageWithSafeToolNames(request);
      }
      if (
        request.promptCache &&
        isPromptCacheRequestUnsupportedError(
          error?.status,
          error?.providerMessage || error?.message,
        )
      ) {
        console.warn(
          `[${this.providerName}] Prompt cache controls rejected; retrying without cache controls`,
        );
        return await this.createMessageWithSafeToolNames({ ...request, promptCache: undefined });
      }

      if (error instanceof AtomicChatProviderError) {
        throw error;
      }

      if (error.name === "AbortError" || error.message?.includes("aborted")) {
        console.log(`[${this.providerName}] Request aborted`);
        if (this.isAtomicChatProvider()) {
          throw this.buildAtomicError(
            deadline.didTimeout() ? "timeout" : "cancelled",
            deadline.didTimeout()
              ? `${this.providerName} request timed out.`
              : `${this.providerName} request cancelled.`,
            { cause: error },
          );
        }
        throw new Error("Request cancelled");
      }

      if (this.isAtomicChatProvider()) {
        const code = error?.cause?.code || error?.code;
        const unreachable =
          code === "ECONNREFUSED" ||
          code === "ECONNRESET" ||
          code === "ENOTFOUND" ||
          code === "EAI_AGAIN" ||
          error?.message?.toLowerCase?.().includes("fetch failed");
        if (unreachable) {
          throw this.buildAtomicError(
            "unreachable",
            `${this.providerName} network is unreachable at its configured local endpoint.`,
            { cause: error },
          );
        }
        throw this.buildAtomicError(
          "invalid_response",
          error?.message || `${this.providerName} request failed.`,
          { cause: error },
        );
      }

      console.error(`[${this.providerName}] API error:`, {
        message: error.message,
        status: error.status,
      });
      throw error;
    } finally {
      deadline.cleanup();
    }
  }

  async testConnection(): Promise<{
    success: boolean;
    error?: string;
    status?: number;
    code?: string;
  }> {
    const deadline = createRequestDeadline(
      undefined,
      this.isAtomicChatProvider()
        ? (this.requestTimeoutMs ?? ATOMIC_CHAT_DEFAULT_REQUEST_TIMEOUT_MS)
        : this.requestTimeoutMs,
    );
    try {
      const model = await this.resolveModelForRequest(this.defaultModel, deadline.signal);
      const outputTokenField = this.getOutputTokenField(model);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...this.extraHeaders,
      };
      this.addAuthHeaders(headers);

      const responses = this.usesVertexResponses(model);
      const url = responses
        ? joinUrl(this.normalizedBaseUrl, "/responses")
        : this.chatCompletionsUrl;
      const response = await (this.diagnosticFetch ?? fetch)(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          [responses ? "input" : "messages"]: [{ role: "user", content: "Hi" }],
          [responses ? "max_output_tokens" : outputTokenField]:
            isGpt63Astra(model) || isGeminiNeonModel(model) || isQwen4MaxModel(model) ? 1_024 : 10,
          ...(this.type === "qwencloud" && isQwen4MaxModel(model)
            ? { enable_thinking: false }
            : {}),
          ...(this.isAtomicChatProvider() ? { stream: false } : {}),
        }),
        ...(deadline.signal ? { signal: deadline.signal } : {}),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (this.isAtomicChatProvider()) {
          throw this.classifyAtomicHttpError(response.status, this.getErrorMessage(errorData));
        }
        return {
          success: false,
          error:
            this.getErrorMessage(errorData) || `HTTP ${response.status}: ${response.statusText}`,
          status: response.status,
          code: (errorData as Any)?.error?.code,
        };
      }

      if (this.isAtomicChatProvider()) {
        let data: Any;
        try {
          data = await response.json();
        } catch {
          return { success: false, error: `${this.providerName} returned invalid JSON.` };
        }
        if (!data?.choices?.[0]?.message) {
          return { success: false, error: `${this.providerName} returned no assistant message.` };
        }
      }

      return { success: true };
    } catch (error: Any) {
      if (this.isAtomicChatProvider() && error instanceof AtomicChatProviderError) {
        const messages: Partial<Record<AtomicChatErrorCode, string>> = {
          cancelled: `${this.providerName} connection was cancelled.`,
          timeout: `${this.providerName} connection timed out.`,
          unreachable: `${this.providerName} is unavailable at the configured endpoint.`,
          authentication: `${this.providerName} rejected the configured authentication.`,
          model_unavailable: `${this.providerName} did not report a usable model.`,
          temporarily_busy: `${this.providerName} is temporarily busy.`,
          context_limit: `${this.providerName} rejected the connection probe because of a context limit.`,
          unsupported_parameter: `${this.providerName} rejected a connection probe parameter.`,
        };
        return {
          success: false,
          error: messages[error.code] || error.message,
        };
      }
      return {
        success: false,
        error:
          unreachableEndpointMessage(error, this.chatCompletionsUrl) ||
          error.message ||
          `Failed to connect to ${this.providerName} API`,
      };
    } finally {
      deadline.cleanup();
    }
  }

  async getAvailableModels(): Promise<Array<{ id: string; name: string }>> {
    const result = await this.getAvailableModelsDetailed();
    return result.models;
  }

  async getAvailableModelsDetailed(options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<AtomicChatModelDiscoveryResult> {
    const startedAt = Date.now();
    const deadline = createRequestDeadline(
      options?.signal,
      options?.timeoutMs ??
        (this.isAtomicChatProvider()
          ? (this.discoveryTimeoutMs ?? ATOMIC_CHAT_DEFAULT_DISCOVERY_TIMEOUT_MS)
          : this.discoveryTimeoutMs),
    );

    try {
      const headers: Record<string, string> = { ...this.extraHeaders };
      this.addAuthHeaders(headers);

      const response = await (this.diagnosticFetch ?? fetch)(this.modelsUrl, {
        headers,
        ...(deadline.signal ? { signal: deadline.signal } : {}),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = this.getErrorMessage(errorData) || `HTTP ${response.status}`;
        if (this.isAtomicChatProvider() || this.type === "omlx" || this.type === "rapid-mlx") {
          const status: AtomicChatDiscoveryStatus =
            response.status === 401 || response.status === 403
              ? "authentication_rejected"
              : response.status === 408 || response.status === 504
                ? "timeout"
                : "unreachable";
          return {
            status,
            models: [],
            durationMs: Date.now() - startedAt,
            error: errorMessage,
          };
        }
        return {
          status: "unreachable",
          models: [],
          durationMs: Date.now() - startedAt,
          error: errorMessage,
        };
      }

      let data: Any;
      try {
        data = (await response.json()) as Any;
      } catch {
        return {
          status: "invalid_response",
          models: [],
          durationMs: Date.now() - startedAt,
          error: "Model discovery returned invalid JSON.",
        };
      }

      if (!Array.isArray(data?.data)) {
        return {
          status: "invalid_response",
          models: [],
          durationMs: Date.now() - startedAt,
          error: "Model discovery response did not contain a data array.",
        };
      }

      const models = data.data
        .filter((model: Any) => typeof model?.id === "string" && model.id.trim().length > 0)
        .map((model: Any) => ({
          id: model.id.trim(),
          name: model.id.trim(),
        }));
      return {
        status: models.length > 0 ? "success" : "valid_empty",
        models,
        durationMs: Date.now() - startedAt,
        ...(models.length === 0 ? { error: "No loaded models were reported." } : {}),
      };
    } catch (error: Any) {
      if (this.isAtomicChatProvider() || this.type === "omlx" || this.type === "rapid-mlx") {
        const status: AtomicChatDiscoveryStatus =
          error instanceof AtomicChatProviderError && error.code === "cancelled"
            ? "cancelled"
            : options?.signal?.aborted && !deadline.didTimeout()
              ? "cancelled"
              : deadline.didTimeout() || error?.name === "AbortError"
                ? "timeout"
                : "unreachable";
        return {
          status,
          models: [],
          durationMs: Date.now() - startedAt,
          error:
            error instanceof AtomicChatProviderError
              ? error.message
              : error?.message || `Failed to fetch models from ${this.providerName}.`,
        };
      }

      // ECONNREFUSED means the local server simply isn't running yet — not an error worth logging loudly
      const isOffline = error?.cause?.code === "ECONNREFUSED" || error?.code === "ECONNREFUSED";
      if (!isOffline) console.error(`[${this.providerName}] Failed to fetch models:`, error);
      return {
        status: "unreachable",
        models: [],
        durationMs: Date.now() - startedAt,
        error:
          unreachableEndpointMessage(error, this.modelsUrl) ||
          error?.message ||
          `Failed to fetch models from ${this.providerName}.`,
      };
    } finally {
      deadline.cleanup();
    }
  }
}
