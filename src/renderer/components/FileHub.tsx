import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  FolderOpen,
  File,
  Search,
  Clock,
  HardDrive,
  Cloud,
  Download,
  FileSpreadsheet,
  FileText,
  Image,
  Code,
  Archive,
  ChevronRight,
  CornerLeftUp,
  X,
} from "lucide-react";
import { isTempWorkspaceId } from "../../shared/types";
import type { FileHubSource, LibraryArtifactFile, UnifiedFile } from "../../shared/file-hub";
import { hasHostMethod } from "../host/browser-capabilities";
import { triggerBrowserBlobDownload } from "../host/browser-download";
import { DocumentAwareFileModal } from "./DocumentAwareFileModal";
import { ModalDialog } from "./ModalDialog";
import { formatSize, formatDate } from "./file-hub-format";
import type { CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import {
  LibraryArtifactList,
  LibraryArtifactControls,
  LibraryArtifactRow,
  isLibraryArtifactFile,
  type LibraryArtifactActions,
} from "./LibraryArtifactList";
import {
  createBrowserFileHubAdapter,
  type BrowserFileHubApi,
  type FileHubEntry,
} from "./file-hub-browser";

const SOURCE_TABS = [
  { key: "local", labelKey: "fileHub.tab.local" as CatalogStringKey, icon: HardDrive },
  { key: "artifacts", labelKey: "fileHub.tab.artifacts" as CatalogStringKey, icon: Archive },
  { key: "google_drive", labelKey: "fileHub.tab.googleDrive" as CatalogStringKey, icon: Cloud },
  { key: "onedrive", labelKey: "fileHub.tab.oneDrive" as CatalogStringKey, icon: Cloud },
  { key: "dropbox", labelKey: "fileHub.tab.dropbox" as CatalogStringKey, icon: Cloud },
] as const;

/**
 * A fixed, translatable fallback plus the raw adapter or IPC message when there is one.
 * Raw messages render verbatim; the fallback translates with the interface language.
 */
type HubError = { key: CatalogStringKey; message?: string };

const SOURCE_LABEL_KEYS: Record<string, CatalogStringKey> = {
  artifacts: "fileHub.source.artifacts",
  google_drive: "fileHub.source.googleDrive",
  onedrive: "fileHub.source.oneDrive",
  dropbox: "fileHub.source.dropbox",
  box: "fileHub.source.box",
  sharepoint: "fileHub.source.sharepoint",
};

function sourceLabel(source: string, t: (key: CatalogStringKey) => string): string {
  const key = SOURCE_LABEL_KEYS[source];
  return key ? t(key) : source.replace("_", " ");
}

function getFileIcon(mimeType: string, isDir?: boolean) {
  if (isDir) return <FolderOpen size={16} style={{ color: "#f59e0b" }} />;
  if (mimeType.startsWith("image/")) return <Image size={16} style={{ color: "#8b5cf6" }} />;
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel"))
    return <FileSpreadsheet size={16} style={{ color: "#22c55e" }} />;
  if (
    mimeType.includes("javascript") ||
    mimeType.includes("typescript") ||
    mimeType.includes("python") ||
    mimeType.includes("json")
  )
    return <Code size={16} style={{ color: "#3b82f6" }} />;
  if (mimeType.includes("text") || mimeType.includes("markdown"))
    return <FileText size={16} style={{ color: "#6b7280" }} />;
  return <File size={16} style={{ color: "var(--text-tertiary, #666)" }} />;
}

function lastPathSegment(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() || filePath;
}

function isPathInsideFolder(filePath: string, folder: string): boolean {
  const normalizedFolder = folder.replace(/[\\/]+$/, "");
  if (!normalizedFolder) return false;
  return (
    filePath.startsWith(`${normalizedFolder}/`) || filePath.startsWith(`${normalizedFolder}\\`)
  );
}

function parentFolderOf(filePath: string): string | undefined {
  const cut = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  if (cut < 0) return undefined;
  if (cut === 0) return filePath.slice(0, 1);
  const parent = filePath.slice(0, cut);
  // Keep the separator after a Windows drive letter ("C:\").
  return parent.endsWith(":") ? `${parent}${filePath[cut]}` : parent;
}

/**
 * The workspace root to open a Library file under. The file viewer only opens files inside
 * a registered workspace, so prefer the root the main process listed the file under, then
 * the innermost known workspace that contains it, then the file's own folder.
 */
export function resolveViewerWorkspacePath(
  file: Pick<UnifiedFile, "path" | "metadata">,
  workspaceRoots: string[],
): string | undefined {
  const listedUnder = file.metadata?.workspacePath;
  if (typeof listedUnder === "string" && listedUnder.trim()) return listedUnder;
  const containing = workspaceRoots
    .filter((root) => isPathInsideFolder(file.path, root))
    .sort((a, b) => b.length - a.length)[0];
  return containing || parentFolderOf(file.path);
}

export interface FileHubProps extends LibraryArtifactActions {
  workspaceId?: string;
  workspaceName?: string;
}

export const FileHub: React.FC<FileHubProps> = (props) => {
  if (typeof window !== "undefined" && window.coworkBrowserHost === true) {
    return <BrowserFileHub workspaceId={props.workspaceId} />;
  }
  return <DesktopFileHub {...props} />;
};

function DesktopFileHub({
  workspaceId: selectedWorkspaceId,
  workspaceName,
  onOpenSourceTask,
  onUseArtifact,
}: FileHubProps) {
  // With no folder chosen the app sits in a scratch workspace; list the default project instead.
  const workspaceId =
    selectedWorkspaceId && !isTempWorkspaceId(selectedWorkspaceId)
      ? selectedWorkspaceId
      : undefined;
  const [activeSource, setActiveSource] = useState<FileHubSource>("local");
  const [artifactScope, setArtifactScope] = useState<"current" | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [recentFiles, setRecentFiles] = useState<UnifiedFile[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [availableSources, setAvailableSources] = useState<FileHubSource[]>(["local", "artifacts"]);
  const [viewerTarget, setViewerTarget] = useState<{
    filePath: string;
    workspacePath?: string;
    artifact?: LibraryArtifactFile;
  } | null>(null);
  // Local folders opened below the workspace root, outermost first; empty at the root.
  const [folderTrail, setFolderTrail] = useState<UnifiedFile[]>([]);
  const [workspaceRoots, setWorkspaceRoots] = useState<string[]>([]);
  // Root of the selected workspace as the main process resolved it for the Local listing.
  const [listedRoot, setListedRoot] = useState<string | null>(null);
  const currentFolder = folderTrail[folderTrail.length - 1];
  const currentFolderPath = currentFolder?.path;
  const query = searchQuery.trim();
  const { t, language } = useTranslation();
  const artifactTab = !showRecent && activeSource === "artifacts";
  const supportsArtifactIndex =
    typeof window !== "undefined" && typeof window.electronAPI?.listLibraryArtifacts === "function";
  const showingArtifactIndex = artifactTab && supportsArtifactIndex;
  const selectedSource = showRecent || (query && !artifactTab) ? null : activeSource;
  const artifactWorkspaceId = artifactScope === "current" ? selectedWorkspaceId : undefined;
  const destinationName = selectedWorkspaceId
    ? workspaceName || t("fileHub.destination.current")
    : undefined;
  const browsingFolders = selectedSource === "local";
  const request = useMemo(
    () => ({ activeSource, availableSources, query, currentFolderPath, workspaceId }),
    [activeSource, availableSources, query, currentFolderPath, workspaceId],
  );
  const [listing, setListing] = useState<{
    request: typeof request;
    files: UnifiedFile[];
    failed?: boolean;
  } | null>(null);

  useEffect(() => {
    if (showRecent || showingArtifactIndex) return;
    let cancelled = false;
    const loadFiles = async () => {
      const { activeSource, availableSources, query, currentFolderPath, workspaceId } = request;
      try {
        if (query) {
          const results = await window.electronAPI.searchHubFiles(
            query,
            artifactTab ? ["artifacts"] : availableSources,
            workspaceId,
          );
          if (!cancelled)
            setListing({ request, files: (results ?? []).map((result) => result.file) });
        } else {
          const files: UnifiedFile[] =
            (await window.electronAPI.listHubFiles({
              source: activeSource,
              ...(activeSource === "local" && workspaceId ? { workspaceId } : {}),
              ...(activeSource === "local" && currentFolderPath ? { path: currentFolderPath } : {}),
            })) ?? [];
          if (cancelled) return;
          const root = files.find((file) => typeof file.metadata?.workspacePath === "string")
            ?.metadata?.workspacePath;
          if (typeof root === "string" && root) setListedRoot(root);
          setListing({ request, files });
        }
      } catch {
        if (!cancelled) setListing({ request, files: [], failed: true });
      }
    };
    void loadFiles();
    return () => {
      cancelled = true;
    };
  }, [request, showRecent, artifactTab, showingArtifactIndex]);

  // Folders opened in one workspace mean nothing in another.
  useEffect(() => {
    setFolderTrail([]);
    setListedRoot(null);
  }, [workspaceId]);

  useEffect(() => {
    (async () => {
      try {
        const sources = await window.electronAPI.getHubSources();
        setAvailableSources(sources || ["local", "artifacts"]);
        const recent = await window.electronAPI.getRecentHubFiles(10);
        setRecentFiles((opened) => {
          const openedIds = new Set(opened.map((file) => file.id));
          return [...opened, ...(recent ?? []).filter((file) => !openedIds.has(file.id))].slice(
            0,
            10,
          );
        });
      } catch {
        // API not available yet
      }
      try {
        const workspaces = await window.electronAPI.listWorkspaces();
        setWorkspaceRoots((workspaces || []).map((workspace) => workspace.path).filter(Boolean));
      } catch {
        // Without the list, files open under the root they were listed with or their folder.
      }
    })();
  }, []);

  const handleFileClick = (file: UnifiedFile) => {
    if (file.isDirectory) {
      if (file.source !== "local") return;
      // Search and Recent rows come from the workspace root, so they start a new trail.
      setFolderTrail((trail) => (browsingFolders ? [...trail, file] : [file]));
      setSearchQuery("");
      setShowRecent(false);
      setActiveSource("local");
      return;
    }
    setViewerTarget({
      filePath: file.path,
      artifact: supportsArtifactIndex && isLibraryArtifactFile(file) ? file : undefined,
      workspacePath: resolveViewerWorkspacePath(
        file,
        listedRoot ? [listedRoot, ...workspaceRoots] : workspaceRoots,
      ),
    });
    setRecentFiles((recent) =>
      [file, ...recent.filter((item) => item.id !== file.id)].slice(0, 10),
    );
    void window.electronAPI.trackHubFileAccess(file).catch(() => undefined);
  };

  const currentListing = listing?.request === request ? listing : null;
  const previewArtifact = viewerTarget?.artifact;
  const visibleFiles = showRecent ? recentFiles : (currentListing?.files ?? []);
  let emptyMessage =
    browsingFolders && currentFolder ? t("fileHub.empty.folder") : t("fileHub.empty.noFiles");
  if (!showRecent) {
    if (!currentListing) emptyMessage = t("fileHub.empty.loading");
    else if (currentListing.failed) emptyMessage = t("fileHub.empty.loadFailed");
    else if (query) emptyMessage = t("fileHub.empty.noSearchMatch");
  }
  const parentFolderName =
    folderTrail.length > 1
      ? folderTrail[folderTrail.length - 2].name
      : lastPathSegment(String(currentFolder?.metadata?.workspacePath || "")) ||
        t("fileHub.scope.workspace");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Search bar */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-color, #333)" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 10px",
            borderRadius: 6,
            border: "1px solid var(--border-color, #333)",
            background: "var(--surface-secondary, #1a1a1a)",
          }}
        >
          <Search size={14} style={{ color: "var(--text-tertiary, #666)", flexShrink: 0 }} />
          <input
            type="search"
            aria-label={
              artifactTab ? t("fileHub.search.artifactsAria") : t("fileHub.search.allAria")
            }
            maxLength={1000}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (showRecent && e.target.value.trim()) {
                if (activeSource === "artifacts") setActiveSource("local");
                setShowRecent(false);
              }
            }}
            placeholder={
              artifactTab
                ? t("fileHub.search.artifactsPlaceholder")
                : t("fileHub.search.allPlaceholder")
            }
            style={{
              flex: 1,
              border: "none",
              background: "none",
              color: "var(--text-primary, #e5e5e5)",
              fontSize: 13,
              outline: "none",
            }}
          />
        </div>
      </div>

      {/* Source tabs */}
      <div
        style={{
          display: "flex",
          gap: 2,
          padding: "8px 16px",
          borderBottom: "1px solid var(--border-color, #333)",
          overflowX: "auto",
        }}
      >
        <button
          type="button"
          aria-pressed={showRecent}
          onClick={() => {
            setSearchQuery("");
            setShowRecent(!showRecent);
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "4px 10px",
            borderRadius: 4,
            border: "none",
            background: showRecent ? "var(--accent-bg, #2563eb22)" : "none",
            color: showRecent ? "var(--accent-color, #60a5fa)" : "var(--text-secondary, #999)",
            cursor: "pointer",
            fontSize: 12,
            whiteSpace: "nowrap",
          }}
        >
          <Clock size={12} /> {t("fileHub.recent")}
        </button>
        {SOURCE_TABS.filter((tab) => availableSources.includes(tab.key)).map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={selectedSource === tab.key}
            onClick={() => {
              setActiveSource(tab.key);
              if (tab.key !== "artifacts") setSearchQuery("");
              setShowRecent(false);
              setFolderTrail([]);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 10px",
              borderRadius: 4,
              border: "none",
              background: selectedSource === tab.key ? "var(--accent-bg, #2563eb22)" : "none",
              color:
                selectedSource === tab.key
                  ? "var(--accent-color, #60a5fa)"
                  : "var(--text-secondary, #999)",
              cursor: "pointer",
              fontSize: 12,
              whiteSpace: "nowrap",
            }}
          >
            <tab.icon size={12} /> {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {/* File list */}
      <div style={{ flex: 1, overflowY: "auto", padding: "8px 0" }}>
        {artifactTab && !supportsArtifactIndex && (
          <div className="library-output-scope" role="note">
            {t("fileHub.note.artifactHost")}
          </div>
        )}
        {showingArtifactIndex && (
          <>
            <label className="library-output-scope">
              {t("fileHub.scope.workspace")}
              <select
                value={selectedWorkspaceId ? artifactScope : "all"}
                onChange={(event) =>
                  setArtifactScope(event.target.value === "current" ? "current" : "all")
                }
              >
                <option value="all">{t("fileHub.scope.allWorkspaces")}</option>
                <option value="current" disabled={!selectedWorkspaceId}>
                  {t("fileHub.scope.currentWorkspace")}
                </option>
              </select>
            </label>
            <LibraryArtifactList
              key={JSON.stringify([artifactWorkspaceId, query])}
              workspaceId={artifactWorkspaceId}
              query={query}
              destinationName={destinationName}
              onPreview={handleFileClick}
              onOpenSourceTask={onOpenSourceTask}
              onUseArtifact={onUseArtifact}
            />
          </>
        )}
        {query && !artifactTab && (
          <div className="library-output-scope">
            <span>
              {supportsArtifactIndex ? t("fileHub.note.searchFull") : t("fileHub.note.searchBasic")}
            </span>
            {supportsArtifactIndex &&
              visibleFiles.filter((file) => file.source === "artifacts").length >= 200 && (
                <button
                  type="button"
                  className="button-secondary button-small"
                  onClick={() => {
                    setActiveSource("artifacts");
                    setArtifactScope("all");
                  }}
                >
                  {t("fileHub.viewAllArtifacts")}
                </button>
              )}
          </div>
        )}
        {browsingFolders && currentFolder && (
          <button
            type="button"
            onClick={() => setFolderTrail((trail) => trail.slice(0, -1))}
            title={t("fileHub.backTo", { name: parentFolderName })}
            style={{
              width: "100%",
              border: "none",
              background: "transparent",
              color: "inherit",
              font: "inherit",
              textAlign: "left",
              ...desktopFileRowStyle,
            }}
            onMouseEnter={highlightDesktopRow}
            onMouseLeave={clearDesktopRowHighlight}
          >
            <CornerLeftUp size={16} style={{ color: "var(--text-tertiary, #666)" }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ ...desktopFileNameStyle, display: "block" }}>{parentFolderName}</span>
              <span style={{ display: "block", fontSize: 11, color: "var(--text-tertiary, #666)" }}>
                {t("fileHub.upFrom", { name: currentFolder.name })}
              </span>
            </span>
          </button>
        )}
        {!showingArtifactIndex &&
          (visibleFiles.length === 0 ? (
            <div
              role="status"
              style={{
                textAlign: "center",
                padding: 32,
                color: "var(--text-tertiary, #666)",
                fontSize: 13,
              }}
            >
              {emptyMessage}
            </div>
          ) : (
            visibleFiles.map((file) =>
              supportsArtifactIndex && isLibraryArtifactFile(file) ? (
                <LibraryArtifactRow
                  key={file.id}
                  file={file}
                  destinationName={destinationName}
                  onPreview={handleFileClick}
                  onOpenSourceTask={onOpenSourceTask}
                  onUseArtifact={onUseArtifact}
                />
              ) : (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => handleFileClick(file)}
                  aria-label={t(file.isDirectory ? "fileHub.openFolder" : "fileHub.openFile", {
                    name: file.name,
                  })}
                  title={
                    file.isDirectory ? t("fileHub.openFolder", { name: file.name }) : undefined
                  }
                  style={{
                    ...desktopFileRowStyle,
                    width: "100%",
                    border: "none",
                    background: "transparent",
                    color: "inherit",
                    font: "inherit",
                    textAlign: "left",
                  }}
                  onMouseEnter={highlightDesktopRow}
                  onMouseLeave={clearDesktopRowHighlight}
                >
                  {getFileIcon(file.mimeType, file.isDirectory)}

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={desktopFileNameStyle}>{file.name}</div>
                    <div style={{ fontSize: 11, color: "var(--text-tertiary, #666)" }}>
                      {file.source !== "local" && (
                        <span style={{ marginRight: 8 }}>{sourceLabel(file.source, t)}</span>
                      )}
                      {file.isDirectory ? t("fileHub.folder") : formatSize(file.size)}
                    </div>
                  </div>

                  <div style={{ fontSize: 11, color: "var(--text-tertiary, #666)", flexShrink: 0 }}>
                    {formatDate(file.modifiedAt, language)}
                  </div>
                </button>
              ),
            )
          ))}
      </div>
      {viewerTarget && (
        <DocumentAwareFileModal
          key={previewArtifact?.id ?? viewerTarget.filePath}
          filePath={viewerTarget.filePath}
          artifactId={previewArtifact?.metadata.artifactId}
          workspacePath={viewerTarget.workspacePath}
          initialFileActions={
            previewArtifact
              ? (showingOriginal) => (
                  <div className="library-output-preview-tools">
                    <span title={previewArtifact.path}>
                      {showingOriginal
                        ? t("fileHub.preview.currentFile")
                        : t("fileHub.preview.originalOutput")}{" "}
                      · {previewArtifact.name} ·{" "}
                      {previewArtifact.metadata.taskTitle || previewArtifact.metadata.taskId}
                    </span>
                    <LibraryArtifactControls
                      file={previewArtifact}
                      destinationName={destinationName}
                      onOpenSourceTask={onOpenSourceTask}
                      onUseArtifact={onUseArtifact}
                      showReuse={showingOriginal}
                    />
                  </div>
                )
              : undefined
          }
          onClose={() => setViewerTarget(null)}
        />
      )}
    </div>
  );
}

const desktopFileRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 16px",
  cursor: "pointer",
  borderBottom: "1px solid var(--border-color, #1a1a1a)",
};
const desktopFileNameStyle: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-primary, #e5e5e5)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

function highlightDesktopRow(event: React.MouseEvent<HTMLElement>) {
  event.currentTarget.style.background = "var(--surface-secondary, #1a1a1a)";
}

function clearDesktopRowHighlight(event: React.MouseEvent<HTMLElement>) {
  event.currentTarget.style.background = "transparent";
}

type BrowserPreview = { name: string; mimeType: string; blob: Blob };

function BrowserFileHub({ workspaceId }: { workspaceId?: string }) {
  const browserWorkspaceId =
    workspaceId ||
    (typeof window !== "undefined" ? window.coworkBrowserHostInfo?.activeWorkspaceId : null) ||
    "";
  const adapter = useMemo(() => {
    const api = (window as unknown as { electronAPI: BrowserFileHubApi }).electronAPI;
    return createBrowserFileHubAdapter(api);
  }, []);
  const canReadWorkspaceFiles = hasHostMethod("listBrowserWorkspaceFiles");
  const canReadArtifacts = hasHostMethod("listBrowserTaskArtifacts");
  const { t, language } = useTranslation();
  const [activeSource, setActiveSource] = useState<"local" | "artifacts">("local");
  const [currentPath, setCurrentPath] = useState("");
  const [files, setFiles] = useState<FileHubEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [recentFiles, setRecentFiles] = useState<FileHubEntry[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<HubError | null>(null);
  const [preview, setPreview] = useState<BrowserPreview | null>(null);
  const [previewError, setPreviewError] = useState<HubError | null>(null);
  const [workspaceName, setWorkspaceName] = useState("");
  const loadRequestRef = useRef<AbortController | null>(null);
  const previewRequestSeqRef = useRef(0);
  const workspaceIdRef = useRef(browserWorkspaceId);
  workspaceIdRef.current = browserWorkspaceId;

  const closePreview = useCallback(() => {
    previewRequestSeqRef.current += 1;
    setPreview(null);
    setPreviewError(null);
  }, []);

  const loadFiles = useCallback(
    async (signal: AbortSignal) => {
      if (!browserWorkspaceId) {
        setFiles([]);
        setError({ key: "fileHub.browser.chooseWorkspace" });
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      setTruncated(false);
      try {
        const workspace = await adapter.resolveWorkspace(browserWorkspaceId);
        if (signal.aborted) return;
        let result: { entries: FileHubEntry[]; truncated: boolean };
        if (activeSource === "artifacts") {
          result = await adapter.listWorkspaceArtifacts(browserWorkspaceId, signal);
          if (searchQuery.trim()) {
            const normalized = searchQuery.trim().toLocaleLowerCase();
            result = {
              ...result,
              entries: result.entries.filter((entry) =>
                entry.name.toLocaleLowerCase().includes(normalized),
              ),
            };
          }
        } else if (searchQuery.trim()) {
          result = await adapter.searchWorkspaceFiles(
            browserWorkspaceId,
            searchQuery,
            currentPath,
            signal,
          );
        } else {
          result = await adapter.listWorkspaceDirectory(browserWorkspaceId, currentPath);
        }
        if (signal.aborted) return;
        setWorkspaceName(workspace.name);
        setFiles(result.entries);
        setTruncated(result.truncated);
      } catch (loadError) {
        if (signal.aborted) return;
        setFiles([]);
        setError({
          key: "fileHub.browser.loadFailed",
          message: loadError instanceof Error ? loadError.message : undefined,
        });
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [adapter, activeSource, browserWorkspaceId, currentPath, searchQuery],
  );

  useEffect(() => {
    closePreview();
    setCurrentPath("");
    setShowRecent(false);
    setRecentFiles([]);
  }, [browserWorkspaceId, closePreview]);

  useEffect(() => {
    if (showRecent) return;
    const request = new AbortController();
    loadRequestRef.current = request;
    void loadFiles(request.signal);
    return () => request.abort();
  }, [loadFiles, showRecent]);

  const remember = (entry: FileHubEntry) => {
    setRecentFiles((previous) =>
      [entry, ...previous.filter((item) => item.id !== entry.id)].slice(0, 10),
    );
  };

  const downloadEntry = async (entry: FileHubEntry) => {
    try {
      let blob: Blob;
      let fileName = entry.name;
      if (entry.source === "artifacts") {
        const result = await adapter.downloadArtifact(
          String(entry.metadata?.artifactId || entry.path),
        );
        blob = result.blob;
        fileName = result.fileName || entry.name;
      } else {
        blob = await adapter.downloadWorkspaceFile(browserWorkspaceId, entry.path);
      }
      triggerBlobDownload(blob, fileName);
      remember(entry);
    } catch (downloadFailure) {
      setError({
        key: "fileHub.browser.downloadFailed",
        message: downloadFailure instanceof Error ? downloadFailure.message : undefined,
      });
    }
  };

  const browseDirectory = (path: string) => {
    if (path !== currentPath || searchQuery || showRecent) closePreview();
    setCurrentPath(path);
    setSearchQuery("");
    setShowRecent(false);
  };

  const openEntry = async (entry: FileHubEntry) => {
    if (entry.isDirectory) {
      browseDirectory(entry.path);
      return;
    }
    setPreviewError(null);
    setPreview(null);
    setError(null);
    const requestId = ++previewRequestSeqRef.current;
    const selectedWorkspaceId = browserWorkspaceId;
    try {
      let result: { blob: Blob; fileName?: string };
      if (entry.source === "artifacts") {
        const downloaded = await adapter.downloadArtifact(
          String(entry.metadata?.artifactId || entry.path),
        );
        result = { blob: downloaded.blob, fileName: downloaded.fileName };
      } else {
        result = { blob: await adapter.downloadWorkspaceFile(browserWorkspaceId, entry.path) };
      }
      if (
        requestId !== previewRequestSeqRef.current ||
        selectedWorkspaceId !== workspaceIdRef.current
      ) {
        return;
      }
      const mimeType = safePreviewType(
        result.blob.type || entry.mimeType,
        result.fileName || entry.name,
      );
      setPreview({ name: result.fileName || entry.name, mimeType, blob: result.blob });
      remember(entry);
    } catch (openFailure) {
      if (
        requestId !== previewRequestSeqRef.current ||
        selectedWorkspaceId !== workspaceIdRef.current
      ) {
        return;
      }
      setError({
        key: "fileHub.browser.openFailed",
        message: openFailure instanceof Error ? openFailure.message : undefined,
      });
    }
  };

  const pathParts = currentPath ? currentPath.split("/") : [];
  const visibleFiles = showRecent ? recentFiles : files;
  const unavailableCloudSources = t("fileHub.browser.cloudUnavailable");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 320 }}>
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-color, #333)" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "6px 10px",
            borderRadius: 6,
            border: "1px solid var(--border-color, #333)",
            background: "var(--surface-secondary, #1a1a1a)",
          }}
        >
          <Search size={14} style={{ color: "var(--text-tertiary, #666)", flexShrink: 0 }} />
          <input
            aria-label={t("fileHub.browser.searchFilesAria")}
            value={searchQuery}
            onChange={(event) => {
              closePreview();
              setSearchQuery(event.target.value);
              if (event.target.value.trim()) setShowRecent(false);
            }}
            placeholder={
              activeSource === "artifacts"
                ? t("fileHub.browser.searchArtifactsPlaceholder")
                : t("fileHub.browser.searchFilesPlaceholder")
            }
            style={{
              flex: 1,
              border: "none",
              background: "none",
              color: "var(--text-primary, #e5e5e5)",
              fontSize: 13,
              outline: "none",
            }}
          />
          {searchQuery && (
            <button
              aria-label={t("fileHub.browser.clearSearch")}
              onClick={() => {
                closePreview();
                setSearchQuery("");
              }}
              style={smallIconButton}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "8px 16px",
          borderBottom: "1px solid var(--border-color, #333)",
          overflowX: "auto",
        }}
      >
        <button
          onClick={() => {
            closePreview();
            loadRequestRef.current?.abort();
            setLoading(false);
            setTruncated(false);
            setError(null);
            setSearchQuery("");
            setShowRecent((value) => !value);
          }}
          style={tabStyle(showRecent)}
        >
          <Clock size={12} /> {t("fileHub.recent")}
        </button>
        <button
          onClick={() => {
            if (activeSource !== "local" || showRecent) closePreview();
            setActiveSource("local");
            setShowRecent(false);
          }}
          disabled={!canReadWorkspaceFiles}
          title={!canReadWorkspaceFiles ? t("fileHub.browser.workspaceUnavailable") : undefined}
          style={tabStyle(activeSource === "local" && !showRecent)}
        >
          <HardDrive size={12} /> {t("fileHub.scope.workspace")}
        </button>
        <button
          onClick={() => {
            if (activeSource !== "artifacts" || showRecent) closePreview();
            setActiveSource("artifacts");
            setShowRecent(false);
          }}
          disabled={!canReadArtifacts}
          title={!canReadArtifacts ? t("fileHub.browser.artifactsUnavailable") : undefined}
          style={tabStyle(activeSource === "artifacts" && !showRecent)}
        >
          <Archive size={12} /> {t("fileHub.browser.taskArtifacts")}
        </button>
        <span
          title={unavailableCloudSources}
          style={{
            marginLeft: "auto",
            color: "var(--text-tertiary, #777)",
            fontSize: 11,
            whiteSpace: "nowrap",
          }}
        >
          <Cloud size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
          {t("fileHub.browser.cloudUnavailableShort")}
        </span>
      </div>

      {!showRecent && activeSource === "local" && (
        <nav
          aria-label={t("fileHub.browser.folderNav")}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            padding: "7px 16px",
            borderBottom: "1px solid var(--border-color, #252525)",
            overflowX: "auto",
            fontSize: 12,
          }}
        >
          <button onClick={() => browseDirectory("")} style={breadcrumbButton}>
            {workspaceName || t("fileHub.scope.workspace")}
          </button>
          {pathParts.map((part, index) => {
            const path = pathParts.slice(0, index + 1).join("/");
            return (
              <React.Fragment key={path}>
                <ChevronRight size={12} />
                <button onClick={() => browseDirectory(path)} style={breadcrumbButton}>
                  {part}
                </button>
              </React.Fragment>
            );
          })}
        </nav>
      )}

      {error && (
        <div
          role="alert"
          style={{ padding: "10px 16px", color: "var(--error-color, #f87171)", fontSize: 12 }}
        >
          {error.message || t(error.key)}
        </div>
      )}
      {truncated && (
        <div
          role="status"
          style={{ padding: "6px 16px", color: "var(--text-tertiary, #999)", fontSize: 11 }}
        >
          {t("fileHub.browser.truncated")}
        </div>
      )}
      <div style={{ flex: 1, overflowY: "auto", padding: "8px 0" }}>
        {loading ? (
          <div role="status" style={emptyStateStyle}>
            {activeSource === "artifacts"
              ? t("fileHub.browser.loadingArtifacts")
              : t("fileHub.browser.loadingFiles")}
          </div>
        ) : visibleFiles.length === 0 ? (
          <div style={emptyStateStyle}>
            {error
              ? ""
              : showRecent
                ? t("fileHub.browser.recentEmpty")
                : searchQuery
                  ? t("fileHub.browser.noSearchMatch")
                  : activeSource === "artifacts"
                    ? t("fileHub.browser.noArtifacts")
                    : t("fileHub.browser.folderEmpty")}
          </div>
        ) : (
          visibleFiles.map((entry) => (
            <div key={entry.id} style={fileRowStyle}>
              <button
                onClick={() => void openEntry(entry)}
                style={fileOpenButton}
                title={
                  entry.isDirectory
                    ? t("fileHub.openFolder", { name: entry.name })
                    : t("fileHub.previewAria", { name: entry.name })
                }
              >
                {getFileIcon(entry.mimeType, entry.isDirectory)}
                <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                  <span style={fileNameStyle}>{entry.name}</span>
                  <span style={fileMetaStyle}>
                    {entry.source === "artifacts" ? t("fileHub.browser.artifactMeta") : ""}
                    {entry.isDirectory ? t("fileHub.folder") : formatSize(entry.size)}
                  </span>
                </span>
                {entry.modifiedAt && (
                  <span style={dateStyle}>{formatDate(entry.modifiedAt, language)}</span>
                )}
              </button>
              {!entry.isDirectory && (
                <button
                  aria-label={t("fileHub.browser.downloadAria", { name: entry.name })}
                  title={t("fileHub.browser.download")}
                  onClick={() => void downloadEntry(entry)}
                  style={smallIconButton}
                >
                  <Download size={14} />
                </button>
              )}
            </div>
          ))
        )}
      </div>
      {preview && (
        <BrowserFilePreview
          preview={preview}
          error={previewError}
          onError={setPreviewError}
          onClose={closePreview}
        />
      )}
    </div>
  );
}

