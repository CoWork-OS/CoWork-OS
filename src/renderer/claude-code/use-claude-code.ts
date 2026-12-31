import { useCallback, useEffect, useState } from "react";
import type { ClaudeCodeNewSession, ClaudeCodeState } from "../../shared/claude-code-runtime";
import { hasHostMethods } from "../host/browser-capabilities";

/** Sent by the settings section, so an open composer follows a change at once. */
const CHANGED_EVENT = "cowork:claude-code-changed";

export function claudeCodeAvailable(): boolean {
  return hasHostMethods("getClaudeCodeState", "checkClaudeCode", "setClaudeCodeEnabled");
}

export function announceClaudeCodeState(state: ClaudeCodeState): void {
  window.dispatchEvent(new CustomEvent<ClaudeCodeState>(CHANGED_EVENT, { detail: state }));
}

export function onClaudeCodeState(listener: (state: ClaudeCodeState) => void): () => void {
  const onChanged = (event: Event) => listener((event as CustomEvent<ClaudeCodeState>).detail);
  window.addEventListener(CHANGED_EVENT, onChanged);
  return () => window.removeEventListener(CHANGED_EVENT, onChanged);
}

/** Keeps the choice for new sessions, in every open composer and in the app's database. */
export function saveClaudeCodeNewSession(
  current: ClaudeCodeState,
  change: Partial<ClaudeCodeNewSession>,
): ClaudeCodeState {
  const next = { ...current, newSession: { ...current.newSession, ...change } };
  announceClaudeCodeState(next);
  // A failed save costs only the memory of it: the choice still holds in this window.
  void window.electronAPI.setClaudeCodeNewSession?.(next.newSession).catch(() => {});
  return next;
}

/** The same, but fails when the choice was not kept, for a task that is started from what is kept. */
export async function keepClaudeCodeNewSession(
  current: ClaudeCodeState,
  change: Partial<ClaudeCodeNewSession>,
): Promise<ClaudeCodeState> {
  const next = { ...current, newSession: { ...current.newSession, ...change } };
  await window.electronAPI.setClaudeCodeNewSession!(next.newSession);
  announceClaudeCodeState(next);
  return next;
}

/** The runtime's state as the main process last saw it. Null in the browser app. */
export function useClaudeCodeState(enabled = true): ClaudeCodeState | null {
  const [state, setState] = useState<ClaudeCodeState | null>(null);

  const load = useCallback(() => {
    void window.electronAPI
      .getClaudeCodeState?.()
      .then((known) => {
        setState(known);
        if (!known.enabled || known.status) return undefined;
        return window.electronAPI.checkClaudeCode?.().then(setState);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!enabled || !claudeCodeAvailable()) return;
    load();
    const stopFollowing = onClaudeCodeState(setState);
    const stop = window.electronAPI.onClaudeCodeLimits?.((limits) =>
      setState((current) => (current ? { ...current, limits } : current)),
    );
    return () => {
      stopFollowing();
      stop?.();
    };
  }, [enabled, load]);

  return state;
}
