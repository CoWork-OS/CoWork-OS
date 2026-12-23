import type { Task, TaskEvent, TaskStatus } from "../../shared/types";
import { matchesRunEvent } from "../../shared/run-outcome-presentation";
import { projectTaskRunEvent } from "./task-run-update";
import { getEffectiveTaskEventType } from "./task-event-compat";

const TERMINAL_REPLAY_STATUSES = new Set<TaskStatus>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

function stripFinalTaskFields(task: Task, status: TaskStatus, updatedAt: number): Task {
  const {
    completedAt: _completedAt,
    runId: _runId,
    runRevision: _runRevision,
    providerStop: _providerStop,
    terminalStatus: _terminalStatus,
    outcomeReason: _outcomeReason,
    error: _error,
    resultSummary: _resultSummary,
    semanticSummary: _semanticSummary,
    bestKnownOutcome: _bestKnownOutcome,
    coreOutcome: _coreOutcome,
    dependencyOutcome: _dependencyOutcome,
    failureDomains: _failureDomains,
    stopReasons: _stopReasons,
    failureClass: _failureClass,
    verificationVerdict: _verificationVerdict,
    verificationReport: _verificationReport,
    ...taskWithoutFinalFields
  } = task;

  return {
    ...taskWithoutFinalFields,
    status,
    updatedAt,
  } as Task;
}

export function deriveReplayTaskSnapshot(
  task: Task | undefined,
  replayEvents: TaskEvent[],
): Task | undefined {
  if (!task) return undefined;

  let replay = stripFinalTaskFields(task, "pending", task.createdAt);
  let terminalEvent: TaskEvent | undefined;
  for (const raw of replayEvents) {
    if (raw.taskId !== task.id) continue;
    const event = { ...raw, type: getEffectiveTaskEventType(raw) } as TaskEvent;
    const next = projectTaskRunEvent(replay, event);
    if (next !== replay && TERMINAL_REPLAY_STATUSES.has(next.status)) terminalEvent = event;
    replay = next;
  }
  if (!terminalEvent || !TERMINAL_REPLAY_STATUSES.has(replay.status)) return replay;

  // A prior turn's result must not inherit the latest turn's verification, work or error.
  const payload = terminalEvent.payload ?? {};
  const current =
    task.status === replay.status &&
    matchesRunEvent(task, payload) &&
    (payload.runRevision !== undefined || task.completedAt === terminalEvent.timestamp);
  const error = payload.error ?? payload.message ?? payload.reason;
  return {
    ...(current ? task : {}),
    ...replay,
    completedAt: replay.completedAt ?? terminalEvent.timestamp,
    terminalStatus:
      replay.terminalStatus ??
      (current ? task.terminalStatus : undefined) ??
      (replay.status === "failed" ? "failed" : undefined),
    failureClass: replay.failureClass ?? (current ? task.failureClass : undefined),
    providerStop: replay.providerStop ?? (current ? task.providerStop : undefined),
    outcomeReason: replay.outcomeReason ?? (current ? task.outcomeReason : undefined),
    verificationVerdict:
      replay.verificationVerdict ?? (current ? task.verificationVerdict : undefined),
    error:
      replay.status === "failed" && typeof error === "string"
        ? error
        : current
          ? task.error
          : replay.error,
  };
}
