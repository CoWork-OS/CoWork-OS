import type { TaskEvent } from "../../shared/types";
import { APPROVAL_CARD_QUESTION_IDS } from "./approval-receipts";
import { getEffectiveTaskEventType } from "./task-event-compat";

/** One question from an answered card. An empty answer means the person skipped it. */
export interface QuestionAnswer {
  question: string;
  answer: string;
}

export interface QuestionAnswersState {
  /** Keyed by the id of the "You chose" message the answers are drawn in place of. */
  answersByEventId: ReadonlyMap<string, readonly QuestionAnswer[]>;
  /** The "asked" and "answered" rows that would repeat the card in the compact transcript. */
  foldedEventIds: ReadonlySet<string>;
}

interface AskedQuestion {
  id: string;
  /** How the main process names the question in the "You chose" message. */
  label: string;
  question: string;
}

interface AskedCard {
  eventId?: string;
  questions: AskedQuestion[];
}

/** What the main process writes for a question without an answer, now and in older sessions. */
const SKIPPED_ANSWERS: ReadonlySet<string> = new Set(["skipped", "no selection recorded"]);

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function singleLine(value: unknown): string {
  return text(value).replace(/\s+/g, " ");
}

/** The questions behind an `input_request_created` event, or null for an approval card. */
function readAskedCard(event: TaskEvent): { requestId: string; card: AskedCard } | null {
  const request = asRecord(asRecord(event.payload).request);
  const requestId = text(request.id);
  if (!requestId || !Array.isArray(request.questions)) return null;
  const questions: AskedQuestion[] = [];
  for (const candidate of request.questions.map(asRecord)) {
    const id = text(candidate.id);
    // An answered approval keeps its own receipt.
    if (APPROVAL_CARD_QUESTION_IDS.has(id)) return null;
    const label = singleLine(candidate.header) || singleLine(candidate.question) || "Question";
    questions.push({
      id,
      label,
      // Material attached under the question (a prepared change, references) is not repeated.
      question: singleLine(text(candidate.question).split(/\n\s*\n/)[0]) || label,
    });
  }
  if (questions.length === 0) return null;
  return { requestId, card: { ...(event.id ? { eventId: event.id } : {}), questions } };
}

/**
 * Reads the answers back out of the "You chose:" message: one `- <label>: <answer>` line per
 * question, in the order they were asked. Null when the message has another shape.
 */
function readAnswersFromMessage(message: string, card: AskedCard): QuestionAnswer[] | null {
  const lines = message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "));
  if (lines.length !== card.questions.length) return null;
  const answers: QuestionAnswer[] = [];
  for (const [index, asked] of card.questions.entries()) {
    const prefix = `- ${asked.label}:`;
    if (!lines[index].startsWith(prefix)) return null;
    const answer = lines[index].slice(prefix.length).trim();
    answers.push({
      question: asked.question,
      answer: SKIPPED_ANSWERS.has(answer.toLowerCase()) ? "" : answer,
    });
  }
  return answers;
}

/**
 * Pairs each answered question card with its questions, so the transcript can show what was
 * asked next to what the person chose. Events must be in transcript order. An answer whose
 * card is not among the events gets no entry and keeps its plain message.
 */
export function deriveQuestionAnswers(events: readonly TaskEvent[]): QuestionAnswersState {
  const answersByEventId = new Map<string, readonly QuestionAnswer[]>();
  const foldedEventIds = new Set<string>();
  const cardByRequestId = new Map<string, AskedCard>();
  const answerEventIdByRequestId = new Map<string, string>();

  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    if (type === "input_request_created") {
      const asked = readAskedCard(event);
      if (asked) cardByRequestId.set(asked.requestId, asked.card);
      continue;
    }

    const payload = asRecord(event.payload);
    const requestId = text(payload.requestId);
    const card = requestId ? cardByRequestId.get(requestId) : undefined;
    if (!card || !event.id) continue;

    if (type === "assistant_message") {
      if (payload.source !== "structured_input_selection") continue;
      const answers = readAnswersFromMessage(text(payload.message), card);
      if (!answers) continue;
      answersByEventId.set(event.id, answers);
      answerEventIdByRequestId.set(requestId, event.id);
      if (card.eventId) foldedEventIds.add(card.eventId);
      continue;
    }

    if (type === "input_request_resolved") {
      const answerEventId = answerEventIdByRequestId.get(requestId);
      const answers = answerEventId ? answersByEventId.get(answerEventId) : undefined;
      if (!answerEventId || !answers) continue;
      foldedEventIds.add(event.id);
      // The message shortens a long typed answer; this event has all of it.
      const recorded = asRecord(payload.answers);
      answersByEventId.set(
        answerEventId,
        answers.map((entry, index) => {
          const typed = text(asRecord(recorded[card.questions[index].id]).otherText);
          return typed ? { ...entry, answer: typed } : entry;
        }),
      );
    }
  }

  return { answersByEventId, foldedEventIds };
}

/** Changes whenever the card would draw differently; for render caches. */
export function getQuestionAnswersSignature(
  answers: readonly QuestionAnswer[] | undefined,
): string {
  return answers ? JSON.stringify(answers) : "";
}
