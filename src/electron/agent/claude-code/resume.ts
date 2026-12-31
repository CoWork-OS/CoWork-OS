/** Continuing a turn that ended because the app closed. Only a person's Resume starts it. */

export const heldAfterRestartMessage = (name: string): string =>
  `The app closed while ${name} was working. Resume to continue from where it stopped.`;
export const HELD_AFTER_RESTART_MESSAGE = heldAfterRestartMessage("Claude Code");

export const CONTINUE_AFTER_RESTART_PROMPT =
  "CoWork OS was closed while you were working, which cut you off. Continue from where you left off. " +
  "A command that was running may be half done, so check its result before you run it again.";

/** The last message is repeated because it may have been sent just before the app closed. */
export function continueAfterRestart(lastMessage: string | undefined): string {
  const last = lastMessage?.trim();
  return last
    ? `${CONTINUE_AFTER_RESTART_PROMPT}\n\nMy last message was:\n\n${last}`
    : CONTINUE_AFTER_RESTART_PROMPT;
}

/** Set by the daemon on a stored message that the person sent from the desktop window. */
export const SENT_IN_WINDOW_FIELD = "sentInWindow";

export interface MessagesAtRestart {
  /** The newest message that had reached Claude Code: the turn that was cut off. */
  interrupted?: { message: string; messageId?: string };
  /** Messages from the window that were still waiting for their turn, oldest first. */
  waiting: Array<{ message: string; messageId: string }>;
}

/** Tells the message of the cut-off turn from those that were never sent. */
export function messagesAtRestart(events: Array<{ payload?: unknown }>): MessagesAtRestart {
  const found: MessagesAtRestart = { waiting: [] };
  for (const event of events) {
    const payload = event.payload as Record<string, unknown> | undefined;
    if (typeof payload?.message !== "string") continue;
    const { message } = payload;
    const messageId =
      typeof payload.messageId === "string" ? payload.messageId.trim() || undefined : undefined;
    const status = payload.deliveryStatus ?? payload.status;
    // A message is accepted just before it is sent, so an earlier state was never sent.
    if (status === "queued" || status === "started" || status === "failed") {
      if (status !== "failed" && messageId && payload[SENT_IN_WINDOW_FIELD] === true) {
        found.waiting.push({ message, messageId });
      }
      continue;
    }
    found.interrupted = { message, ...(messageId ? { messageId } : {}) };
  }
  return found;
}
