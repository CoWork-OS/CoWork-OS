import {
  ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
  ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED,
  isAnthropicSubscriptionToken,
} from "../../shared/anthropic-subscription-token";
import { OPENROUTER_FREE_MODEL_ID } from "../../shared/llm-provider-catalog";
import type { LLMSettingsData, OpenAIReasoningEffort, LLMTextVerbosity } from "../../shared/types";

export interface ClaudeCredentialInput {
  apiKey: string;
}

export function buildClaudeCredentialInput(
  anthropic?: LLMSettingsData["anthropic"] | null,
): ClaudeCredentialInput | undefined {
  const apiKey = anthropic?.apiKey?.trim();
  return apiKey ? { apiKey } : undefined;
}

/** What the Claude API key field says about a key it can't use, or a removed sign-in. */
export function claudeKeyNotice(apiKey: string, signInRemoved: boolean): string | null {
  if (isAnthropicSubscriptionToken(apiKey)) return ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED;
  return signInRemoved && !apiKey.trim() ? ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED : null;
}

export function selectClaudeModelKey(
  providerModels: Array<{ key: string }>,
  currentModelKey?: string,
): string {
  if (currentModelKey && providerModels.some((model) => model.key === currentModelKey)) {
    return currentModelKey;
  }

  return providerModels[0]?.key || currentModelKey || "sonnet-5-5";
}

export function resolveOpenAIReasoningEffort(
  openai?: LLMSettingsData["openai"] | null,
): OpenAIReasoningEffort {
  const value = openai?.reasoningEffort;
  return value === "none" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh" ||
    value === "max" ||
    value === "ultra"
    ? value
    : "medium";
}

export function resolveOpenAITextVerbosity(
  openai?: LLMSettingsData["openai"] | null,
): LLMTextVerbosity {
  const value = openai?.textVerbosity;
  return value === "low" || value === "medium" || value === "high" ? value : "medium";
}

/**
 * The OpenRouter form after a browser sign-in. Main created and saved the key; the form shows
 * the stored key and the model main chose (the free router on a first sign-in).
 */
export function resolveOpenRouterSignIn(
  result: { model?: string },
  saved?: Pick<LLMSettingsData, "openrouter"> | null,
): { apiKey: string; model: string } {
  return {
    apiKey: saved?.openrouter?.apiKey || "",
    model: result.model || saved?.openrouter?.model || OPENROUTER_FREE_MODEL_ID,
  };
}
