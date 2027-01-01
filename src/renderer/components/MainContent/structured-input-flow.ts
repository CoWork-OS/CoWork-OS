import type { InputRequest, InputRequestAnswer } from "../../../shared/types";

export type InputRequestAnswers = Record<string, InputRequestAnswer>;
export type StructuredQuestion = InputRequest["questions"][number];

/** What happened to a question. No entry means it is still open, whatever row is highlighted. */
type QuestionOutcome =
  | { kind: "answered"; row: number; answer: InputRequestAnswer }
  | { kind: "skipped" };

/**
 * Where the person is in a question card. The highlight is only a cursor: every question starts
 * with its first row highlighted, so what was answered is kept apart from it.
 */
export interface StructuredInputFlow {
  activeIndex: number;
  /** Highlighted row per question id; the row after the last option is the typed answer. */
  highlighted: Readonly<Record<string, number>>;
  typed: Readonly<Record<string, string>>;
  outcomes: Readonly<Record<string, QuestionOutcome>>;
}

/** The card after an answer or a skip, with the answers to send when that was the last question. */
export interface StructuredInputStep {
  flow: StructuredInputFlow;
  submit: InputRequestAnswers | null;
}

export const EMPTY_STRUCTURED_INPUT_FLOW: StructuredInputFlow = {
  activeIndex: 0,
  highlighted: {},
  typed: {},
  outcomes: {},
};

/** The row for a typed answer, after the question's own options. */
export function typedAnswerRow(question: StructuredQuestion): number {
  return Array.isArray(question.options) ? question.options.length : 0;
}

export function highlightedRow(flow: StructuredInputFlow, question: StructuredQuestion): number {
  return flow.highlighted[question.id] ?? 0;
}

export function highlightRow(
  flow: StructuredInputFlow,
  question: StructuredQuestion,
  row: number,
): StructuredInputFlow {
  const next = Math.max(0, Math.min(typedAnswerRow(question), row));
  if (flow.highlighted[question.id] === next) return flow;
  return { ...flow, highlighted: { ...flow.highlighted, [question.id]: next } };
}

/** Typing moves the highlight to the field, and keeps an already given typed answer in step. */
export function typeAnswer(
  flow: StructuredInputFlow,
  question: StructuredQuestion,
  text: string,
): StructuredInputFlow {
  const row = typedAnswerRow(question);
  const outcomes = { ...flow.outcomes };
  const outcome = outcomes[question.id];
  if (outcome?.kind === "answered" && outcome.row === row) {
    const otherText = text.trim();
    if (otherText) outcomes[question.id] = { kind: "answered", row, answer: { otherText } };
    else delete outcomes[question.id];
  }
  return {
    ...flow,
    highlighted: { ...flow.highlighted, [question.id]: row },
    typed: { ...flow.typed, [question.id]: text },
    outcomes,
  };
}

/** The answer a row stands for: the option's full label, or the typed text. Null when empty. */
function answerForRow(
  flow: StructuredInputFlow,
  question: StructuredQuestion,
  row: number,
): InputRequestAnswer | null {
  if (row === typedAnswerRow(question)) {
    const otherText = (flow.typed[question.id] ?? "").trim();
    return otherText ? { otherText } : null;
  }
  const optionLabel = question.options[row]?.label;
  return optionLabel ? { optionLabel } : null;
}

/** Answers to send: skipped and open questions are left out. */
export function buildAnswers(
  questions: readonly StructuredQuestion[],
  flow: StructuredInputFlow,
): InputRequestAnswers {
  const answers: InputRequestAnswers = {};
  for (const question of questions) {
    const outcome = flow.outcomes[question.id];
    if (outcome?.kind === "answered") answers[question.id] = outcome.answer;
  }
  return answers;
}

/** Opens a question, highlighting the row that answered it if it was answered before. */
function openQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
  index: number,
): StructuredInputFlow {
  const question = questions[index];
  const outcome = flow.outcomes[question.id];
  const opened = { ...flow, activeIndex: index };
  return outcome?.kind === "answered" ? highlightRow(opened, question, outcome.row) : opened;
}

function settleQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
  outcome: QuestionOutcome,
): StructuredInputStep {
  const question = questions[flow.activeIndex];
  const settled = { ...flow, outcomes: { ...flow.outcomes, [question.id]: outcome } };
  return flow.activeIndex < questions.length - 1
    ? { flow: openQuestion(settled, questions, flow.activeIndex + 1), submit: null }
    : { flow: settled, submit: buildAnswers(questions, settled) };
}

/** Answers the open question with a row and moves on. Null when the row has no answer yet. */
export function answerQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
  row: number,
): StructuredInputStep | null {
  const question = questions[flow.activeIndex];
  const answer = answerForRow(flow, question, row);
  if (!answer) return null;
  return settleQuestion(highlightRow(flow, question, row), questions, {
    kind: "answered",
    row,
    answer,
  });
}

/** Leaves the open question unanswered and moves on. */
export function skipQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
): StructuredInputStep {
  return settleQuestion(flow, questions, { kind: "skipped" });
}

