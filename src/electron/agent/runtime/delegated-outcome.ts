import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { Task } from "../../../shared/types";

/** A legacy child can still contribute its saved text. Only a verified child can advance its parent. */
export function delegatedTaskResult(task: Task) {
  const outcome = classifyRunOutcome(task);
  const completed = task.status === "completed" && !outcome.canAdvance;
  const status = completed ? outcome.kind : task.status;
  const reason = typeof task.error === "string" && task.error.trim() ? task.error : outcome.label;
  return {
    success: outcome.canAdvance,
    status,
    message: outcome.canAdvance
      ? "Agent completed successfully"
      : `Agent result • ${reason}. ${task.resultSummary ? "Saved work is available for review." : ""}`.trim(),
    resultSummary: task.resultSummary,
    error: outcome.canAdvance ? undefined : reason,
  };
}

/**
 * A missing node, failed check or still-queued item prevents success for the whole request. An
 * item that still runs because the wait for it was stopped has not failed.
 */
export function delegatedBatchResult(results: readonly { status: string }[], expected: number) {
  const completed = results.filter((result) => result.status === "completed").length;
  const queued = results.filter((result) => result.status === "queued").length;
  const running = results.filter((result) => result.status === "running").length;
  const success = expected > 0 && results.length === expected && completed === expected;
  return {
    success,
    completed,
    queued,
    failed: results.length - completed - queued - running,
    message: `${success ? "Orchestration complete" : "Orchestration incomplete"}. ${completed}/${expected} succeeded.`,
  };
}
