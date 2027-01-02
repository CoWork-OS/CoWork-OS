import { useContext, useId, useMemo, useState } from "react";
import { artifactTabLabels } from "../../utils/artifact-tabs";
import { normalizeWorkspacePathKey } from "../../utils/artifact-revisions";
import { TaskFilePrefixContext, taskFilePath } from "../../utils/task-file-path";
import { DockContext } from "../BranchReview/dock-controls";
import { TurnChangesReview } from "../TurnChangesReview/TurnChangesReview";
import { ChevronDown, Ellipsis, RefreshCw, RotateCcw } from "lucide-react";
import {
  artifactChecks,
  artifactReviewLabel,
  describeArtifactFinding,
  describeClearedFinding,
  hasArtifactDefect,
  reviewLimits,
  type ArtifactReview,
} from "../../../shared/artifact-review";
import { describeKeepCurrentEvery } from "../../../shared/keep-file-current";
import {
  TURN_FILE_UNDO_BLOCK_TEXT,
  type TurnChangeSet,
  type TurnChangesUndoResult,
  type TurnFileChange,
  type TurnFileDiff,
  type TurnFileRevertResult,
} from "../../../shared/turn-changes";
import { FileChipIcon } from "../markdown-components";
import { useFileActionMenu } from "../FileActionMenu";
import { useKeepFileCurrent } from "../KeepFileCurrent/keep-file-current-context";
import type { TurnOutputFile } from "./turn-outputs";
import { TruncatedText } from "../TruncatedText";

const MAX_VISIBLE_FILES = 3;

function getFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

export function describeTurnOutputs(files: TurnOutputFile[]): string {
  const count = files.length;
  const noun = count === 1 ? "file" : "files";
  if (files.every((file) => file.action === "updated")) return `Updated ${count} ${noun}`;
  // A turn that both made and edited files: "Created" would call the edited ones new.
  if (files.some((file) => file.action === "updated")) return `Changed ${count} ${noun}`;
  return `Created ${count} ${noun}`;
}

/** Lines added and removed across a turn's files, or null when none had counts. */
export function summarizeLineChanges(
  files: readonly TurnFileChange[],
): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let counted = false;
  for (const file of files) {
    if (typeof file.added !== "number" || typeof file.removed !== "number") continue;
    counted = true;
    added += file.added;
    removed += file.removed;
  }
  return counted ? { added, removed } : null;
}

/** Why a turn's changes cannot be undone, naming the first file in the way, or null. */
export function describeUndoBlock(changeSet: TurnChangeSet): string | null {
  if (changeSet.undoneAt) return "Already undone";
  const blocked = changeSet.files.filter((file) => file.blocked);
  if (blocked.length === 0) return null;
  const first = blocked[0];
  const more = blocked.length > 1 ? ` (and ${blocked.length - 1} more)` : "";
  return `Can't undo: ${getFileName(first.displayPath)} ${TURN_FILE_UNDO_BLOCK_TEXT[first.blocked!]}${more}`;
}

/** What Undo leaves as it is. The turn's own commands are named, because they are easy to miss. */
export function describeUndoLimit(commandCount: number): string {
  if (commandCount === 0) return "Changes made by commands or other apps are not undone.";
  return commandCount === 1
    ? "This turn also ran a command. Only the files listed here are put back, not what else it changed."
    : `This turn also ran ${commandCount} commands. Only the files listed here are put back, not what else they changed.`;
}

const KIND_TEXT: Record<TurnFileChange["kind"], string> = {
  created: "new",
  modified: "changed",
  deleted: "deleted",
};

/**
 * Confirm before putting a turn's files back: lists each file with what happens to it.
 */