function BrowserFilePreview({
  preview,
  error,
  onError,
  onClose,
}: {
  preview: BrowserPreview;
  error: HubError | null;
  onError: (error: HubError) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [objectUrl, setObjectUrl] = useState("");
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(preview.blob);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview.blob]);
  useEffect(() => {
    if (
      preview.mimeType.startsWith("text/") ||
      preview.mimeType === "application/json" ||
      preview.mimeType === "application/typescript"
    ) {
      preview.blob
        .text()
        .then(setText)
        .catch(() => onError({ key: "fileHub.browser.previewFailed" }));
    } else setText(null);
  }, [onError, preview]);

  return (
    <div style={modalBackdropStyle}>
      <ModalDialog
        aria-label={t("fileHub.previewAria", { name: preview.name })}
        style={modalStyle}
        onClose={onClose}
      >
        <header style={modalHeaderStyle}>
          <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {preview.name}
          </strong>
          <button
            aria-label={t("fileHub.browser.closePreview")}
            onClick={onClose}
            style={smallIconButton}
          >
            <X size={16} />
          </button>
        </header>
        <div
          style={{
            flex: 1,
            overflow: "auto",
            minHeight: 0,
            background: "var(--color-bg-secondary, #242428)",
            color: "var(--color-text-primary, #f8fafc)",
          }}
        >
          {error ? (
            <div role="alert" style={emptyStateStyle}>
              {error.message || t(error.key)}
            </div>
          ) : !objectUrl ? (
            <div role="status" style={emptyStateStyle}>
              {t("fileHub.browser.preparing")}
            </div>
          ) : text !== null ? (
            <pre
              style={{
                margin: 0,
                padding: 16,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                color: "var(--color-text-primary, #f8fafc)",
                fontSize: 12,
              }}
            >
              {text}
            </pre>
          ) : preview.mimeType.startsWith("image/") && preview.mimeType !== "image/svg+xml" ? (
            <img
              src={objectUrl}
              alt={preview.name}
              style={{
                display: "block",
                maxWidth: "100%",
                maxHeight: "100%",
                margin: "auto",
                objectFit: "contain",
              }}
              onError={() => onError({ key: "fileHub.browser.imageFailed" })}
            />
          ) : preview.mimeType === "application/pdf" ? (
            <iframe
              title={t("fileHub.browser.pdfPreviewTitle", { name: preview.name })}
              src={objectUrl}
              sandbox=""
              style={{ border: 0, width: "100%", height: "100%", minHeight: 420 }}
            />
          ) : (
            <div style={emptyStateStyle}>{t("fileHub.browser.noPreviewType")}</div>
          )}
        </div>
        <footer style={modalFooterStyle}>
          <button
            onClick={() => triggerBlobDownload(preview.blob, preview.name)}
            style={downloadButtonStyle}
          >
            <Download size={14} /> {t("fileHub.browser.download")}
          </button>
        </footer>
      </ModalDialog>
    </div>
  );
}

