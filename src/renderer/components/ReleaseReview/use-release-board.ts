import { useState, useRef, useEffect, useCallback } from "react";
import type { ReleaseAction, ReleaseBoard, ReleaseDraft } from "../../../shared/release-review";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

export function useReleaseBoard(taskId: string) {
  const [board, setBoard] = useState<ReleaseBoard>();
  const [edit, setEdit] = useState<{ draft: ReleaseDraft; prior: string }>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const reading = useRef(false);
  const acting = useRef(false);
  const seq = useRef(0);

  const refresh = useCallback(
    async (force = false) => {
      if (!force && (reading.current || acting.current)) return;
      const token = ++seq.current;
      reading.current = true;
      try {
        const data = await window.electronAPI.getReleaseBoard({ taskId });
        if (token === seq.current) {
          setBoard(data);
          if (force) setError("");
        }
      } catch (error) {
        if (token === seq.current) {
          setError(ipcErrorMessage(error));
          setBoard(undefined);
        }
      } finally {
        if (token === seq.current) reading.current = false;
      }
    },
    [taskId],
  );

  useEffect(() => {
    void refresh();
    const update = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    const timer = window.setInterval(update, 10000);
    window.addEventListener("focus", update);
    return () => {
      ++seq.current;
      reading.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [refresh]);

  const perform = async (label: string, fn: () => Promise<void>) => {
    if (acting.current) return;
    ++seq.current;
    reading.current = false;
    acting.current = true;
    setBusy(label);
    setNote("");
    setError("");
    try {
      await fn();
      return true;
    } catch (error) {
      await refresh(true);
      setError(ipcErrorMessage(error));
      return false;
    } finally {
      acting.current = false;
      setBusy("");
    }
  };
  const draft = edit?.draft ?? board?.draft;
  const changed = !!edit && JSON.stringify(board?.draft) !== edit.prior;
  const update = (patch: Partial<ReleaseDraft>) => {
    if (!board) return;
    setEdit((old) => ({
      draft: { ...(old?.draft ?? board.draft), ...patch },
      prior: old?.prior ?? JSON.stringify(board.draft),
    }));
    setError("");
    setNote("");
  };
  const discard = () => {
    setEdit(undefined);
    setError("");
  };
  const apply = (action: ReleaseAction) =>
    perform(action.kind, async () => {
      if (!board || changed)
        throw new Error(
          "Release details changed in another window. Discard these edits and check the new version.",
        );
      if (edit && action.kind !== "configure")
        throw new Error("Save or discard the release details first.");
      let version = board.version;
      if (action.kind === "refresh-remote") {
        // Another view may just have recorded a fresh reading. Only refresh the PR
        // the owner requested, while keeping mutation actions strictly versioned.
        const current = await window.electronAPI.getReleaseBoard({ taskId });
        if (current.draft.pullRequest !== board.draft.pullRequest)
          throw new Error(
            "The linked pull request changed. Inspect the new one before refreshing GitHub.",
          );
        version = current.version;
      }
      const result = await window.electronAPI.applyReleaseDecision({ taskId, version, action });
      setBoard(result);
      setEdit(undefined);
      if (action.kind === "configure") setNote("Release details saved on this computer.");
    });
  const save = () => (draft ? apply({ kind: "configure", draft }) : Promise.resolve(false));
  return {
    board,
    draft,
    dirty: !!edit,
    changed,
    busy,
    error,
    note,
    perform,
    refresh,
    apply,
    save,
    update,
    discard,
    setNote,
    setError,
  };
}
export type ReleaseController = ReturnType<typeof useReleaseBoard> & {
  board: ReleaseBoard;
  draft: ReleaseDraft;
};

export function when(value?: number) {
  return value
    ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "Never";
}
export const short = (value?: string) => value?.slice(0, 8) || "unknown";
