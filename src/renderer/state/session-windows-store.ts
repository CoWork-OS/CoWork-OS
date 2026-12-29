import { useSyncExternalStore } from "react";
import { SESSION_WINDOW_PARAM, type SessionWindowsApi } from "../../shared/session-windows";

/** The session this window is for, when it is a session's own window. */
export const ownSessionId: string | null =
  typeof window === "undefined"
    ? null
    : new URLSearchParams(window.location?.search ?? "").get(SESSION_WINDOW_PARAM);

/** Only the desktop app has windows of its own. */
export const sessionWindowsApi = (): SessionWindowsApi | undefined =>
  typeof window === "undefined" || window.coworkBrowserHost === true
    ? undefined
    : window.electronAPI?.sessionWindows;

let open: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let started = false;

function publish(taskIds: readonly string[]): void {
  open = new Set(taskIds);
  for (const listener of listeners) listener();
}

function start(): void {
  const api = sessionWindowsApi();
  if (started || !api) return;
  started = true;
  let changed = false;
  api.onChanged((taskIds) => {
    changed = true;
    publish(taskIds);
  });
  // After a reload the windows are still there. A change since then is newer than this answer.
  void api
    .list()
    .then((taskIds) => {
      if (!changed && taskIds.length) publish(taskIds);
    })
    .catch(() => undefined);
}

/** Whether the session is shown in a window of its own, so this one leaves it alone. */
export const isOpenElsewhere = (taskId: string | null): boolean =>
  taskId !== null && taskId !== ownSessionId && open.has(taskId);

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The sessions that have their own window. */
export const useSessionWindows = (): ReadonlySet<string> =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => open,
  );
