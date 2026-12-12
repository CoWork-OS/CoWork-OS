import type { Task } from "../../../shared/types";
import { isTerminalTaskStatus } from "../../../shared/task-status";
import { sameRunState } from "../../database/run-state-sql";

/**
 * Inbox delivery can be passive. Executing a turn must still be authorized when
 * it leaves the queue, including after media loading or a wait on the executor.
 * A person may start a fresh turn after Stop. A previously queued one may not.
 */
export function assertFollowUpAdmission(
  requested: Task,
  current: Task | undefined,
  mode: "inbox" | "queued" | "user",
): asserts current is Task {
  if (
    !current ||
    current.id !== requested.id ||
    current.workspaceId !== requested.workspaceId ||
    (current.runId ?? current.id) !== (requested.runId ?? requested.id) ||
    current.outcomeReason === "cancelling" ||
    (isTerminalTaskStatus(requested.status) && !sameRunState(current, requested)) ||
    (current.status === "cancelled" && (requested.status !== "cancelled" || mode !== "user"))
  ) {
    throw new Error(
      "This run changed or stopped before the message could start. Refresh the session.",
    );
  }
  if (mode === "inbox") return;
  if (current.status === "interrupted")
    throw new Error("Resume or discard the interrupted run before starting a new turn.");
  if (current.terminalStatus === "awaiting_verification")
    throw new Error("Wait for the current verification before starting a new turn.");
  if (
    current.outcomeReason === "tool_outcome_unknown" ||
    current.outcomeReason === "ledger_unavailable"
  ) {
    throw new Error("Review outstanding changes before starting a new turn.");
  }
  if (mode === "queued" && current.providerStop === "refusal")
    throw new Error("The provider declined this turn. Automatic continuation stopped.");
}
