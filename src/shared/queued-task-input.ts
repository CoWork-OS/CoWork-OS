/** A server-owned input that has not yet been incorporated into a turn. */
export interface QueuedTaskInput {
  id: string;
  kind: "initial" | "follow_up";
  message: string;
  revision: number;
  /** Sent to wait until the current run finishes rather than steer it. */
  waitsForTurn?: boolean;
  /** The running agent reads it at its next step. */
  steers?: boolean;
  /** It can be added to the running turn instead (Claude Code only). */
  canSendNow?: boolean;
  /** A native turn can read this at the next step. It cannot change a request in flight. */
  canSteerNext?: boolean;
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
  /** The revision displayed at the time of the click. Only the host supplies the text. */
  expectedRevision: number;
  /** Distinct from an immediate send. Reject if the native turn is no longer available. */
  delivery?: "next_step";
}

export const QUEUED_MESSAGE_DELETED = "QUEUED_MESSAGE_DELETED";

export function isDeletedQueuedFollowUp(payload: unknown): boolean {
  const { deliveryMode, failureCode } = (payload ?? {}) as Record<string, unknown>;
  return deliveryMode === "follow_up" && failureCode === QUEUED_MESSAGE_DELETED;
}

export interface EditQueuedTaskInput {
  taskId: string;
  id: string;
  kind: QueuedTaskInput["kind"];
  expectedMessage: string;
  expectedRevision: number;
  message: string;
  /** The open editor, whose hold ends with a successful save. */
  editId?: string;
}

/** Sent when an editor opens or closes, and repeated while it is open. */
export interface HoldQueuedTaskInput {
  taskId: string;
  id: string;
  kind: QueuedTaskInput["kind"];
  /** One open editor. Two windows can edit the same message. */
  editId: string;
  /** False lets the queue send the message again. */
  hold: boolean;
}

/** How often an open editor repeats its hold. Well within the lease, also in a hidden window. */
export const QUEUED_EDIT_RENEW_MS = 20_000;

export type DeleteQueuedTaskInput = Omit<EditQueuedTaskInput, "message" | "kind" | "editId"> & {
  kind: "follow_up";
};
