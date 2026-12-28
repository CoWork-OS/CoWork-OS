import { canRetryVerification } from "./run-recovery";
import type { StepFailureClass, TaskProviderStop, TaskStatus, TaskTerminalStatus } from "./types";

/** Lifecycle tells us whether a worker is alive. Only the result can authorize dependent work. */
export interface RunSnapshot {
  status: string;
  terminalStatus?: unknown;
  failureClass?: unknown;
  verificationVerdict?: unknown;
  outcomeReason?: unknown;
  providerStop?: unknown;
  parentTaskId?: unknown;
}

export type RunOutcomeKind =
  | "active"
  | "waiting"
  | "verified"
  | "legacy"
  | "partial"
  | "needs_action"
  | "verification_failed"
  | "failed"
  | "cancelled"
  | "interrupted";
/** `outcomeReason` of a paused task that continues by itself when an event arrives. */
export const AWAITING_EVENT_REASON = "awaiting_event";

export type RunNextAction =
  | "wait"
  | "respond"
  | "review"
  | "resume"
  | "reconcile"
  | "retry_verification"
  | "none";
export interface RunOutcome {
  kind: RunOutcomeKind;
  label: string;
  successful: boolean;
  canAdvance: boolean;
  /** Null means keep following. An interrupted client handles its own signal separately. */
  exitCode: 0 | 1 | 3 | null;
  nextAction: RunNextAction;
}

function result(
  kind: RunOutcomeKind,
  label: string,
  exitCode: RunOutcome["exitCode"],
  nextAction: RunNextAction,
): RunOutcome {
  return {
    kind,
    label,
    successful: kind === "verified",
    canAdvance: kind === "verified",
    exitCode,
    nextAction,
  };
}

export function classifyRunOutcome(task: RunSnapshot): RunOutcome {
  const { status, terminalStatus: terminal, verificationVerdict: verdict, failureClass } = task;
  const unresolved =
    task.outcomeReason === "tool_outcome_unknown" || task.outcomeReason === "ledger_unavailable";
  if (task.outcomeReason === "cancelling" && status !== "cancelled")
    return result("waiting", "Stopping", null, "wait");
  if (status === "cancelled")
    return result("cancelled", "Cancelled", 1, unresolved ? "reconcile" : "none");
  if (status === "failed" && unresolved) return result("failed", "Failed", 1, "reconcile");
  if (status === "interrupted")
    return result("interrupted", "Interrupted", 1, unresolved ? "reconcile" : "resume");
  if (unresolved && (status === "paused" || status === "blocked" || status === "completed"))
    return result("needs_action", "Needs attention", 3, "reconcile");
  if (status !== "failed") {
    if (terminal === "awaiting_verification") return result("waiting", "Verifying", null, "wait");
    if (status === "paused" || status === "blocked") {
      const needsReply = terminal === "needs_user_action" || terminal === "awaiting_approval";
      return result(
        "waiting",
        needsReply ? "Needs attention" : "Waiting",
        null,
        needsReply ? "respond" : "wait",
      );
    }
    if (status !== "completed") return result("active", "In progress", null, "wait");
    if (terminal === "needs_user_action" || terminal === "awaiting_approval") {
      return result("needs_action", "Needs attention", 3, "review");
    }
    if (terminal === "resume_available") return result("interrupted", "Interrupted", 1, "resume");
  }
  if (
    verdict === "FAIL" ||
    (failureClass === "required_verification" && terminal !== "partial_success")
  ) {
    return result(
      "verification_failed",
      task.outcomeReason === "verification_failed" || verdict === "FAIL"
        ? "Verification failed"
        : "Verification unavailable",
      1,
      canRetryVerification(task) ? "retry_verification" : "review",
    );
  }
  if (status === "failed" || terminal === "failed") return result("failed", "Failed", 1, "review");
  // A stale or contradictory success flag cannot override a typed provider stop.
  if (task.providerStop && task.providerStop !== "end_turn" && task.providerStop !== "max_tokens")
    return result("failed", "Failed", 1, "review");
  if (
    terminal === "partial_success" ||
    verdict === "PARTIAL" ||
    failureClass ||
    task.providerStop === "max_tokens"
  ) {
    return result("partial", "Partly done", 1, "review");
  }
  if (terminal === "ok") return result("verified", "Completed", 0, "none");
  // A pre-contract row may still be read by old CLI clients. It cannot certify another run.
  if (terminal == null) return result("legacy", "Unverified", 0, "review");
  return result("failed", "Unknown outcome", 1, "review");
}

