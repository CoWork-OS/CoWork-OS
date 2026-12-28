import type { IpcMainInvokeEvent } from "electron";
import type { Task } from "../../shared/types";

/**
 * Keeps the workspaces a window may see: all of them for the owner, and for a guest only those
 * holding a session shared with them.
 */
export async function visibleWorkspaces<T extends { id: string }>(
  event: IpcMainInvokeEvent,
  workspaces: T[],
  /** Undefined for the owner, whose tasks are not filtered. */
  listVisibleTasks: (event: IpcMainInvokeEvent) => Promise<Pick<Task, "workspaceId">[] | undefined>,
): Promise<T[]> {
  const tasks = await listVisibleTasks(event);
  if (!tasks) return workspaces;
  const ids = new Set(tasks.map((task) => task.workspaceId));
  return workspaces.filter((workspace) => ids.has(workspace.id));
}
