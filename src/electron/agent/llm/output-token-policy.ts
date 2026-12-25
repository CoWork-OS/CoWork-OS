import {
  GEMINI_NEON_MODEL,
  isGeminiNeonModel,
  isGpt6FixedEffortModel,
  isQwen4MaxModel,
} from "../../../shared/llm-provider-catalog";
import type { LLMProviderType } from "../../../shared/types";
import { resolveModelMetadata } from "../../../shared/model-metadata";
import { getAnthropicModelCapabilities } from "../../../shared/anthropic-model-capabilities";
import { getRequestPricing } from "./pricing";
import { estimateToolSchemaTokens, estimateTotalTokens } from "../context-manager";
import type { ContextManager } from "../context-manager";
import type { LLMContent, LLMMessage } from "./types";
import {
  estimateLocalRequestTokenBudget,
  resolveLocalModelExecutionProfile,
  type LocalRequestTokenBudget,
  type LocalModelExecutionProfile,
  type LocalModelExecutionProfileTrace,
} from "../runtime/local-model-execution-profile";
import type { LLMTool } from "./types";

export type OutputTokenPolicyMode = "legacy" | "adaptive";
export type OutputBudgetRequestKind = "agentic_main" | "tool_followup" | "continuation";
export type OutputBudgetProviderFamily =
  | "anthropic"
  | "bedrock-claude"
  | "openai"
  | "azure-openai"
  | "gemini"
  | "openrouter"
  | "generic";
export type OutputTokenParamName = "max_tokens" | "max_completion_tokens" | "max_output_tokens";
export type OutputTruncationClassification = "visible_partial_output" | "reasoning_exhausted";

export interface OutputBudgetLimits {
  /** Remaining task/turn allowance, including the next input. Zero is a hard stop. */
  remainingTokens?: number;
  remainingCostUsd?: number;
  costCeilingSource?: "global" | "task";
  tokenCeilingSource?: "global" | "task";
  /** Refuse a model without a known price. Defaults to true for a task's own cost limit. */
  requirePricedRoute?: boolean;
  /** A lower deployment-specific ceiling may be known independently of the catalog. */
  endpointMaxOutputTokens?: number;
  reasoningEffort?: string;
}

export interface OutputTokenPolicyInput extends OutputBudgetLimits {
  providerType: LLMProviderType | string;
  modelId: string;
  messages: LLMMessage[];
  system: string;
  contextManager?: ContextManager | null;
  taskMaxTokens?: number | null;
  apiMode?: "chat_completions" | "responses";
  requestKind: OutputBudgetRequestKind;
  phase: "initial" | "escalated";
  /** Explicit opt-in profile; otherwise COWORK_LOCAL_MODEL_PROFILE is read. */
  localProfile?: string;
  /** Used to distinguish local OpenAI-compatible servers from remote gateways. */
  endpointBaseUrl?: string;
  /** Optional full-request inputs used for local profile accounting. */
  tools?: LLMTool[];
  evidenceTokens?: number;
  attachmentTokens?: number;
  memoryTokens?: number;
}

export interface ResolvedOutputTokenBudget {
  mode: OutputTokenPolicyMode;
  providerFamily: OutputBudgetProviderFamily;
  routedFamily: Exclude<OutputBudgetProviderFamily, "openrouter"> | null;
  requestKind: OutputBudgetRequestKind;
  transport: {
    paramName: OutputTokenParamName;
    value: number;
  };
  requestedBudget: number;
  chosenBudget: number;
  modelIdentity: string;
  reasoning: "standard" | "reasoning";
  inputEstimateTokens: number;
  priceStatus: "priced" | "free" | "unpriced";
  costCeilingSource?: "global" | "task";
  tokenCeilingSource?: "global" | "task";
  estimatedCostUsd: number | null;
  costLimit: number | null;
  remainingTokenLimit: number | null;
  endpointLimit: number | null;
  limitingFactor:
    | "task"
    | "env"
    | "policy"
    | "model"
    | "endpoint"
    | "context"
    | "cost"
    | "token_budget";
  contextLimit: number | null;
  taskLimit: number | null;
  envLimit: number | null;
  policyDefault: number;
  knownHardCap: number | null;
  /** Hard limit for reasoning or side calls, excluding the default soft request size. */
  hardOutputLimit: number | null;
  capSource: "task" | "env" | "policy";
  localProfileId?: string;
  localProfileVersion?: number;
  localProfileTrace?: LocalModelExecutionProfileTrace;
  localRequestBudget?: LocalRequestTokenBudget;
}

