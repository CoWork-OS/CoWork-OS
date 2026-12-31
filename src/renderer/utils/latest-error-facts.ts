import type { ErrorFacts } from "../../shared/error-diagnosis";
import { belongsToTaskRun } from "../../shared/run-recovery";
import type { Task, TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

/** The report of a check that failed the task, or that never finished. */
function failedCheckReport(task: Task | null | undefined): string | undefined {
  const report = task?.verificationReport?.trim();
  if (!report || task?.status !== "failed") return undefined;
  // The live update brings the report and the reason, but not the task's `error`.
  const endedByCheck =
    task.failureClass === "required_verification" &&
    task.outcomeReason?.startsWith("verification_") === true;
  return endedByCheck || task.error?.trim() === report ? report : undefined;
}

/**
 * What a failed session's card is about: the report of a failed check, the latest error event of
 * the current run, or the error saved on the task. An error event from before the check says
 * nothing about it, because the run got over that error.
 */
export function latestErrorFacts(
  task: Task | null | undefined,
  events: readonly TaskEvent[],
): ErrorFacts {
  const report = failedCheckReport(task);
  let payload: Record<string, unknown> = {};
  for (let i = events.length - 1; task && !report && i >= 0; i -= 1) {
    const type = getEffectiveTaskEventType(events[i]);
    if (type !== "error" && type !== "follow_up_failed") continue;
    if (belongsToTaskRun(task, events[i]))
      payload = (events[i].payload as Record<string, unknown>) ?? {};
    break;
  }
  return {
    message: String(report ?? payload.message ?? payload.error ?? task?.error ?? ""),
    failureClass: payload.failureClass ?? task?.failureClass,
    providerReason: payload.providerReason,
    providerStatus: payload.providerStatus,
    providerType: payload.providerType ?? task?.agentConfig?.providerType,
    verificationReport: report,
  };
}