export interface RunCheck {
  id: string;
  required: boolean;
  state: "passed" | "failed" | "missing";
}
export interface RunDecisionInput {
  requestedStatus: TaskStatus;
  terminalStatus?: TaskTerminalStatus;
  failureClass?: StepFailureClass;
  checks?: readonly RunCheck[];
  unresolvedEffects?: readonly string[];
  verification?: "passed" | "failed" | "unavailable" | "partial";
  providerStop?: TaskProviderStop;
}
export interface RunDecision {
  status: TaskStatus;
  terminalStatus: TaskTerminalStatus;
  failureClass?: StepFailureClass;
  reason: string;
  remaining: string[];
  nextAction: RunNextAction;
}

/** Only evidence supplied by the current run is eligible. Previous output stays available for inspection. */
export function decideRunOutcome(input: RunDecisionInput): RunDecision {
  const {
    requestedStatus: status,
    terminalStatus: terminal,
    failureClass: failure,
    providerStop,
  } = input;
  const unmet = input.checks?.filter((check) => check.state !== "passed") ?? [];
  const remaining = [
    ...new Set([...(input.unresolvedEffects ?? []), ...unmet.map((check) => check.id)]),
  ];
  const decide = (
    status: TaskStatus,
    terminalStatus: TaskTerminalStatus,
    reason: string,
    failureClass?: StepFailureClass,
    action?: RunNextAction,
  ): RunDecision => {
    const snapshot = { status, terminalStatus, failureClass };
    return {
      ...snapshot,
      reason,
      remaining,
      nextAction:
        input.unresolvedEffects?.length && ["cancelled", "failed", "interrupted"].includes(status)
          ? "reconcile"
          : (action ??
            classifyRunOutcome({ ...snapshot, outcomeReason: reason, providerStop }).nextAction),
    };
  };
  if (status === "cancelled") return decide(status, "failed", "cancelled", failure);
  if (status === "failed" || terminal === "failed")
    return decide("failed", "failed", failure ?? "failed", failure ?? "unknown");
  if (status === "interrupted" || terminal === "resume_available")
    return decide("interrupted", "resume_available", "interrupted", failure);
  if (
    status === "blocked" ||
    terminal === "awaiting_approval" ||
    terminal === "awaiting_verification"
  ) {
    const wait = terminal === "awaiting_verification" ? terminal : "awaiting_approval";
    return decide("blocked", wait, wait);
  }
  if (input.unresolvedEffects?.length) {
    return decide(
      status === "completed" ? "completed" : "paused",
      "needs_user_action",
      "tool_outcome_unknown",
      undefined,
      "reconcile",
    );
  }
  if (status === "paused" || terminal === "needs_user_action")
    return decide(
      status === "completed" ? "completed" : "paused",
      "needs_user_action",
      "needs_user_action",
    );
  if (input.verification === "failed" || input.verification === "unavailable") {
    return decide(
      "failed",
      "failed",
      "verification_" + input.verification,
      "required_verification",
      "retry_verification",
    );
  }
  if (providerStop && providerStop !== "end_turn" && providerStop !== "max_tokens") {
    return decide(
      "failed",
      "failed",
      "provider_" + providerStop,
      providerStop === "transport_error" ? "dependency_unavailable" : "contract_error",
    );
  }
  if (unmet.some((check) => check.required))
    return decide("failed", "failed", "missing_requirement", failure ?? "required_contract");
  if (input.verification === "partial")
    return decide("completed", "partial_success", "partial_verification", "required_verification");
  if (providerStop === "max_tokens")
    return decide("completed", "partial_success", "max_tokens", "budget_exhausted");
  if (terminal === "partial_success" || unmet.length)
    return decide("completed", "partial_success", "partial_success", failure ?? "contract_error");
  if (failure) return decide("failed", "failed", failure, failure);
  return decide(status, "ok", "requirements_met");
}

/**
 * Whether `wait_for_agent` answered that the sub-agent is still at work. The call did what it was
 * asked, so it is no failure; the sub-agent has not finished, so it is no result either. Reads the
 * tool's own answer and the one recorded for the model. The tool name comes from the host (a
 * connector's tools start with `mcp_`), so no connector can claim this.
 */
export function isSubAgentStillRunning(toolName: string | undefined, result: unknown): boolean {
  if (toolName !== "wait_for_agent" || !result || typeof result !== "object") return false;
  const answer = result as Record<string, unknown>;
  return (
    answer.status === "running" &&
    typeof answer.task_id === "string" &&
    answer.task_id.trim() !== "" &&
    !answer.error &&
    // Marked unsuccessful only by the record of a pending call.
    (answer.success === true || answer.pending === true)
  );
}
