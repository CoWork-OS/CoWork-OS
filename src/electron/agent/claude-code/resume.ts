/** Continuing a turn that ended because the app closed. Only a person's Resume starts it. */

export const HELD_AFTER_RESTART_MESSAGE =
  "The app closed while Claude Code was working. Resume to continue from where it stopped.";

export const CONTINUE_AFTER_RESTART_PROMPT =
  "CoWork was closed while you were working, which cut you off. Continue from where you left off. " +
  "A command that was running may be half done, so check its result before you run it again.";

/** The last message is repeated because it may have been sent just before the app closed. */
export function continueAfterRestart(lastMessage: string | undefined): string {
  const last = lastMessage?.trim();
  return last
    ? `${CONTINUE_AFTER_RESTART_PROMPT}\n\nMy last message was:\n\n${last}`
    : CONTINUE_AFTER_RESTART_PROMPT;
}
