/**
 * Decider backed by TypeSafe's Jev decision model, over one of two routes:
 *
 * - `typesafe`: TypeSafe's own System One API, `POST https://api.typesafe.ai/v1/systemone`
 *   (https://docs.typesafe.ai/api/system-one.md, /introduction/quickstart.md, /images.md,
 *   /api/errors.md, checked 2026-12-15). Images travel as base64 `assets` that a random
 *   reference string in `state` points at, and need the `TypeSafe-Danger-Zone-Images: true`
 *   header.
 * - `openrouter`: OpenRouter's Decisions API, `POST https://openrouter.ai/api/v1/decisions`
 *   (https://openrouter.ai/docs/api/reference/decisions and
 *   https://openrouter.ai/docs/guides/community/jev.md, checked 2026-12-15). Images travel
 *   inline in a `state` array as `{ type: "image_url", image_url: { url } }` parts.
 *
 * Both routes take the same question map (`noul` / `choice` / `score`, keyed by question id)
 * and return answers keyed the same way, so they share the question and answer mapping.
 * This API is not the OpenAI Decisions schema (no `input`, questions are a map, yes/no is
 * `noul`), so nothing is shared with openai-decisions.ts beyond the common helpers.
 *
 * Image limits come from TypeSafe's images guide (each side 280..1568 px, 78,400..2,458,624
 * pixels; images are never resized, so anything outside fails the request). OpenRouter
 * points to a separate multimodal guide that was not checked; the same Jev limits are
 * assumed there (UNVERIFIED for the openrouter route).
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getOpenRouterAttributionHeaders } from "../../agent/llm/openrouter-attribution";
import {
  MAX_DECISION_IMAGE_BYTES,
  assertImageWithinLimits,
  buildChoiceAnswer,
  buildNeutralAnswer,
  buildScoreAnswer,
  buildYesNoAnswer,
  executeDecision,
  invalidResponse,
  jpegDataUrl,
  normalizeBaseUrl,
  postDecisionJson,
  requireApiKey,
  resolveFetch,
  toUsage,
  type DecisionRunOutput,
} from "./common";
import {
  DecisionError,
  type Decider,
  type DecisionAnswer,
  type DecisionAskOptions,
  type DecisionImageLimits,
  type DecisionQuestion,
  type DecisionResult,
  type DecisionState,
} from "./types";

export type TypeSafeJevRoute = "typesafe" | "openrouter";

export const TYPESAFE_JEV_DEFAULT_BASE_URLS: Readonly<Record<TypeSafeJevRoute, string>> = {
  typesafe: "https://api.typesafe.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

/** `jev-latest` and `~typesafe/jev-latest` are the documented aliases for the newest Jev. */
export const TYPESAFE_JEV_DEFAULT_MODELS: Readonly<Record<TypeSafeJevRoute, string>> = {
  typesafe: "jev-latest",
  openrouter: "~typesafe/jev-latest",
};

export const TYPESAFE_JEV_IMAGE_LIMITS: DecisionImageLimits = {
  maxBytes: MAX_DECISION_IMAGE_BYTES,
  minSide: 280,
  maxSide: 1_568,
  minPixels: 78_400,
  maxPixels: 2_458_624,
};

export interface TypeSafeJevDeciderDeps {
  apiKey: string;
  route: TypeSafeJevRoute;
  /**
   * API root including the version, e.g. https://api.typesafe.ai/v1 or
   * https://openrouter.ai/api/v1. `/systemone` or `/decisions` is appended.
   */
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  /** Reference-string factory for image assets (tests only). */
  newAssetReference?: () => string;
}

const noulAnswerSchema = z.object({ type: z.literal("noul"), noul: z.number() });
const choiceAnswerSchema = z.object({
  type: z.literal("choice"),
  choice: z.string().nullish(),
  confidence: z.number().nullish(),
  probabilities: z.record(z.string(), z.number()),
});
const scoreAnswerSchema = z.object({
  type: z.literal("score"),
  score: z.number().nullish(),
  confidence: z.number().nullish(),
  probabilities: z.record(z.string(), z.number()),
});
const refusalAnswerSchema = z.object({ type: z.literal("refusal") });

const jevAnswerSchema = z.discriminatedUnion("type", [
  noulAnswerSchema,
  choiceAnswerSchema,
  scoreAnswerSchema,
  refusalAnswerSchema,
]);

/** Response body shared by both routes (unknown keys such as `legend` or `cost` are ignored). */
export const typeSafeJevResponseSchema = z.object({
  model: z.string().max(256).optional(),
  answers: z.record(z.string(), z.unknown()),
  usage: z
    .object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() })
    .nullish(),
});

type JevAnswer = z.infer<typeof jevAnswerSchema>;

function toJevQuestion(question: DecisionQuestion): Record<string, unknown> {
  switch (question.kind) {
    case "yesno":
      return { type: "noul", instructions: question.question };
    case "choice": {
      // Option text doubles as key and description; keys come back in `probabilities`.
      const criteria: Record<string, string> = {};
      for (const option of question.options) criteria[option] = option;
      return { type: "choice", instructions: question.question, criteria };
    }
    case "score":
      return { type: "score", instructions: question.question, criteria: [...question.levels] };
  }
}

