import { classifyRunOutcome, decideRunOutcome } from "../../../shared/run-outcome";
import {
  belongsToTaskRun,
  canRetryVerification,
  type AttemptResolution,
  type RecoveryCommand,
  type RecoveryResult,
} from "../../../shared/run-recovery";
import type { Plan, Task, TaskEvent, ToolAttempt } from "../../../shared/types";
import { sameRunState } from "../../database/run-state-sql";
import type { VerificationRuntimeResult } from "./VerificationRuntime";

export function verificationState(
  result: VerificationRuntimeResult,
): "passed" | "failed" | "partial" | "unavailable" {
  if (
    !result.gated ||
    !result.ran ||
    result.incomplete ||
    result.status !== "completed" ||
    !result.report?.trim() ||
    !["PASS", "PARTIAL", "FAIL"].includes(result.verdict)
  )
    return "unavailable";
  if (result.shouldBlock || result.verdict === "FAIL") return "failed";
  return result.verdict === "PARTIAL" ? "partial" : "passed";
}

interface RecoveryHost {
  get: (taskId: string) => Task | undefined;
  open: (taskId: string) => ToolAttempt[] | null;
  commit: (
    expected: Task,
    updates: Partial<Task>,
    type: string,
    payload: Record<string, unknown>,
    resolution?: AttemptResolution,
  ) => boolean;
  verify: (task: Task) => Promise<VerificationRuntimeResult | undefined>;
}

/** Retry runs the read-only verifier, never the original executor, tools or a follow-up. */
export async function recoverRun(
  host: RecoveryHost,
  command: RecoveryCommand,
  actor: string,
): Promise<RecoveryResult> {
  const { taskId, runId, runRevision } = command;
  const stale = () => new Error("This run changed. Refresh the session before continuing.");
  const current = host.get(taskId);
  if (
    !current ||
    (current.runId ?? current.id) !== runId ||
    (current.runRevision ?? 0) !== runRevision
  )
    throw stale();
  const task = { ...current };
  const reference = (row: Task) => ({
    taskId,
    runId: row.runId ?? row.id,
    runRevision: row.runRevision ?? 0,
  });
  const changes = () => {
    const pending = host.open(taskId);
    if (!pending)
      throw new Error("The change log is unavailable. Restore storage and inspect it again.");
    return pending.map((attempt) => ({
      attemptId: attempt.id,
      operationId: attempt.operationId ?? attempt.id,
      toolName: attempt.toolName,
      target: attempt.target,
      startedAt: attempt.startedAt,
      canResolve: attempt.status === "unknown",
    }));
  };
  if (command.action === "inspect") {
    const pending = changes();
    return {
      ...reference(task),
      pending,
      message: pending.length
        ? "Check the destination before recording what happened. This will not repeat the action."
        : "No outstanding changes remain. Review the saved output before continuing.",
    };
  }
  if (command.action === "resolve" || command.action === "finish_review") {
    if (
      !["completed", "cancelled", "failed", "interrupted", "paused"].includes(task.status) ||
      task.outcomeReason === "cancelling"
    )
      throw stale();
    if (command.action === "finish_review") {
      if (changes().length || classifyRunOutcome(task).nextAction !== "reconcile") throw stale();
      const message = "Review finished. No action was repeated.";
      if (
        !host.commit(task, { outcomeReason: "effects_reviewed" }, "task_status", {
          status: task.status,
          terminalStatus: task.terminalStatus,
          action: "tool_outcome_reviewed",
          actorPrincipalId: actor,
          message,
        })
      )
        throw stale();
      const saved = host.get(taskId);
      if (!saved) throw stale();
      return { ...reference(saved), pending: [], message };
    }
    const resolution = {
      attemptId: command.attemptId,
      operationId: command.operationId,
      decision: command.decision,
    };
    const recorded = host.commit(
      task,
      {},
      "log",
      {
        message:
          command.decision === "observed"
            ? "You confirmed the change took effect."
            : "You confirmed the change did not take effect.",
        action: "tool_outcome_reviewed",
        actorPrincipalId: actor,
        ...resolution,
      },
      resolution,
    );
    if (!recorded) throw stale();
    const saved = host.get(taskId);
    if (!saved) throw stale();
    return {
      ...reference(saved),
      pending: changes(),
      message: "Decision saved. No action was repeated.",
    };
  }
  if (!canRetryVerification(task))
    throw new Error("This run is not eligible for a verification-only retry.");
  if (changes().length)
    throw new Error("Review all outstanding changes before retrying verification.");
  const waiting = {
    status: "blocked",
    terminalStatus: "awaiting_verification",
    outcomeReason: "verification_pending",
    completedAt: undefined,
    failureClass: undefined,
    verificationVerdict: undefined,
    verificationReport: undefined,
    error: null,
  } as const;
  if (
    !host.commit(task, waiting, "task_status", {
      ...waiting,
      actorPrincipalId: actor,
      message: "Retrying independent verification.",
    })
  )
    throw stale();
  const blocked = host.get(taskId);
  if (
    !blocked ||
    blocked.status !== "blocked" ||
    blocked.terminalStatus !== "awaiting_verification" ||
    (blocked.runId ?? blocked.id) !== runId
  )
    throw stale();
  const expected = { ...blocked };
  let result: VerificationRuntimeResult | undefined;
  try {
    result = await host.verify(expected);
  } catch {
    // The failed verifier leaves the same work available for another read-only attempt.
  }
  if (!sameRunState(host.get(taskId), expected)) throw stale();
  const state = result ? verificationState(result) : "unavailable";
  const decision = decideRunOutcome({ requestedStatus: "completed", verification: state });
  const report =
    state === "unavailable"
      ? "Independent verification did not finish. You can retry the check."
      : result!.report;
  const updates: Partial<Task> = {
    status: decision.status,
    terminalStatus: decision.terminalStatus,
    outcomeReason: decision.reason,
    failureClass: decision.failureClass,
    completedAt: Date.now(),
    verificationVerdict: state === "unavailable" ? "PARTIAL" : result?.verdict,
    verificationReport: report,
    error: decision.status === "failed" ? report : null,
  };
  if (
    !host.commit(
      expected,
      updates,
      decision.status === "completed" ? "task_completed" : "task_status",
      {
        ...updates,
        message: report,
        verificationOnly: true,
        actorPrincipalId: actor,
      },
    )
  )
    throw stale();
  const saved = host.get(taskId);
  if (!saved) throw stale();
  return { ...reference(saved), pending: changes(), message: classifyRunOutcome(saved).label };
}

