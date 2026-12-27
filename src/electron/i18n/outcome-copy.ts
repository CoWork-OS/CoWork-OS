import { translate, type DesktopCatalogStringKey } from "./catalog";
import type { SupportedLanguage } from "./language";

/**
 * Desktop localization of the shared run-outcome copy.
 *
 * `classifyRunOutcome` (`src/shared/run-outcome.ts`) and `describeOutcomeFollowUp`
 * (`src/shared/run-outcome-presentation.ts`) produce English labels and guidance
 * that also serve channel deliveries whose audience can differ from the workspace
 * owner, so those shared modules stay untouched. Desktop notifications, whose
 * audience is the app owner, map the English strings to catalog keys here; a
 * string without a mapping passes through unchanged (forward-compatible with new
 * outcomes added to the shared modules).
 *
 * The maps are `Map` (not plain objects) so inherited `Object.prototype` names
 * such as "constructor" or "toString" pass through literally instead of
 * resolving to a function.
 */

const OUTCOME_LABEL_KEYS = new Map<string, DesktopCatalogStringKey>([
  ["Stopping", "notifications.outcome.stopping"],
  ["Cancelled", "notifications.outcome.cancelled"],
  ["Failed", "notifications.outcome.failed"],
  ["Interrupted", "notifications.outcome.interrupted"],
  ["Needs attention", "notifications.outcome.needsAttention"],
  ["Verifying", "notifications.outcome.verifying"],
  ["Waiting", "notifications.outcome.waiting"],
  ["In progress", "notifications.outcome.inProgress"],
  ["Verification failed", "notifications.outcome.verificationFailed"],
  ["Verification unavailable", "notifications.outcome.verificationUnavailable"],
  ["Partly done", "notifications.outcome.partlyDone"],
  ["Completed", "notifications.outcome.completed"],
  ["Unverified", "notifications.outcome.unverified"],
  ["Unknown outcome", "notifications.outcome.unknown"],
]);

const FOLLOW_UP_KEYS = new Map<string, DesktopCatalogStringKey>([
  ["Review this older result before relying on it.", "notifications.followUp.legacy"],
  ["Check whether the change took effect before trying again.", "notifications.followUp.reconcile"],
  ["Review the evidence and retry verification.", "notifications.followUp.retryVerification"],
  ["Review the last step before resuming.", "notifications.followUp.resume"],
  ["Review the pending approval.", "notifications.followUp.pendingApproval"],
  ["Respond in the task to continue.", "notifications.followUp.respond"],
  [
    "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
    "notifications.followUp.recordedChange",
  ],
  [
    "The approval is closed. Review the request before starting again.",
    "notifications.followUp.approvalClosed",
  ],
  ["Review what happened before continuing.", "notifications.followUp.reviewWhatHappened"],
  ["Review the model's response before continuing.", "notifications.followUp.providerRefusal"],
  ["The model returned no answer. Check the last step.", "notifications.followUp.providerEmpty"],
  [
    "The model returned an invalid answer. Review the last step.",
    "notifications.followUp.providerMalformed",
  ],
  [
    "The provider connection failed. Check the last step before retrying.",
    "notifications.followUp.providerTransport",
  ],
  [
    "The required change was not confirmed. Check the target before retrying.",
    "notifications.followUp.contractUnmet",
  ],
  [
    "The run reached its limit. Review the available work before continuing.",
    "notifications.followUp.budgetExhausted",
  ],
  [
    "Check the model provider's usage limit before retrying.",
    "notifications.followUp.providerQuota",
  ],
  [
    "Check the unavailable dependency before retrying.",
    "notifications.followUp.dependencyUnavailable",
  ],
  ["Review the missing requirements.", "notifications.followUp.missingRequirements"],
  ["Review the outstanding verification checks.", "notifications.followUp.outstandingVerification"],
  ["Review the available work and remaining steps.", "notifications.followUp.availableWork"],
  ["Review the task for details.", "notifications.followUp.taskDetails"],
]);

/** Localizes a shared run-outcome label; unmapped labels pass through verbatim. */
export function localizeOutcomeLabel(language: SupportedLanguage, label: string): string {
  const key = OUTCOME_LABEL_KEYS.get(label);
  return key === undefined ? label : translate(language, key);
}

/** Localizes shared follow-up guidance; unmapped or empty text passes through. */
export function localizeFollowUpGuidance(language: SupportedLanguage, guidance: string): string {
  if (!guidance) return guidance;
  const key = FOLLOW_UP_KEYS.get(guidance);
  return key === undefined ? guidance : translate(language, key);
}
