import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { LibraryPosition } from "../hooks/usePaneNavigation";
import { MessageSquarePlus, MoreHorizontal } from "lucide-react";
import { isTempWorkspaceId } from "../../shared/types";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { formatSize } from "./file-hub-format";
import { useFileActionMenu } from "./FileActionMenu";
import { groupByPeriod, libraryFileTime } from "./library/library-dates";
import { LibraryArtifactTile } from "./library/LibraryFileTile";
import { TruncatedText } from "./TruncatedText";
import type {
  LibraryArtifactCursor,
  LibraryArtifactFile,
  UnifiedFile,
} from "../../shared/file-hub";
import "./library-artifact-list.css";

export interface LibraryArtifactActions {
  onOpenSourceTask?: (taskId: string) => void;
  onUseArtifact?: (artifact: LibraryArtifactFile) => Promise<void>;
}

interface ArtifactListProps extends LibraryArtifactActions {
  sourceLabels?: ReadonlyMap<string, string>;
  returnTo?: LibraryPosition["output"];
  workspaceId?: string;
  query: string;
  /** The project a new session starts in: empty without one, left out when the file decides. */
  destinationName?: string;
  onPreview: (file: LibraryArtifactFile) => void;
  /** Shown instead of the list when there is nothing in it. */
  empty: ReactNode;
  /** Shown under a complete list. */
  footer?: ReactNode;
}

/** Older Recent rows can predate the workspace and task labels in the output index. */
export function isLibraryArtifactFile(file: UnifiedFile): file is LibraryArtifactFile {
  const metadata = file.metadata;
  return (
    file.source === "artifacts" &&
    !!metadata &&
    ["artifactId", "workspaceId", "workspaceName", "workspacePath", "taskId", "taskTitle"].every(
      (key) => typeof metadata[key] === "string",
    )
  );
}

/** Attaches a saved file to the draft of a new session, and says so when that fails. */
function useArtifactDraft(
  file: LibraryArtifactFile,
  onUseArtifact: LibraryArtifactActions["onUseArtifact"],
) {
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  async function prepare() {
    if (!onUseArtifact || preparing) return;
    setPreparing(true);
    setError("");
    try {
      await onUseArtifact(file);
    } catch (reason) {
      setError(
        ipcErrorMessage(reason) ||
          "This file could not be attached. Open its session to review the output.",
      );
    } finally {
      setPreparing(false);
    }
  }
  return { preparing, error, setError, prepare };
}

