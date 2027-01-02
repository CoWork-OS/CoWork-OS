import { throwIfProviderBlocked } from "./provider-error-classifier";
import type { ProviderDiagnosticFetch } from "./provider-diagnostic-fetch";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { normalizeResponseToolMetadata } from "./response-tool-metadata";
import {
  LLMProvider,
  LLMProviderConfig,
  LLMProviderType,
  LLMRequest,
  LLMResponse,
  MODELS,
  GEMINI_MODELS,
  OPENROUTER_MODELS,
  OLLAMA_MODELS,
  GROQ_MODELS,
  XAI_MODELS,
  KIMI_MODELS,
  DEEPSEEK_MODELS,
  ModelKey,
  DEFAULT_MODEL,
  DEFAULT_PI_MODEL,
  normalizeAnthropicModelId,
  normalizeAnthropicModelKey,
  isRetiredAnthropicModelReference,
} from "./types";
import { AnthropicProvider } from "./anthropic-provider";
import { createAnthropicClient } from "./sdk-loaders";
import {
  ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED,
  AnthropicSubscriptionTokenError,
  assertNotAnthropicSubscriptionToken,
  hasAnthropicSubscriptionToken,
  isAnthropicSubscriptionToken,
  removeAnthropicSubscriptionTokens,
} from "../../../shared/anthropic-subscription-token";
import { BedrockProvider } from "./bedrock-provider";
import { OllamaProvider } from "./ollama-provider";
import { GeminiProvider } from "./gemini-provider";
import {
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_PARETO_CODE_MODEL,
  OpenRouterProvider,
} from "./openrouter-provider";
import { getOpenRouterAttributionHeaders } from "./openrouter-attribution";
import { getClientIdentityHeaders } from "./client-identity";
import { CHATGPT_SUBSCRIPTION_MODEL_IDS, OpenAIProvider } from "./openai-provider";
import { getOpenAISiwcClientId } from "./openai-siwc-oauth";
import { AzureOpenAIProvider } from "./azure-openai-provider";
import { AzureAnthropicProvider } from "./azure-anthropic-provider";
import { GroqProvider } from "./groq-provider";
import { XAIProvider } from "./xai-provider";
import { KimiProvider } from "./kimi-provider";
import { DeepSeekProvider } from "./deepseek-provider";
import { PiProvider } from "./pi-provider";
import { AnthropicCompatibleProvider } from "./anthropic-compatible-provider";
import {
  OpenAICompatibleProvider,
  type AtomicChatModelDiscoveryResult,
} from "./openai-compatible-provider";
import { AtomicChatProvider } from "./atomic-chat-provider";
import { OpenCodeProvider } from "./opencode-go-provider";
import { MoaProvider, type ResolvedMoaSlot } from "./moa-provider";
import { GitHubCopilotProvider } from "./github-copilot-provider";
import { isOpenCodeBaseUrl } from "./opencode-go-routing";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import {
  currentGroqModel,
  getRetiredGroqModel,
  GROQ_DEFAULT_MODEL,
  GROQ_ENTERPRISE_ONLY_LABEL,
} from "../../../shared/groq-models";
import { getDiscontinuedKimiModel, KIMI_DEFAULT_MODEL } from "../../../shared/kimi-models";
import {
  CUSTOM_PROVIDER_CATALOG,
  CUSTOM_PROVIDER_MAP,
  CUSTOM_PROVIDER_IDS,
  CLAUDE_5_6_MODELS,
  FABLE_5_2_MODEL,
  GEMINI_DEFAULT_MODEL,
  GEMINI_NEON_MODEL,
  isGeminiNeonModel,
  getBundledModelInfo,
  QWEN4_MAX_MODEL,
  GPT_6_FIXED_EFFORT_MODELS,
  GPT_6_3_ASTRA_MODEL,
  isGpt6FixedEffortModel,
  isGpt63Astra,
  KIMI_CODE_CHINA_BASE_URL,
  OPENROUTER_FREE_MODEL_ID,
  type ProviderCatalogEntry,
} from "../../../shared/llm-provider-catalog";
import { withLlmModelSelectionMetadata } from "../../../shared/llm-model-selection";
import { taskModelOptionsFor } from "../../../shared/task-model-options";
import { resolveModelPreferenceToModelKey } from "../../../shared/agent-preferences";
import type {
  AgentConfig,
  AzureReasoningEffort,
  CustomProviderConfig,
  LLMReasoningEffort,
  OpenAIReasoningEffort,
  LlmProfile,
  LLMProviderFallbackConfig,
  JevSettingsData,
  LLMSettingsData,
  MoaModelSlot,
  MoaPreset,
  PromptCachingSettings,
} from "../../../shared/types";
import { getUserDataDir } from "../../utils/user-data-dir";
import { getSafeStorage } from "../../utils/safe-storage";
import { createLogger } from "../../utils/logger";
import { ModelCapabilityRegistry } from "./ModelCapabilityRegistry";
import { recommendChatGPTModelForPlan } from "../../../shared/chatgpt-plan";
import { normalizePromptCachingSettings } from "./prompt-cache";
import { wrapProviderWithLocalInferenceAdmission } from "./local-inference-admission";
import {
  providerConfigHasSecretReferences,
  wrapProviderWithSecretReferences,
} from "./secret-reference-provider";
import { resolveSecretValue } from "../../security/secret-references/resolver";
import { isLocalInferenceProvider } from "../runtime/local-model-execution-profile";
import { localModels } from "../../local-models";
import { LocalModelProvider } from "../../local-models/provider";
import { PROVIDER_DEFAULT_BASE_URLS, resolveEndpointCredential } from "./credential-binding";

const LEGACY_SETTINGS_FILE = "llm-settings.json";
const MASKED_VALUE = "***configured***";
const ENCRYPTED_PREFIX = "encrypted:";
let llmCallLogCounter = 0;
const observedModelMaxTokens = new Map<string, number>();
// Routing aliases can choose a different upstream model even with identical settings.
const dynamicOutputLimitModels = new Set([
  OPENROUTER_PARETO_CODE_MODEL,
  OPENROUTER_FREE_MODEL_ID,
  "openrouter/auto",
  "openrouter/auto-code",
  "openrouter/auto-beta",
  "openrouter/fusion",
]);
const logger = createLogger("LLMProviderFactory");
const OPENAI_OAUTH_DEFAULT_MODEL = "gpt-6-astra";

export interface OpenRouterImageModel {
  id: string;
  name: string;
  description: string;
  supported_parameters: Record<string, Any>;
}
const OPENAI_OAUTH_SUPPORTED_MODELS = new Set<string>(CHATGPT_SUBSCRIPTION_MODEL_IDS);
const CUSTOM_PROVIDER_ALIASES: Partial<Record<LLMProviderType, LLMProviderType>> = {
  "kimi-coding": "kimi-code",
};

function safeContentLength(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (value == null) return 0;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

function normalizeOpenAIModelForAuth(
  model: string | undefined,
  authMethod?: "api_key" | "oauth",
  chatgptPlanType?: string,
): string | undefined {
  const normalized = normalizeModelKey(model);
  if (authMethod !== "oauth") return normalized || undefined;
  const planDefault = chatgptPlanType
    ? recommendChatGPTModelForPlan(chatgptPlanType)
    : OPENAI_OAUTH_DEFAULT_MODEL;
  if (!normalized) return planDefault;
  return OPENAI_OAUTH_SUPPORTED_MODELS.has(normalized) ? normalized : planDefault;
}

type OpenAIAuthSettings = {
  apiKey?: string;
  accessToken?: string;
  refreshToken?: string;
  authMethod?: "api_key" | "oauth";
};

/** Provider routes billed by flat subscription, not per token. */
const SUBSCRIPTION_PROVIDER_TYPES = new Set([
  "xai-oauth",
  "github-copilot",
  "kimi-code",
  "kimi-coding",
  "qwen-portal",
  "minimax-portal",
]);

/**
 * Provider routes CoWork no longer offers. Both took a Google OAuth access token issued
 * to Gemini CLI or Antigravity; Google's terms forbid reusing those sign-ins in other
 * apps and it has suspended accounts that did. Saved settings are migrated off them.
 */
export const RETIRED_PROVIDER_TYPES: Record<string, string> = {
  "google-antigravity":
    "Google Antigravity sign-ins may only be used in Antigravity. Use Google Gemini (API key) or Google Vertex instead.",
  "google-gemini-cli":
    "Gemini CLI sign-ins may only be used in Gemini CLI. Use Google Gemini (API key) or Google Vertex instead.",
};

function resolveOpenAIAuthMethod(settings?: OpenAIAuthSettings): "api_key" | "oauth" {
  if (settings?.authMethod === "oauth") return "oauth";
  if (settings?.authMethod === "api_key") return "api_key";
  // Older saved settings did not persist authMethod. Infer the route only
  // when a complete OAuth pair exists and no API key was selected.
  const hasApiKey = Boolean(settings?.apiKey?.trim());
  const hasOAuthTokens = Boolean(settings?.accessToken?.trim() && settings?.refreshToken?.trim());
  if (hasOAuthTokens && !hasApiKey) return "oauth";
  return "api_key";
}

function summarizeLLMRequest(request: LLMRequest): Record<string, unknown> {
  const messages = Array.isArray(request.messages) ? request.messages : [];
  let userMessages = 0;
  let assistantMessages = 0;
  let textBlocks = 0;
  let textChars = 0;
  let toolUseBlocks = 0;
  let toolResultBlocks = 0;
  let toolResultChars = 0;
  let toolResultErrors = 0;

  for (const message of messages) {
    if (message?.role === "user") userMessages++;
    else if (message?.role === "assistant") assistantMessages++;

    const content: Any = (message as Any)?.content;
    if (typeof content === "string") {
      textBlocks++;
      textChars += content.length;
      continue;
    }

    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const type = (block as Any).type;
      if (type === "text") {
        const text = (block as Any).text;
        if (typeof text === "string") {
          textBlocks++;
          textChars += text.length;
        }
      } else if (type === "tool_use") {
        toolUseBlocks++;
      } else if (type === "tool_result") {
        toolResultBlocks++;
        toolResultChars += safeContentLength((block as Any).content);
        if ((block as Any).is_error) toolResultErrors++;
      }
    }
  }

  return {
    model: request.model,
    maxTokens: request.maxTokens,
    toolsOffered: request.tools?.length || 0,
    toolChoice: request.toolChoice || (request.tools?.length ? "auto" : undefined),
    messages: messages.length,
    userMessages,
    assistantMessages,
    textBlocks,
    textChars,
    toolUseBlocks,
    toolResultBlocks,
    toolResultChars,
    toolResultErrors,
    systemChars: typeof request.system === "string" ? request.system.length : 0,
    signalAborted: request.signal?.aborted === true,
  };
}

function summarizeLLMResponse(response: LLMResponse): Record<string, unknown> {
  const content = Array.isArray(response?.content) ? response.content : [];
  let textBlocks = 0;
  let textChars = 0;
  let toolUseBlocks = 0;

  for (const block of content as Any[]) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      textBlocks++;
      textChars += block.text.length;
    } else if (block.type === "tool_use") {
      toolUseBlocks++;
    }
  }

  const inputTokens = response?.usage?.inputTokens ?? null;
  const outputTokens = response?.usage?.outputTokens ?? null;
  const totalTokens =
    inputTokens != null && outputTokens != null ? inputTokens + outputTokens : null;
  // Prompt-cache telemetry: input tokens served from the provider cache (part of inputTokens).
  const cachedTokens = response?.usage ? (response.usage.cachedTokens ?? 0) : null;
  const cacheWriteTokens = response?.usage?.cacheWriteTokens;

  return {
    stopReason: response?.stopReason,
    contentBlocks: content.length,
    textBlocks,
    textChars,
    toolUseBlocks,
    inputTokens,
    cachedTokens,
    ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
    outputTokens,
    totalTokens,
  };
}

/** A limit confirmed by a retry is specific to the serving route and requested model. */
function outputLimitRoute(config: LLMProviderConfig): string {
  const routes: Partial<Record<LLMProviderType, unknown[]>> = {
    azure: [config.azureEndpoint, config.azureDeployment, config.azureApiVersion],
    "azure-anthropic": [
      config.azureAnthropicEndpoint,
      config.azureAnthropicDeployment,
      config.azureAnthropicApiVersion,
    ],
    bedrock: [config.awsRegion || "us-east-1", config.awsProfile],
    openai: [config.openaiBaseUrl, Boolean(config.openaiAccessToken), config.openaiSiwcClientId],
    "openai-compatible": [config.openaiCompatibleBaseUrl],
    ollama: [config.ollamaBaseUrl || PROVIDER_DEFAULT_BASE_URLS.ollama],
    openrouter: [config.openrouterBaseUrl || PROVIDER_DEFAULT_BASE_URLS.openrouter],
    deepseek: [config.deepseekBaseUrl || PROVIDER_DEFAULT_BASE_URLS.deepseek],
    groq: [config.groqBaseUrl || PROVIDER_DEFAULT_BASE_URLS.groq],
    xai: [config.xaiBaseUrl || PROVIDER_DEFAULT_BASE_URLS.xai],
    "xai-oauth": [config.xaiBaseUrl || PROVIDER_DEFAULT_BASE_URLS.xai],
    kimi: [config.kimiBaseUrl || PROVIDER_DEFAULT_BASE_URLS.kimi],
    pi: [config.piProvider],
  };
  const route = routes[config.type] ?? [
    config.providerBaseUrl || getCustomProviderEntry(config.type)?.baseUrl,
  ];
  return createHash("sha256")
    .update(JSON.stringify([config.type, ...route]))
    .digest("hex");
}

