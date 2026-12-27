import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";

/**
 * Activity labels produced by shared helpers (classifyTaskActivity and the attention queue)
 * keep stable English identifiers in data; Home, Today and the timeline map them to display
 * copy here. Unknown or dynamic labels pass through unchanged.
 */
const ACTIVITY_KEYS = new Map<string, CatalogStringKey>([
  ["Check result", "sidebar.activityLabels.CheckResult"],
  ["Approval needed", "sidebar.activityLabels.ApprovalNeeded"],
  ["Verifying", "sidebar.activityLabels.Verifying"],
  ["Response needed", "sidebar.activityLabels.ResponseNeeded"],
  ["Resume available", "sidebar.activityLabels.ResumeAvailable"],
  ["Action needed", "sidebar.activityLabels.ActionNeeded"],
  ["Paused", "sidebar.activityLabels.Paused"],
  ["Planning", "sidebar.activityLabels.Planning"],
  ["Running", "sidebar.activityLabels.Running"],
  ["Queued", "sidebar.activityLabels.Queued"],
  ["Stopping", "sidebar.activityLabels.Stopping"],
  ["Needs attention", "sidebar.activityLabels.NeedsAttention"],
  ["Waiting", "sidebar.activityLabels.Waiting"],
]);

export function localizeActivityLabel(
  language: SupportedLanguage,
  label: string | null | undefined,
): string {
  if (!label) return "";
  const key = ACTIVITY_KEYS.get(label);
  return key ? translate(language, key) : label;
}

/** Outcome labels from shared/run-outcome.ts, mapped by their stable English label. */
const OUTCOME_KEYS = new Map<string, CatalogStringKey>([
  ["Stopping", "conversationFlow.outcomeLabels.stopping"],
  ["Cancelled", "conversationFlow.activityLabels.cancelled"],
  ["Failed", "conversationFlow.activityLabels.failed"],
  ["Interrupted", "conversationFlow.outcomeLabels.interrupted"],
  ["Needs attention", "sidebar.activityLabels.NeedsAttention"],
  ["Verifying", "sidebar.activityLabels.Verifying"],
  ["Waiting", "conversationFlow.activityLabels.waiting"],
  ["In progress", "conversationFlow.inProgress"],
  ["Verification failed", "conversationFlow.activityLabels.verificationFailed"],
  ["Verification unavailable", "conversationFlow.outcomeLabels.verificationUnavailable"],
  ["Partly done", "conversationFlow.outcomeLabels.partlyDone"],
  ["Completed", "conversationFlow.activityLabels.completed"],
  ["Unverified", "conversationFlow.outcomeLabels.unverified"],
  ["Unknown outcome", "conversationFlow.outcomeLabels.unknownOutcome"],
  ["Queued", "sidebar.activityLabels.Queued"],
  ["Working", "conversationFlow.activityLabels.working"],
]);

export function localizeOutcomeLabel(
  language: SupportedLanguage,
  label: string | null | undefined,
): string {
  if (!label) return "";
  const key = OUTCOME_KEYS.get(label);
  return key ? translate(language, key) : label;
}

/**
 * Follow-up guidance from shared/run-outcome-presentation.ts, mapped by its stable English
 * wording. Shared and main-process callers keep the English text; renderer surfaces localize it.
 */
const OUTCOME_FOLLOW_UP_KEYS = new Map<string, CatalogStringKey>([
  ["Review this older result before relying on it.", "runOutcome.followUp.legacy"],
  ["Check whether the change took effect before trying again.", "runOutcome.followUp.reconcile"],
  ["Review the evidence and retry verification.", "runOutcome.followUp.retryVerification"],
  ["Review the last step before resuming.", "runOutcome.followUp.resume"],
  ["Review the pending approval.", "runOutcome.followUp.pendingApproval"],
  ["Respond in the task to continue.", "runOutcome.followUp.respondInTask"],
  [
    "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
    "runOutcome.followUp.reviewBeforeReplay",
  ],
  [
    "The approval is closed. Review the request before starting again.",
    "runOutcome.followUp.approvalClosed",
  ],
  ["Review what happened before continuing.", "runOutcome.followUp.reviewWhatHappened"],
  ["Review the model's response before continuing.", "runOutcome.followUp.providerRefusal"],
  ["The model returned no answer. Check the last step.", "runOutcome.followUp.providerEmpty"],
  [
    "The model returned an invalid answer. Review the last step.",
    "runOutcome.followUp.providerMalformed",
  ],
  [
    "The provider connection failed. Check the last step before retrying.",
    "runOutcome.followUp.providerTransportError",
  ],
  [
    "The required change was not confirmed. Check the target before retrying.",
    "runOutcome.followUp.contractUnmetWriteRequired",
  ],
  [
    "The run reached its limit. Review the available work before continuing.",
    "runOutcome.followUp.budgetExhausted",
  ],
  ["Check the model provider's usage limit before retrying.", "runOutcome.followUp.providerQuota"],
  [
    "Check the unavailable dependency before retrying.",
    "runOutcome.followUp.dependencyUnavailable",
  ],
  ["Review the missing requirements.", "runOutcome.followUp.requiredContract"],
  ["Review the outstanding verification checks.", "runOutcome.followUp.requiredVerification"],
  ["Review the available work and remaining steps.", "runOutcome.followUp.partialDefault"],
  ["Review the task for details.", "runOutcome.followUp.taskDetails"],
]);

export function localizeOutcomeFollowUp(
  language: SupportedLanguage,
  message: string | null | undefined,
): string {
  if (!message) return "";
  const key = OUTCOME_FOLLOW_UP_KEYS.get(message);
  return key ? translate(language, key) : message;
}

const ATTENTION_STATE_KEYS = new Map<string, CatalogStringKey>([
  ["Question", "today.card.state.question"],
  ["Overdue", "today.card.state.overdue"],
  ["Due soon", "today.card.state.dueSoon"],
  ["Needs you", "today.card.state.needsYou"],
  ["Suggested", "today.card.state.suggested"],
  ["Conflict", "today.card.state.conflict"],
  ["Suggested hold", "today.card.state.suggestedHold"],
  ["Meeting soon", "today.card.state.meetingSoon"],
  ["Retrying", "today.card.state.retrying"],
  ["Not sent", "today.card.state.notSent"],
  ["Sending", "today.card.state.sending"],
  ["Out of date", "today.card.state.outOfDate"],
  ["Reply drafted", "today.card.state.replyDrafted"],
  ["Closed for you", "today.card.state.closedForYou"],
]);

export function localizeAttentionState(
  language: SupportedLanguage,
  state: string | null | undefined,
): string {
  if (!state) return "";
  const key = ATTENTION_STATE_KEYS.get(state);
  if (key) return translate(language, key);
  const questions = /^(\d+) questions$/.exec(state);
  if (questions) {
    const count = Number(questions[1]);
    return count === 1
      ? translate(language, "today.card.state.questions.one", { count })
      : translate(language, "today.card.state.questions.many", { count });
  }
  return localizeActivityLabel(language, state);
}

/** A value that may come from either the activity helpers or classifyRunOutcome. */
export function localizeStatusLabel(
  language: SupportedLanguage,
  label: string | null | undefined,
): string {
  if (!label) return "";
  if (ACTIVITY_KEYS.has(label)) return localizeActivityLabel(language, label);
  return localizeOutcomeLabel(language, label);
}
