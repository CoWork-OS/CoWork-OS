import { useCallback, useRef, type RefObject } from "react";
import { isTaskCreationAccepted } from "../../utils/composer-draft-fencing";

type Sent = void | boolean | Promise<void | boolean>;

/**
 * Whether the conversation goes to a message after it was sent from further up. Resolves once the
 * message is accepted: a failed send keeps the place. A message that waits for the turn stands
 * above the composer, not in the conversation.
 */
export async function goesToSentMessage(
  sentFrom: string | undefined,
  sent: Sent,
  waitForTurn: boolean,
  openTaskId: () => string | undefined,
): Promise<boolean> {
  if (!sentFrom || waitForTurn) return false;
  try {
    return isTaskCreationAccepted(await sent) && openTaskId() === sentFrom;
  } catch {
    return false; // The sender restores the draft and reports the error.
  }
}

/** Shows a sent message and then its answer, which the sender wants to see next. */
export function useShowSentMessage({
  taskId,
  containerRef,
  followLatest,
}: {
  taskId: string | undefined;
  containerRef: RefObject<HTMLElement | null>;
  /** Makes the view stay on the newest message, and leaves an opened search result. */
  followLatest: () => void;
}) {
  const latest = useRef({ taskId, followLatest });
  latest.current = { taskId, followLatest };
  return useCallback(
    async (sentFrom: string | undefined, sent: Sent, waitForTurn: boolean): Promise<void> => {
      if (!(await goesToSentMessage(sentFrom, sent, waitForTurn, () => latest.current.taskId)))
        return;
      const container = containerRef.current;
      if (!container) return;
      latest.current.followLatest();
      container.scrollTop = container.scrollHeight;
    },
    [containerRef],
  );
}