function parseMaxTokensLimitFromError(error: Any): number | null {
  const status = error?.status ?? error?.$metadata?.httpStatusCode;
  if (status != null && status !== 400 && status !== 422) return null;
  const sdkError = error?.cause ?? error;
  const detail = error?.errorData?.error ?? sdkError?.error?.error ?? sdkError?.error;
  const parameter = detail?.param ?? sdkError?.param;
  if (
    parameter &&
    !/^(?:inferenceConfig\.)?max_?(?:(?:completion|output)_?)?tokens$/i.test(parameter)
  ) {
    return null;
  }

  const message = String(detail?.message ?? error?.providerMessage ?? error?.message ?? "").trim();
  if (
    detail?.code === "context_length_exceeded" ||
    /\b(?:remaining (?:context|tokens)|(?:input|prompt) (?:length|tokens)|context (?:window|length|limit|size|budget))\b/i.test(
      message,
    )
  )
    return null;
  // Match a request-level field or the exact Bedrock Converse path. Arbitrary
  // tool schemas can contain fields with the same name.
  const fieldMessage = message.replace(
    /^(?:\d+ validation errors? detected:\s*)?value ['"][^'"]+['"] at ['"](?=inferenceConfig\.maxTokens['"])/i,
    "",
  );
  const named =
    /^(?:invalid (?:value for |parameter:\s*)?)?['"`]?(?:inferenceConfig\.)?max_?(?:(?:completion|output)_?)?tokens\b/i.exec(
      fieldMessage,
    );
  // OpenAI may state the model's completion limit without naming the field.
  const explicit =
    named || parameter || /^(?:(?:this|the) )?model supports\b/i.test(message)
      ? message.match(
          /\bmodel supports at most\s+([\d,]+)\s+(?:completion|output) tokens(?:, whereas you provided [\d,]+)?[.!]?$/i,
        )
      : null;
  const tail = named ? fieldMessage.slice(named[0].length) : parameter ? message : "";
  // Only accept a comparison attached to this field, not a second validation
  // error elsewhere in the message or the available space left in this prompt.
  const fieldValue = tail.replace(/^[\s'":]*/, "");
  // Anthropic prints the rejected value on the left of the inequality.
  const exceeded = fieldValue.match(
    /^[\d,]+\s*>\s*([\d,]+)(?:, which is the maximum allowed number of (?:output|completion) tokens(?: for [\w./:-]+)?)?[.!]?$/i,
  );
  const constraint = fieldValue
    .replace(/^(?:value\s*)?(?:\([\d,]+\)|[\d,]+)\s*/i, "")
    .replace(/^failed to satisfy constraint:\s*member\s+/i, "")
    .replace(/^(?:must|should)\s+(?:be|have (?:a )?value)\s+/i, "");
  const comparison = constraint.match(
    /^(less than or equal to|less than|lower than|at most|cannot (?:exceed|be greater than)|<=|<|exceeds? (?:the )?(?:maximum(?: of)?|model limit of))\s*([\d,]+)(?:\s+for (?:this|the) model)?[.!]?$/i,
  );
  const digits = explicit?.[1] ?? exceeded?.[1] ?? comparison?.[2];
  if (!digits) return null;
  const exclusive = comparison && !explicit && /^(?:less than|lower than|<)$/i.test(comparison[1]);
  const limit = Number(digits.replace(/,/g, "")) - (exclusive ? 1 : 0);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : null;
}

function wrapProviderForInference(adapter: LLMProvider, config: LLMProviderConfig): LLMProvider {
  const taskEffort = config.modelOptions?.reasoningEffort;
  const defaultEffort =
    taskEffort ||
    adapter instanceof BedrockProvider ||
    adapter instanceof OpenRouterProvider ||
    adapter instanceof PiProvider ||
    adapter instanceof OpenCodeProvider ||
    isGpt63Astra(config.model)
      ? config.reasoningEffort
      : undefined;
  const taskRequestFields: Pick<LLMRequest, "sendReasoningEffort" | "replayReasoning"> = {
    ...(taskEffort ? { sendReasoningEffort: true } : {}),
    ...(config.modelOptions?.replayReasoning ? { replayReasoning: true } : {}),
  };
  const provider = wrapProviderWithLocalInferenceAdmission(
    adapter,
    resolveLocalInferenceResourceKey(config, resolveCustomProviderId(config.type)),
  );
  const route = outputLimitRoute(config);
  const alreadyWrapped = (provider as Any).__detailedLLMLoggingWrapped === true;
  if (alreadyWrapped) return provider;

  const outputLimitKey = (model: string) => {
    const modelBase = model.trim().toLowerCase().split(":", 1)[0];
    return model && config.type !== "moa" && !dynamicOutputLimitModels.has(modelBase)
      ? JSON.stringify([route, model])
      : null;
  };
  const boundedRequest = (request: LLMRequest, limit: number | undefined) => {
    if (limit === undefined || !Number.isFinite(request.maxTokens)) return request;
    return {
      ...request,
      outputTokenCap: Math.min(request.outputTokenCap ?? Infinity, limit),
      maxTokens: Math.min(request.maxTokens, limit),
    };
  };

  const wrapped: LLMProvider = {
    type: provider.type,
    getOutputBudgetSettings(modelId) {
      const key = outputLimitKey(modelId || config.model);
      return {
        endpointMaxOutputTokens: key ? observedModelMaxTokens.get(key) : undefined,
        reasoningEffort: defaultEffort,
      };
    },
    async createMessage(originalRequest: LLMRequest): Promise<LLMResponse> {
      const request = {
        ...originalRequest,
        ...(defaultEffort && originalRequest.reasoningEffort === undefined
          ? { reasoningEffort: defaultEffort }
          : {}),
        ...taskRequestFields,
      };
      const callId = ++llmCallLogCounter;
      const startedAt = Date.now();
      const model = request.model || config.model;
      // MoA delegates recovery to the concrete slot provider. Retrying the
      // preset here would repeat the entire reference/aggregator workflow.
      const singleRequest = Boolean(model) && config.type !== "moa";
      const limitKey = outputLimitKey(model);
      const observedLimit = limitKey ? observedModelMaxTokens.get(limitKey) : undefined;
      const effectiveRequest = boundedRequest(request, observedLimit);
      // Tag side-channel calls (no tools, very short system, small maxTokens) to avoid
      // confusing them with main agentic loop calls in the logs.
      const isSideCall =
        !effectiveRequest.tools?.length &&
        effectiveRequest.maxTokens <= 200 &&
        (typeof effectiveRequest.system === "string" ? effectiveRequest.system.length : 0) < 120;
      const tag = isSideCall ? " [side]" : "";
      console.log(
        `[LLM:${provider.type}] #${callId}${tag} start`,
        summarizeLLMRequest(effectiveRequest),
      );
      if (effectiveRequest.maxTokens !== request.maxTokens) {
        console.log(`[LLM:${provider.type}] #${callId} using observed model token limit`, {
          model: effectiveRequest.model,
          observedLimit,
          requestedMaxTokens: request.maxTokens,
          adjustedMaxTokens: effectiveRequest.maxTokens,
        });
      }

      // Tag requests so downstream provider logs can correlate with this call ID.
      effectiveRequest._callId = callId;

      try {
        const response = normalizeResponseToolMetadata(
          await provider.createMessage(effectiveRequest),
        );
        console.log(
          `[LLM:${provider.type}] #${callId}${tag} success in ${Date.now() - startedAt}ms`,
          summarizeLLMResponse(response),
        );
        return response;
      } catch (error: Any) {
        throwIfProviderBlocked(error);
        let effectiveError = error;
        const retryMaxTokens = singleRequest ? parseMaxTokensLimitFromError(error) : null;
        if (
          retryMaxTokens &&
          Number.isFinite(effectiveRequest.maxTokens) &&
          effectiveRequest.maxTokens > retryMaxTokens
        ) {
          console.warn(`[LLM:${provider.type}] #${callId} retrying with provider token cap`, {
            model,
            previousMaxTokens: effectiveRequest.maxTokens,
            retryMaxTokens,
          });
          try {
            const response = normalizeResponseToolMetadata(
              await provider.createMessage(boundedRequest(effectiveRequest, retryMaxTokens)),
            );
            if (limitKey) {
              const priorLimit = observedModelMaxTokens.get(limitKey) ?? Infinity;
              observedModelMaxTokens.set(limitKey, Math.min(priorLimit, retryMaxTokens));
            }
            console.log(
              `[LLM:${provider.type}] #${callId} success in ${Date.now() - startedAt}ms`,
              {
                ...summarizeLLMResponse(response),
                retriedWithMaxTokens: retryMaxTokens,
                ...(limitKey ? { learnedModelLimit: observedModelMaxTokens.get(limitKey) } : {}),
              },
            );
            return response;
          } catch (retryError: Any) {
            throwIfProviderBlocked(retryError);
            effectiveError = retryError;
          }
        }

        const message = String(effectiveError?.message || "");
        const lower = message.toLowerCase();
        const cancelled =
          effectiveError?.name === "AbortError" ||
          lower.includes("aborted") ||
          lower.includes("cancel");
        console.error(
          `[LLM:${provider.type}] #${callId}${tag} ${cancelled ? "cancelled" : "error"} in ${Date.now() - startedAt}ms`,
          {
            name: effectiveError?.name,
            message,
            status: effectiveError?.status || effectiveError?.$metadata?.httpStatusCode,
            requestId: effectiveError?.$metadata?.requestId,
          },
        );
        throw effectiveError;
      }
    },
    async testConnection(): Promise<{ success: boolean; error?: string }> {
      return provider.testConnection();
    },
  };

  (wrapped as Any).__detailedLLMLoggingWrapped = true;
  return wrapped;
}

function resolveCustomProviderId(providerType: LLMProviderType): LLMProviderType {
  return CUSTOM_PROVIDER_ALIASES[providerType] || providerType;
}

function getCustomProviderEntry(providerType: LLMProviderType): ProviderCatalogEntry | undefined {
  return CUSTOM_PROVIDER_MAP.get(resolveCustomProviderId(providerType));
}

function resolveLocalInferenceResourceKey(
  config: LLMProviderConfig,
  providerType: LLMProviderType,
): string | undefined {
  const entry = getCustomProviderEntry(providerType);
  const baseUrl =
    config.ollamaBaseUrl ||
    config.providerBaseUrl ||
    config.openaiCompatibleBaseUrl ||
    entry?.baseUrl ||
    (providerType === "ollama" ? "http://localhost:11434" : undefined) ||
    (providerType === "openai-compatible" ? "http://localhost:1234/v1" : undefined);
  if (!isLocalInferenceProvider(providerType, baseUrl)) return undefined;
  return `${providerType}:${String(baseUrl || "")
    .trim()
    .replace(/\/+$/, "")}`;
}

function getKnownCustomProviderModels(entry: ProviderCatalogEntry): CachedModelInfo[] {
  return (entry.knownModels || []).map(
    (key) =>
      getBundledModelInfo(key) || {
        key,
        displayName: key,
        description: entry.description || `${entry.name} model`,
      },
  );
}

function mergeCustomProviderModels(
  entry: ProviderCatalogEntry,
  ...modelGroups: Array<CachedModelInfo[] | undefined>
): CachedModelInfo[] {
  const merged: CachedModelInfo[] = [];
  const seen = new Set<string>();

  for (const group of modelGroups) {
    for (const model of group || []) {
      const key = model.key?.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push({
        ...model,
        displayName: model.displayName || key,
        description: model.description || entry.description || `${entry.name} model`,
      });
    }
  }

  return merged;
}

function getCustomProviderConfig(
  customProviders: Record<string, CustomProviderConfig> | undefined,
  providerType: LLMProviderType,
): CustomProviderConfig | undefined {
  if (!customProviders) return undefined;
  const resolved = resolveCustomProviderId(providerType);
  const resolvedConfig = customProviders[resolved];
  if (resolvedConfig) {
    return resolvedConfig;
  }
  const fallbackConfig = customProviders[providerType];
  if (fallbackConfig && resolved !== providerType) {
    console.log(
      `[LLMProviderFactory] Custom provider config not found for "${resolved}", falling back to "${providerType}".`,
    );
  }
  return fallbackConfig;
}

function normalizeModelKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function isCustomProviderConfigured(
  entry: ProviderCatalogEntry,
  config?: CustomProviderConfig,
): boolean {
  if (!config) return false;
  const hasApiKey = !!config.apiKey?.trim();
  const hasBaseUrl = !!config.baseUrl?.trim() || !!entry.baseUrl;
  const hasUserConfig = hasApiKey || !!config.baseUrl?.trim() || !!config.model?.trim();

  if (!hasUserConfig) return false;

  if (entry.apiKeyOptional) {
    return entry.requiresBaseUrl ? hasBaseUrl : hasApiKey || hasBaseUrl;
  }

  return entry.requiresBaseUrl ? hasApiKey && hasBaseUrl : hasApiKey;
}

function createCustomProvider(
  config: LLMProviderConfig,
  entry: ProviderCatalogEntry,
  resolvedType: LLMProviderType,
): LLMProvider {
  if (resolvedType === "github-copilot") {
    return new GitHubCopilotProvider(config);
  }

  const apiKey = config.providerApiKey || "";
  const baseUrl = config.providerBaseUrl || entry.baseUrl || "";

  if (entry.requiresBaseUrl && !baseUrl) {
    throw new Error(`${entry.name} base URL is required. Configure it in Settings.`);
  }

  if (!apiKey && !entry.apiKeyOptional) {
    throw new Error(`${entry.name} API key is required. Configure it in Settings.`);
  }

  const model = config.model || entry.defaultModel;
  if (!model) {
    throw new Error(`${entry.name} model is required. Configure it in Settings.`);
  }

  if (resolvedType === "this-computer") {
    return new LocalModelProvider({
      diagnosticFetch: config.diagnosticFetch,
      model,
      use: (id, signal) => localModels().use(id, signal),
    });
  }

  if (resolvedType === "atomic-chat") {
    return new AtomicChatProvider({
      diagnosticFetch: config.diagnosticFetch,
      apiKey,
      baseUrl,
      defaultModel: model,
    });
  }

  if (
    (resolvedType === "opencode" || resolvedType === "opencode-go") &&
    isOpenCodeBaseUrl(baseUrl)
  ) {
    return new OpenCodeProvider({
      diagnosticFetch: config.diagnosticFetch,
      type: resolvedType,
      providerName: entry.name,
      apiKey,
      baseUrl,
      defaultModel: model,
    });
  }

  if (
    entry.compatibility === "openai" ||
    (resolvedType === "vercel-ai-gateway" && model === GPT_6_3_ASTRA_MODEL.gatewayId)
  ) {
    return new OpenAICompatibleProvider({
      diagnosticFetch: config.diagnosticFetch,
      type: resolvedType,
      providerName: entry.name,
      apiKey,
      baseUrl,
      defaultModel: model,
      extraHeaders: getClientIdentityHeaders(resolvedType),
    });
  }

  return new AnthropicCompatibleProvider({
    diagnosticFetch: config.diagnosticFetch,
    type: resolvedType,
    providerName: entry.name,
    apiKey,
    baseUrl,
    defaultModel: model,
  });
}

// ============ Legacy Encryption Functions (for migration only) ============
// These functions are only used to decrypt settings from legacy JSON files
// during migration to the encrypted database. New settings use full-object
// encryption via SecureSettingsRepository.

/**
 * @deprecated Used only for migration from legacy JSON files
 * Encrypt a secret using OS keychain via safeStorage
 */
function _encryptSecret(value?: string): string | undefined {
  if (!value || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (trimmed === MASKED_VALUE) return undefined;

  try {
    const safeStorage = getSafeStorage();
    if (safeStorage?.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(trimmed);
      return ENCRYPTED_PREFIX + encrypted.toString("base64");
    }
  } catch (error) {
    logger.warn("Failed to encrypt secret, storing masked:", error);
  }
  // Fallback to masked value if encryption fails
  return MASKED_VALUE;
}

/**
 * @deprecated Used only for migration from legacy JSON files
 * Decrypt a secret that was encrypted with safeStorage
 */
function decryptSecret(value?: string): string | undefined {
  if (!value) return undefined;
  if (value === MASKED_VALUE) return undefined;

  if (value.startsWith(ENCRYPTED_PREFIX)) {
    try {
      const safeStorage = getSafeStorage();
      const isAvailable = safeStorage?.isEncryptionAvailable?.() ?? false;
      if (isAvailable) {
        const encrypted = Buffer.from(value.slice(ENCRYPTED_PREFIX.length), "base64");
        const decrypted = safeStorage!.decryptString(encrypted);
        return decrypted;
      } else {
        logger.error(
          "[LLM Settings] safeStorage encryption not available - cannot decrypt secrets",
        );
        logger.error("[LLM Settings] You may need to re-enter your API credentials in Settings");
      }
    } catch (error: Any) {
      // This can happen after app updates when the code signature changes
      // The macOS Keychain ties encryption to the app's signature
      logger.error("[LLM Settings] Failed to decrypt secret - this can happen after app updates");
      logger.error("[LLM Settings] Error:", error.message || error);
      logger.error("[LLM Settings] Please re-enter your API credentials in Settings");
    }
  }

  // If not encrypted and not masked, return as-is (for backwards compatibility)
  if (value !== MASKED_VALUE && !value.startsWith(ENCRYPTED_PREFIX)) {
    logger.warn(
      "[LLM Settings] Loaded plaintext legacy secret. Re-save provider settings to migrate it.",
    );
    return value.trim() || undefined;
  }

  return undefined;
}

/**
 * Normalize a secret value, filtering out masked/encrypted values
 */
function normalizeSecret(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed === MASKED_VALUE || trimmed.startsWith(ENCRYPTED_PREFIX))
    return undefined;
  return trimmed;
}

function normalizeOptionalString(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeOptionalUnitInterval(value?: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value < 0 || value > 1) return undefined;
  return value;
}

function normalizeProviderConfig(config: LLMProviderConfig): LLMProviderConfig {
  return {
    ...config,
    model: config.model.trim(),
    anthropicApiKey: normalizeSecret(config.anthropicApiKey),
    awsRegion: normalizeOptionalString(config.awsRegion),
    awsAccessKeyId: normalizeSecret(config.awsAccessKeyId),
    awsSecretAccessKey: normalizeSecret(config.awsSecretAccessKey),
    awsSessionToken: normalizeSecret(config.awsSessionToken),
    awsProfile: normalizeOptionalString(config.awsProfile),
    ollamaBaseUrl: normalizeOptionalString(config.ollamaBaseUrl),
    ollamaApiKey: normalizeSecret(config.ollamaApiKey),
    geminiApiKey: normalizeSecret(config.geminiApiKey),
    openrouterApiKey: normalizeSecret(config.openrouterApiKey),
    openrouterBaseUrl: normalizeOptionalString(config.openrouterBaseUrl),
    openrouterParetoMinCodingScore: normalizeOptionalUnitInterval(
      config.openrouterParetoMinCodingScore,
    ),
    deepseekApiKey: normalizeSecret(config.deepseekApiKey),
    deepseekBaseUrl: normalizeOptionalString(config.deepseekBaseUrl),
    openaiApiKey: normalizeSecret(config.openaiApiKey),
    openaiAccessToken: normalizeSecret(config.openaiAccessToken),
    openaiRefreshToken: normalizeSecret(config.openaiRefreshToken),
    azureApiKey: normalizeSecret(config.azureApiKey),
    azureEndpoint: normalizeOptionalString(config.azureEndpoint),
    azureDeployment: normalizeOptionalString(config.azureDeployment),
    azureApiVersion: normalizeOptionalString(config.azureApiVersion),
    azureAnthropicApiKey: normalizeSecret(config.azureAnthropicApiKey),
    azureAnthropicEndpoint: normalizeOptionalString(config.azureAnthropicEndpoint),
    azureAnthropicDeployment: normalizeOptionalString(config.azureAnthropicDeployment),
    azureAnthropicApiVersion: normalizeOptionalString(config.azureAnthropicApiVersion),
    groqApiKey: normalizeSecret(config.groqApiKey),
    groqBaseUrl: normalizeOptionalString(config.groqBaseUrl),
    xaiApiKey: normalizeSecret(config.xaiApiKey),
    xaiAccessToken: normalizeSecret(config.xaiAccessToken),
    xaiRefreshToken: normalizeSecret(config.xaiRefreshToken),
    xaiTokenEndpoint: normalizeOptionalString(config.xaiTokenEndpoint),
    xaiBaseUrl: normalizeOptionalString(config.xaiBaseUrl),
    kimiApiKey: normalizeSecret(config.kimiApiKey),
    kimiBaseUrl: normalizeOptionalString(config.kimiBaseUrl),
    piProvider: normalizeOptionalString(config.piProvider),
    piApiKey: normalizeSecret(config.piApiKey),
    openaiCompatibleApiKey: normalizeSecret(config.openaiCompatibleApiKey),
    openaiCompatibleBaseUrl: normalizeOptionalString(config.openaiCompatibleBaseUrl),
    moaDefaultPreset: normalizeOptionalString(config.moaDefaultPreset),
    moaPresets: config.moaPresets,
    providerApiKey: normalizeSecret(config.providerApiKey),
    providerBaseUrl: normalizeOptionalString(config.providerBaseUrl),
  };
}

function resolveAnthropicCredential(anthropic?: LLMSettings["anthropic"]): string | undefined {
  const apiKey = normalizeSecret(anthropic?.apiKey);
  return isAnthropicSubscriptionToken(apiKey) ? undefined : apiKey;
}

/** The config field that holds a built-in provider's API key. */
function providerApiKeyField(type: LLMProviderType): keyof LLMProviderConfig {
  switch (type) {
    case "azure-anthropic":
      return "azureAnthropicApiKey";
    case "openai-compatible":
      return "openaiCompatibleApiKey";
    case "xai-oauth":
      return "xaiApiKey";
    default:
      return `${type}ApiKey` as keyof LLMProviderConfig;
  }
}

/** Reads a provider key (or its vault reference) and refuses a Claude subscription token. */
async function resolveProviderKey(value: string | undefined): Promise<string | undefined> {
  const resolved = await resolveSecretValue(value);
  assertNotAnthropicSubscriptionToken(resolved);
  return resolved;
}

/**
 * @deprecated Used only for migration from legacy JSON files
 * Decrypt all secrets in legacy settings
 */
function sanitizeSettings(settings: LLMSettings): LLMSettings {
  const sanitized: LLMSettings = { ...settings };

  // Decrypt secrets when loading from disk
  if (sanitized.anthropic) {
    sanitized.anthropic = {
      ...sanitized.anthropic,
      apiKey: decryptSecret(sanitized.anthropic.apiKey),
    };
  }

  if (sanitized.bedrock) {
    sanitized.bedrock = {
      ...sanitized.bedrock,
      secretAccessKey: decryptSecret(sanitized.bedrock.secretAccessKey),
    };
  }

  if (sanitized.ollama) {
    sanitized.ollama = {
      ...sanitized.ollama,
      apiKey: decryptSecret(sanitized.ollama.apiKey),
    };
  }

  if (sanitized.gemini) {
    sanitized.gemini = {
      ...sanitized.gemini,
      apiKey: decryptSecret(sanitized.gemini.apiKey),
    };
  }

  if (sanitized.openrouter) {
    sanitized.openrouter = {
      ...sanitized.openrouter,
      apiKey: decryptSecret(sanitized.openrouter.apiKey),
    };
  }

  if (sanitized.deepseek) {
    sanitized.deepseek = {
      ...sanitized.deepseek,
      apiKey: decryptSecret(sanitized.deepseek.apiKey),
    };
  }

  if (sanitized.openai) {
    const decryptedAccessToken = decryptSecret(sanitized.openai.accessToken);
    const decryptedRefreshToken = decryptSecret(sanitized.openai.refreshToken);

    // Log OAuth token status for debugging
    if (sanitized.openai.authMethod === "oauth") {
      logger.debug("[LLM Settings] Loading OpenAI OAuth settings:");
      logger.debug("[LLM Settings]   authMethod:", sanitized.openai.authMethod);
      logger.debug("[LLM Settings]   hasAccessToken:", !!sanitized.openai.accessToken);
      logger.debug("[LLM Settings]   decryptedAccessToken:", !!decryptedAccessToken);
      logger.debug("[LLM Settings]   hasRefreshToken:", !!sanitized.openai.refreshToken);
      logger.debug("[LLM Settings]   decryptedRefreshToken:", !!decryptedRefreshToken);
    }

    sanitized.openai = {
      ...sanitized.openai,
      apiKey: decryptSecret(sanitized.openai.apiKey),
      accessToken: decryptedAccessToken,
      refreshToken: decryptedRefreshToken,
    };
  }

  if (sanitized.azure) {
    sanitized.azure = {
      ...sanitized.azure,
      apiKey: decryptSecret(sanitized.azure.apiKey),
    };
  }

  if (sanitized.azureAnthropic) {
    sanitized.azureAnthropic = {
      ...sanitized.azureAnthropic,
      apiKey: decryptSecret(sanitized.azureAnthropic.apiKey),
    };
  }

  if (sanitized.groq) {
    sanitized.groq = {
      ...sanitized.groq,
      apiKey: decryptSecret(sanitized.groq.apiKey),
    };
  }

  if (sanitized.xai) {
    sanitized.xai = {
      ...sanitized.xai,
      apiKey: decryptSecret(sanitized.xai.apiKey),
      accessToken: decryptSecret(sanitized.xai.accessToken),
      refreshToken: decryptSecret(sanitized.xai.refreshToken),
      idToken: decryptSecret(sanitized.xai.idToken),
    };
  }

  if (sanitized.kimi) {
    sanitized.kimi = {
      ...sanitized.kimi,
      apiKey: decryptSecret(sanitized.kimi.apiKey),
    };
  }

  if (sanitized.pi) {
    sanitized.pi = {
      ...sanitized.pi,
      apiKey: decryptSecret(sanitized.pi.apiKey),
    };
  }

  if (sanitized.jev) {
    sanitized.jev = {
      ...sanitized.jev,
      typesafe: sanitized.jev.typesafe
        ? {
            ...sanitized.jev.typesafe,
            apiKey: decryptSecret(sanitized.jev.typesafe.apiKey),
          }
        : undefined,
      openrouter: sanitized.jev.openrouter
        ? {
            ...sanitized.jev.openrouter,
            apiKey: decryptSecret(sanitized.jev.openrouter.apiKey),
          }
        : undefined,
    };
  }

  if (sanitized.customProviders) {
    const normalized: Record<string, CustomProviderConfig> = {};
    for (const [key, value] of Object.entries(sanitized.customProviders)) {
      normalized[key] = {
        ...value,
        apiKey: decryptSecret(value.apiKey),
      };
    }
    sanitized.customProviders = normalized;
  }

  return sanitized;
}

/**
 * Cached model info for dynamic providers
 */
export interface CachedModelInfo {
  key: string;
  displayName: string;
  description: string;
  // Additional fields for provider-specific info
  contextLength?: number; // For OpenRouter models
  size?: number; // For Ollama models (in bytes)
  reasoningEfforts?: LLMReasoningEffort[];
}

interface ProviderRoutingSettings {
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  profileRoutingEnabled?: boolean;
  strongModelKey?: string;
  cheapModelKey?: string;
  automatedTaskModelKey?: string;
  preferStrongForVerification?: boolean;
  reasoningEffort?: LLMReasoningEffort;
}

/**
 * Stored settings for LLM provider
 */
export interface LLMSettings {
  providerType: LLMProviderType;
  modelKey: ModelKey | string; // String for custom Ollama model names
  fallbackProviders?: LLMProviderFallbackConfig[];
  failoverPrimaryRetryCooldownSeconds?: number;
  promptCaching?: PromptCachingSettings;
  /** Opt-in daily refresh of model prices/limits from models.dev (one anonymous GET per day). */
  modelMetadataAutoRefresh?: boolean;
  jev?: JevSettingsData;
  anthropic?: {
    apiKey?: string;
    /** A saved subscription token was deleted and no API key has been added since. */
    legacySignInRemoved?: boolean;
  } & ProviderRoutingSettings;
  bedrock?: {
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    profile?: string;
    useDefaultCredentials?: boolean;
    model?: string;
  } & ProviderRoutingSettings;
  ollama?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string; // Optional, for remote Ollama servers
  } & ProviderRoutingSettings;
  gemini?: {
    apiKey?: string;
    model?: string;
  } & ProviderRoutingSettings;
  openrouter?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
    paretoMinCodingScore?: number;
  } & ProviderRoutingSettings;
  deepseek?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  openai?: {
    apiKey?: string;
    model?: string;
    reasoningEffort?: OpenAIReasoningEffort;
    textVerbosity?: "low" | "medium" | "high";
    // OAuth tokens (alternative to API key)
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    accountId?: string;
    email?: string;
    authMethod?: "api_key" | "oauth";
    /** ChatGPT plan from the sign-in token ("free", "go", "plus", ...), used for default models. */
    chatgptPlanType?: string;
  } & Pick<
    NonNullable<LLMSettingsData["openai"]>,
    "oauthVariant" | "siwcHostId" | "siwcClientId" | "siwcSubject" | "siwcIdToken"
  > &
    Omit<ProviderRoutingSettings, "reasoningEffort">;
  azure?: {
    apiKey?: string;
    endpoint?: string;
    deployment?: string;
    deployments?: string[];
    apiVersion?: string;
    reasoningEffort?: AzureReasoningEffort;
  } & ProviderRoutingSettings;
  azureAnthropic?: {
    apiKey?: string;
    endpoint?: string;
    deployment?: string;
    deployments?: string[];
    apiVersion?: string;
  } & ProviderRoutingSettings;
  groq?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  xai?: {
    apiKey?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    tokenEndpoint?: string;
    idToken?: string;
    authMethod?: "api_key" | "oauth";
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  kimi?: {
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  } & ProviderRoutingSettings;
  pi?: {
    provider?: string; // pi-ai KnownProvider
    apiKey?: string;
    model?: string;
  } & ProviderRoutingSettings;
  openaiCompatible?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
  } & ProviderRoutingSettings;
  moa?: {
    defaultPreset?: string;
    presets?: Record<string, MoaPreset>;
  } & ProviderRoutingSettings;
  customProviders?: Record<string, CustomProviderConfig>;
  /** Text-to-image model selection. Default tried first; backup used on failure. */
  imageGeneration?: {
    defaultProvider?: "openai" | "openai-codex" | "azure" | "openrouter" | "gemini";
    defaultModel?: "gpt-image-2" | "gpt-image-1.5" | "nano-banana-2";
    backupProvider?: "openai" | "openai-codex" | "azure" | "openrouter" | "gemini";
    backupModel?: "gpt-image-2" | "gpt-image-1.5" | "nano-banana-2";
    timeouts?: {
      openai?: number;
      openaiCodex?: number;
      azure?: number;
      openrouter?: number;
      gemini?: number;
    };
    openai?: {
      apiKey?: string;
      model?: string;
    };
    azure?: {
      imageApiKey?: string;
      imageEndpoint?: string;
      imageDeployment?: string;
      imageApiVersion?: string;
    };
    gemini?: {
      apiKey?: string;
      model?: "nano-banana-2";
    };
    openrouter?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
    };
    openaiCodex?: {
      model?: string;
    };
  };
  /** Text-to-video generation settings. Provider-specific config + routing. */
  videoGeneration?: {
    defaultProvider?: "openai-compatible" | "gemini" | "vertex" | "kling" | "local";
    fallbackProvider?: "openai-compatible" | "gemini" | "vertex" | "kling" | "local";
    /** Any service that speaks the OpenAI Videos API (`POST {baseUrl}/videos`). */
    openaiCompatible?: {
      apiKey?: string;
      /** API root the `/videos` routes hang off, e.g. https://api.example.com/v1 */
      baseUrl?: string;
      /** Model name as the service documents it. */
      model?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
      defaultResolution?: "480p" | "720p" | "1080p";
    };
    gemini?: {
      defaultModel?: "veo-3.1" | "veo-3.1-fast-preview" | "veo-3.0";
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    vertex?: {
      model?: "veo-3" | "veo-3.1";
      projectId?: string;
      location?: string;
      outputGcsUri?: string;
      accessToken?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    kling?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
      defaultDuration?: number;
      defaultAspectRatio?: "16:9" | "9:16" | "1:1";
    };
    /** Open model run on this machine (Wan 2.2 via mlx-video). */
    local?: {
      pythonPath?: string;
      modelDir?: string;
      steps?: number;
      maxMinutes?: number;
    };
  };
  // Cached models from API (populated when user refreshes)
  cachedAnthropicModels?: CachedModelInfo[];
  cachedGeminiModels?: CachedModelInfo[];
  cachedOpenRouterModels?: CachedModelInfo[];
  cachedOllamaModels?: CachedModelInfo[];
  cachedBedrockModels?: CachedModelInfo[];
  cachedOpenAIModels?: CachedModelInfo[];
  cachedGroqModels?: CachedModelInfo[];
  cachedXaiModels?: CachedModelInfo[];
  cachedKimiModels?: CachedModelInfo[];
  cachedDeepSeekModels?: CachedModelInfo[];
  cachedPiModels?: CachedModelInfo[];
  cachedOpenAICompatibleModels?: CachedModelInfo[];
}

const DEFAULT_SETTINGS: LLMSettings = {
  providerType: "anthropic",
  modelKey: DEFAULT_MODEL,
};

export interface ResolvedTaskModelSelection {
  providerType: LLMProviderType;
  modelId: string;
  modelKey: string;
  contextModelKey?: string;
  contextModelId?: string;
  llmProfileUsed: LlmProfile;
  resolvedModelKey: string;
  modelSource: "explicit_override" | "profile_model" | "provider_default";
  warnings: string[];
}

/**
 * Factory for creating LLM providers
 */
const OMLX_DISCOVERY_MESSAGES: Record<string, string> = {
  authentication_rejected:
    "oMLX requires a valid API key. Copy the key from oMLX Security settings into the API Key field, then refresh models again.",
  valid_empty:
    "oMLX is reachable but reported no models. Download a chat model in oMLX, then refresh again.",
  unreachable:
    "Could not reach oMLX at the configured URL. Check that the server is running and the Base URL matches oMLX settings.",
  timeout: "oMLX model discovery timed out. Check the server and try again.",
  invalid_response:
    "oMLX returned an incompatible model list. Check the Base URL points to its OpenAI-compatible API.",
  cancelled: "oMLX model discovery was cancelled.",
};

const RAPID_MLX_DISCOVERY_MESSAGES: Record<string, string> = {
  authentication_rejected:
    "Rapid-MLX requires a valid API key. Enter the RAPID_MLX_API_KEY the server was started with, then refresh models again.",
  valid_empty:
    "Rapid-MLX is reachable but reported no models. Start it with a model (rapid-mlx serve <model>), then refresh again.",
  unreachable:
    "Could not reach Rapid-MLX at the configured URL. Check that rapid-mlx serve is running and the Base URL port matches (8000 by default, up to 8009 if it was busy).",
  timeout: "Rapid-MLX model discovery timed out. Check the server and try again.",
  invalid_response:
    "Rapid-MLX returned an incompatible model list. Check the Base URL points to its OpenAI-compatible API (ending in /v1).",
  cancelled: "Rapid-MLX model discovery was cancelled.",
};

export class LLMProviderFactory {
  private static legacySettingsPath: string;
  private static cachedSettings: LLMSettings | null = null;
  private static migrationCompleted = false;

  private static normalizeCustomProviders(settings: LLMSettings): void {
    if (settings.customProviders) {
      const legacyKey = settings.customProviders["kimi-coding"];
      if (legacyKey && !settings.customProviders["kimi-code"]) {
        settings.customProviders["kimi-code"] = legacyKey;
      }
      if (settings.customProviders["kimi-coding"]) {
        delete settings.customProviders["kimi-coding"];
      }

      // Migrate openai-compatible from custom providers to built-in
      const legacyOpenAICompat = settings.customProviders["openai-compatible"];
      if (legacyOpenAICompat && !settings.openaiCompatible) {
        settings.openaiCompatible = {
          apiKey: legacyOpenAICompat.apiKey,
          baseUrl: legacyOpenAICompat.baseUrl,
          model: legacyOpenAICompat.model,
        };
        delete settings.customProviders["openai-compatible"];
      }

      // Migrate DeepSeek from earlier custom-provider settings to built-in.
      const legacyDeepSeek = settings.customProviders["deepseek"];
      if (legacyDeepSeek && !settings.deepseek) {
        settings.deepseek = {
          apiKey: legacyDeepSeek.apiKey,
          baseUrl: legacyDeepSeek.baseUrl,
          model: legacyDeepSeek.model,
        };
        delete settings.customProviders["deepseek"];
      }
    }

    this.migrateKimiSettings(settings);
    this.migrateGroqSettings(settings);

    const rawProviderType = String((settings as { providerType?: string }).providerType || "");
    if (rawProviderType === "kimi-coding") {
      settings.providerType = "kimi-code";
    } else if (rawProviderType === "amazon-bedrock") {
      settings.providerType = "bedrock";
    }

    this.normalizeProviderFailoverSettings(settings);
  }

  /**
   * Groq shut its Llama models down on 2026-08-16, except for enterprise accounts.
   * A model saved with an API key is a choice that may still work, so it stays and
   * Settings offers the replacement. Without a key it is only the old default that
   * saving Settings stored for every provider. Cached lists stop offering the rest,
   * unless Groq listed them for this account after the shutdown.
   */
  static migrateGroqSettings(settings: LLMSettings): void {
    const groq = settings.groq;
    if (groq && !groq.apiKey) {
      for (const key of [
        "model",
        "strongModelKey",
        "cheapModelKey",
        "automatedTaskModelKey",
      ] as const) {
        if (groq[key]) groq[key] = currentGroqModel(groq[key]);
      }
    }
    if (!Array.isArray(settings.cachedGroqModels)) return;
    settings.cachedGroqModels = settings.cachedGroqModels.filter(
      (model) =>
        model?.key === settings.groq?.model ||
        !getRetiredGroqModel(model?.key) ||
        String(model.displayName ?? "").endsWith(GROQ_ENTERPRISE_ONLY_LABEL),
    );
  }

  /**
   * Moonshot discontinued the K2 series (2026-05-25) and K2.5 (2026-08-31).
   * Saved Kimi choices move to the replacement model so the next request does
   * not fail, and an existing Kimi Code key keeps the endpoint it was saved for.
   */
  static migrateKimiSettings(settings: LLMSettings): void {
    const migrateModel = (model: string | undefined, where: string): string | undefined => {
      if (!model) return model;
      const discontinued = getDiscontinuedKimiModel(model);
      if (!discontinued) return model;
      console.warn(
        `[LLMProviderFactory] ${where} model "${model}" was discontinued by Moonshot on ${discontinued.discontinuedOn}; switched to "${discontinued.replacement}".`,
      );
      return discontinued.replacement;
    };

    if (settings.kimi?.model) {
      settings.kimi.model = migrateModel(settings.kimi.model, "Kimi");
    }
    if (Array.isArray(settings.cachedKimiModels)) {
      settings.cachedKimiModels = settings.cachedKimiModels.filter(
        (model) => !getDiscontinuedKimiModel(String(model?.key || "")),
      );
    }

    const moonshot = settings.customProviders?.moonshot;
    if (moonshot?.model) {
      moonshot.model = migrateModel(moonshot.model, "Moonshot");
    }

    const migrateFallbacks = (node: ProviderRoutingSettings | undefined): void => {
      for (const entry of node?.fallbackProviders ?? []) {
        if (entry?.providerType === "kimi" || entry?.providerType === "moonshot") {
          const modelKey = migrateModel(entry.modelKey, "Kimi fallback");
          if (modelKey) entry.modelKey = modelKey;
        }
      }
    };
    migrateFallbacks(settings);
    for (const node of Object.values(settings)) {
      if (node && typeof node === "object" && !Array.isArray(node)) {
        migrateFallbacks(node as ProviderRoutingSettings);
      }
    }
    for (const provider of Object.values(settings.customProviders ?? {})) {
      migrateFallbacks(provider);
    }

    // The Kimi Code default moved to the overseas endpoint; keys saved against
    // the old default (the mainland China endpoint) keep using it.
    const kimiCode = settings.customProviders?.["kimi-code"];
    if (kimiCode?.apiKey && !kimiCode.baseUrl?.trim()) {
      kimiCode.baseUrl = KIMI_CODE_CHINA_BASE_URL;
    }
  }

  private static normalizeProviderFailoverSettings(settings: LLMSettings): void {
    const normalizeNode = (node: ProviderRoutingSettings | undefined): void => {
      if (!node) return;

      if (Array.isArray(node.fallbackProviders)) {
        const normalized: LLMProviderFallbackConfig[] = [];
        const seen = new Set<string>();
        for (const entry of node.fallbackProviders) {
          const providerType = resolveCustomProviderId(entry?.providerType as LLMProviderType);
          if (!providerType) continue;
          const modelKey = normalizeModelKey(entry?.modelKey);
          const dedupeKey = `${providerType}:${modelKey || ""}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          normalized.push({
            providerType,
            ...(modelKey ? { modelKey } : {}),
          });
        }
        node.fallbackProviders = normalized.slice(0, 5);
      }

      const parsedCooldown = Number(node.failoverPrimaryRetryCooldownSeconds);
      if (Number.isFinite(parsedCooldown)) {
        node.failoverPrimaryRetryCooldownSeconds = Math.max(
          0,
          Math.min(3600, Math.floor(parsedCooldown)),
        );
      } else {
        delete node.failoverPrimaryRetryCooldownSeconds;
      }
    };

    normalizeNode(settings);
    normalizeNode(settings.anthropic);
    normalizeNode(settings.bedrock);
    normalizeNode(settings.ollama);
    normalizeNode(settings.gemini);
    normalizeNode(settings.openrouter);
    normalizeNode(settings.deepseek);
    normalizeNode(settings.openai);
    normalizeNode(settings.azure);
    normalizeNode(settings.azureAnthropic);
    normalizeNode(settings.groq);
    normalizeNode(settings.xai);
    normalizeNode(settings.kimi);
    normalizeNode(settings.pi);
    normalizeNode(settings.openaiCompatible);
    normalizeNode(settings.moa);

    if (settings.customProviders) {
      for (const provider of Object.values(settings.customProviders)) {
        normalizeNode(provider);
      }
    }
  }

  private static getEnabledMoaPresets(settings: LLMSettings): MoaPreset[] {
    return Object.values(settings.moa?.presets || {}).filter(
      (preset) =>
        preset &&
        preset.enabled !== false &&
        typeof preset.id === "string" &&
        preset.id.trim().length > 0,
    );
  }

  private static resolveMoaPreset(settings: LLMSettings, presetId?: string): MoaPreset | undefined {
    const normalizedPresetId = normalizeModelKey(presetId);
    if (normalizedPresetId && settings.moa?.presets?.[normalizedPresetId]) {
      return settings.moa.presets[normalizedPresetId];
    }
    const defaultPreset = normalizeModelKey(settings.moa?.defaultPreset);
    if (defaultPreset && settings.moa?.presets?.[defaultPreset]) {
      return settings.moa.presets[defaultPreset];
    }
    return this.getEnabledMoaPresets(settings)[0];
  }

  private static isMoaSlotConfigured(settings: LLMSettings, slot?: MoaModelSlot): boolean {
    if (!slot?.providerType || !normalizeModelKey(slot.modelKey)) return false;
    if (slot.providerType === "moa") return false;
    return this.isProviderConfigured(settings, slot.providerType);
  }

  private static isMoaPresetConfigured(settings: LLMSettings, preset?: MoaPreset): boolean {
    if (!preset || preset.enabled === false) return false;
    if (!this.isMoaSlotConfigured(settings, preset.aggregator)) return false;
    return (preset.referenceModels || []).some((slot) => this.isMoaSlotConfigured(settings, slot));
  }

  private static resolveMoaSlotModelId(settings: LLMSettings, slot: MoaModelSlot): string {
    return this.resolveModelIdForProvider(
      settings,
      slot.providerType,
      slot.modelKey,
      "explicit_override",
    );
  }

  private static resolveMoaSlotCandidates(
    settings: LLMSettings,
    slot: MoaModelSlot,
  ): ResolvedMoaSlot[] {
    if (slot.providerType === "moa") {
      throw new Error("Mixture of Agents presets cannot reference another MoA preset.");
    }

    const candidates: ResolvedMoaSlot[] = [];
    const seen = new Set<string>();
    const addCandidate = (providerType: LLMProviderType, modelKey: string): void => {
      const resolvedProviderType = resolveCustomProviderId(providerType);
      if (!resolvedProviderType || resolvedProviderType === "moa") return;
      if (!this.isProviderConfigured(settings, resolvedProviderType)) return;

      const normalizedModelKey =
        normalizeModelKey(modelKey) ||
        this.getProviderDefaultModelKey(settings, resolvedProviderType);
      if (!normalizedModelKey) return;

      const dedupeKey = `${resolvedProviderType}:${normalizedModelKey}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      const modelId = this.resolveModelIdForProvider(
        settings,
        resolvedProviderType,
        normalizedModelKey,
        "explicit_override",
      );
      candidates.push({
        modelId,
        provider: this.createProvider({
          type: resolvedProviderType,
          model: modelId,
        }),
      });
    };

    addCandidate(slot.providerType, slot.modelKey);
    for (const entry of this.getProviderFailoverSettings(settings, slot.providerType)
      .fallbackProviders) {
      addCandidate(entry.providerType, entry.modelKey || "");
    }

    return candidates;
  }

  private static resolveMoaContextModel(
    settings: LLMSettings,
    presetId?: string,
  ): { contextModelKey?: string; contextModelId?: string } {
    const preset = this.resolveMoaPreset(settings, presetId);
    if (!preset?.aggregator || preset.aggregator.providerType === "moa") {
      return {};
    }
    try {
      return {
        contextModelKey: preset.aggregator.modelKey,
        contextModelId: this.resolveMoaSlotModelId(settings, preset.aggregator),
      };
    } catch {
      return { contextModelKey: preset.aggregator.modelKey };
    }
  }

  private static isProviderConfigured(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): boolean {
    const resolvedProviderType = resolveCustomProviderId(providerType);
    const customEntry = getCustomProviderEntry(resolvedProviderType);
    if (customEntry) {
      return isCustomProviderConfigured(
        customEntry,
        getCustomProviderConfig(settings.customProviders, resolvedProviderType),
      );
    }

    switch (resolvedProviderType) {
      case "anthropic":
        return Boolean(resolveAnthropicCredential(settings.anthropic));
      case "bedrock":
        return Boolean(
          settings.bedrock?.accessKeyId ||
          settings.bedrock?.profile ||
          settings.bedrock?.useDefaultCredentials ||
          settings.bedrock?.region,
        );
      case "ollama":
        return Boolean(settings.ollama?.baseUrl || settings.ollama?.model);
      case "gemini":
        return Boolean(settings.gemini?.apiKey);
      case "openrouter":
        return Boolean(settings.openrouter?.apiKey);
      case "deepseek":
        return Boolean(settings.deepseek?.apiKey);
      case "openai":
        return Boolean(settings.openai?.apiKey || settings.openai?.accessToken);
      case "azure":
        return Boolean(
          settings.azure?.apiKey &&
          settings.azure?.endpoint &&
          (settings.azure?.deployment || settings.azure?.deployments?.length),
        );
      case "azure-anthropic":
        return Boolean(
          settings.azureAnthropic?.apiKey &&
          settings.azureAnthropic?.endpoint &&
          (settings.azureAnthropic?.deployment || settings.azureAnthropic?.deployments?.length),
        );
      case "groq":
        return Boolean(settings.groq?.apiKey);
      case "xai":
        return Boolean(settings.xai?.apiKey);
      case "xai-oauth":
        return Boolean(settings.xai?.accessToken && settings.xai?.refreshToken);
      case "kimi":
        return Boolean(settings.kimi?.apiKey);
      case "pi":
        return Boolean(settings.pi?.apiKey && settings.pi?.provider);
      case "openai-compatible":
        return Boolean(settings.openaiCompatible?.baseUrl && settings.openaiCompatible?.model);
      case "moa":
        return this.getEnabledMoaPresets(settings).some((preset) =>
          this.isMoaPresetConfigured(settings, preset),
        );
      default:
        return false;
    }
  }

  private static getProviderRoutingSettingsNode(
    settings: LLMSettings,
    providerType: LLMProviderType,
    createIfMissing = false,
  ): ProviderRoutingSettings | undefined {
    const resolvedProviderType = resolveCustomProviderId(providerType);
    if (CUSTOM_PROVIDER_IDS.has(resolvedProviderType as Any)) {
      if (!settings.customProviders) {
        if (!createIfMissing) return undefined;
        settings.customProviders = {};
      }

      const existing =
        settings.customProviders[resolvedProviderType] || settings.customProviders[providerType];
      if (existing) {
        if (settings.customProviders[providerType] && resolvedProviderType !== providerType) {
          delete settings.customProviders[providerType];
        }
        settings.customProviders[resolvedProviderType] = existing;
        return settings.customProviders[resolvedProviderType];
      }

      if (!createIfMissing) return undefined;
      settings.customProviders[resolvedProviderType] = {};
      return settings.customProviders[resolvedProviderType];
    }

    switch (resolvedProviderType) {
      case "anthropic":
        if (!settings.anthropic && createIfMissing) settings.anthropic = {};
        return settings.anthropic;
      case "bedrock":
        if (!settings.bedrock && createIfMissing) settings.bedrock = {};
        return settings.bedrock;
      case "ollama":
        if (!settings.ollama && createIfMissing) settings.ollama = {};
        return settings.ollama;
      case "gemini":
        if (!settings.gemini && createIfMissing) settings.gemini = {};
        return settings.gemini;
      case "openrouter":
        if (!settings.openrouter && createIfMissing) settings.openrouter = {};
        return settings.openrouter;
      case "deepseek":
        if (!settings.deepseek && createIfMissing) settings.deepseek = {};
        return settings.deepseek;
      case "openai":
        if (!settings.openai && createIfMissing) settings.openai = {};
        return settings.openai;
      case "azure":
        if (!settings.azure && createIfMissing) settings.azure = {};
        return settings.azure;
      case "azure-anthropic":
        if (!settings.azureAnthropic && createIfMissing) settings.azureAnthropic = {};
        return settings.azureAnthropic;
      case "groq":
        if (!settings.groq && createIfMissing) settings.groq = {};
        return settings.groq;
      case "xai":
      case "xai-oauth":
        if (!settings.xai && createIfMissing) settings.xai = {};
        return settings.xai;
      case "kimi":
        if (!settings.kimi && createIfMissing) settings.kimi = {};
        return settings.kimi;
      case "pi":
        if (!settings.pi && createIfMissing) settings.pi = {};
        return settings.pi;
      case "openai-compatible":
        if (!settings.openaiCompatible && createIfMissing) settings.openaiCompatible = {};
        return settings.openaiCompatible;
      case "moa":
        if (!settings.moa && createIfMissing) settings.moa = {};
        return settings.moa;
      default:
        return undefined;
    }
  }

  private static getProviderDefaultModelKey(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): string {
    const fallback = this.normalizeProviderModelKey(providerType, settings.modelKey) || "";
    try {
      const status = this.getProviderModelStatus({ ...settings, providerType });
      return this.normalizeProviderModelKey(providerType, status.currentModel) || fallback;
    } catch {
      return fallback;
    }
  }

  private static normalizeProviderModelKey(
    providerType: LLMProviderType,
    modelKey: unknown,
  ): string | undefined {
    const normalized = normalizeModelKey(modelKey);
    if (!normalized) return undefined;
    return providerType === "anthropic" ? normalizeAnthropicModelKey(normalized) : normalized;
  }

  private static applyProfileRoutingDefaults(settings: LLMSettings): LLMSettings {
    const next: LLMSettings = { ...settings };
    next.promptCaching = normalizePromptCachingSettings(next.promptCaching);

    const applyDefaults = (providerType: LLMProviderType, createIfMissing = false): void => {
      const target = this.getProviderRoutingSettingsNode(next, providerType, createIfMissing);
      if (!target) return;

      const providerDefaultModel = this.getProviderDefaultModelKey(next, providerType);
      if (
        !this.normalizeProviderModelKey(providerType, target.strongModelKey) &&
        providerDefaultModel
      ) {
        target.strongModelKey = providerDefaultModel;
      }
      if (
        !this.normalizeProviderModelKey(providerType, target.cheapModelKey) &&
        providerDefaultModel
      ) {
        target.cheapModelKey = providerDefaultModel;
      }
      if (typeof target.preferStrongForVerification !== "boolean") {
        target.preferStrongForVerification = true;
      }
    };

    applyDefaults(next.providerType, true);
    if (next.anthropic) applyDefaults("anthropic");
    if (next.bedrock) applyDefaults("bedrock");
    if (next.ollama) applyDefaults("ollama");
    if (next.gemini) applyDefaults("gemini");
    if (next.openrouter) applyDefaults("openrouter");
    if (next.deepseek) applyDefaults("deepseek");
    if (next.openai) applyDefaults("openai");
    if (next.azure) applyDefaults("azure");
    if (next.azureAnthropic) applyDefaults("azure-anthropic");
    if (next.groq) applyDefaults("groq");
    if (next.xai) applyDefaults("xai");
    if (next.kimi) applyDefaults("kimi");
    if (next.pi) applyDefaults("pi");
    if (next.openaiCompatible) applyDefaults("openai-compatible");
    if (next.moa) applyDefaults("moa");

    if (next.customProviders) {
      for (const customProviderType of Object.keys(next.customProviders)) {
        applyDefaults(customProviderType as LLMProviderType);
      }
    }

    return next;
  }

  static getProviderRoutingSettings(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): Required<
    Pick<ProviderRoutingSettings, "profileRoutingEnabled" | "preferStrongForVerification">
  > &
    Pick<
      ProviderRoutingSettings,
      "strongModelKey" | "cheapModelKey" | "automatedTaskModelKey" | "reasoningEffort"
    > {
    const configured = this.getProviderRoutingSettingsNode(settings, providerType, false);
    const defaultModel = this.getProviderDefaultModelKey(settings, providerType);
    return {
      profileRoutingEnabled: configured?.profileRoutingEnabled === true,
      strongModelKey:
        this.normalizeProviderModelKey(providerType, configured?.strongModelKey) ||
        defaultModel ||
        undefined,
      cheapModelKey:
        this.normalizeProviderModelKey(providerType, configured?.cheapModelKey) ||
        defaultModel ||
        undefined,
      automatedTaskModelKey:
        this.normalizeProviderModelKey(providerType, configured?.automatedTaskModelKey) ||
        undefined,
      reasoningEffort: configured?.reasoningEffort,
      preferStrongForVerification: configured?.preferStrongForVerification !== false,
    };
  }

  /**
   * The model chosen in Settings for scheduled and other automated tasks, on the current
   * provider. Settings shows the choice only while profile-based routing is on, so a value
   * left behind after turning it off does nothing.
   */
  static getAutomatedTaskModel(): { providerType: LLMProviderType; modelKey: string } | undefined {
    const settings = this.loadSettings();
    const modelKey = this.automatedTaskModelKeyFor(settings, settings.providerType);
    return modelKey ? { providerType: settings.providerType, modelKey } : undefined;
  }

  private static automatedTaskModelKeyFor(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): string | undefined {
    const routing = this.getProviderRoutingSettings(settings, providerType);
    return routing.profileRoutingEnabled ? routing.automatedTaskModelKey : undefined;
  }

  /**
   * The two models profile-based routing chooses between, when it makes a difference: with the
   * same model for both there is nothing to route and the selected model is used.
   */
  static getRoutedModels(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): { strong: string; cheap: string } | undefined {
    const routing = this.getProviderRoutingSettings(settings, providerType);
    const { strongModelKey: strong, cheapModelKey: cheap } = routing;
    return routing.profileRoutingEnabled && strong && cheap && strong !== cheap
      ? { strong, cheap }
      : undefined;
  }

  static getProviderFailoverSettings(
    settings: LLMSettings,
    providerType: LLMProviderType,
  ): Required<
    Pick<ProviderRoutingSettings, "fallbackProviders" | "failoverPrimaryRetryCooldownSeconds">
  > {
    const configured = this.getProviderRoutingSettingsNode(settings, providerType, false);
    const shouldInheritGlobalFallbacks = providerType !== "moa";
    return {
      fallbackProviders:
        configured?.fallbackProviders ??
        (shouldInheritGlobalFallbacks ? settings.fallbackProviders : undefined) ??
        [],
      failoverPrimaryRetryCooldownSeconds:
        configured?.failoverPrimaryRetryCooldownSeconds ??
        settings.failoverPrimaryRetryCooldownSeconds ??
        60,
    };
  }

  private static resolveModelIdForProvider(
    settings: LLMSettings,
    providerType: LLMProviderType,
    modelKey: string,
    source: ResolvedTaskModelSelection["modelSource"],
  ): string {
    const azureDeployment = settings.azure?.deployment || settings.azure?.deployments?.[0];

    if (providerType === "moa") {
      return modelKey;
    }

    if (providerType === "anthropic") {
      if (modelKey.startsWith("claude-")) {
        return normalizeAnthropicModelId(modelKey);
      }
      return this.getModelId(
        modelKey,
        providerType,
        settings.ollama?.model,
        settings.gemini?.model,
        settings.openrouter?.model,
        settings.deepseek?.model,
        normalizeOpenAIModelForAuth(
          settings.openai?.model,
          resolveOpenAIAuthMethod(settings.openai),
          settings.openai?.chatgptPlanType,
        ),
        azureDeployment,
        settings.azureAnthropic?.deployment || settings.azureAnthropic?.deployments?.[0],
        settings.groq?.model,
        settings.xai?.model,
        settings.kimi?.model,
        settings.customProviders,
        settings.bedrock?.model,
      );
    }

    if (providerType === "bedrock") {
      if (modelKey.startsWith("us.") || modelKey.startsWith("anthropic.")) {
        return modelKey;
      }
      return this.getModelId(
        modelKey,
        providerType,
        settings.ollama?.model,
        settings.gemini?.model,
        settings.openrouter?.model,
        settings.deepseek?.model,
        normalizeOpenAIModelForAuth(
          settings.openai?.model,
          resolveOpenAIAuthMethod(settings.openai),
          settings.openai?.chatgptPlanType,
        ),
        azureDeployment,
        settings.azureAnthropic?.deployment || settings.azureAnthropic?.deployments?.[0],
        settings.groq?.model,
        settings.xai?.model,
        settings.kimi?.model,
        settings.customProviders,
        source === "provider_default" ? settings.bedrock?.model : undefined,
      );
    }

    if (providerType === "openai") {
      return (
        normalizeOpenAIModelForAuth(
          modelKey,
          resolveOpenAIAuthMethod(settings.openai),
          settings.openai?.chatgptPlanType,
        ) || modelKey
      );
    }

    return modelKey;
  }

  /** Only deliberate child choices are pins. Omitting stale task fields keeps global failover available. */
  static resolveDelegatedModelConfig(
    parent: AgentConfig | undefined,
    requestedClaudeKey?: string,
  ): Pick<AgentConfig, "providerType" | "modelKey" | "modelPinned" | "modelOptions"> {
    if (!requestedClaudeKey && !parent?.modelPinned) return {};
    const active = this.resolveTaskModelSelection(parent);
    const modelOptions = taskModelOptionsFor(parent, active);
    const inherited =
      parent?.modelPinned && active.modelSource === "explicit_override"
        ? {
            providerType: active.providerType,
            modelKey: active.modelKey,
            modelPinned: true,
            ...(modelOptions ? { modelOptions } : {}),
          }
        : {};
    if (!requestedClaudeKey) return inherited;
    const providerType = active.providerType;
    let modelKey = requestedClaudeKey;
    if (providerType !== "anthropic" && providerType !== "bedrock") {
      const routing = this.getProviderRoutingSettings(this.loadSettings(), providerType);
      if (routing.strongModelKey === routing.cheapModelKey) return inherited;
      const tier = requestedClaudeKey.startsWith("haiku-")
        ? routing.cheapModelKey
        : routing.strongModelKey;
      if (!tier) return inherited;
      modelKey = tier;
    }
    return { providerType, modelKey, modelPinned: true };
  }

  /** A profile label describes a model actually dispatched on this provider. */
  static getEffectiveModelProfile(
    settings: LLMSettings,
    providerType: LLMProviderType,
    modelKey: string,
  ): LlmProfile | undefined {
    const routing = this.getProviderRoutingSettings(settings, providerType);
    const key = this.normalizeProviderModelKey(providerType, modelKey);
    if (key && routing.strongModelKey !== routing.cheapModelKey) {
      if (key === routing.strongModelKey) return "strong";
      if (key === routing.cheapModelKey) return "cheap";
    }
    if ((providerType === "anthropic" || providerType === "bedrock") && key) {
      if (/\bopus[-.]/i.test(key)) return "strong";
      if (/\bhaiku[-.]/i.test(key)) return "cheap";
    }
    return undefined;
  }

  static resolveTaskModelSelection(
    taskAgentConfig?: Pick<
      AgentConfig,
      | "providerType"
      | "modelKey"
      | "modelPinned"
      | "llmProfile"
      | "llmProfileHint"
      | "llmProfileForced"
      | "capabilityHint"
      | "verificationAgent"
    >,
    options?: {
      forceProfile?: LlmProfile;
      isVerificationTask?: boolean;
      allowProviderOverride?: boolean;
      allowModelOverride?: boolean;
      allowCapabilityRouting?: boolean;
      allowProfileRouting?: boolean;
    },
  ): ResolvedTaskModelSelection {
    const settings = this.loadSettings();
    const warnings: string[] = [];
    // A model the person picked for this thread wins over the global model while its
    // provider is still configured; a stale or unpinned task modelKey stays ignored.
    const pinnedProviderType = taskAgentConfig?.modelPinned
      ? taskAgentConfig.providerType || settings.providerType
      : undefined;
    const honorPinnedSelection = Boolean(
      pinnedProviderType &&
      normalizeModelKey(taskAgentConfig?.modelKey) &&
      this.isProviderConfigured(settings, pinnedProviderType),
    );
    if (taskAgentConfig?.modelPinned && !honorPinnedSelection) {
      warnings.push(
        `[LLMProviderFactory] Thread model ${pinnedProviderType || "?"}/${taskAgentConfig.modelKey || "?"} is not available. Using the global model.`,
      );
    }
    const allowProviderOverride = options?.allowProviderOverride || honorPinnedSelection;
    const allowModelOverride = options?.allowModelOverride || honorPinnedSelection;
    const providerType = (
      allowProviderOverride
        ? taskAgentConfig?.providerType || settings.providerType
        : settings.providerType
    ) as LLMProviderType;
    const routing = this.getProviderRoutingSettings(settings, providerType);

    let llmProfileUsed: LlmProfile =
      options?.forceProfile ||
      taskAgentConfig?.llmProfile ||
      taskAgentConfig?.llmProfileHint ||
      "cheap";

    const shouldForceStrongForVerification =
      options?.isVerificationTask === true || taskAgentConfig?.verificationAgent === true;
    if (
      shouldForceStrongForVerification &&
      routing.preferStrongForVerification &&
      !options?.forceProfile
    ) {
      llmProfileUsed = "strong";
    }

    const explicitModelOverride = allowModelOverride
      ? this.normalizeProviderModelKey(providerType, taskAgentConfig?.modelKey)
      : undefined;
    const profileForced =
      taskAgentConfig?.llmProfileForced === true &&
      Boolean(taskAgentConfig?.llmProfile || options?.forceProfile);
    const allowExplicitModelOverride = Boolean(explicitModelOverride) && !profileForced;

    let modelSource: ResolvedTaskModelSelection["modelSource"] = "provider_default";
    let resolvedModelKey = "";

    if (allowExplicitModelOverride && explicitModelOverride) {
      modelSource = "explicit_override";
      resolvedModelKey = explicitModelOverride;
    } else if (options?.allowCapabilityRouting && taskAgentConfig?.capabilityHint) {
      const capabilityModelKey = resolveModelPreferenceToModelKey(
        ModelCapabilityRegistry.selectForCapability(taskAgentConfig.capabilityHint),
      );
      if (capabilityModelKey) {
        modelSource = "profile_model";
        resolvedModelKey = capabilityModelKey;
      }
    } else if (
      options?.allowProfileRouting &&
      routing.profileRoutingEnabled &&
      (!routing.strongModelKey || routing.strongModelKey !== routing.cheapModelKey)
    ) {
      const profileModelKey =
        llmProfileUsed === "strong" ? routing.strongModelKey : routing.cheapModelKey;
      const normalizedProfileModelKey = normalizeModelKey(profileModelKey);
      if (normalizedProfileModelKey) {
        modelSource = "profile_model";
        resolvedModelKey = normalizedProfileModelKey;
      } else {
        warnings.push(
          `[LLMProviderFactory] Missing ${llmProfileUsed} profile model for provider "${providerType}". Falling back to provider default model.`,
        );
      }
    }

    if (!resolvedModelKey) {
      resolvedModelKey = this.getProviderDefaultModelKey(settings, providerType);
      modelSource = "provider_default";
    }

    if (providerType === "anthropic") {
      resolvedModelKey = normalizeAnthropicModelKey(resolvedModelKey);
    }

    let modelId: string;
    try {
      modelId = this.resolveModelIdForProvider(
        settings,
        providerType,
        resolvedModelKey,
        modelSource,
      );
    } catch (error: Any) {
      if (modelSource === "profile_model") {
        warnings.push(
          `[LLMProviderFactory] Invalid profile model "${resolvedModelKey}" for provider "${providerType}". Falling back to provider default model.`,
        );
        resolvedModelKey = this.getProviderDefaultModelKey(settings, providerType);
        modelSource = "provider_default";
        modelId = this.resolveModelIdForProvider(
          settings,
          providerType,
          resolvedModelKey,
          modelSource,
        );
      } else {
        throw error;
      }
    }

    const contextModel =
      providerType === "moa" ? this.resolveMoaContextModel(settings, resolvedModelKey) : {};

    return {
      providerType,
      modelId,
      modelKey: resolvedModelKey,
      ...contextModel,
      llmProfileUsed,
      resolvedModelKey,
      modelSource,
      warnings,
    };
  }

  static resolveProviderFailoverChain(
    primarySelection: ResolvedTaskModelSelection,
    taskAgentConfig?: Pick<
      AgentConfig,
      | "providerType"
      | "modelKey"
      | "llmProfile"
      | "llmProfileHint"
      | "llmProfileForced"
      | "capabilityHint"
      | "verificationAgent"
    >,
    options?: {
      forceProfile?: LlmProfile;
      isVerificationTask?: boolean;
      requiresImageInput?: boolean;
    },
  ): ResolvedTaskModelSelection[] {
    if (taskAgentConfig?.providerType || taskAgentConfig?.modelKey) {
      return [primarySelection];
    }

    const settings = this.loadSettings();
    const chain: ResolvedTaskModelSelection[] = [primarySelection];
    const seen = new Set<string>([
      `${resolveCustomProviderId(primarySelection.providerType)}:${normalizeModelKey(primarySelection.modelKey) || ""}`,
    ]);
    const failoverSettings = this.getProviderFailoverSettings(
      settings,
      primarySelection.providerType,
    );

    for (const entry of failoverSettings.fallbackProviders || []) {
      const providerType = resolveCustomProviderId(entry.providerType);
      if (!this.isProviderConfigured(settings, providerType)) {
        continue;
      }

      const selection = this.resolveTaskModelSelection(
        {
          ...taskAgentConfig,
          providerType,
          modelKey: normalizeModelKey(entry.modelKey),
        },
        {
          ...options,
          allowProviderOverride: true,
          allowModelOverride: true,
        },
      );
      const dedupeKey = `${resolveCustomProviderId(selection.providerType)}:${normalizeModelKey(selection.modelKey) || ""}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      chain.push(selection);
    }

    if (!options?.requiresImageInput) {
      return chain;
    }

    const imageCapableChain = chain.filter((selection) =>
      this.selectionSupportsImageInput(selection),
    );
    return imageCapableChain.length > 0 ? imageCapableChain : [primarySelection];
  }

  private static selectionSupportsImageInput(
    selection: Pick<ResolvedTaskModelSelection, "providerType" | "modelId">,
  ): boolean {
    if (selection.providerType !== "openrouter") {
      return true;
    }
    return OpenRouterProvider.getImageSupportHint(selection.modelId) !== false;
  }

  /**
   * Initialize the factory
   */
  static initialize(): void {
    const userDataPath = getUserDataDir();
    this.legacySettingsPath = path.join(userDataPath, LEGACY_SETTINGS_FILE);

    // Migrate from legacy JSON file to encrypted database
    this.migrateFromLegacyFile();
  }

  /**
   * Migrate settings from legacy JSON file to encrypted database
   */
  private static migrateFromLegacyFile(): void {
    if (this.migrationCompleted) return;

    try {
      // Check if SecureSettingsRepository is initialized
      if (!SecureSettingsRepository.isInitialized()) {
        console.log(
          "[LLMProviderFactory] SecureSettingsRepository not yet initialized, skipping migration",
        );
        return;
      }

      const repository = SecureSettingsRepository.getInstance();

      // Check if already migrated to database
      if (repository.exists("llm")) {
        this.migrationCompleted = true;
        return;
      }

      // Check if legacy file exists
      if (!fs.existsSync(this.legacySettingsPath)) {
        console.log("[LLMProviderFactory] No legacy settings file found");
        this.migrationCompleted = true;
        return;
      }

      console.log(
        "[LLMProviderFactory] Migrating settings from legacy JSON file to encrypted database...",
      );

      // Create backup before migration
      const backupPath = this.legacySettingsPath + ".migration-backup";
      fs.copyFileSync(this.legacySettingsPath, backupPath);

      try {
        // Read and decrypt legacy settings
        const data = fs.readFileSync(this.legacySettingsPath, "utf-8");
        const legacySettings = { ...DEFAULT_SETTINGS, ...JSON.parse(data) };
        const decryptedSettings = removeAnthropicSubscriptionTokens(
          sanitizeSettings(legacySettings),
        ).settings;

        // Save to encrypted database
        repository.save("llm", decryptedSettings);
        console.log("[LLMProviderFactory] Settings migrated to encrypted database");

        // Migration successful - delete backup and original
        fs.unlinkSync(backupPath);
        fs.unlinkSync(this.legacySettingsPath);
        console.log("[LLMProviderFactory] Migration complete, cleaned up legacy files");

        this.migrationCompleted = true;
      } catch (migrationError) {
        console.error("[LLMProviderFactory] Migration failed, backup preserved at:", backupPath);
        throw migrationError;
      }
    } catch (error) {
      console.error("[LLMProviderFactory] Migration failed:", error);
    }
  }

  /**
   * Get the path to legacy settings file (for testing)
   */
  static getSettingsPath(): string {
    return this.legacySettingsPath;
  }

  /**
   * Load settings from encrypted database
   */
  /**
   * True when the route is paid through a flat subscription (ChatGPT sign-in, GitHub
   * Copilot, coding plans) rather than per token. Cost estimates for these routes are
   * API-equivalent figures, so the global cost guardrail does not stop them.
   */
  static isSubscriptionBilledRoute(
    providerType: string | null | undefined,
    settings: LLMSettings = this.loadSettings(),
  ): boolean {
    const provider = String(providerType || "")
      .trim()
      .toLowerCase();
    if (SUBSCRIPTION_PROVIDER_TYPES.has(provider)) return true;
    if (provider === "openai") return resolveOpenAIAuthMethod(settings.openai) === "oauth";
    return false;
  }

  static loadSettings(): LLMSettings {
    if (this.cachedSettings) {
      return this.cachedSettings;
    }

    let settings: LLMSettings = { ...DEFAULT_SETTINGS };
    let settingsExist = false;

    try {
      // Try to load from encrypted database
      if (SecureSettingsRepository.isInitialized()) {
        const repository = SecureSettingsRepository.getInstance();
        const stored = repository.load<LLMSettings>("llm");
        if (stored) {
          settings = { ...DEFAULT_SETTINGS, ...this.removeSubscriptionTokens(repository, stored) };
          this.dropRetiredProviders(settings);
          this.normalizeCustomProviders(settings);
          settingsExist = true;
        }
      }
    } catch (error) {
      console.error("[LLMProviderFactory] Failed to load settings from database:", error);
    }

    // Auto-detect provider if no settings exist
    if (!settingsExist) {
      const detectedProvider = this.detectProviderFromSettings(settings);
      if (detectedProvider) {
        settings.providerType = detectedProvider;
        console.log(`[LLMProviderFactory] Auto-detected LLM provider: ${detectedProvider}`);
      }
    }

    const normalizedSettings = this.applyProfileRoutingDefaults(settings);
    this.cachedSettings = normalizedSettings;
    return normalizedSettings;
  }

  /**
   * Drop a saved Claude subscription token from settings that were just read, and from the
   * encrypted store. Only runs on settings that decrypted; `update` re-reads the row and
   * refuses, instead of overwriting, one it cannot read or may not write. The token is never
   * used either way, and the next load tries again.
   */
  private static removeSubscriptionTokens(
    repository: SecureSettingsRepository,
    stored: LLMSettings,
  ): LLMSettings {
    const cleanup = removeAnthropicSubscriptionTokens(stored);
    if (!cleanup.changed) return stored;
    try {
      repository.update<LLMSettings>("llm", (current) => {
        if (!current) return undefined;
        const latest = removeAnthropicSubscriptionTokens(current);
        return latest.changed ? latest.settings : undefined;
      });
      if (cleanup.tokenRemoved) {
        logger.warn("Deleted a saved Claude subscription token from the provider settings.");
      }
    } catch (error) {
      logger.warn(
        "Could not delete a saved Claude subscription token yet; it is not used:",
        error instanceof Error ? error.message : String(error),
      );
    }
    return cleanup.settings;
  }

  /**
   * Move saved settings off retired provider routes and discard their stored tokens.
   */
  static dropRetiredProviders(settings: LLMSettings): void {
    const isRetired = (type: unknown) =>
      typeof type === "string" &&
      Object.prototype.hasOwnProperty.call(RETIRED_PROVIDER_TYPES, type);

    if (settings.customProviders) {
      for (const id of Object.keys(settings.customProviders)) {
        if (isRetired(id)) delete settings.customProviders[id];
      }
    }
    if (Array.isArray(settings.fallbackProviders)) {
      settings.fallbackProviders = settings.fallbackProviders.filter(
        (entry) => !isRetired(entry?.providerType),
      );
    }
    if (isRetired(settings.providerType)) {
      const retired = String(settings.providerType);
      const replacement =
        this.detectProviderFromSettings(settings) || DEFAULT_SETTINGS.providerType;
      console.warn(
        `[LLMProviderFactory] Provider "${retired}" was removed: ${RETIRED_PROVIDER_TYPES[retired]} Switched to "${replacement}".`,
      );
      settings.providerType = replacement;
      if (replacement === DEFAULT_SETTINGS.providerType)
        settings.modelKey = DEFAULT_SETTINGS.modelKey;
    }
  }

  /** A provider that is ready to use, for when the selected one is gone. */
  static findConfiguredProvider(settings: LLMSettings): LLMProviderType | null {
    return this.detectProviderFromSettings(settings);
  }

  /**
   * Detect which provider to use based on saved settings
   * Note: Environment variables are no longer used for security reasons.
   * All configuration should be done through the Settings UI.
   */
  private static detectProviderFromSettings(settings: LLMSettings): LLMProviderType | null {
    // Check if any provider has credentials configured in settings
    if (resolveAnthropicCredential(settings.anthropic)) {
      return "anthropic";
    }
    if (settings.gemini?.apiKey) {
      return "gemini";
    }
    if (settings.openrouter?.apiKey) {
      return "openrouter";
    }
    if (settings.deepseek?.apiKey) {
      return "deepseek";
    }
    if (settings.openai?.apiKey || settings.openai?.accessToken) {
      return "openai";
    }
    const azureDeployment = settings.azure?.deployment || settings.azure?.deployments?.[0];
    if (settings.azure?.apiKey && settings.azure?.endpoint && azureDeployment) {
      return "azure";
    }
    const azureAnthropicDeployment =
      settings.azureAnthropic?.deployment || settings.azureAnthropic?.deployments?.[0];
    if (
      settings.azureAnthropic?.apiKey &&
      settings.azureAnthropic?.endpoint &&
      azureAnthropicDeployment
    ) {
      return "azure-anthropic";
    }
    if (settings.groq?.apiKey) {
      return "groq";
    }
    if (settings.xai?.accessToken && settings.xai?.refreshToken) {
      return "xai-oauth";
    }
    if (settings.xai?.apiKey) {
      return "xai";
    }
    if (settings.kimi?.apiKey) {
      return "kimi";
    }
    if (settings.bedrock?.accessKeyId || settings.bedrock?.profile) {
      return "bedrock";
    }
    if (settings.ollama?.baseUrl || settings.ollama?.model) {
      return "ollama";
    }
    if (settings.pi?.apiKey && settings.pi?.provider) {
      return "pi";
    }

    if (settings.customProviders) {
      for (const entry of CUSTOM_PROVIDER_CATALOG) {
        const config = getCustomProviderConfig(settings.customProviders, entry.id);
        if (isCustomProviderConfigured(entry, config)) {
          return entry.id;
        }
      }
    }

    // No valid credentials detected - user needs to configure via Settings
    return null;
  }

  /**
   * Save settings to encrypted database
   */
  static saveSettings(settings: LLMSettings): void {
    try {
      if (!SecureSettingsRepository.isInitialized()) {
        throw new Error("SecureSettingsRepository not initialized");
      }

      const repository = SecureSettingsRepository.getInstance();
      if (hasAnthropicSubscriptionToken(settings)) {
        // Callers may have edited the cached object in place.
        this.clearCache();
        throw new AnthropicSubscriptionTokenError();
      }
      const normalizedSettings = this.applyProfileRoutingDefaults(
        removeAnthropicSubscriptionTokens(settings).settings,
      );

      // Save entire settings object to encrypted database
      // No need for per-field encryption - the entire object is encrypted
      if (!repository.save("llm", normalizedSettings)) {
        throw new Error("Provider settings storage refused the write.");
      }
      this.cachedSettings = normalizedSettings;

      logger.debug("Settings saved to encrypted database");
    } catch (error) {
      console.error("[LLMProviderFactory] Failed to save settings:", error);
      throw error;
    }
  }

  /**
   * Clear cached settings
   */
  /** Persists refreshed OpenAI OAuth tokens (legacy Codex or Sign in with ChatGPT). */
  static persistOpenAIOAuthTokens(
    tokens: Parameters<NonNullable<LLMProviderConfig["openaiOAuthTokenUpdater"]>>[0],
  ): void {
    const latestSettings = this.loadSettings();
    latestSettings.openai = {
      ...latestSettings.openai,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      tokenExpiresAt: tokens.expires_at,
      // SIWC refreshes carry no account metadata; keep what sign-in stored.
      accountId: tokens.accountId ?? latestSettings.openai?.accountId,
      email: tokens.email ?? latestSettings.openai?.email,
      authMethod: "oauth",
      chatgptPlanType: tokens.planType || latestSettings.openai?.chatgptPlanType,
      ...(tokens.id_token ? { siwcIdToken: tokens.id_token } : {}),
    };
    this.saveSettings(latestSettings);
    this.clearCache();
  }

  static clearCache(): void {
    this.cachedSettings = null;
  }

  /**
   * Create a provider based on current settings
   * Note: All credentials must be configured via the Settings UI.
   * Environment variables are no longer used for security reasons.
   */
  static createProvider(overrideConfig?: Partial<LLMProviderConfig>): LLMProvider {
    const config = this.resolveProviderConfig(overrideConfig);
    if (
      config.type === "anthropic" &&
      !config.anthropicApiKey &&
      this.loadSettings().anthropic?.legacySignInRemoved
    ) {
      throw new AnthropicSubscriptionTokenError(ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED);
    }
    return this.createProviderFromConfig(config);
  }

  /**
   * A digest of the saved settings a provider for this type and model is built from: keys,
   * endpoints and options. It changes when the user edits that provider's connection, so a
   * running session can tell its provider is out of date.
   */
  static providerConnectionKey(type: LLMProviderType, model: string): string {
    const config = this.resolveProviderConfig({ type, model });
    return createHash("sha256").update(JSON.stringify(config)).digest("hex");
  }

  private static resolveProviderConfig(
    overrideConfig?: Partial<LLMProviderConfig>,
  ): LLMProviderConfig {
    const settings = this.loadSettings();
    const providerType = overrideConfig?.type || settings.providerType;
    const customConfig = getCustomProviderConfig(settings.customProviders, providerType);
    const azureDeployment =
      overrideConfig?.azureDeployment ||
      settings.azure?.deployment ||
      settings.azure?.deployments?.[0];
    const azureAnthropicDeployment =
      overrideConfig?.azureAnthropicDeployment ||
      settings.azureAnthropic?.deployment ||
      settings.azureAnthropic?.deployments?.[0];
    const resolvedModel =
      providerType === "moa"
        ? normalizeModelKey(overrideConfig?.model) ||
          normalizeModelKey(settings.moa?.defaultPreset) ||
          this.getEnabledMoaPresets(settings)[0]?.id ||
          normalizeModelKey(settings.modelKey) ||
          ""
        : normalizeOpenAIModelForAuth(
            overrideConfig?.model,
            providerType === "openai" ? resolveOpenAIAuthMethod(settings.openai) : undefined,
            settings.openai?.chatgptPlanType,
          ) ||
          this.getModelId(
            settings.modelKey,
            providerType,
            settings.ollama?.model,
            settings.gemini?.model,
            settings.openrouter?.model,
            settings.deepseek?.model,
            normalizeOpenAIModelForAuth(
              settings.openai?.model,
              resolveOpenAIAuthMethod(settings.openai),
              settings.openai?.chatgptPlanType,
            ),
            azureDeployment,
            azureAnthropicDeployment,
            settings.groq?.model,
            settings.xai?.model,
            settings.kimi?.model,
            settings.customProviders,
            settings.bedrock?.model,
          );

    const routingEffort = this.getProviderRoutingSettingsNode(
      settings,
      providerType,
    )?.reasoningEffort;
    const savedOrTaskEffort = overrideConfig?.modelOptions?.reasoningEffort ?? routingEffort;
    const config: LLMProviderConfig = {
      type: providerType,
      model: resolvedModel,
      reasoningEffort:
        overrideConfig?.reasoningEffort ??
        (savedOrTaskEffort === "extra_high" ? "xhigh" : savedOrTaskEffort),
      modelOptions: overrideConfig?.modelOptions,
      // Anthropic config - from settings only
      anthropicApiKey:
        normalizeSecret(overrideConfig?.anthropicApiKey) ||
        resolveAnthropicCredential(settings.anthropic),
      anthropicReasoningEffort:
        overrideConfig?.anthropicReasoningEffort || settings.anthropic?.reasoningEffort,
      // Bedrock config - from settings only
      awsRegion: overrideConfig?.awsRegion || settings.bedrock?.region || "us-east-1",
      awsAccessKeyId: overrideConfig?.awsAccessKeyId || settings.bedrock?.accessKeyId,
      awsSecretAccessKey:
        normalizeSecret(overrideConfig?.awsSecretAccessKey) || settings.bedrock?.secretAccessKey,
      awsSessionToken: overrideConfig?.awsSessionToken || settings.bedrock?.sessionToken,
      awsProfile: overrideConfig?.awsProfile || settings.bedrock?.profile,
      // Ollama config - from settings only
      ollamaBaseUrl:
        overrideConfig?.ollamaBaseUrl || settings.ollama?.baseUrl || "http://localhost:11434",
      ollamaApiKey: normalizeSecret(overrideConfig?.ollamaApiKey) || settings.ollama?.apiKey,
      // Gemini config - from settings only
      geminiApiKey: normalizeSecret(overrideConfig?.geminiApiKey) || settings.gemini?.apiKey,
      // OpenRouter config - from settings only
      openrouterApiKey:
        normalizeSecret(overrideConfig?.openrouterApiKey) || settings.openrouter?.apiKey,
      openrouterBaseUrl: overrideConfig?.openrouterBaseUrl || settings.openrouter?.baseUrl,
      openrouterParetoMinCodingScore:
        overrideConfig?.openrouterParetoMinCodingScore ?? settings.openrouter?.paretoMinCodingScore,
      // DeepSeek config - from settings only
      deepseekApiKey: normalizeSecret(overrideConfig?.deepseekApiKey) || settings.deepseek?.apiKey,
      deepseekBaseUrl: overrideConfig?.deepseekBaseUrl || settings.deepseek?.baseUrl,
      // OpenAI config - from settings only
      openaiApiKey: normalizeSecret(overrideConfig?.openaiApiKey) || settings.openai?.apiKey,
      openaiReasoningEffort:
        overrideConfig?.openaiReasoningEffort || settings.openai?.reasoningEffort || "medium",
      openaiTextVerbosity:
        overrideConfig?.openaiTextVerbosity || settings.openai?.textVerbosity || "medium",
      openaiAccessToken:
        normalizeSecret(overrideConfig?.openaiAccessToken) || settings.openai?.accessToken,
      openaiRefreshToken: settings.openai?.refreshToken,
      openaiTokenExpiresAt: settings.openai?.tokenExpiresAt,
      // An access-token override is never a SIWC token; keep the legacy path for it.
      openaiSiwcClientId: normalizeSecret(overrideConfig?.openaiAccessToken)
        ? undefined
        : getOpenAISiwcClientId(settings),
      openaiOAuthTokenUpdater:
        overrideConfig?.openaiOAuthTokenUpdater ||
        ((tokens) => this.persistOpenAIOAuthTokens(tokens)),
      // Azure OpenAI config - from settings only
      azureApiKey: normalizeSecret(overrideConfig?.azureApiKey) || settings.azure?.apiKey,
      azureEndpoint: overrideConfig?.azureEndpoint || settings.azure?.endpoint,
      azureDeployment,
      azureApiVersion: overrideConfig?.azureApiVersion || settings.azure?.apiVersion,
      azureReasoningEffort: overrideConfig?.azureReasoningEffort || settings.azure?.reasoningEffort,
      // Azure Anthropic config - from settings only
      azureAnthropicApiKey:
        normalizeSecret(overrideConfig?.azureAnthropicApiKey) || settings.azureAnthropic?.apiKey,
      azureAnthropicEndpoint:
        overrideConfig?.azureAnthropicEndpoint || settings.azureAnthropic?.endpoint,
      azureAnthropicDeployment,
      azureAnthropicApiVersion:
        overrideConfig?.azureAnthropicApiVersion || settings.azureAnthropic?.apiVersion,
      azureAnthropicReasoningEffort:
        overrideConfig?.azureAnthropicReasoningEffort || settings.azureAnthropic?.reasoningEffort,
      // Groq config - from settings only
      groqApiKey: normalizeSecret(overrideConfig?.groqApiKey) || settings.groq?.apiKey,
      groqBaseUrl: overrideConfig?.groqBaseUrl || settings.groq?.baseUrl,
      // xAI config - from settings only
      xaiApiKey: normalizeSecret(overrideConfig?.xaiApiKey) || settings.xai?.apiKey,
      xaiAccessToken: normalizeSecret(overrideConfig?.xaiAccessToken) || settings.xai?.accessToken,
      xaiRefreshToken:
        normalizeSecret(overrideConfig?.xaiRefreshToken) || settings.xai?.refreshToken,
      xaiTokenExpiresAt: overrideConfig?.xaiTokenExpiresAt || settings.xai?.tokenExpiresAt,
      xaiTokenEndpoint: overrideConfig?.xaiTokenEndpoint || settings.xai?.tokenEndpoint,
      xaiOAuthTokenUpdater:
        overrideConfig?.xaiOAuthTokenUpdater ||
        (async (tokens) => {
          const latestSettings = this.loadSettings();
          latestSettings.xai = {
            ...latestSettings.xai,
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            tokenExpiresAt: tokens.expires_at,
            tokenEndpoint: tokens.token_endpoint,
            idToken: tokens.id_token,
            authMethod: "oauth",
          };
          this.saveSettings(latestSettings);
          this.clearCache();
        }),
      xaiBaseUrl: overrideConfig?.xaiBaseUrl || settings.xai?.baseUrl,
      // Kimi config - from settings only
      kimiApiKey: normalizeSecret(overrideConfig?.kimiApiKey) || settings.kimi?.apiKey,
      kimiBaseUrl: overrideConfig?.kimiBaseUrl || settings.kimi?.baseUrl,
      // Pi config - from settings only
      piProvider: overrideConfig?.piProvider || settings.pi?.provider,
      piApiKey: normalizeSecret(overrideConfig?.piApiKey) || settings.pi?.apiKey,
      // OpenAI-compatible config - from settings only
      openaiCompatibleApiKey:
        normalizeSecret(overrideConfig?.openaiCompatibleApiKey) ||
        settings.openaiCompatible?.apiKey,
      openaiCompatibleBaseUrl:
        overrideConfig?.openaiCompatibleBaseUrl || settings.openaiCompatible?.baseUrl,
      // Mixture-of-Agents virtual provider config
      moaDefaultPreset: overrideConfig?.moaDefaultPreset || settings.moa?.defaultPreset,
      moaPresets: overrideConfig?.moaPresets || settings.moa?.presets,
      // Custom provider config
      providerApiKey: normalizeSecret(overrideConfig?.providerApiKey) || customConfig?.apiKey,
      providerBaseUrl: overrideConfig?.providerBaseUrl || customConfig?.baseUrl,
    };

    return config;
  }

  /**
   * Create a provider from explicit config
   */
  static createProviderFromConfig(config: LLMProviderConfig): LLMProvider {
    config = normalizeProviderConfig(config);
    if (providerConfigHasSecretReferences(config)) {
      // Keys stored as vault references are read when a request is made.
      return wrapProviderWithSecretReferences(config, (resolved) =>
        this.createProviderFromConfig(resolved),
      );
    }
    const customEntry = getCustomProviderEntry(config.type);
    // Resolved vault references come back through here, so they are checked as well.
    assertNotAnthropicSubscriptionToken(
      config[customEntry ? "providerApiKey" : providerApiKeyField(config.type)],
    );
    if (customEntry) {
      const resolvedType = resolveCustomProviderId(config.type);
      const provider = createCustomProvider(config, customEntry, resolvedType);
      return wrapProviderForInference(provider, config);
    }

    let provider: LLMProvider;
    switch (config.type) {
      case "anthropic":
        provider = new AnthropicProvider(config);
        break;
      case "bedrock":
        provider = new BedrockProvider(config);
        break;
      case "ollama":
        provider = new OllamaProvider(config);
        break;
      case "gemini":
        provider = new GeminiProvider(config);
        break;
      case "openrouter":
        provider = new OpenRouterProvider(config);
        break;
      case "deepseek":
        provider = new DeepSeekProvider(config);
        break;
      case "openai":
        provider = new OpenAIProvider(config);
        break;
      case "azure":
        provider = new AzureOpenAIProvider(config);
        break;
      case "azure-anthropic":
        provider = new AzureAnthropicProvider(config);
        break;
      case "groq":
        provider = new GroqProvider(config);
        break;
      case "xai":
      case "xai-oauth":
        provider = new XAIProvider(config);
        break;
      case "kimi":
        provider = new KimiProvider(config);
        break;
      case "pi":
        provider = new PiProvider(config);
        break;
      case "openai-compatible": {
        const baseUrl = config.openaiCompatibleBaseUrl || "http://localhost:1234/v1";
        const ProviderClass = isOpenCodeBaseUrl(baseUrl)
          ? OpenCodeProvider
          : OpenAICompatibleProvider;
        provider = new ProviderClass({
          diagnosticFetch: config.diagnosticFetch,
          type: "openai-compatible",
          providerName: "OpenAI-Compatible",
          apiKey: config.openaiCompatibleApiKey || "",
          baseUrl,
          defaultModel: config.model,
        });
        break;
      }
      case "moa": {
        const settings = this.loadSettings();
        provider = new MoaProvider({
          defaultPreset: config.model || config.moaDefaultPreset,
          presets: config.moaPresets || settings.moa?.presets,
          resolveSlot: (slot: MoaModelSlot) => this.resolveMoaSlotCandidates(settings, slot),
        });
        break;
      }
      default:
        throw new Error(`Unknown provider type: ${config.type}`);
    }

    return wrapProviderForInference(provider, config);
  }

  /**
   * Get the model ID for a provider
   */
  static getModelId(
    modelKey: ModelKey | string,
    providerType: LLMProviderType,
    ollamaModel?: string,
    geminiModel?: string,
    openrouterModel?: string,
    deepseekModel?: string,
    openaiModel?: string,
    azureDeployment?: string,
    azureAnthropicDeployment?: string,
    groqModel?: string,
    xaiModel?: string,
    kimiModel?: string,
    customProviders?: Record<string, CustomProviderConfig>,
    bedrockModel?: string,
  ): string {
    const providerModelKey =
      providerType === "anthropic" && typeof modelKey === "string"
        ? normalizeAnthropicModelKey(modelKey)
        : modelKey;
    const customEntry = getCustomProviderEntry(providerType);
    if (customEntry) {
      const customConfig = getCustomProviderConfig(customProviders, providerType);
      return customConfig?.model || customEntry.defaultModel;
    }

    // For Ollama, use the specific Ollama model if provided
    if (providerType === "ollama") {
      return ollamaModel || "gpt-oss:20b";
    }

    // For Gemini, use the specific Gemini model if provided or default
    if (providerType === "gemini") {
      return geminiModel || GEMINI_DEFAULT_MODEL;
    }

    // For OpenRouter, use the specific model if provided or default
    if (providerType === "openrouter") {
      return openrouterModel || OPENROUTER_DEFAULT_MODEL;
    }

    // For DeepSeek, use the specific model if provided or default
    if (providerType === "deepseek") {
      return deepseekModel || "deepseek-chat";
    }

    // For OpenAI, use the specific model if provided or default
    if (providerType === "openai") {
      return openaiModel || "gpt-6-astra";
    }

    // For Azure OpenAI, use the deployment name
    if (providerType === "azure") {
      return azureDeployment || "";
    }

    // For Azure Anthropic, use the deployment name
    if (providerType === "azure-anthropic") {
      return azureAnthropicDeployment || "";
    }

    // For Groq, use the specific model if provided or default
    if (providerType === "groq") {
      return groqModel || GROQ_DEFAULT_MODEL;
    }

    // For xAI, use the specific model if provided or default
    if (providerType === "xai" || providerType === "xai-oauth") {
      return xaiModel || "grok-4.3";
    }

    // For Kimi, use the specific model if provided or default
    if (providerType === "kimi") {
      return kimiModel || KIMI_DEFAULT_MODEL;
    }

    // For Pi, use the specific model from settings
    if (providerType === "pi") {
      const settings = this.loadSettings();
      return settings.pi?.model || DEFAULT_PI_MODEL;
    }

    // For OpenAI-compatible, use the specific model from settings
    if (providerType === "openai-compatible") {
      const settings = this.loadSettings();
      return settings.openaiCompatible?.model || "";
    }

    if (providerType === "moa") {
      return typeof modelKey === "string" ? modelKey.trim() : "";
    }

    // For Bedrock, prefer an explicit Bedrock model ID if configured.
    if (providerType === "bedrock") {
      const configuredBedrockModel = bedrockModel?.trim();
      if (configuredBedrockModel) {
        return configuredBedrockModel;
      }

      if (typeof modelKey === "string") {
        const trimmedModelKey = modelKey.trim();
        if (trimmedModelKey.startsWith("anthropic.") || trimmedModelKey.startsWith("us.")) {
          return trimmedModelKey;
        }
      }

      const mappedBedrockModel = MODELS[modelKey as ModelKey]?.bedrock;
      if (mappedBedrockModel) {
        return mappedBedrockModel;
      }

      if (typeof modelKey === "string" && modelKey.trim().length > 0) {
        return modelKey.trim();
      }
    }

    if (providerType === "anthropic" && typeof modelKey === "string") {
      const trimmedModelKey = modelKey.trim();
      if (trimmedModelKey.startsWith("claude-")) {
        return normalizeAnthropicModelId(trimmedModelKey);
      }
    }

    // For other providers, look up in MODELS
    const model = MODELS[providerModelKey as ModelKey];
    if (!model) {
      throw new Error(`Unknown model: ${providerModelKey}`);
    }
    const resolvedModel = model[providerType as "anthropic" | "bedrock"];
    return providerType === "anthropic" ? normalizeAnthropicModelId(resolvedModel) : resolvedModel;
  }

  /**
   * Get display name for a model
   */
  static getModelDisplayName(modelKey: ModelKey): string {
    return MODELS[modelKey]?.displayName || modelKey;
  }

  /**
   * Get all available models
   */
  static getAvailableModels(): Array<{ key: ModelKey; displayName: string }> {
    return Object.entries(MODELS).map(([key, value]) => ({
      key: key as ModelKey,
      displayName: value.displayName,
    }));
  }

  /**
   * Get available providers based on saved settings configuration
   * Note: Environment variables are no longer checked for security reasons.
   */
  static getAvailableProviders(): Array<{
    type: LLMProviderType;
    name: string;
    configured: boolean;
  }> {
    const settings = this.loadSettings();

    const builtIns = [
      {
        type: "openrouter" as LLMProviderType,
        name: "OpenRouter",
        configured: !!settings.openrouter?.apiKey,
      },
      {
        type: "openai" as LLMProviderType,
        name: "OpenAI",
        configured: !!(settings.openai?.apiKey || settings.openai?.accessToken),
      },
      {
        type: "moa" as LLMProviderType,
        name: "Mixture of Agents",
        configured: this.isProviderConfigured(settings, "moa"),
      },
      {
        type: "anthropic" as LLMProviderType,
        name: "Claude",
        configured: !!resolveAnthropicCredential(settings.anthropic),
      },
      {
        type: "gemini" as LLMProviderType,
        name: "Google Gemini",
        configured: !!settings.gemini?.apiKey,
      },
      {
        type: "deepseek" as LLMProviderType,
        name: "DeepSeek",
        configured: !!settings.deepseek?.apiKey,
      },
      {
        type: "azure" as LLMProviderType,
        name: "Azure OpenAI",
        configured: !!(
          settings.azure?.apiKey &&
          settings.azure?.endpoint &&
          (settings.azure?.deployment || settings.azure?.deployments?.length)
        ),
      },
      {
        type: "azure-anthropic" as LLMProviderType,
        name: "Azure Anthropic",
        configured: !!(
          settings.azureAnthropic?.apiKey &&
          settings.azureAnthropic?.endpoint &&
          (settings.azureAnthropic?.deployment || settings.azureAnthropic?.deployments?.length)
        ),
      },
      {
        type: "groq" as LLMProviderType,
        name: "Groq",
        configured: !!settings.groq?.apiKey,
      },
      {
        type: "xai" as LLMProviderType,
        name: "xAI API",
        configured: !!settings.xai?.apiKey,
      },
      {
        type: "xai-oauth" as LLMProviderType,
        name: "Grok OAuth",
        configured: !!(settings.xai?.accessToken && settings.xai?.refreshToken),
      },
      {
        type: "kimi" as LLMProviderType,
        name: "Kimi",
        configured: !!settings.kimi?.apiKey,
      },
      {
        type: "bedrock" as LLMProviderType,
        name: "AWS Bedrock",
        configured: !!(
          settings.bedrock?.accessKeyId ||
          settings.bedrock?.profile ||
          settings.bedrock?.useDefaultCredentials ||
          settings.bedrock?.region
        ),
      },
      {
        type: "ollama" as LLMProviderType,
        name: "Ollama (Local)",
        configured: !!(settings.ollama?.baseUrl || settings.ollama?.model),
      },
      {
        type: "pi" as LLMProviderType,
        name: "Pi (Unified)",
        configured: !!(settings.pi?.apiKey && settings.pi?.provider),
      },
      {
        type: "openai-compatible" as LLMProviderType,
        name: "OpenAI-Compatible",
        configured: !!(settings.openaiCompatible?.baseUrl && settings.openaiCompatible?.model),
      },
    ];

    const customProviders = CUSTOM_PROVIDER_CATALOG.map((entry: ProviderCatalogEntry) => {
      const config = getCustomProviderConfig(settings.customProviders, entry.id);
      return {
        type: entry.id,
        name: entry.name,
        configured: isCustomProviderConfigured(entry, config),
      };
    });

    return [...builtIns, ...customProviders];
  }

  /**
   * Get current configuration status
   */
  static getConfigStatus(): {
    currentProvider: LLMProviderType;
    currentModel: string;
    currentReasoningEffort?: LLMReasoningEffort;
    providers: Array<{
      type: LLMProviderType;
      name: string;
      configured: boolean;
      reasoningEffort?: LLMReasoningEffort;
      automatedTaskModelKey?: string;
      routedModels?: { strong: string; cheap: string };
    }>;
    models: Array<{
      key: string;
      displayName: string;
      description: string;
      reasoningEfforts?: LLMReasoningEffort[];
    }>;
    routing?: {
      currentProvider: LLMProviderType;
      currentModel: string;
      activeProvider: LLMProviderType;
      activeModel: string;
      routeReason:
        | "manual_override"
        | "profile_routing"
        | "automatic_execution"
        | "verification"
        | "fallback"
        | "provider_outage"
        | "quota"
        | "model_capability"
        | "unknown";
      fallbackChain: Array<{
        providerType: LLMProviderType;
        modelKey: string;
        reason: string;
        attemptedAt: number;
        success: boolean;
        error?: string;
      }>;
      fallbackOccurred: boolean;
      manualOverride: boolean;
      profileHint?: LlmProfile;
      updatedAt: number;
    };
  } {
    const settings = this.loadSettings();
    const modelStatus = this.getProviderModelStatus(settings);
    const routingSettings = this.getProviderRoutingSettings(settings, settings.providerType);
    const currentModel = modelStatus.currentModel;
    const routed = this.getRoutedModels(settings, settings.providerType);
    return {
      currentProvider: settings.providerType,
      currentModel,
      currentReasoningEffort: routingSettings.reasoningEffort,
      // Each provider's saved effort, so a conversation pinned to another provider shows it.
      providers: this.getAvailableProviders().map((provider) => {
        const effort = this.getProviderRoutingSettings(settings, provider.type).reasoningEffort;
        const automated = this.automatedTaskModelKeyFor(settings, provider.type);
        const routedModels = this.getRoutedModels(settings, provider.type);
        return {
          ...provider,
          ...(effort ? { reasoningEffort: effort } : {}),
          ...(automated ? { automatedTaskModelKey: automated } : {}),
          ...(routedModels ? { routedModels } : {}),
        };
      }),
      models: modelStatus.models,
      routing: {
        currentProvider: settings.providerType,
        currentModel,
        activeProvider: settings.providerType,
        activeModel: routed?.cheap ?? currentModel,
        routeReason: routed ? "profile_routing" : "manual_override",
        fallbackChain: [],
        fallbackOccurred: false,
        manualOverride: false,
        profileHint: this.getEffectiveModelProfile(
          settings,
          settings.providerType,
          routed?.cheap ?? currentModel,
        ),
        updatedAt: Date.now(),
      },
    };
  }

  /**
   * Get the currently selected provider type
   */
  static getSelectedProvider(): LLMProviderType {
    const settings = this.loadSettings();
    return settings.providerType;
  }

  /**
   * Get the currently selected model key
   */
  static getSelectedModel(): string {
    const settings = this.loadSettings();
    return this.getProviderModelStatus(settings).currentModel;
  }

  /**
   * Get model list and selected model for the active provider.
   * This is the shared source of truth used by both renderer IPC and gateway commands.
   */
  static getProviderModelStatus(settings: LLMSettings): {
    currentModel: string;
    models: CachedModelInfo[];
  } {
    const resolvedProviderType = resolveCustomProviderId(settings.providerType);
    const attachMetadata = (models: CachedModelInfo[]) =>
      withLlmModelSelectionMetadata(
        settings.providerType,
        models,
        settings.providerType === "openai" ? resolveOpenAIAuthMethod(settings.openai) : undefined,
      ).map((model) =>
        settings.providerType === "openai"
          ? { ...model, openaiAuthMethod: resolveOpenAIAuthMethod(settings.openai) }
          : model,
      );
    const customEntry = CUSTOM_PROVIDER_MAP.get(resolvedProviderType as Any);
    const ensureCurrentModel = (
      modelList: CachedModelInfo[],
      modelKey: string,
      description = "Selected model",
    ) => {
      if (!modelKey || modelList.some((model) => model.key === modelKey)) {
        return modelList;
      }
      // For Bedrock, try to format the raw model ID into a readable display name
      const displayName =
        settings.providerType === "bedrock" ? this.formatBedrockProfileName(modelKey) : modelKey;
      return [
        {
          key: modelKey,
          displayName,
          description,
        },
        ...modelList,
      ];
    };

    if (customEntry) {
      const customConfig =
        settings.customProviders?.[resolvedProviderType] ||
        settings.customProviders?.[settings.providerType];

      const storedModel = customConfig?.model;
      const currentModel = storedModel || customEntry.defaultModel || "";
      const cachedModels =
        customConfig?.cachedModels && customConfig.cachedModels.length > 0
          ? customConfig.cachedModels
          : currentModel
            ? [
                getBundledModelInfo(currentModel) || {
                  key: currentModel,
                  displayName: currentModel,
                  description: customEntry.description || `${customEntry.name} model`,
                },
              ]
            : [];
      const modelList = mergeCustomProviderModels(
        customEntry,
        cachedModels,
        getKnownCustomProviderModels(customEntry),
      );
      return {
        currentModel,
        models: attachMetadata(
          ensureCurrentModel(
            modelList,
            currentModel,
            customEntry.description || `${customEntry.name} model`,
          ),
        ),
      };
    }

    switch (settings.providerType) {
      case "bedrock": {
        const fallbackModel = MODELS[settings.modelKey as ModelKey]?.bedrock;
        const currentModel = settings.bedrock?.model || fallbackModel || settings.modelKey;
        const modelList =
          settings.cachedBedrockModels && settings.cachedBedrockModels.length > 0
            ? settings.cachedBedrockModels
            : Object.values(MODELS).map((value) => ({
                key: value.bedrock,
                displayName: value.displayName,
                description: value.displayName.toLowerCase().includes("opus")
                  ? "Most capable for complex work"
                  : value.displayName.toLowerCase().includes("sonnet")
                    ? "Balanced performance and speed"
                    : "Fast and efficient",
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "gemini": {
        const currentModel = settings.gemini?.model || GEMINI_DEFAULT_MODEL;
        const modelList =
          settings.cachedGeminiModels && settings.cachedGeminiModels.length > 0
            ? settings.cachedGeminiModels
            : Object.values(GEMINI_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        const neon = GEMINI_MODELS[GEMINI_NEON_MODEL.id];
        return {
          currentModel,
          models: attachMetadata(
            ensureCurrentModel(
              modelList.some(({ key }) => isGeminiNeonModel(key))
                ? modelList
                : [
                    ...modelList,
                    { key: neon.id, displayName: neon.displayName, description: neon.description },
                  ],
              currentModel,
            ),
          ),
        };
      }

      case "openrouter": {
        const currentModel = settings.openrouter?.model || OPENROUTER_DEFAULT_MODEL;
        let modelList =
          settings.cachedOpenRouterModels && settings.cachedOpenRouterModels.length > 0
            ? settings.cachedOpenRouterModels
            : Object.values(OPENROUTER_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        const releaseModels = [
          OPENROUTER_MODELS[GEMINI_NEON_MODEL.gatewayId],
          OPENROUTER_MODELS[QWEN4_MAX_MODEL.openRouterId],
          OPENROUTER_MODELS["openai/gpt-6.1-terra"],
          OPENROUTER_MODELS[GPT_6_3_ASTRA_MODEL.gatewayId],
          OPENROUTER_MODELS["openai/gpt-6.2-astra"],
          OPENROUTER_MODELS["openai/gpt-6.2-sol"],
          OPENROUTER_MODELS["anthropic/claude-fable-5.2"],
          ...CLAUDE_5_6_MODELS.map(({ gatewayId }) => OPENROUTER_MODELS[gatewayId]),
        ];
        modelList = [
          ...modelList,
          ...releaseModels
            .filter(({ id }) => !modelList.some(({ key }) => key === id))
            .map(({ id, displayName, description }) => ({ key: id, displayName, description })),
        ];
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "deepseek": {
        const currentModel = settings.deepseek?.model || "deepseek-chat";
        const modelList =
          settings.cachedDeepSeekModels && settings.cachedDeepSeekModels.length > 0
            ? settings.cachedDeepSeekModels
            : Object.values(DEEPSEEK_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "openai": {
        const authMethod = resolveOpenAIAuthMethod(settings.openai);
        const hasPlanCatalog = authMethod === "oauth" && settings.openai?.oauthVariant === "siwc";
        const currentModel =
          normalizeOpenAIModelForAuth(
            settings.openai?.model,
            authMethod,
            settings.openai?.chatgptPlanType,
          ) || "gpt-6-astra";
        const fixedEffortModels = GPT_6_FIXED_EFFORT_MODELS.map(({ id, name, description }) => ({
          key: id,
          displayName: name,
          description,
        }));
        const defaultOpenAIModels =
          authMethod === "oauth"
            ? [
                {
                  key: "gpt-6-astra",
                  displayName: "GPT-6 Astra",
                  description: "GPT-6 Astra for ChatGPT subscription access",
                },
                ...fixedEffortModels,
                {
                  key: "gpt-6.1-sol",
                  displayName: "GPT-6.1 Sol",
                  description: "GPT-6.1 Sol for ChatGPT subscription access",
                },
                {
                  key: "gpt-6.1-terra",
                  displayName: "GPT-6.1 Terra",
                  description: "GPT-6.1 Terra for ChatGPT subscription access",
                },
                {
                  key: "gpt-6-sol",
                  displayName: "GPT-6 Sol",
                  description: "GPT-6 Sol for ChatGPT subscription access",
                },
                {
                  key: "gpt-6-luna",
                  displayName: "GPT-6 Luna",
                  description: "GPT-6 Luna for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.6-sol",
                  displayName: "GPT-5.6 Sol",
                  description: "GPT-5.6 Sol for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.6-terra",
                  displayName: "GPT-5.6 Terra",
                  description: "GPT-5.6 Terra for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.6-luna",
                  displayName: "GPT-5.6 Luna",
                  description: "GPT-5.6 Luna for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.5",
                  displayName: "GPT-5.5",
                  description: "Latest ChatGPT/Codex subscription model",
                },
                {
                  key: "gpt-5.4",
                  displayName: "GPT-5.4",
                  description: "Current Codex model for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.4-mini",
                  displayName: "GPT-5.4 Mini",
                  description: "Fast GPT-5.4 model for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.4-nano",
                  displayName: "GPT-5.4 Nano",
                  description: "Fastest GPT-5.4 model for ChatGPT subscription access",
                },
                {
                  key: "gpt-5.3-codex-spark",
                  displayName: "GPT-5.3 Codex Spark",
                  description: "Entitlement-dependent Codex Spark model",
                },
              ]
            : [
                {
                  key: "gpt-6-astra",
                  displayName: "GPT-6 Astra",
                  description: "Flagship model for complex reasoning and coding",
                },
                ...fixedEffortModels,
                {
                  key: "gpt-6.1-sol",
                  displayName: "GPT-6.1 Sol",
                  description: "Complex coding and agentic workflows",
                },
                {
                  key: "gpt-6.1-terra",
                  displayName: "GPT-6.1 Terra",
                  description: "Visual reasoning, computer use, and writing",
                },
                {
                  key: "gpt-6-sol",
                  displayName: "GPT-6 Sol",
                  description: "Complex coding and agentic workflows",
                },
                {
                  key: "gpt-6-luna",
                  displayName: "GPT-6 Luna",
                  description: "Efficient focused tasks",
                },
                {
                  key: "gpt-4o",
                  displayName: "GPT-4o",
                  description: "Most capable model for complex tasks",
                },
                {
                  key: "gpt-4o-mini",
                  displayName: "GPT-4o Mini",
                  description: "Fast and affordable for most tasks",
                },
                {
                  key: "gpt-4-turbo",
                  displayName: "GPT-4 Turbo",
                  description: "Previous generation flagship",
                },
                {
                  key: "gpt-3.5-turbo",
                  displayName: "GPT-3.5 Turbo",
                  description: "Fast and cost-effective",
                },
                {
                  key: "o1",
                  displayName: "o1",
                  description: "Advanced reasoning model",
                },
                {
                  key: "o1-mini",
                  displayName: "o1 Mini",
                  description: "Fast reasoning model",
                },
              ];
        const cachedModels = settings.cachedOpenAIModels;
        const modelList =
          cachedModels && cachedModels.length > 0
            ? [
                ...defaultOpenAIModels
                  .filter(
                    ({ key }) =>
                      ["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"].includes(key) ||
                      (!hasPlanCatalog && isGpt6FixedEffortModel(key)),
                  )
                  .filter((model) => !cachedModels.some((cached) => cached.key === model.key)),
                ...cachedModels,
              ]
            : defaultOpenAIModels;
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "azure": {
        const deployments = (settings.azure?.deployments || []).filter(Boolean);
        const currentModel = settings.azure?.deployment || deployments[0] || "deployment-name";
        const modelList = deployments.map((deployment) => ({
          key: deployment,
          displayName: deployment,
          description: "Azure OpenAI deployment",
        }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "azure-anthropic": {
        const deployments = (settings.azureAnthropic?.deployments || []).filter(Boolean);
        const currentModel =
          settings.azureAnthropic?.deployment || deployments[0] || "claude-opus-4-6";
        const modelList = deployments.length
          ? deployments.map((d) => ({
              key: d,
              displayName: d,
              description: "Azure Anthropic deployment",
            }))
          : [
              ...CLAUDE_5_6_MODELS.map(({ id, name }) => ({
                key: id,
                displayName: name,
                description: "Azure Anthropic",
              })),
              {
                key: "claude-opus-4-6",
                displayName: "Claude Opus 4.6",
                description: "Azure Anthropic",
              },
              {
                key: "claude-sonnet-4-6",
                displayName: "Claude Sonnet 4.6",
                description: "Azure Anthropic",
              },
              {
                key: "claude-haiku-4-6",
                displayName: "Claude Haiku 4.6",
                description: "Azure Anthropic",
              },
            ];
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "ollama": {
        const currentModel = settings.ollama?.model || "llama3.2";
        const modelList =
          settings.cachedOllamaModels && settings.cachedOllamaModels.length > 0
            ? settings.cachedOllamaModels
            : Object.entries(OLLAMA_MODELS).map(([key, value]) => ({
                key,
                displayName: value.displayName,
                description: `${value.size} parameter model`,
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "anthropic": {
        const currentModel = normalizeAnthropicModelKey(settings.modelKey);
        let modelList =
          settings.cachedAnthropicModels && settings.cachedAnthropicModels.length > 0
            ? settings.cachedAnthropicModels.filter(
                (model) => !isRetiredAnthropicModelReference(model.key),
              )
            : [
                ...CLAUDE_5_6_MODELS.map(({ key, shortName, description }) => ({
                  key,
                  displayName: shortName,
                  description,
                })),
                {
                  key: "opus-5-5",
                  displayName: "Opus 5.5",
                  description: "Most capable model for complex tasks",
                },
                {
                  key: "sonnet-5-5",
                  displayName: "Sonnet 5.5",
                  description: "Best model for everyday coding tasks",
                },
                {
                  key: "opus-4-6",
                  displayName: "Opus 4.6",
                  description: "Previous Opus model",
                },
                {
                  key: "sonnet-4-6",
                  displayName: "Sonnet 4.6",
                  description: "Previous Sonnet model",
                },
                {
                  key: "haiku-4-5",
                  displayName: "Haiku 4.5",
                  description: "Fastest Claude model",
                },
                {
                  key: "sonnet-4",
                  displayName: "Sonnet 4",
                  description: "Older Claude 4 model",
                },
              ];
        // A list cached before the 5.6 release lacks these models, or holds the bare API id.
        const missingModels = CLAUDE_5_6_MODELS.filter(
          (model) => !modelList.some(({ key }) => key === model.key || key === model.id),
        );
        modelList = [
          ...modelList,
          ...missingModels.map(({ key, shortName, description }) => ({
            key,
            displayName: shortName,
            description,
          })),
        ];
        if (!modelList.some(({ key }) => key === FABLE_5_2_MODEL.id)) {
          modelList = [
            ...modelList,
            {
              key: FABLE_5_2_MODEL.id,
              displayName: FABLE_5_2_MODEL.name,
              description: FABLE_5_2_MODEL.description,
            },
          ];
        }
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "groq": {
        const currentModel = settings.groq?.model || GROQ_DEFAULT_MODEL;
        const modelList =
          settings.cachedGroqModels && settings.cachedGroqModels.length > 0
            ? settings.cachedGroqModels
            : Object.values(GROQ_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "xai":
      case "xai-oauth": {
        const currentModel = settings.xai?.model || "grok-4.3";
        const modelList =
          settings.cachedXaiModels && settings.cachedXaiModels.length > 0
            ? settings.cachedXaiModels
            : Object.values(XAI_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "kimi": {
        const currentModel = settings.kimi?.model || KIMI_DEFAULT_MODEL;
        const modelList =
          settings.cachedKimiModels && settings.cachedKimiModels.length > 0
            ? settings.cachedKimiModels
            : Object.values(KIMI_MODELS).map((value) => ({
                key: value.id,
                displayName: value.displayName,
                description: value.description,
              }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "pi": {
        const currentModel = settings.pi?.model || DEFAULT_PI_MODEL;
        const modelList =
          settings.cachedPiModels && settings.cachedPiModels.length > 0
            ? settings.cachedPiModels
            : [
                {
                  key: currentModel,
                  displayName: currentModel,
                  description: "Selected Pi model",
                },
              ];
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel, "Selected Pi model")),
        };
      }

      case "openai-compatible": {
        const currentModel = settings.openaiCompatible?.model || "";
        const modelList =
          settings.cachedOpenAICompatibleModels && settings.cachedOpenAICompatibleModels.length > 0
            ? settings.cachedOpenAICompatibleModels
            : currentModel
              ? [
                  {
                    key: currentModel,
                    displayName: currentModel,
                    description: "OpenAI-compatible model",
                  },
                ]
              : [];
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }

      case "moa": {
        const enabledPresets = this.getEnabledMoaPresets(settings);
        const currentModel =
          normalizeModelKey(settings.moa?.defaultPreset) || enabledPresets[0]?.id || "";
        const modelList = enabledPresets.map((preset) => ({
          key: preset.id,
          displayName: preset.name || preset.id,
          description:
            preset.description ||
            `${preset.referenceModels?.length || 0} advisors, ${preset.aggregator.providerType}/${preset.aggregator.modelKey} aggregator`,
        }));
        return {
          currentModel,
          models: attachMetadata(
            ensureCurrentModel(modelList, currentModel, "Mixture of Agents preset"),
          ),
        };
      }

      default: {
        const currentModel = settings.modelKey;
        const modelList = Object.entries(MODELS).map(([key, value]) => ({
          key,
          displayName: value.displayName,
          description: "Claude model",
        }));
        return {
          currentModel,
          models: attachMetadata(ensureCurrentModel(modelList, currentModel)),
        };
      }
    }
  }

  /**
   * Apply a model selection to provider-specific settings.
   */
  static applyModelSelection(
    settings: LLMSettings,
    modelKey: string,
    providerTypeOverride?: LLMProviderType,
  ): LLMSettings {
    const providerType = providerTypeOverride || settings.providerType;
    const updated: LLMSettings = { ...settings, providerType };
    const resolvedProviderType = resolveCustomProviderId(providerType);

    if (CUSTOM_PROVIDER_IDS.has(resolvedProviderType as Any)) {
      const existing = settings.customProviders?.[resolvedProviderType] || {};
      updated.customProviders = {
        ...settings.customProviders,
        [resolvedProviderType]: {
          ...existing,
          model: modelKey,
        },
      };
      return updated;
    }

    switch (providerType) {
      case "gemini":
        updated.gemini = { ...settings.gemini, model: modelKey };
        break;
      case "openrouter":
        updated.openrouter = { ...settings.openrouter, model: modelKey };
        break;
      case "deepseek":
        updated.deepseek = { ...settings.deepseek, model: modelKey };
        break;
      case "ollama":
        updated.ollama = { ...settings.ollama, model: modelKey };
        break;
      case "openai":
        updated.openai = { ...settings.openai, model: modelKey };
        break;
      case "azure": {
        const existingDeployments = (settings.azure?.deployments || []).filter(Boolean);
        const nextDeployments = existingDeployments.includes(modelKey)
          ? existingDeployments
          : [modelKey, ...existingDeployments];
        updated.azure = {
          ...settings.azure,
          deployment: modelKey,
          deployments: nextDeployments.length > 0 ? nextDeployments : undefined,
        };
        break;
      }
      case "azure-anthropic": {
        const existingDeployments = (settings.azureAnthropic?.deployments || []).filter(Boolean);
        const nextDeployments = existingDeployments.includes(modelKey)
          ? existingDeployments
          : [modelKey, ...existingDeployments];
        updated.azureAnthropic = {
          ...settings.azureAnthropic,
          deployment: modelKey,
          deployments: nextDeployments.length > 0 ? nextDeployments : undefined,
        };
        break;
      }
      case "groq":
        updated.groq = { ...settings.groq, model: modelKey };
        break;
      case "xai":
      case "xai-oauth":
        updated.xai = { ...settings.xai, model: modelKey };
        break;
      case "kimi":
        updated.kimi = { ...settings.kimi, model: modelKey };
        break;
      case "pi":
        updated.pi = { ...settings.pi, model: modelKey };
        break;
      case "openai-compatible":
        updated.openaiCompatible = {
          ...settings.openaiCompatible,
          model: modelKey,
        };
        break;
      case "moa":
        updated.moa = {
          ...settings.moa,
          defaultPreset: modelKey,
        };
        updated.modelKey = modelKey as ModelKey;
        break;
      case "anthropic":
        updated.modelKey = modelKey as ModelKey;
        break;
      case "bedrock": {
        const knownBedrockEntry = Object.entries(MODELS).find(
          ([, value]) => value.bedrock === modelKey,
        );
        const resolvedBedrockModel = knownBedrockEntry
          ? knownBedrockEntry[1].bedrock
          : MODELS[modelKey as ModelKey]?.bedrock || modelKey;

        updated.bedrock = {
          ...settings.bedrock,
          model: resolvedBedrockModel,
        };

        if (knownBedrockEntry) {
          updated.modelKey = knownBedrockEntry[0] as ModelKey;
        } else if (MODELS[modelKey as ModelKey]) {
          updated.modelKey = modelKey as ModelKey;
        }
        break;
      }
      default:
        updated.modelKey = modelKey as ModelKey;
        break;
    }

    return updated;
  }

  static applyReasoningEffortSelection(
    settings: LLMSettings,
    providerType: LLMProviderType,
    reasoningEffort?: LLMReasoningEffort,
  ): LLMSettings {
    if (!reasoningEffort) return settings;

    if (providerType === "azure") {
      const azureReasoningEffort: AzureReasoningEffort =
        reasoningEffort === "ultra" ? "extra_high" : reasoningEffort;
      return {
        ...settings,
        azure: {
          ...settings.azure,
          reasoningEffort: azureReasoningEffort,
        },
      };
    }

    const resolvedProviderType = resolveCustomProviderId(providerType);
    if (CUSTOM_PROVIDER_IDS.has(resolvedProviderType as Any)) {
      const existing = settings.customProviders?.[resolvedProviderType] || {};
      return {
        ...settings,
        customProviders: {
          ...settings.customProviders,
          [resolvedProviderType]: {
            ...existing,
            reasoningEffort,
          },
        },
      };
    }

    const patchProviderRouting = <K extends keyof LLMSettings>(key: K): LLMSettings => ({
      ...settings,
      [key]: {
        ...(settings[key] as Record<string, unknown> | undefined),
        reasoningEffort,
      },
    });

    switch (providerType) {
      case "anthropic":
        return patchProviderRouting("anthropic");
      case "bedrock":
        return patchProviderRouting("bedrock");
      case "ollama":
        return patchProviderRouting("ollama");
      case "gemini":
        return patchProviderRouting("gemini");
      case "openrouter":
        return patchProviderRouting("openrouter");
      case "deepseek":
        return patchProviderRouting("deepseek");
      case "openai":
        return patchProviderRouting("openai");
      case "azure-anthropic":
        return patchProviderRouting("azureAnthropic");
      case "groq":
        return patchProviderRouting("groq");
      case "xai":
      case "xai-oauth":
        return patchProviderRouting("xai");
      case "kimi":
        return patchProviderRouting("kimi");
      case "pi":
        return patchProviderRouting("pi");
      case "openai-compatible":
        return patchProviderRouting("openaiCompatible");
      default:
        return settings;
    }
  }

  /**
   * Get the current LLM settings
   */
  static getSettings(): LLMSettings {
    return this.loadSettings();
  }

  /**
   * Test a provider configuration
   */
  static async testProvider(
    config: LLMProviderConfig,
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const provider = this.createProviderFromConfig(config);
      return await provider.testConnection();
    } catch (error: Any) {
      return {
        success: false,
        error: error.message || "Failed to create provider",
      };
    }
  }

  /**
   * Format verbose AWS Bedrock inference profile names into concise display names.
   *
   * Handles both human-readable profile names and raw Bedrock model IDs:
   *   "US Anthropic Claude Opus 4.6"               → "Opus 4.6 US"
   *   "Global Anthropic Claude Sonnet 4.6"          → "Sonnet 4.6 GL"
   *   "US Anthropic Claude 3.5 Sonnet"              → "Sonnet 3.5 US"
   *   "US Claude Opus 4"                            → "Opus 4 US"
   *   "GLOBAL Anthropic Claude Haiku 4.5"           → "Haiku 4.5 GL"
   *   "us.anthropic.claude-sonnet-4-6-v1:0"         → "Sonnet 4.6 US"
   *   "anthropic.claude-opus-4-5-20251101"           → "Opus 4.5"
   *   "eu.anthropic.claude-3-5-sonnet-20241022-v2:0" → "Sonnet 3.5 EU"
   */
  private static formatBedrockProfileName(rawName: string): string {
    const name = rawName.trim();
    if (!name) return name;

    // Try to parse raw Bedrock model IDs first (e.g. "us.anthropic.claude-opus-4-5-20251101-v1:0")
    const idResult = this.formatBedrockModelId(name);
    if (idResult) return idResult;

    // Extract region prefix (US / Global / EU / AP / SA etc.)
    let regionTag = "";
    let rest = name;
    const regionMatch = name.match(/^(US|Global|EU|AP(?:-\w+)?|SA)\s+/i);
    if (regionMatch) {
      const prefix = regionMatch[1].toUpperCase();
      regionTag = prefix === "GLOBAL" ? "GL" : prefix;
      rest = name.slice(regionMatch[0].length);
    }

    // Strip "Anthropic" and "Claude" keywords
    rest = rest
      .replace(/\bAnthropic\b/gi, "")
      .replace(/\bClaude\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    // Extract model family and version from whatever remains.
    // Handles both "Family Version" (Opus 4.6) and "Version Family" (3.5 Sonnet).
    const families = ["Opus", "Sonnet", "Haiku", "Fable"];
    let family = "";
    let version = "";

    for (const f of families) {
      // Pattern: "Family Version" e.g. "Opus 4.6"
      const fv = rest.match(new RegExp(`\\b${f}\\s+([\\d.]+)`, "i"));
      if (fv) {
        family = f;
        version = fv[1];
        break;
      }
      // Pattern: "Version Family" e.g. "3.5 Sonnet"
      const vf = rest.match(new RegExp(`([\\d.]+)\\s+${f}`, "i"));
      if (vf) {
        family = f;
        version = vf[1];
        break;
      }
    }

    if (family && version) {
      return regionTag ? `${family} ${version} ${regionTag}` : `${family} ${version}`;
    }

    // Couldn't parse — return cleaned-up name with region suffix if available
    return regionTag ? `${rest} ${regionTag}` : name;
  }

  /**
   * Parse a raw Bedrock model/inference-profile ID into a concise display name.
   *
   * Examples:
   *   "us.anthropic.claude-sonnet-4-6-v1:0"           → "Sonnet 4.6 US"
   *   "eu.anthropic.claude-3-5-sonnet-20241022-v2:0"   → "Sonnet 3.5 EU"
   *   "anthropic.claude-opus-4-5-20251101"              → "Opus 4.5"
   *   "us.anthropic.claude-3-5-haiku-20241022-v1:0"    → "Haiku 3.5 US"
   *
   * Returns null if the string doesn't look like a Bedrock model ID.
   */
  private static formatBedrockModelId(raw: string): string | null {
    // Match Bedrock model ID patterns:
    //  [region.]anthropic.claude-<family>-<version>[-date][-vN:M]
    //  [region.]anthropic.claude-<version>-<family>[-date][-vN:M]
    const idMatch = raw.match(
      /^(?:(us-gov|us|eu|ap[\w-]*|au|jp|ca|in|sa|global)\.)?anthropic\.claude-(.+?)(?:-\d{8,})?(?:-v\d+:\d+)?$/i,
    );
    if (!idMatch) return null;

    const regionPrefix = idMatch[1]?.toUpperCase().replace(/^GLOBAL$/, "GL") || "";
    const slug = idMatch[2]; // e.g. "opus-4-5", "3-5-sonnet", "sonnet-4-6"

    const families = ["opus", "sonnet", "haiku", "fable"];
    let family = "";
    let version = "";

    for (const f of families) {
      // "family-M-N" e.g. "opus-4-5" → Opus 4.5
      const fv = slug.match(new RegExp(`^${f}-(\\d+(?:-\\d+)?)$`, "i"));
      if (fv) {
        family = f.charAt(0).toUpperCase() + f.slice(1);
        version = fv[1].replace(/-/g, ".");
        break;
      }
      // "M-N-family" e.g. "3-5-sonnet" → Sonnet 3.5
      const vf = slug.match(new RegExp(`^(\\d+(?:-\\d+)?)-${f}$`, "i"));
      if (vf) {
        family = f.charAt(0).toUpperCase() + f.slice(1);
        version = vf[1].replace(/-/g, ".");
        break;
      }
    }

    if (!family || !version) return null;

    return regionPrefix ? `${family} ${version} ${regionPrefix}` : `${family} ${version}`;
  }

  /**
   * Fetch available Bedrock models from AWS
   */
  static async getBedrockModels(config?: {
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    profile?: string;
  }): Promise<Array<{ id: string; name: string; provider: string; description: string }>> {
    const settings = this.loadSettings();
    const region = config?.region || settings.bedrock?.region || "us-east-1";
    const accessKeyId = await resolveProviderKey(
      config?.accessKeyId || settings.bedrock?.accessKeyId,
    );
    const secretAccessKey = await resolveProviderKey(
      config?.secretAccessKey || settings.bedrock?.secretAccessKey,
    );
    const profile = config?.profile || settings.bedrock?.profile;

    // Default Claude models available on Bedrock (these are inference profile IDs).
    const defaultModels = Object.entries(MODELS).map(([key, value]) => ({
      id: value.bedrock,
      name: value.displayName,
      provider: "Anthropic",
      description:
        key === FABLE_5_2_MODEL.id
          ? FABLE_5_2_MODEL.description
          : key.includes("opus")
            ? "Most capable for complex tasks (inference profile)"
            : key.includes("sonnet")
              ? "Balanced performance and speed (inference profile)"
              : "Fast and efficient (inference profile)",
    }));

    try {
      // Import BedrockClient for listing inference profiles/models (different from runtime client)
      const { BedrockClient, ListInferenceProfilesCommand } =
        await import("@aws-sdk/client-bedrock");
      const { fromIni } = await import("@aws-sdk/credential-provider-ini");

      const clientConfig: Any = { region };

      if (accessKeyId && secretAccessKey) {
        clientConfig.credentials = {
          accessKeyId,
          secretAccessKey,
        };
      } else if (profile) {
        clientConfig.credentials = fromIni({ profile });
      }

      const client = new BedrockClient(clientConfig);

      // Prefer inference profiles for Claude models; many newer Bedrock models
      // require an inference profile ID/ARN instead of the foundation model ID.
      const inferenceProfiles: Array<{
        id: string;
        name: string;
        provider: string;
        description: string;
      }> = [];
      let nextToken: string | undefined;
      let pageCount = 0;

      do {
        pageCount++;
        const response = await client.send(
          new ListInferenceProfilesCommand({
            maxResults: 100,
            nextToken,
          }),
        );

        const profiles = response.inferenceProfileSummaries || [];
        for (const profileSummary of profiles as Any[]) {
          if (profileSummary?.status && profileSummary.status !== "ACTIVE") continue;

          const models = (profileSummary?.models || []) as Array<{
            modelArn?: string;
          }>;
          const hasClaudeModel = models.some((m) => {
            const arn = (m?.modelArn || "").toLowerCase();
            return arn.includes("anthropic") && arn.includes("claude");
          });
          if (!hasClaudeModel) continue;

          const id = (
            profileSummary?.inferenceProfileId ||
            profileSummary?.inferenceProfileArn ||
            ""
          ).trim();
          if (!id) continue;

          const name = this.formatBedrockProfileName(
            (profileSummary?.inferenceProfileName || id).trim(),
          );
          const type = profileSummary?.type ? String(profileSummary.type) : "INFERENCE_PROFILE";
          const description = profileSummary?.description
            ? String(profileSummary.description)
            : `Inference profile (${type})`;

          inferenceProfiles.push({
            id,
            name,
            provider: "Anthropic",
            description,
          });
        }

        nextToken = response.nextToken;
        // Safety cap to avoid unexpectedly huge listings.
      } while (nextToken && pageCount < 10);

      // When we have API results, prefer inference profiles over defaults.
      // Defaults use bare model IDs (e.g. "anthropic.claude-opus-4-5-20251101")
      // while API profiles use inference profile IDs (e.g. "us.anthropic.claude-opus-4-5-20251101-v1:0").
      // Deduplicate so users see only the formatted API profiles with region tags.
      if (inferenceProfiles.length > 0) {
        // Build a set of model family+version keys from API profiles for dedup
        const apiNameKeys = new Set(inferenceProfiles.map((p) => p.name.toLowerCase()));
        const seen = new Set<string>();
        const merged: Array<{
          id: string;
          name: string;
          provider: string;
          description: string;
        }> = [];

        // Add inference profiles first (they have region info)
        for (const entry of inferenceProfiles) {
          if (!entry.id || seen.has(entry.id)) continue;
          seen.add(entry.id);
          merged.push(entry);
        }

        // Only add defaults that don't overlap with an API profile by display name
        for (const entry of defaultModels) {
          if (!entry.id || seen.has(entry.id)) continue;
          // Skip defaults whose display name (e.g. "Opus 4.5") is a prefix of an API profile name
          // (e.g. "Opus 4.5 US"), since the API version is more informative
          const baseName = entry.name.toLowerCase();
          const hasApiEquivalent =
            apiNameKeys.has(baseName) || [...apiNameKeys].some((k) => k.startsWith(baseName + " "));
          if (hasApiEquivalent) continue;
          seen.add(entry.id);
          merged.push(entry);
        }

        return merged;
      }

      return defaultModels;
    } catch (error: Any) {
      console.error("Failed to fetch Bedrock models:", error);
      // Return default models on error
      return defaultModels;
    }
  }

  /**
   * Fetch available Ollama models from the server
   */
  static async getOllamaModels(
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ name: string; size: number; modified: string }>> {
    const settings = this.loadSettings();
    const url = baseUrl || settings.ollama?.baseUrl || "http://localhost:11434";
    const apiKey = await resolveProviderKey(
      resolveEndpointCredential({
        saved: settings.ollama?.apiKey,
        endpoint: url,
        savedEndpoint: settings.ollama?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.ollama,
        label: "Ollama",
      }),
    );

    try {
      console.log(`[ProviderFactory] Fetching Ollama models from ${url}...`);
      const provider = new OllamaProvider({
        diagnosticFetch,
        type: "ollama",
        model: "",
        ollamaBaseUrl: url,
        ollamaApiKey: apiKey,
      });
      const models = await provider.getAvailableModels();
      console.log(`[ProviderFactory] Fetched ${models.length} models from Ollama`);
      return models;
    } catch (error: Any) {
      console.error("Failed to fetch Ollama models:", error);
      return [];
    }
  }

  /**
   * Fetch available Gemini models from the API
   */
  static async getGeminiModels(
    apiKey?: string,
  ): Promise<Array<{ name: string; displayName: string; description: string }>> {
    const settings = this.loadSettings();
    // Normalize empty strings to undefined
    const normalizedApiKey = apiKey?.trim() || undefined;
    const settingsKey = settings.gemini?.apiKey;
    const key = await resolveProviderKey(normalizedApiKey || settingsKey);

    const defaultModels = GeminiProvider.getDefaultModels();

    if (!key) {
      // Return default models if no API key
      return defaultModels;
    }

    try {
      const provider = new GeminiProvider({
        type: "gemini",
        model: "",
        geminiApiKey: key,
      });
      return await provider.getAvailableModels();
    } catch (error: Any) {
      console.error("Failed to fetch Gemini models:", error);
      // Return default models on error instead of empty array
      return defaultModels;
    }
  }

  /**
   * Fetch available Claude models from Anthropic's Models API
   */
  static async getAnthropicModels(credentials?: {
    apiKey?: string;
  }): Promise<Array<{ id: string; displayName: string; description: string }>> {
    const settings = this.loadSettings();
    const credential = await resolveProviderKey(
      normalizeSecret((credentials || settings.anthropic)?.apiKey),
    );

    const defaultModels = [
      ...CLAUDE_5_6_MODELS.map(({ key, shortName, description }) => ({
        id: key,
        displayName: shortName,
        description,
      })),
      {
        id: "opus-5-5",
        displayName: "Opus 5.5",
        description: "Most capable model for complex tasks",
      },
      {
        id: "sonnet-5-5",
        displayName: "Sonnet 5.5",
        description: "Best model for everyday coding tasks",
      },
      {
        id: "opus-4-6",
        displayName: "Opus 4.6",
        description: "Previous Opus model",
      },
      {
        id: "sonnet-4-6",
        displayName: "Sonnet 4.6",
        description: "Previous Sonnet model",
      },
      {
        id: "haiku-4-5",
        displayName: "Haiku 4.5",
        description: "Fastest Claude model",
      },
      {
        id: "sonnet-4",
        displayName: "Sonnet 4",
        description: "Older Claude 4 model",
      },
      {
        id: FABLE_5_2_MODEL.id,
        displayName: FABLE_5_2_MODEL.name,
        description: FABLE_5_2_MODEL.description,
      },
    ];

    const cachedModels = settings.cachedAnthropicModels
      ?.map((model) => ({
        id: model.key,
        displayName: model.displayName,
        description: model.description,
      }))
      .filter((model) => !isRetiredAnthropicModelReference(model.id));

    if (!credential) {
      return cachedModels && cachedModels.length > 0 ? cachedModels : defaultModels;
    }

    try {
      const client = await createAnthropicClient(credential);

      const page = await client.models.list({ limit: 100 });
      const knownIds = new Map<string, { key: string; displayName: string }>();
      for (const [key, value] of Object.entries(MODELS)) {
        knownIds.set(normalizeAnthropicModelId(value.anthropic), {
          key,
          displayName: value.displayName,
        });
      }

      const models = page.data
        .filter((model) => model.id.startsWith("claude-"))
        .filter((model) => !isRetiredAnthropicModelReference(model.id))
        .map((model) => {
          const normalizedId = normalizeAnthropicModelId(model.id);
          const known = knownIds.get(normalizedId);
          return {
            id: known?.key || normalizedId,
            displayName: known?.displayName || model.display_name || normalizedId,
            description: normalizedId,
          };
        });

      return models.length > 0 ? models : defaultModels;
    } catch (error: Any) {
      console.error("Failed to fetch Claude models:", error);
      return cachedModels && cachedModels.length > 0 ? cachedModels : defaultModels;
    }
  }

  /**
   * Fetch available OpenRouter models from the API
   */
  static async getOpenRouterModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ id: string; name: string; context_length: number }>> {
    const settings = this.loadSettings();
    // Normalize empty strings to undefined
    const normalizedApiKey = apiKey?.trim() || undefined;
    const normalizedBaseUrl = baseUrl?.trim() || undefined;
    const resolvedBaseUrl = normalizedBaseUrl || settings.openrouter?.baseUrl;
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: normalizedApiKey,
        saved: settings.openrouter?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: settings.openrouter?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.openrouter,
        label: "OpenRouter",
      }),
    );

    const defaultModels = [
      {
        id: "openrouter/pareto-code",
        name: "Pareto Code Router",
        context_length: 200000,
      },
      {
        id: "openrouter/pareto-code:nitro",
        name: "Pareto Code Router (Nitro)",
        context_length: 200000,
      },
      {
        id: "anthropic/claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        context_length: 1000000,
      },
      {
        id: "anthropic/claude-opus-4.6",
        name: "Claude Opus 4.6",
        context_length: 1000000,
      },
      ...GPT_6_FIXED_EFFORT_MODELS.map(({ id, name }) => ({
        id: `openai/${id}`,
        name,
        context_length: 1_050_000,
      })),
      ...CLAUDE_5_6_MODELS.map(({ gatewayId, name }) => ({
        id: gatewayId,
        name,
        context_length: 1_000_000,
      })),
      {
        id: OPENROUTER_MODELS["anthropic/claude-fable-5.2"].id,
        name: FABLE_5_2_MODEL.name,
        context_length: 1_000_000,
      },
      {
        id: GEMINI_NEON_MODEL.gatewayId,
        name: GEMINI_NEON_MODEL.displayName,
        context_length: GEMINI_NEON_MODEL.contextLength,
      },
      {
        id: QWEN4_MAX_MODEL.openRouterId,
        name: QWEN4_MAX_MODEL.displayName,
        context_length: QWEN4_MAX_MODEL.contextLength,
      },
      { id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra", context_length: 1_050_000 },
      { id: "openai/gpt-4o", name: "GPT-4o", context_length: 128000 },
      { id: "openai/gpt-4o-mini", name: "GPT-4o Mini", context_length: 128000 },
      {
        id: "google/gemini-pro-1.5",
        name: "Gemini Pro 1.5",
        context_length: 1000000,
      },
      {
        id: "meta-llama/llama-3.1-405b-instruct",
        name: "Llama 3.1 405B",
        context_length: 131072,
      },
    ];

    if (!key) {
      // Return default models if no API key
      return defaultModels;
    }

    try {
      const provider = new OpenRouterProvider({
        diagnosticFetch,
        type: "openrouter",
        model: "",
        openrouterApiKey: key,
        openrouterBaseUrl: resolvedBaseUrl,
      });
      const remoteModels = await provider.getAvailableModels();
      const seen = new Set(remoteModels.map((model) => model.id));
      return [...remoteModels, ...defaultModels.filter((model) => !seen.has(model.id))];
    } catch (error: Any) {
      console.error("Failed to fetch OpenRouter models:", error);
      // Return default models on error instead of empty array
      return defaultModels;
    }
  }

  /**
   * Fetch OpenRouter's dedicated image-generation catalog. This is separate
   * from the chat model catalog because image models and their supported
   * parameters are exposed by /images/models.
   */
  static async getOpenRouterImageModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<OpenRouterImageModel[]> {
    const settings = this.loadSettings();
    const resolvedBaseUrl = (
      baseUrl?.trim() ||
      settings.imageGeneration?.openrouter?.baseUrl?.trim() ||
      settings.openrouter?.baseUrl?.trim() ||
      "https://openrouter.ai/api/v1"
    ).replace(/\/+$/, "");
    const savedImageKey = settings.imageGeneration?.openrouter?.apiKey?.trim();
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: apiKey,
        saved: savedImageKey || settings.openrouter?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: savedImageKey
          ? settings.imageGeneration?.openrouter?.baseUrl?.trim() || settings.openrouter?.baseUrl
          : settings.openrouter?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.openrouter,
        label: "OpenRouter image",
      }),
    );
    const defaultModels: OpenRouterImageModel[] = [
      {
        id: "meta/muse-image",
        name: "Meta: Muse Image",
        description: "Agentic image generation and editing from Meta.",
        supported_parameters: {},
      },
      {
        id: "openai/gpt-image-2",
        name: "OpenAI: GPT Image 2",
        description: "High-fidelity image generation and editing.",
        supported_parameters: {},
      },
      {
        id: "openai/gpt-image-1",
        name: "OpenAI: GPT Image 1",
        description: "Image generation and editing with accurate text rendering.",
        supported_parameters: {},
      },
      {
        id: "google/gemini-3.1-flash-image",
        name: "Google: Nano Banana 2",
        description: "Gemini image generation and editing.",
        supported_parameters: {},
      },
    ];

    if (!key) return defaultModels;

    try {
      const response = await (diagnosticFetch ?? fetch)(`${resolvedBaseUrl}/images/models`, {
        headers: {
          Authorization: `Bearer ${key}`,
          ...getOpenRouterAttributionHeaders(),
        },
      });
      if (!response.ok) return defaultModels;
      const data = (await response.json()) as { data?: Any[] };
      const remoteModels = (data.data || [])
        .filter((model) => typeof model?.id === "string" && model.id.trim())
        .map((model) => ({
          id: model.id,
          name: typeof model.name === "string" && model.name.trim() ? model.name : model.id,
          description: typeof model.description === "string" ? model.description : "",
          supported_parameters:
            model.supported_parameters && typeof model.supported_parameters === "object"
              ? model.supported_parameters
              : {},
        }));
      const seen = new Set(remoteModels.map((model) => model.id));
      return [...remoteModels, ...defaultModels.filter((model) => !seen.has(model.id))];
    } catch (error) {
      logger.error("Failed to fetch OpenRouter image models:", error);
      return defaultModels;
    }
  }

  /**
   * Fetch available OpenAI models
   * For API key auth: uses the models.list API via OpenAI SDK
   * For OAuth auth: uses pi-ai SDK's model list for openai-codex provider
   */
  static async getOpenAIModels(
    apiKey?: string,
  ): Promise<Array<{ id: string; name: string; description: string }>> {
    const settings = this.loadSettings();
    // Normalize empty strings to undefined
    const normalizedApiKey = apiKey?.trim() || undefined;
    const useSubscription =
      !normalizedApiKey && resolveOpenAIAuthMethod(settings.openai) === "oauth";
    const key = useSubscription
      ? undefined
      : await resolveProviderKey(normalizedApiKey || settings.openai?.apiKey);
    // Check for OAuth access token if no API key
    const accessToken = settings.openai?.accessToken;
    const refreshToken = settings.openai?.refreshToken;

    const defaultModels = [
      {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        description: "Flagship model for complex reasoning and coding",
      },
      ...GPT_6_FIXED_EFFORT_MODELS,
      {
        id: "gpt-6.1-sol",
        name: "GPT-6.1 Sol",
        description: "Complex coding and professional work",
      },
      {
        id: "gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        description: "Visual reasoning, computer use, and writing",
      },
      { id: "gpt-6-sol", name: "GPT-6 Sol", description: "Complex coding and agentic workflows" },
      { id: "gpt-6-luna", name: "GPT-6 Luna", description: "Efficient focused tasks" },
      {
        id: "gpt-4o",
        name: "GPT-4o",
        description: "Most capable model for complex tasks",
      },
      {
        id: "gpt-4o-mini",
        name: "GPT-4o Mini",
        description: "Fast and affordable for most tasks",
      },
      {
        id: "gpt-4-turbo",
        name: "GPT-4 Turbo",
        description: "Previous generation flagship",
      },
      {
        id: "gpt-3.5-turbo",
        name: "GPT-3.5 Turbo",
        description: "Fast and cost-effective",
      },
      { id: "o1", name: "o1", description: "Advanced reasoning model" },
      { id: "o1-mini", name: "o1 Mini", description: "Fast reasoning model" },
    ];

    // For OAuth users, use pi-ai SDK's model list directly
    if (useSubscription && accessToken && refreshToken) {
      logger.debug("Using OpenAI OAuth - fetching models from pi-ai SDK...");
      try {
        const provider = new OpenAIProvider({
          type: "openai",
          model: "",
          openaiAccessToken: accessToken,
          openaiRefreshToken: refreshToken,
          openaiTokenExpiresAt: settings.openai?.tokenExpiresAt,
          openaiSiwcClientId: getOpenAISiwcClientId(settings),
          openaiOAuthTokenUpdater: (tokens) => this.persistOpenAIOAuthTokens(tokens),
        });
        const models = await provider.getAvailableModels();
        logger.debug(`Found ${models.length} OpenAI models via pi-ai SDK`);
        return models;
      } catch (error) {
        logger.error("Failed to get OpenAI models from pi-ai SDK:", error);
        return OpenAIProvider.getDefaultCodexModels();
      }
    }

    if (!key) {
      // Return default models if no authentication
      return defaultModels;
    }

    try {
      // For API key, use the OpenAI provider
      const provider = new OpenAIProvider({
        type: "openai",
        model: "",
        openaiApiKey: key,
      });
      return await provider.getAvailableModels();
    } catch (error: Any) {
      console.error("Failed to fetch OpenAI models:", error);
      // Return default models on error instead of empty array
      return defaultModels;
    }
  }

  /**
   * Fetch available Groq models from the API
   */
  static async getGroqModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ id: string; name: string }>> {
    const settings = this.loadSettings();
    const normalizedApiKey = apiKey?.trim() || undefined;
    const normalizedBaseUrl = baseUrl?.trim() || undefined;
    const resolvedBaseUrl = normalizedBaseUrl || settings.groq?.baseUrl;
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: normalizedApiKey,
        saved: settings.groq?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: settings.groq?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.groq,
        label: "Groq",
      }),
    );

    const defaultModels = Object.values(GROQ_MODELS).map((model) => ({
      id: model.id,
      name: model.displayName,
    }));

    if (!key) {
      return defaultModels;
    }

    try {
      const provider = new GroqProvider({
        diagnosticFetch,
        type: "groq",
        model: "",
        groqApiKey: key,
        groqBaseUrl: resolvedBaseUrl,
      });
      const models = await provider.getAvailableModels();
      return models.map((model) =>
        getRetiredGroqModel(model.id)?.enterpriseOnly
          ? { ...model, name: `${model.name} ${GROQ_ENTERPRISE_ONLY_LABEL}` }
          : model,
      );
    } catch (error: Any) {
      console.error("Failed to fetch Groq models:", error);
      return defaultModels;
    }
  }

  /**
   * Fetch available xAI models from the API
   */
  static async getXAIModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ id: string; name: string }>> {
    const settings = this.loadSettings();
    const normalizedApiKey = apiKey?.trim() || undefined;
    const normalizedBaseUrl = baseUrl?.trim() || undefined;
    const resolvedBaseUrl = normalizedBaseUrl || settings.xai?.baseUrl;
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: normalizedApiKey,
        saved: settings.xai?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: settings.xai?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.xai,
        label: "xAI",
      }),
    );

    const defaultModels = [
      { id: "grok-4.3", name: "Grok 4.3" },
      { id: "grok-4.20-0309-reasoning", name: "Grok 4.20 Reasoning" },
      { id: "grok-4.20-0309-non-reasoning", name: "Grok 4.20 Non-Reasoning" },
      { id: "grok-4.20-multi-agent-0309", name: "Grok 4.20 Multi-Agent" },
    ];

    if (!key) {
      return defaultModels;
    }

    try {
      const provider = new XAIProvider({
        diagnosticFetch,
        type: "xai",
        model: "",
        xaiApiKey: key,
        xaiBaseUrl: resolvedBaseUrl,
      });
      return await provider.getAvailableModels();
    } catch (error: Any) {
      console.error("Failed to fetch xAI models:", error);
      return defaultModels;
    }
  }

  /**
   * Fetch available Kimi models from the API
   */
  static async getKimiModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ id: string; name: string }>> {
    const settings = this.loadSettings();
    const normalizedApiKey = apiKey?.trim() || undefined;
    const normalizedBaseUrl = baseUrl?.trim() || undefined;
    const resolvedBaseUrl = normalizedBaseUrl || settings.kimi?.baseUrl;
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: normalizedApiKey,
        saved: settings.kimi?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: settings.kimi?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.kimi,
        label: "Kimi",
      }),
    );

    const defaultModels = Object.values(KIMI_MODELS).map((model) => ({
      id: model.id,
      name: model.displayName,
    }));

    if (!key) {
      return defaultModels;
    }

    try {
      const provider = new KimiProvider({
        diagnosticFetch,
        type: "kimi",
        model: "",
        kimiApiKey: key,
        kimiBaseUrl: resolvedBaseUrl,
      });
      const models = await provider.getAvailableModels();
      return models.filter((model) => !getDiscontinuedKimiModel(model.id));
    } catch (error: Any) {
      console.error("Failed to fetch Kimi models:", error);
      return defaultModels;
    }
  }

  /**
   * Fetch available DeepSeek models from the API.
   *
   * Only deepseek-chat is exposed for agentic routes until the adapter supports
   * DeepSeek thinking-mode reasoning_content replay across tool continuations.
   */
  static async getDeepSeekModels(
    apiKey?: string,
    baseUrl?: string,
    diagnosticFetch?: ProviderDiagnosticFetch,
  ): Promise<Array<{ id: string; name: string }>> {
    const settings = this.loadSettings();
    const normalizedApiKey = apiKey?.trim() || undefined;
    const normalizedBaseUrl = baseUrl?.trim() || undefined;
    const resolvedBaseUrl = normalizedBaseUrl || settings.deepseek?.baseUrl;
    const key = await resolveProviderKey(
      resolveEndpointCredential({
        explicit: normalizedApiKey,
        saved: settings.deepseek?.apiKey,
        endpoint: resolvedBaseUrl,
        savedEndpoint: settings.deepseek?.baseUrl,
        defaultEndpoint: PROVIDER_DEFAULT_BASE_URLS.deepseek,
        label: "DeepSeek",
      }),
    );

    const defaultModels = [{ id: "deepseek-chat", name: "DeepSeek Chat" }];

    if (!key) {
      return defaultModels;
    }

    try {
      const provider = new DeepSeekProvider({
        diagnosticFetch,
        type: "deepseek",
        model: "deepseek-chat",
        deepseekApiKey: key,
        deepseekBaseUrl: resolvedBaseUrl,
      });
      const models = await provider.getAvailableModels();
      const supported = new Set(defaultModels.map((model) => model.id));
      const filtered = models.filter((model) => supported.has(model.id));
      return filtered.length > 0 ? filtered : defaultModels;
    } catch (error: Any) {
      console.error("Failed to fetch DeepSeek models:", error);
      return defaultModels;
    }
  }

  /**
   * Fetch available Pi models for a given Pi backend provider
   */
  static async getPiModels(
    piProvider?: string,
  ): Promise<Array<{ id: string; name: string; description: string }>> {
    return await PiProvider.getAvailableModels(piProvider);
  }

  /**
   * Get available Pi backend providers
   */
  static async getPiProviders(): Promise<Array<{ id: string; name: string }>> {
    return await PiProvider.getAvailableProviders();
  }

  /**
   * Save cached models for a provider
   */
  static saveCachedModels(
    providerType:
      | "anthropic"
      | "gemini"
      | "openrouter"
      | "ollama"
      | "bedrock"
      | "openai"
      | "groq"
      | "xai"
      | "kimi"
      | "deepseek"
      | "pi"
      | "openai-compatible",
    models: CachedModelInfo[],
  ): void {
    const settings = this.loadSettings();

    switch (providerType) {
      case "anthropic":
        settings.cachedAnthropicModels = models;
        break;
      case "gemini":
        settings.cachedGeminiModels = models;
        break;
      case "openrouter":
        settings.cachedOpenRouterModels = models;
        break;
      case "ollama":
        settings.cachedOllamaModels = models;
        break;
      case "bedrock":
        settings.cachedBedrockModels = models;
        break;
      case "openai":
        settings.cachedOpenAIModels = models;
        break;
      case "groq":
        settings.cachedGroqModels = models;
        break;
      case "xai":
        settings.cachedXaiModels = models;
        break;
      case "kimi":
        settings.cachedKimiModels = models;
        break;
      case "deepseek":
        settings.cachedDeepSeekModels = models;
        break;
      case "pi":
        settings.cachedPiModels = models;
        break;
      case "openai-compatible":
        settings.cachedOpenAICompatibleModels = models;
        break;
    }

    this.saveSettings(settings);
  }

  /**
   * Get cached models for a provider
   */
  static getCachedModels(
    providerType:
      | "anthropic"
      | "gemini"
      | "openrouter"
      | "ollama"
      | "bedrock"
      | "openai"
      | "groq"
      | "xai"
      | "kimi"
      | "deepseek"
      | "pi"
      | "openai-compatible",
  ): CachedModelInfo[] | undefined {
    const settings = this.loadSettings();

    switch (providerType) {
      case "anthropic":
        return settings.cachedAnthropicModels;
      case "gemini":
        return settings.cachedGeminiModels;
      case "openrouter":
        return settings.cachedOpenRouterModels;
      case "ollama":
        return settings.cachedOllamaModels;
      case "bedrock":
        return settings.cachedBedrockModels;
      case "openai":
        return settings.cachedOpenAIModels;
      case "groq":
        return settings.cachedGroqModels;
      case "xai":
        return settings.cachedXaiModels;
      case "kimi":
        return settings.cachedKimiModels;
      case "deepseek":
        return settings.cachedDeepSeekModels;
      case "pi":
        return settings.cachedPiModels;
      case "openai-compatible":
        return settings.cachedOpenAICompatibleModels;
      default:
        return undefined;
    }
  }

  /**
   * Fetch available models from an OpenAI-compatible endpoint. `cacheModels: false` is for a
   * probe of another endpoint, which must not replace the configured endpoint's cached list.
   */
  static async getOpenAICompatibleModels(
    baseUrl: string,
    apiKey?: string,
    options: { cacheModels?: boolean; diagnosticFetch?: ProviderDiagnosticFetch } = {},
  ): Promise<CachedModelInfo[]> {
    const provider = new OpenAICompatibleProvider({
      diagnosticFetch: options.diagnosticFetch,
      type: "openai-compatible",
      providerName: "OpenAI-Compatible",
      apiKey: (await resolveProviderKey(apiKey)) || "",
      baseUrl,
      defaultModel: "",
    });

    // A failed request is an error, not an empty list: returning [] showed nothing in Settings
    // and replaced the saved model list with an empty one.
    const result = await provider.getAvailableModelsDetailed();
    if (result.status !== "success" && result.status !== "valid_empty") {
      throw new Error(result.error || "Couldn't load models from the OpenAI-compatible endpoint.");
    }
    const cachedModels = result.models.map((m) => ({
      key: m.id,
      displayName: m.name || m.id,
      description: "OpenAI-compatible model",
    }));

    if (options.cacheModels !== false) this.saveCachedModels("openai-compatible", cachedModels);
    return cachedModels;
  }

  static async getCustomProviderModels(
    providerType: LLMProviderType,
    overrides?: {
      apiKey?: string;
      baseUrl?: string;
      diagnosticFetch?: ProviderDiagnosticFetch;
    },
  ): Promise<CachedModelInfo[]> {
    const resolvedProviderType = resolveCustomProviderId(providerType);
    const entry = getCustomProviderEntry(resolvedProviderType);
    if (!entry) {
      return [];
    }

    const settings = this.loadSettings();
    const existingConfig =
      getCustomProviderConfig(settings.customProviders, resolvedProviderType) || {};
    const baseUrl = overrides?.baseUrl?.trim() || existingConfig.baseUrl || entry.baseUrl || "";
    // Downloading and removing keep this list; there is no server to ask while none is needed.
    if (resolvedProviderType === "this-computer") return existingConfig.cachedModels ?? [];
    const documentedModels = getKnownCustomProviderModels(entry);
    const selectedModel = existingConfig.model?.trim();
    const defaultModel = entry.defaultModel?.trim();
    const fallbackCachedModels = mergeCustomProviderModels(
      entry,
      selectedModel
        ? [
            {
              key: selectedModel,
              displayName: selectedModel,
              description: entry.description || `${entry.name} model`,
            },
          ]
        : undefined,
      documentedModels,
      defaultModel
        ? [
            {
              key: defaultModel,
              displayName: defaultModel,
              description: entry.description || `${entry.name} model`,
            },
          ]
        : undefined,
    );

    // MiniMax documents its supported model IDs, but the Anthropic-compatible
    // endpoint does not expose a usable public /models listing endpoint.
    if (
      documentedModels.length > 0 &&
      (resolvedProviderType === "minimax" || resolvedProviderType === "minimax-portal")
    ) {
      const updatedSettings = this.loadSettings();
      updatedSettings.customProviders = {
        ...updatedSettings.customProviders,
        [resolvedProviderType]: {
          ...updatedSettings.customProviders?.[resolvedProviderType],
          cachedModels: fallbackCachedModels,
        },
      };
      this.saveSettings(updatedSettings);
      return fallbackCachedModels;
    }

    if (!baseUrl) {
      return mergeCustomProviderModels(entry, existingConfig.cachedModels, fallbackCachedModels);
    }

    // Static catalogs above do not send credentials. Bind only before creating
    // a provider that can contact the selected destination.
    const apiKey =
      (await resolveProviderKey(
        resolveEndpointCredential({
          explicit: overrides?.apiKey,
          saved: existingConfig.apiKey,
          endpoint: baseUrl,
          savedEndpoint: existingConfig.baseUrl,
          defaultEndpoint: entry.baseUrl,
          label: entry.name,
        }),
      )) || "";
    let provider:
      | AnthropicCompatibleProvider
      | OpenAICompatibleProvider
      | OpenCodeProvider
      | AtomicChatProvider;
    if (
      (resolvedProviderType === "opencode" || resolvedProviderType === "opencode-go") &&
      isOpenCodeBaseUrl(baseUrl)
    ) {
      provider = new OpenCodeProvider({
        diagnosticFetch: overrides?.diagnosticFetch,
        type: resolvedProviderType,
        providerName: entry.name,
        apiKey,
        baseUrl,
        defaultModel: entry.defaultModel,
      });
    } else if (resolvedProviderType === "atomic-chat") {
      provider = new AtomicChatProvider({
        diagnosticFetch: overrides?.diagnosticFetch,
        apiKey,
        baseUrl,
        defaultModel: entry.defaultModel,
      });
    } else if (entry.compatibility === "anthropic") {
      provider = new AnthropicCompatibleProvider({
        diagnosticFetch: overrides?.diagnosticFetch,
        type: resolvedProviderType,
        providerName: entry.name,
        apiKey,
        baseUrl,
        defaultModel: entry.defaultModel,
      });
    } else {
      provider = new OpenAICompatibleProvider({
        diagnosticFetch: overrides?.diagnosticFetch,
        type: resolvedProviderType,
        providerName: entry.name,
        apiKey,
        baseUrl,
        defaultModel: entry.defaultModel,
        extraHeaders: getClientIdentityHeaders(resolvedProviderType),
      });
    }

    let models: Array<{ id: string; name: string }>;
    if (
      (resolvedProviderType === "omlx" || resolvedProviderType === "rapid-mlx") &&
      provider instanceof OpenAICompatibleProvider
    ) {
      const discovery = await provider.getAvailableModelsDetailed({ timeoutMs: 5_000 });
      if (discovery.status !== "success") {
        const messages =
          resolvedProviderType === "omlx" ? OMLX_DISCOVERY_MESSAGES : RAPID_MLX_DISCOVERY_MESSAGES;
        throw new Error(messages[discovery.status] || `${entry.name} model discovery failed.`);
      }
      models = discovery.models;
    } else {
      models = await provider.getAvailableModels();
    }
    const cachedModels = mergeCustomProviderModels(
      entry,
      models.map((model) => ({
        key: model.id,
        displayName: model.name || model.id,
        description: entry.description || `${entry.name} model`,
      })),
      fallbackCachedModels,
    );

    if (cachedModels.length > 0) {
      const updatedSettings = this.loadSettings();
      updatedSettings.customProviders = {
        ...updatedSettings.customProviders,
        [resolvedProviderType]: {
          ...updatedSettings.customProviders?.[resolvedProviderType],
          cachedModels,
        },
      };
      this.saveSettings(updatedSettings);
      return cachedModels;
    }

    if (fallbackCachedModels.length > 0) {
      const updatedSettings = this.loadSettings();
      updatedSettings.customProviders = {
        ...updatedSettings.customProviders,
        [resolvedProviderType]: {
          ...updatedSettings.customProviders?.[resolvedProviderType],
          cachedModels: fallbackCachedModels,
        },
      };
      this.saveSettings(updatedSettings);
      return fallbackCachedModels;
    }

    return mergeCustomProviderModels(entry, existingConfig.cachedModels, fallbackCachedModels);
  }

  /**
   * Preserve Atomic Chat's useful discovery status for the settings/diagnostic
   * path while keeping getCustomProviderModels() array-compatible for existing
   * callers.
   */
  static async getAtomicChatModelsDetailed(overrides?: {
    apiKey?: string;
    baseUrl?: string;
    diagnosticFetch?: ProviderDiagnosticFetch;
  }): Promise<AtomicChatModelDiscoveryResult> {
    const entry = getCustomProviderEntry("atomic-chat");
    const settings = this.loadSettings();
    const existingConfig = getCustomProviderConfig(settings.customProviders, "atomic-chat") || {};
    const baseUrl = overrides?.baseUrl?.trim() || existingConfig.baseUrl || entry?.baseUrl || "";
    const apiKey =
      (await resolveProviderKey(
        resolveEndpointCredential({
          explicit: overrides?.apiKey,
          saved: existingConfig.apiKey,
          endpoint: baseUrl,
          savedEndpoint: existingConfig.baseUrl,
          defaultEndpoint: entry?.baseUrl,
          label: "Atomic Chat",
        }),
      )) || "";

    if (!entry || !baseUrl) {
      return {
        status: "invalid_response",
        models: [],
        durationMs: 0,
        error: "Atomic Chat does not have a configured endpoint.",
      };
    }

    const provider = new AtomicChatProvider({
      diagnosticFetch: overrides?.diagnosticFetch,
      apiKey,
      baseUrl,
      defaultModel: entry.defaultModel || "auto",
    });
    return provider.getAvailableModelsDetailed();
  }
}
