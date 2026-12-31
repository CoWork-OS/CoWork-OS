import { startedFromOf } from "../../shared/child-sessions";
import type { Task } from "../../shared/types";

interface SessionNode<T> {
  task: Task;
  children: T[];
  synthetic?: boolean;
}

function recency(task: Task): number {
  return task.updatedAt || task.createdAt;
}

/**
 * Puts each child session under the session it was started from. A session stays on its own
 * when the person gave it a place (`staysApart`), when it works in another project, or when
 * the first session is not listed or cannot hold others (`canHold`), so none is ever lost.
 */
export function nestChildSessions<T extends SessionNode<T>>(
  nodes: readonly T[],
  options: { staysApart: (task: Task) => boolean; canHold: (task: Task) => boolean },
): T[] {
  const byId = new Map(nodes.filter((node) => !node.synthetic).map((node) => [node.task.id, node]));
  const parentIds = new Map<string, string>();
  for (const { task, synthetic } of nodes) {
    const parent = synthetic ? undefined : byId.get(startedFromOf(task)?.taskId ?? "")?.task;
    if (!parent || parent.workspaceId !== task.workspaceId) continue;
    if (options.staysApart(task) || !options.canHold(parent)) continue;
    // A damaged record must not make two sessions hide each other.
    let ancestor: string | undefined = parent.id;
    while (ancestor && ancestor !== task.id) ancestor = parentIds.get(ancestor);
    if (!ancestor) parentIds.set(task.id, parent.id);
  }
  if (parentIds.size === 0) return [...nodes];

  const sessionsOf = new Map<string, T[]>();
  for (const [childId, parentId] of parentIds) {
    const child = byId.get(childId);
    if (child) sessionsOf.set(parentId, [...(sessionsOf.get(parentId) ?? []), child]);
  }
  const build = (node: T): T => {
    const sessions = node.synthetic ? undefined : sessionsOf.get(node.task.id);
    if (!sessions) return node;
    const nested = sessions.map(build).sort((a, b) => recency(b.task) - recency(a.task));
    const newest = Math.max(recency(node.task), ...nested.map((child) => recency(child.task)));
    return {
      ...node,
      // Work in a child session keeps the whole group near the top of the list.
      task: newest > recency(node.task) ? { ...node.task, updatedAt: newest } : node.task,
      children: [...nested, ...node.children],
    };
  };
  return nodes.filter((node) => node.synthetic || !parentIds.has(node.task.id)).map(build);
}
