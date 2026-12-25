import { useCallback, useEffect, useState } from "react";
import type { ClaudeCodeState } from "../../shared/claude-code-runtime";
import { hasHostMethods } from "../host/browser-capabilities";

/** Sent by the settings section, so an open composer follows a change at once. */
const CHANGED_EVENT = "cowork:claude-code-changed";

export function claudeCodeAvailable(): boolean {
  return hasHostMethods("getClaudeCodeState", "checkClaudeCode", "setClaudeCodeEnabled");
}

export function announceClaudeCodeState(state: ClaudeCodeState): void {
  window.dispatchEvent(new CustomEvent<ClaudeCodeState>(CHANGED_EVENT, { detail: state }));
}

/** The runtime's state as the main process last saw it. Null in the browser app. */
export function useClaudeCodeState(): ClaudeCodeState | null {
  const [state, setState] = useState<ClaudeCodeState | null>(null);

  const load = useCallback(() => {
    void window.electronAPI
      .getClaudeCodeState?.()
      .then(setState)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!claudeCodeAvailable()) return;
    load();
    const onChanged = (event: Event) => setState((event as CustomEvent<ClaudeCodeState>).detail);
    window.addEventListener(CHANGED_EVENT, onChanged);
    const stop = window.electronAPI.onClaudeCodeLimits?.((limits) =>
      setState((current) => (current ? { ...current, limits } : current)),
    );
    return () => {
      window.removeEventListener(CHANGED_EVENT, onChanged);
      stop?.();
    };
  }, [load]);

  return state;
}
