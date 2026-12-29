import { useState, useCallback, useEffect, useRef } from "react";
import type {
  MergeReview,
  MergeReviewTask,
  WorktreeReviewAction,
  WorktreeReviewResult,
} from "../../../shared/types";
import { joinNames, reviewRowId } from "../../../shared/project-repositories";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

export function useBranchReview(
  workspaceId: string,
  watching = false,
  initialTaskId?: string,
  /** `reviewRowId` of the row on screen. */
  selectedRow?: string,
) {
  const [data, setData] = useState<MergeReview>();
  const [readAt, setReadAt] = useState<number>();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  // A background refresh must not dim the controls every few seconds. Only a load the
  // person waits for counts as loading outside this hook.
  const [loadState, setLoadState] = useState<"idle" | "waiting" | "background">("idle");
  const loading = loadState !== "idle";
  const [error, setError] = useState("");
  const request = useRef(0);
  const running = useRef(false);
  const load = useCallback(
    async (initial = false, more = false, background = false) => {
      if (!window.electronAPI?.getMergeReview) return;
      const seq = ++request.current;
      setLoadState(background ? "background" : "waiting");
      try {
        const result = await window.electronAPI.getMergeReview(
          workspaceId,
          initial ? { initialTaskId } : more ? { more: true } : undefined,
        );
        if (request.current !== seq || result.workspaceId !== workspaceId) return;
        setError("");
        setData(result);
        if (!result.inspecting) setReadAt(Date.now());
        if (result.inspecting) {
          const all = await window.electronAPI.getMergeReview(workspaceId);
          if (request.current === seq && all.workspaceId === workspaceId) {
            setData(all);
            setReadAt(Date.now());
          }
        }
      } catch (reason) {
        if (request.current === seq) {
          setData(undefined);
          setError(ipcErrorMessage(reason));
        }
      } finally {
        if (request.current === seq) setLoadState("idle");
      }
    },
    [workspaceId, initialTaskId],
  );
  useEffect(() => {
    setMessage("");
    setData(undefined);
    setReadAt(undefined);
    void load(true);
    return () => {
      request.current++;
    };
  }, [load]);
  useEffect(() => {
    const refresh = () => {
      if (!running.current && !loading && document.visibilityState !== "hidden")
        void load(false, false, true);
    };
    window.addEventListener("focus", refresh);
    const timer = watching
      ? window.setInterval(refresh, (data?.checks.coverage?.total ?? 0) > 8 ? 90_000 : 12_000)
      : undefined;
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [load, loading, watching, data?.checks.coverage?.total]);
  // A large workspace is intentionally refreshed infrequently. Check the visible
  // pass on its own while the dialog is open, without re-reading every branch.
  const active = selectedRow
    ? data?.groups.flatMap((group) => group.tasks).find((row) => reviewRowId(row) === selectedRow)
    : undefined;
  useEffect(() => {
    const candidate = active?.candidate;
    if (
      !active ||
      !candidate ||
      (candidate.state !== "passed" && active.worktreeStatus !== "committing") ||
      active.inspecting ||
      !watching ||
      loading ||
      busy
    )
      return;
    let cancelled = false;
    let pending = false;
    const probe = async () => {
      if (cancelled || pending || running.current || document.visibilityState === "hidden") return;
      pending = true;
      const { taskId, repository } = active;
      const result = await window.electronAPI
        .reviewWorktree({ action: "status", taskId, repository, revision: candidate.revision })
        .catch(() => undefined);
      pending = false;
      if (cancelled || running.current) return;
      if (
        result?.success &&
        result.snapshot?.state === candidate.state &&
        result.snapshot.targetBlock === candidate.targetBlock &&
        result.snapshot.checkedAt === candidate.history[0]?.checkedAt
      )
        return;
      setData(
        (old) =>
          old && {
            ...old,
            groups: old.groups.map((group) => ({
              ...group,
              tasks: group.tasks.map((row) =>
                reviewRowId(row) === reviewRowId(active) ? { ...row, inspecting: true } : row,
              ),
            })),
          },
      );
      void load(false, false, true);
    };
    const timer = window.setInterval(
      () => void probe(),
      active.worktreeStatus === "committing" ? 1200 : 4000,
    );
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, watching, loading, busy, load]);
  const act = async (
    row: MergeReviewTask,
    action: Exclude<WorktreeReviewAction["action"], "checkpoint" | "status" | "inspect"> | "merge",
  ) => {
    const c = row.candidate;
    if (!c || running.current) return false;
    const { repository } = row;
    let success = false;
    running.current = true;
    setBusy(action);
    setMessage("");
    try {
      if (action === "merge") {
        const result = await window.electronAPI.mergeWorktree(row.taskId, c.revision, repository);
        success = result.success;
        setMessage(
          result.success
            ? `Merged ${row.branch} at ${c.head.slice(0, 8)} into ${c.baseBranch}${repository ? ` in ${repository}` : ""} locally.` +
                (result.remaining?.length
                  ? ` Still to merge: ${joinNames(result.remaining)}.`
                  : "") +
                (result.besideNote ? ` ${result.besideNote}` : "")
            : result.error || "Could not merge this revision.",
        );
      } else {
        const result = await window.electronAPI.reviewWorktree({
          action,
          taskId: row.taskId,
          repository,
          revision: c.revision,
        });
        success = result.success;
        setMessage(result.message);
      }
    } catch (reason) {
      setMessage(ipcErrorMessage(reason));
    } finally {
      await load();
      setBusy("");
      running.current = false;
    }
    return success;
  };
  return {
    review: data?.workspaceId === workspaceId ? data : undefined,
    load,
    busy,
    loading: loadState === "waiting",
    readAt,
    act,
    message,
    error,
    clearMessage: () => setMessage(""),
  };
}

export function usePatch(
  row: { taskId: string; repository?: string; candidate?: { revision: string } } | undefined,
  commit?: string,
  refresh?: number,
) {
  const [state, setState] = useState<{
    revision: string;
    commit?: string;
    result: WorktreeReviewResult;
  }>();
  const revision = row?.candidate?.revision;
  const taskId = row?.taskId;
  const repository = row?.repository;
  useEffect(() => {
    if (!taskId || !revision) return;
    let live = true;
    void window.electronAPI
      .reviewWorktree(
        commit
          ? { action: "checkpoint", taskId, repository, revision, commit }
          : { action: "inspect", taskId, repository, revision },
      )
      .then(
        (result) => {
          if (live) setState({ revision, commit, result });
        },
        (reason) => {
          if (live)
            setState({
              revision,
              commit,
              result: { success: false, message: ipcErrorMessage(reason) },
            });
        },
      );
    return () => {
      live = false;
    };
  }, [revision, taskId, repository, commit, refresh]);
  return revision && state?.revision === revision && state.commit === commit
    ? state.result
    : undefined;
}