// The first call of a step often writes a whole file in one tool call; 8K cut
// those off and failed the step. Thinking/reasoning models spend part of the
// budget before the answer, so they start higher.
const DEFAULT_AGENTIC_INITIAL_MAX_TOKENS = 16_000;
const DEFAULT_REASONING_INITIAL_MAX_TOKENS = 32_000;
const DEFAULT_AGENTIC_ESCALATED_MAX_TOKENS = 48_000;
const DEFAULT_TOOL_FOLLOW_UP_INITIAL_MAX_TOKENS = 16_000;
const DEFAULT_GENERIC_ESCALATED_MAX_TOKENS = 16_000;
const DEFAULT_ANTHROPIC_ESCALATED_MAX_TOKENS = 64_000;
const MAX_ENV_OUTPUT_TOKEN_OVERRIDE = 128_000;

const ANTHROPIC_OUTPUT_LIMITS: Array<{ pattern: RegExp; limit: number }> = [
  { pattern: /claude-(?:opus|sonnet)-5[-.]6/i, limit: 128_000 },
  { pattern: /claude-opus-4-6/i, limit: 128_000 },
  { pattern: /claude-opus-4-5/i, limit: 128_000 },
  { pattern: /claude-opus-4/i, limit: 128_000 },
  { pattern: /claude-sonnet-4-6/i, limit: 128_000 },
  { pattern: /claude-sonnet-4-5/i, limit: 64_000 },
  { pattern: /claude-sonnet-4/i, limit: 64_000 },
  { pattern: /claude-haiku-4-5/i, limit: 64_000 },
  { pattern: /claude-3-5-sonnet/i, limit: 8_192 },
  { pattern: /claude-3-5-haiku/i, limit: 8_192 },
  { pattern: /claude-3-opus/i, limit: 4_096 },
  { pattern: /claude-3-sonnet/i, limit: 4_096 },
  { pattern: /claude-3-haiku/i, limit: 4_096 },
];

const BEDROCK_CLAUDE_OUTPUT_LIMITS: Array<{ pattern: RegExp; limit: number }> = [
  { pattern: /claude-(?:opus|sonnet)-5-6/i, limit: 128_000 },
  { pattern: /claude-3-5-sonnet/i, limit: 8_192 },
  { pattern: /claude-3-5-haiku/i, limit: 8_192 },
  { pattern: /claude-3-opus/i, limit: 4_096 },
  { pattern: /claude-3-sonnet/i, limit: 4_096 },
  { pattern: /claude-3-haiku/i, limit: 4_096 },
];

function normalizePositiveInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const normalized = Math.floor(value);
  return normalized > 0 ? normalized : null;
}

function readEnvLimit(name: string): number | null {
  const raw = process.env[name];
  if (raw == null || raw === "") return null;
  const normalized = normalizePositiveInteger(Number(raw));
  if (normalized === null) {
    return null;
  }
  return Math.min(normalized, MAX_ENV_OUTPUT_TOKEN_OVERRIDE);
}

/**
 * Opening of the user turn sent after a response stopped on max_tokens (see
 * appendMaxTokensRecoveryUserMessage). The request that answers it gets the
 * escalated output budget.
 */
export const MAX_TOKENS_RECOVERY_PROMPT_PREFIX =
  "Your previous response was cut off by the output token limit";

