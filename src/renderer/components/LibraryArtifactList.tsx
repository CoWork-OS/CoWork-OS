import { useEffect, useState } from "react";
import { File } from "lucide-react";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { useTranslation } from "../i18n/useTranslation";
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
  const { t, language } = useTranslation();
  return (
    <div className="library-output-row">
      <button
        type="button"
        className="library-output-preview"
        onClick={() => onPreview(file)}
        aria-label={t("library.previewAria", {
          name: file.name,
          task: taskTitle || taskId,
          workspace: workspaceName || workspaceId,
        })}
        title={file.path}
      >
        <File size={16} aria-hidden="true" />
        <span className="library-output-details">
          <strong>{file.name}</strong>
          <span>
            <span title={workspacePath}>
              {t("library.row.workspace", { name: workspaceName || workspaceId })}
            </span>
            <span>{t("library.row.task", { title: taskTitle || taskId })}</span>
            <span>
              {formatSize(file.size)} · {formatDate(file.modifiedAt, language)}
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
  const { t } = useTranslation();
  const [preparing, setPreparing] = useState(false);
  // A raw adapter message renders verbatim; without one the fixed fallback is translated.
  const [error, setError] = useState<{ message?: string } | null>(null);
  const destination = destinationName || workspaceName || workspaceId;
  async function prepareDraft() {
    if (!onUseArtifact || preparing) return;
    setPreparing(true);
    setError({});
    try {
      await onUseArtifact(file);
    } catch (reason) {
      setError({ message: ipcErrorMessage(reason) || undefined });
    } finally {
      setPreparing(false);
    }
  }
  return (
    <>
      <div
        className="library-output-actions"
        role="group"
        aria-label={t("library.actionsFor", { name: file.name })}
      >
        <button
          type="button"
          disabled={!onOpenSourceTask}
          title={!onOpenSourceTask ? t("library.openSourceUnavailable") : undefined}
          onClick={() => onOpenSourceTask?.(taskId)}
        >
          {t("library.openSourceTask")}
        </button>
        {showReuse && (
          <button
            type="button"
            disabled={!onUseArtifact || preparing}
            aria-label={t("library.useAria", { name: file.name, dest: destination })}
            title={
              onUseArtifact
                ? t("library.prepareTitle", { dest: destination })
                : t("library.useUnavailable")
            }
            onClick={() => void prepareDraft()}
          >
            {preparing ? t("library.preparing") : t("library.useInNewTask")}
          </button>
        )}
      </div>
      {error && (
        <div className="library-output-error" role="alert">
          {error.message || t("library.attachFailed")}
        </div>
      )}
    </>
  );
}

/** The owner keys this list by workspace and query so every new search starts on the first page. */
export function LibraryArtifactList({ workspaceId, query, ...actions }: ArtifactListProps) {
  const { t } = useTranslation();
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
          {t("library.loading")}
        </div>
      )}
      {status === "error" && (
        <div className="library-output-status" role="alert">
          {cursor ? t("library.loadMoreFailed") : t("library.loadFailed")}
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              setAttempt((value) => value + 1);
            }}
          >
            {t("library.tryAgain")}
          </button>
        </div>
      )}
      {status === "ready" && files.length === 0 && (
        <div className="library-output-status" role="status">
          {query ? t("library.noMatching") : t("library.none")}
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
            {t("library.loadMore")}
          </button>
        </div>
      )}
    </>
  );
}