function safePreviewType(type: string, name: string): string {
  const normalized = type.split(";")[0]?.trim().toLowerCase() || "";
  const allowed = new Set([
    "application/json",
    "application/pdf",
    "application/typescript",
    "image/bmp",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/csv",
    "text/markdown",
    "text/plain",
  ]);
  if (allowed.has(normalized)) return normalized;
  const extension = name.slice(name.lastIndexOf(".")).toLowerCase();
  if ([".txt", ".md", ".csv", ".json", ".ts", ".tsx", ".js", ".jsx", ".py"].includes(extension)) {
    return extension === ".json"
      ? "application/json"
      : extension === ".csv"
        ? "text/csv"
        : extension === ".md"
          ? "text/markdown"
          : extension === ".ts" ||
              extension === ".tsx" ||
              extension === ".js" ||
              extension === ".jsx" ||
              extension === ".py"
            ? "application/typescript"
            : "text/plain";
  }
  return "application/octet-stream";
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  triggerBrowserBlobDownload(blob, fileName);
}

const tabStyle = (active: boolean): React.CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 4,
  padding: "4px 10px",
  borderRadius: 4,
  border: "none",
  background: active ? "var(--accent-bg, #2563eb22)" : "none",
  color: active ? "var(--accent-color, #60a5fa)" : "var(--text-secondary, #999)",
  cursor: "pointer",
  fontSize: 12,
  whiteSpace: "nowrap",
});
const smallIconButton: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid var(--border-color, #444)",
  borderRadius: 4,
  color: "var(--text-secondary, #aaa)",
  background: "transparent",
  padding: 5,
  cursor: "pointer",
};
const breadcrumbButton: React.CSSProperties = {
  border: 0,
  padding: 2,
  background: "transparent",
  color: "var(--text-secondary, #aaa)",
  cursor: "pointer",
  fontSize: 12,
  whiteSpace: "nowrap",
};
const emptyStateStyle: React.CSSProperties = {
  textAlign: "center",
  padding: 32,
  color: "var(--text-tertiary, #777)",
  fontSize: 13,
};
const fileRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "4px 16px",
  borderBottom: "1px solid var(--border-color, #1a1a1a)",
};
const fileOpenButton: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flex: 1,
  minWidth: 0,
  border: 0,
  background: "transparent",
  color: "inherit",
  padding: "4px 0",
  cursor: "pointer",
};
const fileNameStyle: React.CSSProperties = {
  display: "block",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: "var(--text-primary, #e5e5e5)",
  fontSize: 13,
};
const fileMetaStyle: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  color: "var(--text-tertiary, #777)",
  fontSize: 11,
};
const dateStyle: React.CSSProperties = {
  flexShrink: 0,
  color: "var(--text-tertiary, #777)",
  fontSize: 11,
  padding: "0 8px",
};
const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  background: "rgba(0,0,0,.62)",
};
const modalStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  width: "min(960px, 96vw)",
  height: "min(720px, 90vh)",
  border: "1px solid var(--color-border, #444)",
  borderRadius: 10,
  overflow: "hidden",
  background: "var(--color-bg-elevated, #202024)",
  color: "var(--color-text-primary, #f8fafc)",
  boxShadow: "0 16px 48px rgba(0,0,0,.45)",
};
const modalHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  padding: "10px 14px",
  color: "var(--color-text-primary, #f8fafc)",
  borderBottom: "1px solid var(--color-border, #333)",
};
const modalFooterStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  padding: 10,
  borderTop: "1px solid var(--color-border, #333)",
};
const downloadButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 10px",
  border: "1px solid var(--color-border, #555)",
  borderRadius: 5,
  color: "var(--color-text-primary, #f8fafc)",
  background: "transparent",
  cursor: "pointer",
  fontSize: 12,
};