function isOpenAIReasoningModel(modelId: string): boolean {
  const normalized = String(modelId || "")
    .toLowerCase()
    .trim()
    .replace(/^(?:openai-codex|openai)\//, "")
    .split("@", 1)[0];
  return (
    isGpt6FixedEffortModel(normalized) ||
    normalized === "gpt-6-astra" ||
    normalized === "gpt-6.1-sol" ||
    normalized === "gpt-6.1-terra" ||
    normalized === "gpt-6-sol" ||
    normalized === "gpt-6-luna" ||
    normalized.startsWith("gpt-5") ||
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4")
  );
}

const OPENAI_OUTPUT_LIMITS: Array<{ pattern: RegExp; limit: number }> = [
  { pattern: /(?:^|[/:])gpt-6-astra(?:@|$)/i, limit: 128_000 },
  { pattern: /(?:^|[/:])gpt-6(?:\.1)?-(?:sol|terra|luna)(?:@|$)/i, limit: 128_000 },
];

function inferOpenRouterRoutedFamily(
  modelId: string,
): Exclude<OutputBudgetProviderFamily, "openrouter"> | null {
  const normalized = String(modelId || "")
    .toLowerCase()
    .trim();
  if (!normalized) return null;
  if (normalized.startsWith("anthropic/")) return "anthropic";
  if (normalized.startsWith("openai/")) return "openai";
  if (normalized.startsWith("google/") || normalized.startsWith("gemini/")) return "gemini";
  return null;
}

function resolvePolicyFamily(opts: { providerType: LLMProviderType | string; modelId: string }): {
  providerFamily: OutputBudgetProviderFamily;
  routedFamily: Exclude<OutputBudgetProviderFamily, "openrouter"> | null;
} {
  const providerType = String(opts.providerType || "")
    .toLowerCase()
    .trim();
  const modelId = String(opts.modelId || "")
    .toLowerCase()
    .trim();

  if (providerType === "anthropic") {
    return { providerFamily: "anthropic", routedFamily: "anthropic" };
  }
  if (providerType === "bedrock" && (modelId.includes("claude") || modelId.includes("anthropic"))) {
    return { providerFamily: "bedrock-claude", routedFamily: "anthropic" };
  }
  if (providerType === "openai") {
    return { providerFamily: "openai", routedFamily: "openai" };
  }
  if (providerType === "azure") {
    return { providerFamily: "azure-openai", routedFamily: "openai" };
  }
  if (providerType === "gemini") {
    return { providerFamily: "gemini", routedFamily: "gemini" };
  }
  if (providerType === "openrouter") {
    return {
      providerFamily: "openrouter",
      routedFamily: inferOpenRouterRoutedFamily(modelId),
    };
  }

  return { providerFamily: "generic", routedFamily: null };
}

function estimateContextLimit(
  contextManager: ContextManager | null | undefined,
  messages: LLMMessage[],
  system: string,
  messageAndSystemTokens: number,
): number | null {
  const manager = contextManager as Any;
  if (manager && typeof manager.estimateMaxOutputTokens === "function") {
    const estimated = manager.estimateMaxOutputTokens(messages, system, messageAndSystemTokens);
    if (Number.isFinite(estimated)) return Math.max(0, Math.floor(estimated));
  }

  const modelLimit = normalizePositiveInteger(
    manager && typeof manager.getModelTokenLimit === "function"
      ? manager.getModelTokenLimit()
      : null,
  );
  if (modelLimit === null) return null;

  const remaining = modelLimit - messageAndSystemTokens;
  return Math.max(0, remaining);
}

function getKnownHardCap(
  providerFamily: OutputBudgetProviderFamily,
  routedFamily: Exclude<OutputBudgetProviderFamily, "openrouter"> | null,
  modelId: string,
): number | null {
  const catalogLimit = normalizePositiveInteger(resolveModelMetadata(modelId)?.maxOutput);
  // Neon synchronous requests and older Bedrock deployments have route-specific limits.
  if (isGeminiNeonModel(modelId)) {
    return Math.min(catalogLimit ?? Infinity, GEMINI_NEON_MODEL.maxOutputTokens);
  }
  if (isGpt6FixedEffortModel(modelId)) return Math.min(catalogLimit ?? Infinity, 128_000);
  if (catalogLimit !== null && providerFamily !== "bedrock-claude") return catalogLimit;
  const normalized = String(modelId || "").toLowerCase();
  const patterns =
    providerFamily === "bedrock-claude"
      ? BEDROCK_CLAUDE_OUTPUT_LIMITS
      : routedFamily === "anthropic" || providerFamily === "anthropic"
        ? ANTHROPIC_OUTPUT_LIMITS
        : providerFamily === "openai" || routedFamily === "openai"
          ? OPENAI_OUTPUT_LIMITS
          : [];

  for (const entry of patterns) {
    if (entry.pattern.test(normalized)) {
      return Math.min(catalogLimit ?? Infinity, entry.limit);
    }
  }

  return catalogLimit;
}

/** Models that think/reason before answering unless told not to. */
function isThinkingByDefaultModel(modelId: string, providerType = ""): boolean {
  const normalized = String(modelId || "").toLowerCase();
  return (
    isOpenAIReasoningModel(normalized) ||
    isGeminiNeonModel(normalized) ||
    isQwen4MaxModel(normalized) ||
    /claude-(?:(?:opus|sonnet|haiku)-[5-9]|fable|mythos)/.test(normalized) ||
    // The Anthropic providers send adaptive thinking to Opus/Sonnet 4.6+ too
    // (anthropic-thinking.ts), and max_tokens includes the thinking.
    ((providerType === "anthropic" || providerType === "azure-anthropic") &&
      getAnthropicModelCapabilities(modelId)?.thinkingMode === "adaptive")
  );
}

function getPolicyDefault(
  requestKind: OutputBudgetRequestKind,
  providerFamily: OutputBudgetProviderFamily,
  routedFamily: Exclude<OutputBudgetProviderFamily, "openrouter"> | null,
  phase: "initial" | "escalated",
  localProfile?: LocalModelExecutionProfile | null,
  thinkingByDefault = false,
): number {
  if (localProfile) {
    if (phase === "escalated") return localProfile.finalOutputTokens;
    if (requestKind === "tool_followup") return localProfile.toolFollowUpOutputTokens;
    if (requestKind === "continuation") return localProfile.actionOutputTokens;
    return localProfile.actionOutputTokens;
  }

  // An unrecognized route prefix is a transport detail, not evidence that the
  // underlying model needs more reasoning tokens than the direct endpoint.
  const effectiveFamily =
    routedFamily ?? (providerFamily === "openrouter" ? "generic" : providerFamily);

  // The request after a max_tokens truncation retries with the escalated budget
  // so the same output does not get cut off again.
  if (phase === "escalated" || requestKind === "continuation") {
    if (effectiveFamily === "anthropic") return DEFAULT_ANTHROPIC_ESCALATED_MAX_TOKENS;
    if (effectiveFamily === "generic" && !thinkingByDefault) {
      return DEFAULT_GENERIC_ESCALATED_MAX_TOKENS;
    }
    return DEFAULT_AGENTIC_ESCALATED_MAX_TOKENS;
  }

  const reasoningFloor = thinkingByDefault ? DEFAULT_REASONING_INITIAL_MAX_TOKENS : 0;
  if (requestKind === "tool_followup") {
    return Math.max(DEFAULT_TOOL_FOLLOW_UP_INITIAL_MAX_TOKENS, reasoningFloor);
  }
  return Math.max(DEFAULT_AGENTIC_INITIAL_MAX_TOKENS, reasoningFloor);
}

function stripThinkingBlocks(text: string): string {
  return String(text || "")
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/<thinking\b[^>]*>[\s\S]*?<\/thinking>/gi, "")
    .trim();
}

