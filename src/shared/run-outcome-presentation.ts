import type { Task, TaskEvent } from "./types";
import {
  AWAITING_EVENT_REASON,
  classifyRunOutcome,
  type RunOutcome,
  type RunSnapshot,
} from "./run-outcome";

/** Shown for a `wait_for_agent` call that ended before the sub-agent did. */
export const SUB_AGENT_STILL_RUNNING_LABEL = "Sub-agent still running";

/** A pending request row can outlive the run that created it. */
export function canRespondToTaskRequest(task: RunSnapshot): boolean {
  const outcome = classifyRunOutcome(task);
  return (
    outcome.exitCode === null &&
    task.terminalStatus !== "awaiting_verification" &&
    task.terminalStatus !== "resume_available" &&
    task.outcomeReason !== "tool_outcome_unknown" &&
    task.outcomeReason !== "ledger_unavailable" &&
    task.outcomeReason !== AWAITING_EVENT_REASON &&
    task.outcomeReason !== "cancelling"
  );
}

/** Said when nothing more is known. A surface that can show the task's own error says that instead. */
export const NO_OUTCOME_DETAIL = "Review the task for details.";

// Keep result guidance free of task contents. These strings are also used in notifications
// and channel deliveries whose audience can differ from the workspace owner's.
export function describeOutcomeFollowUp(task: RunSnapshot, outcome: RunOutcome): string {
  if (outcome.kind === "legacy") return "Review this older result before relying on it.";
  switch (outcome.nextAction) {
    case "reconcile":
      return "Check whether the change took effect before trying again.";
    case "retry_verification":
      return "Review the evidence and retry verification.";
    case "resume":
      return "Review the last step before resuming.";
    case "respond":
      return task.terminalStatus === "awaiting_approval"
        ? "Review the pending approval."
        : "Respond in the task to continue.";
    case "review":
      if (outcome.kind === "needs_action") {
        if (task.outcomeReason === "review_before_replay") {
          return "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.";
        }
        return task.terminalStatus === "awaiting_approval"
          ? "The approval is closed. Review the request before starting again."
          : "Review what happened before continuing.";
      }
      switch (
        task.outcomeReason ??
        (task.providerStop ? "provider_" + String(task.providerStop) : undefined)
      ) {
        case "provider_refusal":
          return "Review the model's response before continuing.";
        case "provider_empty":
          return "The model returned no answer. Check the last step.";
        case "provider_malformed":
          return "The model returned an invalid answer. Review the last step.";
        case "provider_transport_error":
          return "The provider connection failed. Check the last step before retrying.";
      }
      switch (task.failureClass) {
        case "contract_unmet_write_required":
          return "The required change was not confirmed. Check the target before retrying.";
        case "budget_exhausted":
          return "The run reached its limit. Review the available work before continuing.";
        case "provider_quota":
          return "Check the model provider's usage limit before retrying.";
        case "dependency_unavailable":
          return "Check the unavailable dependency before retrying.";
        case "required_contract":
          return "Review the missing requirements.";
        case "required_verification":
          return "Review the outstanding verification checks.";
        default:
          return outcome.kind === "partial"
            ? "Review the available work and remaining steps."
            : NO_OUTCOME_DETAIL;
      }
    case "none":
    case "wait":
      return "";
  }
}

/** Relate a live result to its durable row. Older events may lack a run identifier. */
export function matchesRunEvent(
  task: { id: string; runId?: string; runRevision?: number },
  event: { runId?: unknown; runRevision?: unknown },
): boolean {
  if (typeof event.runId === "string" && event.runId !== (task.runId ?? task.id)) return false;
  return (
    typeof event.runRevision !== "number" ||
    task.runRevision === undefined ||
    task.runRevision === event.runRevision
  );
}

/** Find the durable start of a new turn before reading task-wide messages or files. */
export function currentRunStartEvent(
  task: Pick<Task, "id" | "runId">,
  events: readonly TaskEvent[],
): TaskEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    const type = event.legacyType ?? event.payload?.legacyType ?? event.type;
    if (
      type !== "task_resumed" ||
      event.taskId !== task.id ||
      event.payload?.newRunStarted !== true
    )
      continue;
    if (task.runId && task.runId !== task.id && event.payload.runId !== task.runId) continue;
    return event;
  }
  return undefined;
}

/** Preserve exact successful text. Incomplete text must carry its own status in a channel. */
export function channelResultText(task: RunSnapshot, text: string): string {
  const outcome = classifyRunOutcome(task);
  if (outcome.successful) return text;
  return [[outcome.label, describeOutcomeFollowUp(task, outcome)].filter(Boolean).join(" · "), text]
    .filter(Boolean)
    .join("\n\n");
}

/** Public task summaries carry outcome codes, without exposing error text or reports. */
export function taskRunSummaryFields(
  task: Pick<
    Task,
    | "runId"
    | "runRevision"
    | "terminalStatus"
    | "failureClass"
    | "verificationVerdict"
    | "outcomeReason"
    | "providerStop"
    | "awaitingUserInputReasonCode"
  >,
) {
  const code = (value: unknown) =>
    typeof value === "string" && /^[a-z][a-z0-9_]{0,80}$/.test(value);
  return {
    ...(task.runId ? { runId: task.runId } : {}),
    ...(task.runRevision !== undefined ? { runRevision: task.runRevision } : {}),
    ...(task.terminalStatus ? { terminalStatus: task.terminalStatus } : {}),
    ...(task.failureClass ? { failureClass: task.failureClass } : {}),
    ...(task.verificationVerdict ? { verificationVerdict: task.verificationVerdict } : {}),
    ...(code(task.providerStop) ? { providerStop: task.providerStop } : {}),
    ...(code(task.outcomeReason) ? { outcomeReason: task.outcomeReason } : {}),
    ...(code(task.awaitingUserInputReasonCode)
      ? { awaitingUserInputReasonCode: task.awaitingUserInputReasonCode }
      : {}),
  };
}
