import { useSyncExternalStore } from "react";

/** The sent message being edited. Kept outside the row, which leaves the page when scrolled away. */
export interface MessageEdit {
  taskId: string;
  messageId: string;
  text: string;
  undoFiles: boolean;
  sending: boolean;
  error: string | null;
}

let edit: MessageEdit | null = null;
const listeners = new Set<() => void>();

function publish(next: MessageEdit | null): void {
  edit = next;
  for (const listener of listeners) listener();
}

export function startMessageEdit(taskId: string, messageId: string, text: string): void {
  if (edit?.sending) return;
  publish({ taskId, messageId, text, undoFiles: false, sending: false, error: null });
}

/** Changes the edit of this message only: an answer that comes late must not touch another one. */
export function updateMessageEdit(
  target: Pick<MessageEdit, "taskId" | "messageId">,
  change: Partial<Pick<MessageEdit, "text" | "undoFiles" | "sending" | "error">>,
): void {
  if (edit?.taskId !== target.taskId || edit.messageId !== target.messageId) return;
  publish({ ...edit, ...change });
}

export function endMessageEdit(target: Pick<MessageEdit, "taskId" | "messageId">): void {
  if (edit?.taskId === target.taskId && edit.messageId === target.messageId) publish(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The edit of this message, or null when it isn't being edited. */
export function useMessageEdit(taskId: string | undefined, messageId: string): MessageEdit | null {
  const current = () =>
    edit && edit.taskId === taskId && edit.messageId === messageId ? edit : null;
  return useSyncExternalStore(subscribe, current, current);
}
