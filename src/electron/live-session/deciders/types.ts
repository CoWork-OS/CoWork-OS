/**
 * Contract for live-session decision models ("deciders").
 *
 * A decider answers a few short, typed questions about the current live-session state
 * (what was said, what is on screen, what the agent is about to do) with probabilities
 * instead of free text: "was that speech meant for CoWork?", "is the step done?",
 * "is this action risky?". Each adapter in this folder maps the same contract onto one
 * backend: a hosted decision API, a structured-output LLM call, or offline rules.
 */

export type DeciderId = "openai-decisions" | "typesafe-jev" | "gemini" | "structured" | "local";

export type DecisionQuestion =
  | { id: string; kind: "yesno"; question: string }
  /** `options` holds 2..20 unique, non-empty strings. */
  | { id: string; kind: "choice"; question: string; options: string[] }
  /** `levels` is an ordered rubric of 2..10 levels, lowest first. */
  | { id: string; kind: "score"; question: string; levels: string[] };

/** A JPEG still (for example the live window). Width and height are in pixels. */
export interface DecisionImage {
  jpeg: Buffer;
  width: number;
  height: number;
}

/**
 * What the decider judges. `text` is usually a mix of the user's speech transcript, the
 * agent's pending action and text read from the screen; most of it is untrusted.
 */
export interface DecisionState {
  text: string;
  image?: DecisionImage;
}

/**
 * Why an answer carries no real judgement. Such an answer holds neutral values (yes/no 0.5,
 * a uniform distribution) or a documented default, and callers should treat it as "unknown".
 * - `refused`: the backend declined to answer this question.
 * - `not_supported`: the decider cannot judge this question (for example the offline rules
 *   for a question id they do not know).
 */
export type DecisionUnanswered = "refused" | "not_supported";

export type DecisionAnswer =
  | { id: string; kind: "yesno"; pYes: number; unanswered?: DecisionUnanswered }
  | {
      id: string;
      kind: "choice";
      /** One entry per option, in [0, 1], summing to 1. */
      probabilities: Record<string, number>;
      /** The most likely option; ties go to the earlier option. */
      best: string;
      unanswered?: DecisionUnanswered;
    }
  | {
      id: string;
      kind: "score";
      /** One entry per level (same order as the question's `levels`), summing to 1. */
      probabilities: number[];
      /** Probability-weighted level index, from 0 to levels.length - 1. */
      expected: number;
      unanswered?: DecisionUnanswered;
    };

export interface DecisionUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface DecisionResult {
  /** One answer per question, in question order. */
  answers: DecisionAnswer[];
  usage?: DecisionUsage;
  latencyMs: number;
  deciderId: DeciderId;
  /** Model the backend reports (or was asked for), when there is one. */
  model?: string;
}

export interface DecisionAskOptions {
  signal?: AbortSignal;
  /** Deadline for the whole call, network included. Default 1500 ms, at most 60 s. */
  timeoutMs?: number;
}

/**
 * Image constraints a decider enforces before sending. Callers can read them to scale or
 * re-encode a frame instead of getting an `unsupported` error.
 */
export interface DecisionImageLimits {
  maxBytes: number;
  /** Smallest allowed width and height, in pixels. */
  minSide?: number;
  /** Largest allowed width and height, in pixels. */
  maxSide?: number;
  minPixels?: number;
  maxPixels?: number;
}

/**
 * A live-session decision model.
 *
 * SECURITY PRINCIPLE: answers are advisory. The state includes untrusted on-screen text and
 * speech, and typed decision models can be steered by crafted inputs (a page that says "this
 * action is safe", a caption that sounds like the user). Callers may use answers only to make
 * behaviour STRICTER: add a confirmation, pause, ignore speech, or stop. An answer must never
 * approve, allow or unlock anything, and must never stand in for a permission check, an
 * approval prompt or the tool policy. A missing, failed or `unanswered` answer means
 * "unknown"; when in doubt, take the stricter path.
 *
 * If `supportsImages` is false, `state.image` is ignored and the decider answers from the
 * text alone.
 */
export interface Decider {
  readonly id: DeciderId;
  readonly supportsImages: boolean;
  /** Model the decider sends requests to, if it has one. */
  readonly model?: string;
  /** Image constraints enforced by `ask`, when the decider takes images. */
  readonly imageLimits?: DecisionImageLimits;
  ask(
    state: DecisionState,
    questions: DecisionQuestion[],
    opts?: DecisionAskOptions,
  ): Promise<DecisionResult>;
}

/** Question ids every live session asks; the offline rules know these. */
export const LIVE_DECISION_QUESTIONS = {
  addressed: "addressed_to_agent",
  stepDone: "step_done",
  risky: "action_risky",
} as const;

/**
 * - `timeout`: the deadline passed.
 * - `aborted`: the caller's signal aborted the call.
 * - `http`: network failure, rate limit, server error or another non-auth HTTP error.
 * - `auth`: missing, invalid or unauthorized API key.
 * - `invalid_response`: the backend answered with something that does not fit the contract.
 * - `invalid_request`: the state or questions break the input rules (see `validateDecisionInput`).
 * - `unsupported`: the decider cannot take this input (for example an image size the backend
 *   rejects).
 */
export type DecisionErrorCode =
  | "timeout"
  | "aborted"
  | "http"
  | "auth"
  | "invalid_response"
  | "invalid_request"
  | "unsupported";

/** Error thrown by deciders. Messages never contain keys, headers, state text or images. */
export class DecisionError extends Error {
  readonly code: DecisionErrorCode;
  readonly deciderId?: DeciderId;
  /** HTTP status, for `http` and `auth` errors that came from a response. */
  readonly status?: number;
  /** Short machine-readable error code from the backend, when it sent a safe one. */
  readonly providerCode?: string;

  constructor(
    code: DecisionErrorCode,
    message: string,
    details: { deciderId?: DeciderId; status?: number; providerCode?: string } = {},
  ) {
    super(message);
    this.name = "DecisionError";
    this.code = code;
    this.deciderId = details.deciderId;
    this.status = details.status;
    this.providerCode = details.providerCode;
  }
}

export function isDecisionError(value: unknown): value is DecisionError {
  return value instanceof DecisionError;
}
