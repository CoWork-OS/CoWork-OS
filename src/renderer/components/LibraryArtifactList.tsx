import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { LibraryPosition } from "../hooks/usePaneNavigation";
import { MessageSquarePlus, MoreHorizontal } from "lucide-react";
import { isTempWorkspaceId } from "../../shared/types";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { formatSize } from "./file-hub-format";
import { useFileActionMenu } from "./FileActionMenu";
import { groupByPeriod, libraryFileTime } from "./library/library-dates";
import {
  folderInProject,
  groupIntoRuns,
  namesProject,
  sharedFolder,
  splitRun,
  standsAlone,
  type LibraryRun,
} from "./library/library-runs";
import { LibraryThumb, formatLength, useLibraryThumbnail } from "./library/LibraryThumb";
import { TruncatedText } from "./TruncatedText";
import type { LibraryKind } from "../../shared/library-kinds";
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
  kind?: LibraryKind;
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
  async function attach() {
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
  return { preparing, error, setError, attach };
}

type ArtifactActions = Pick<
  ArtifactListProps,
  "onPreview" | "onOpenSourceTask" | "onUseArtifact" | "destinationName" | "sourceLabels"
>;

/** Who made a file, as the Library says it. */
function sourceOf(file: LibraryArtifactFile, sourceLabels: ArtifactActions["sourceLabels"]) {
  const { taskId, taskTitle, workspaceId, workspaceName } = file.metadata;
  const session = taskTitle || "Untitled session";
  // A session without a project works in a scratch folder. Its name says nothing.
  const project = isTempWorkspaceId(workspaceId) ? "" : workspaceName || workspaceId;
  return {
    session,
    project,
    /** Left out where the session's name holds it already. */
    shownProject: namesProject(session, project) ? "" : project,
    identity: sourceLabels?.get(taskId),
  };
}

function SessionButton({
  file,
  session,
  onOpenSourceTask,
}: Pick<LibraryArtifactActions, "onOpenSourceTask"> & {
  file: LibraryArtifactFile;
  session: string;
}) {
  return (
    <button
      type="button"
      data-library-control="source"
      className="library-output-session"
      disabled={!onOpenSourceTask}
      aria-label={`Open session ${session}`}
      title={onOpenSourceTask ? `Open session: ${session}` : session}
      onClick={() => onOpenSourceTask?.(file.metadata.taskId)}
    >
      {session}
    </button>
  );
}

