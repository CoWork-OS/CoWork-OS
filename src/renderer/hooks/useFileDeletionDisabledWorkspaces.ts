import { useEffect, useState } from "react";
import type { Workspace } from "../../shared/types";

/** Fired after workspace permissions are saved so notices re-check stored `delete` flags. */
export const WORKSPACE_PERMISSIONS_CHANGED = "workspace-permissions-changed";

/** Workspaces with a stored `delete: false` permission. */
export function workspacesWithFileDeletionDisabled(workspaces: readonly Workspace[]): Workspace[] {
  return workspaces.filter((workspace) => workspace.permissions.delete === false);
}

/** True only when the selected workspace has a stored `delete: false` permission. */
export function isFileDeletionDisabledForWorkspace(
  workspaces: readonly Workspace[],
  workspaceId: string | undefined,
): boolean {
  if (!workspaceId) return false;
  const selected = workspaces.find((workspace) => workspace.id === workspaceId);
  return selected?.permissions.delete === false;
}

/**
 * True when the selected workspace has a stored `delete: false` permission on a host
 * where the user can change it (the browser host is read-only).
 */
export function useFileDeletionDisabledWorkspace(workspaceId?: string): boolean {
  const [disabledWorkspaceId, setDisabledWorkspaceId] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId || typeof window === "undefined" || window.coworkBrowserHost === true) return;
    const listWorkspaces = window.electronAPI?.listWorkspaces;
    if (typeof listWorkspaces !== "function") return;
    let cancelled = false;
    const refresh = () => {
      listWorkspaces()
        .then((workspaces: Workspace[]) => {
          if (!cancelled) {
            const disabled =
              Array.isArray(workspaces) &&
              isFileDeletionDisabledForWorkspace(workspaces, workspaceId);
            setDisabledWorkspaceId(disabled ? workspaceId : null);
          }
        })
        .catch(() => {
          // Workspace list unavailable: show no notice.
        });
    };
    refresh();
    window.addEventListener(WORKSPACE_PERMISSIONS_CHANGED, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(WORKSPACE_PERMISSIONS_CHANGED, refresh);
    };
  }, [workspaceId]);

  return workspaceId !== undefined && disabledWorkspaceId === workspaceId;
}