/**
 * True when skipping the open question would send no answers at all. The card then offers
 * Dismiss, which pauses the task, instead of an empty answer.
 */
export function skippingLeavesNothing(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
): boolean {
  if (flow.activeIndex < questions.length - 1) return false;
  return !questions.some(
    (question, index) =>
      index !== flow.activeIndex && flow.outcomes[question.id]?.kind === "answered",
  );
}

/** A later question opens only once this one is answered or skipped. */
export function canOpenNextQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
): boolean {
  return (
    flow.activeIndex < questions.length - 1 &&
    flow.outcomes[questions[flow.activeIndex].id] !== undefined
  );
}

export function openNextQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
): StructuredInputFlow {
  return canOpenNextQuestion(flow, questions)
    ? openQuestion(flow, questions, flow.activeIndex + 1)
    : flow;
}

export function openPreviousQuestion(
  flow: StructuredInputFlow,
  questions: readonly StructuredQuestion[],
): StructuredInputFlow {
  return flow.activeIndex > 0 ? openQuestion(flow, questions, flow.activeIndex - 1) : flow;
}

/** The row a letter (A, B, …) or digit (1, 2, …) names, or null when there is no such row. */
export function rowForKey(key: string, rowCount: number): number | null {
  let row = -1;
  if (/^[1-9]$/.test(key)) row = Number(key) - 1;
  else if (/^[a-z]$/i.test(key)) row = key.toUpperCase().charCodeAt(0) - 65;
  return row >= 0 && row < rowCount ? row : null;
}

export function rowLetter(row: number): string {
  return String.fromCharCode(65 + row);
}

/**
 * Splits the closing "(Recommended)" off an option label, which the card draws as a pill. Only
 * for display: the answer sent is always the option's full label.
 */
export function splitRecommendedLabel(label: string): { text: string; recommended: boolean } {
  const match = /^(.*\S)\s*\(recommended\)\s*$/is.exec(label);
  return match ? { text: match[1], recommended: true } : { text: label, recommended: false };
}

/**
 * Enter in a typed answer sends it, like the message box; Shift+Enter (or an IME composition)
 * keeps the newline. null leaves the key alone.
 */
export function replyFieldEnterAction(
  event: { key: string; shiftKey: boolean; isComposing?: boolean },
  isLastQuestion: boolean,
  answered: boolean,
): "submit" | "next" | "ignore" | null {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return null;
  if (!answered) return "ignore";
  return isLastQuestion ? "submit" : "next";
}

/** True when a key event comes from inside an open modal dialog, which owns its own keys. */
export function keyEventFromModalDialog(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return typeof element?.closest === "function" && element.closest('[aria-modal="true"]') !== null;
}

/**
 * Where a card's keys count: anywhere in the window above a conversation's composer, or only
 * with the focus in the card, on a page with other things to do.
 */
export type CardKeys = "window" | "card";

/** True when a key pressed on this element is for the card. */
export function keyEventIsForCard(
  keys: CardKeys,
  card: Pick<Node, "contains"> | null,
  target: EventTarget | null,
): boolean {
  return keys === "window" || Boolean(card?.contains(target as Node | null));
}

/** True when keys pressed with this element focused are text, or a choice in its own list. */
export function isTypingTarget(element: Element | null): boolean {
  if (!element) return false;
  return (
    /^(input|textarea|select)$/i.test(element.tagName) ||
    (element as HTMLElement).isContentEditable === true
  );
}

/** True when Enter belongs to the focused control, which the browser clicks. */
export function isClickableTarget(element: Element | null): boolean {
  return (
    typeof element?.closest === "function" &&
    element.closest('button, a[href], summary, [role="button"]') !== null
  );
}

/**
 * True when Enter sends a decision card's selected option. A focused button keeps its own Enter,
 * so Dismiss never sends an approval; only the selected option's row confirms it.
 */
export function enterConfirmsDecision(focused: Element | null, selectedOption: number): boolean {
  if (!isClickableTarget(focused)) return true;
  const row = focused?.closest('[role="radio"][data-option-index]');
  return row?.getAttribute("data-option-index") === String(selectedOption);
}

/**
 * The keys an app card shows on its buttons: Esc denies, ⌘Enter (Ctrl+Enter elsewhere) allows.
 * ⌘Enter also sends the message box, so it stays with a field that has text in it.
 */
export function appCardKeyDecision(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat" | "isComposing"
  >,
  focused: Element | null,
): "allow" | "deny" | null {
  if (event.repeat || event.isComposing || event.shiftKey || event.altKey) return null;
  if (event.key === "Escape") return event.metaKey || event.ctrlKey ? null : "deny";
  if (event.key !== "Enter" || event.metaKey === event.ctrlKey) return null;
  if (!isTypingTarget(focused)) return "allow";
  const field = focused as HTMLInputElement | HTMLElement;
  const text = "value" in field ? field.value : field.textContent;
  return text?.trim() ? null : "allow";
}
