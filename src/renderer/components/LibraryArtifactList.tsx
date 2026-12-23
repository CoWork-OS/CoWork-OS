import { useEffect, useState } from "react";
import { File } from "lucide-react";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { formatSize, formatDate } from "./file-hub-format";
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
  workspaceId?: string;
  query: string;
  destinationName?: string;
  onPreview: (file: LibraryArtifactFile) => void;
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

export function LibraryArtifactRow({
  file,
  destinationName,
  onPreview,
  onOpenSourceTask,
  onUseArtifact,
}: Pick<
  ArtifactListProps,
  "onPreview" | "onOpenSourceTask" | "onUseArtifact" | "destinationName"
> & {
  file: LibraryArtifactFile;
}) {
  const { taskId, taskTitle, workspaceId, workspaceName, workspacePath } = file.metadata;
  return (
    <div className="library-output-row">
      <button
        type="button"
        className="library-output-preview"
        onClick={() => onPreview(file)}
        aria-label={`Preview ${file.name} from ${taskTitle || taskId}, ${workspaceName || workspaceId}`}
        title={file.path}
      >
        <File size={16} aria-hidden="true" />
        <span className="library-output-details">
          <strong>{file.name}</strong>
          <span>
            <span title={workspacePath}>Workspace · {workspaceName || workspaceId}</span>
            <span>Task · {taskTitle || taskId}</span>
            <span>
              {formatSize(file.size)} · {formatDate(file.modifiedAt)}
            </span>
          </span>
        </span>
      </button>
      <LibraryArtifactControls
        file={file}
        destinationName={destinationName}
        onOpenSourceTask={onOpenSourceTask}
        onUseArtifact={onUseArtifact}
      />
    </div>
  );
}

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
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const destination = destinationName || workspaceName || workspaceId;
  async function prepareDraft() {
    if (!onUseArtifact || preparing) return;
    setPreparing(true);
    setError("");
    try {
      await onUseArtifact(file);
    } catch (reason) {
      setError(
        ipcErrorMessage(reason) ||
          "This artifact could not be attached. Open the source task to review the output.",
      );
    } finally {
      setPreparing(false);
    }
  }
  return (
    <>
      <div className="library-output-actions" role="group" aria-label={`Actions for ${file.name}`}>
        <button
          type="button"
          disabled={!onOpenSourceTask}
          title={!onOpenSourceTask ? "Opening source tasks is unavailable here" : undefined}
          onClick={() => onOpenSourceTask?.(taskId)}
        >
          Open source task
        </button>
        {showReuse && (
          <button
            type="button"
            disabled={!onUseArtifact || preparing}
            aria-label={`Use ${file.name} in a new task in ${destination}`}
            title={
              onUseArtifact
                ? `Prepare a new task in ${destination}`
                : "Creating a task with this file is unavailable here"
            }
            onClick={() => void prepareDraft()}
          >
            {preparing ? "Preparing draft…" : "Use in new task"}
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
export function LibraryArtifactList({ workspaceId, query, ...actions }: ArtifactListProps) {
  const [files, setFiles] = useState<LibraryArtifactFile[]>([]);
  const [cursor, setCursor] = useState<LibraryArtifactCursor>();
  const [nextCursor, setNextCursor] = useState<LibraryArtifactCursor | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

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

  return (
    <>
      {files.map((file) => (
        <LibraryArtifactRow key={file.id} file={file} {...actions} />
      ))}
      {status === "loading" && (
        <div className="library-output-status" role="status">
          Loading artifacts…
        </div>
      )}
      {status === "error" && (
        <div className="library-output-status" role="alert">
          Could not load {cursor ? "more artifacts" : "artifacts"}.
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {status === "ready" && files.length === 0 && (
        <div className="library-output-status" role="status">
          {query ? "No artifacts match this filename." : "No task artifacts found."}
        </div>
      )}
      {status === "ready" && nextCursor && (
        <div className="library-output-status">
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              setCursor(nextCursor);
            }}
          >
            Load more artifacts
          </button>
        </div>
      )}
    </>
  );
}
