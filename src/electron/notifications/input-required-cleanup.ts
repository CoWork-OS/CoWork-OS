import { deriveCanonicalTaskStatus, isTerminalTaskStatus } from "../../shared/task-status";
import type { AppNotification, Task, TaskStatus } from "../../shared/types";
import { eventFields } from "./completion-alerts";
import type { NotificationService } from "./service";

/** The task is waiting for the person. */
const ASKED_EVENTS = ["approval_requested", "input_request_created", "task_paused"];

/** The person answered (from any window or channel), the wait timed out, or work went on. */
const ANSWERED_EVENTS = [
  "approval_granted",
  "approval_denied",
  "input_request_resolved",
  "input_request_dismissed",
  "task_resumed",
];

const ENDED_EVENTS = ["task_completed", "task_cancelled"];

/** The end of a turn, which can also leave the task paused on a new question. */
const TURN_END_EVENTS = ["follow_up_completed", "follow_up_failed"];

/** The ids of the request an event asks or answers: an approval, a question, or both. */
function requestIds(payload: Record<string, unknown>): string[] {
  const nestedId = (value: unknown) => (value as { id?: unknown } | null | undefined)?.id;
  return [
    payload.approvalId,
    payload.requestId,
    nestedId(payload.approval),
    nestedId(payload.request),
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
}

interface InputRequiredCleanupDeps {
  daemon: {
    on(event: string, listener: (payload: unknown) => void): unknown;
    getTask(taskId: string): Task | undefined;
  };
  notifications: Pick<NotificationService, "inputRequested" | "inputSettled">;
  reportError: (error: unknown) => void;
}

/**
 * Removes a task's "Input needed" notices once they no longer apply. The window clears them
 * too, but only while it is open, and it does not when a task simply ends.
 */
export function attachInputRequiredCleanup(deps: InputRequiredCleanupDeps): void {
  const { daemon, notifications, reportError } = deps;
  /** Requests still waiting, by task: parallel tool calls can each ask for something. */
  const openRequests = new Map<string, Set<string>>();
  const settle = (taskId: string) => {
    openRequests.delete(taskId);
    void notifications.inputSettled(taskId).catch(reportError);
  };
  const listen = (
    names: string[],
    handle: (taskId: string, payload: Record<string, unknown>) => void,
  ) => {
    for (const name of names)
      daemon.on(name, (event) => {
        const { taskId, payload } = eventFields(event);
        if (taskId) handle(taskId, payload);
      });
  };

  listen(ASKED_EVENTS, (taskId, payload) => {
    // Nobody is asked about a request that was approved automatically.
    if (payload.autoApproved === true) return;
    const open = openRequests.get(taskId) ?? new Set<string>();
    for (const id of requestIds(payload)) open.add(id);
    if (open.size > 0) openRequests.set(taskId, open);
    notifications.inputRequested(taskId);
  });
  listen(ANSWERED_EVENTS, (taskId, payload) => {
    const open = openRequests.get(taskId);
    for (const id of requestIds(payload)) open?.delete(id);
    if (!open?.size) settle(taskId);
  });
  listen(ENDED_EVENTS, settle);
  listen(["task_status"], (taskId, payload) => {
    if (isTerminalTaskStatus(payload.status as TaskStatus)) settle(taskId);
  });
  listen(TURN_END_EVENTS, (taskId) => {
    const task = daemon.getTask(taskId);
    if (!task || isTerminalTaskStatus(deriveCanonicalTaskStatus(task))) settle(taskId);
  });
}

/**
 * Removes the notices whose task ended or was deleted while the app was closed or starting:
 * a restart fails the requests that cannot be answered any more before anything listens.
 */
export async function clearEndedInputNotices(deps: {
  notifications: Pick<NotificationService, "refresh" | "list" | "inputSettled">;
  findTask: (taskId: string) => Task | undefined | Promise<Task | undefined>;
}): Promise<void> {
  await deps.notifications.refresh();
  const waiting = deps.notifications
    .list()
    .filter((item): item is AppNotification & { taskId: string } =>
      Boolean(item.type === "input_required" && item.taskId),
    );
  for (const { taskId } of waiting) {
    const task = await deps.findTask(taskId);
    if (!task || isTerminalTaskStatus(deriveCanonicalTaskStatus(task)))
      await deps.notifications.inputSettled(taskId);
  }
}
