import { useEffect, useRef, useState } from "react";
import type { Workspace } from "../../shared/types";
import { WORKSPACE_PERMISSIONS_CHANGED } from "../hooks/useFileDeletionDisabledWorkspaces";
import "./space-sandbox-settings.css";

type WorkspacePermissionsApi = Pick<Window["electronAPI"], "updateWorkspacePermissions">;

/**
 * Save the workspace's `delete` permission. Workspaces created before file deletion
 * became the default keep a stored `delete: false`, and this is how the user changes it.
 * The daemon persists the value and refreshes running tasks in this workspace.
 */
export async function saveWorkspaceFileDeletion(
  api: WorkspacePermissionsApi,
  workspaceId: string,
  allowed: boolean,
): Promise<Workspace> {
  const updated = (await api.updateWorkspacePermissions(workspaceId, {
    delete: allowed,
  })) as Workspace | undefined;
  if (!updated || updated.id !== workspaceId)
    throw new Error("This workspace is no longer available.");
  return updated;
}

export function WorkspaceFileDeletionControl({
  workspaceName,
  allowed,
  readOnly,
  saving,
  message,
  onChange,
}: {
  workspaceName: string;
  allowed: boolean;
  readOnly: boolean;
  saving: boolean;
  message?: string;
  onChange: (allowed: boolean) => void;
}) {
  const label = `Allow file deletion in ${workspaceName}`;
  return (
    <div className="settings-section space-sandbox-settings">
      <div className="space-sandbox-enable">
        <span>{label}</span>
        <label className="settings-toggle">
          <input
            type="checkbox"
            aria-label={label}
            checked={allowed}
            disabled={readOnly || saving}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="toggle-slider" />
        </label>
      </div>
      <p className="settings-description">
        {allowed
          ? "The agent may delete, move, and replace files in this workspace."
          : "The agent can't delete files in this workspace, and commands that remove or replace files (rm, mv, build tools cleaning their output) are refused."}{" "}
        .git and .cowork/policy stay protected either way, and delete actions still follow the
        active access profile's approval policy. Changes apply to running tasks right away.
      </p>
      {readOnly && (
        <p className="settings-description">
          Change file deletion in the desktop app on the host that runs commands.
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

export function WorkspaceFileDeletionSettings({ workspaceId }: { workspaceId?: string }) {
  const selection = useRef(0);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const readOnly = window.coworkBrowserHost === true;

  useEffect(() => {
    const generation = ++selection.current;
    let active = true;
    setWorkspace(undefined);
    setSaving(false);
    setMessage("");
    if (workspaceId)
      void window.electronAPI
        .listWorkspaces()
        .then((workspaces: Workspace[]) => {
          if (!active || generation !== selection.current) return;
          setWorkspace(workspaces.find((item) => item.id === workspaceId));
        })
        .catch(() => {
          if (active) setMessage("Could not load this workspace.");
        });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const change = async (allowed: boolean) => {
    if (readOnly || !workspace || workspace.id !== workspaceId) return;
    const generation = selection.current;
    setSaving(true);
    setMessage("");
    try {
      const updated = await saveWorkspaceFileDeletion(window.electronAPI, workspace.id, allowed);
      if (selection.current !== generation) return;
      setWorkspace(updated);
      window.dispatchEvent(new CustomEvent(WORKSPACE_PERMISSIONS_CHANGED));
      setMessage(
        updated.permissions.delete ? "File deletion allowed." : "File deletion turned off.",
      );
    } catch (error) {
      if (selection.current === generation)
        setMessage(error instanceof Error ? error.message : "Could not save file deletion.");
    } finally {
      if (selection.current === generation) setSaving(false);
    }
  };

  if (!workspace || workspace.id !== workspaceId)
    return (
      <p className="settings-description">
        Select a saved workspace to choose whether the agent may delete its files. {message}
      </p>
    );
  return (
    <WorkspaceFileDeletionControl
      workspaceName={workspace.name}
      allowed={workspace.permissions.delete === true}
      readOnly={readOnly}
      saving={saving}
      message={message}
      onChange={(allowed) => void change(allowed)}
    />
  );
}
