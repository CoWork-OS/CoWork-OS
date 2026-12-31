import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RemoteSessionAnswer,
  RemoteSessionRef,
  RemoteSessionRequests,
} from "../../shared/remote-sessions";
import { hasHostMethod } from "../host/browser-capabilities";
import { ipcErrorMessage } from "../utils/ipc-error-message";

const NOTHING: RemoteSessionRequests = { approvals: [], inputRequests: [], elsewhere: false };

/**
 * What the open session of a paired computer waits for. Read when it opens and whenever `version`
 * changes, which the caller derives from the session's row, so nothing is polled. `onNotSent`
 * says why an answer didn't go through, or null when the request was already answered.
 */
export function useRemoteSessionRequests(
  session: RemoteSessionRef | null,
  version: string,
  onNotSent: (reason: string | null) => void,
): {
  requests: RemoteSessionRequests;
  answer: (answer: RemoteSessionAnswer) => Promise<void>;
} {
  const deviceId = session?.deviceId;
  const taskId = session?.taskId;
  const [requests, setRequests] = useState(NOTHING);
  const latest = useRef(0);
  const notSent = useRef(onNotSent);
  notSent.current = onNotSent;

  const read = useCallback(async () => {
    const request = ++latest.current;
    if (!deviceId || !taskId || !hasHostMethod("getRemoteSessionRequests")) {
      setRequests(NOTHING);
      return;
    }
    try {
      const found = await window.electronAPI.getRemoteSessionRequests({ deviceId, taskId });
      if (request === latest.current) setRequests(found ?? NOTHING);
    } catch {
      // It can't be reached, so nothing can be answered from here either.
      if (request === latest.current) setRequests(NOTHING);
    }
  }, [deviceId, taskId]);

  // The requests of the session before this one never show under it.
  useEffect(() => setRequests(NOTHING), [deviceId, taskId]);
  useEffect(() => {
    void read();
    return () => {
      latest.current += 1;
    };
  }, [read, version]);

  const sending = useRef(false);
  const answer = useCallback(
    async (value: RemoteSessionAnswer) => {
      if (!deviceId || !taskId || sending.current) return;
      sending.current = true;
      try {
        const { status } = await window.electronAPI.answerRemoteSession(
          { deviceId, taskId },
          value,
        );
        // Answered on that computer meanwhile.
        if (status === "not_found") notSent.current(null);
      } catch (error) {
        notSent.current(ipcErrorMessage(error) || "Try again.");
      } finally {
        sending.current = false;
      }
      await read();
    },
    [deviceId, read, taskId],
  );
  return { requests, answer };
}
