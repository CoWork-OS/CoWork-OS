import { useCallback, useEffect, useMemo, useState } from "react";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import type { WorktreeRepositoryStart, WorktreeWorkspaceInfo } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import type { RepositoryPreview } from "./repository-launch";

interface RepositoryState {
  workspaceId: string;
  refreshKey: number;
  info?: WorktreeWorkspaceInfo;
  isolatedByDefault?: boolean;
  error?: string;
}

interface BranchResolution {
  info: WorktreeWorkspaceInfo;
  branch: string;
  commit?: string;
  repositories?: WorktreeRepositoryStart[];
  error?: string;
}

/** A refresh invalidates the displayed commit immediately. Wait for the new
 * repository snapshot before resolving a named branch, so the launch button
 * cannot briefly re-enable between two reads of the same branch. */
export function currentRepositoryBase(
  state: RepositoryState | undefined,
  refreshKey: number,
  branch: string | undefined,
  resolved?: BranchResolution,
): Pick<BranchResolution, "commit" | "repositories" | "error"> | undefined {
  if (!state?.info || state.refreshKey !== refreshKey) return;
  if (state.info.repositories) return { repositories: state.info.repositories };
  if (!branch) return { commit: state.info.headCommit };
  if (
    resolved?.info === state.info &&
    resolved.branch === branch &&
    state.info.branches.includes(branch)
  )
    return resolved;
}

export function useRepositoryPreview(
  workspaceId: string | undefined,
  choice: DraftCheckout | undefined,
  options?: { path: string; writable: boolean; useIsolationDefault: boolean },
) {
  const { path, writable, useIsolationDefault = true } = options ?? {};
  const [state, setState] = useState<RepositoryState>();
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const [resolved, setResolved] = useState<BranchResolution>();
  useEffect(() => {
    if (
      !workspaceId ||
      !hasHostMethod("getWorktreeWorkspaceInfo") ||
      !window.electronAPI?.getWorktreeWorkspaceInfo
    )
      return;
    let active = true;
    void Promise.all([
      window.electronAPI.getWorktreeWorkspaceInfo(workspaceId),
      useIsolationDefault
        ? window.electronAPI.getWorktreeSettings?.().catch(() => undefined)
        : undefined,
    ])
      .then(([info, settings]) => {
        if (!active) return;
        if (info?.workspaceId !== workspaceId)
          throw new Error("The repository preview belongs to a different folder.");
        setState({ workspaceId, info, refreshKey, isolatedByDefault: settings?.enabled });
      })
      .catch(() => {
        if (active)
          setState({
            workspaceId,
            refreshKey,
            error: "Couldn’t check Git. Refresh the project before using isolation.",
          });
      });
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [workspaceId, path, writable, useIsolationDefault, refreshKey, refresh]);

  const current = state?.workspaceId === workspaceId ? state : undefined;
  const info = current?.info;
  const freshInfo = current?.refreshKey === refreshKey ? info : undefined;
  // A session in several repositories leaves out the project's other folders, so it takes the
  // person's own choice and never the general setting.
  const several = Boolean(info?.repositories);
  const mode = choice?.mode ?? (current?.isolatedByDefault && !several ? "worktree" : "local");
  const branch = mode === "local" || several ? undefined : choice?.branch;
  useEffect(() => {
    if (
      !workspaceId ||
      !branch ||
      !freshInfo?.available ||
      !freshInfo.branches.includes(branch) ||
      branch.length > 250
    )
      return;
    let active = true;
    setResolved(undefined);
    void window.electronAPI
      .resolveWorktreeBaseCommit({ workspaceId, branch })
      .then((start) => {
        if (active) setResolved({ info: freshInfo, branch, commit: start.commit });
      })
      .catch(() => {
        if (active)
          setResolved({
            info: freshInfo,
            branch,
            error: "Couldn’t read this branch. Refresh or choose another branch.",
          });
      });
    return () => {
      active = false;
    };
  }, [workspaceId, branch, freshInfo]);

  const preview = useMemo<RepositoryPreview | undefined>(() => {
    if (!workspaceId || (!info?.available && (!choice || choice.mode === "local")))
      return undefined;
    const match = currentRepositoryBase(current, refreshKey, branch, resolved);
    // A starting branch chosen in another folder has no menu here to change it.
    const { branch: _elsewhere, ...anyFolder } = choice ?? {};
    return {
      workspaceId,
      info,
      checkout: several ? { ...anyFolder, mode } : (choice ?? { mode }),
      commit: match?.commit,
      ...(match?.repositories ? { repositories: match.repositories } : {}),
      error: current?.error ?? match?.error,
    };
  }, [workspaceId, info, several, choice, resolved, branch, mode, current, refreshKey]);
  return { preview, refresh, info, error: current?.error };
}
