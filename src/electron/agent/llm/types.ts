/**
 * LLM Provider abstraction types
 * Allows switching between Anthropic API and AWS Bedrock
 */

import type {
  LLMProviderType,
  AzureReasoningEffort,
  OpenAIReasoningEffort,
  LLMReasoningEffort,
  TaskModelOptions,
  LLMTextVerbosity,
  RuntimeToolMetadata,
  ExecutionMode,
  TaskDomain,
  WebSearchMode,
  WorkerRoleKind,
  HumanInputPolicy,
  MoaPreset,
} from "../../../shared/types";
import {
  CLAUDE_OPUS_5_6_MODEL,
  CLAUDE_SONNET_5_6_MODEL,
  FABLE_5_2_MODEL,
  GPT_6_3_ASTRA_MODEL,
  GEMINI_NEON_MODEL,
  QWEN4_MAX_MODEL,
} from "../../../shared/llm-provider-catalog";
import { GROQ_DEFAULT_MODEL, GROQ_LARGE_MODEL } from "../../../shared/groq-models";
import type { ProviderDiagnosticFetch } from "./provider-diagnostic-fetch";

export type { LLMProviderType, AzureReasoningEffort, OpenAIReasoningEffort, LLMTextVerbosity };

export interface LLMProviderConfig {
  /** Trusted host transport for discovery/connection tests; never used for inference. */
  diagnosticFetch?: ProviderDiagnosticFetch;
  type: LLMProviderType;
  model: string;
  reasoningEffort?: LLMRequest["reasoningEffort"];
  /** Settings the task chose for its pinned model; they win over the saved ones. */
  modelOptions?: Pick<TaskModelOptions, "reasoningEffort" | "replayReasoning">;
  // Anthropic-specific
  anthropicApiKey?: string;
  /** Saved reasoning effort; mapped to thinking/effort per model (anthropic-thinking.ts). */
  anthropicReasoningEffort?: LLMReasoningEffort;
  // Bedrock-specific
  awsRegion?: string;
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;
  awsSessionToken?: string;
  // Use AWS profile instead of explicit credentials
  awsProfile?: string;
  // Ollama-specific
  ollamaBaseUrl?: string;
  ollamaApiKey?: string; // Optional API key for remote Ollama servers
  // Gemini-specific
  geminiApiKey?: string;
  // OpenRouter-specific
  openrouterApiKey?: string;
  openrouterBaseUrl?: string;
  openrouterParetoMinCodingScore?: number;
  // DeepSeek-specific
  deepseekApiKey?: string;
  deepseekBaseUrl?: string;
  // OpenAI-specific
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  openaiResponsesApi?: boolean;
  openaiReasoningEffort?: OpenAIReasoningEffort;
  openaiTextVerbosity?: LLMTextVerbosity;
  openaiAccessToken?: string; // OAuth access token
  openaiRefreshToken?: string; // OAuth refresh token
  openaiTokenExpiresAt?: number; // OAuth token expiry timestamp
  /** Issued Sign in with ChatGPT client ID; when set, OAuth tokens are SIWC tokens. */
  openaiSiwcClientId?: string;
  openaiOAuthTokenUpdater?: (tokens: {
    access_token: string;
    refresh_token: string;
    expires_at: number;
    email?: string;
    accountId?: string;
    planType?: string;
    id_token?: string;
  }) => void | Promise<void>;
  // Azure OpenAI-specific
  azureApiKey?: string;
  azureEndpoint?: string;
  azureDeployment?: string;
  azureApiVersion?: string;
  azureReasoningEffort?: AzureReasoningEffort;
  // Azure Anthropic-specific
  azureAnthropicApiKey?: string;
  azureAnthropicEndpoint?: string;
  azureAnthropicDeployment?: string;
  azureAnthropicApiVersion?: string;
  azureAnthropicReasoningEffort?: LLMReasoningEffort;
  // Groq-specific
  groqApiKey?: string;
  groqBaseUrl?: string;
  // xAI-specific
  xaiApiKey?: string;
  xaiAccessToken?: string;
  xaiRefreshToken?: string;
  xaiTokenExpiresAt?: number;
  xaiTokenEndpoint?: string;
  xaiOAuthTokenUpdater?: (tokens: {
    access_token: string;
    refresh_token: string;
    expires_at?: number;
    token_endpoint?: string;
    id_token?: string;
  }) => void | Promise<void>;
  xaiBaseUrl?: string;
  // Kimi-specific
  kimiApiKey?: string;
  kimiBaseUrl?: string;
  // Pi-specific (uses pi-ai unified LLM API)
  piProvider?: string; // pi-ai KnownProvider (e.g. 'anthropic', 'openai', 'google')
  piApiKey?: string;
  // OpenAI-compatible endpoint
  openaiCompatibleApiKey?: string;
  openaiCompatibleBaseUrl?: string;
  // Mixture-of-Agents virtual provider
  moaDefaultPreset?: string;
  moaPresets?: Record<string, MoaPreset>;
  // Generic provider support
  providerApiKey?: string;
  providerBaseUrl?: string;
}

