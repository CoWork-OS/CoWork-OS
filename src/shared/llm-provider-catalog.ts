import type { LLMProviderType } from "./types";
import { KIMI_CODE_MODEL_IDS, KIMI_CURRENT_MODEL_IDS, KIMI_DEFAULT_MODEL } from "./kimi-models";
import { modelIdCandidates } from "./model-metadata";

export type ProviderCompatibility = "openai" | "anthropic";

/** Default Gemini model. Listed in GEMINI_MODELS and src/shared/model-metadata.json. */
export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";
/** Default OpenRouter model. Listed in OPENROUTER_MODELS and src/shared/model-metadata.json. */
export const OPENROUTER_DEFAULT_MODEL_ID = "anthropic/claude-sonnet-4.6";
/**
 * OpenRouter's free-models router. It picks a free model that supports what the request
 * needs (tools, images, structured output), so a new account works without credits.
 */
export const OPENROUTER_FREE_MODEL_ID = "openrouter/free";

export const GEMINI_NEON_MODEL = {
  id: "gemini-4-neon",
  gatewayId: "google/gemini-4-neon",
  displayName: "Gemini 4 Neon",
  description: "Multimodal reasoning for coding and agent workflows",
  contextLength: 1_048_576,
  maxOutputTokens: 65_536,
} as const;

export function isGeminiNeonModel(model: string): boolean {
  const id = model
    .trim()
    .toLowerCase()
    .replace(/^models\//, "");
  return id === GEMINI_NEON_MODEL.id || id === GEMINI_NEON_MODEL.gatewayId;
}

export const QWEN4_MAX_MODEL = {
  id: "qwen4-max",
  openRouterId: "qwen/qwen4-max",
  vercelId: "alibaba/qwen4-max",
  veniceId: "qwen-4-max",
  displayName: "Qwen4-Max",
  description: "Multimodal reasoning for coding and professional workflows",
  contextLength: 1_000_000,
} as const;

export function isQwen4MaxModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  return (
    id === QWEN4_MAX_MODEL.id ||
    id === QWEN4_MAX_MODEL.veniceId ||
    id === QWEN4_MAX_MODEL.vercelId ||
    id === QWEN4_MAX_MODEL.openRouterId ||
    id === `${QWEN4_MAX_MODEL.openRouterId}:thinking`
  );
}

export function getBundledModelInfo(key: string) {
  const model = isGpt63Astra(key)
    ? GPT_6_3_ASTRA_MODEL
    : isGeminiNeonModel(key)
      ? GEMINI_NEON_MODEL
      : isQwen4MaxModel(key)
        ? QWEN4_MAX_MODEL
        : undefined;
  if (!model) return undefined;
  return {
    key,
    displayName: key.endsWith(":thinking") ? `${model.displayName} (Thinking)` : model.displayName,
    description: model.description,
    contextLength: model.contextLength,
  };
}

/** Kimi Code overseas endpoint (https://www.kimi.com/code/docs/en/kimi-code/models.html). */
export const KIMI_CODE_DEFAULT_BASE_URL = "https://api.kimi.ai/coding/v1";
/** Kimi Code mainland China endpoint; the catalog default before 2026-10. */
export const KIMI_CODE_CHINA_BASE_URL = "https://api.kimi.com/coding/v1";

export interface ProviderCatalogEntry {
  id: LLMProviderType;
  name: string;
  compatibility: ProviderCompatibility;
  baseUrl?: string;
  defaultModel: string;
  knownModels?: string[];
  apiKeyLabel: string;
  apiKeyPlaceholder?: string;
  apiKeyUrl?: string;
  requiresBaseUrl?: boolean;
  apiKeyOptional?: boolean;
  description?: string;
}

/** Pay-as-you-go GLM models served by Z.ai and, for mainland China, by BigModel. */
const ZAI_KNOWN_MODELS = [
  "glm-5.3",
  "glm-5.3-flash",
  "glm-5.3-flashx",
  "glm-5.2",
  "glm-5.1",
  "glm-4.7",
  "glm-4.5-air",
];

