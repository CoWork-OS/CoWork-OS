import {
  ApprovalDraftReview,
  InlineApprovalDraftReview,
  useInlineApprovalDraftReview,
} from "../ApprovalDraftReview";
import { ApprovalActionCard } from "../ApprovalActionCard/ApprovalActionCard";
import { AppAccessCard } from "../AppAccessCard/AppAccessCard";
import { RentalApprovalCard } from "../RentalApprovalCard/RentalApprovalCard";
import { normalizeApprovalAppCard } from "../../../shared/approval-app-card";
import { normalizeApprovalRentalCard } from "../../../shared/approval-rental-card";
import {
  actionCardButtonLabel,
  normalizeApprovalActionCard,
} from "../../../shared/approval-action-card";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  ASSISTANT_APPROVAL_QUESTION_ID,
  RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID,
  isApprovalDecisionQuestionId,
} from "../../../shared/approval-draft-presentation";
import type { InputRequest } from "../../../shared/types";
import { FileChangePreview } from "./FileChangePreview/FileChangePreview";
import { describeFileChanges } from "./FileChangePreview/file-change-view";
import { CommandRisks, QuestionPreview } from "./QuestionPreview";
import { QuestionOptionContent, StructuredQuestionCard } from "./StructuredQuestionCard";
import {
  appCardKeyDecision,
  enterConfirmsDecision,
  isClickableTarget,
  isTypingTarget,
  keyEventFromModalDialog,
  keyEventIsForCard,
  replyFieldEnterAction,
} from "./structured-input-flow";
import type { CardKeys, InputRequestAnswers } from "./structured-input-flow";

export { keyEventFromModalDialog, replyFieldEnterAction };
export type { InputRequestAnswers };

type ReviewDecisionState = "pending" | "valid" | "invalid";

export function responsibilityActionReviewDecisionAllowed(
  question: InputRequest["questions"][number],
  selectedOption: number | undefined,
  reviewState: ReviewDecisionState,
): boolean {
  if (question.id !== RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID) return true;
  const label = question.options[selectedOption ?? -1]?.label.trim().toLowerCase();
  if (label === "deny once") return true;
  return label === "allow once" && reviewState === "valid";
}

export function responsibilityActionReviewOptionDisabled(
  question: InputRequest["questions"][number],
  optionIndex: number,
  reviewState: ReviewDecisionState,
): boolean {
  return (
    question.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID &&
    question.options[optionIndex]?.label.trim().toLowerCase() === "allow once" &&
    reviewState !== "valid"
  );
}

export interface ApprovalQuestionParts {
  title: string;
  detail: string;
  scope: string;
  /** What "Always allow" covers, when that is not just the scope. */
  coverage?: string;
}

/**
 * Lays an approval question out for the compact card: the first sentence is the title, the rest
 * is detail, and the rule scope and what "Always allow" covers get their own lines. Nothing is
 * dropped except the closing "Do you want CoWork OS to continue?", which the Deny and Allow buttons
 * already ask.
 */
export function splitApprovalQuestion(question: string): ApprovalQuestionParts {
  let text = question.replace(/\s*Do you want CoWork(?: OS)? to continue\?\s*$/, "").trim();
  let scope = "";
  const scopeMatch = /(?:^|\s)Scope: (.+?)\.(?=\s|$)/.exec(text);
  if (scopeMatch) {
    scope = scopeMatch[1].trim();
    text =
      `${text.slice(0, scopeMatch.index)} ${text.slice(scopeMatch.index + scopeMatch[0].length)}`
        .replace(/\s+/g, " ")
        .trim();
  }
  // The app adds this last, so text from the request before it cannot stand in for it.
  const coverageAt = text.lastIndexOf(" Always allow covers ");
  const coverage = coverageAt > 0 ? { coverage: text.slice(coverageAt + 1) } : {};
  if (coverageAt > 0) text = text.slice(0, coverageAt).trim();
  const sentence = /^(.+?[.?!])\s+(.+)$/s.exec(text);
  return sentence
    ? { title: sentence[1], detail: sentence[2].trim(), scope, ...coverage }
    : { title: text || question, detail: "", scope, ...coverage };
}

