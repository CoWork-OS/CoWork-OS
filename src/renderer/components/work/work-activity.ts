import { currentRunStartEvent, matchesRunEvent } from "../../../shared/run-outcome-presentation";
import { isScratchOutputPath } from "../../../shared/scratch-paths";
import type { Task, TaskEvent } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import {
  dedupeOutputPaths,
  deriveTaskOutputSummaryFromEvents,
  getFileName,
  isSameOutputPath,
  resolvePreferredTaskOutputSummary,
} from "../../utils/task-outputs";
import { activityLabel, namedActivityLabel } from "../../utils/task-status-projection";

const ACTIVITY_TYPES = new Set([
  "step_started",
  "step_completed",
  "step_failed",
  "progress_update",
  "tool_call",
  "tool_result",
  "tool_error",
  "verification_started",
  "verification_passed",
  "verification_failed",
  "approval_requested",
  "approval_denied",
  "approval_granted",
  "input_request_created",
  "error",
]);

/** Present only the latest turn. Never use raw tool input, results or reasoning as activity. */
export function workActivity(task: Task, events: TaskEvent[]) {
  const start = currentRunStartEvent(task, events);
  const current = events.slice(start ? events.indexOf(start) : 0).filter(
    (event) =>
      event.taskId === task.id &&
      matchesRunEvent(task, {
        runId: event.payload?.taskRunId ?? event.payload?.runId,
      }),
  );
  let turnStart = current.length - 1;
  while (turnStart > 0 && getEffectiveTaskEventType(current[turnStart]) !== "user_message") {
    turnStart--;
  }
  const turn = current.slice(turnStart);
  const steps: { id: string; label: string; at: number }[] = [];
  let latestCompletionEvent: TaskEvent | undefined;
  const reverted = new Set<string>();
  for (const event of turn) {
    const type = getEffectiveTaskEventType(event);
    let label: string | undefined;
    if (type === "task_completed") {
      latestCompletionEvent = { ...event, type: "task_completed" };
    } else if (type === "turn_changes_undone") {
      if (Array.isArray(event.payload?.files)) {
        for (const path of event.payload.files) if (typeof path === "string") reverted.add(path);
      }
      label = "Changes undone";
    } else if (type === "file_created" || type === "file_modified" || type === "artifact_created") {
      const path = event.payload?.path;
      if (
        typeof path !== "string" ||
        isScratchOutputPath(path) ||
        event.payload?.type === "directory"
      )
        continue;
      for (const restored of reverted)
        if (isSameOutputPath(path, restored)) reverted.delete(restored);
      label = `Saved ${getFileName(path)}`;
    } else if (ACTIVITY_TYPES.has(type)) {
      label = namedActivityLabel(activityLabel(event, false));
    }
    if (!label) continue;
    if (steps.at(-1)?.label === label) steps.pop();
    steps.push({ id: event.id, label, at: event.timestamp });
  }
  const outputs =
    resolvePreferredTaskOutputSummary({
      task: task.status === "completed" ? task : undefined,
      latestCompletionEvent,
      fallbackEvents: turn,
    }) ?? deriveTaskOutputSummaryFromEvents(turn);
  const paths = dedupeOutputPaths([
    ...(outputs?.created ?? []),
    ...(outputs?.modifiedFallback ?? []),
  ]).filter(
    (path) =>
      !isScratchOutputPath(path) &&
      ![...reverted].some((restored) => isSameOutputPath(path, restored)),
  );
  return { steps: steps.reverse(), paths };
}