export function getOutputTokenPolicyMode(): OutputTokenPolicyMode {
  const normalized = String(process.env.COWORK_LLM_OUTPUT_POLICY || "legacy")
    .trim()
    .toLowerCase();
  return normalized === "adaptive" ? "adaptive" : "legacy";
}

export function isAdaptiveOutputTokenPolicyEnabled(): boolean {
  return getOutputTokenPolicyMode() === "adaptive";
}

function messageText(message: LLMMessage | undefined): string {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  return (message.content as Any[])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text))
    .join("\n");
}

export function inferOutputBudgetRequestKind(messages: LLMMessage[]): OutputBudgetRequestKind {
  // Answering a max_tokens recovery prompt: any user turn since the last
  // assistant turn that opens with the recovery prompt.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "user") break;
    if (messageText(message).trimStart().startsWith(MAX_TOKENS_RECOVERY_PROMPT_PREFIX)) {
      return "continuation";
    }
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const content = messages[index]?.content;
    if (!Array.isArray(content)) continue;
    if (content.some((item: Any) => item?.type === "tool_result")) {
      return "tool_followup";
    }
  }
  return "agentic_main";
}

/** Below this cap, hidden reasoning can consume the whole output budget. */
const SMALL_REASONING_OUTPUT_BUDGET_TOKENS = 4_096;

