import type { Task, TaskEvent } from "../../shared/types";
import {
  QUEUED_MESSAGE_DELETED,
  type DeleteQueuedTaskInput,
  type EditQueuedTaskInput,
  type QueuedTaskInput,
  type SendQueuedNowInput,
} from "../../shared/queued-task-input";
import type { SessionRuntime } from "./runtime/SessionRuntime";

function editableReceipts(events: TaskEvent[]): TaskEvent[] {
  const latest = new Map<string, TaskEvent>();
  for (const event of events) {
    const p = event.payload;
    if (
      (event.legacyType || p?.legacyType || event.type) === "user_message" &&
      typeof p?.messageId === "string"
    )
      latest.set(p.messageId, event);
  }
  return [...latest.values()].filter(
    ({ payload: p }) =>
      p.deliveryMode === "follow_up" &&
      (p.deliveryStatus ?? p.status) === "queued" &&
      p.messageSource !== "agent" &&
      typeof p.message === "string" &&
      p.message.length <= 60_000 &&
      !p.__coworkPayloadTruncated &&
      !p.annotationContextInjected,
  );
}

/**
 * A message still starts a new turn after a failed run. Normally that happens at once; one that
 * is being edited waits, so it stays editable.
 */
export function acceptsQueueChanges(task: Task, beingEdited: boolean): boolean {
  return task.status !== "cancelled" && (task.status !== "failed" || beingEdited);
}

export function listQueuedTaskInputs(
  task: Task,
  queued: boolean,
  events: TaskEvent[],
  runtime?: SessionRuntime,
  beingEdited = false,
): QueuedTaskInput[] {
  if (task.status === "queued" && queued)
    return [{ id: task.id, kind: "initial", message: task.prompt, revision: task.updatedAt ?? 0 }];
  if (!acceptsQueueChanges(task, beingEdited)) return [];
  return editableReceipts(events)
    .filter(({ payload: p }) => !runtime?.isFollowUpMessageConsumed(p.messageId))
    .map(({ payload: p }) => ({
      id: p.messageId,
      kind: "follow_up",
      message: p.message,
      revision: p.queuedEditRevision ?? 0,
      ...(p.waitForTurn === true ? { waitsForTurn: true } : {}),
    }));
}

/** Queue mutations must stay synchronous through the receipt write and runtime change. */
function waitingFollowUp(
  input: EditQueuedTaskInput | DeleteQueuedTaskInput | SendQueuedNowInput,
  events: TaskEvent[],
  runtime: SessionRuntime | undefined,
) {
  const event = editableReceipts(events).find(
    (e) => e.taskId === input.taskId && e.payload.messageId === input.id,
  );
  if (!event || runtime?.isFollowUpMessageConsumed(input.id))
    throw new Error("This message has already started or was removed.");
  const p = event.payload;
  const revision = p.queuedEditRevision ?? 0;
  if (
    ("expectedMessage" in input && p.message !== input.expectedMessage) ||
    revision !== input.expectedRevision
  )
    throw new Error(
      "This queued message changed in another window. Check the updated message and try again.",
    );
  const pending = runtime?.state.queues.pendingFollowUps.find((f) => f.messageId === input.id);
  // A live queue without this item may already have handed it to the executor.
  if (runtime && !pending) throw new Error("This message is no longer waiting in the queue.");
  return { event, pending, revision };
}

/** Match the click to a durable receipt. Never use text supplied by a window for dispatch. */
export function queuedFollowUpForSend(
  input: SendQueuedNowInput,
  events: TaskEvent[],
  runtime: SessionRuntime | undefined,
): string {
  const { event, pending } = waitingFollowUp(input, events, runtime);
  if (pending && pending.message !== event.payload.message)
    throw new Error("This queued message changed. Check the updated message and try again.");
  return event.payload.message;
}

/** Reuse the one existing receipt and snapshot. Never create a second submission. */
export function steerQueuedFollowUp(
  input: SendQueuedNowInput,
  events: TaskEvent[],
  runtime: SessionRuntime | undefined,
  persist: (event: TaskEvent) => void,
): void {
  const { event, pending, revision } = waitingFollowUp(input, events, runtime);
  if (
    !runtime ||
    !pending ||
    input.delivery !== "next_step" ||
    !pending.waitForTurn ||
    !event.payload.waitForTurn ||
    pending.deliveryMode !== "follow_up" ||
    pending.messageSource === "agent" ||
    pending.senderTaskId ||
    pending.surfaceOrigin ||
    pending.message !== event.payload.message ||
    runtime.changesInteractionMode(pending)
  )
    throw new Error("This message cannot steer the current step. Check the queue and try again.");
  persist({
    ...event,
    payload: { ...event.payload, waitForTurn: false, queuedEditRevision: revision + 1 },
  });
  pending.waitForTurn = false;
  runtime.saveSnapshot();
}

export function deleteQueuedFollowUp(
  input: DeleteQueuedTaskInput,
  events: TaskEvent[],
  runtime: SessionRuntime | undefined,
  persist: (event: TaskEvent) => void,
): TaskEvent {
  const { event, pending } = waitingFollowUp(input, events, runtime);
  if (pending && (pending.deliveryMode !== "follow_up" || pending.messageSource === "agent"))
    throw new Error("This message is no longer waiting in the queue.");
  // Keep the id for duplicate requests and stale snapshots, without retaining the
  // message, quote or attachments. A deleted message must never count as accepted.
  persist({
    ...event,
    payload: {
      legacyType: "user_message",
      messageId: input.id,
      deliveryMode: "follow_up",
      deliveryStatus: "failed",
      status: "failed",
      failureCode: QUEUED_MESSAGE_DELETED,
      failedAt: Date.now(),
    },
  });
  runtime?.removeFollowUpAtTurnBoundary(input.id);
  runtime?.saveSnapshot();
  return event;
}

export function editQueuedFollowUp(
  input: EditQueuedTaskInput,
  events: TaskEvent[],
  runtime: SessionRuntime | undefined,
  persist: (event: TaskEvent) => void,
): QueuedTaskInput {
  const { event, pending, revision } = waitingFollowUp(input, events, runtime);
  const p = event.payload;
  const message = input.message.trim();
  if (!message) throw new Error("Message cannot be empty.");
  if (message.length > 60_000)
    throw new Error(
      "Queued follow-up edits must be at most 60,000 characters so their full text survives recovery.",
    );
  const updated = {
    ...event,
    payload: { ...p, message, queuedEditRevision: revision + 1, editedAt: Date.now() },
  };
  persist(updated);
  // Preserve the object identity: a drain may already hold a reference to it.
  if (pending) pending.message = message;
  runtime?.saveSnapshot();
  return { id: input.id, kind: "follow_up", message, revision: revision + 1 };
}
