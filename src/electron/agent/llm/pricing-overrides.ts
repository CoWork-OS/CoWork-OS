import type { ModelPricing } from "./pricing";

// https://developers.openai.com/api/docs/models/gpt-6.3-astra
const ASTRA_STANDARD_PRICING: ModelPricing = {
  inputPer1M: 8,
  outputPer1M: 40,
  cachedInputPer1M: 0.4,
  cacheWritePer1M: 10,
  longContext: {
    thresholdTokens: 272_000,
    inputPer1M: 16,
    outputPer1M: 60,
    cachedInputPer1M: 0.8,
    cacheWritePer1M: 20,
  },
};

// https://platform.claude.com/docs/en/about-claude/pricing
const OPUS_5_6_PRICING: ModelPricing = {
  inputPer1M: 4,
  outputPer1M: 20,
  cachedInputPer1M: 0.2,
  cacheWritePer1M: 5,
};
const SONNET_5_6_PRICING: ModelPricing = {
  inputPer1M: 2,
  outputPer1M: 10,
  cachedInputPer1M: 0.1,
  cacheWritePer1M: 2.5,
};

/**
 * Hand-maintained pricing exceptions. Everything else comes from the generated
 * models.dev snapshot (src/shared/model-metadata.json, `npm run models:sync`).
 *
 * Only two kinds of entries belong here, and pricing-coverage.test.ts enforces it:
 *  - retired models the catalogue no longer lists but saved settings may still use;
 *  - deliberate overrides of a catalogue price, listed in INTENTIONAL_OVERRIDES
 *    with the reason.
 * Keys are matched with the same exact-candidate rules as the snapshot, so a
 * dated id such as "claude-3-5-sonnet-20241022" resolves to "claude-3-5-sonnet".
 */
