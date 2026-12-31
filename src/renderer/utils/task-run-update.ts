import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import { classifyRunOutcome } from "../../shared/run-outcome";
import { getTaskEventStatus } from "../../shared/task-event-status-map";
import { isActiveTaskStatus, isTerminalTaskStatus } from "../../shared/task-status";
import type { Task, TaskEvent, TaskStatus } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

type RunIdentity = Pick<Task, "runId" | "runRevision">;

const checkoutEvents = new Set<TaskEvent["type"]>([
  "worktree_created",
  "worktree_committed",
  "worktree_ready",
  "worktree_merged",
  "worktree_repository_merged",
  "worktree_cleaned",
  "worktree_conflict",
]);

export function changesTaskCheckout(event: TaskEvent): boolean {
  return checkoutEvents.has(event.type);
}

/** Whether the checkout was closed because its pull request was merged on GitHub. Nothing was
 * merged on this computer then, so there is no local release to review. */
export function checkoutMergedOnGitHub(events: readonly TaskEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const type = getEffectiveTaskEventType(events[i]);
    if (type === "worktree_cleaned" || type === "worktree_merged")
      return typeof events[i].payload?.pullRequest === "number";
  }
  return false;
}

/** A checkout can become ready after the terminal snapshot. Keep the current
 * conversation, status and pending requests when that separate read returns. */
export function projectTaskCheckout(current: Task, saved: Task): Task {
  if (
    current.id !== saved.id ||
    current.workspaceId !== saved.workspaceId ||
    isOlderRunSnapshot(current, saved) ||
    !saved.worktreeBranch ||
    !saved.worktreeStatus
  )
    return current;
  const { worktreePath, worktreeBranch, worktreeStatus } = saved;
  if (
    current.worktreePath === worktreePath &&
    current.worktreeBranch === worktreeBranch &&
    current.worktreeStatus === worktreeStatus
  )
    return current;
  return { ...current, worktreePath, worktreeBranch, worktreeStatus };
}

export function isOlderRunSnapshot(current: RunIdentity, incoming: RunIdentity): boolean {
  if (incoming.runRevision === undefined || current.runRevision === undefined) return false;
  return (
    incoming.runRevision < current.runRevision ||
    (incoming.runRevision === current.runRevision &&
      !!incoming.runId &&
      !!current.runId &&
      incoming.runId !== current.runId)
  );
}

function eventIdentity(event: TaskEvent): RunIdentity {
  const { runId, runRevision } = event.payload ?? {};
  // Tools and graph nodes can carry their own runId. Only task transitions identify a run.
  if (
    !event.type.startsWith("task_") &&
    event.type !== "follow_up_completed" &&
    !Number.isSafeInteger(runRevision)
  )
    return {};
  return {
    runId: typeof runId === "string" && runId ? runId : undefined,
    runRevision: Number.isSafeInteger(runRevision) && runRevision >= 0 ? runRevision : undefined,
  };
}

export function isStaleTaskRunEvent(task: Task, event: TaskEvent): boolean {
  if (event.taskId !== task.id) return true;
  const identity = eventIdentity(event);
  if (isOlderRunSnapshot(task, identity)) return true;
  if (identity.runRevision !== undefined) return false;
  if (identity.runId && task.runId && identity.runId !== task.runId) {
    return event.type !== "task_resumed" || event.payload?.newRunStarted !== true;
  }
  // Old servers may send an unversioned completion after a new turn has already started.
  const nextStatus = getTaskEventStatus(event.type, event.payload);
  return (
    !!task.runId &&
    task.runId !== task.id &&
    !identity.runId &&
    isTerminalTaskStatus(nextStatus) &&
    event.timestamp < task.updatedAt
  );
}

