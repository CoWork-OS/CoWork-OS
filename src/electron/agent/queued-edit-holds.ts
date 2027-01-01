/**
 * A hold ends without a renewal, so a window that crashed cannot stop a queue. Counted in short
 * ticks: a timer may count the time the computer slept, and then only one tick is lost, not the
 * whole lease before the window wakes up to renew it.
 */
const LEASE_TICK_MS = 30_000;
const LEASE_TICKS = 4;
export const QUEUED_EDIT_LEASE_MS = LEASE_TICK_MS * LEASE_TICKS;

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
    const wait = (ticksLeft: number) => {
      const tick = setTimeout(() => {
        if (ticksLeft > 1) wait(ticksLeft - 1);
        else if (this.release(taskId, inputId, editId)) onExpired();
      }, LEASE_TICK_MS);
      tick.unref?.();
      editors.set(editId, tick);
    };
    wait(LEASE_TICKS);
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
