import { ownSessionId } from "./session-windows-store";
import { useEffect, useSyncExternalStore } from "react";
import type { Task } from "../../shared/types";
import type { SnoozedSessions } from "../utils/session-snooze";

const STORAGE_KEY = "cowork.sessions.snoozed.v1";
const MAX_SNOOZED = 500;
/** A computer that slept runs its timers late, and one timer can't wait for weeks. */
const MAX_WAIT = 60 * 60_000;

interface Entry {
  until: number;
  /** The person was told that it is back. */
  told?: boolean;
}

const EMPTY: SnoozedSessions = { asleep: new Map(), back: new Set() };
let entries = new Map<string, Entry>();
let snapshot = EMPTY;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function read(): Map<string, Entry> {
  const saved = new Map<string, Entry>();
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return saved;
    for (const [taskId, entry] of Object.entries(value).slice(-MAX_SNOOZED)) {
      const { until, told } = (entry ?? {}) as Partial<Entry>;
      if (typeof until === "number" && Number.isFinite(until))
        saved.set(taskId, told === true ? { until, told } : { until });
    }
  } catch {
    // Storage can be off or damaged: nothing is snoozed then.
  }
  return saved;
}

/** Sorts the sessions into asleep and back, tells the screens, and waits for the next one. */
function publish(): void {
  const now = Date.now();
  const asleep = new Map<string, number>();
  const back = new Set<string>();
  for (const [taskId, { until }] of entries) {
    if (until > now) asleep.set(taskId, until);
    else back.add(taskId);
  }
  snapshot = asleep.size || back.size ? { asleep, back } : EMPTY;
  clearTimeout(timer);
  timer = asleep.size
    ? setTimeout(publish, Math.min(MAX_WAIT, Math.min(...asleep.values()) - now))
    : undefined;
  for (const listener of listeners) listener();
}

function save(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // It still works in this window until it closes.
  }
  publish();
}

const reload = () => {
  entries = read();
  publish();
};
const changedElsewhere = (event: StorageEvent) => {
  if (event.key === STORAGE_KEY || event.key === null) reload();
};

export function subscribeToSnoozes(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener("storage", changedElsewhere);
    window.addEventListener("focus", publish);
    reload();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("storage", changedElsewhere);
    window.removeEventListener("focus", publish);
    clearTimeout(timer);
  };
}

export function snoozeSession(taskId: string, until: number): void {
  entries.delete(taskId);
  entries.set(taskId, { until });
  while (entries.size > MAX_SNOOZED) entries.delete(entries.keys().next().value!);
  save();
}

/** Brings a session back now, or forgets that it came back. */
export function wakeSession(taskId: string): void {
  if (entries.delete(taskId)) save();
}

export const snoozedSessions = (): SnoozedSessions => snapshot;

export function useSnoozedSessions(): SnoozedSessions {
  return useSyncExternalStore(subscribeToSnoozes, snoozedSessions, () => EMPTY);
}

/** Says once that a session is back, and stops marking it when the person opens it. */
export function settleSnoozeReturns(openTaskId: string | null): void {
  const { back } = snapshot;
  if (openTaskId && back.has(openTaskId)) wakeSession(openTaskId);
  for (const taskId of back) {
    const entry = entries.get(taskId);
    if (!entry || entry.told) continue;
    entry.told = true;
    save();
    void tell(taskId);
  }
}

export function useSnoozeReturns(openTaskId: string | null): void {
  const { back } = useSnoozedSessions();
  // An open session counts as seen only in a window with the focus. Getting it back publishes the
  // sessions again, so `back` is new then.
  useEffect(() => {
    // Told once, by the main window, and not again by a session's own window.
    if (!ownSessionId) settleSnoozeReturns(document.hasFocus() ? openTaskId : null);
  }, [back, openTaskId]);
}

async function tell(taskId: string): Promise<void> {
  try {
    const task = (await window.electronAPI.getTask(taskId)) as Task | null | undefined;
    // Deleted or archived meanwhile: there is nothing to come back to.
    if (!task || task.sessionArchived) return wakeSession(taskId);
    await window.electronAPI.addNotification({
      type: "info",
      title: "Back from snooze",
      message: task.title,
      taskId,
      workspaceId: task.workspaceId,
    });
  } catch {
    // The sidebar still lists it with the sessions that need you.
  }
}