function TurnUndoConfirm({
  changeSet,
  commandCount,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  changeSet: TurnChangeSet;
  commandCount: number;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="turn-undo-confirm" role="group" aria-label="Undo this turn's file changes">
      <div className="turn-undo-confirm-title">
        {changeSet.files.length === 1
          ? "Put this file back as it was before this turn?"
          : `Put these ${changeSet.files.length} files back as they were before this turn?`}
      </div>
      <ul className="turn-undo-files">
        {changeSet.files.map((file) => (
          <li key={file.path} className="turn-undo-file" title={file.path}>
            <TruncatedText className="turn-undo-file-name" mode="start" text={file.displayPath} />
            <span className="turn-undo-file-meta">
              {file.kind === "created" ? "moves to the Trash" : KIND_TEXT[file.kind]}
              {typeof file.added === "number" && typeof file.removed === "number"
                ? ` · +${file.added} −${file.removed}`
                : ""}
              {file.blocked ? ` · ${TURN_FILE_UNDO_BLOCK_TEXT[file.blocked]}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <div className="turn-undo-confirm-note">{describeUndoLimit(commandCount)}</div>
      {error && (
        <div className="turn-undo-confirm-error" role="alert">
          {error}
        </div>
      )}
      <div className="turn-undo-confirm-actions">
        <button
          type="button"
          className="turn-undo-confirm-primary"
          onClick={onConfirm}
          disabled={busy || !changeSet.canUndo}
        >
          {busy ? "Undoing…" : "Undo changes"}
        </button>
        <button
          type="button"
          className="turn-undo-confirm-cancel"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export function FileChecks({
  reviews,
  id,
  fileCount = reviews.length,
}: {
  reviews: ArtifactReview[];
  id: string;
  fileCount?: number;
}) {
  return (
    <div id={id} className="turn-file-checks" role="region" aria-label="File checks at delivery">
      {fileCount > reviews.length && (
        <p>
          Checks available for {reviews.length} of {fileCount} files
        </p>
      )}
      {reviews.map((review) => (
        <section key={review.path}>
          <div className="turn-check-heading">
            <strong>{review.path}</strong>
            {review.sha256 && (
              <span title={`SHA-256 at delivery · ${review.sha256}`}>
                At delivery · {review.sha256.slice(0, 8)}
              </span>
            )}
          </div>
          <p>{review.scope}</p>
          {review.findings.map((item) => (
            <p key={item.code} className="turn-check-finding">
              <strong>{describeArtifactFinding(item)}</strong> {artifactChecks[item.code][2]}
            </p>
          ))}
          {review.limit && <p className="turn-check-finding">{reviewLimits[review.limit]}</p>}
          {review.resolved && (
            <div className="turn-check-resolved">
              <strong>Cleared on recheck</strong>
              {review.resolved.findings.map((item) => (
                <p key={item.code}>{describeClearedFinding(item)}</p>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/**
 * The single end-of-turn line listing the files a turn wrote. Each file opens in the side
 * panel (right-click for other apps or Finder). The session list spans all turns.
 */
export function TurnOutputsRow({
  files,
  commandCount = 0,
  workspacePath,
  onOpenFile,
  onViewAll,
  changesTaskId,
  changeSet,
  noRecord = false,
  onUndo,
  onLoadFileDiff,
  onRevertFile,
}: {
  /** Empty for a turn that only deleted files. */
  files: TurnOutputFile[];
  /** How many commands the turn ran. */
  commandCount?: number;
  workspacePath: string;
  onOpenFile: (path: string) => void;
  onViewAll?: (primaryPath: string) => void;
  /** The task whose changes pane this line may open. Set only for the newest turn. */
  changesTaskId?: string;
  /** What the turn changed through the file tools, when recorded; enables Undo. */
  changeSet?: TurnChangeSet;
  /** The record was read and has nothing about this turn, so its files can't be put back. */
  noRecord?: boolean;
  onUndo?: () => Promise<TurnChangesUndoResult>;
  /** Review the turn's changes file by file and put back one file or one change. */
  onLoadFileDiff?: (path: string) => Promise<TurnFileDiff | null>;
  onRevertFile?: (
    path: string,
    hunk?: { index: number; key: string },
  ) => Promise<TurnFileRevertResult>;
}) {
  const { openFileActionMenu, openFileActionMenuAt, menu } = useFileActionMenu({
    workspacePath,
    onOpenInPanel: onOpenFile,
  });
  const keepCurrent = useKeepFileCurrent();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // The turn as it was when Review opened stays the frame if every change gets put back.
  const [reviewTurnKey, setReviewTurnKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const filePrefix = useContext(TaskFilePrefixContext);
  const dock = useContext(DockContext);
  const checksId = useId();
  const reviews = changeSet?.undoneAt
    ? []
    : files.flatMap((file) => (file.review ? [file.review] : []));
  const labels = useMemo(() => artifactTabLabels(files), [files]);
  // A turn that only deleted files is here for its Undo.
  if (files.length === 0 && !changeSet && !reviewing) return null;
  // A command can produce a file that has no before-image in the tool journal.
  // Don't describe the journal's partial line count or Undo as the entire diff.
  // In a worktree session the journal names the checkout and the event may not.
  const fileKey = (name: string) =>
    normalizeWorkspacePathKey(workspacePath, taskFilePath(filePrefix, workspacePath, name) ?? name);
  const recorded = new Set(
    changeSet?.files.flatMap((f) => [f.path, f.displayPath].map((name) => fileKey(name))),
  );
  const partial = !!changeSet && files.some((file) => !recorded.has(fileKey(file.path)));
  const coverage =
    changeSet?.files.length === 1 ? "1 file" : `${changeSet?.files.length ?? 0} files`;
  const lineChanges = changeSet && !partial ? summarizeLineChanges(changeSet.files) : null;
  const undoBlock = changeSet ? describeUndoBlock(changeSet) : null;
  const confirmUndo = async () => {
    if (!onUndo) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onUndo();
      if (result.ok) setConfirming(false);
      else setError(result.error || "These changes could not be undone.");
    } finally {
      setBusy(false);
    }
  };
  const canReview = Boolean(changeSet && !changeSet.undoneAt && onLoadFileDiff && onRevertFile);
  // "Review" shows the turn's own changes. Without it, or when it can't show all of them, the
  // changes pane does.
  const seeChanges =
    Boolean(changesTaskId) &&
    dock?.taskId === changesTaskId &&
    !dock?.visible &&
    !changeSet?.undoneAt &&
    (!canReview || partial);
  const visibleFiles = expanded ? files : files.slice(0, MAX_VISIBLE_FILES);
  const hiddenCount = files.length - MAX_VISIBLE_FILES;
  // Only a clean check waits under "…". Findings, corrections and partial checks stay in view.
  const notable = reviews.some(
    (review) => review.findings.length > 0 || Boolean(review.limit) || Boolean(review.resolved),
  );
  const checksToggle = reviews.length > 0 && (
    <button
      type="button"
      className="turn-check-toggle"
      data-attention={reviews.some(hasArtifactDefect)}
      aria-expanded={showChecks}
      aria-controls={showChecks ? checksId : undefined}
      title="See which checks ran on the files at delivery"
      onClick={() => setShowChecks(!showChecks)}
    >
      {artifactReviewLabel(reviews)}
      <ChevronDown size={13} aria-hidden="true" />
    </button>
  );

  return (
    <div className="turn-outputs" role="group" aria-label="Files from this turn">
      <span className="turn-outputs-label">
        {files.length > 0 ? describeTurnOutputs(files) : `Deleted ${coverage}`}
      </span>
      <span className="turn-outputs-files">
        {files.length === 0 &&
          changeSet?.files
            .slice(0, MAX_VISIBLE_FILES)
            .map((file) => (
              <TruncatedText
                key={file.path}
                className="turn-outputs-file-name"
                mode="middle"
                text={file.displayPath}
              />
            ))}
        {visibleFiles.map((file) => {
          const kept = keepCurrent?.keptCurrent(file.path);
          const keptText = kept?.enabled
            ? `Kept current. ${describeKeepCurrentEvery(kept.settings)}`
            : "";
          return (
            <button
              key={file.path}
              type="button"
              className="turn-outputs-file"
              onClick={() => onOpenFile(file.path)}
              onContextMenu={(event) => openFileActionMenu(event, file.path)}
              aria-keyshortcuts="Shift+F10"
              onKeyDown={(event) => {
                if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
                event.preventDefault();
                event.stopPropagation();
                openFileActionMenuAt(event.currentTarget, file.path);
              }}
              title={`${file.path}${keptText ? `\n${keptText}` : ""}\n\nClick to open · Right-click or Shift+F10 for actions`}
            >
              <FileChipIcon filePath={file.path} />
              <TruncatedText
                className="turn-outputs-file-name"
                mode="middle"
                text={labels.get(file.path) ?? getFileName(file.path)}
                title={null}
              />
              {keptText && (
                <RefreshCw size={11} className="turn-outputs-file-kept" aria-label={keptText} />
              )}
            </button>
          );
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="turn-outputs-more"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? "Show fewer" : `+${hiddenCount} more`}
          </button>
        )}
      </span>
      {lineChanges && (
        <span className="turn-outputs-lines" aria-label="Lines added and removed">
          <span className="turn-outputs-lines-added">+{lineChanges.added}</span>{" "}
          <span className="turn-outputs-lines-removed">−{lineChanges.removed}</span>
        </span>
      )}
      {notable && checksToggle}
      {changeSet && !changeSet.undoneAt && onLoadFileDiff && onRevertFile && (
        <button
          type="button"
          className="turn-outputs-review"
          title="See each change and put back one file or one change"
          onClick={() => {
            setReviewTurnKey(changeSet.turnKey);
            setReviewing(true);
          }}
        >
          {partial ? "Review " + coverage : "Review"}
        </button>
      )}
      {seeChanges && (
        <button
          type="button"
          className="turn-outputs-review"
          title="Show the changed lines beside the conversation"
          onClick={() => dock?.toggle()}
        >
          See changes
        </button>
      )}
      {reviewing && reviewTurnKey && onLoadFileDiff && onRevertFile && (
        <TurnChangesReview
          changeSet={changeSet ?? { turnKey: reviewTurnKey, files: [], canUndo: false }}
          loadFileDiff={onLoadFileDiff}
          revertFile={onRevertFile}
          onClose={() => setReviewing(false)}
        />
      )}
      {changeSet?.undoneAt ? (
        <span className="turn-outputs-undone">{partial ? "Undone · " + coverage : "Undone"}</span>
      ) : changeSet && onUndo ? (
        <button
          type="button"
          className="turn-outputs-undo"
          aria-expanded={confirming}
          title={
            undoBlock ??
            (partial
              ? "Only changes CoWork OS kept a copy for can be undone here. See the full branch for what commands changed."
              : "Put the files this turn changed back as they were")
          }
          onClick={() => {
            setError(null);
            setConfirming((open) => !open);
          }}
        >
          <RotateCcw size={12} aria-hidden="true" />
          {partial ? "Undo " + coverage : "Undo"}
        </button>
      ) : null}
      {files.length > 0 && (onViewAll || (checksToggle && !notable)) && (
        <button
          type="button"
          className="turn-outputs-options"
          aria-label="More file actions"
          title="More file actions"
          aria-expanded={showMore}
          onClick={() => {
            setShowMore(!showMore);
            if (showMore && !notable) setShowChecks(false);
          }}
        >
          <Ellipsis size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      {showMore && !notable && checksToggle}
      {showMore && onViewAll && (
        <button
          type="button"
          className="turn-outputs-view-all"
          title="Open the session file list. Press Esc to return here."
          onClick={() => onViewAll(files[0].path)}
        >
          Session files
        </button>
      )}
      {showMore && noRecord && (
        <span className="turn-outputs-note">
          No Undo here: {files.length === 1 ? "this file was" : "these files were"} made or changed
          by a command or another app, or before a copy could be kept.
        </span>
      )}
      {showChecks && reviews.length > 0 && (
        <FileChecks reviews={reviews} id={checksId} fileCount={files.length} />
      )}
      {confirming && changeSet && !changeSet.undoneAt && (
        <TurnUndoConfirm
          changeSet={changeSet}
          commandCount={commandCount}
          busy={busy}
          error={error ?? undoBlock}
          onConfirm={() => void confirmUndo()}
          onCancel={() => setConfirming(false)}
        />
      )}
      {menu}
    </div>
  );
}