export const PRICING_OVERRIDES: Record<string, ModelPricing> = {
  // New model absent from the bundled snapshot; official standard rates:
  // https://developers.openai.com/api/docs/pricing
  "gpt-6.1-sol": {
    inputPer1M: 2,
    outputPer1M: 10,
    cachedInputPer1M: 0.1,
    cacheWritePer1M: 2.5,
    longContext: {
      thresholdTokens: 272_000,
      inputPer1M: 4,
      outputPer1M: 15,
      cachedInputPer1M: 0.2,
      cacheWritePer1M: 5,
    },
  },
  "gpt-6.3-astra": ASTRA_STANDARD_PRICING,
  "gpt-6.2-astra": ASTRA_STANDARD_PRICING,
  "gpt-6.2-sol": {
    inputPer1M: 2,
    outputPer1M: 10,
    cachedInputPer1M: 0.1,
    cacheWritePer1M: 2.5,
    longContext: {
      thresholdTokens: 272_000,
      inputPer1M: 4,
      outputPer1M: 15,
      cachedInputPer1M: 0.2,
      cacheWritePer1M: 5,
    },
  },
  // Claude 5.6 is newer than the bundled snapshot. Bedrock's global profiles bill at
  // Anthropic's rates; its regional profiles cost 10% more. The region prefix is stripped
  // before matching, so the "global." entries must stay separate.
  "claude-opus-5-6": OPUS_5_6_PRICING,
  "global.anthropic.claude-opus-5-6": OPUS_5_6_PRICING,
  "anthropic.claude-opus-5-6": {
    inputPer1M: 4.4,
    outputPer1M: 22,
    cachedInputPer1M: 0.22,
    cacheWritePer1M: 5.5,
  },
  "claude-sonnet-5-6": SONNET_5_6_PRICING,
  "global.anthropic.claude-sonnet-5-6": SONNET_5_6_PRICING,
  "anthropic.claude-sonnet-5-6": {
    inputPer1M: 2.2,
    outputPer1M: 11,
    cachedInputPer1M: 0.11,
    cacheWritePer1M: 2.75,
  },
  // Retired Anthropic models (list prices at retirement).
  "claude-sonnet-4-5": {
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cachedInputPer1M: 0.3,
    cacheWritePer1M: 3.75,
  },
  "claude-sonnet-4": { inputPer1M: 3.0, outputPer1M: 15.0, cachedInputPer1M: 0.3 },
  "claude-3-5-sonnet": { inputPer1M: 3.0, outputPer1M: 15.0, cachedInputPer1M: 0.3 },
  "claude-3-5-haiku": { inputPer1M: 0.8, outputPer1M: 4.0, cachedInputPer1M: 0.08 },
  "claude-3-opus": { inputPer1M: 15.0, outputPer1M: 75.0, cachedInputPer1M: 1.5 },
  "claude-3-sonnet": { inputPer1M: 3.0, outputPer1M: 15.0, cachedInputPer1M: 0.3 },
  "claude-3-haiku": { inputPer1M: 0.25, outputPer1M: 1.25, cachedInputPer1M: 0.025 },

  // Retired Google and OpenAI models.
  "gemini-2.0-flash": { inputPer1M: 0.1, outputPer1M: 0.4 },
  "gemini-2.0-flash-lite": { inputPer1M: 0.075, outputPer1M: 0.3 },
  "gemini-1.5-pro": { inputPer1M: 1.25, outputPer1M: 5.0 },
  "gemini-pro-1.5": { inputPer1M: 1.25, outputPer1M: 5.0 },
  "gemini-1.5-flash": { inputPer1M: 0.075, outputPer1M: 0.3 },
  // Keep the published historical rates for legacy model IDs in saved settings.
  // https://developers.openai.com/api/docs/models/gpt-4
  "gpt-4": { inputPer1M: 30.0, outputPer1M: 60.0 },
  // https://developers.openai.com/api/docs/models/gpt-3.5-turbo
  "gpt-3.5-turbo": { inputPer1M: 0.5, outputPer1M: 1.5 },
  // https://developers.openai.com/api/docs/models/o1
  o1: { inputPer1M: 15.0, outputPer1M: 60.0, cachedInputPer1M: 7.5 },
  // https://developers.openai.com/api/docs/models/o1-pro
  "o1-pro": { inputPer1M: 150.0, outputPer1M: 600.0 },
  // https://developers.openai.com/api/docs/models/o3
  o3: { inputPer1M: 2.0, outputPer1M: 8.0, cachedInputPer1M: 0.5 },
  // https://developers.openai.com/api/docs/models/o3-pro
  "o3-pro": { inputPer1M: 20.0, outputPer1M: 80.0 },
  // https://developers.openai.com/api/docs/models/o3-mini
  "o3-mini": { inputPer1M: 1.1, outputPer1M: 4.4, cachedInputPer1M: 0.55 },
  // https://developers.openai.com/api/docs/models/o4-mini
  "o4-mini": { inputPer1M: 1.1, outputPer1M: 4.4, cachedInputPer1M: 0.275 },
  "o1-mini": { inputPer1M: 3.0, outputPer1M: 12.0 },
  "o1-preview": { inputPer1M: 15.0, outputPer1M: 60.0 },
  "llama-3.1-405b-instruct": { inputPer1M: 3.0, outputPer1M: 3.0 },
  // Groq shut these down for free and developer accounts on 2026-08-16, and they left the
  // catalogue on 2026-12-21. Enterprise accounts can still use them; these are their last rates.
  // https://console.groq.com/docs/deprecations
  "llama-3.1-8b-instant": { inputPer1M: 0.05, outputPer1M: 0.08 },
  "llama-3.3-70b-versatile": { inputPer1M: 0.59, outputPer1M: 0.79 },
  // OpenRouter's "mistralai/mistral-large" left the catalogue on 2026-12-07 and is still in
  // the offered OpenRouter list; these are its last catalogue rates. Current ids such as
  // "mistral-large-latest" and "mistralai/mistral-large-2512" still match the catalogue first.
  "mistral-large": { inputPer1M: 2.0, outputPer1M: 6.0, cachedInputPer1M: 0.2 },

  // Image generation is billed per image by calculateImageCost(); pricing the
  // same call per token as well would double-count it.
  "gemini-2.5-flash-image": { inputPer1M: 0, outputPer1M: 0 },
  "gemini-3-pro-image-preview": { inputPer1M: 0, outputPer1M: 0 },
};

/** Overrides that intentionally shadow a catalogue price, with the reason. */
export const INTENTIONAL_OVERRIDES: Record<string, string> = {
  "gpt-6.1-sol": "official launch pricing until the bundled catalogue includes this model",
  "claude-opus-5-6": "official launch pricing until the bundled catalogue includes this model",
  "global.anthropic.claude-opus-5-6": "official launch pricing, as above",
  "anthropic.claude-opus-5-6": "official launch pricing, as above",
  "claude-sonnet-5-6": "official launch pricing until the bundled catalogue includes this model",
  "global.anthropic.claude-sonnet-5-6": "official launch pricing, as above",
  "anthropic.claude-sonnet-5-6": "official launch pricing, as above",
  "gpt-6.3-astra": "official standard and long-context pricing",
  "gpt-6.2-astra": "official standard and long-context pricing",
  "gpt-6.2-sol": "official standard and long-context pricing",
  "gemini-2.5-flash-image": "billed per image by calculateImageCost()",
  "gemini-3-pro-image-preview": "billed per image by calculateImageCost()",
};

/** Providers that run on the user's machine and never bill per token. */
export const LOCAL_PROVIDER_TYPES = new Set([
  "ollama",
  "mlx",
  "omlx",
  "rapid-mlx",
  "atomic-chat",
  "this-computer",
]);