/** Renders quoted parts of a scope ("commands starting with "wc -l"") as inline code. */
function renderApprovalScope(scope: string) {
  return scope
    .split(/"([^"]+)"/)
    .map((part, index) =>
      index % 2 === 1 ? (
        <code key={index}>{part}</code>
      ) : part ? (
        <span key={index}>{part}</span>
      ) : null,
    );
}

interface StructuredInputPromptCardProps {
  request: InputRequest;
  onSubmit: (answers: InputRequestAnswers) => void;
  onDismiss: () => void;
  keys?: CardKeys;
}

/**
 * The agent's open question above the composer. Ordinary questions are answered by choosing;
 * approvals and exact-write reviews keep their own card, where a decision is confirmed.
 */
export function StructuredInputPromptCard(props: StructuredInputPromptCardProps) {
  const { request } = props;
  const questions = Array.isArray(request.questions) ? request.questions : [];
  if (!questions.length) return null;
  if (questions.some((question) => isApprovalDecisionQuestionId(question.id))) {
    return <DecisionPromptCard {...props} />;
  }
  // Keyed by content: re-reading the same request from the main process keeps what was answered
  // and typed, and another request starts over.
  return (
    <StructuredQuestionCard
      key={`${request.id}:${JSON.stringify(questions)}`}
      questions={questions}
      {...props}
    />
  );
}

