/**
 * Groq model facts shared by the main process, Settings and onboarding.
 *
 * Source: https://console.groq.com/docs/models and
 * https://console.groq.com/docs/deprecations (checked 2026-12-24).
 */

/** Default model for new Groq setups. */
export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-20b";

/** Groq's larger production model. */
export const GROQ_LARGE_MODEL = "openai/gpt-oss-120b";

export interface RetiredGroqModel {
  replacement: string;
  shutDownOn: string;
  /** Groq still serves the model to customers with an enterprise contract. */
  enterpriseOnly: boolean;
}

/** Chat models Groq shut down in 2026, with the replacement Groq recommends. */
const RETIRED_GROQ_MODELS: Record<string, RetiredGroqModel> = {
  "llama-3.1-8b-instant": {
    replacement: GROQ_DEFAULT_MODEL,
    shutDownOn: "2026-08-16",
    enterpriseOnly: true,
  },
  "llama-3.3-70b-versatile": {
    replacement: GROQ_LARGE_MODEL,
    shutDownOn: "2026-08-16",
    enterpriseOnly: true,
  },
  "qwen/qwen3.6-27b": {
    replacement: "qwen/qwen3.8-27b",
    shutDownOn: "2026-09-14",
    enterpriseOnly: true,
  },
  "qwen/qwen3-32b": {
    replacement: GROQ_LARGE_MODEL,
    shutDownOn: "2026-07-17",
    enterpriseOnly: true,
  },
  "meta-llama/llama-4-scout-17b-16e-instruct": {
    replacement: GROQ_LARGE_MODEL,
    shutDownOn: "2026-07-17",
    enterpriseOnly: true,
  },
  "moonshotai/kimi-k2-instruct-0905": {
    replacement: GROQ_LARGE_MODEL,
    shutDownOn: "2026-04-15",
    enterpriseOnly: false,
  },
  "meta-llama/llama-4-maverick-17b-128e-instruct": {
    replacement: GROQ_LARGE_MODEL,
    shutDownOn: "2026-03-09",
    enterpriseOnly: false,
  },
};

/** Ends the name of a retired model that Groq still listed for this account. */
export const GROQ_ENTERPRISE_ONLY_LABEL = "(enterprise accounts only)";

/** The retirement record for a Groq model id, if Groq shut it down. */
export function getRetiredGroqModel(model: string | undefined): RetiredGroqModel | undefined {
  const key = (model ?? "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(RETIRED_GROQ_MODELS, key)
    ? RETIRED_GROQ_MODELS[key]
    : undefined;
}

/** The model itself, or Groq's replacement if it was shut down. */
export function currentGroqModel(model: string | undefined): string | undefined {
  return getRetiredGroqModel(model)?.replacement ?? model;
}

/**
 * The model to select once a list has loaded. A listed or retired choice is kept:
 * an enterprise account may still have a retired model, so Settings explains the
 * shutdown and offers the replacement instead of switching.
 */
export function selectGroqModel(models: Array<{ id: string }>, current: string): string {
  if (models.length === 0 || getRetiredGroqModel(current)) return current;
  if (models.some((model) => model.id === current)) return current;
  return models.some((model) => model.id === GROQ_DEFAULT_MODEL)
    ? GROQ_DEFAULT_MODEL
    : models[0].id;
}