export const GPT_6_3_ASTRA_MODEL = {
  id: "gpt-6.3-astra",
  gatewayId: "openai/gpt-6.3-astra",
  displayName: "GPT-6.3 Astra",
  description: "Complex coding, visual design, and research",
  contextLength: 1_050_000,
} as const;

export function isGpt63Astra(model: string): boolean {
  return (
    /gpt-6[.-]3-astra/i.test(model) && modelIdCandidates(model).includes(GPT_6_3_ASTRA_MODEL.id)
  );
}

// These models share the Low through Max effort range and token limits.
export const GPT_6_FIXED_EFFORT_MODELS = [
  {
    id: GPT_6_3_ASTRA_MODEL.id,
    name: GPT_6_3_ASTRA_MODEL.displayName,
    description: GPT_6_3_ASTRA_MODEL.description,
  },
  {
    id: "gpt-6.2-astra",
    name: "GPT-6.2 Astra",
    description: "Complex reasoning, coding, and professional work",
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    description: "Efficient coding and everyday agent workflows",
  },
] as const;

export function isGpt6FixedEffortModel(model: string): boolean {
  if (!/gpt-6[.-]/i.test(model)) return false;
  return modelIdCandidates(model).some((id) =>
    GPT_6_FIXED_EFFORT_MODELS.some((entry) => entry.id === id),
  );
}

export const FABLE_5_2_MODEL = {
  id: "claude-fable-5-2",
  name: "Claude Fable 5.2",
  description: "Demanding reasoning and long-running agent workflows",
} as const;

/** `key` is the CoWork catalog key; the other ids are what each provider documents. */
export const CLAUDE_OPUS_5_6_MODEL = {
  key: "opus-5-6",
  id: "claude-opus-5-6",
  bedrockId: "global.anthropic.claude-opus-5-6",
  gatewayId: "anthropic/claude-opus-5.6",
  shortName: "Opus 5.6",
  name: "Claude Opus 5.6",
  description: "Long-running coding and knowledge work",
} as const;

export const CLAUDE_SONNET_5_6_MODEL = {
  key: "sonnet-5-6",
  id: "claude-sonnet-5-6",
  bedrockId: "global.anthropic.claude-sonnet-5-6",
  gatewayId: "anthropic/claude-sonnet-5.6",
  shortName: "Sonnet 5.6",
  name: "Claude Sonnet 5.6",
  description: "Balanced speed and intelligence for everyday work",
} as const;

export const CLAUDE_5_6_MODELS = [CLAUDE_OPUS_5_6_MODEL, CLAUDE_SONNET_5_6_MODEL] as const;