export interface LLMTool {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, Any>;
    required?: string[];
    [key: string]: Any;
  };
  runtime?: RuntimeToolMetadata;
  prompting?: LLMToolPromptMetadata;
}

export interface LLMToolPromptRenderContext {
  executionMode: ExecutionMode;
  taskDomain: TaskDomain;
  webSearchMode: WebSearchMode;
  shellEnabled: boolean;
  agentType?: string | null;
  workerRole?: WorkerRoleKind | null;
  allowUserInput?: boolean;
  humanInputPolicy?: HumanInputPolicy;
}

export interface LLMToolPromptRenderResult {
  description?: string;
  compactDescription?: string;
  appendDescription?: string;
  appendCompactDescription?: string;
}

export interface LLMToolPromptMetadata {
  version?: string;
  render?: (
    context: LLMToolPromptRenderContext,
    tool: Pick<LLMTool, "name" | "description" | "input_schema" | "runtime">,
  ) => LLMToolPromptRenderResult | void;
}

export interface LLMToolUse {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, Any>;
  /** Provider replay metadata retained across task/session restoration. */
  providerMetadata?: {
    geminiFunctionName?: string;
    geminiThoughtSignature?: string;
    geminiFunctionCallId?: string;
    vertexThoughtSignature?: string;
  };
  /**
   * Provider-side arguments or call metadata are invalid. The executor must turn
   * this into an error tool result without dispatching the tool. Invalid metadata
   * may carry a synthetic ID/name solely to correlate the rejection.
   */
  inputError?: {
    code: "malformed_json" | "invalid_shape";
    message: string;
  };
}

export interface LLMTextContent {
  type: "text";
  text: string;
}

/** Supported image MIME types across providers */
export type LLMImageMimeType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export interface LLMImageContent {
  type: "image";
  /** Base64-encoded image data (no data URL prefix) */
  data: string;
  /** MIME type of the image */
  mimeType: LLMImageMimeType;
  /** Original byte size before any processing (for limit enforcement) */
  originalSizeBytes?: number;
  /** The tool and file it was opened with. Set only when later steps may see it again. */
  openedWith?: string;
  /** Set on a picture kept from an earlier step: no other provider may receive it. */
  onlyForProvider?: LLMProviderType;
}

export type LLMContent = LLMToolUse | LLMTextContent | LLMImageContent;
export type LLMToolResultCompanionContent = LLMTextContent | LLMImageContent;

/** Per-provider image capability limits */
export interface LLMProviderImageCaps {
  supportsImages: boolean;
  maxImageBytes: number;
  supportedMimeTypes: LLMImageMimeType[];
}

