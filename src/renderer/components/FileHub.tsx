import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { ChevronRight, Download, FolderOpen, Search, Shapes, X } from "lucide-react";
import { isTempWorkspaceId, type Task } from "../../shared/types";
import { sessionSourceLabels } from "../utils/session-source-labels";
import { libraryPosition, mayRestoreFocus, type PaneNavigation } from "../hooks/usePaneNavigation";
import { LIBRARY_KINDS, libraryKindOf, type LibraryKind } from "../../shared/library-kinds";
import type { FileHubSource, LibraryArtifactFile, UnifiedFile } from "../../shared/file-hub";
import { hasHostMethod } from "../host/browser-capabilities";
import { triggerBrowserBlobDownload } from "../host/browser-download";
import { DocumentAwareFileModal } from "./DocumentAwareFileModal";
import { ModalDialog } from "./ModalDialog";
import { formatSize, formatDate } from "./file-hub-format";
import { LaunchMenu } from "./MainContent/LaunchMenu";
import { neighborOf } from "./library/library-keys";
import { isResult } from "./library/library-runs";
import { LibraryThumb, useLibraryThumbnail } from "./library/LibraryThumb";
import { TruncatedText } from "./TruncatedText";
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
import "./file-hub.css";

/** What sessions made comes first; the project folder is one step away. */
const SOURCE_TABS = [
  { key: "artifacts", label: "Created" },
  { key: "local", label: "Project files" },
] as const;

const CONNECTED_TABS = [
  { key: "google_drive", label: "Drive" },
  { key: "onedrive", label: "OneDrive" },
  { key: "dropbox", label: "Dropbox" },
] as const;

const ALL_PROJECTS = "all";
const ALL_KINDS = "all";

const KIND_NAMES: Record<LibraryKind, string> = {
  video: "Videos",
  picture: "Pictures",
  audio: "Audio",
  document: "Documents",
  other: "Other files",
};

const SOURCE_NAMES: Record<FileHubSource, string> = {
  local: "Project files",
  artifacts: "Created",
  google_drive: "Drive",
  onedrive: "OneDrive",
  dropbox: "Dropbox",
  box: "Box",
  sharepoint: "SharePoint",
};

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

/** A created file is in its project folder too. Lists it once, as the one that names its session. */
export function withoutRepeats(files: UnifiedFile[]): UnifiedFile[] {
  const created = files.filter((file) => file.source === "artifacts");
  const paths = new Set(created.map((file) => file.path));
  return [
    ...created,
    ...files.filter(
      (file) => file.source !== "artifacts" && !(file.source === "local" && paths.has(file.path)),
    ),
  ];
}

