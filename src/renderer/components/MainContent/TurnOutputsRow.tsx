import { useTranslation } from "../../i18n/useTranslation";
import { translate } from "../../i18n/catalog";
import { useId, useMemo, useState } from "react";
import { artifactTabLabels } from "../../utils/artifact-tabs";
import { TurnChangesReview } from "../TurnChangesReview/TurnChangesReview";
import { ChevronDown, RefreshCw, RotateCcw } from "lucide-react";
import {
  artifactChecks,
  artifactReviewLabel,
  describeArtifactFinding,
  describeClearedFinding,
  hasArtifactDefect,
  reviewLimits,
  type ArtifactReview,
} from "../../../shared/artifact-review";
import type { SupportedLanguage } from "../../i18n";
import {
  conversationFlowCopy,
  describeKeepCurrentEveryLocalized,
  getTurnFileUndoBlockText,
} from "../../i18n/conversation-flow";

import {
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

export function describeTurnOutputs(
  files: TurnOutputFile[],
  language: SupportedLanguage = "en",
): string {
  const copy = conversationFlowCopy[language].turnOutputs;
  const count = files.length;
  if (files.every((file) => file.action === "updated")) return copy.updatedFiles(count);
  // A turn that both made and edited files: "Created" would call the edited ones new.
  if (files.some((file) => file.action === "updated")) return copy.changedFiles(count);
  return copy.createdFiles(count);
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
export function describeUndoBlock(
  changeSet: TurnChangeSet,
  language: SupportedLanguage = "en",
): string | null {
  if (changeSet.undoneAt) return translate(language, "conversationFlow.turnOutputs.alreadyUndone");
  const blocked = changeSet.files.filter((file) => file.blocked);
  if (blocked.length === 0) return null;
  const first = blocked[0];
  const more =
    blocked.length > 1
      ? translate(language, "conversationFlow.turnOutputs.andMore", { count: blocked.length - 1 })
      : "";
  return translate(language, "conversationFlow.turnOutputs.cantUndo", {
    fileName: getFileName(first.displayPath),
    blockText: getTurnFileUndoBlockText(first.blocked!, language),
    more,
  });
}

/**
 * Confirm before putting a turn's files back: lists each file with what happens to it.
 */
function TurnUndoConfirm({
  changeSet,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  changeSet: TurnChangeSet;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { language, t } = useTranslation();
  const copy = conversationFlowCopy[language].turnOutputs;
  return (
    <div
      className="turn-undo-confirm"
      role="group"
      aria-label={t("conversationFlow.turnOutputs.undoConfirmAria")}
    >
      <div className="turn-undo-confirm-title" lang={language}>
        {changeSet.files.length === 1
          ? t("conversationFlow.turnOutputs.undoConfirmTitleOne")
          : t("conversationFlow.turnOutputs.undoConfirmTitleMany", {
              count: changeSet.files.length,
            })}
      </div>
      <ul className="turn-undo-files">
        {changeSet.files.map((file) => (
          <li key={file.path} className="turn-undo-file" title={file.path}>
            <TruncatedText className="turn-undo-file-name" mode="start" text={file.displayPath} />
            <span className="turn-undo-file-meta">
              {file.kind === "created"
                ? t("conversationFlow.turnOutputs.movesToTrash")
                : copy.kindText[file.kind]}
              {typeof file.added === "number" && typeof file.removed === "number"
                ? ` · +${file.added} −${file.removed}`
                : ""}
              {file.blocked ? ` · ${getTurnFileUndoBlockText(file.blocked, language)}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <div className="turn-undo-confirm-note" lang={language}>
        {t("conversationFlow.turnOutputs.undoConfirmNote")}
      </div>
      {error && (
        <div className="turn-undo-confirm-error" role="alert">
          {error}
        </div>
      )}
      <div className="turn-undo-confirm-actions">
        <button
          type="button"
          className="turn-undo-confirm-primary"
          lang={language}
          onClick={onConfirm}
          disabled={busy || !changeSet.canUndo}
        >
          {busy
            ? t("conversationFlow.turnOutputs.undoing")
            : t("conversationFlow.turnOutputs.undoChanges")}
        </button>
        <button
          type="button"
          className="turn-undo-confirm-cancel"
          lang={language}
          onClick={onCancel}
          disabled={busy}
        >
          {t("conversationFlow.turnOutputs.cancel")}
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
  const { language, t } = useTranslation();

  return (
    <div
      id={id}
      className="turn-file-checks"
      role="region"
      aria-label={t("conversationFlow.turnOutputs.checksAria")}
    >
      {fileCount > reviews.length && (
        <p lang={language}>
          {t("conversationFlow.turnOutputs.checksAvailable", {
            shown: reviews.length,
            total: fileCount,
          })}
        </p>
      )}
      {reviews.map((review) => (
        <section key={review.path}>
          <div className="turn-check-heading">
            <strong>{review.path}</strong>
            {review.sha256 && (
              <span title={t("conversationFlow.turnOutputs.shaTitle", { sha: review.sha256 })}>
                {t("conversationFlow.turnOutputs.atDelivery", { short: review.sha256.slice(0, 8) })}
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
              <strong lang={language}>{t("conversationFlow.turnOutputs.clearedOnRecheck")}</strong>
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
  workspacePath,
  onOpenFile,
  onViewAll,
  changeSet,
  onUndo,
  onLoadFileDiff,
  onRevertFile,
}: {
  files: TurnOutputFile[];
  workspacePath: string;
  onOpenFile: (path: string) => void;
  onViewAll?: (primaryPath: string) => void;
  /** What the turn changed through the file tools, when recorded; enables Undo. */
  changeSet?: TurnChangeSet;
  onUndo?: () => Promise<TurnChangesUndoResult>;
  /** Review the turn's changes file by file and put back one file or one change. */
  onLoadFileDiff?: (path: string) => Promise<TurnFileDiff | null>;
  onRevertFile?: (
    path: string,
    hunk?: { index: number; key: string },
  ) => Promise<TurnFileRevertResult>;
}) {
  const { openFileActionMenu, menu } = useFileActionMenu({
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
  const checksId = useId();
  const { language, t } = useTranslation();

  const reviews = changeSet?.undoneAt
    ? []
    : files.flatMap((file) => (file.review ? [file.review] : []));
  const labels = useMemo(() => artifactTabLabels(files), [files]);
  if (files.length === 0) return null;
  const lineChanges = changeSet ? summarizeLineChanges(changeSet.files) : null;
  const undoBlock = changeSet ? describeUndoBlock(changeSet, language) : null;
  const confirmUndo = async () => {
    if (!onUndo) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onUndo();
      if (result.ok) setConfirming(false);
      else setError(result.error || t("conversationFlow.turnOutputs.undoFailed"));
    } finally {
      setBusy(false);
    }
  };
  const visibleFiles = expanded ? files : files.slice(0, MAX_VISIBLE_FILES);
  const hiddenCount = files.length - MAX_VISIBLE_FILES;

  return (
    <div
      className="turn-outputs"
      role="group"
      aria-label={t("conversationFlow.turnOutputs.filesAria")}
    >
      <span className="turn-outputs-label" lang={language}>
        {describeTurnOutputs(files, language)}
      </span>
      <span className="turn-outputs-files">
        {visibleFiles.map((file) => {
          const kept = keepCurrent?.keptCurrent(file.path);
          const keptText = kept?.enabled
            ? t("conversationFlow.turnOutputs.keptCurrent", {
                every: describeKeepCurrentEveryLocalized(kept.settings, language),
              })
            : "";
          return (
            <button
              key={file.path}
              type="button"
              className="turn-outputs-file"
              onClick={() => onOpenFile(file.path)}
              onContextMenu={(event) => openFileActionMenu(event, file.path)}
              title={`${file.path}${keptText ? `\n${keptText}` : ""}\n\n${t("conversationFlow.turnOutputs.openHint")}`}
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
            lang={language}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded
              ? t("conversationFlow.turnOutputs.showFewer")
              : t("conversationFlow.turnOutputs.moreCount", { count: hiddenCount })}
          </button>
        )}
      </span>
      {lineChanges && (
        <span
          className="turn-outputs-lines"
          aria-label={t("conversationFlow.turnOutputs.linesAria")}
        >
          <span className="turn-outputs-lines-added">+{lineChanges.added}</span>{" "}
          <span className="turn-outputs-lines-removed">−{lineChanges.removed}</span>
        </span>
      )}
      {reviews.length > 0 && (
        <button
          type="button"
          className="turn-check-toggle"
          data-attention={reviews.some(hasArtifactDefect)}
          aria-expanded={showChecks}
          aria-controls={showChecks ? checksId : undefined}
          title={t("conversationFlow.turnOutputs.checksTitle")}
          onClick={() => setShowChecks(!showChecks)}
        >
          {artifactReviewLabel(reviews)}
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      )}
      {onViewAll && (
        <button
          type="button"
          className="turn-outputs-view-all"
          lang={language}
          onClick={() => onViewAll(files[0].path)}
        >
          {t("conversationFlow.turnOutputs.sessionFiles")}
        </button>
      )}
      {changeSet && !changeSet.undoneAt && onLoadFileDiff && onRevertFile && (
        <button
          type="button"
          className="turn-outputs-review"
          lang={language}
          title={t("conversationFlow.turnOutputs.reviewTitle")}
          onClick={() => {
            setReviewTurnKey(changeSet.turnKey);
            setReviewing(true);
          }}
        >
          {t("conversationFlow.turnOutputs.review")}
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
        <span className="turn-outputs-undone" lang={language}>
          {t("conversationFlow.turnOutputs.undone")}
        </span>
      ) : changeSet && onUndo ? (
        <button
          type="button"
          className="turn-outputs-undo"
          lang={language}
          aria-expanded={confirming}
          title={undoBlock ?? t("conversationFlow.turnOutputs.undoTitle")}
          onClick={() => {
            setError(null);
            setConfirming((open) => !open);
          }}
        >
          <RotateCcw size={12} aria-hidden="true" />
          {t("conversationFlow.turnOutputs.undo")}
        </button>
      ) : null}
      {showChecks && reviews.length > 0 && (
        <FileChecks reviews={reviews} id={checksId} fileCount={files.length} />
      )}
      {confirming && changeSet && !changeSet.undoneAt && (
        <TurnUndoConfirm
          changeSet={changeSet}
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