export const PROVIDER_IMAGE_CAPS: Record<string, LLMProviderImageCaps> = {
  anthropic: {
    supportsImages: true,
    maxImageBytes: 5 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
  },
  bedrock: {
    supportsImages: true,
    maxImageBytes: 5 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
  },
  openai: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  gemini: {
    // Inline image parts. A generateContent request is capped at 20MB and
    // base64 adds a third, so keep a single raw image under 15MB. The API
    // accepts PNG, JPEG, WebP, HEIC and HEIF; GIF is not a listed image type.
    supportsImages: true,
    maxImageBytes: 15 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
  },
  azure: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  ollama: {
    supportsImages: true,
    maxImageBytes: 10 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png"],
  },
  openrouter: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  deepseek: { supportsImages: false, maxImageBytes: 0, supportedMimeTypes: [] },
  xai: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "xai-oauth": {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "openai-compatible": {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "atomic-chat": {
    // Atomic Chat can serve different model families; do not infer vision
    // support from the provider name until the selected model is qualified.
    supportsImages: false,
    maxImageBytes: 0,
    supportedMimeTypes: [],
  },
  moa: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "nano-gpt": {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "anthropic-compatible": {
    supportsImages: true,
    maxImageBytes: 5 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
  },
  omlx: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "rapid-mlx": {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  mlx: { supportsImages: false, maxImageBytes: 0, supportedMimeTypes: [] },
  groq: { supportsImages: false, maxImageBytes: 0, supportedMimeTypes: [] },
  // Text-only default; K3, K2.6 and K2.7 Code take images (see getProviderImageCaps).
  kimi: { supportsImages: false, maxImageBytes: 0, supportedMimeTypes: [] },
  pi: { supportsImages: false, maxImageBytes: 0, supportedMimeTypes: [] },
  opencode: {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "opencode-go": {
    supportsImages: true,
    maxImageBytes: 20 * 1024 * 1024,
    supportedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
};

/**
 * Z.ai chat completions limit: under 5 MB and at most 6000x6000 px per image, JPEG or PNG.
 * Only the GLM-5.3-Flash series takes images; GLM-5.3 and older text models do not.
 */
const GLM_FLASH_IMAGE_CAPS: LLMProviderImageCaps = {
  supportsImages: true,
  maxImageBytes: 5 * 1024 * 1024,
  supportedMimeTypes: ["image/jpeg", "image/png"],
};

/**
 * Image caps for single models on providers whose models differ in image input.
 * Keys are lowercase model ids; any other model falls back to PROVIDER_IMAGE_CAPS.
 */
export const MODEL_IMAGE_CAPS: Record<string, Record<string, LLMProviderImageCaps>> = {
  zai: { "glm-5.3-flash": GLM_FLASH_IMAGE_CAPS, "glm-5.3-flashx": GLM_FLASH_IMAGE_CAPS },
  glm: { "glm-5.3-flash": GLM_FLASH_IMAGE_CAPS, "glm-5.3-flashx": GLM_FLASH_IMAGE_CAPS },
};

export interface LLMToolResult {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
  companion_user_content?: LLMToolResultCompanionContent[];
}

/** Opaque provider reasoning state, replayed only to the model that produced it. */
export interface LLMReasoningItem {
  /**
   * "anthropic": a thinking/redacted_thinking block (see anthropic-thinking.ts).
   * "chat-reasoning-content": a Chat Completions `reasoning_content` string (Kimi K3).
   */
  format:
    | "openai-responses"
    | "pi-ai"
    | "anthropic"
    | "chat-reasoning-content"
    | "openrouter-reasoning-details";
  model: string;
  data: unknown;
  /** Signature scope for stateless reasoning captured by a provider adapter. */
  replayHash?: string;
}

/** Transport-only context that preceded an assistant response; never user content. */
export interface LLMProviderContext {
  format: "anthropic-turn-context-v1";
  provider: string;
  model: string;
  /** Bind restoration to the original request prefix and visible response. */
  prefixHash: string;
  contentHash: string;
  text: string;
}

export interface LLMMessage {
  role: "user" | "assistant";
  content: string | LLMContent[] | LLMToolResult[];
  /** Responses API assistant item phase used when replaying assistant state. */
  phase?: "commentary" | "final_answer";
  /** Reasoning state from the response that produced this assistant message. */
  reasoning?: LLMReasoningItem[];
  providerContext?: LLMProviderContext;
}

export type LLMSystemBlockScope = "session" | "turn" | "none";

export interface LLMSystemBlock {
  text: string;
  scope: LLMSystemBlockScope;
  cacheable: boolean;
  stableKey: string;
}

export type LLMPromptCacheMode =
  | "disabled"
  | "anthropic_auto"
  | "anthropic_explicit"
  | "openai_key"
  | "openrouter_implicit"
  | "bedrock"
  | "pi";

export type PromptCacheProviderFamily =
  | "unsupported"
  | "anthropic"
  | "azure-anthropic"
  | "anthropic-compatible"
  | "openrouter-claude"
  | "openrouter-explicit"
  | "openai"
  | "azure-openai"
  | "openai-compatible"
  | "openrouter-openai"
  | "openrouter-implicit"
  | "bedrock-anthropic"
  | "bedrock-nova"
  | "pi-anthropic"
  | "pi-openai";

export interface LLMPromptCacheConfig {
  mode: LLMPromptCacheMode;
  ttl: "5m" | "1h";
  explicitRecentMessages: number;
  cacheKey?: string;
  retention?: "24h";
}

export type LLMToolChoiceMode = "auto" | "none";

/** Progress info emitted periodically during streaming LLM responses. */
export interface StreamProgress {
  inputTokens: number;
  outputTokens: number;
  outputChars: number;
  elapsedMs: number;
  /** `true` while still streaming; `false` on the final event. */
  streaming: boolean;
  text?: string;
}

export type StreamProgressCallback = (progress: StreamProgress) => void;

export interface LLMRequest {
  model: string;
  maxTokens: number;
  /** Hard output ceiling including hidden reasoning. Do not send as a separate wire parameter. */
  outputTokenCap?: number;
  system: string;
  systemBlocks?: LLMSystemBlock[];
  promptCache?: LLMPromptCacheConfig;
  reasoningEffort?: OpenAIReasoningEffort;
  /**
   * The task asked for this effort itself, so Chat Completions endpoints get it as
   * `reasoning_effort`. Without it a saved effort is only sent to models known to take one,
   * because other servers may reject the field.
   */
  sendReasoningEffort?: boolean;
  /** Send earlier `reasoning_content` back to the Chat Completions model that wrote it. */
  replayReasoning?: boolean;
  textVerbosity?: LLMTextVerbosity;
  messages: LLMMessage[];
  tools?: LLMTool[];
  toolChoice?: LLMToolChoiceMode;
  /** Optional abort signal to cancel the request */
  signal?: AbortSignal;
  /** Optional callback for streaming progress (token counts, elapsed time). */
  onStreamProgress?: StreamProgressCallback;
  /** Opaque call ID injected by the logging wrapper for log correlation. */
  _callId?: number;
}

export interface LLMResponse {
  content: LLMContent[];
  /** Opaque reasoning state to carry on the assistant message (see reasoning-replay.ts). */
  reasoning?: LLMReasoningItem[];
  /** Persist with the assistant message, including responses without thinking. */
  providerContext?: LLMProviderContext;
  /**
   * `refusal`: the provider's safety system declined or filtered the response
   * (Anthropic refusal, OpenAI/Azure content_filter, Gemini SAFETY and similar,
   * Bedrock guardrails). Repeating the request will not produce an answer.
   */
  stopReason:
    | "end_turn"
    | "tool_use"
    | "max_tokens"
    | "stop_sequence"
    | "refusal"
    | "malformed"
    | "empty";
  /** A known vendor enum value only. Never copy a vendor message into diagnostics. */
  providerStopReason?: string;
  providerBlock?: "prompt" | "response";
  /**
   * Usage contract shared by every adapter: `inputTokens` counts every prompt
   * token the provider processed, including tokens read from and written to its
   * prompt cache, and the cache counters are subsets of it. Adapters for APIs
   * that report disjoint counters (Anthropic, Bedrock, pi-ai) fold them in.
   * Budgets count "new" tokens as inputTokens - cachedTokens + outputTokens.
   */
  usage?: {
    inputTokens: number;
    outputTokens: number;
    /** Tokens served from the provider's prompt cache (subset of inputTokens). */
    cachedTokens?: number;
    /** Tokens used to create or extend a provider-side prompt cache entry (subset of inputTokens). */
    cacheWriteTokens?: number;
    /** TTL reported by the provider for the cache write, when available. */
    cacheWriteTtl?: "5m" | "1h";
  };
  /** Length of thinking text left out of `content`; set only when the endpoint reported no usage. */
  unreportedReasoningChars?: number;
}

export interface LLMProviderError extends Error {
  code?: string;
  retryable?: boolean;
  phase?: string;
  status?: number;
  requestId?: string;
  providerMessage?: string;
  providerCode?: string;
  errorData?: unknown;
  cause?: unknown;
}

/**
 * Abstract LLM Provider interface
 */
export interface LLMProvider {
  readonly type: LLMProviderType;
  /** Limits learned on the actual deployment, scoped to this route and model. */
  getOutputBudgetSettings?(modelId: string): {
    endpointMaxOutputTokens?: number;
    reasoningEffort?: string;
  };

  /**
   * Send a message to the LLM and get a response
   */
  createMessage(request: LLMRequest): Promise<LLMResponse>;

  /**
   * Test the provider connection
   */
  testConnection(): Promise<{ success: boolean; error?: string }>;
}

/**
 * Available AI models with their IDs for each provider
 * Note: Bedrock models are kept in provider ID form first, then resolved via Bedrock provider mapping when needed.
 * Note: Ollama models are dynamic and fetched from the server
 */
export const ANTHROPIC_HEALTHCHECK_MODEL_ID = "claude-haiku-4-5-20251001";

export const MODELS = {
  [CLAUDE_OPUS_5_6_MODEL.key]: {
    anthropic: CLAUDE_OPUS_5_6_MODEL.id,
    bedrock: CLAUDE_OPUS_5_6_MODEL.bedrockId,
    displayName: CLAUDE_OPUS_5_6_MODEL.shortName,
  },
  [CLAUDE_SONNET_5_6_MODEL.key]: {
    anthropic: CLAUDE_SONNET_5_6_MODEL.id,
    bedrock: CLAUDE_SONNET_5_6_MODEL.bedrockId,
    displayName: CLAUDE_SONNET_5_6_MODEL.shortName,
  },
  "opus-5-5": {
    anthropic: "claude-opus-5-5",
    bedrock: "anthropic.claude-opus-5-5",
    displayName: "Opus 5.5",
  },
  "sonnet-5-5": {
    anthropic: "claude-sonnet-5-5",
    bedrock: "anthropic.claude-sonnet-5-5",
    displayName: "Sonnet 5.5",
  },
  "opus-4-6": {
    anthropic: "claude-opus-4-6",
    bedrock: "anthropic.claude-opus-4-6",
    displayName: "Opus 4.6",
  },
  "opus-4-5": {
    anthropic: "claude-opus-4-5-20251101",
    bedrock: "anthropic.claude-opus-4-5-20251101",
    displayName: "Opus 4.5",
  },
  "sonnet-4-6": {
    anthropic: "claude-sonnet-4-6",
    bedrock: "anthropic.claude-sonnet-4-6",
    displayName: "Sonnet 4.6",
  },
  "sonnet-4-5": {
    anthropic: "claude-sonnet-4-5",
    bedrock: "anthropic.claude-sonnet-4-5-20250514",
    displayName: "Sonnet 4.5",
  },
  "haiku-4-5": {
    anthropic: ANTHROPIC_HEALTHCHECK_MODEL_ID,
    bedrock: "anthropic.claude-haiku-4-5-20250514",
    displayName: "Haiku 4.5",
  },
  "sonnet-4": {
    anthropic: "claude-sonnet-4-20250514",
    bedrock: "us.anthropic.claude-sonnet-4-20250514-v1:0",
    displayName: "Sonnet 4",
  },
  "sonnet-3-5": {
    anthropic: "claude-3-5-sonnet-20241022",
    bedrock: "us.anthropic.claude-3-5-sonnet-20241022-v2:0",
    displayName: "Sonnet 3.5",
  },
  "haiku-3-5": {
    anthropic: "claude-3-5-haiku-20241022",
    bedrock: "us.anthropic.claude-3-5-haiku-20241022-v1:0",
    displayName: "Haiku 3.5",
  },
  [FABLE_5_2_MODEL.id]: {
    anthropic: FABLE_5_2_MODEL.id,
    bedrock: "global.anthropic.claude-fable-5-2",
    displayName: FABLE_5_2_MODEL.name,
  },
} as const;

// Anthropic retires Claude Sonnet 4.5 on 30 November 2026 and Claude Opus 4.5 on
// 22 January 2027; after that the API answers both with a 404.
// https://platform.claude.com/docs/en/about-claude/model-deprecations
const RETIRED_ANTHROPIC_MODEL_IDS: Record<string, string> = {
  "claude-opus-4-5-20251101": "claude-opus-5-5",
  "claude-opus-4-5": "claude-opus-5-5",
  "claude-sonnet-4-5": "claude-sonnet-5-5",
  "claude-sonnet-4-5-20250929": "claude-sonnet-5-5",
  "claude-3-5-sonnet-20241022": "claude-sonnet-5-5",
  "claude-3-5-haiku-20241022": ANTHROPIC_HEALTHCHECK_MODEL_ID,
};

const RETIRED_ANTHROPIC_MODEL_KEYS: Record<string, string> = {
  "opus-4-5": "opus-5-5",
  "sonnet-4-5": "sonnet-5-5",
  "sonnet-3-5": "sonnet-5-5",
  "haiku-3-5": "haiku-4-5",
};

const LEGACY_ANTHROPIC_MODEL_IDS: Record<string, string> = {
  "claude-opus-4-5-20250514": "claude-opus-5-5",
  "claude-sonnet-4-5-20250514": "claude-sonnet-5-5",
  "claude-haiku-4-5": ANTHROPIC_HEALTHCHECK_MODEL_ID,
  "claude-haiku-4-5-20250514": ANTHROPIC_HEALTHCHECK_MODEL_ID,
  ...RETIRED_ANTHROPIC_MODEL_IDS,
};

export function normalizeAnthropicModelId(modelId: string): string {
  const normalized = modelId.trim();
  return LEGACY_ANTHROPIC_MODEL_IDS[normalized] || normalized;
}

export function normalizeAnthropicModelKey(modelKey: string): string {
  const normalized = modelKey.trim();
  return RETIRED_ANTHROPIC_MODEL_KEYS[normalized] || normalized;
}

export function isRetiredAnthropicModelReference(model: string): boolean {
  const normalized = model.trim();
  return (
    Object.prototype.hasOwnProperty.call(RETIRED_ANTHROPIC_MODEL_KEYS, normalized) ||
    Object.prototype.hasOwnProperty.call(RETIRED_ANTHROPIC_MODEL_IDS, normalized)
  );
}

/**
 * Available Gemini models from Google AI Studio
 */
export const GEMINI_MODELS = {
  [GEMINI_NEON_MODEL.id]: {
    id: GEMINI_NEON_MODEL.id,
    displayName: GEMINI_NEON_MODEL.displayName,
    description: GEMINI_NEON_MODEL.description,
  },
  "gemini-2.5-pro": {
    id: "gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro",
    description: "Most capable model for complex tasks",
  },
  "gemini-2.5-flash": {
    id: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    description: "Fast and efficient for most tasks",
  },
  "gemini-2.0-flash": {
    id: "gemini-2.0-flash",
    displayName: "Gemini 2.0 Flash",
    description: "Balanced speed and capability",
  },
  "gemini-2.0-flash-lite": {
    id: "gemini-2.0-flash-lite",
    displayName: "Gemini 2.0 Flash Lite",
    description: "Fastest and most cost-effective",
  },
  "gemini-1.5-pro": {
    id: "gemini-1.5-pro",
    displayName: "Gemini 1.5 Pro",
    description: "Previous generation pro model",
  },
  "gemini-1.5-flash": {
    id: "gemini-1.5-flash",
    displayName: "Gemini 1.5 Flash",
    description: "Previous generation flash model",
  },
} as const;

/**
 * Popular OpenRouter models
 * OpenRouter provides access to many models from different providers
 */
export const OPENROUTER_MODELS = {
  [GPT_6_3_ASTRA_MODEL.gatewayId]: {
    id: GPT_6_3_ASTRA_MODEL.gatewayId,
    displayName: GPT_6_3_ASTRA_MODEL.displayName,
    description: GPT_6_3_ASTRA_MODEL.description,
  },
  [QWEN4_MAX_MODEL.openRouterId]: {
    id: QWEN4_MAX_MODEL.openRouterId,
    displayName: QWEN4_MAX_MODEL.displayName,
    description: QWEN4_MAX_MODEL.description,
  },
  [GEMINI_NEON_MODEL.gatewayId]: {
    id: GEMINI_NEON_MODEL.gatewayId,
    displayName: GEMINI_NEON_MODEL.displayName,
    description: GEMINI_NEON_MODEL.description,
  },
  "openrouter/pareto-code": {
    id: "openrouter/pareto-code",
    displayName: "Pareto Code Router",
    description: "OpenRouter coding router selected by minimum coding score",
  },
  "openrouter/pareto-code:nitro": {
    id: "openrouter/pareto-code:nitro",
    displayName: "Pareto Code Router (Nitro)",
    description: "Pareto coding router optimized for OpenRouter throughput",
  },
  "anthropic/claude-sonnet-4.6": {
    id: "anthropic/claude-sonnet-4.6",
    displayName: "Claude Sonnet 4.6",
    description: "Anthropic's balanced model",
  },
  "anthropic/claude-opus-4.6": {
    id: "anthropic/claude-opus-4.6",
    displayName: "Claude Opus 4.6",
    description: "Anthropic's most capable model",
  },
  [CLAUDE_OPUS_5_6_MODEL.gatewayId]: {
    id: CLAUDE_OPUS_5_6_MODEL.gatewayId,
    displayName: CLAUDE_OPUS_5_6_MODEL.name,
    description: CLAUDE_OPUS_5_6_MODEL.description,
  },
  [CLAUDE_SONNET_5_6_MODEL.gatewayId]: {
    id: CLAUDE_SONNET_5_6_MODEL.gatewayId,
    displayName: CLAUDE_SONNET_5_6_MODEL.name,
    description: CLAUDE_SONNET_5_6_MODEL.description,
  },
  "anthropic/claude-fable-5.2": {
    id: "anthropic/claude-fable-5.2",
    displayName: FABLE_5_2_MODEL.name,
    description: FABLE_5_2_MODEL.description,
  },
  "openai/gpt-6.2-astra": {
    id: "openai/gpt-6.2-astra",
    displayName: "GPT-6.2 Astra",
    description: "Complex reasoning, coding, and professional work",
  },
  "openai/gpt-6.2-sol": {
    id: "openai/gpt-6.2-sol",
    displayName: "GPT-6.2 Sol",
    description: "Efficient coding and everyday agent workflows",
  },
  "openai/gpt-6.1-terra": {
    id: "openai/gpt-6.1-terra",
    displayName: "GPT-6.1 Terra",
    description: "Visual reasoning, computer use, and writing",
  },
  "openai/gpt-4o": {
    id: "openai/gpt-4o",
    displayName: "GPT-4o",
    description: "OpenAI's flagship model",
  },
  "openai/gpt-4o-mini": {
    id: "openai/gpt-4o-mini",
    displayName: "GPT-4o Mini",
    description: "OpenAI's fast and affordable model",
  },
  "google/gemini-pro-1.5": {
    id: "google/gemini-pro-1.5",
    displayName: "Gemini Pro 1.5",
    description: "Google's advanced model",
  },
  "meta-llama/llama-3.1-405b-instruct": {
    id: "meta-llama/llama-3.1-405b-instruct",
    displayName: "Llama 3.1 405B",
    description: "Meta's largest open model",
  },
  "mistralai/mistral-large": {
    id: "mistralai/mistral-large",
    displayName: "Mistral Large",
    description: "Mistral's flagship model",
  },
  "deepseek/deepseek-chat": {
    id: "deepseek/deepseek-chat",
    displayName: "DeepSeek Chat",
    description: "DeepSeek's conversational model",
  },
} as const;

/**
 * Available OpenAI models
 * Users with ChatGPT Plus/Team/Enterprise subscriptions can use these models
 */
export const OPENAI_MODELS = {
  [GPT_6_3_ASTRA_MODEL.id]: {
    id: GPT_6_3_ASTRA_MODEL.id,
    displayName: GPT_6_3_ASTRA_MODEL.displayName,
    description: GPT_6_3_ASTRA_MODEL.description,
  },
  "gpt-6-astra": {
    id: "gpt-6-astra",
    displayName: "GPT-6 Astra",
    description: "Flagship model for complex reasoning and coding",
  },
  "gpt-6.1-sol": {
    id: "gpt-6.1-sol",
    displayName: "GPT-6.1 Sol",
    description: "Complex coding and agentic workflows",
  },
  "gpt-6.1-terra": {
    id: "gpt-6.1-terra",
    displayName: "GPT-6.1 Terra",
    description: "Visual reasoning, computer use, and writing",
  },
  "gpt-6-sol": {
    id: "gpt-6-sol",
    displayName: "GPT-6 Sol",
    description: "Complex coding and agentic workflows",
  },
  "gpt-6-luna": {
    id: "gpt-6-luna",
    displayName: "GPT-6 Luna",
    description: "Efficient focused tasks",
  },
  "gpt-4o": {
    id: "gpt-4o",
    displayName: "GPT-4o",
    description: "Most capable model for complex tasks",
  },
  "gpt-4o-mini": {
    id: "gpt-4o-mini",
    displayName: "GPT-4o Mini",
    description: "Fast and affordable for most tasks",
  },
  "gpt-4-turbo": {
    id: "gpt-4-turbo",
    displayName: "GPT-4 Turbo",
    description: "Previous generation flagship",
  },
  "gpt-3.5-turbo": {
    id: "gpt-3.5-turbo",
    displayName: "GPT-3.5 Turbo",
    description: "Fast and cost-effective",
  },
  o1: {
    id: "o1",
    displayName: "o1",
    description: "Advanced reasoning model",
  },
  "o1-mini": {
    id: "o1-mini",
    displayName: "o1 Mini",
    description: "Fast reasoning model",
  },
} as const;

/**
 * Popular Groq models
 */
export const GROQ_MODELS = {
  [GROQ_DEFAULT_MODEL]: {
    id: GROQ_DEFAULT_MODEL,
    displayName: "GPT-OSS 20B",
    description: "Fast, cost-efficient Groq model",
  },
  [GROQ_LARGE_MODEL]: {
    id: GROQ_LARGE_MODEL,
    displayName: "GPT-OSS 120B",
    description: "Higher capability Groq model",
  },
} as const;

/**
 * Popular xAI (Grok) models
 */
export const XAI_MODELS = {
  "grok-4.3": {
    id: "grok-4.3",
    displayName: "Grok 4.3",
    description: "Default Grok subscription model",
  },
  "grok-4.20-0309-reasoning": {
    id: "grok-4.20-0309-reasoning",
    displayName: "Grok 4.20 Reasoning",
    description: "Reasoning variant",
  },
  "grok-4.20-0309-non-reasoning": {
    id: "grok-4.20-0309-non-reasoning",
    displayName: "Grok 4.20 Non-Reasoning",
    description: "Non-reasoning variant",
  },
  "grok-4.20-multi-agent-0309": {
    id: "grok-4.20-multi-agent-0309",
    displayName: "Grok 4.20 Multi-Agent",
    description: "Multi-agent variant",
  },
} as const;

/**
 * Kimi (Moonshot) models
 */
export const KIMI_MODELS = {
  "kimi-k3": {
    id: "kimi-k3",
    displayName: "Kimi K3",
    description: "Flagship model with 1M context, vision and always-on thinking",
  },
  "kimi-k2.7-code": {
    id: "kimi-k2.7-code",
    displayName: "Kimi K2.7 Code",
    description: "Coding model with 256K context and vision",
  },
  "kimi-k2.7-code-highspeed": {
    id: "kimi-k2.7-code-highspeed",
    displayName: "Kimi K2.7 Code HighSpeed",
    description: "Faster output from the K2.7 Code model",
  },
  "kimi-k2.6": {
    id: "kimi-k2.6",
    displayName: "Kimi K2.6",
    description: "General model with 256K context, vision and optional thinking",
  },
} as const;

export const DEEPSEEK_MODELS = {
  "deepseek-chat": {
    id: "deepseek-chat",
    displayName: "DeepSeek Chat",
    description: "DeepSeek's OpenAI-compatible non-thinking chat model",
  },
} as const;

/**
 * Pi provider backends
 * These map to pi-ai KnownProvider types
 */
export const PI_PROVIDERS = {
  anthropic: { displayName: "Anthropic" },
  openai: { displayName: "OpenAI" },
  google: { displayName: "Google" },
  xai: { displayName: "xAI" },
  "xai-oauth": { displayName: "xAI Grok OAuth" },
  groq: { displayName: "Groq" },
  cerebras: { displayName: "Cerebras" },
  openrouter: { displayName: "OpenRouter" },
  mistral: { displayName: "Mistral" },
  "amazon-bedrock": { displayName: "Amazon Bedrock" },
  "openai-codex": { displayName: "OpenAI Codex (OAuth)" },
  "github-copilot": { displayName: "GitHub Copilot" },
  "azure-openai-responses": { displayName: "Azure OpenAI" },
  minimax: { displayName: "MiniMax" },
  huggingface: { displayName: "HuggingFace" },
  "kimi-coding": { displayName: "Kimi Coding" },
} as const;

export type PiProviderKey = keyof typeof PI_PROVIDERS;

/** Default model used when no Pi model is explicitly configured */
export const DEFAULT_PI_MODEL = "claude-sonnet-4-5-20250514";

/**
 * Popular Ollama models with their details
 * Users can use any model available on their Ollama server
 */
export const OLLAMA_MODELS = {
  "llama3.2": { displayName: "Llama 3.2", size: "3B" },
  "llama3.1": { displayName: "Llama 3.1", size: "8B" },
  "llama3.1:70b": { displayName: "Llama 3.1 70B", size: "70B" },
  mistral: { displayName: "Mistral", size: "7B" },
  mixtral: { displayName: "Mixtral", size: "47B" },
  codellama: { displayName: "Code Llama", size: "7B" },
  "deepseek-coder": { displayName: "DeepSeek Coder", size: "6.7B" },
  "qwen2.5": { displayName: "Qwen 2.5", size: "7B" },
  phi3: { displayName: "Phi-3", size: "3.8B" },
  gemma2: { displayName: "Gemma 2", size: "9B" },
} as const;

export type ModelKey = keyof typeof MODELS;

export const DEFAULT_MODEL: ModelKey = "opus-5-5";
