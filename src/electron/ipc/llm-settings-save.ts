import { LOCAL_MODELS_PROVIDER } from "../../shared/local-models";
import type { LLMSettingsData } from "../../shared/types";
import {
  assertSettingsCredentialDestinations,
  explicitCredentialPaths,
} from "../agent/llm/credential-binding";

/**
 * Credentials a save keeps when it does not carry a value for them. The Settings form
 * sends every provider on every save, with `apiKey: key || undefined`, so a key that is
 * not in the form yet (still loading, or a provider never opened) arrives as an explicit
 * `undefined`; spreading that over the stored settings erased the saved key. Clearing a
 * credential goes through the provider's reset (LLM_RESET_PROVIDER_CREDENTIALS) instead.
 */
const PRESERVED_CREDENTIAL_KEYS = [
  "apiKey",
  "accessToken",
  "refreshToken",
  "idToken",
  "accessKeyId",
  "secretAccessKey",
  "sessionToken",
] as const;

function mergeProviderSettings<T extends object>(incoming?: T, existing?: T): T | undefined {
  if (!incoming && !existing) return undefined;
  if (!incoming) return existing;
  if (!existing) return incoming;
  const merged = {
    ...existing,
    ...incoming,
  } as Record<string, unknown>;
  const stored = existing as Record<string, unknown>;
  const update = incoming as Record<string, unknown>;
  for (const key of PRESERVED_CREDENTIAL_KEYS) {
    if (update[key] === undefined && stored[key] !== undefined) merged[key] = stored[key];
  }
  return merged as T;
}

function cleanString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

const PROVIDER_STRING_KEYS = [
  "apiKey",
  "accessToken",
  "refreshToken",
  "idToken",
  "tokenEndpoint",
  "baseUrl",
  "model",
  "provider",
  "endpoint",
  "deployment",
  "apiVersion",
  "region",
  "accessKeyId",
  "secretAccessKey",
  "sessionToken",
  "profile",
] as const;

function cleanProviderSettings<T extends object>(settings?: T): T | undefined {
  if (!settings) return undefined;
  const cleaned = { ...settings };
  const mutableCleaned = cleaned as Record<string, unknown>;
  for (const key of PROVIDER_STRING_KEYS) {
    const value = mutableCleaned[key];
    if (typeof value === "string") {
      mutableCleaned[key] = cleanString(value);
    }
  }
  return cleaned;
}

function cleanCustomProviders(
  providers?: LLMSettingsData["customProviders"],
): LLMSettingsData["customProviders"] | undefined {
  if (!providers) return undefined;
  const cleaned: NonNullable<LLMSettingsData["customProviders"]> = {};
  for (const [providerId, providerConfig] of Object.entries(providers)) {
    cleaned[providerId] = cleanProviderSettings(providerConfig) ?? {};
  }
  return cleaned;
}

/**
 * Downloading and removing a model on this computer keep their own entry up to date. A form that
 * was opened before that may only choose among the downloaded models.
 */
function keepLocalModels(
  incoming: LLMSettingsData["customProviders"],
  existing: LLMSettingsData["customProviders"],
): LLMSettingsData["customProviders"] {
  if (!incoming) return existing;
  const { [LOCAL_MODELS_PROVIDER]: form, ...others } = incoming;
  const saved = existing?.[LOCAL_MODELS_PROVIDER];
  if (!saved) return others;
  const orSaved = <T extends string | undefined>(chosen: T, current: T): T =>
    saved.cachedModels?.some((model) => model.key === chosen) ? chosen : current;
  return {
    ...others,
    [LOCAL_MODELS_PROVIDER]: {
      ...saved,
      ...form,
      model: orSaved(form?.model, saved.model),
      strongModelKey: orSaved(form?.strongModelKey, saved.strongModelKey),
      cheapModelKey: orSaved(form?.cheapModelKey, saved.cheapModelKey),
      cachedModels: saved.cachedModels,
    },
  };
}

function normalizeAzureSettings(
  incoming?: LLMSettingsData["azure"],
  existing?: LLMSettingsData["azure"],
): LLMSettingsData["azure"] | undefined {
  if (!incoming && !existing) return undefined;
  const mergedDeployments = [...(incoming?.deployments || []), ...(existing?.deployments || [])]
    .map((entry) => entry.trim())
    .filter(Boolean);
  const deployment = (
    incoming?.deployment ||
    existing?.deployment ||
    mergedDeployments[0] ||
    ""
  ).trim();
  if (deployment && !mergedDeployments.includes(deployment)) {
    mergedDeployments.unshift(deployment);
  }
  return {
    ...mergeProviderSettings(incoming, existing),
    deployment: deployment || undefined,
    deployments: mergedDeployments.length > 0 ? Array.from(new Set(mergedDeployments)) : undefined,
  };
}

