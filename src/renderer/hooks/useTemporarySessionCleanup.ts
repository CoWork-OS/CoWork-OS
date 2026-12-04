import { useEffect, useRef } from "react";
import type { Task, TaskStatus } from "../../shared/types";
import { hasHostMethod } from "../host/browser-capabilities";

/** Statuses of a session still doing work; it is deleted once it stops. */
const WORKING: ReadonlySet<TaskStatus> = new Set(["pending", "queued", "planning", "executing"]);

/** Temporary sessions to delete now: ones you left that aren't open or still working. */
export function temporarySessionsToDelete(
  left: ReadonlySet<string>,
  tasks: readonly Task[],
  selectedTaskId: string | null,
): string[] {
  const out: string[] = [];
  for (const id of left) {
    if (id === selectedTaskId) continue;
    const task = tasks.find((candidate) => candidate.id === id);
    if (!task || task.agentConfig?.temporary !== true) continue;
    if (WORKING.has(task.status)) continue;
    out.push(id);
  }
  return out;
}

/** The task list without a deleted temporary session and the sub-agent tasks deleted with it. */
export function withoutDeletedTemporarySession(tasks: readonly Task[], deletedId: string): Task[] {
  const gone = new Set([deletedId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const task of tasks) {
      if (gone.has(task.id) || !task.parentTaskId || !gone.has(task.parentTaskId)) continue;
      gone.add(task.id);
      grew = true;
    }
  }
  return tasks.filter((task) => !gone.has(task.id));
}

/**
 * Deletes a temporary session for good once you leave it: right away, or when it finishes if it
 * was still working. The sub-agent tasks it started are deleted with it. Sessions left behind
 * when the app quits are deleted when it next starts.
 */
export function useTemporarySessionCleanup(
  selectedTaskId: string | null,
  tasks: readonly Task[],
  onDeleted: (taskId: string) => void,
) {
  const previous = useRef<string | null>(selectedTaskId);
  const left = useRef(new Set<string>());
  const deleting = useRef(new Set<string>());

  useEffect(() => {
    const before = previous.current;
    previous.current = selectedTaskId;
    if (before && before !== selectedTaskId) {
      const task = tasks.find((candidate) => candidate.id === before);
      if (task?.agentConfig?.temporary === true) left.current.add(before);
    }
    // Coming back to it before it was deleted keeps it.
    if (selectedTaskId) left.current.delete(selectedTaskId);
    if (!hasHostMethod("deleteTask")) return;
    for (const id of temporarySessionsToDelete(left.current, tasks, selectedTaskId)) {
      if (deleting.current.has(id)) continue;
      deleting.current.add(id);
      void Promise.resolve(window.electronAPI.deleteTask(id))
        .then(() => {
          left.current.delete(id);
          onDeleted(id);
        })
        .catch((error) => console.error("Failed to delete a temporary session:", error))
        .finally(() => deleting.current.delete(id));
    }
  }, [selectedTaskId, tasks, onDeleted]);
}
