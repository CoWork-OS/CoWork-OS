import { AsyncLocalStorage } from "node:async_hooks";
import type { Task } from "../../../shared/types";

type RunIdentity = Pick<Task, "id" | "runId">;

const origin = new AsyncLocalStorage<{ taskId: string; runId: string }>();

/** A slow tool can emit its file event after Stop or after a new turn opened.
 * Capture the originating identity before dispatch, independently of executor reuse. */
export function withRunEvidence<T>(task: RunIdentity, invoke: () => T): T {
  return origin.run({ taskId: task.id, runId: task.runId ?? task.id }, invoke);
}

export function evidenceOrigin(taskId: string): string | undefined {
  const active = origin.getStore();
  return active?.taskId === taskId ? active.runId : undefined;
}