function normalizeAzureAnthropicSettings(
  incoming?: LLMSettingsData["azureAnthropic"],
  existing?: LLMSettingsData["azureAnthropic"],
): LLMSettingsData["azureAnthropic"] | undefined {
  if (!incoming && !existing) return undefined;
  const mergedDeployments = [...(incoming?.deployments || []), ...(existing?.deployments || [])]
    .map((entry) => entry.trim())
    .filter(Boolean);
  const deployment = (
    incoming?.deployment ||
    existing?.deployment ||
    mergedDeployments[0] ||
    ""
  ).trim();
  if (deployment && !mergedDeployments.includes(deployment)) {
    mergedDeployments.unshift(deployment);
  }
  return {
    ...mergeProviderSettings(incoming, existing),
    deployment: deployment || undefined,
    deployments: mergedDeployments.length > 0 ? Array.from(new Set(mergedDeployments)) : undefined,
  };
}

function normalizeJevSettings(
  incoming?: LLMSettingsData["jev"],
  existing?: LLMSettingsData["jev"],
): LLMSettingsData["jev"] | undefined {
  if (!incoming && !existing) return undefined;

  const mergeJevProviderSettings = <T extends { apiKey?: string; clearApiKey?: boolean }>(
    next?: T,
    previous?: T,
  ): T | undefined => {
    const merged = mergeProviderSettings(next, previous);
    if (!merged) return undefined;
    // Renderer settings are intentionally redacted. An omitted key means
    // "keep the stored credential"; an explicit empty string still clears it.
    if (next?.clearApiKey === true) {
      delete merged.apiKey;
    } else if (next && next.apiKey === undefined && previous?.apiKey) {
      merged.apiKey = previous.apiKey;
    }
    delete merged.clearApiKey;
    return cleanProviderSettings(merged);
  };

  return {
    ...existing,
    ...incoming,
    typesafe: mergeJevProviderSettings(incoming?.typesafe, existing?.typesafe),
    openrouter: mergeJevProviderSettings(incoming?.openrouter, existing?.openrouter),
  };
}

