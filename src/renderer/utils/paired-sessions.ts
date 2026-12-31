import { classifyTaskActivity } from "../../shared/attention";
import type { PairedComputer, RemoteSessionsChange } from "../../shared/remote-sessions";
import { remoteTaskId } from "../../shared/remote-sessions";
import type { Task, TaskEvent } from "../../shared/types";

/** Sessions of paired computers among the ones the window lists. */

/** The paired computer a listed session runs on, or undefined for one of this computer. */
export function findPairedComputer(
  task: Pick<Task, "targetNodeId"> | null | undefined,
  computers: readonly PairedComputer[],
): PairedComputer | undefined {
  return task?.targetNodeId
    ? computers.find((computer) => computer.nodeId === task.targetNodeId)
    : undefined;
}

const named = new WeakMap<Task, Task>();

/** Names the computer on each session of a paired one. Other sessions keep their identity. */
export function withPairedComputers(tasks: Task[], computers: readonly PairedComputer[]): Task[] {
  if (!tasks.some((task) => task.targetNodeId || task.pairedComputer)) return tasks;
  return tasks.map((task) => {
    const computer = findPairedComputer(task, computers);
    if (!computer) {
      if (!task.pairedComputer) return task;
      const { pairedComputer: _gone, ...rest } = task;
      return rest;
    }
    const { id, name, online } = computer;
    const known = named.get(task);
    if (known?.pairedComputer?.name === name && known.pairedComputer.online === online)
      return known;
    const next = { ...task, pairedComputer: { id, name, online } };
    named.set(task, next);
    return next;
  });
}

/** This computer, among the ones whose sessions the list can hide. */
export const THIS_COMPUTER = "this-computer";

/**
 * The computers whose sessions the list leaves out. Without a paired computer nothing is hidden,
 * and neither when only hidden ones are left, so the list never ends up empty by itself.
 */
export function hiddenComputers(
  saved: readonly string[] | undefined,
  computers: readonly PairedComputer[],
): ReadonlySet<string> {
  const listed = [THIS_COMPUTER, ...computers.map((computer) => computer.id)];
  const hidden = listed.filter((id) => saved?.includes(id));
  return new Set(computers.length === 0 || hidden.length === listed.length ? [] : hidden);
}

export const computerOfSession = (task: Task): string => task.pairedComputer?.id ?? THIS_COMPUTER;

/** The row of a session that is open from a paired computer. */
export function findOpenRemoteRow(
  tasks: readonly Task[],
  computers: readonly PairedComputer[],
  open: { deviceId: string; taskId: string },
): Task | undefined {
  const nodeId = computers.find((computer) => computer.id === open.deviceId)?.nodeId;
  return nodeId
    ? tasks.find((task) => task.targetNodeId === nodeId && remoteTaskId(task) === open.taskId)
    : undefined;
}

/**
 * The list after paired computers reported a change. A session that isn't loaded yet joins only
 * where `belongs` says so, because older ones arrive as the person scrolls.
 */
export function applyRemoteSessions(
  tasks: Task[],
  change: Pick<RemoteSessionsChange, "tasks" | "removedTaskIds">,
  belongs: (task: Task) => boolean,
): Task[] {
  const incoming = new Map((change.tasks ?? []).map((task) => [task.id, task]));
  const removed = new Set(change.removedTaskIds ?? []);
  const next: Task[] = [];
  let changed = false;
  for (const task of tasks) {
    const updated = removed.has(task.id) ? undefined : (incoming.get(task.id) ?? task);
    if (updated) next.push(updated);
    if (updated !== task) changed = true;
    incoming.delete(task.id);
  }
  for (const task of incoming.values()) {
    if (removed.has(task.id) || !belongs(task)) continue;
    next.push(task);
    changed = true;
  }
  return changed ? next : tasks;
}

/** Listed sessions that a change shows as finished since. */
export function newlyFinishedSessions(
  tasks: readonly Task[],
  changed: readonly Task[] = [],
): string[] {
  const before = new Map(tasks.map((task) => [task.id, task.status]));
  return changed
    .filter(
      (task) =>
        task.status === "completed" && before.has(task.id) && before.get(task.id) !== "completed",
    )
    .map((task) => task.id);
}

/**
 * Changes whenever the open session of a paired computer asks something or gets an answer, or it
 * or another one there starts or stops waiting, so that its requests are read again.
 */
export function waitingVersion(
  tasks: readonly Task[],
  computer: PairedComputer | undefined,
  open: { task: Task; events: readonly TaskEvent[] } | null,
): string {
  if (!open) return "";
  let last = open.events.length - 1;
  while (last >= 0 && !/^(approval|input_request)_/.test(open.events[last].type)) last -= 1;
  const waiting = computer
    ? tasks.filter(
        (task) =>
          task.targetNodeId === computer.nodeId &&
          classifyTaskActivity(task)?.category === "needs-you",
      )
    : [];
  return [
    computer?.online,
    open.task.status,
    open.task.terminalStatus,
    open.events[last]?.id,
    ...waiting.map((task) => `${task.id}@${task.updatedAt}`),
  ].join("|");
}
