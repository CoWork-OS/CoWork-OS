import { useSyncExternalStore } from "react";
import type { PullRequestWatch } from "../../shared/pull-request-watch";
import { hasHostMethod } from "../host/browser-capabilities";

interface WatchSnapshot {
  /** False in the browser app and in a guest's window, where nothing can be watched. */
  available: boolean;
  watches: readonly PullRequestWatch[];
}

const EMPTY: WatchSnapshot = { available: false, watches: [] };
let snapshot = EMPTY;
let disconnect: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(next: WatchSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** The list the main process answered with after a start or a stop. */
export function setPullRequestWatches(watches: readonly PullRequestWatch[]): void {
  publish({ available: true, watches });
}

function connect(): void {
  const api = window.electronAPI;
  if (
    !hasHostMethod("listPullRequestWatches") ||
    typeof api?.listPullRequestWatches !== "function" ||
    typeof api.onPullRequestWatchesChanged !== "function"
  )
    return;
  let heard = false;
  disconnect = api.onPullRequestWatchesChanged((watches) => {
    heard = true;
    setPullRequestWatches(watches);
  });
  void Promise.resolve(api.listPullRequestWatches())
    .then((watches) => {
      // A change that arrived first is newer than this answer.
      if (!heard && Array.isArray(watches)) setPullRequestWatches(watches);
    })
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!disconnect) connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    disconnect?.();
    disconnect = null;
    snapshot = EMPTY;
  };
}

/** Every pull request CoWork watches, kept current by the main process. */
export function usePullRequestWatches(): WatchSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export function findPullRequestWatch(
  watches: readonly PullRequestWatch[],
  taskId: string,
  url: string,
): PullRequestWatch | undefined {
  const key = url.toLowerCase();
  return watches.find((watch) => watch.taskId === taskId && watch.pr.url.toLowerCase() === key);
}
