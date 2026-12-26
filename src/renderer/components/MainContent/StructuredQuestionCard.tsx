import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { InputRequest } from "../../../shared/types";
import { InlineApprovalDraftReview } from "../ApprovalDraftReview";
import {
  EMPTY_STRUCTURED_INPUT_FLOW,
  answerQuestion,
  canOpenNextQuestion,
  highlightRow,
  highlightedRow,
  isClickableTarget,
  isTypingTarget,
  keyEventFromModalDialog,
  openNextQuestion,
  openPreviousQuestion,
  replyFieldEnterAction,
  rowForKey,
  rowLetter,
  skipQuestion,
  skippingLeavesNothing,
  splitRecommendedLabel,
  typeAnswer,
  typedAnswerRow,
} from "./structured-input-flow";
import type {
  InputRequestAnswers,
  StructuredInputFlow,
  StructuredInputStep,
  StructuredQuestion,
} from "./structured-input-flow";

/**
 * After an answer the next question's row sits under the pointer, so the second click of a double
 * click must not reach it. Sending takes a moment; the longer pause stops a second submit, and
 * still lets the person try again if sending failed.
 */
const NEXT_QUESTION_PAUSE_MS = 400;
const SUBMIT_PAUSE_MS = 1000;

/** The key that picks it, label, "Recommended" pill and description of one option row. */
export function QuestionOptionContent({
  badge,
  option,
}: {
  badge: string;
  option: StructuredQuestion["options"][number];
}) {
  const label = splitRecommendedLabel(option.label);
  return (
    <>
      <span className="input-request-option-index" aria-hidden="true">
        {badge}
      </span>
      <span className="input-request-option-copy">
        <span>
          <span className="input-request-option-label">{label.text}</span>
          {label.recommended && (
            <>
              {" "}
              <span className="input-request-option-recommended">Recommended</span>
            </>
          )}
        </span>
        {option.description && (
          <span className="input-request-option-description" title={option.description}>
            {option.description}
          </span>
        )}
      </span>
    </>
  );
}

/** Why a command needs a yes, with the part it is about: that can be far down a long script. */
export function CommandRisks({ preview }: { preview: StructuredQuestion["preview"] }) {
  const risks = preview?.risks ?? [];
  if (risks.length === 0) return null;
  const more = preview?.moreRisks ?? 0;
  return (
    <ul className="input-request-approval-risks" aria-label="Why this command needs your approval">
      {risks.map((risk) => (
        <li key={`${risk.reason}:${risk.text}`}>
          <span>{risk.reason}</span>
          <code title={risk.text}>{risk.text}</code>
        </li>
      ))}
      {more > 0 && <li>{`And ${more} more in this command`}</li>}
    </ul>
  );
}

/** The exact content a question is about, shown verbatim. */
export function QuestionPreview({ preview }: { preview: StructuredQuestion["preview"] }) {
  if (!preview) return null;
  return (
    <figure className="input-request-preview">
      <figcaption className="input-request-preview-label">{preview.label}</figcaption>
      <pre className="input-request-preview-text" tabIndex={0}>
        <code>{preview.text}</code>
      </pre>
      <CommandRisks preview={preview} />
      {preview.omittedChars ? (
        <p className="input-request-preview-note">
          {preview.omittedChars.toLocaleString()} more characters are not shown. Deny if you need to
          see all of it.
        </p>
      ) : null}
    </figure>
  );
}

interface StructuredQuestionCardProps {
  request: InputRequest;
  /** At least one question. */
  questions: readonly StructuredQuestion[];
  onSubmit: (answers: InputRequestAnswers) => void;
  onDismiss: () => void;
}

/**
 * The agent's ordinary questions, one at a time. Choosing an option answers the question and
 * opens the next one; answering or skipping the last one sends the answers. Approval decisions
 * are never drawn here: they choose first and confirm with a button.
 */