/**
 * Reasoning models (GPT-5/6 Responses, the ChatGPT backend) count hidden
 * reasoning against the output cap. A short chat turn or side call at the
 * configured effort can spend the whole cap on reasoning and come back
 * "incomplete" with no text, so small caps get headroom sized to the effort.
 * Caps of 4K and above are left unchanged.
 */
export function withReasoningOutputHeadroom(
  maxTokens: number,
  effort?: string,
  cap = Infinity,
): number {
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) return maxTokens;
  if (maxTokens >= SMALL_REASONING_OUTPUT_BUDGET_TOKENS) return Math.min(cap, maxTokens);
  const normalized = String(effort || "medium").toLowerCase();
  const headroom =
    normalized === "none" || normalized === "minimal"
      ? 0
      : normalized === "low"
        ? 1_024
        : normalized === "medium"
          ? 2_048
          : normalized === "high"
            ? 4_096
            : 8_192;
  return Math.min(cap, maxTokens + headroom);
}

export function resolveOutputTokenParamName(opts: {
  providerType: LLMProviderType | string;
  modelId: string;
  apiMode?: "chat_completions" | "responses";
}): OutputTokenParamName {
  const providerType = String(opts.providerType || "")
    .toLowerCase()
    .trim();
  const modelId = String(opts.modelId || "")
    .toLowerCase()
    .trim();
  const apiMode = opts.apiMode;

  if (providerType === "gemini") return "max_output_tokens";
  if ((providerType === "azure" || providerType === "openai") && apiMode === "responses")
    return "max_output_tokens";
  if ((providerType === "openai" || providerType === "azure") && apiMode !== "responses") {
    return isOpenAIReasoningModel(modelId) ? "max_completion_tokens" : "max_tokens";
  }
  return "max_tokens";
}

function minimumLimit(...values: Array<number | null>): number | null {
  const limits = values.filter((value): value is number => value !== null);
  return limits.length ? Math.min(...limits) : null;
}

export function outputBudgetDiagnostics(budget: ResolvedOutputTokenBudget) {
  return {
    family: budget.providerFamily,
    routedFamily: budget.routedFamily,
    requestKind: budget.requestKind,
    tokenParam: budget.transport.paramName,
    modelIdentity: budget.modelIdentity,
    reasoning: budget.reasoning,
    requestedBudget: budget.requestedBudget,
    policyDefault: budget.policyDefault,
    chosenBudget: budget.chosenBudget,
    limitingFactor: budget.limitingFactor,
    capSource: budget.capSource,
    taskLimit: budget.taskLimit,
    envLimit: budget.envLimit,
    contextLimit: budget.contextLimit,
    knownHardCap: budget.knownHardCap,
    endpointLimit: budget.endpointLimit,
    inputEstimateTokens: budget.inputEstimateTokens,
    remainingTokenLimit: budget.remainingTokenLimit,
    tokenCeilingSource: budget.tokenCeilingSource,
    costLimit: budget.costLimit,
    costCeilingSource: budget.costCeilingSource,
    estimatedCostUsd: budget.estimatedCostUsd,
    priceStatus: budget.priceStatus,
    ...(budget.localProfileId
      ? {
          localProfileId: budget.localProfileId,
          localProfileVersion: budget.localProfileVersion,
          localProfileTraceKey: budget.localProfileTrace?.traceKey,
          localRequestBudget: budget.localRequestBudget,
        }
      : {}),
  };
}

export function assertOutputBudgetAvailable(budget: ResolvedOutputTokenBudget): void {
  if (budget.chosenBudget > 0) return;
  const reason =
    budget.limitingFactor === "cost" && budget.priceStatus === "unpriced"
      ? "No model price is available to enforce this task's spending limit."
      : `No output tokens remain after reserving the estimated ${budget.inputEstimateTokens.toLocaleString("en-US")} input tokens.`;
  throw Object.assign(new Error(`Output budget exceeded (${budget.limitingFactor}). ${reason}`), {
    code: "output_budget_exhausted",
    retryable: false,
  });
}

