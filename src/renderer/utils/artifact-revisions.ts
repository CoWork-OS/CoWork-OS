import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";
import { resolveTaskOutputSummaryFromCompletionEvent } from "./task-outputs";

/** Identity only. Never resolve a basename against an arbitrary folder or grant file access. */
export function normalizeWorkspacePathKey(
  workspacePath: string | undefined,
  candidate: string,
): string {
  const normalized = candidate.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  if (!workspacePath) return normalized;
  const base = workspacePath.replace(/\\/g, "/").replace(/\/$/, "");
  return normalized.startsWith(`${base}/`) ? normalized.slice(base.length + 1) : normalized;
}

export function eventChangesArtifact(
  event: TaskEvent,
  filePath: string,
  workspacePath?: string,
): boolean {
  const type = getEffectiveTaskEventType(event);
  const target = normalizeWorkspacePathKey(workspacePath, filePath);
  const matches = (path: unknown) =>
    typeof path === "string" && normalizeWorkspacePathKey(workspacePath, path) === target;
  if (type === "task_completed") {
    const summary = resolveTaskOutputSummaryFromCompletionEvent(
      event.type === "task_completed" ? event : { ...event, type: "task_completed" },
    );
    return Boolean(
      summary &&
      (summary.created.some(matches) ||
        summary.modifiedFallback?.some(matches) ||
        matches(summary.primaryOutputPath)),
    );
  }
  if (type === "turn_changes_undone") {
    // Even putting back one hunk changes the on-disk revision.
    return Array.isArray(event.payload?.files) && event.payload.files.some(matches);
  }
  if (!["file_created", "file_modified", "file_deleted", "artifact_created"].includes(type)) {
    return false;
  }
  const payload = event.payload;
  if (!payload || payload.type === "directory") return false;
  return [payload.path, payload.to, payload.from, payload.filePath].some(matches);
}

/** Keep the file stable across unrelated turns and changes to other files with the same name. */
export function latestArtifactWrite(
  events: readonly TaskEvent[],
  taskId: string | undefined,
  filePath: string,
  workspacePath?: string,
): string | null {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (taskId && event.taskId !== taskId) continue;
    if (eventChangesArtifact(event, filePath, workspacePath)) {
      return `${event.timestamp}:${event.id}`;
    }
  }
  return null;
}