export function StructuredQuestionCard({
  request,
  questions,
  onSubmit,
  onDismiss,
}: StructuredQuestionCardProps) {
  const [flow, setFlow] = useState<StructuredInputFlow>(EMPTY_STRUCTURED_INPUT_FLOW);
  const baseId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const typedFieldRef = useRef<HTMLTextAreaElement>(null);
  const pausedUntilRef = useRef(0);
  const keepFocusInCardRef = useRef(false);

  const question = questions[flow.activeIndex];
  const options = Array.isArray(question.options) ? question.options : [];
  const typedRow = typedAnswerRow(question);
  const highlighted = highlightedRow(flow, question);
  const typedText = flow.typed[question.id] ?? "";
  const hasTypedAnswer = typedText.trim().length > 0;
  const outcome = flow.outcomes[question.id];
  const answeredRow = outcome?.kind === "answered" ? outcome.row : null;
  const severalQuestions = questions.length > 1;
  const isLastQuestion = flow.activeIndex >= questions.length - 1;
  const canGoNext = canOpenNextQuestion(flow, questions);
  const skipDismisses = skippingLeavesNothing(flow, questions);
  const titleId = `${baseId}-question`;
  const progressId = `${baseId}-progress`;

  const showFlow = (next: StructuredInputFlow) => {
    if (next.activeIndex !== flow.activeIndex) {
      keepFocusInCardRef.current = cardRef.current?.contains(document.activeElement) ?? false;
    }
    setFlow(next);
  };

  // The step carries the state after the choice, so the last answer is sent with the others
  // instead of being read back from state that is not set yet.
  // Only a pointer can land on the next question by accident; Enter can go as fast as it is hit.
  const takeStep = (step: StructuredInputStep | null, byPointer: boolean) => {
    const now = performance.now();
    if (!step || now < pausedUntilRef.current) return;
    if (step.submit) pausedUntilRef.current = now + SUBMIT_PAUSE_MS;
    else if (byPointer) pausedUntilRef.current = now + NEXT_QUESTION_PAUSE_MS;
    showFlow(step.flow);
    if (step.submit) onSubmit(step.submit);
  };
  const answerWith = (row: number, byPointer = false) =>
    takeStep(answerQuestion(flow, questions, row), byPointer);

  /** Runs a button's action once for a double click; keyboard clicks have no click count. */
  const onSingleClick = (action: (byPointer: boolean) => void) => (event: ReactMouseEvent) => {
    if (event.detail <= 1) action(event.detail > 0);
  };

  const skipOrDismiss = (byPointer: boolean) => {
    if (!skipDismisses) takeStep(skipQuestion(flow, questions), byPointer);
    else if (performance.now() >= pausedUntilRef.current) onDismiss();
  };

  const rowElement = (row: number) =>
    (rowsRef.current?.children[row] as HTMLElement | undefined) ?? null;

  const moveHighlight = (row: number) => {
    const next = Math.max(0, Math.min(typedRow, row));
    setFlow((current) => highlightRow(current, question, next));
    rowElement(next)?.scrollIntoView({ block: "nearest" });
    if (next === typedRow) typedFieldRef.current?.focus();
    // Enter clicks a focused button, so the focus follows the highlight away from it.
    else if (isClickableTarget(document.activeElement)) rowElement(next)?.focus();
  };

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (!keepFocusInCardRef.current) return;
    keepFocusInCardRef.current = false;
    const focused = document.activeElement as HTMLButtonElement | null;
    if (focused && !focused.disabled && cardRef.current?.contains(focused)) return;
    // The focused row went away with its question: carry on from the new one.
    rowsRef.current?.focus({ preventScroll: true });
  }, [flow.activeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A modal on top (e.g. the image lightbox) handles Esc and the other shortcuts itself.
      if (event.isComposing || keyEventFromModalDialog(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
        return;
      }

      // Modified keys are app shortcuts (⌘1–⌘9 open rail destinations), not option picks.
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const focused = document.activeElement;
      if (isTypingTarget(focused)) return;

      const namedRow = rowForKey(event.key, typedRow + 1);
      if (namedRow !== null) {
        event.preventDefault();
        moveHighlight(namedRow);
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        moveHighlight(highlighted + (event.key === "ArrowUp" ? -1 : 1));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        showFlow(openPreviousQuestion(flow, questions));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        showFlow(openNextQuestion(flow, questions));
      } else if (event.key === "Enter" && !isClickableTarget(focused)) {
        event.preventDefault();
        if (event.repeat) return;
        if (highlighted === typedRow && !hasTypedAnswer) typedFieldRef.current?.focus();
        else answerWith(highlighted);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  return (
    <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
      <div
        className="input-request-card input-request-card-inline input-request-card-question"
        ref={cardRef}
      >
        {/* Scrolls on its own, so the buttons stay in view below a long question. */}
        <div className="input-request-scroll" ref={scrollRef}>
          <div className="input-request-title" id={titleId}>
            {question.question}
          </div>
          <QuestionPreview preview={question.preview} />
          <InlineApprovalDraftReview request={request} />
          <div
            className="input-request-options"
            role="group"
            aria-labelledby={titleId}
            aria-describedby={severalQuestions ? progressId : undefined}
            tabIndex={-1}
            ref={rowsRef}
          >
            {options.map((option, row) => (
              <button
                key={`${question.id}-option-${row}`}
                type="button"
                className={`input-request-option${highlighted === row ? " selected" : ""}`}
                aria-pressed={answeredRow === null ? undefined : answeredRow === row}
                onFocus={() => setFlow((current) => highlightRow(current, question, row))}
                onClick={onSingleClick((byPointer) => answerWith(row, byPointer))}
              >
                <QuestionOptionContent badge={rowLetter(row)} option={option} />
              </button>
            ))}
            <label
              key={`${question.id}-typed`}
              className={`input-request-option input-request-option-typed${
                highlighted === typedRow ? " selected" : ""
              }`}
            >
              <span className="input-request-option-index" aria-hidden="true">
                {rowLetter(typedRow)}
              </span>
              <textarea
                ref={typedFieldRef}
                className="input-request-typed-field"
                placeholder="Something else"
                aria-label="Your answer"
                rows={1}
                value={typedText}
                onFocus={() => setFlow((current) => highlightRow(current, question, typedRow))}
                onChange={(event) => {
                  const text = event.target.value;
                  setFlow((current) => typeAnswer(current, question, text));
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" && !typedText) {
                    event.preventDefault();
                    rowElement(typedRow - 1)?.focus();
                    return;
                  }
                  const action = replyFieldEnterAction(
                    {
                      key: event.key,
                      shiftKey: event.shiftKey,
                      isComposing: event.nativeEvent.isComposing,
                    },
                    isLastQuestion,
                    hasTypedAnswer,
                  );
                  if (!action) return;
                  event.preventDefault();
                  if (action !== "ignore" && !event.repeat) answerWith(typedRow);
                }}
              />
            </label>
          </div>
        </div>
        <div className="input-request-actions">
          {severalQuestions && (
            <div className="input-request-pager">
              <button
                type="button"
                className="input-request-pager-step"
                aria-label="Previous question"
                disabled={flow.activeIndex === 0}
                onClick={() => showFlow(openPreviousQuestion(flow, questions))}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span
                className="input-request-pager-count"
                id={progressId}
                aria-live="polite"
                aria-atomic="true"
              >
                <span className="input-request-pager-word">Question </span>
                {`${flow.activeIndex + 1} of ${questions.length}`}
              </span>
              <button
                type="button"
                className="input-request-pager-step"
                aria-label="Next question"
                disabled={!canGoNext}
                onClick={() => showFlow(openNextQuestion(flow, questions))}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
          <button
            type="button"
            className="input-request-dismiss"
            onClick={onSingleClick(skipOrDismiss)}
          >
            {skipDismisses ? "Dismiss" : "Skip"}
          </button>
          {hasTypedAnswer && (
            <button
              type="button"
              className="input-request-submit"
              onClick={onSingleClick((byPointer) => answerWith(typedRow, byPointer))}
            >
              {isLastQuestion ? "Submit" : "Next"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