export const CUSTOM_PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: "opencode",
    name: "OpenCode Zen",
    compatibility: "openai",
    baseUrl: "https://opencode.ai/zen/v1",
    defaultModel: "gpt-5.5",
    knownModels: [
      ...GPT_6_FIXED_EFFORT_MODELS.map(({ id }) => id),
      "gpt-6-astra",
      "gpt-6.1-terra",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
      "gpt-5.5",
      "gpt-5.4",
      "gpt-5.4-mini",
      "gpt-5.3-codex",
      "grok-4.6",
      "grok-4.5",
      FABLE_5_2_MODEL.id,
      ...CLAUDE_5_6_MODELS.map(({ id }) => id),
      GEMINI_NEON_MODEL.id,
      "claude-sonnet-4-6",
      "claude-opus-4-6",
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-plus",
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "minimax-m3",
      "glm-5.2",
      "kimi-k3",
    ],
    apiKeyLabel: "API Key / Token",
    apiKeyPlaceholder: "Paste your OpenCode Zen API key",
    apiKeyUrl: "https://opencode.ai/auth",
    description: "Pay-as-you-go access to OpenCode's curated coding models.",
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    compatibility: "openai",
    baseUrl: "https://opencode.ai/zen/go/v1",
    defaultModel: "qwen3.7-plus",
    knownModels: [
      "grok-4.5",
      "gpt-5.6-luna",
      "glm-5.3",
      "glm-5.2",
      "glm-5.1",
      "kimi-k3",
      "kimi-k2.7-code",
      "kimi-k2.6",
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "mimo-v2.5",
      "mimo-v2.5-pro",
      "minimax-m3",
      "minimax-m2.7",
      QWEN4_MAX_MODEL.id,
      "qwen3.8-max",
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-plus",
      "hy3",
    ],
    apiKeyLabel: "API Key / Subscription Token",
    apiKeyPlaceholder: "Paste your OpenCode Go API key",
    apiKeyUrl: "https://opencode.ai/workspace",
    description: "Use your OpenCode Go subscription with the curated model lineup.",
  },
  {
    id: "google-vertex",
    name: "Google Vertex",
    compatibility: "openai",
    defaultModel: GEMINI_DEFAULT_MODEL,
    knownModels: [GEMINI_NEON_MODEL.gatewayId, GPT_6_3_ASTRA_MODEL.id],
    apiKeyLabel: "Access Token",
    apiKeyPlaceholder: "ya29...",
    requiresBaseUrl: true,
    description: "Requires a compatible gateway endpoint.",
  },
  {
    id: "zai",
    name: "Z.AI",
    compatibility: "openai",
    // Pay-as-you-go API. The GLM Coding Plan uses a separate endpoint and only covers
    // the coding tools Z.ai lists, so it is not the default here.
    baseUrl: "https://api.z.ai/api/paas/v4",
    defaultModel: "glm-5.3",
    // Z.ai's current pay-as-you-go lineup. GLM-5.3-Flash and FlashX are the only ones that
    // take images. Older ids stay usable: a saved model is kept even when it is not listed.
    knownModels: ZAI_KNOWN_MODELS,
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "zai-...",
    apiKeyUrl: "https://z.ai/manage-apikey/apikey-list",
    description: "Z.ai pay-as-you-go API. GLM Coding Plan keys only work in the tools Z.ai lists.",
  },
  {
    id: "glm",
    name: "GLM (BigModel China)",
    compatibility: "openai",
    // Zhipu's mainland-China API: the same paas/v4 API and model ids as Z.ai, with its own
    // keys. The GLM Coding Plan endpoint is not used here, for the same reason as Z.ai.
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-5.3",
    knownModels: ZAI_KNOWN_MODELS,
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "Paste your BigModel API key",
    apiKeyUrl: "https://open.bigmodel.cn/",
    description: "Zhipu BigModel pay-as-you-go API for mainland China (open.bigmodel.cn).",
  },
  {
    id: "vercel-ai-gateway",
    name: "Vercel AI Gateway",
    compatibility: "anthropic",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    defaultModel: "claude-sonnet-4-6",
    knownModels: [
      GEMINI_NEON_MODEL.gatewayId,
      QWEN4_MAX_MODEL.vercelId,
      GPT_6_3_ASTRA_MODEL.gatewayId,
      ...CLAUDE_5_6_MODELS.map(({ gatewayId }) => gatewayId),
    ],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "vgw_...",
    apiKeyUrl: "https://vercel.com/docs/ai-gateway",
  },
  {
    id: "moonshot",
    name: "Moonshot (Kimi)",
    compatibility: "openai",
    baseUrl: "https://api.moonshot.ai/v1",
    defaultModel: KIMI_DEFAULT_MODEL,
    knownModels: [...KIMI_CURRENT_MODEL_IDS],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "sk-...",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    compatibility: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    defaultModel: "llama3.1-8b",
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "csk_...",
    apiKeyUrl: "https://cloud.cerebras.ai/",
  },
  {
    id: "mistral",
    name: "Mistral",
    compatibility: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-latest",
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "mistral-...",
    apiKeyUrl: "https://console.mistral.ai/",
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    compatibility: "openai",
    defaultModel: "gpt-4o",
    apiKeyLabel: "GitHub Token",
    knownModels: [GEMINI_NEON_MODEL.id],
    apiKeyPlaceholder: "ghp_...",
  },
  {
    id: "nano-gpt",
    name: "NanoGPT",
    compatibility: "openai",
    baseUrl: "https://nano-gpt.com/api/v1",
    defaultModel: "minimax/minimax-m2.7",
    knownModels: [
      "minimax/minimax-m2.7",
      "openai/gpt-5.2",
      "google/gemini-3-pro-preview",
      QWEN4_MAX_MODEL.openRouterId,
      `${QWEN4_MAX_MODEL.openRouterId}:thinking`,
      "anthropic/claude-sonnet-4-5",
      ...CLAUDE_5_6_MODELS.map(({ gatewayId }) => gatewayId),
    ],
    apiKeyLabel: "NanoGPT API Key",
    apiKeyPlaceholder: "nanogpt-...",
    apiKeyUrl: "https://nano-gpt.com/api",
    description: "OpenAI-compatible NanoGPT endpoint with a prefilled base URL.",
  },
  {
    id: "qwencloud",
    name: "QwenCloud",
    compatibility: "openai",
    baseUrl: "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1",
    defaultModel: QWEN4_MAX_MODEL.id,
    knownModels: [QWEN4_MAX_MODEL.id],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "sk-...",
    apiKeyUrl: "https://docs.qwencloud.com/developer-guides/getting-started/latest-model",
    description: "QwenCloud pay-as-you-go API. Use a base URL and API key from the same region.",
  },
  {
    id: "qwen-portal",
    name: "Qwen",
    compatibility: "anthropic",
    baseUrl: "https://portal.qwen.ai/v1",
    defaultModel: "coder-model",
    apiKeyLabel: "API Key / Token",
    apiKeyPlaceholder: "qwen-...",
  },
  {
    id: "minimax",
    name: "MiniMax",
    compatibility: "openai",
    baseUrl: "https://api.minimax.io/v1",
    defaultModel: "MiniMax-M2.1",
    knownModels: [
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2",
    ],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "minimax-...",
  },
  {
    id: "minimax-portal",
    name: "MiniMax Portal",
    compatibility: "anthropic",
    baseUrl: "https://api.minimax.io/anthropic",
    defaultModel: "MiniMax-M2.1",
    knownModels: [
      "MiniMax-M2.7",
      "MiniMax-M2.7-highspeed",
      "MiniMax-M2.5",
      "MiniMax-M2.5-highspeed",
      "MiniMax-M2.1",
      "MiniMax-M2.1-highspeed",
      "MiniMax-M2",
    ],
    apiKeyLabel: "API Key / Token",
    apiKeyPlaceholder: "minimax-...",
  },
  {
    id: "xiaomi",
    name: "Xiaomi MiMo",
    compatibility: "anthropic",
    baseUrl: "https://api.xiaomimimo.com/anthropic",
    defaultModel: "mimo-v2-flash",
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "mimo-...",
  },
  {
    id: "venice",
    name: "Venice AI",
    compatibility: "openai",
    baseUrl: "https://api.venice.ai/api/v1",
    defaultModel: "llama-3.3-70b",
    knownModels: [GEMINI_NEON_MODEL.id, QWEN4_MAX_MODEL.veniceId],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "venice-...",
  },
  {
    id: "synthetic",
    name: "Synthetic",
    compatibility: "anthropic",
    baseUrl: "https://api.synthetic.new/anthropic",
    defaultModel: "hf:MiniMaxAI/MiniMax-M2.1",
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "syn_...",
  },
  {
    id: "morse",
    name: "Morse",
    compatibility: "openai",
    baseUrl: "https://inference.trymorse.ai/v1",
    defaultModel: "z-ai/glm-5.3",
    knownModels: [
      "z-ai/glm-5.3",
      "z-ai/glm-5.3-uncensored",
      "z-ai/glm-5.3-flash-uncensored",
      "deepseek-ai/deepseek-v4.1-flash-uncensored",
      "qwen/qwen3.8-27b-uncensored",
      "moonshotai/kimi-k3.1-pro-uncensored",
      "deepseek/deepseek-v4.1-flash",
    ],
    apiKeyLabel: "Morse API Key",
    apiKeyPlaceholder: "sk-...",
    apiKeyUrl: "https://console.trymorse.ai",
    description:
      "OpenAI-compatible Morse endpoint. The catalog includes uncensored open-weight models alongside standard ones.",
  },
  {
    id: "atlascloud",
    name: "Atlas Cloud",
    compatibility: "openai",
    baseUrl: "https://api.atlascloud.ai/v1",
    defaultModel: "deepseek-ai/deepseek-v4-flash",
    knownModels: [
      "deepseek-ai/deepseek-v4-flash",
      "deepseek-ai/deepseek-v4-pro",
      "zai-org/glm-5.3",
      "moonshotai/kimi-k3.1-pro",
      "qwen/qwen3.8-max",
    ],
    apiKeyLabel: "Atlas Cloud API Key",
    apiKeyPlaceholder: "sk-...",
    apiKeyUrl:
      "https://console.atlascloud.ai/api-keys?utm_source=github&utm_medium=link&utm_campaign=CoWork-OS",
    description: "OpenAI-compatible Atlas Cloud endpoint for open-weight and hosted models.",
  },
  {
    id: "atlara",
    name: "Atlara",
    compatibility: "openai",
    baseUrl: "https://api.atlara.ai/v1",
    defaultModel: "DeepSeek-V4.1-Flash",
    knownModels: [
      "DeepSeek-V4.1-Flash",
      "GLM-5.3",
      "qwen/qwen3.8-27b",
      "claude-haiku-5.5",
      "sonnet-5.5",
      "gemini-3.8-flash",
    ],
    apiKeyLabel: "Atlara API Key",
    apiKeyPlaceholder: "sk-...",
    apiKeyUrl: "https://cloud.atlara.ai",
    description:
      "OpenAI-compatible Atlara endpoint for open models plus Claude and Gemini under one key.",
  },
  {
    id: "hopscotch",
    name: "Hopscotch",
    compatibility: "openai",
    baseUrl: "https://api.hopscotchlabs.ai/v1",
    defaultModel: "google-aistudio/gemini-4-neon",
    knownModels: [
      "google-aistudio/gemini-4-neon",
      "anthropic/claude-sonnet-5-5",
      "moonshot-kimi/kimi-k3.1-pro",
    ],
    apiKeyLabel: "Hopscotch API Key",
    apiKeyPlaceholder: "Paste your Hopscotch API key",
    apiKeyUrl: "https://platform.hopscotchlabs.ai/keys",
    description: "OpenAI-compatible LLM router with 500+ models at provider rate-card prices.",
  },
  {
    id: "bf16",
    name: "bf16.ai",
    compatibility: "openai",
    baseUrl: "https://api.bf16.ai/v1",
    defaultModel: "bf16/auto",
    knownModels: [
      "bf16/auto",
      "bf16/auto:fast",
      "bf16/auto:coding",
      "bf16/auto:reasoning",
      "deepseek/deepseek-v4.1-flash-uncensored",
      "deepseek/deepseek-v4.1-flash-uncensored-fast",
      "zai-org/glm-5.3-uncensored",
      "zai-org/glm-5.3-flash-uncensored",
      "qwen/qwen4-35b-a3b-uncensored",
      "moonshotai/kimi-k3.1-pro-uncensored",
    ],
    apiKeyLabel: "bf16.ai API Key",
    apiKeyPlaceholder: "sk-bf16-...",
    apiKeyUrl: "https://bf16.ai/docs",
    description:
      "OpenAI-compatible bf16.ai endpoint for uncensored open-weight models and smart routers.",
  },
  {
    id: "cheaperinference",
    name: "Cheaper Inference",
    compatibility: "openai",
    baseUrl: "https://api.cheaperinference.com/v1",
    defaultModel: "gpt-5.4-mini",
    knownModels: ["gpt-5.4-mini", "gpt-5.4", GEMINI_NEON_MODEL.id],
    apiKeyLabel: "Cheaper Inference API Key",
    apiKeyPlaceholder: "Paste your Cheaper Inference API key",
    apiKeyUrl: "https://platform.cheaperinference.com/dashboard/keys",
    description: "Use a Cheaper Inference model ID with the OpenAI-compatible chat API.",
  },
  {
    id: "scrokroad",
    name: "Scrokroad",
    compatibility: "openai",
    baseUrl: "https://api.scrokroad.com/v1",
    defaultModel: "deepseek-v4.1-flash-1214",
    knownModels: [
      "deepseek-v4.1-flash-1214",
      "kimi-k3.1-pro-turbo",
      "deepseek-v4.1-flash-uncensored",
      "deepseek-v4.1-flash-uncensored-turbo",
      "glm-5.4-uncensored",
      "glm-5.3-uncensored",
      "glm-5.3-flash-uncensored",
      "kimi-k3.1-pro-uncensored",
      "qwen4-35b-uncensored",
    ],
    apiKeyLabel: "Scrokroad API Key",
    apiKeyPlaceholder: "sk_sr_live_...",
    apiKeyUrl: "https://scrokroad.com/dashboard/keys",
    description: "OpenAI-compatible API for open-weight models, including uncensored variants.",
  },
  {
    id: "trustedrouter",
    name: "TrustedRouter",
    compatibility: "openai",
    baseUrl: "https://api.trustedrouter.com/v1",
    defaultModel: OPENROUTER_DEFAULT_MODEL_ID,
    knownModels: [
      OPENROUTER_DEFAULT_MODEL_ID,
      GPT_6_3_ASTRA_MODEL.gatewayId,
      GEMINI_NEON_MODEL.gatewayId,
      QWEN4_MAX_MODEL.openRouterId,
      "deepseek/deepseek-v4.1-flash",
      "z-ai/glm-5.3",
    ],
    apiKeyLabel: "TrustedRouter API Key",
    apiKeyPlaceholder: "sk-tr-...",
    apiKeyUrl: "https://trustedrouter.com/console/api-keys",
    description: "OpenAI-compatible gateway to models from many vendors.",
  },
  {
    id: "nodecode",
    name: "Nodecode",
    compatibility: "openai",
    baseUrl: "https://api.nodecode.ai/v1",
    defaultModel: "nodecode-cyber-v1",
    knownModels: ["nodecode-cyber-v1"],
    apiKeyLabel: "Nodecode API Key",
    apiKeyPlaceholder: "sk-nc-...",
    apiKeyUrl: "https://nodecode.ai/account/keys",
    description:
      "OpenAI-compatible API for Cyber v1, an uncensored DeepSeek V4.1 Flash for coding and authorized security testing.",
  },
  {
    id: "kimi-code",
    name: "Kimi Code",
    compatibility: "openai",
    baseUrl: KIMI_CODE_DEFAULT_BASE_URL,
    defaultModel: "kimi-for-coding",
    knownModels: [...KIMI_CODE_MODEL_IDS],
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "sk-...",
    apiKeyUrl: "https://www.kimi.com/code/console",
    description: `Kimi Code plan keys only; Moonshot platform keys do not work here. Mainland China accounts use ${KIMI_CODE_CHINA_BASE_URL}.`,
  },
  {
    id: "anthropic-compatible",
    name: "Anthropic-Compatible (Custom)",
    compatibility: "anthropic",
    baseUrl: "http://localhost:4000",
    defaultModel: "claude-sonnet-4-6",
    apiKeyLabel: "API Key",
    apiKeyPlaceholder: "sk-...",
    requiresBaseUrl: true,
  },
  {
    id: "atomic-chat",
    name: "Atomic Chat (local)",
    compatibility: "openai",
    baseUrl: "http://127.0.0.1:1337/v1",
    defaultModel: "auto",
    apiKeyLabel: "API Key (optional)",
    apiKeyPlaceholder: "Leave empty unless Atomic Chat proxy auth is enabled",
    apiKeyOptional: true,
    description:
      "Use an already-running Atomic Chat local API for inference. CoWork OS keeps its own tools, permissions, approvals, and task runtime.",
  },
  {
    // CoWork OS starts and stops the server itself (src/electron/local-models/), so its address
    // and key are not settings. The base URL only says that the provider is on this computer.
    id: "this-computer",
    name: "On this computer",
    compatibility: "openai",
    baseUrl: "http://127.0.0.1",
    defaultModel: "",
    apiKeyLabel: "API Key (not needed)",
    apiKeyOptional: true,
    description: "Downloads a model and runs it on this computer. Nothing else to install.",
  },
  {
    id: "hf-agents",
    name: "HuggingFace Local AI",
    compatibility: "openai",
    baseUrl: "http://localhost:8080/v1",
    defaultModel: "auto",
    apiKeyLabel: "API Key (optional)",
    apiKeyPlaceholder: "sk-... (leave empty for local)",
    apiKeyOptional: true,
    description:
      "Run local models via hf-agents + llama.cpp. Inference stays local by default; optional remote services follow their own data policies. Setup: (1) pip install huggingface_hub  (2) hf extensions install hf-agents",
  },
  {
    id: "omlx",
    name: "oMLX",
    compatibility: "openai",
    baseUrl: "http://localhost:8000/v1",
    defaultModel: "",
    apiKeyLabel: "API Key (optional)",
    apiKeyPlaceholder: "Enter your oMLX API key if authentication is enabled",
    apiKeyOptional: true,
    description:
      "Connect to an already-running oMLX server on Apple Silicon. Start oMLX, refresh models, and select a chat model. CoWork OS does not manage the oMLX server or model downloads.",
  },
  {
    id: "rapid-mlx",
    name: "Rapid-MLX",
    compatibility: "openai",
    baseUrl: "http://localhost:8000/v1",
    defaultModel: "",
    apiKeyLabel: "API Key (optional)",
    apiKeyPlaceholder: "Enter RAPID_MLX_API_KEY if the server requires one",
    apiKeyOptional: true,
    description:
      "Connect to an already-running Rapid-MLX server on Apple Silicon (brew install rapid-mlx, then rapid-mlx serve <model>). Refresh models and select a chat model. If port 8000 was busy, Rapid-MLX uses the next free port up to 8009; match the Base URL. CoWork OS does not manage the Rapid-MLX server or model downloads.",
  },
  {
    id: "mlx",
    name: "MLX (Apple Silicon)",
    compatibility: "openai",
    baseUrl: "http://localhost:8080/v1",
    defaultModel: "mlx-community/Qwen3-8B-4bit",
    knownModels: [
      "mlx-community/Qwen3-8B-4bit",
      "mlx-community/Qwen3-14B-4bit",
      "mlx-community/Qwen3-30B-A3B-4bit",
      "mlx-community/Qwen3.6-35B-A3B-4bit-DWQ",
    ],
    apiKeyLabel: "API Key (optional)",
    apiKeyPlaceholder: "Leave empty for local inference",
    apiKeyOptional: true,
    description:
      "Run MLX-LM natively on Apple Silicon through its local OpenAI-compatible server. Setup: pip install mlx-lm",
  },
];

export const CUSTOM_PROVIDER_MAP = new Map<LLMProviderType, ProviderCatalogEntry>(
  CUSTOM_PROVIDER_CATALOG.map((provider) => [provider.id, provider]),
);

export const CUSTOM_PROVIDER_IDS = new Set(CUSTOM_PROVIDER_CATALOG.map((provider) => provider.id));