/** A created file: a card with what it looks like, or one small line beside the results. */
export function LibraryArtifactRow({
  file,
  time = libraryFileTime(file.modifiedAt),
  layout = "card",
  folder,
  destinationName,
  onPreview,
  onOpenSourceTask,
  onUseArtifact,
  sourceLabels,
}: ArtifactActions & {
  file: LibraryArtifactFile;
  time?: string;
  layout?: "card" | "line";
  /** Given under the heading of its run, which names the rest: where it is, if elsewhere. */
  folder?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const thumbnail = useLibraryThumbnail(file, ref);
  const { artifactId, workspacePath } = file.metadata;
  const { session, project, shownProject, identity } = sourceOf(file, sourceLabels);
  const inRun = folder !== undefined;
  const ownFolder = folderInProject(file);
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
        onSelect: () => void draft.attach(),
      },
    ],
  };
  return (
    <div
      ref={ref}
      className={`library-${layout} library-output-row`}
      data-library-row={file.id}
      onContextMenu={(event) => openFileActionMenu(event, file.path, extras)}
    >
      <LibraryThumb file={file} thumbnail={thumbnail} small={layout === "line"} />
      <div className="library-text">
        {/* Its hit area is the whole card (see the stylesheet). */}
        <button
          type="button"
          data-library-control="preview"
          className="library-open library-output-preview"
          onClick={() => onPreview(file)}
          aria-label={`Preview ${file.name} from ${session}${project ? ", " + project : ""}${identity ? ", " + identity : ""}`}
          title={`${file.path}\n${formatSize(file.size)}`}
        >
          <TruncatedText text={file.name} mode="middle" title={null} />
        </button>
        <span className="library-detail">
          {draft.preparing ? (
            <span>Attaching…</span>
          ) : inRun ? (
            <>
              {folder && <span>{folder}</span>}
              <span>{formatSize(file.size)}</span>
              {layout === "line" && thumbnail?.type === "sound" && (
                <span>{formatLength(thumbnail.seconds)}</span>
              )}
            </>
          ) : (
            <SessionButton file={file} session={session} onOpenSourceTask={onOpenSourceTask} />
          )}
        </span>
        {!inRun && (
          <span className="library-detail">
            {shownProject && <span title={workspacePath}>{shownProject}</span>}
            {ownFolder && <span title="Folder in the project">{ownFolder}</span>}
            {identity && <span>{identity}</span>}
            <time dateTime={new Date(file.modifiedAt).toISOString()}>{time}</time>
          </span>
        )}
      </div>
      <button
        type="button"
        data-library-control="menu"
        className="library-menu"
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

/** Two rows of cards, and as many lines as fit beside one card. */
const RESULTS_SHOWN = 8;
const OTHERS_SHOWN = 9;

/** What a session made in one go: its results as cards, the files that go with them as lines. */
export function LibraryRunGroup({ run, ...actions }: ArtifactActions & { run: LibraryRun }) {
  const [all, setAll] = useState(false);
  const { files } = run;
  const { results, others } = useMemo(() => splitRun(files), [files]);
  const folders = useMemo(
    () => new Map(files.map((file) => [file, folderInProject(file)])),
    [files],
  );
  const shared = sharedFolder([...folders.values()]);
  const { session, shownProject, identity } = sourceOf(files[0], actions.sourceLabels);
  // Lines that would be hidden behind a button of their own height are shown.
  const otherLimit = all || others.length <= OTHERS_SHOWN + 1 ? others.length : OTHERS_SHOWN;
  const resultLimit = all ? results.length : RESULTS_SHOWN;
  const hidden =
    Math.max(0, results.length - resultLimit) + Math.max(0, others.length - otherLimit);
  const item = (file: LibraryArtifactFile, layout: "card" | "line") => {
    const own = folders.get(file) ?? "";
    return (
      <LibraryArtifactRow
        key={file.id}
        file={file}
        layout={layout}
        folder={shared ? own.slice(shared.length + 1) : own}
        {...actions}
      />
    );
  };
  return (
    <div className="library-run" role="group" aria-label={`Files from ${session}`}>
      <div className="library-run-head" data-library-row={files[0].id}>
        <SessionButton
          file={files[0]}
          session={session}
          onOpenSourceTask={actions.onOpenSourceTask}
        />
        <span className="library-detail">
          {shownProject && <span title={files[0].metadata.workspacePath}>{shownProject}</span>}
          {shared && <span title="Folder in the project">{shared}</span>}
          {identity && <span>{identity}</span>}
        </span>
        <time dateTime={new Date(files[0].modifiedAt).toISOString()}>
          {libraryFileTime(files[0].modifiedAt)}
        </time>
      </div>
      {results.slice(0, resultLimit).map((file) => item(file, "card"))}
      {others.length > 0 && (
        <div
          className="library-lines"
          data-beside={results.length < 3 ? results.length : undefined}
        >
          {others.slice(0, otherLimit).map((file) => item(file, "line"))}
        </div>
      )}
      {(hidden > 0 || all) && (
        <button
          type="button"
          className="library-more"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? "Show fewer" : `Show ${hidden} more`}
        </button>
      )}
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
  const { preparing, error, attach } = useArtifactDraft(file, onUseArtifact);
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
            onClick={() => void attach()}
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

/** The owner keys this list by workspace, kind and query so every new search starts on the first page. */
export function LibraryArtifactList({
  workspaceId,
  query,
  kind,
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
  const groups = useMemo(
    () =>
      groupByPeriod(files).map(({ period, files: made }) => ({
        period,
        runs: groupIntoRuns(made),
      })),
    [files],
  );
  const headingId = useId();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const page = await window.electronAPI.listLibraryArtifacts({
          workspaceId,
          query,
          kind,
          cursor,
        });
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
  }, [workspaceId, query, kind, cursor, attempt]);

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
          <div className="library-grid">
            {group.runs.map((run) =>
              standsAlone(run) ? (
                run.files.map((file) => (
                  <LibraryArtifactRow key={file.id} file={file} {...actions} />
                ))
              ) : (
                <LibraryRunGroup key={run.id} run={run} {...actions} />
              ),
            )}
          </div>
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
