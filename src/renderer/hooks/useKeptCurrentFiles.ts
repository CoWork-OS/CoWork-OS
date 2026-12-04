import { useCallback, useEffect, useState } from "react";
import {
  indexKeptCurrentFiles,
  type KeepCurrentRoutineLike,
  type KeptCurrentFile,
} from "../../shared/keep-file-current";
import { hasHostMethod } from "../host/browser-capabilities";

const EMPTY = new Map<string, KeptCurrentFile>();

/**
 * The files of a workspace that a routine keeps current, by workspace-relative path. Reloads
 * when the window regains focus, so changes made in Settings show up.
 */
export function useKeptCurrentFiles(workspaceId: string | undefined, enabled: boolean) {
  const [byPath, setByPath] = useState<Map<string, KeptCurrentFile>>(EMPTY);

  const reload = useCallback(async () => {
    if (!enabled || !workspaceId || !hasHostMethod("listRoutines")) {
      setByPath(EMPTY);
      return;
    }
    try {
      const routines = (await window.electronAPI.listRoutines()) as unknown;
      setByPath(
        indexKeptCurrentFiles(
          Array.isArray(routines) ? (routines as KeepCurrentRoutineLike[]) : [],
          workspaceId,
        ),
      );
    } catch {
      // Leave the last known state; the menu still offers "Keep current…".
    }
  }, [enabled, workspaceId]);

  useEffect(() => {
    void reload();
    if (!enabled) return;
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled, reload]);

  return { byPath, reload };
}
