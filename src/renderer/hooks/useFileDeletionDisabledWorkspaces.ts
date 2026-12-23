import { useEffect, useState } from "react";
import type { Workspace } from "../../shared/types";

/** Fired after workspace permissions are saved so notices re-check stored `delete` flags. */
export const WORKSPACE_PERMISSIONS_CHANGED = "workspace-permissions-changed";

/** Workspaces created before file deletion became the default keep a stored `delete: false`. */
export function workspacesWithFileDeletionDisabled(workspaces: readonly Workspace[]): Workspace[] {
  return workspaces.filter((workspace) => workspace.permissions.delete === false);
}

/**
 * True when any saved workspace still has a stored `delete: false` permission on a host
 * where the user can change it (the browser host is read-only).
 */
export function useFileDeletionDisabledWorkspaces(): boolean {
  const [hasDisabled, setHasDisabled] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || window.coworkBrowserHost === true) return;
    const listWorkspaces = window.electronAPI?.listWorkspaces;
    if (typeof listWorkspaces !== "function") return;
    let cancelled = false;
    const refresh = () => {
      listWorkspaces()
        .then((workspaces: Workspace[]) => {
          if (!cancelled) {
            setHasDisabled(
              Array.isArray(workspaces) &&
                workspacesWithFileDeletionDisabled(workspaces).length > 0,
            );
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
  }, []);

  return hasDisabled;
}
