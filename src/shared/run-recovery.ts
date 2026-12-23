import type { RunSnapshot } from "./run-outcome";
import type { Task, TaskEvent } from "./types";

/** Untagged history is readable, but it can never prove a subsequent turn.
 * In payloads, runId can mean a project, bot, application or workflow run. */
export function belongsToTaskRun(
  task: Pick<Task, "id" | "runId">,
  event: Pick<TaskEvent, "taskId" | "payload">,
): boolean {
  if (event.taskId && event.taskId !== task.id) return false;
  return (event.payload?.taskRunId ?? task.id) === (task.runId ?? task.id);
}

/** The operator acts on the exact run displayed by the desktop. */
export interface RunReference {
  taskId: string;
  runId: string;
  runRevision: number;
}
export interface AttemptResolution {
  attemptId: string;
  operationId: string;
  decision: "observed" | "not_applied";
}
export type RecoveryCommand = RunReference &
  (
    | { action: "inspect" }
    | { action: "finish_review" }
    | { action: "retry_verification" }
    | ({ action: "resolve" } & AttemptResolution)
  );
export interface PendingChange {
  attemptId: string;
  operationId: string;
  toolName: string;
  target?: string;
  startedAt: number;
  canResolve: boolean;
}
export interface RecoveryResult extends RunReference {
  pending: PendingChange[];
  message: string;
}

export function canRetryVerification(task: RunSnapshot): boolean {
  return (
    task.status === "failed" &&
    task.terminalStatus === "failed" &&
    !task.parentTaskId &&
    task.failureClass === "required_verification" &&
    (!task.providerStop || task.providerStop === "end_turn") &&
    (task.outcomeReason === "verification_unavailable" ||
      task.outcomeReason === "verification_failed")
  );
}
