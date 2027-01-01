/** How long a hold lasts without a renewal, so a window that crashed cannot stop a queue. */
export const QUEUED_EDIT_LEASE_MS = 90_000;

/**
 * The waiting messages someone is editing right now. The queue leaves them alone until the
 * editor closes, so the text from before the edit is never sent. Kept in memory only: after a
 * restart no editor is open.
 */
export class QueuedEditHolds {
  /** Task, then message, then open editor. */
  private readonly tasks = new Map<string, Map<string, Map<string, NodeJS.Timeout>>>();

  /** Starts or renews the hold of one editor. */
  hold(taskId: string, inputId: string, editId: string, onExpired: () => void): void {
    const inputs = this.tasks.get(taskId) ?? new Map<string, Map<string, NodeJS.Timeout>>();
    const editors = inputs.get(inputId) ?? new Map<string, NodeJS.Timeout>();
    clearTimeout(editors.get(editId));
    const lease = setTimeout(() => {
      if (this.release(taskId, inputId, editId)) onExpired();
    }, QUEUED_EDIT_LEASE_MS);
    lease.unref?.();
    editors.set(editId, lease);
    inputs.set(inputId, editors);
    this.tasks.set(taskId, inputs);
  }

  /** Ends the hold of one editor. True when nobody edits the message any more. */
  release(taskId: string, inputId: string, editId: string): boolean {
    const inputs = this.tasks.get(taskId);
    const editors = inputs?.get(inputId);
    if (!inputs || !editors?.has(editId)) return false;
    clearTimeout(editors.get(editId));
    editors.delete(editId);
    if (editors.size) return false;
    inputs.delete(inputId);
    if (!inputs.size) this.tasks.delete(taskId);
    return true;
  }

  isHeld(taskId: string, inputId: string | undefined): boolean {
    return inputId !== undefined && Boolean(this.tasks.get(taskId)?.has(inputId.trim()));
  }

  hasHolds(taskId: string): boolean {
    return this.tasks.has(taskId);
  }
}

export const queuedEditHolds = new QueuedEditHolds();

/** Whether a message sent to steer comes after one that is being edited. */
export function waitsBehindEdit(
  taskId: string,
  messageId: string,
  followUps: readonly { messageId?: string; waitForTurn?: boolean }[],
): boolean {
  for (const followUp of followUps) {
    if (followUp.messageId === messageId) return false;
    if (!followUp.waitForTurn && queuedEditHolds.isHeld(taskId, followUp.messageId)) return true;
  }
  return false;
}

/**
 * The first message the queue may hand over. What the person wrote after a message they are
 * editing waits with it, so their order stays. Messages from agents and the app pass.
 */
export function nextUnheldFollowUp<T extends { messageId?: string; messageSource?: string }>(
  taskId: () => string,
  followUps: readonly T[],
): T | undefined {
  let held = false;
  return followUps.find((followUp) => {
    if (!followUp.messageId) return true;
    if (queuedEditHolds.isHeld(taskId(), followUp.messageId)) {
      held = true;
      return false;
    }
    return !held || followUp.messageSource === "agent";
  });
}
