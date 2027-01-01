import { isWaitingToBeRead } from "./queued-task-input";
import type { TaskEvent } from "./types";

type Receipt = Record<string, unknown>;

/** The person's own message, sent while the agent worked. Messages between agents are not. */
function isPersonFollowUp(payload: Receipt): boolean {
  return (
    payload.deliveryMode === "follow_up" &&
    payload.messageSource !== "agent" &&
    !payload.senderTaskId
  );
}

function typeOf(event: TaskEvent): string {
  return String(event.legacyType ?? event.payload?.legacyType ?? event.type);
}

/** When the agent took up a message that had to wait, or null when it did not wait. */
function readAfterWaiting(event: TaskEvent): number | null {
  if (typeOf(event) !== "user_message") return null;
  const payload = (event.payload ?? {}) as Receipt;
  if (!isPersonFollowUp(payload) || typeof payload.queuedAt !== "number") return null;
  if (isWaitingToBeRead(payload)) return null;
  // A message is taken from the queue shortly before the run it waited for reports its end, so
  // the time it went to the model comes first.
  const readAt = payload.providerDispatchStartedAt ?? payload.startedAt;
  return typeof readAt === "number" && readAt >= event.timestamp ? readAt : null;
}

/** When a message opened its turn: as it was sent, or as it was read if it had to wait. */
export function turnOpenedAt(event: TaskEvent): number {
  return readAfterWaiting(event) ?? event.timestamp;
}

/**
 * A message sent while the agent works is stored when it is sent. In the conversation it belongs
 * where the agent read it, or the work and answers from before then seem to follow from it. Its
 * time moves too, because the clock of the turn that it opens counts from there.
 */
export function placeFollowUpsWhereRead(events: TaskEvent[]): TaskEvent[] {
  const moved: TaskEvent[] = [];
  const rest: TaskEvent[] = [];
  for (const event of events) {
    const readAt = readAfterWaiting(event);
    if (readAt === null) rest.push(event);
    else moved.push({ ...event, timestamp: readAt });
  }
  if (moved.length === 0) return events;
  // Stable: messages read together keep the order they were sent in.
  moved.sort((a, b) => a.timestamp - b.timestamp);

  const placed: TaskEvent[] = [];
  let next = 0;
  for (const event of rest) {
    while (next < moved.length && moved[next].timestamp < event.timestamp) {
      placed.push(moved[next]);
      next += 1;
    }
    placed.push(event);
  }
  return [...placed, ...moved.slice(next)];
}

/** "Queued a follow-up" and "Started a follow-up" repeat what the person's own message shows. */
export function isPersonFollowUpNotice(event: TaskEvent): boolean {
  const type = typeOf(event);
  return (
    (type === "agent_follow_up_scheduled" || type === "agent_follow_up_started") &&
    isPersonFollowUp((event.payload ?? {}) as Receipt)
  );
}
