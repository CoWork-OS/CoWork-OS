import { ModalDialog } from "./ModalDialog";
import { useState, useEffect, useCallback } from "react";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { Folder, File, ChevronRight, ArrowLeft, Loader2 } from "lucide-react";

export interface RemoteFileEntry {
  name: string;
  type: "file" | "directory";
  size: number;
}

export interface RemoteWorkspace {
  id: string;
  name: string;
}

export interface RemoteFilePickerProps {
  nodeId: string;
  deviceName: string;
  workspaces: RemoteWorkspace[];
  onSelect: (paths: string[]) => void;
  onCancel: () => void;
}

export function RemoteFilePicker({
  nodeId,
  deviceName,
  workspaces,
  onSelect,
  onCancel,
}: RemoteFilePickerProps) {
  const { t, language } = useTranslation();
  const [selectedWorkspace, setSelectedWorkspace] = useState<RemoteWorkspace>(
    workspaces[0] ?? { id: "", name: "" },
  );
  const [pathStack, setPathStack] = useState<string[]>([]);
  const [files, setFiles] = useState<RemoteFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const currentPath = pathStack.length > 0 ? pathStack.join("/") : ".";

  const loadFiles = useCallback(async () => {
    if (!selectedWorkspace.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await window.electronAPI?.deviceListFiles?.({
        nodeId,
        workspaceId: selectedWorkspace.id,
        path: currentPath,
      });
      if (res?.ok && Array.isArray(res.files)) {
        setFiles(res.files);
      } else {
        setError(res?.error || translate(getLanguage(), "devices.filePicker.error.list"));
        setFiles([]);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : translate(getLanguage(), "devices.filePicker.error.list"),
      );
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [nodeId, selectedWorkspace.id, currentPath]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    setPathStack([]);
    setSelectedPaths(new Set());
  }, [selectedWorkspace.id]);

  const handleNavigate = (name: string) => {
    setPathStack((prev) => [...prev, name]);
  };

  const handleGoBack = (index: number) => {
    setPathStack((prev) => prev.slice(0, index));
  };

  const handleToggleFile = (relativePath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  };

  const handleConfirm = () => {
    onSelect(Array.from(selectedPaths));
  };

  const sortedFiles = [...files].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return (
    <div className="remote-file-picker-overlay" onClick={onCancel} lang={language}>
      <ModalDialog
        onClose={onCancel}
        className="remote-file-picker"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("devices.filePicker.aria")}
      >
        <div className="remote-file-picker-header">
          <h3>{t("devices.filePicker.title", { name: deviceName })}</h3>
          <button
            type="button"
            className="remote-file-picker-close"
            onClick={onCancel}
            aria-label={t("bots.common.close")}
          >
            ×
          </button>
        </div>

        {workspaces.length > 1 && (
          <div className="remote-file-picker-workspace-select">
            <label htmlFor="remote-workspace-select">{t("devices.filePicker.workspace")}</label>
            <select
              id="remote-workspace-select"
              value={selectedWorkspace.id}
              onChange={(e) => {
                const ws = workspaces.find((w) => w.id === e.target.value);
                if (ws) setSelectedWorkspace(ws);
              }}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="remote-file-picker-breadcrumb">
          <button
            type="button"
            className="remote-file-picker-breadcrumb-item"
            onClick={() => handleGoBack(0)}
          >
            {selectedWorkspace.name || t("devices.filePicker.workspaceFallback")}
          </button>
          {pathStack.map((segment, i) => (
            <span key={i} className="remote-file-picker-breadcrumb-sep">
              <ChevronRight size={14} />
              <button
                type="button"
                className="remote-file-picker-breadcrumb-item"
                onClick={() => handleGoBack(i + 1)}
              >
                {segment}
              </button>
            </span>
          ))}
        </div>

        <div className="remote-file-picker-body">
          {loading ? (
            <div className="remote-file-picker-loading">
              <Loader2 size={24} className="spin" />
              <span>{t("devices.filePicker.loading")}</span>
            </div>
          ) : error ? (
            <div className="remote-file-picker-error">
              {error.includes("Unknown method") || error.includes("file.listDirectory")
                ? t("devices.filePicker.updateRequired")
                : error}
            </div>
          ) : (
            <div className="remote-file-picker-list">
              {pathStack.length > 0 && (
                <button
                  type="button"
                  className="remote-file-picker-row"
                  onClick={() => handleGoBack(pathStack.length)}
                >
                  <ArrowLeft size={18} />
                  <span>..</span>
                </button>
              )}
              {sortedFiles.map((entry) => {
                const relativePath =
                  currentPath === "." ? entry.name : `${currentPath}/${entry.name}`;
                const isSelected = selectedPaths.has(relativePath);
                return (
                  <button
                    key={relativePath}
                    type="button"
                    className={`remote-file-picker-row ${isSelected ? "selected" : ""}`}
                    onClick={() =>
                      entry.type === "directory"
                        ? handleNavigate(entry.name)
                        : handleToggleFile(relativePath)
                    }
                  >
                    {entry.type === "directory" ? <Folder size={18} /> : <File size={18} />}
                    <span className="remote-file-picker-row-name">{entry.name}</span>
                    {entry.type === "file" && entry.size > 0 && (
                      <span className="remote-file-picker-row-size">
                        {entry.size >= 1024
                          ? `${(entry.size / 1024).toFixed(1)} KB`
                          : `${entry.size} B`}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="remote-file-picker-footer">
          <span className="remote-file-picker-selected-count">
            {selectedPaths.size === 1
              ? t("devices.filePicker.selectedOne", { count: 1 })
              : t("devices.filePicker.selectedMany", { count: selectedPaths.size })}
          </span>
          <div className="remote-file-picker-actions">
            <button type="button" className="remote-file-picker-btn secondary" onClick={onCancel}>
              {t("devices.filePicker.cancel")}
            </button>
            <button
              type="button"
              className="remote-file-picker-btn primary"
              onClick={handleConfirm}
              disabled={selectedPaths.size === 0}
            >
              {t("devices.filePicker.addFiles")}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
