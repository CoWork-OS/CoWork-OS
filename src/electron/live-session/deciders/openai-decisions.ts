/**
 * Decider backed by the OpenAI Decisions API (`POST /v1/decisions`).
 *
 * Request and response shapes follow the official API reference and guide, checked
 * 2026-12-15:
 * - https://developers.openai.com/api/reference/resources/decisions/methods/create/index.md
 * - https://developers.openai.com/api/docs/guides/decisions
 *
 * Mapping: yesno -> `predicate`, choice -> `choice` (`choices[].value`), score -> `score`
 * (`levels[].label`). Images go in a user message as an `input_image` part with a base64 data
 * URL. The reference documents no image byte or pixel limits, so only the general limits
 * apply here.
 */

import { z } from "zod";
import {
  DECISION_STATE_GUARD,
  DEFAULT_DECISION_IMAGE_LIMITS,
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
import type {
  Decider,
  DecisionAnswer,
  DecisionAskOptions,
  DecisionImageLimits,
  DecisionQuestion,
  DecisionResult,
  DecisionState,
} from "./types";

export const OPENAI_DECISIONS_DEFAULT_BASE_URL = "https://api.openai.com/v1";
/** The reference lists `gpt-6-luna` as the only supported model. */
export const OPENAI_DECISIONS_DEFAULT_MODEL = "gpt-6-luna";

export interface OpenAIDecisionsDeciderDeps {
  apiKey: string;
  /** Defaults to https://api.openai.com/v1; `/decisions` is appended. */
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

const nameField = z.string().nullish();

const predicateAnswerSchema = z.object({
  type: z.literal("predicate"),
  name: nameField,
  probability: z.number(),
});

const choiceAnswerSchema = z.object({
  type: z.literal("choice"),
  name: nameField,
  choice: z.union([z.string(), z.boolean()]).nullish(),
  confidence: z.number().nullish(),
  probabilities: z
    .array(z.object({ value: z.union([z.string(), z.boolean()]), probability: z.number() }))
    .max(2_000),
});

const scoreAnswerSchema = z.object({
  type: z.literal("score"),
  name: nameField,
  score: z.number().nullish(),
  confidence: z.number().nullish(),
  probabilities: z
    .array(
      z.object({
        value: z.number().int(),
        label: z.string().nullish(),
        probability: z.number(),
      }),
    )
    .max(2_000),
});

const refusalAnswerSchema = z.object({ type: z.literal("refusal"), name: nameField });

const answerSchema = z.discriminatedUnion("type", [
  predicateAnswerSchema,
  choiceAnswerSchema,
  scoreAnswerSchema,
  refusalAnswerSchema,
]);

/** Response body of `POST /v1/decisions` (unknown keys are ignored). */
export const openAIDecisionResponseSchema = z.object({
  model: z.string().max(256).optional(),
  answers: z.array(answerSchema).max(2_000),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .nullish(),
});

type OpenAIAnswer = z.infer<typeof answerSchema>;

function toOpenAIQuestion(question: DecisionQuestion): Record<string, unknown> {
  switch (question.kind) {
    case "yesno":
      return { type: "predicate", name: question.id, instructions: question.question };
    case "choice":
      return {
        type: "choice",
        name: question.id,
        instructions: question.question,
        choices: question.options.map((value) => ({ value })),
      };
    case "score":
      return {
        type: "score",
        name: question.id,
        instructions: question.question,
        levels: question.levels.map((label) => ({ label })),
      };
  }
}

/** Builds the request body for `POST /v1/decisions`. Exported for tests. */
export function buildOpenAIDecisionRequest(
  model: string,
  state: DecisionState,
  questions: DecisionQuestion[],
): Record<string, unknown> {
  const content: Record<string, unknown>[] = [{ type: "input_text", text: state.text }];
  if (state.image) {
    content.push({ type: "input_image", image_url: jpegDataUrl(state.image) });
  }
  return {
    model,
    input: [
      { role: "developer", content: DECISION_STATE_GUARD },
      { role: "user", content },
    ],
    questions: questions.map(toOpenAIQuestion),
  };
}

function mapAnswer(question: DecisionQuestion, answer: OpenAIAnswer): DecisionAnswer {
  const deciderId = "openai-decisions" as const;
  if (answer.type === "refusal") {
    return buildNeutralAnswer(question, deciderId, "refused");
  }
  switch (question.kind) {
    case "yesno":
      if (answer.type !== "predicate") break;
      return buildYesNoAnswer(question.id, answer.probability);
    case "choice": {
      if (answer.type !== "choice") break;
      const byValue = new Map<string, number>();
      for (const entry of answer.probabilities) {
        if (typeof entry.value === "string") byValue.set(entry.value, entry.probability);
      }
      return buildChoiceAnswer(
        question.id,
        question.options,
        question.options.map((option) => byValue.get(option) ?? 0),
        deciderId,
      );
    }
    case "score": {
      if (answer.type !== "score") break;
      const weights = question.levels.map(() => 0);
      for (const entry of answer.probabilities) {
        if (entry.value >= 0 && entry.value < weights.length) {
          weights[entry.value] = entry.probability;
        }
      }
      return buildScoreAnswer(question.id, weights, deciderId);
    }
  }
  throw invalidResponse(deciderId, `a ${answer.type} answer for a ${question.kind} question`);
}

/** Maps the API answers onto the questions, by name, falling back to position. */
export function mapOpenAIDecisionAnswers(
  questions: DecisionQuestion[],
  body: unknown,
): DecisionRunOutput {
  const parsed = openAIDecisionResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw invalidResponse("openai-decisions", "a response that does not match the schema");
  }
  const { answers: raw, model, usage } = parsed.data;
  if (raw.length !== questions.length) {
    throw invalidResponse(
      "openai-decisions",
      `${raw.length} answers for ${questions.length} questions`,
    );
  }
  const byName = new Map<string, OpenAIAnswer>();
  for (const answer of raw) {
    if (typeof answer.name === "string") byName.set(answer.name, answer);
  }
  const answers = questions.map((question, index) => {
    const answer = byName.get(question.id) ?? (raw[index].name == null ? raw[index] : undefined);
    if (!answer) {
      throw invalidResponse("openai-decisions", "no answer for one of the questions");
    }
    return mapAnswer(question, answer);
  });
  return { answers, model, usage: toUsage(usage?.input_tokens, usage?.output_tokens) };
}

export class OpenAIDecisionsDecider implements Decider {
  readonly id = "openai-decisions" as const;
  readonly supportsImages = true;
  readonly model: string;
  readonly imageLimits: DecisionImageLimits = DEFAULT_DECISION_IMAGE_LIMITS;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;

  constructor(deps: OpenAIDecisionsDeciderDeps) {
    this.apiKey = requireApiKey(deps.apiKey, this.id);
    this.url = `${normalizeBaseUrl(deps.baseUrl ?? OPENAI_DECISIONS_DEFAULT_BASE_URL, this.id)}/decisions`;
    this.model = deps.model?.trim() || OPENAI_DECISIONS_DEFAULT_MODEL;
    this.fetchImpl = resolveFetch(deps.fetchImpl);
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
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body: buildOpenAIDecisionRequest(this.model, state, questions),
          signal,
          fetchImpl: this.fetchImpl,
        });
        return mapOpenAIDecisionAnswers(questions, body);
      },
    });
  }
}
