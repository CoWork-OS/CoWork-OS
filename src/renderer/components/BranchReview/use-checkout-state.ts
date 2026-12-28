import { useEffect, useState } from "react";
import type { WorktreeReviewResult } from "../../../shared/types";

interface Reading {
  id: string;
  result: WorktreeReviewResult;
  at: number;
}
type Listener = (reading: Reading) => void;

function watch(id: string) {
  let latest: Reading | undefined;
  let checking = false;
  let cancelled = false;
  let again = false;
  const listeners = new Set<Listener>();
  const poll = async (force = false) => {
    if (cancelled || document.visibilityState === "hidden" || document.querySelector(".br-overlay"))
      return;
    if (checking) {
      if (force) again = true;
      return;
    }
    checking = true;
    const result = await window.electronAPI
      .reviewWorktree({ action: "status", taskId: id })
      .catch(() => ({ success: false, message: "Open review to check the latest result." }));
    checking = false;
    if (cancelled) return;
    if (force || !latest || JSON.stringify(latest.result) !== JSON.stringify(result)) {
      latest = { id, result, at: Date.now() };
      for (const listener of listeners) listener(latest);
    }
    if (again) {
      again = false;
      void poll(true);
    }
  };
  const timer = window.setInterval(() => void poll(), 5000);
  const focus = () => void poll();
  const afterDecision = () => void poll(true);
  window.addEventListener("focus", focus);
  document.addEventListener("visibilitychange", focus);
  window.addEventListener("cowork:closed-branch-review", afterDecision);
  void poll();
  return {
    refresh: afterDecision,
    add(listener: Listener) {
      listeners.add(listener);
      if (latest) listener(latest);
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        watchers.delete(id);
        cancelled = true;
        window.clearInterval(timer);
        window.removeEventListener("focus", focus);
        document.removeEventListener("visibilitychange", focus);
        window.removeEventListener("cowork:closed-branch-review", afterDecision);
      };
    },
  };
}

// A conversation and its side pane share one reader. A read has no authority
// to merge, approve, send a review or mutate a checkout.
const watchers = new Map<string, ReturnType<typeof watch>>();
export function refreshCheckout(id: string) {
  watchers.get(id)?.refresh();
}

export function useCheckoutState(id: string) {
  const [reading, setReading] = useState<Reading>();
  useEffect(() => {
    if (typeof window.electronAPI?.reviewWorktree !== "function") return;
    const watcher = watchers.get(id) ?? watch(id);
    watchers.set(id, watcher);
    return watcher.add(setReading);
  }, [id]);
  return reading?.id === id ? reading : undefined;
}