export function resolveOutputTokenBudget(input: OutputTokenPolicyInput): ResolvedOutputTokenBudget {
  const mode = getOutputTokenPolicyMode();
  const localProfileResolution = resolveLocalModelExecutionProfile({
    providerType: String(input.providerType),
    modelId: input.modelId,
    baseUrl: input.endpointBaseUrl,
    requestedProfile: input.localProfile,
  });
  const localProfile = localProfileResolution.profile;
  const { providerFamily, routedFamily } = resolvePolicyFamily({
    providerType: input.providerType,
    modelId: input.modelId,
  });
  const modelIdentity = input.modelId
    .trim()
    .toLowerCase()
    .replace(/^[^/]+\//, "")
    .split("@", 1)[0]
    .replace(/:(?:free|latest|online|nitro)$/, "");
  const catalog = resolveModelMetadata(input.modelId);
  const model = resolveModelMetadata(modelIdentity);
  const otherInput =
    estimateToolSchemaTokens(input.tools || []) +
    (normalizePositiveInteger(input.evidenceTokens) ?? 0) +
    (normalizePositiveInteger(input.attachmentTokens) ?? 0) +
    (normalizePositiveInteger(input.memoryTokens) ?? 0);
  const messageAndSystemTokens = estimateTotalTokens(input.messages, input.system);
  const inputEstimateTokens = messageAndSystemTokens + otherInput;
  const runtimeContext = estimateContextLimit(
    input.contextManager,
    input.messages,
    input.system,
    messageAndSystemTokens,
  );
  // A window the task gave for this model wins over the catalogue's.
  const knownContext = normalizePositiveInteger(
    input.contextManager?.declaredContextWindow ?? catalog?.context ?? model?.context,
  );
  const contextLimit = minimumLimit(
    runtimeContext === null ? null : Math.max(0, runtimeContext - otherInput),
    knownContext === null ? null : Math.max(0, knownContext - inputEstimateTokens),
  );
  const thinkingByDefault = input.reasoningEffort
    ? input.reasoningEffort !== "none"
    : isThinkingByDefaultModel(input.modelId, String(input.providerType).toLowerCase());
  const taskLimit = normalizePositiveInteger(input.taskMaxTokens);
  const envLimit =
    readEnvLimit("COWORK_LLM_MAX_OUTPUT_TOKENS") ??
    (localProfile
      ? null
      : readEnvLimit(
          input.phase === "escalated" || input.requestKind === "continuation"
            ? "COWORK_LLM_AGENTIC_ESCALATED_MAX_TOKENS"
            : "COWORK_LLM_AGENTIC_INITIAL_MAX_TOKENS",
        ));
  const policyDefault = getPolicyDefault(
    input.requestKind,
    providerFamily,
    routedFamily,
    input.phase,
    localProfile,
    thinkingByDefault,
  );
  const knownHardCap = minimumLimit(
    getKnownHardCap(providerFamily, routedFamily, input.modelId),
    normalizePositiveInteger(model?.maxOutput),
  );
  const endpointLimit = minimumLimit(
    normalizePositiveInteger(input.endpointMaxOutputTokens),
    normalizePositiveInteger(catalog?.maxOutput),
  );

  let requestedBudget = policyDefault;
  let capSource: ResolvedOutputTokenBudget["capSource"] = "policy";
  if (taskLimit !== null) {
    requestedBudget = taskLimit;
    capSource = "task";
  } else if (envLimit !== null) {
    requestedBudget = envLimit;
    capSource = "env";
  }

  const remainingTokenLimit = Number.isFinite(input.remainingTokens)
    ? Math.max(0, Math.floor(input.remainingTokens!) - inputEstimateTokens)
    : null;
  const rates = getRequestPricing(input.modelId, inputEstimateTokens, input.providerType);
  const priceStatus = !rates
    ? "unpriced"
    : rates.inputPer1M || rates.outputPer1M
      ? "priced"
      : "free";
  // A preflight estimate cannot assume that this particular prompt will hit the cache.
  const estimatedInput = (rates?.inputPer1M ?? 0) * inputEstimateTokens;
  let costLimit: number | null = null;
  if (Number.isFinite(input.remainingCostUsd)) {
    const available = input.remainingCostUsd! * 1_000_000 - estimatedInput;
    if (
      available < 0 ||
      input.remainingCostUsd! <= 0 ||
      (!rates && (input.requirePricedRoute ?? input.costCeilingSource === "task"))
    ) {
      costLimit = 0;
    } else if (rates && rates.outputPer1M > 0) {
      costLimit = Math.floor(available / rates.outputPer1M);
    }
  }

  let finalBudget = requestedBudget;
  let limitingFactor: ResolvedOutputTokenBudget["limitingFactor"] = capSource;
  for (const [source, limit] of [
    ["endpoint", endpointLimit],
    ["model", knownHardCap],
    ["context", contextLimit],
    ["token_budget", remainingTokenLimit],
    ["cost", costLimit],
  ] as const) {
    if (limit !== null && limit < finalBudget) {
      finalBudget = limit;
      limitingFactor = source;
    }
  }
  const estimatedCostUsd = rates
    ? (estimatedInput + rates.outputPer1M * finalBudget) / 1_000_000
    : null;
  const localRequestBudget = localProfile
    ? estimateLocalRequestTokenBudget(
        {
          systemText: input.system,
          tools: input.tools,
          history: input.messages,
          evidenceTokens: input.evidenceTokens,
          attachmentTokens: input.attachmentTokens,
          memoryTokens: input.memoryTokens,
          outputTokens: finalBudget,
        },
        localProfile,
      )
    : undefined;

  return {
    mode,
    providerFamily,
    routedFamily,
    requestKind: input.requestKind,
    transport: {
      paramName: resolveOutputTokenParamName({
        providerType: input.providerType,
        modelId: input.modelId,
        apiMode: input.apiMode,
      }),
      value: finalBudget,
    },
    requestedBudget,
    chosenBudget: finalBudget,
    modelIdentity,
    reasoning: thinkingByDefault ? "reasoning" : "standard",
    inputEstimateTokens,
    priceStatus,
    costCeilingSource: input.costCeilingSource,
    tokenCeilingSource: input.tokenCeilingSource,
    estimatedCostUsd,
    costLimit,
    remainingTokenLimit,
    endpointLimit,
    limitingFactor,
    contextLimit,
    taskLimit,
    envLimit,
    policyDefault,
    knownHardCap,
    hardOutputLimit: minimumLimit(
      taskLimit ?? envLimit,
      endpointLimit,
      knownHardCap,
      contextLimit,
      remainingTokenLimit,
      costLimit,
    ),
    capSource,
    ...(localProfile
      ? {
          localProfileId: localProfile.id,
          localProfileVersion: localProfile.version,
          localProfileTrace: localProfileResolution.trace || undefined,
          localRequestBudget,
        }
      : {}),
  };
}

export function classifyOutputTruncation(
  content: LLMContent[] | undefined,
): OutputTruncationClassification {
  const blocks = Array.isArray(content) ? content : [];
  // A cut-off tool call is visible output, not exhausted reasoning.
  if (blocks.some((block: Any) => block?.type === "tool_use")) {
    return "visible_partial_output";
  }
  const text = blocks
    .filter((block: Any) => block?.type === "text" && typeof block?.text === "string")
    .map((block: Any) => String(block.text))
    .join("\n");

  if (!text.trim()) {
    return "reasoning_exhausted";
  }

  return stripThinkingBlocks(text).length > 0 ? "visible_partial_output" : "reasoning_exhausted";
}

export function responseHasToolUse(content: LLMContent[] | undefined): boolean {
  return Array.isArray(content) && content.some((block: Any) => block?.type === "tool_use");
}

export function buildReasoningExhaustedGuidance(): string {
  return (
    "The model spent its output budget on internal reasoning and produced no usable answer. " +
    "Retry with a higher output budget or lower reasoning intensity."
  );
}
