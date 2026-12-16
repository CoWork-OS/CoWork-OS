/**
 * Decider backed by Gemini `generateContent` with structured JSON output.
 *
 * Checked 2026-12-15 against https://aistudio.google.com/api-reference/generate-content and
 * https://aistudio.google.com/docs/structured-output (ai.google.dev redirects there):
 * - `POST {base}/models/{model}:generateContent`, key in the `x-goog-api-key` header.
 * - `generationConfig.responseMimeType: "application/json"` with `responseJsonSchema` (a JSON
 *   Schema; `minimum`/`maximum`, `minItems`/`maxItems`, `required` and
 *   `additionalProperties` are enforced). The older OpenAPI-subset `responseSchema` field is
 *   no longer listed on GenerationConfig, so it is not used.
 * - Images go in as `inlineData { mimeType, data }` parts.
 * - `thinkingConfig.thinkingLevel` is only sent when configured: models without thinking
 *   support reject it, and per-model support for each level was not verified.
 *
 * UNVERIFIED (not in the pages above): a bad key answers HTTP 400 with an error detail whose
 * `reason` is `API_KEY_INVALID`; it is mapped to `auth` alongside 401/403.
 */

import { z } from "zod";
import {
  DEFAULT_DECISION_IMAGE_LIMITS,
  buildNeutralAnswer,
  executeDecision,
  invalidResponse,
  normalizeBaseUrl,
  postDecisionJson,
  requireApiKey,
  resolveFetch,
  toUsage,
  type DecisionRunOutput,
} from "./common";
import { buildStructuredDecisionPrompt, parseStructuredDecisionReply } from "./structured";
import type {
  Decider,
  DecisionAskOptions,
  DecisionImageLimits,
  DecisionQuestion,
  DecisionResult,
  DecisionState,
} from "./types";

export const GEMINI_DECIDER_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Fastest stable Gemini listed on the models page (2026-12-15). */
export const GEMINI_DECIDER_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const GEMINI_MAX_OUTPUT_TOKENS = 2_048;

export type GeminiThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";

export interface GeminiStructuredDeciderDeps {
  apiKey: string;
  /** Defaults to GEMINI_DECIDER_DEFAULT_MODEL. A `models/` prefix is accepted. */
  model?: string;
  fetchImpl?: typeof fetch;
  /** API root including the version. Defaults to the public v1beta endpoint. */
  baseUrl?: string;
  /** Sent as `thinkingConfig.thinkingLevel` when set; omitted by default. */
  thinkingLevel?: GeminiThinkingLevel;
}

/** Finish reasons that mean the model declined rather than failed. */
const REFUSAL_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

export const geminiGenerateContentResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(z.object({ text: z.string().optional(), thought: z.boolean().optional() }))
              .max(256)
              .optional(),
          })
          .optional(),
        finishReason: z.string().max(64).optional(),
      }),
    )
    .max(16)
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().max(64).optional() }).optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
    })
    .optional(),
  modelVersion: z.string().max(256).optional(),
});

/** Builds the `generateContent` body. Exported for tests. */
export function buildGeminiDecisionRequest(
  state: DecisionState,
  questions: DecisionQuestion[],
  options: { thinkingLevel?: GeminiThinkingLevel; nonce?: string } = {},
): Record<string, unknown> {
  const prompt = buildStructuredDecisionPrompt(state, questions, {
    withImage: Boolean(state.image),
    nonce: options.nonce,
  });
  const parts: Record<string, unknown>[] = [{ text: prompt.user }];
  if (state.image) {
    parts.push({
      inlineData: { mimeType: "image/jpeg", data: state.image.jpeg.toString("base64") },
    });
  }
  return {
    systemInstruction: { parts: [{ text: prompt.system }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: prompt.jsonSchema,
      temperature: 0,
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      ...(options.thinkingLevel
        ? { thinkingConfig: { thinkingLevel: options.thinkingLevel } }
        : {}),
    },
  };
}

function isGeminiKeyRejection(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== "object") return false;
  const error = (body as Record<string, unknown>).error;
  if (!error || typeof error !== "object") return false;
  const details = (error as Record<string, unknown>).details;
  return (
    Array.isArray(details) &&
    details.some(
      (detail) =>
        detail !== null &&
        typeof detail === "object" &&
        (detail as Record<string, unknown>).reason === "API_KEY_INVALID",
    )
  );
}

/** Maps a `generateContent` response onto the questions. */
export function mapGeminiDecisionResponse(
  questions: DecisionQuestion[],
  body: unknown,
): DecisionRunOutput {
  const deciderId = "gemini" as const;
  const parsed = geminiGenerateContentResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidResponse(deciderId, "a response that does not match the schema");
  }
  const { candidates, promptFeedback, usageMetadata, modelVersion } = parsed.data;
  const usage = toUsage(
    usageMetadata?.promptTokenCount,
    (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0),
  );
  const candidate = candidates?.[0];
  if (
    promptFeedback?.blockReason ||
    (candidate?.finishReason && REFUSAL_FINISH_REASONS.has(candidate.finishReason))
  ) {
    return {
      answers: questions.map((question) => buildNeutralAnswer(question, deciderId, "refused")),
      usage,
      model: modelVersion,
    };
  }
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => part.thought !== true && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
  if (!text) throw invalidResponse(deciderId, "no answer text");
  return {
    answers: parseStructuredDecisionReply(text, questions, deciderId),
    usage,
    model: modelVersion,
  };
}

export class GeminiStructuredDecider implements Decider {
  readonly id = "gemini" as const;
  readonly supportsImages = true;
  readonly model: string;
  readonly imageLimits: DecisionImageLimits = DEFAULT_DECISION_IMAGE_LIMITS;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly thinkingLevel?: GeminiThinkingLevel;

  constructor(deps: GeminiStructuredDeciderDeps) {
    this.apiKey = requireApiKey(deps.apiKey, this.id);
    this.model = (deps.model?.trim() || GEMINI_DECIDER_DEFAULT_MODEL).replace(/^models\//, "");
    const base = normalizeBaseUrl(deps.baseUrl ?? GEMINI_DECIDER_DEFAULT_BASE_URL, this.id);
    this.url = `${base}/models/${encodeURIComponent(this.model)}:generateContent`;
    this.fetchImpl = resolveFetch(deps.fetchImpl);
    this.thinkingLevel = deps.thinkingLevel;
  }

  ask(
    state: DecisionState,
    questions: DecisionQuestion[],
    opts?: DecisionAskOptions,
  ): Promise<DecisionResult> {
    return executeDecision({
      deciderId: this.id,
      model: this.model,
      state,
      questions,
      opts,
      run: async (signal) => {
        const body = await postDecisionJson({
          deciderId: this.id,
          url: this.url,
          headers: { "x-goog-api-key": this.apiKey, "Content-Type": "application/json" },
          body: buildGeminiDecisionRequest(state, questions, { thinkingLevel: this.thinkingLevel }),
          signal,
          fetchImpl: this.fetchImpl,
          isAuthFailure: isGeminiKeyRejection,
        });
        return mapGeminiDecisionResponse(questions, body);
      },
    });
  }
}