function DecisionPromptCard({
  request,
  onSubmit,
  onDismiss,
  keys = "window",
}: StructuredInputPromptCardProps) {
  const questions = Array.isArray(request.questions) ? request.questions : [];
  const [selectedOptionByQuestion, setSelectedOptionByQuestion] = useState<Record<string, number>>(
    {},
  );
  const [otherTextByQuestion, setOtherTextByQuestion] = useState<Record<string, string>>({});
  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);
  const [approvalDetailsOpen, setApprovalDetailsOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const reviewRequestKey = `${request.taskId}:${request.id}:${request.requestedAt}:${request.status}:${JSON.stringify(request.questions)}`;
  const [responsibilityReviewState, setResponsibilityReviewState] = useState<{
    key: string;
    state: Exclude<ReviewDecisionState, "pending">;
  }>();
  const reviewDecisionState: ReviewDecisionState =
    responsibilityReviewState?.key === reviewRequestKey
      ? responsibilityReviewState.state
      : "pending";
  const onResponsibilityActionReviewStateChange = useCallback(
    (key: string, state: "valid" | "invalid") => setResponsibilityReviewState({ key, state }),
    [],
  );

  useEffect(() => {
    const nextSelected: Record<string, number> = {};
    for (const question of questions) {
      if (typeof question?.id === "string" && question.id.trim()) {
        const safeDefault =
          question.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID
            ? question.options.findIndex(
                (option) => option.label.trim().toLowerCase() === "deny once",
              )
            : -1;
        nextSelected[question.id] = safeDefault >= 0 ? safeDefault : 0;
      }
    }
    setSelectedOptionByQuestion(nextSelected);
    setOtherTextByQuestion({});
    setActiveQuestionIndex(0);
    setApprovalDetailsOpen(false);
  }, [request.id, questions]);

  const updateSelection = useCallback((questionId: string, nextIndex: number) => {
    setSelectedOptionByQuestion((prev) => ({
      ...prev,
      [questionId]: Math.max(0, nextIndex),
    }));
  }, []);

  /** Selects with a key. Enter clicks a focused button, so the focus follows the selection. */
  const selectWithKey = useCallback(
    (questionId: string, optionIndex: number) => {
      updateSelection(questionId, optionIndex);
      if (!isClickableTarget(document.activeElement)) return;
      cardRef.current
        ?.querySelector<HTMLElement>(`[data-option-index="${optionIndex}"]`)
        ?.focus({ preventScroll: true });
    },
    [updateSelection],
  );

  const isQuestionAnswered = useCallback(
    (question: InputRequest["questions"][number]) => {
      if (!question || typeof question?.id !== "string") return false;
      const selected = selectedOptionByQuestion[question.id];
      if (typeof selected !== "number") return false;
      const options = Array.isArray(question.options) ? question.options : [];
      const isOther = selected === options.length;
      if (!isOther)
        return responsibilityActionReviewDecisionAllowed(question, selected, reviewDecisionState);
      if (question.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID) return false;
      return (otherTextByQuestion[question.id] || "").trim().length > 0;
    },
    [otherTextByQuestion, reviewDecisionState, selectedOptionByQuestion],
  );

  const activeQuestion = useMemo(() => {
    if (!questions.length) return null;
    const safeIndex = Math.max(0, Math.min(questions.length - 1, activeQuestionIndex));
    return questions[safeIndex] ?? null;
  }, [activeQuestionIndex, questions]);

  const activeOptions = useMemo(
    () => (activeQuestion && Array.isArray(activeQuestion.options) ? activeQuestion.options : []),
    [activeQuestion],
  );
  const appCard = useMemo(
    () =>
      questions.length === 1 && activeQuestion?.id === ASSISTANT_APPROVAL_QUESTION_ID
        ? normalizeApprovalAppCard(activeQuestion.appCard)
        : undefined,
    [activeQuestion, questions.length],
  );
  const rentalCard = useMemo(
    () =>
      questions.length === 1 && activeQuestion?.id === ASSISTANT_APPROVAL_QUESTION_ID
        ? normalizeApprovalRentalCard(activeQuestion.rentalCard)
        : undefined,
    [activeQuestion, questions.length],
  );
  const activeIsResponsibilityReview =
    activeQuestion?.id === RESPONSIBILITY_ACTION_REVIEW_DECISION_QUESTION_ID;
  const actionCard = useMemo(
    () => normalizeApprovalActionCard(activeQuestion?.actionCard),
    [activeQuestion],
  );
  const isPlainApproval =
    questions.length === 1 &&
    activeQuestion?.id === ASSISTANT_APPROVAL_QUESTION_ID &&
    !appCard &&
    !rentalCard &&
    !actionCard;
  const captured = useInlineApprovalDraftReview({ request }, isPlainApproval);
  const changes = isPlainApproval ? activeQuestion?.preview?.changes : undefined;
  const changedFiles = useMemo(
    () =>
      changes?.length
        ? describeFileChanges(changes, captured?.draft, captured?.previews ?? [])
        : null,
    [captured, changes],
  );
  const visibleOptions = useMemo(
    () =>
      activeOptions
        .map((option, optionIndex) => ({ option, optionIndex }))
        .filter(
          ({ option }) =>
            !activeIsResponsibilityReview ||
            ["deny once", "allow once"].includes(option.label.trim().toLowerCase()),
        ),
    [activeIsResponsibilityReview, activeOptions],
  );
  const activeSelected =
    activeQuestion && typeof selectedOptionByQuestion[activeQuestion.id] === "number"
      ? selectedOptionByQuestion[activeQuestion.id]
      : 0;
  const activeOtherSelected =
    !activeIsResponsibilityReview && activeSelected === activeOptions.length;

  const getActiveOptionCount = useCallback(
    () => visibleOptions.length + (activeIsResponsibilityReview ? 0 : 1),
    [activeIsResponsibilityReview, visibleOptions.length],
  );

  const goToNextQuestion = useCallback(() => {
    setActiveQuestionIndex((prev) => Math.min(questions.length - 1, prev + 1));
  }, [questions.length]);

  const goToPreviousQuestion = useCallback(() => {
    setActiveQuestionIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const currentQuestionAnswered = useMemo(
    () => (activeQuestion ? isQuestionAnswered(activeQuestion) : false),
    [activeQuestion, isQuestionAnswered],
  );

  const canSubmit = useMemo(
    () =>
      questions.length > 0 &&
      questions.every(
        (question) =>
          isQuestionAnswered(question) &&
          responsibilityActionReviewDecisionAllowed(
            question,
            selectedOptionByQuestion[question.id],
            reviewDecisionState,
          ),
      ),
    [isQuestionAnswered, questions, reviewDecisionState, selectedOptionByQuestion],
  );

  const buildAnswers = useCallback((): InputRequestAnswers => {
    const answers: InputRequestAnswers = {};
    for (const question of questions) {
      const selected = selectedOptionByQuestion[question.id];
      if (typeof selected !== "number") continue;
      if (selected < question.options.length) {
        answers[question.id] = {
          optionLabel: question.options[selected]?.label,
        };
      } else {
        answers[question.id] = {
          otherText: (otherTextByQuestion[question.id] || "").trim(),
        };
      }
    }
    return answers;
  }, [otherTextByQuestion, questions, selectedOptionByQuestion]);

  const submitIfAllowed = useCallback(() => {
    if (canSubmit) onSubmit(buildAnswers());
  }, [buildAnswers, canSubmit, onSubmit]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!questions.length || !activeQuestion) return;
      if (!keyEventIsForCard(keys, cardRef.current, event.target)) return;
      // A modal on top (e.g. the image lightbox) handles Esc and the other shortcuts itself.
      if (keyEventFromModalDialog(event.target)) return;

      const appDecision =
        (appCard || rentalCard) && appCardKeyDecision(event, document.activeElement);
      if (appDecision) {
        const option = activeQuestion.options.find((entry) =>
          entry.label.trim().toLowerCase().startsWith(appDecision),
        );
        if (option) {
          event.preventDefault();
          event.stopPropagation();
          onSubmit({ [activeQuestion.id]: { optionLabel: option.label } });
          return;
        }
      }

      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
        return;
      }

      const activeElement = document.activeElement;
      // The message box is editable text too: a reply typed there never picks or sends a decision.
      const typingInInput = isTypingTarget(activeElement);
      const selected = selectedOptionByQuestion[activeQuestion.id] ?? 0;
      const optionCount = getActiveOptionCount();

      // Modified digits are app shortcuts (⌘1–⌘9 open rail destinations), not option picks.
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      if (/^[1-4]$/.test(event.key) && !typingInInput && !modified) {
        const nextIndex = Number(event.key) - 1;
        if (nextIndex < visibleOptions.length) {
          const option = visibleOptions[nextIndex];
          const allowed =
            !activeIsResponsibilityReview ||
            option.option.label.trim().toLowerCase() !== "allow once" ||
            reviewDecisionState === "valid";
          if (!allowed) return;
          event.preventDefault();
          selectWithKey(activeQuestion.id, option.optionIndex);
        } else if (
          !activeIsResponsibilityReview &&
          nextIndex === visibleOptions.length &&
          nextIndex < optionCount
        ) {
          event.preventDefault();
          updateSelection(activeQuestion.id, activeOptions.length);
        }
        return;
      }

      if (event.key === "ArrowUp" && !typingInInput) {
        event.preventDefault();
        const currentIndex = Math.max(
          0,
          visibleOptions.findIndex((option) => option.optionIndex === selected),
        );
        const option = visibleOptions[Math.max(0, currentIndex - 1)];
        if (option) selectWithKey(activeQuestion.id, option.optionIndex);
        return;
      }
      if (event.key === "ArrowDown" && !typingInInput) {
        event.preventDefault();
        const currentIndex = visibleOptions.findIndex((option) => option.optionIndex === selected);
        const option =
          visibleOptions[Math.min(visibleOptions.length - 1, Math.max(0, currentIndex) + 1)];
        if (option) selectWithKey(activeQuestion.id, option.optionIndex);
        return;
      }

      if (event.key === "ArrowLeft" && !typingInInput) {
        event.preventDefault();
        goToPreviousQuestion();
        return;
      }
      if (event.key === "ArrowRight" && !typingInInput) {
        event.preventDefault();
        if (activeQuestionIndex < questions.length - 1 && currentQuestionAnswered) {
          goToNextQuestion();
        }
        return;
      }

      if (event.key === "Enter" && !typingInInput) {
        if (!enterConfirmsDecision(activeElement, selected)) return;
        event.preventDefault();
        if (event.repeat) return;
        if (activeQuestionIndex < questions.length - 1) {
          if (currentQuestionAnswered) {
            goToNextQuestion();
          }
          return;
        }
        if (canSubmit) {
          submitIfAllowed();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    activeQuestion,
    activeQuestionIndex,
    appCard,
    buildAnswers,
    canSubmit,
    currentQuestionAnswered,
    getActiveOptionCount,
    goToNextQuestion,
    goToPreviousQuestion,
    keys,
    onDismiss,
    onSubmit,
    questions,
    rentalCard,
    selectedOptionByQuestion,
    selectWithKey,
    updateSelection,
    visibleOptions,
    activeIsResponsibilityReview,
    reviewDecisionState,
    activeOptions,
    submitIfAllowed,
  ]);

  if (!activeQuestion) {
    return null;
  }

  const isLastQuestion = activeQuestionIndex >= questions.length - 1;

  const otherField = activeOtherSelected ? (
    <textarea
      className="input-request-other"
      placeholder="Type your answer…"
      aria-label="Your answer"
      rows={2}
      autoFocus
      value={otherTextByQuestion[activeQuestion.id] || ""}
      onChange={(event) =>
        setOtherTextByQuestion((prev) => ({
          ...prev,
          [activeQuestion.id]: event.target.value,
        }))
      }
      onKeyDown={(event) => {
        const action = replyFieldEnterAction(
          { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
          isLastQuestion,
          currentQuestionAnswered,
        );
        if (!action) return;
        event.preventDefault();
        if (action === "next") goToNextQuestion();
        else if (action === "submit") submitIfAllowed();
      }}
    />
  ) : null;

  // Ordinary approvals get a compact decision card: who asks and why beside Deny / Allow, then the
  // exact content. The full approval text is one click away under Details.
  // The marked exact-write review keeps the full layout below, which carries its review gate.
  if (questions.length === 1 && activeQuestion.id === ASSISTANT_APPROVAL_QUESTION_ID) {
    const parts = splitApprovalQuestion(activeQuestion.question);
    const isCommand = activeQuestion.preview?.label === "Command";
    // Another agent's request already says who asks and where it runs. CoWork's own is an
    // instruction to the reader, which stays under Details.
    const title =
      isCommand && !/^.{1,120}? wants to run a command\b/.test(parts.title)
        ? "CoWork OS wants to run a command."
        : parts.title;
    const [onlyFile] = changedFiles?.length === 1 ? changedFiles : [];
    const summary = isCommand
      ? [
          activeQuestion.preview?.why ?? "",
          /\bnetwork\b/i.test(activeQuestion.question) ? "May use the network" : "",
          /\bno OS sandbox\b/i.test(activeQuestion.question) ? "Runs without a sandbox" : "",
          /\bin the background\b/i.test(activeQuestion.question) ? "Keeps running" : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : [onlyFile?.size, parts.detail].filter(Boolean).join(" · ");
    // The change above tells what is in these files. Any other file it needs is listed.
    const drawn = new Set(changedFiles?.map((file) => file.target));
    const otherFiles: typeof captured = captured && {
      ...captured,
      draft:
        captured.draft.state === "bound"
          ? {
              ...captured.draft,
              files: captured.draft.files.filter((file) => !drawn.has(file.reference)),
            }
          : captured.draft,
    };
    // Without more to tell, the link leads straight to the reply it would otherwise hide.
    const hasDetails = Boolean(parts.scope || parts.detail || title !== parts.title);
    const submitOption = (optionIndex: number) =>
      onSubmit({ [activeQuestion.id]: { optionLabel: activeOptions[optionIndex]?.label } });
    const approvalDetails = approvalDetailsOpen && (
      <div className="input-request-approval-details">
        <p>{parts.detail ? `${parts.title} ${parts.detail}` : parts.title}</p>
        {parts.scope && (
          <p className="input-request-scope">
            <span className="input-request-scope-label">Scope</span>
            <span className="input-request-scope-value">{renderApprovalScope(parts.scope)}</span>
          </p>
        )}
        {!activeOtherSelected && (
          <button
            type="button"
            className="input-request-link"
            onClick={() => updateSelection(activeQuestion.id, activeOptions.length)}
          >
            Reply instead
          </button>
        )}
      </div>
    );
    const replyActions = (
      <>
        <button
          type="button"
          className="input-request-dismiss"
          onClick={() => updateSelection(activeQuestion.id, visibleOptions[0]?.optionIndex ?? 0)}
        >
          Back
        </button>
        <button
          type="button"
          className="input-request-submit"
          onClick={submitIfAllowed}
          disabled={!canSubmit}
        >
          Send
        </button>
      </>
    );
    if (appCard) {
      return (
        <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
          <div
            ref={cardRef}
            className="input-request-card input-request-card-inline input-request-card-approval input-request-card-app"
          >
            <AppAccessCard
              card={appCard}
              options={visibleOptions}
              selected={activeSelected}
              onChoose={submitOption}
              replyActions={activeOtherSelected ? replyActions : undefined}
              detailsOpen={approvalDetailsOpen}
              onToggleDetails={() => setApprovalDetailsOpen((open) => !open)}
            >
              {approvalDetails}
              {otherField}
            </AppAccessCard>
          </div>
        </div>
      );
    }
    if (rentalCard) {
      return (
        <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
          <div
            ref={cardRef}
            className="input-request-card input-request-card-inline input-request-card-approval input-request-card-app"
          >
            <RentalApprovalCard
              card={rentalCard}
              options={visibleOptions}
              selected={activeSelected}
              onChoose={submitOption}
              replyActions={activeOtherSelected ? replyActions : undefined}
            >
              {otherField}
            </RentalApprovalCard>
          </div>
        </div>
      );
    }
    // A calendar change is drawn as the event, with buttons named for what each one does. The
    // buttons still answer with the approval's own option labels.
    if (actionCard) {
      return (
        <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
          <div
            ref={cardRef}
            className="input-request-card input-request-card-inline input-request-card-approval"
          >
            <ApprovalActionCard
              card={actionCard}
              state="pending"
              actions={
                activeOtherSelected
                  ? replyActions
                  : visibleOptions.map(({ option, optionIndex }, displayIndex) => (
                      <button
                        key={`${activeQuestion.id}-option-${optionIndex}`}
                        type="button"
                        data-option-index={optionIndex}
                        title={
                          option.description
                            ? `${option.description} (${displayIndex + 1})`
                            : undefined
                        }
                        data-selected={activeSelected === optionIndex ? "true" : undefined}
                        className={
                          option.label.trim().toLowerCase().startsWith("allow")
                            ? "input-request-submit"
                            : "input-request-dismiss"
                        }
                        onClick={() => submitOption(optionIndex)}
                      >
                        {actionCardButtonLabel(actionCard, option.label)}
                      </button>
                    ))
              }
              footer={
                <>
                  <div className="input-request-approval-meta">
                    <button
                      type="button"
                      className="input-request-link"
                      aria-expanded={approvalDetailsOpen}
                      onClick={() => setApprovalDetailsOpen((open) => !open)}
                    >
                      {approvalDetailsOpen ? "Hide details" : "Details"}
                    </button>
                    {!activeOtherSelected && (
                      <button
                        type="button"
                        className="input-request-link"
                        onClick={() => updateSelection(activeQuestion.id, activeOptions.length)}
                      >
                        Suggest a change
                      </button>
                    )}
                  </div>
                  {approvalDetails}
                  {otherField}
                </>
              }
            />
          </div>
        </div>
      );
    }
    return (
      <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
        <div
          ref={cardRef}
          className="input-request-card input-request-card-inline input-request-card-approval"
        >
          <div className="input-request-approval-row">
            <div className="input-request-approval-subject">
              <div className="input-request-approval-title">
                <span className="input-request-approval-dot" aria-hidden="true" />
                {title}
              </div>
              {activeQuestion.preview?.purpose && (
                <p className="input-request-approval-purpose">“{activeQuestion.preview.purpose}”</p>
              )}
              {activeQuestion.preview?.unanswered && (
                <p className="input-request-approval-purpose">
                  {activeQuestion.preview.unanswered}
                </p>
              )}
              {parts.coverage && (
                <p className="input-request-approval-coverage">{parts.coverage}</p>
              )}
              <div className="input-request-approval-meta">
                {summary && <span className="input-request-approval-summary">{summary}</span>}
                {hasDetails ? (
                  <button
                    type="button"
                    className="input-request-link"
                    aria-expanded={approvalDetailsOpen}
                    onClick={() => setApprovalDetailsOpen((open) => !open)}
                  >
                    {approvalDetailsOpen ? "Hide details" : "Details"}
                  </button>
                ) : (
                  !activeOtherSelected && (
                    <button
                      type="button"
                      className="input-request-link"
                      onClick={() => updateSelection(activeQuestion.id, activeOptions.length)}
                    >
                      Reply instead
                    </button>
                  )
                )}
              </div>
            </div>
            <div className="input-request-approval-actions" role="group" aria-label={parts.title}>
              {activeOtherSelected
                ? replyActions
                : visibleOptions.map(({ option, optionIndex }, displayIndex) => (
                    <button
                      key={`${activeQuestion.id}-option-${optionIndex}`}
                      type="button"
                      data-option-index={optionIndex}
                      title={
                        option.description
                          ? `${option.description} (${displayIndex + 1})`
                          : undefined
                      }
                      data-selected={activeSelected === optionIndex ? "true" : undefined}
                      className={
                        option.label.trim().toLowerCase().startsWith("allow")
                          ? "input-request-submit"
                          : "input-request-dismiss"
                      }
                      onClick={() => submitOption(optionIndex)}
                    >
                      {option.label}
                    </button>
                  ))}
            </div>
          </div>
          <CommandRisks preview={activeQuestion.preview} />
          {changedFiles ? (
            <FileChangePreview
              files={changedFiles}
              text={activeQuestion.preview?.text ?? ""}
              asked={title}
            />
          ) : (
            <QuestionPreview preview={activeQuestion.preview} />
          )}
          {otherFiles &&
            (otherFiles.draft.state === "unavailable"
              ? !changedFiles
              : otherFiles.draft.files.length > 0) && (
              <ApprovalDraftReview draft={otherFiles.draft} previews={otherFiles.previews} />
            )}
          {approvalDetails}
          {otherField}
        </div>
      </div>
    );
  }

  return (
    <div className="input-request-composer-shell" role="region" aria-label="Your input needed">
      <div
        ref={cardRef}
        className={`input-request-card input-request-card-inline${
          activeIsResponsibilityReview ? " input-request-card-review" : ""
        }`}
      >
        {/* Scrolls on its own, so the decision stays in view below a long file. */}
        <div className="input-request-review">
          <InlineApprovalDraftReview
            request={request}
            onResponsibilityActionReviewStateChange={onResponsibilityActionReviewStateChange}
          />
        </div>
        <div className="input-request-title">{activeQuestion.question}</div>
        <QuestionPreview preview={activeQuestion.preview} />
        <div
          className="input-request-options"
          role="radiogroup"
          aria-label={activeQuestion.question}
        >
          {visibleOptions.map(({ option, optionIndex }, displayIndex) => (
            <button
              key={`${activeQuestion.id}-option-${optionIndex}`}
              type="button"
              role="radio"
              aria-checked={activeSelected === optionIndex}
              data-option-index={optionIndex}
              className={`input-request-option ${activeSelected === optionIndex ? "selected" : ""}`}
              disabled={responsibilityActionReviewOptionDisabled(
                activeQuestion,
                optionIndex,
                reviewDecisionState,
              )}
              onClick={() => {
                updateSelection(activeQuestion.id, optionIndex);
              }}
            >
              <QuestionOptionContent badge={String(displayIndex + 1)} option={option} />
            </button>
          ))}
        </div>
        <div className="input-request-actions">
          <button type="button" className="input-request-dismiss" onClick={onDismiss}>
            Dismiss
          </button>
          {activeQuestionIndex > 0 && (
            <button type="button" className="input-request-dismiss" onClick={goToPreviousQuestion}>
              Back
            </button>
          )}
          {isLastQuestion ? (
            <button
              type="button"
              className="input-request-submit"
              onClick={submitIfAllowed}
              disabled={!canSubmit}
            >
              Submit
            </button>
          ) : (
            <button
              type="button"
              className="input-request-submit"
              onClick={goToNextQuestion}
              disabled={!currentQuestionAnswered}
            >
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
