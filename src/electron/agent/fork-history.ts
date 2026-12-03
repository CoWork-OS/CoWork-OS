import type { TaskEvent } from "../../shared/types";

/**
 * Message ids of follow-ups whose latest receipt in `events` is still queued or started,
 * i.e. not yet delivered to the agent.
 */
export function findUndeliveredFollowUpIds(
  events: TaskEvent[],
  resolveType: (event: TaskEvent) => string,
): Set<string> {
  const latestStatus = new Map<string, unknown>();
  for (const event of events) {
    if (resolveType(event) !== "user_message") continue;
    const payload = event.payload as Record<string, unknown> | undefined;
    if (typeof payload?.messageId !== "string") continue;
    if (payload.deliveryMode !== "follow_up" && payload.deliveryMode !== "message") continue;
    latestStatus.set(payload.messageId, payload.deliveryStatus ?? payload.status);
  }
  const waiting = new Set<string>();
  for (const [messageId, status] of latestStatus) {
    if (status === "queued" || status === "started") waiting.add(messageId);
  }
  return waiting;
}

/** A runtime snapshot's fields with its queue of waiting follow-ups emptied. */
export function withoutPendingFollowUps(payload: Record<string, unknown>): Record<string, unknown> {
  const queues = payload.queues;
  if (!queues || typeof queues !== "object" || Array.isArray(queues)) return {};
  return { queues: { ...(queues as Record<string, unknown>), pendingFollowUps: [] } };
}
