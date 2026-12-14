import { AsyncLocalStorage } from "node:async_hooks";
import type { Task } from "../../../shared/types";
import type { ArtifactReviewSession } from "../artifact-review/session";

type RunIdentity = Pick<Task, "id" | "runId">;

type Revisions = Pick<ArtifactReviewSession, "guardForWrite">;
const origin = new AsyncLocalStorage<{ taskId: string; runId: string; revisions?: Revisions }>();

/** A slow tool can emit its file event after Stop or after a new turn opened.
 * Capture the originating identity before dispatch, independently of executor reuse. */
export function withRunEvidence<T>(task: RunIdentity, invoke: () => T, revisions?: Revisions): T {
  const parent = origin.getStore();
  const runId = task.runId ?? task.id;
  // A nested tool-attempt boundary for this same run keeps its write guard.
  if (parent?.taskId === task.id && parent.runId === runId) revisions ??= parent.revisions;
  return origin.run({ taskId: task.id, runId, revisions }, invoke);
}

/** A local capability only. Never accept a model-supplied digest or permit bypass. */
export function refinementGuard(taskId: string, ...paths: string[]) {
  const active = origin.getStore();
  return active?.taskId === taskId ? active.revisions?.guardForWrite(paths) : undefined;
}

export function evidenceOrigin(taskId: string): string | undefined {
  const active = origin.getStore();
  return active?.taskId === taskId ? active.runId : undefined;
}
