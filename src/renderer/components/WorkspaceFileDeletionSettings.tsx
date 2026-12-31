import { useEffect, useRef, useState } from "react";
import type { Workspace } from "../../shared/types";
import { WORKSPACE_PERMISSIONS_CHANGED } from "../hooks/useFileDeletionDisabledWorkspaces";
import { useText } from "../i18n";
import { fileDeletion } from "../i18n/en/fileDeletion";
import "./space-sandbox-settings.css";

type WorkspacePermissionsApi = Pick<Window["electronAPI"], "updateWorkspacePermissions">;

/**
 * Save the workspace's `delete` permission. Workspaces created before file deletion
 * became the default keep a stored `delete: false`, and this is how the user changes it.
 * The daemon persists the value and refreshes running tasks in this workspace.
 * Throws `unavailableMessage` when the workspace is gone.
 */
export async function saveWorkspaceFileDeletion(
  api: WorkspacePermissionsApi,
  workspaceId: string,
  allowed: boolean,
  unavailableMessage: string,
): Promise<Workspace> {
  const updated = (await api.updateWorkspacePermissions(workspaceId, {
    delete: allowed,
  })) as Workspace | undefined;
  if (!updated || updated.id !== workspaceId) throw new Error(unavailableMessage);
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
  const t = useText(fileDeletion);
  const label = t("allow", { workspace: workspaceName });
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
        {t(allowed ? "allowedHint" : "refusedHint")}{" "}
        {t("protectedHint", { gitFolder: ".git", policyFolder: ".cowork/policy" })}{" "}
        {t("runningTasksHint")}
      </p>
      {readOnly && <p className="settings-description">{t("readOnlyHint")}</p>}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

export function WorkspaceFileDeletionSettings({ workspaceId }: { workspaceId?: string }) {
  const t = useText(fileDeletion);
  const selection = useRef(0);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const readOnly = window.coworkBrowserHost === true;

  useEffect(() => {
    const generation = ++selection.current;
    let active = true;
    setWorkspace(undefined);
    setSaving(false);
    setLoadFailed(false);
    setMessage("");
    if (workspaceId)
      void window.electronAPI
        .listWorkspaces()
        .then((workspaces: Workspace[]) => {
          if (!active || generation !== selection.current) return;
          setWorkspace(workspaces.find((item) => item.id === workspaceId));
        })
        .catch(() => {
          if (active) setLoadFailed(true);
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
      const updated = await saveWorkspaceFileDeletion(
        window.electronAPI,
        workspace.id,
        allowed,
        t("workspaceUnavailable"),
      );
      if (selection.current !== generation) return;
      setWorkspace(updated);
      window.dispatchEvent(new CustomEvent(WORKSPACE_PERMISSIONS_CHANGED));
      setMessage(t(updated.permissions.delete ? "allowed" : "turnedOff"));
    } catch (error) {
      if (selection.current === generation)
        setMessage(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      if (selection.current === generation) setSaving(false);
    }
  };

  if (!workspace || workspace.id !== workspaceId)
    return (
      <p className="settings-description">
        {t("selectWorkspace")} {loadFailed && t("loadFailed")}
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