/** A file or folder that no session is known to have made: a project file, or one opened before. */
function LibraryPlainFile({
  file,
  layout,
  onOpen,
}: {
  file: UnifiedFile;
  layout: "card" | "line";
  onOpen: (file: UnifiedFile) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const thumbnail = useLibraryThumbnail(file, ref);
  return (
    <button
      ref={ref}
      data-library-row={file.id}
      data-library-control="preview"
      className={`library-${layout}`}
      type="button"
      onClick={() => onOpen(file)}
      aria-label={`${file.isDirectory ? "Open folder" : "Open file"} ${file.name}`}
      title={file.path}
    >
      <LibraryThumb file={file} thumbnail={thumbnail} small={layout === "line"} />
      <span className="library-text">
        <TruncatedText className="library-name" text={file.name} mode="middle" title={null} />
        <span className="library-detail">
          {file.source !== "local" && <span>{SOURCE_NAMES[file.source]}</span>}
          {!file.isDirectory && <span>{formatSize(file.size)}</span>}
          <span>{formatDate(file.modifiedAt)}</span>
        </span>
      </span>
    </button>
  );
}

export interface FileHubProps extends LibraryArtifactActions {
  workspaceId?: string;
  workspaceName?: string;
  paneNavigation?: PaneNavigation;
  tasks?: readonly Task[];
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
  paneNavigation,
  tasks,
  onOpenSourceTask,
  onUseArtifact,
}: FileHubProps) {
  const [saved] = useState(() => libraryPosition(paneNavigation, selectedWorkspaceId));
  const [activeSource, setActiveSource] = useState<FileHubSource>(saved?.source ?? "artifacts");
  const [project, setProject] = useState(saved?.project);
  const [projects, setProjects] = useState<{ id: string; name: string; path: string }[]>([]);
  // With no folder chosen the app sits in a scratch workspace; list the default project instead.
  const openWorkspaceId = isTempWorkspaceId(selectedWorkspaceId) ? undefined : selectedWorkspaceId;
  const workspaceId = project?.id ?? openWorkspaceId;
  const [searchQuery, setSearchQuery] = useState(saved?.query ?? "");
  const [kind, setKind] = useState(saved?.kind);
  const [recentFiles, setRecentFiles] = useState<UnifiedFile[]>([]);
  const [showRecent, setShowRecent] = useState(saved?.recent ?? false);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sourceLabels = useMemo(
    () =>
      sessionSourceLabels((tasks ?? []).map((task) => ({ id: task.id, title: task.title, task }))),
    [tasks],
  );
  const [availableSources, setAvailableSources] = useState<FileHubSource[]>(["local", "artifacts"]);
  const [viewerTarget, setViewerTarget] = useState<{
    filePath: string;
    workspacePath?: string;
    artifact?: LibraryArtifactFile;
  } | null>(null);
  // Local folders opened below the workspace root, outermost first; empty at the root.
  const [folderTrail, setFolderTrail] = useState<UnifiedFile[]>(saved?.folders ?? []);
  const workspaceRoots = projects.map((entry) => entry.path).filter(Boolean);
  // Root of the selected workspace as the main process resolved it for the Local listing.
  const [listedRoot, setListedRoot] = useState<string | null>(null);
  const currentFolder = folderTrail[folderTrail.length - 1];
  const currentFolderPath = currentFolder?.path;
  const query = searchQuery.trim();
  const artifactTab = !showRecent && activeSource === "artifacts";
  const supportsArtifactIndex =
    typeof window !== "undefined" && typeof window.electronAPI?.listLibraryArtifacts === "function";
  const showingArtifactIndex = artifactTab && supportsArtifactIndex;
  const selectedSource = showRecent || (query && !artifactTab) ? null : activeSource;
  const destinationName = !selectedWorkspaceId
    ? undefined
    : openWorkspaceId
      ? workspaceName || "the open project"
      : "";
  const browsingFolders = selectedSource === "local";
  const searchingAll = !!query && !artifactTab;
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
  const previousWorkspace = useRef(workspaceId);
  useEffect(() => {
    if (previousWorkspace.current === workspaceId) return;
    previousWorkspace.current = workspaceId;
    setFolderTrail([]);
    setListedRoot(null);
  }, [workspaceId]);

  useLayoutEffect(() => {
    if (!paneNavigation) return;
    const previous = paneNavigation.library;
    const sameList =
      previous &&
      previous.source === activeSource &&
      previous.project?.id === project?.id &&
      previous.query === searchQuery &&
      previous.kind === kind &&
      previous.recent === showRecent &&
      previous.folders.at(-1)?.id === folderTrail.at(-1)?.id;
    paneNavigation.library = {
      workspaceId: selectedWorkspaceId,
      source: activeSource,
      project,
      query: searchQuery,
      kind,
      recent: showRecent,
      folders: folderTrail,
      output: sameList ? previous.output : undefined,
    };
  }, [
    paneNavigation,
    selectedWorkspaceId,
    activeSource,
    project,
    searchQuery,
    kind,
    showRecent,
    folderTrail,
  ]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const target = saved?.output;
    if (!target || !list) {
      if (paneNavigation && mayRestoreFocus()) searchRef.current?.focus();
      return;
    }
    const observer = new MutationObserver(restore);
    function restore() {
      if (!mayRestoreFocus() || paneNavigation?.library?.output !== target) {
        observer.disconnect();
        return;
      }
      // The heading of a run carries the id of its first file, whose session it names.
      const rows = Array.from(
        list?.querySelectorAll<HTMLElement>("[data-library-row]") ?? [],
      ).filter((node) => node.dataset.libraryRow === target?.id);
      const row = rows.at(-1);
      if (!row) return;
      const control = rows
        .flatMap((node) =>
          Array.from(node.querySelectorAll<HTMLButtonElement>("[data-library-control]")),
        )
        .find((button) => button.dataset.libraryControl === target?.control);
      observer.disconnect();
      (control ?? row.querySelector<HTMLButtonElement>("button") ?? row).focus();
    }
    observer.observe(list, { subtree: true, childList: true });
    restore();
    return () => observer.disconnect();
  }, [paneNavigation, saved]);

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
    })();
    (async () => {
      try {
        const workspaces = await window.electronAPI.listWorkspaces();
        setProjects((workspaces || []).map(({ id, name, path }) => ({ id, name, path })));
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
  const listedFiles = showRecent
    ? recentFiles
    : searchingAll
      ? withoutRepeats(currentListing?.files ?? [])
      : (currentListing?.files ?? []);
  // Folders stay, as the way to more files.
  const visibleFiles = kind
    ? listedFiles.filter((file) => file.isDirectory || libraryKindOf(file.name) === kind)
    : listedFiles;
  let emptyMessage = browsingFolders && currentFolder ? "This folder is empty" : "No files found";
  if (!showRecent) {
    if (!currentListing) emptyMessage = "Loading files…";
    else if (currentListing.failed) emptyMessage = "Files could not be loaded.";
    else if (query) emptyMessage = `No files match “${query}”`;
  } else emptyMessage = "Files you open in the Library are listed here.";
  if (kind && listedFiles.length) emptyMessage = `No ${KIND_NAMES[kind].toLowerCase()} here`;
  // Known by its id, or by its folder when the main process chose the default project.
  const listedProject = projects.find((entry) =>
    workspaceId ? entry.id === workspaceId : entry.path === listedRoot,
  );
  const rootName = listedProject?.name || lastPathSegment(listedRoot ?? "") || "Project folder";
  const connected = CONNECTED_TABS.filter((tab) => availableSources.includes(tab.key));

  const showSource = (source: FileHubSource) => {
    setActiveSource(source);
    if (source !== "artifacts") setSearchQuery("");
    setShowRecent(false);
    setFolderTrail([]);
  };
  // The button that asks for this goes away with the list, so the search field takes the focus.
  const searchEverywhere = () => {
    setActiveSource("local");
    searchRef.current?.focus();
  };

  const projectChoices = projects.map(({ id, name }) => ({ value: id, label: name }));
  const chooseProject = (id: string) => {
    const chosen = projects.find((entry) => entry.id === id);
    setProject(chosen && { id: chosen.id, name: chosen.name });
    setFolderTrail([]);
  };

  const item = (file: UnifiedFile, layout: "card" | "line") =>
    supportsArtifactIndex && isLibraryArtifactFile(file) ? (
      <LibraryArtifactRow
        key={file.id}
        sourceLabels={sourceLabels}
        file={file}
        layout={layout}
        // Only the created files stand under a day.
        time={formatDate(file.modifiedAt)}
        destinationName={destinationName}
        onPreview={handleFileClick}
        onOpenSourceTask={onOpenSourceTask}
        onUseArtifact={onUseArtifact}
      />
    ) : (
      <LibraryPlainFile key={file.id} file={file} layout={layout} onOpen={handleFileClick} />
    );
  // What was opened last stays in that order. Elsewhere code and notes are small, below the rest.
  const cards = visibleFiles.filter((file) => showRecent || isResult(file));
  const folders = visibleFiles.filter((file) => file.isDirectory);
  const lines = visibleFiles.filter((file) => !file.isDirectory && !cards.includes(file));

  return (
    <div className="file-hub">
      <div className="file-hub-toolbar">
        <div className="file-hub-tabs" role="group" aria-label="Files to show">
          {SOURCE_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className="file-hub-tab"
              aria-pressed={selectedSource === tab.key}
              onClick={() => showSource(tab.key)}
            >
              {tab.label}
            </button>
          ))}
          <button
            type="button"
            className="file-hub-tab"
            aria-pressed={showRecent}
            onClick={() => {
              setSearchQuery("");
              setShowRecent(true);
            }}
          >
            Recently opened
          </button>
          {connected.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className="file-hub-tab"
              aria-pressed={selectedSource === tab.key}
              onClick={() => showSource(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="file-hub-filters">
          <LaunchMenu
            name="Kind of file"
            label={kind ? KIND_NAMES[kind] : "All files"}
            icon={Shapes}
            groups={[
              {
                value: kind ?? ALL_KINDS,
                choices: [
                  { value: ALL_KINDS, label: "All files" },
                  ...LIBRARY_KINDS.map((value) => ({ value, label: KIND_NAMES[value] })),
                ],
                onSelect: (value) => setKind(LIBRARY_KINDS.find((entry) => entry === value)),
              },
            ]}
          />
          {projects.length > 1 && showingArtifactIndex && (
            <LaunchMenu
              name="Project"
              label={project?.name ?? "All projects"}
              icon={FolderOpen}
              groups={[
                {
                  value: project?.id ?? ALL_PROJECTS,
                  choices: [{ value: ALL_PROJECTS, label: "All projects" }, ...projectChoices],
                  onSelect: chooseProject,
                },
              ]}
            />
          )}
          {projects.length > 1 && (browsingFolders || searchingAll) && (
            <LaunchMenu
              name="Project"
              label={rootName}
              icon={FolderOpen}
              groups={[
                {
                  value: listedProject?.id ?? "",
                  choices: projectChoices,
                  onSelect: chooseProject,
                },
              ]}
            />
          )}
          <div className="file-hub-search">
            <Search size={14} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              aria-keyshortcuts="ArrowDown"
              title="Press ↓ to browse results"
              onKeyDown={(event) => {
                if (
                  event.key !== "ArrowDown" ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return;
                const first = listRef.current?.querySelector<HTMLButtonElement>(
                  '[data-library-control="preview"]',
                );
                if (first) {
                  event.preventDefault();
                  first.focus();
                }
              }}
              aria-label={artifactTab ? "Search created files" : "Search all files"}
              // The selected tab says which files; the longer name is cut in the smallest window.
              placeholder={artifactTab ? "Search files" : "Search all files"}
              maxLength={1000}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (showRecent && e.target.value.trim()) {
                  if (activeSource === "artifacts") setActiveSource("local");
                  setShowRecent(false);
                }
              }}
            />
          </div>
        </div>
      </div>

      <div
        ref={listRef}
        className="file-hub-list"
        onFocusCapture={(event) => {
          const button = (event.target as Element).closest<HTMLElement>("[data-library-control]");
          const row = button?.closest<HTMLElement>("[data-library-row]");
          if (
            !row?.dataset.libraryRow ||
            !button?.dataset.libraryControl ||
            !paneNavigation?.library
          )
            return;
          paneNavigation.library.output = {
            id: row.dataset.libraryRow,
            control: button.dataset.libraryControl,
            index: [
              ...new Set(
                Array.from(
                  event.currentTarget.querySelectorAll<HTMLElement>("[data-library-row]"),
                  (node) => node.dataset.libraryRow,
                ),
              ),
            ].indexOf(row.dataset.libraryRow),
          };
        }}
        onKeyDown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Escape"].includes(event.key)
          )
            return;
          const row = (event.target as Element).closest<HTMLElement>("[data-library-row]");
          if (!row) return;
          event.preventDefault();
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('[data-library-control="preview"]'),
          );
          // From the heading of a run, its first file is the next one.
          const from = controls.findIndex(
            (control) =>
              control.closest<HTMLElement>("[data-library-row]")?.dataset.libraryRow ===
              row.dataset.libraryRow,
          );
          const next =
            event.key === "Escape"
              ? -1
              : neighborOf(
                  controls.map((control) =>
                    (control.closest("[data-library-row]") ?? control).getBoundingClientRect(),
                  ),
                  from,
                  event.key,
                );
          if (event.key === "Escape" || (event.key === "ArrowUp" && next < 0))
            searchRef.current?.focus();
          else controls[next]?.focus();
        }}
      >
        {artifactTab && !supportsArtifactIndex && (
          <p className="file-hub-note">
            Shows the 50 newest files. Search looks through the 200 newest.
          </p>
        )}
        {showingArtifactIndex && (
          <LibraryArtifactList
            sourceLabels={sourceLabels}
            returnTo={
              paneNavigation?.library?.query === searchQuery
                ? paneNavigation.library.output
                : undefined
            }
            key={JSON.stringify([project?.id, query, kind])}
            workspaceId={project?.id}
            query={query}
            kind={kind}
            destinationName={destinationName}
            onPreview={handleFileClick}
            onOpenSourceTask={onOpenSourceTask}
            onUseArtifact={onUseArtifact}
            empty={
              kind ? (
                <div className="library-empty" role="status">
                  <strong>
                    {`No ${KIND_NAMES[kind].toLowerCase()}`}
                    {project ? ` from ${project.name}` : ""}
                    {query ? ` called “${query}”` : ""}
                  </strong>
                  <button
                    type="button"
                    className="library-quiet-button"
                    onClick={() => setKind(undefined)}
                  >
                    Show all files
                  </button>
                </div>
              ) : query ? (
                <div className="library-empty" role="status">
                  <strong>No created file is called “{query}”</strong>
                  <p>
                    It may be in the project folder
                    {connected.length ? " or a connected source" : ""}.
                  </p>
                  <button type="button" className="library-quiet-button" onClick={searchEverywhere}>
                    Search all files
                  </button>
                </div>
              ) : (
                <div className="library-empty" role="status">
                  <strong>
                    {project
                      ? `Nothing saved from ${project.name} yet`
                      : "What your sessions make shows up here"}
                  </strong>
                  <p>
                    Documents, spreadsheets, slides, pictures and videos are listed with the session
                    that made them. Code and working files are in the project folder.
                  </p>
                  <button
                    type="button"
                    className="library-quiet-button"
                    onClick={() => showSource("local")}
                  >
                    Open project files
                  </button>
                </div>
              )
            }
            footer={
              query && (
                <div className="library-status">
                  <button type="button" className="library-quiet-button" onClick={searchEverywhere}>
                    Search all files
                  </button>
                </div>
              )
            }
          />
        )}
        {searchingAll && (
          <p className="file-hub-note">
            {/* The menu above chooses only whose project folder is searched. */}
            Created files from every project{connected.length > 0 ? ", connected sources" : ""} and
            the folder of {listedProject?.name ?? "the open project"}. Up to 200 files are checked
            in each.
          </p>
        )}
        {/* The menu above names the project already. */}
        {browsingFolders && (folderTrail.length > 0 || projects.length < 2) && (
          <nav className="file-hub-path" aria-label="Folder">
            {[{ name: rootName }, ...folderTrail].map((folder, depth) => (
              <React.Fragment key={depth}>
                {depth > 0 && <ChevronRight size={13} aria-hidden="true" />}
                <button
                  type="button"
                  aria-current={depth === folderTrail.length ? "location" : undefined}
                  title={depth ? folderTrail[depth - 1].path : (listedRoot ?? undefined)}
                  onClick={() => setFolderTrail((trail) => trail.slice(0, depth))}
                >
                  {folder.name}
                </button>
              </React.Fragment>
            ))}
          </nav>
        )}
        {!showingArtifactIndex &&
          (visibleFiles.length === 0 ? (
            <div
              role="status"
              className={`library-status${!showRecent && !currentListing ? " loading-note" : ""}`}
            >
              {emptyMessage}
            </div>
          ) : (
            <>
              {folders.length > 0 && (
                <div className="library-lines">{folders.map((file) => item(file, "line"))}</div>
              )}
              {cards.length > 0 && (
                <div className="library-grid">{cards.map((file) => item(file, "card"))}</div>
              )}
              {lines.length > 0 && (
                <div className="library-lines">{lines.map((file) => item(file, "line"))}</div>
              )}
            </>
          ))}
        {searchingAll &&
          supportsArtifactIndex &&
          listedFiles.filter((file) => file.source === "artifacts").length >= 200 && (
            <div className="library-status">
              <button
                type="button"
                className="library-quiet-button"
                onClick={() => {
                  setProject(undefined);
                  setActiveSource("artifacts");
                }}
              >
                Show every created file that matches
              </button>
            </div>
          )}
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
                      {showingOriginal ? "Current file on disk" : "Original output"} ·{" "}
                      {previewArtifact.metadata.taskTitle || "Untitled session"}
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
  const [activeSource, setActiveSource] = useState<"local" | "artifacts">(
    canReadArtifacts ? "artifacts" : "local",
  );
  const [currentPath, setCurrentPath] = useState("");
  const [files, setFiles] = useState<FileHubEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [recentFiles, setRecentFiles] = useState<FileHubEntry[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<BrowserPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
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
        setError("Choose a project to see its files.");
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
        setError(
          loadError instanceof Error
            ? loadError.message
            : "The browser Library could not load files.",
        );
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
      setError(
        downloadFailure instanceof Error
          ? downloadFailure.message
          : "This file could not be downloaded.",
      );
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
      setError(
        openFailure instanceof Error ? openFailure.message : "This file could not be opened.",
      );
    }
  };

  const pathParts = currentPath ? currentPath.split("/") : [];
  const visibleFiles = showRecent ? recentFiles : files;

  return (
    <div className="file-hub">
      <div className="file-hub-toolbar">
        <div className="file-hub-tabs" role="group" aria-label="Files to show">
          <button
            type="button"
            className="file-hub-tab"
            aria-pressed={activeSource === "artifacts" && !showRecent}
            onClick={() => {
              if (activeSource !== "artifacts" || showRecent) closePreview();
              setActiveSource("artifacts");
              setShowRecent(false);
            }}
            disabled={!canReadArtifacts}
            title={
              !canReadArtifacts
                ? "Created files aren't available in this browser session."
                : undefined
            }
          >
            Created
          </button>
          <button
            type="button"
            className="file-hub-tab"
            aria-pressed={activeSource === "local" && !showRecent}
            onClick={() => {
              if (activeSource !== "local" || showRecent) closePreview();
              setActiveSource("local");
              setShowRecent(false);
            }}
            disabled={!canReadWorkspaceFiles}
            title={
              !canReadWorkspaceFiles
                ? "Project files aren't available in this browser session."
                : undefined
            }
          >
            Project files
          </button>
          <button
            type="button"
            className="file-hub-tab"
            aria-pressed={showRecent}
            onClick={() => {
              closePreview();
              loadRequestRef.current?.abort();
              setLoading(false);
              setTruncated(false);
              setError(null);
              setSearchQuery("");
              setShowRecent(true);
            }}
          >
            Recently opened
          </button>
        </div>
        <div className="file-hub-filters">
          <div className="file-hub-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              aria-label={
                activeSource === "artifacts" ? "Search created files" : "Search project files"
              }
              placeholder={
                activeSource === "artifacts" ? "Search created files" : "Search project files"
              }
              value={searchQuery}
              onChange={(event) => {
                closePreview();
                setSearchQuery(event.target.value);
                if (event.target.value.trim()) setShowRecent(false);
              }}
            />
          </div>
        </div>
      </div>

      {!showRecent && activeSource === "local" && (
        <nav className="file-hub-path" aria-label="Folder">
          <button
            type="button"
            aria-current={pathParts.length ? undefined : "location"}
            onClick={() => browseDirectory("")}
          >
            {workspaceName || "Project folder"}
          </button>
          {pathParts.map((part, index) => {
            const path = pathParts.slice(0, index + 1).join("/");
            return (
              <React.Fragment key={path}>
                <ChevronRight size={13} aria-hidden="true" />
                <button
                  type="button"
                  aria-current={index === pathParts.length - 1 ? "location" : undefined}
                  onClick={() => browseDirectory(path)}
                >
                  {part}
                </button>
              </React.Fragment>
            );
          })}
        </nav>
      )}

      {error && (
        <div className="file-hub-note file-hub-error" role="alert">
          {error}
        </div>
      )}
      {truncated && (
        <p className="file-hub-note" role="status">
          Not every file is shown. Search to find the others.
        </p>
      )}
      {loading ? (
        <div className="library-status loading-note" role="status">
          Loading files…
        </div>
      ) : visibleFiles.length === 0 ? (
        <div className="library-status">
          {error
            ? ""
            : showRecent
              ? "Files you open or download in the Library are listed here."
              : searchQuery
                ? `No files match “${searchQuery.trim()}”`
                : activeSource === "artifacts"
                  ? "What sessions make in this project shows up here."
                  : "This folder is empty."}
        </div>
      ) : (
        <div className="library-lines">
          {visibleFiles.map((entry) => (
            <div key={entry.id} className="library-line library-output-row">
              <LibraryThumb file={entry} small />
              <div className="library-text">
                <button
                  type="button"
                  className="library-open"
                  onClick={() => void openEntry(entry)}
                  title={entry.isDirectory ? `Open folder ${entry.name}` : `Preview ${entry.name}`}
                >
                  <TruncatedText text={entry.name} mode="middle" title={null} />
                </button>
                <span className="library-detail">
                  <span>{entry.isDirectory ? "Folder" : formatSize(entry.size)}</span>
                  {entry.modifiedAt ? <span>{formatDate(entry.modifiedAt)}</span> : null}
                </span>
              </div>
              {!entry.isDirectory && (
                <button
                  type="button"
                  className="library-menu"
                  aria-label={`Download ${entry.name}`}
                  title="Download"
                  onClick={() => void downloadEntry(entry)}
                >
                  <Download size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {!showRecent && !loading && (
        <p className="file-hub-note file-hub-desktop-only">
          Drive, OneDrive and Dropbox files are listed in the desktop app.
        </p>
      )}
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
  error: string | null;
  onError: (message: string) => void;
  onClose: () => void;
}) {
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
        .catch(() => onError("This file could not be previewed."));
    } else setText(null);
  }, [onError, preview]);

  return (
    <div style={modalBackdropStyle}>
      <ModalDialog aria-label={`Preview ${preview.name}`} style={modalStyle} onClose={onClose}>
        <header style={modalHeaderStyle}>
          <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {preview.name}
          </strong>
          <button aria-label="Close preview" onClick={onClose} style={smallIconButton}>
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
              {error}
            </div>
          ) : !objectUrl ? (
            <div role="status" style={emptyStateStyle}>
              Preparing preview…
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
              onError={() => onError("This image could not be previewed.")}
            />
          ) : preview.mimeType === "application/pdf" ? (
            <iframe
              title={`PDF preview: ${preview.name}`}
              src={objectUrl}
              sandbox=""
              style={{ border: 0, width: "100%", height: "100%", minHeight: 420 }}
            />
          ) : (
            <div style={emptyStateStyle}>
              Preview isn't available for this file type. Use Download to save it.
            </div>
          )}
        </div>
        <footer style={modalFooterStyle}>
          <button
            onClick={() => triggerBlobDownload(preview.blob, preview.name)}
            style={downloadButtonStyle}
          >
            <Download size={14} /> Download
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
const emptyStateStyle: React.CSSProperties = {
  textAlign: "center",
  padding: 32,
  color: "var(--text-tertiary, #777)",
  fontSize: 13,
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
