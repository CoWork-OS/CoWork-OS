import { ClickableFilePath } from "../MainContent/timeline-event-rendering";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import type { FileChangeKind, FileChangeSummary } from "./file-change-row";
import { TruncatedText } from "../TruncatedText";

const VERBS: Record<FileChangeKind, { done: CatalogStringKey; pending: CatalogStringKey }> = {
  created: {
    done: "conversationFlow.fileChange.created.done",
    pending: "conversationFlow.fileChange.created.pending",
  },
  edited: {
    done: "conversationFlow.fileChange.edited.done",
    pending: "conversationFlow.fileChange.edited.pending",
  },
  deleted: {
    done: "conversationFlow.fileChange.deleted.done",
    pending: "conversationFlow.fileChange.deleted.pending",
  },
};

interface FileChangeTitleProps {
  change: FileChangeSummary;
  /** The tool call has not returned yet. */
  pending?: boolean;
  workspacePath?: string;
  onOpenViewer?: (path: string) => void;
}

/** One-line file row: "Created report.md +54 −0 ●", with a marker on new and deleted files. */
export function FileChangeTitle({
  change,
  pending = false,
  workspacePath,
  onOpenViewer,
}: FileChangeTitleProps) {
  const { t } = useTranslation();
  const verb = t(pending ? VERBS[change.kind].pending : VERBS[change.kind].done);
  const fileName = change.path.split("/").pop() || change.path;
  const showStats = !pending && change.added !== null && change.removed !== null;
  return (
    <span className={`file-change-title kind-${change.kind} ${pending ? "pending" : ""}`}>
      <span className="file-change-verb">{verb}</span>
      {change.kind === "deleted" ? (
        <TruncatedText
          className="file-change-name"
          mode="middle"
          text={fileName}
          title={change.path}
        />
      ) : (
        <ClickableFilePath
          path={change.path}
          workspacePath={workspacePath}
          onOpenViewer={onOpenViewer}
          className="file-change-name"
        />
      )}
      {showStats ? (
        <span
          className="file-change-stats"
          aria-label={t("conversationFlow.fileChange.statsAria", {
            added: change.added ?? 0,
            removed: change.removed ?? 0,
          })}
        >
          <span className="file-change-added">+{change.added}</span>
          <span className="file-change-removed">−{change.removed}</span>
        </span>
      ) : null}
      {!pending && change.kind !== "edited" ? (
        <span
          className="file-change-marker"
          role="img"
          aria-label={t(
            change.kind === "created"
              ? "conversationFlow.fileChange.newFile"
              : "conversationFlow.fileChange.deletedFile",
          )}
          title={t(
            change.kind === "created"
              ? "conversationFlow.fileChange.newFile"
              : "conversationFlow.fileChange.deletedFile",
          )}
        />
      ) : null}
    </span>
  );
}