/** Fold a lifecycle event without copying tool/step statuses into the durable result. */
export function projectTaskRunEvent(
  task: Task,
  event: TaskEvent,
  nextStatus = getTaskEventStatus(event.type, event.payload),
): Task {
  if (!nextStatus || isStaleTaskRunEvent(task, event)) return task;
  const payload = event.payload ?? {};
  const identity = eventIdentity(event);
  const advanced =
    identity.runRevision !== undefined &&
    (task.runRevision === undefined || identity.runRevision > task.runRevision);
  const newRun =
    (event.type === "task_resumed" && payload.newRunStarted === true) ||
    (!!identity.runId && identity.runId !== (task.runId ?? task.id) && advanced);
  const current = classifyRunOutcome(task);
  if (!advanced && !newRun) {
    if (
      (event.type === "approval_requested" || event.type === "input_request_created") &&
      !canRespondToTaskRequest(task)
    )
      return task;
    if (
      current.exitCode !== null &&
      current.kind !== "interrupted" &&
      (task.status !== nextStatus || !isTerminalTaskStatus(nextStatus))
    )
      return task;
    if (
      task.terminalStatus === "awaiting_verification" &&
      !isTerminalTaskStatus(nextStatus) &&
      event.type !== "task_resumed"
    )
      return task;
    if (event.type === "approval_requested" && payload.autoApproved === true) return task;
  }
  const status: TaskStatus = nextStatus;
  const updates: Partial<Task> = {
    status,
    updatedAt: Number.isFinite(event.timestamp)
      ? Math.max(task.updatedAt || 0, event.timestamp)
      : task.updatedAt,
  };
  if (identity.runId) updates.runId = identity.runId;
  if (identity.runRevision !== undefined) updates.runRevision = identity.runRevision;
  if (newRun) {
    updates.resultSummary = undefined;
    updates.bestKnownOutcome = undefined;
    updates.semanticSummary = undefined;
  }
  if (
    newRun ||
    (advanced &&
      task.terminalStatus !== "awaiting_verification" &&
      payload.terminalStatus === "awaiting_verification")
  ) {
    Object.assign(updates, {
      error: undefined,
      completedAt: undefined,
      lastRunDurationMs: undefined,
      verificationVerdict: undefined,
      verificationReport: undefined,
      providerStop: undefined,
    });
  }
  const lifecycle =
    event.type === "task_status" ||
    event.type === "follow_up_completed" ||
    isTerminalTaskStatus(status) ||
    status === "interrupted" ||
    status === "blocked" ||
    status === "paused";
  if (
    newRun ||
    (isActiveTaskStatus(status) && !isActiveTaskStatus(task.status)) ||
    event.type === "task_resumed" ||
    event.type === "approval_granted" ||
    event.type === "input_request_resolved" ||
    (lifecycle && (advanced || task.status !== status))
  ) {
    updates.terminalStatus = undefined;
    updates.failureClass = undefined;
    updates.outcomeReason = undefined;
    updates.awaitingUserInputReasonCode = undefined;
  }
  if (lifecycle) {
    if (typeof payload.terminalStatus === "string") updates.terminalStatus = payload.terminalStatus;
    else if (event.type === "approval_requested") updates.terminalStatus = "awaiting_approval";
    else if (event.type === "approval_denied" || event.type === "input_request_created")
      updates.terminalStatus = "needs_user_action";
    else if (event.type === "task_interrupted") updates.terminalStatus = "resume_available";
    if (typeof payload.failureClass === "string") updates.failureClass = payload.failureClass;
    if (typeof payload.providerStop === "string") updates.providerStop = payload.providerStop;
    if (typeof payload.outcomeReason === "string") updates.outcomeReason = payload.outcomeReason;
    if (typeof payload.awaitingUserInputReasonCode === "string")
      updates.awaitingUserInputReasonCode = payload.awaitingUserInputReasonCode;
    if (["PASS", "PARTIAL", "FAIL"].includes(payload.verificationVerdict))
      updates.verificationVerdict = payload.verificationVerdict;
    if (typeof payload.verificationReport === "string")
      updates.verificationReport = payload.verificationReport;
    if (typeof payload.resultSummary === "string") updates.resultSummary = payload.resultSummary;
    if (payload.bestKnownOutcome && typeof payload.bestKnownOutcome === "object")
      updates.bestKnownOutcome = payload.bestKnownOutcome;
    if (Number.isFinite(payload.lastRunDurationMs))
      updates.lastRunDurationMs = Math.max(0, Math.floor(payload.lastRunDurationMs));
    if (Number.isFinite(payload.completedAt)) updates.completedAt = payload.completedAt;
    if (typeof payload.error === "string" && status === "failed") updates.error = payload.error;
  }
  return (Object.keys(updates) as (keyof Task)[]).some((key) => !Object.is(task[key], updates[key]))
    ? { ...task, ...updates }
    : task;
}
