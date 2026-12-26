/** A server-owned input that has not yet been incorporated into a turn. */
export interface QueuedTaskInput {
  id: string;
  kind: "initial" | "follow_up";
  message: string;
  revision: number;
  /** Sent to wait until the current run finishes rather than steer it. */
  waitsForTurn?: boolean;
  /** It can be added to the running turn instead (Claude Code only). */
  canSendNow?: boolean;
  /** It was added to the running turn and has not been read yet. */
  sending?: boolean;
}

/** What follows such a message in the conversation is not an answer to it. */
export function isWaitingToBeRead(payload: unknown): boolean {
  const { deliveryMode, deliveryStatus } = (payload ?? {}) as Record<string, unknown>;
  return deliveryMode === "follow_up" && deliveryStatus === "queued";
}

export interface SendQueuedNowInput {
  taskId: string;
  id: string;
}

export interface EditQueuedTaskInput {
  taskId: string;
  id: string;
  kind: QueuedTaskInput["kind"];
  expectedMessage: string;
  expectedRevision: number;
  message: string;
}