export function buildSavedLLMSettings(
  validated: LLMSettingsData,
  existingSettings: LLMSettingsData,
  credentialReplacements: ReadonlySet<string> = explicitCredentialPaths(validated),
): LLMSettingsData {
  const existingOpenAISettings = existingSettings.openai;
  const incomingOpenAISettings = validated.openai;
  let openaiSettings = mergeProviderSettings(incomingOpenAISettings, existingOpenAISettings);
  const shouldPreserveOpenAIOAuthTokens =
    existingOpenAISettings?.authMethod === "oauth" && validated.openai?.authMethod !== "api_key";
  if (validated.openai?.authMethod === "api_key" && openaiSettings) {
    delete openaiSettings.accessToken;
    delete openaiSettings.refreshToken;
    delete openaiSettings.tokenExpiresAt;
    delete openaiSettings.accountId;
    delete openaiSettings.email;
    delete openaiSettings.oauthVariant;
  }
  if (shouldPreserveOpenAIOAuthTokens && existingOpenAISettings) {
    openaiSettings = {
      ...openaiSettings,
      accessToken: existingOpenAISettings.accessToken,
      refreshToken: existingOpenAISettings.refreshToken,
      tokenExpiresAt: existingOpenAISettings.tokenExpiresAt,
      accountId: existingOpenAISettings.accountId,
      email: existingOpenAISettings.email,
      authMethod: incomingOpenAISettings?.authMethod || existingOpenAISettings.authMethod,
    };
  }

  const existingXAISettings = existingSettings.xai;
  const incomingXAISettings = validated.xai;
  let xaiSettings = mergeProviderSettings(incomingXAISettings, existingXAISettings);
  const shouldPreserveXAIOAuthTokens =
    existingXAISettings?.authMethod === "oauth" && validated.xai?.authMethod !== "api_key";
  if (validated.xai?.authMethod === "api_key" && xaiSettings) {
    delete xaiSettings.accessToken;
    delete xaiSettings.refreshToken;
    delete xaiSettings.tokenExpiresAt;
    delete xaiSettings.tokenEndpoint;
    delete xaiSettings.idToken;
  }
  if (shouldPreserveXAIOAuthTokens && existingXAISettings) {
    xaiSettings = {
      ...xaiSettings,
      accessToken: existingXAISettings.accessToken,
      refreshToken: existingXAISettings.refreshToken,
      tokenExpiresAt: existingXAISettings.tokenExpiresAt,
      tokenEndpoint: existingXAISettings.tokenEndpoint,
      idToken: existingXAISettings.idToken,
      authMethod: incomingXAISettings?.authMethod || existingXAISettings.authMethod,
    };
  }

  const customProviders = cleanCustomProviders(
    keepLocalModels(validated.customProviders, existingSettings.customProviders),
  );
  // Without a downloaded model there is nothing to select.
  const hasNoLocalModel =
    validated.providerType === LOCAL_MODELS_PROVIDER &&
    !customProviders?.[LOCAL_MODELS_PROVIDER]?.model;
  const next: LLMSettingsData = {
    providerType: hasNoLocalModel ? existingSettings.providerType : validated.providerType,
    modelKey: validated.modelKey,
    fallbackProviders: Object.prototype.hasOwnProperty.call(validated, "fallbackProviders")
      ? validated.fallbackProviders
      : existingSettings.fallbackProviders,
    failoverPrimaryRetryCooldownSeconds: Object.prototype.hasOwnProperty.call(
      validated,
      "failoverPrimaryRetryCooldownSeconds",
    )
      ? validated.failoverPrimaryRetryCooldownSeconds
      : existingSettings.failoverPrimaryRetryCooldownSeconds,
    promptCaching: validated.promptCaching ?? existingSettings.promptCaching,
    modelMetadataAutoRefresh:
      validated.modelMetadataAutoRefresh ?? existingSettings.modelMetadataAutoRefresh,
    jev: normalizeJevSettings(validated.jev, existingSettings.jev),
    anthropic: cleanProviderSettings(
      mergeProviderSettings(validated.anthropic, existingSettings.anthropic),
    ),
    bedrock: cleanProviderSettings(
      mergeProviderSettings(validated.bedrock, existingSettings.bedrock),
    ),
    ollama: cleanProviderSettings(mergeProviderSettings(validated.ollama, existingSettings.ollama)),
    gemini: cleanProviderSettings(mergeProviderSettings(validated.gemini, existingSettings.gemini)),
    openrouter: cleanProviderSettings(
      mergeProviderSettings(validated.openrouter, existingSettings.openrouter),
    ),
    deepseek: cleanProviderSettings(
      mergeProviderSettings(validated.deepseek, existingSettings.deepseek),
    ),
    openai: cleanProviderSettings(openaiSettings),
    azure: normalizeAzureSettings(validated.azure, existingSettings.azure),
    azureAnthropic: normalizeAzureAnthropicSettings(
      validated.azureAnthropic,
      existingSettings.azureAnthropic,
    ),
    groq: cleanProviderSettings(mergeProviderSettings(validated.groq, existingSettings.groq)),
    xai: cleanProviderSettings(xaiSettings),
    kimi: cleanProviderSettings(mergeProviderSettings(validated.kimi, existingSettings.kimi)),
    pi: cleanProviderSettings(mergeProviderSettings(validated.pi, existingSettings.pi)),
    openaiCompatible: cleanProviderSettings(
      mergeProviderSettings(validated.openaiCompatible, existingSettings.openaiCompatible),
    ),
    moa: cleanProviderSettings(mergeProviderSettings(validated.moa, existingSettings.moa)),
    customProviders,
    imageGeneration: validated.imageGeneration ?? existingSettings.imageGeneration,
    videoGeneration: validated.videoGeneration ?? existingSettings.videoGeneration,
    cachedAnthropicModels: existingSettings.cachedAnthropicModels,
    cachedGeminiModels: existingSettings.cachedGeminiModels,
    cachedOpenRouterModels: existingSettings.cachedOpenRouterModels,
    cachedOllamaModels: existingSettings.cachedOllamaModels,
    cachedBedrockModels: existingSettings.cachedBedrockModels,
    cachedOpenAIModels: existingSettings.cachedOpenAIModels,
    cachedGroqModels: existingSettings.cachedGroqModels,
    cachedXaiModels: existingSettings.cachedXaiModels,
    cachedKimiModels: existingSettings.cachedKimiModels,
    cachedPiModels: existingSettings.cachedPiModels,
    cachedDeepSeekModels: existingSettings.cachedDeepSeekModels,
    cachedOpenAICompatibleModels: existingSettings.cachedOpenAICompatibleModels,
  };
  assertSettingsCredentialDestinations(next, existingSettings, credentialReplacements);
  return next;
}