/** Only a step the restored executor will actually skip may cover an effect.
 * A reused step id from a previous run or an earlier try is not a checkpoint. */
export function restoreInterruptedPlan(task: Task, plan: Plan | undefined, events: TaskEvent[]) {
  const completedSteps = new Map<string, number>();
  if (!plan) return { plan: undefined, completedSteps };
  const states = new Map<string, "completed" | "failed" | "skipped" | "pending">();
  const stepIds = new Set(plan.steps.map((step) => step.id));
  for (const event of events) {
    const id = event.payload?.step?.id;
    if (!stepIds.has(id) || !belongsToTaskRun(task, event)) continue;
    const type = event.legacyType || event.type;
    if (type === "step_completed") {
      states.set(id, "completed");
      if (Number.isFinite(event.timestamp)) completedSteps.set(id, event.timestamp);
    } else if (type === "step_started" || type === "step_failed" || type === "step_skipped") {
      completedSteps.delete(id);
      states.set(
        id,
        type === "step_started" ? "pending" : type === "step_failed" ? "failed" : "skipped",
      );
    }
  }
  const restored: Plan = {
    description: plan.description,
    steps: plan.steps.map((step) => ({ ...step, status: states.get(step.id) ?? "pending" })),
  };
  return { plan: restored, completedSteps };
}

/** A queued receipt is not permission to rerun an earlier refused or ambiguous operation. */
export function blocksAutomaticResume(task: Task): boolean {
  return (
    task.outcomeReason?.startsWith("device_run_moved:") === true ||
    task.outcomeReason === "cancelling" ||
    task.providerStop === "refusal" ||
    task.terminalStatus === "awaiting_verification" ||
    task.outcomeReason === "ledger_unavailable" ||
    task.outcomeReason === "tool_outcome_unknown"
  );
}
