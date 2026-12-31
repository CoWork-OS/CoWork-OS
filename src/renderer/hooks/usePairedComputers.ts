import { useEffect, useRef, useState } from "react";
import type { PairedComputer, RemoteSessionsChange } from "../../shared/remote-sessions";
import { hasHostMethod } from "../host/browser-capabilities";

const NONE: readonly PairedComputer[] = [];

/** The paired computers, kept current by the main process. Empty where there are none. */
export function usePairedComputers(
  onSessionsChanged: (change: RemoteSessionsChange) => void,
): readonly PairedComputer[] {
  const [computers, setComputers] = useState(NONE);
  const changed = useRef(onSessionsChanged);
  changed.current = onSessionsChanged;
  useEffect(() => {
    const api = window.electronAPI;
    if (
      !hasHostMethod("getPairedComputers") ||
      typeof api?.getPairedComputers !== "function" ||
      typeof api.onRemoteSessionsChanged !== "function"
    )
      return;
    let current = true;
    let heard = false;
    const stop = api.onRemoteSessionsChanged((change) => {
      if (change.computers) {
        heard = true;
        setComputers(change.computers);
      }
      if (change.tasks?.length || change.removedTaskIds?.length) changed.current(change);
    });
    void Promise.resolve(api.getPairedComputers())
      .then((list) => {
        // A change that arrived first is newer than this answer.
        if (current && !heard && Array.isArray(list) && list.length > 0) setComputers(list);
      })
      // A guest's window and a session's own window have none.
      .catch(() => undefined);
    return () => {
      current = false;
      if (typeof stop === "function") stop();
    };
  }, []);
  return computers;
}
