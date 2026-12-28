import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { OrchestrationGraphNode, Task } from "../../../shared/types";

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
 * What a wait on a delegated node says. A blocked node holds the agent's report when its work was
 * only partly done, and a note of its own when it was blocked for another reason.
 */
export function delegatedNodeMessage(
  node: Pick<OrchestrationGraphNode, "status" | "summary" | "output">,
): string {
  if (node.status === "completed") return "Delegated work completed successfully";
  if (node.status === "blocked" && node.output && node.output === node.summary) {
    return "Delegated work did not fully succeed. The result is the agent's own report of what was done and what is missing.";
  }
  return `Delegated work ${node.status}`;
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
