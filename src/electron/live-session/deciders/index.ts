/**
 * Live-session decision models. See types.ts for the contract and its security principle:
 * answers are advisory and may only make behaviour stricter.
 */

import { GEMINI_DECIDER_DEFAULT_MODEL, GeminiStructuredDecider } from "./gemini-structured";
import type { GeminiStructuredDeciderDeps } from "./gemini-structured";
import { LocalRulesDecider } from "./local-rules";
import type { LocalRulesDeciderDeps } from "./local-rules";
import { OPENAI_DECISIONS_DEFAULT_MODEL, OpenAIDecisionsDecider } from "./openai-decisions";
import type { OpenAIDecisionsDeciderDeps } from "./openai-decisions";
import { StructuredDecider } from "./structured";
import type { StructuredDeciderDeps } from "./structured";
import { TYPESAFE_JEV_DEFAULT_MODELS, TypeSafeJevDecider } from "./typesafe-jev";
import type { TypeSafeJevDeciderDeps } from "./typesafe-jev";
import { DecisionError, type Decider, type DeciderId } from "./types";

export * from "./types";
export {
  DECISION_QUESTION_ID_PATTERN,
  DEFAULT_DECISION_TIMEOUT_MS,
  MAX_DECISION_IMAGE_BYTES,
  MAX_DECISION_LEVELS,
  MAX_DECISION_OPTIONS,
  MAX_DECISION_QUESTIONS,
  MAX_DECISION_STATE_TEXT_CHARS,
  validateDecisionInput,
} from "./common";
export { GeminiStructuredDecider, type GeminiStructuredDeciderDeps } from "./gemini-structured";
export {
  LOCAL_RISKY_P_MATCH,
  LOCAL_RISKY_P_NO_MATCH,
  LocalRulesDecider,
  RISKY_ACTION_RULES,
  findRiskyActions,
  type RiskyActionCategory,
  type RiskyActionRule,
} from "./local-rules";
export { OpenAIDecisionsDecider, type OpenAIDecisionsDeciderDeps } from "./openai-decisions";
export {
  StructuredDecider,
  type StructuredCompleteFn,
  type StructuredCompletionRequest,
  type StructuredCompletionResult,
  type StructuredDeciderDeps,
} from "./structured";
export {
  TYPESAFE_JEV_IMAGE_LIMITS,
  TypeSafeJevDecider,
  type TypeSafeJevDeciderDeps,
  type TypeSafeJevRoute,
} from "./typesafe-jev";

/**
 * Where a decider's credentials come from:
 * - a provider API key (`openai`, `typesafe`, `openrouter`, `gemini`),
 * - `cowork-llm`: a model already configured in CoWork, bound through `complete`,
 * - `none`: nothing needed.
 */
export type DeciderCredential =
  | "openai"
  | "typesafe"
  | "openrouter"
  | "gemini"
  | "cowork-llm"
  | "none";

export interface DeciderMetadata {
  id: DeciderId;
  displayName: string;
  description: string;
  /** Model used when none is configured; null when the decider has no model of its own. */
  defaultModel: string | null;
  /** Per-credential default model, when it depends on the route (Jev). */
  defaultModelByCredential?: Partial<Record<DeciderCredential, string>>;
  /** Whether the decider can look at the window image. */
  supportsImages: boolean;
  /** Any one of these is enough to run the decider. */
  credentials: readonly DeciderCredential[];
  /** Whether requests leave the machine. */
  network: boolean;
}

export const DECIDERS: Readonly<Record<DeciderId, DeciderMetadata>> = {
  "openai-decisions": {
    id: "openai-decisions",
    displayName: "OpenAI Decisions",
    description: "OpenAI's Decisions API: typed yes/no, choice and score answers.",
    defaultModel: OPENAI_DECISIONS_DEFAULT_MODEL,
    supportsImages: true,
    credentials: ["openai"],
    network: true,
  },
  "typesafe-jev": {
    id: "typesafe-jev",
    displayName: "TypeSafe Jev",
    description: "TypeSafe's Jev decision model, directly or through OpenRouter.",
    defaultModel: TYPESAFE_JEV_DEFAULT_MODELS.typesafe,
    defaultModelByCredential: {
      typesafe: TYPESAFE_JEV_DEFAULT_MODELS.typesafe,
      openrouter: TYPESAFE_JEV_DEFAULT_MODELS.openrouter,
    },
    supportsImages: true,
    credentials: ["typesafe", "openrouter"],
    network: true,
  },
  gemini: {
    id: "gemini",
    displayName: "Gemini (structured output)",
    description: "A fast Gemini model asked for probabilities as JSON.",
    defaultModel: GEMINI_DECIDER_DEFAULT_MODEL,
    supportsImages: true,
    credentials: ["gemini"],
    network: true,
  },
  structured: {
    id: "structured",
    displayName: "Any configured model",
    description: "A model already set up in CoWork OS, asked for probabilities as JSON.",
    defaultModel: null,
    // Depends on the bound model; the instance reports the real value.
    supportsImages: false,
    credentials: ["cowork-llm"],
    network: true,
  },
  local: {
    id: "local",
    displayName: "Offline rules",
    description: "Keyword rules on this Mac; flags risky actions, never filters speech.",
    defaultModel: null,
    supportsImages: false,
    credentials: ["none"],
    network: false,
  },
};

export interface DeciderDepsById {
  "openai-decisions": OpenAIDecisionsDeciderDeps;
  "typesafe-jev": TypeSafeJevDeciderDeps;
  gemini: GeminiStructuredDeciderDeps;
  structured: StructuredDeciderDeps;
  local?: LocalRulesDeciderDeps;
}

/**
 * Creates a decider. Throws `DecisionError` on bad deps: `auth` for a missing API key,
 * `invalid_request` for missing deps or a bad base URL.
 */
export function createDecider<K extends DeciderId>(
  id: K,
  ...args: K extends "local" ? [deps?: LocalRulesDeciderDeps] : [deps: DeciderDepsById[K]]
): Decider {
  const deps: unknown = args[0];
  const missing = () =>
    new DecisionError("invalid_request", `${id} decider needs its dependencies`, {
      deciderId: id,
    });
  switch (id) {
    case "openai-decisions":
      if (!deps) throw missing();
      return new OpenAIDecisionsDecider(deps as OpenAIDecisionsDeciderDeps);
    case "typesafe-jev":
      if (!deps) throw missing();
      return new TypeSafeJevDecider(deps as TypeSafeJevDeciderDeps);
    case "gemini":
      if (!deps) throw missing();
      return new GeminiStructuredDecider(deps as GeminiStructuredDeciderDeps);
    case "structured":
      if (!deps) throw missing();
      return new StructuredDecider(deps as StructuredDeciderDeps);
    case "local":
      return new LocalRulesDecider();
    default:
      throw new DecisionError("unsupported", "unknown decider id");
  }
}
