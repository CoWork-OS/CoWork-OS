import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TurnChangeSet,
  TurnChangesUndoResult,
  TurnFileDiff,
  TurnFileRevertResult,
} from "../../shared/turn-changes";

/** Wait this long after the last change before asking again. */
const REFRESH_DELAY_MS = 400;

/**
 * The files each turn of a task changed through the file tools, by turn key, and undoing a
 * turn. Asks again when the turn ends and whenever `refreshToken` changes while it is idle.
 */
export function useTurnChanges(
  taskId: string | undefined,
  isTaskWorking: boolean,
  refreshToken: string | number,
): {
  changeSets: ReadonlyMap<string, TurnChangeSet>;
  /** Whether the record was read, so a turn without changes in it has none. */
  loaded: boolean;
  undoTurn: (turnKey: string) => Promise<TurnChangesUndoResult>;
  /** One file's versions before and after a turn, for reviewing it. */
  loadFileDiff: (turnKey: string, path: string) => Promise<TurnFileDiff | null>;
  /** Put back one file of a turn, or one change in it. */
  revertFile: (
    turnKey: string,
    path: string,
    hunk?: { index: number; key: string },
  ) => Promise<TurnFileRevertResult>;
} {
  const [changeSets, setChangeSets] = useState<ReadonlyMap<string, TurnChangeSet>>(() => new Map());
  const [loaded, setLoaded] = useState(false);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const api = window.electronAPI;
    if (!taskId || typeof api?.listTurnChanges !== "function") {
      setChangeSets(new Map());
      return;
    }
    const request = ++requestRef.current;
    try {
      const sets = await api.listTurnChanges(taskId);
      if (request !== requestRef.current) return;
      setChangeSets(new Map((Array.isArray(sets) ? sets : []).map((set) => [set.turnKey, set])));
      setLoaded(true);
    } catch {
      if (request === requestRef.current) setChangeSets(new Map());
    }
  }, [taskId]);

  useEffect(() => {
    setChangeSets(new Map());
    setLoaded(false);
  }, [taskId]);

  useEffect(() => {
    if (isTaskWorking) return;
    const timer = window.setTimeout(() => void refresh(), REFRESH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [refresh, isTaskWorking, refreshToken]);

  const undoTurn = useCallback(
    async (turnKey: string): Promise<TurnChangesUndoResult> => {
      const api = window.electronAPI;
      if (!taskId || typeof api?.undoTurnChanges !== "function") {
        return { ok: false, restored: [], error: "Undo is not available here." };
      }
      try {
        return await api.undoTurnChanges(taskId, turnKey);
      } catch (error) {
        return {
          ok: false,
          restored: [],
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        await refresh();
      }
    },
    [taskId, refresh],
  );

  const loadFileDiff = useCallback(
    async (turnKey: string, filePath: string): Promise<TurnFileDiff | null> => {
      const api = window.electronAPI;
      if (!taskId || typeof api?.getTurnFileDiff !== "function") return null;
      try {
        return await api.getTurnFileDiff(taskId, turnKey, filePath);
      } catch {
        return null;
      }
    },
    [taskId],
  );

  const revertFile = useCallback(
    async (
      turnKey: string,
      filePath: string,
      hunk?: { index: number; key: string },
    ): Promise<TurnFileRevertResult> => {
      const api = window.electronAPI;
      if (!taskId || typeof api?.revertTurnFile !== "function") {
        return { ok: false, error: "Putting changes back is not available here." };
      }
      try {
        return await api.revertTurnFile(taskId, turnKey, filePath, hunk);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        await refresh();
      }
    },
    [taskId, refresh],
  );

  return { changeSets, loaded, undoTurn, loadFileDiff, revertFile };
}
