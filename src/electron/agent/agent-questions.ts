/**
 * Questions that Claude Code or an agent the person added asks in the middle of a turn. They get
 * CoWork's own question card: one to three single-choice questions with two or three options.
 */
import type {
  InputRequestAnswer,
  InputRequestResponse,
  RequestUserInputArgs,
} from "../../shared/types";
import type { AgentDaemon } from "./daemon";

export type AgentQuestions = RequestUserInputArgs["questions"];
export type AgentAnswers = Record<string, InputRequestAnswer>;
/** Null when the person dismissed the card, or the turn ended first. */
export type AskQuestions = (
  args: RequestUserInputArgs,
  signal: AbortSignal,
) => Promise<AgentAnswers | null>;

export type QuestionDaemon = Pick<AgentDaemon, "requestUserInput"> &
  Partial<Pick<AgentDaemon, "getPendingInputRequests" | "respondToInputRequest">>;

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const entries = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : []).map((entry) => (entry ?? {}) as Record<string, unknown>);

/** The questions as the card takes them; undefined when it can't show one of them. */
export function readQuestions(raw: unknown, idPrefix: string): AgentQuestions | undefined {
  const asked = entries(raw);
  if (asked.length < 1 || asked.length > 3) return undefined;
  const questions: AgentQuestions = [];
  for (const [index, item] of asked.entries()) {
    const question = textOf(item.question);
    const options = entries(item.options).map((option) => {
      const label = textOf(option.label);
      return { label, description: textOf(option.description) || label };
    });
    const labels = new Set(options.map(({ label }) => label.toLowerCase()));
    if (
      item.multiSelect === true ||
      item.isSecret === true ||
      !question ||
      options.length < 2 ||
      options.length > 3 ||
      labels.has("") ||
      labels.size !== options.length
    ) {
      return undefined;
    }
    questions.push({
      header: textOf(item.header).slice(0, 12) || "Question",
      id: `${idPrefix}${index + 1}`,
      question,
      options,
    });
  }
  return questions;
}

/** What the person wrote or chose for each question, in their order; "" for no answer. */
export const repliesTo = (questions: AgentQuestions, answers: AgentAnswers): string[] =>
  questions.map(({ id }) => textOf(answers[id]?.otherText) || textOf(answers[id]?.optionLabel));

export function createQuestionAsker(daemon: QuestionDaemon, taskId: string): AskQuestions {
  return async (args, signal) => {
    const withdraw = async () => {
      // The turn ended with its question still open: take the card away.
      const [pending] = (await daemon.getPendingInputRequests?.(taskId)) ?? [];
      if (pending) {
        await daemon.respondToInputRequest?.({ requestId: pending.id, status: "dismissed" });
      }
    };
    const onAbort = () => void withdraw().catch(() => {});
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const response: InputRequestResponse = await daemon.requestUserInput(taskId, args);
      return response.status === "submitted" ? (response.answers ?? null) : null;
    } catch {
      return null;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };
}
