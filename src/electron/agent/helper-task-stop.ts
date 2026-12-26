/**
 * Ends a read-only helper task (final check, entropy sweep) that the app waits for in memory.
 * Nobody else reads its report, so once that wait is over the helper must not go on working.
 */

import type { Task } from "../../shared/types";
import { createLogger } from "../utils/logger";

const log = createLogger("HelperTaskStop");

/** Longest the waiting parent is held up by the stop. The stop itself goes on after that. */
export const HELPER_STOP_WAIT_MS = 5_000;

export const HELPER_LOST_ON_RESTART_MESSAGE =
  "Stopped because the app closed while it was waiting for this result";

export function helperTimeoutMessage(timeoutMs: number): string {
  return `Stopped because its time limit of ${Math.round(timeoutMs / 1000)} seconds ran out`;
}

/** The result of a helper that has ended, or undefined while it is still at work. */
export function finishedHelperResult(helper: Task) {
  const { id, status, terminalStatus, resultSummary } = helper;
  if (status !== "completed" && status !== "failed" && status !== "cancelled") return undefined;
  return { childTaskId: id, status, terminalStatus, summary: String(resultSummary || "") };
}

/** Requests the stop and waits for it, but never fails or hangs the parent. */
export async function stopHelperTask(
  taskId: string,
  cancel: () => Promise<void>,
  waitMs = HELPER_STOP_WAIT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = (async () => {
    try {
      await cancel();
    } catch (error) {
      log.error(`Could not stop helper task ${taskId}:`, error);
    }
  })();
  const gaveUp = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      log.warn(`Helper task ${taskId} is still stopping after ${waitMs} ms; going on without it.`);
      resolve();
    }, waitMs);
  });
  await Promise.race([stopped, gaveUp]);
  clearTimeout(timer);
}

/** A helper left from an earlier run of the app: the wait for its report ended with that run. */
export function isAbandonedHelper(
  task: Pick<Task, "id" | "runId" | "parentTaskId" | "agentConfig">,
): boolean {
  return (
    task.agentConfig?.awaitedHelper === true &&
    !!task.parentTaskId &&
    // A later message from the person starts a run of its own.
    (task.runId ?? task.id) === task.id
  );
}
