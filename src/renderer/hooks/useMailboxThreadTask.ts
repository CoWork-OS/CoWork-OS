import { useCallback, useEffect, useRef, useState } from "react";
import type { MailboxThreadTaskLink, MailboxThreadTaskResult } from "../../shared/mailbox";
import { hasHostMethods } from "../host/browser-capabilities";

/** Starting a session from a message needs the desktop app; the browser app has no task runner. */
export function canCreateMailboxThreadTask(): boolean {
  return hasHostMethods("createMailboxThreadTask", "getMailboxThreadTask");
}

export type MailboxThreadTaskNotice = MailboxThreadTaskLink & { kind: "created" | "exists" };

/**
 * Create task for the open message: the session already started from it (looked up when the
 * message opens), the last outcome to tell the person about, and the create call itself.
 */
export function useMailboxThreadTask(threadId: string | null) {
  const [link, setLink] = useState<MailboxThreadTaskLink | null>(null);
  const [notice, setNotice] = useState<MailboxThreadTaskNotice | null>(null);
  const [pending, setPending] = useState(false);
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;

  useEffect(() => {
    setLink(null);
    setNotice(null);
    if (!threadId || !canCreateMailboxThreadTask()) return;
    let cancelled = false;
    window.electronAPI
      .getMailboxThreadTask(threadId)
      .then((next) => {
        if (!cancelled) setLink(next);
      })
      .catch(() => {
        // No link is shown when the lookup is unavailable; Create task still checks.
      });
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  const create = useCallback(async (targetThreadId: string): Promise<MailboxThreadTaskResult> => {
    setPending(true);
    try {
      const result = await window.electronAPI.createMailboxThreadTask(targetThreadId);
      if (threadIdRef.current === result.threadId) {
        setLink(result);
        setNotice({ ...result, kind: result.created ? "created" : "exists" });
      }
      return result;
    } finally {
      setPending(false);
    }
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  return { link, notice, pending, create, dismissNotice };
}