/** Builds the request for either route. Exported for tests. */
export function buildTypeSafeJevRequest(
  route: TypeSafeJevRoute,
  model: string,
  state: DecisionState,
  questions: DecisionQuestion[],
  newAssetReference: () => string = () => `screenshot-${randomUUID()}`,
): { body: Record<string, unknown>; extraHeaders: Record<string, string> } {
  const questionMap: Record<string, unknown> = {};
  for (const question of questions) questionMap[question.id] = toJevQuestion(question);

  if (!state.image) {
    return { body: { model, state: state.text, questions: questionMap }, extraHeaders: {} };
  }
  if (route === "openrouter") {
    return {
      body: {
        model,
        state: [state.text, { type: "image_url", image_url: { url: jpegDataUrl(state.image) } }],
        questions: questionMap,
      },
      extraHeaders: {},
    };
  }
  // System One: an unguessable reference string stands in for the image wherever it appears.
  const reference = newAssetReference();
  return {
    body: {
      model,
      state: [state.text, reference],
      questions: questionMap,
      assets: {
        [reference]: {
          type: "image",
          format: "jpg",
          data_base64: state.image.jpeg.toString("base64"),
        },
      },
    },
    extraHeaders: { "TypeSafe-Danger-Zone-Images": "true" },
  };
}

function weightsFromMap(map: Record<string, number>, keys: string[]): number[] {
  const byKey = new Map(Object.entries(map));
  return keys.map((key) => byKey.get(key) ?? 0);
}

function mapJevAnswer(question: DecisionQuestion, raw: unknown): DecisionAnswer {
  const deciderId = "typesafe-jev" as const;
  const parsed = jevAnswerSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalidResponse(deciderId, "an answer that does not match the schema");
  }
  const answer: JevAnswer = parsed.data;
  if (answer.type === "refusal") {
    return buildNeutralAnswer(question, deciderId, "refused");
  }
  switch (question.kind) {
    case "yesno":
      if (answer.type !== "noul") break;
      return buildYesNoAnswer(question.id, answer.noul);
    case "choice":
      if (answer.type !== "choice") break;
      return buildChoiceAnswer(
        question.id,
        question.options,
        weightsFromMap(answer.probabilities, question.options),
        deciderId,
      );
    case "score":
      if (answer.type !== "score") break;
      return buildScoreAnswer(
        question.id,
        weightsFromMap(
          answer.probabilities,
          question.levels.map((_, index) => String(index)),
        ),
        deciderId,
      );
  }
  throw invalidResponse(deciderId, `a ${answer.type} answer for a ${question.kind} question`);
}

/** Maps a response from either route onto the questions. */
export function mapTypeSafeJevAnswers(
  questions: DecisionQuestion[],
  body: unknown,
): DecisionRunOutput {
  const parsed = typeSafeJevResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidResponse("typesafe-jev", "a response that does not match the schema");
  }
  const { answers: raw, model, usage } = parsed.data;
  const answers = questions.map((question) => {
    if (!Object.hasOwn(raw, question.id)) {
      throw invalidResponse("typesafe-jev", "no answer for one of the questions");
    }
    return mapJevAnswer(question, raw[question.id]);
  });
  return { answers, model, usage: toUsage(usage?.input_tokens, usage?.output_tokens) };
}

export class TypeSafeJevDecider implements Decider {
  readonly id = "typesafe-jev" as const;
  readonly supportsImages = true;
  readonly model: string;
  readonly route: TypeSafeJevRoute;
  readonly imageLimits: DecisionImageLimits = TYPESAFE_JEV_IMAGE_LIMITS;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly newAssetReference?: () => string;

  constructor(deps: TypeSafeJevDeciderDeps) {
    if (deps.route !== "typesafe" && deps.route !== "openrouter") {
      throw new DecisionError(
        "invalid_request",
        "typesafe-jev route must be typesafe or openrouter",
        {
          deciderId: this.id,
        },
      );
    }
    this.route = deps.route;
    this.apiKey = requireApiKey(deps.apiKey, this.id);
    const base = normalizeBaseUrl(
      deps.baseUrl ?? TYPESAFE_JEV_DEFAULT_BASE_URLS[this.route],
      this.id,
    );
    this.url = `${base}${this.route === "typesafe" ? "/systemone" : "/decisions"}`;
    this.model = deps.model?.trim() || TYPESAFE_JEV_DEFAULT_MODELS[this.route];
    this.fetchImpl = resolveFetch(deps.fetchImpl);
    this.newAssetReference = deps.newAssetReference;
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
        if (state.image) assertImageWithinLimits(state.image, this.imageLimits, this.id);
        const { body, extraHeaders } = buildTypeSafeJevRequest(
          this.route,
          this.model,
          state,
          questions,
          this.newAssetReference,
        );
        const response = await postDecisionJson({
          deciderId: this.id,
          url: this.url,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            ...(this.route === "openrouter" ? getOpenRouterAttributionHeaders() : {}),
            ...extraHeaders,
          },
          body,
          signal,
          fetchImpl: this.fetchImpl,
        });
        return mapTypeSafeJevAnswers(questions, response);
      },
    });
  }
}
