import { useSyncExternalStore } from "react";
import type { UsageLimitState, UsageLimitWait } from "../../shared/usage-limit-wait";
import { hasHostMethod } from "../host/browser-capabilities";

interface UsageLimitSnapshot extends UsageLimitState {
  /** False in the browser app and in a guest's window, where nothing can be scheduled. */
  available: boolean;
}

const EMPTY: UsageLimitSnapshot = { available: false, waits: [], always: false };
let snapshot = EMPTY;
let disconnect: (() => void) | null = null;
const listeners = new Set<() => void>();

/** What the main process answered with, or announced. */
export function setUsageLimits(state: UsageLimitState): void {
  snapshot = { available: true, ...state };
  for (const listener of listeners) listener();
}

function connect(): void {
  const api = window.electronAPI;
  if (
    !hasHostMethod("getUsageLimits") ||
    typeof api?.getUsageLimits !== "function" ||
    typeof api.onUsageLimitsChanged !== "function"
  )
    return;
  let heard = false;
  disconnect = api.onUsageLimitsChanged((state) => {
    heard = true;
    setUsageLimits(state);
  });
  void Promise.resolve(api.getUsageLimits())
    .then((state) => {
      // A change that arrived first is newer than this answer.
      if (!heard && Array.isArray(state?.waits)) setUsageLimits(state);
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

/** Every session stopped at a usage limit, kept current by the main process. */
export function useUsageLimits(): UsageLimitSnapshot {
  const read = () => snapshot;
  return useSyncExternalStore(subscribe, read, read);
}

export function useUsageLimitWait(taskId: string | undefined): UsageLimitWait | undefined {
  const { waits } = useUsageLimits();
  return taskId ? waits.find((wait) => wait.taskId === taskId) : undefined;
}