export function LibraryArtifactRow({
  file,
  time = libraryFileTime(file.modifiedAt),
  destinationName,
  onPreview,
  onOpenSourceTask,
  onUseArtifact,
  sourceLabels,
}: Pick<
  ArtifactListProps,
  "onPreview" | "onOpenSourceTask" | "onUseArtifact" | "destinationName" | "sourceLabels"
> & {
  file: LibraryArtifactFile;
  time?: string;
}) {
  const { taskId, taskTitle, workspaceId, workspaceName, workspacePath, artifactId } =
    file.metadata;
  const identity = sourceLabels?.get(taskId);
  const session = taskTitle || "Untitled session";
  // A session without a project works in a scratch folder. Its name says nothing.
  const project = isTempWorkspaceId(workspaceId) ? "" : workspaceName || workspaceId;
  const destination = destinationName ?? project;
  const draft = useArtifactDraft(file, onUseArtifact);
  const { openFileActionMenu, openFileActionMenuAt, menu } = useFileActionMenu({});
  const extras = {
    artifactId,
    onError: (error: unknown) =>
      draft.setError(ipcErrorMessage(error) || "This file could not be opened."),
    items: [
      {
        label: "Use in a new session",
        detail: destination ? `In ${destination}` : "Without a project",
        icon: <MessageSquarePlus size={14} aria-hidden="true" />,
        disabled: !onUseArtifact || draft.preparing,
        onSelect: () => void draft.prepare(),
      },
    ],
  };
  return (
    <div
      className="library-row library-output-row"
      data-library-row={file.id}
      onContextMenu={(event) => openFileActionMenu(event, file.path, extras)}
    >
      <LibraryArtifactTile file={file} />
      <div className="library-row-text">
        {/* Its hit area is the whole row (see the stylesheet). */}
        <button
          type="button"
          data-library-control="preview"
          className="library-row-open library-output-preview"
          onClick={() => onPreview(file)}
          aria-label={`Preview ${file.name} from ${session}${project ? ", " + project : ""}${identity ? ", " + identity : ""}`}
          title={`${file.path}\n${formatSize(file.size)}`}
        >
          <TruncatedText text={file.name} mode="middle" title={null} />
        </button>
        <span className="library-row-detail">
          <button
            type="button"
            data-library-control="source"
            className="library-output-session"
            disabled={!onOpenSourceTask}
            aria-label={`Open session ${session}`}
            title={onOpenSourceTask ? `Open session: ${session}` : session}
            onClick={() => onOpenSourceTask?.(taskId)}
          >
            {session}
          </button>
          {project && (
            <span className="library-output-project" title={workspacePath}>
              {project}
            </span>
          )}
          {identity && <span>{identity}</span>}
        </span>
      </div>
      <time className="library-row-time" dateTime={new Date(file.modifiedAt).toISOString()}>
        {draft.preparing ? "Attaching…" : time}
      </time>
      <button
        type="button"
        data-library-control="menu"
        className="library-row-menu"
        aria-haspopup="menu"
        aria-label={`More actions for ${file.name}`}
        title="More actions"
        onClick={(event) => openFileActionMenuAt(event.currentTarget, file.path, extras)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {draft.error && (
        <div className="library-output-error" role="alert">
          {draft.error}
        </div>
      )}
      {menu}
    </div>
  );
}

/** The same actions as buttons, above an opened file. */
export function LibraryArtifactControls({
  file,
  destinationName,
  onOpenSourceTask,
  onUseArtifact,
  showReuse = true,
}: LibraryArtifactActions & {
  file: LibraryArtifactFile;
  destinationName?: string;
  showReuse?: boolean;
}) {
  const { taskId, workspaceId, workspaceName } = file.metadata;
  const { preparing, error, prepare } = useArtifactDraft(file, onUseArtifact);
  const destination = destinationName ?? (workspaceName || workspaceId);
  const where = destination ? ` in ${destination}` : "";
  return (
    <>
      <div className="library-output-actions" role="group" aria-label={`Actions for ${file.name}`}>
        <button
          type="button"
          disabled={!onOpenSourceTask}
          title={!onOpenSourceTask ? "Sessions can't be opened from here" : undefined}
          onClick={() => onOpenSourceTask?.(taskId)}
        >
          Open session
        </button>
        {showReuse && (
          <button
            type="button"
            disabled={!onUseArtifact || preparing}
            aria-label={`Use ${file.name} in a new session${where}`}
            title={
              onUseArtifact
                ? `Attach it to a new session${where}`
                : "New sessions can't be started from here"
            }
            onClick={() => void prepare()}
          >
            {preparing ? "Attaching…" : "Use in a new session"}
          </button>
        )}
      </div>
      {error && (
        <div className="library-output-error" role="alert">
          {error}
        </div>
      )}
    </>
  );
}

/** The owner keys this list by workspace and query so every new search starts on the first page. */
export function LibraryArtifactList({
  workspaceId,
  query,
  returnTo,
  empty,
  footer,
  ...actions
}: ArtifactListProps) {
  const [files, setFiles] = useState<LibraryArtifactFile[]>([]);
  const [cursor, setCursor] = useState<LibraryArtifactCursor>();
  const [nextCursor, setNextCursor] = useState<LibraryArtifactCursor | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [restore] = useState(returnTo);
  const groups = useMemo(() => groupByPeriod(files), [files]);
  const headingId = useId();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const page = await window.electronAPI.listLibraryArtifacts({ workspaceId, query, cursor });
        if (!active) return;
        setFiles((previous) => (cursor ? [...previous, ...page.files] : page.files));
        setNextCursor(page.nextCursor);
        setStatus("ready");
      } catch {
        if (active) setStatus("error");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [workspaceId, query, cursor, attempt]);

  // Reload only as far as the user browsed, stopping as soon as the exact
  // artifact reappears. Never select another result by title or old index.
  useEffect(() => {
    if (
      !restore ||
      status !== "ready" ||
      !files.length ||
      !nextCursor ||
      files.length > restore.index ||
      files.some((file) => file.id === restore.id)
    )
      return;
    setStatus("loading");
    setCursor(nextCursor);
  }, [restore, status, files, nextCursor]);

  return (
    <>
      {groups.map((group, index) => (
        <section key={group.period} aria-labelledby={`${headingId}-${index}`}>
          <h2 className="library-period" id={`${headingId}-${index}`}>
            {group.period}
          </h2>
          {group.files.map((file) => (
            <LibraryArtifactRow key={file.id} file={file} {...actions} />
          ))}
        </section>
      ))}
      {status === "loading" && (
        <div className="library-status loading-note" role="status">
          Loading files…
        </div>
      )}
      {status === "error" && (
        <div className="library-status" role="alert">
          Could not load {cursor ? "more files" : "these files"}.
          <button
            type="button"
            className="library-quiet-button"
            onClick={() => {
              setStatus("loading");
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {status === "ready" && files.length === 0 && empty}
      {status === "ready" && nextCursor && (
        <div className="library-status">
          <button
            type="button"
            className="library-quiet-button"
            onClick={() => {
              setStatus("loading");
              setCursor(nextCursor);
            }}
          >
            Show older files
          </button>
        </div>
      )}
      {status === "ready" && files.length > 0 && !nextCursor && footer}
    </>
  );
}
