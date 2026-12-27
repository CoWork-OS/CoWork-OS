import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { buildLineDiff } from "../../../shared/line-diff";
import type {
  TurnChangeSet,
  TurnFileDiff,
  TurnFileRevertResult,
} from "../../../shared/turn-changes";
import { getLanguage } from "../../i18n";
import { getTurnFileUndoBlockText } from "../../i18n/conversation-flow";
import { useTranslation } from "../../i18n/useTranslation";
import { translate, type Translator } from "../../i18n/catalog";
import "./turn-changes-review.css";
import { TruncatedText } from "../TruncatedText";

/**
 * Error shown when a revert fails. The host's own error words stay literal; only the local
 * fallback is resolved, in the language current when the revert completes (an in-flight
 * revert must not reuse the translator captured when it started).
 */
export function revertErrorMessage(result: TurnFileRevertResult): string {
  return result.error || translate(getLanguage(), "rightPanel.turnChanges.revertError");
}

function notTextNote(notText: NonNullable<TurnFileDiff["notText"]>, t: Translator): string {
  switch (notText) {
    case "binary":
      return t("rightPanel.turnChanges.notText.binary");
    case "too_large":
      return t("rightPanel.turnChanges.notText.tooLarge");
    case "not_kept":
      return t("rightPanel.turnChanges.notText.notKept");
  }
}

/** One file's changes with "Revert" on each change and on the whole file. */
function FileChanges({
  diff,
  busy,
  onRevert,
}: {
  diff: TurnFileDiff;
  busy: boolean;
  onRevert: (hunk?: { index: number; key: string }) => void;
}) {
  const { language, t } = useTranslation();
  const hasText = typeof diff.before === "string" && typeof diff.after === "string";
  const review = useMemo(
    () => (hasText ? buildLineDiff(diff.before!, diff.after!) : null),
    [hasText, diff.before, diff.after],
  );
  const rows = review?.rows;
  const hunks = review?.hunks;
  const canRevert = !diff.blocked;
  const byHunk = Boolean(hunks && hunks.length > 1 && canRevert && diff.kind === "modified");
  const blockText = diff.blocked ? getTurnFileUndoBlockText(diff.blocked, language) : "";

  return (
    <div className="tcr-file">
      <div className="tcr-file-head">
        <span className="tcr-file-name" title={diff.path}>
          {diff.displayPath}
        </span>
        <button
          type="button"
          className="tcr-revert-file"
          disabled={!canRevert || busy}
          title={
            diff.blocked
              ? t("rightPanel.turnChanges.blockedText", { blockText })
              : diff.kind === "created"
                ? t("rightPanel.turnChanges.revertFileTitleCreated")
                : t("rightPanel.turnChanges.revertFileTitleModified")
          }
          onClick={() => onRevert()}
          lang={language}
        >
          {diff.kind === "created"
            ? t("rightPanel.turnChanges.removeFile")
            : t("rightPanel.turnChanges.revertFile")}
        </button>
      </div>
      {diff.blocked && (
        <p className="tcr-note" lang={language}>
          {t("rightPanel.turnChanges.blockedText", { blockText })}.
        </p>
      )}
      {diff.notText && (
        <p className="tcr-note" lang={language}>
          {notTextNote(diff.notText, t)}
        </p>
      )}
      {hasText && !rows && (
        <p className="tcr-note" lang={language}>
          {t("rightPanel.turnChanges.tooMuchChange")}
        </p>
      )}
      {rows && (
        <div
          className="tcr-diff"
          role="table"
          aria-label={t("rightPanel.turnChanges.changesInAria", { path: diff.displayPath })}
        >
          {rows.map((row, i) => {
            if (row.kind === "fold") {
              return (
                <div key={i} className="tcr-row tcr-fold" role="row" lang={language}>
                  {row.count === 1
                    ? t("rightPanel.turnChanges.unchangedLineOne", { count: row.count })
                    : t("rightPanel.turnChanges.unchangedLineMany", { count: row.count })}
                </div>
              );
            }
            const startsHunk =
              byHunk &&
              row.kind !== "context" &&
              (i === 0 || rows[i - 1].kind === "context" || rows[i - 1].kind === "fold");
            const hunk = startsHunk && hunks ? hunks[row.hunk] : undefined;
            return (
              <div key={i} className={`tcr-row tcr-${row.kind}`} role="row">
                <span className="tcr-sign" aria-hidden="true">
                  {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " "}
                </span>
                <span className="tcr-text">{row.text || " "}</span>
                {hunk && (
                  <button
                    type="button"
                    className="tcr-revert-hunk"
                    disabled={busy}
                    title={t("rightPanel.turnChanges.revertHunkTitle")}
                    onClick={() => onRevert({ index: hunk.index, key: hunk.key })}
                    lang={language}
                  >
                    {t("rightPanel.turnChanges.revertHunk")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface TurnChangesReviewProps {
  changeSet: TurnChangeSet;
  loadFileDiff: (path: string) => Promise<TurnFileDiff | null>;
  revertFile: (
    path: string,
    hunk?: { index: number; key: string },
  ) => Promise<TurnFileRevertResult>;
  onClose: () => void;
}

/**
 * Review a turn's file changes and put back a single file, or a single change in a file. The
 * agent is told what you put back on its next turn. Exported without the portal so server-
 * rendered tests can exercise the dialog (the server renderer does not support portals).
 */
export function TurnChangesReviewDialog({
  changeSet,
  loadFileDiff,
  revertFile,
  onClose,
}: TurnChangesReviewProps) {
  const { language, t } = useTranslation();
  const files = changeSet.files;
  const [selected, setSelected] = useState<string | null>(files[0]?.path ?? null);
  const [diff, setDiff] = useState<TurnFileDiff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selected && !files.some((file) => file.path === selected)) {
      setSelected(files[0]?.path ?? null);
    }
  }, [files, selected]);

  const reload = useCallback(async () => {
    if (!selected) {
      setDiff(null);
      return;
    }
    setDiff(await loadFileDiff(selected));
  }, [selected, loadFileDiff]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const revert = async (hunk?: { index: number; key: string }) => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const result = await revertFile(selected, hunk);
      if (!result.ok) setError(revertErrorMessage(result));
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="tcr-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="tcr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("rightPanel.turnChanges.title")}
      >
        <div className="tcr-header">
          <span className="tcr-title" lang={language}>
            {t("rightPanel.turnChanges.title")}
          </span>
          <button
            type="button"
            className="tcr-close"
            aria-label={t("rightPanel.turnChanges.close")}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {files.length === 0 ? (
          <p className="tcr-empty" lang={language}>
            {t("rightPanel.turnChanges.empty")}
          </p>
        ) : (
          <div className="tcr-body">
            <ul className="tcr-files" aria-label={t("rightPanel.turnChanges.filesAria")}>
              {files.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    className={`tcr-file-item${file.path === selected ? " selected" : ""}`}
                    aria-current={file.path === selected}
                    title={file.path}
                    onClick={() => setSelected(file.path)}
                  >
                    <TruncatedText
                      className="tcr-file-item-name"
                      mode="start"
                      text={file.displayPath}
                    />
                    {typeof file.added === "number" && typeof file.removed === "number" && (
                      <span className="tcr-file-item-lines">
                        <span className="tcr-added-count">+{file.added}</span>{" "}
                        <span className="tcr-removed-count">−{file.removed}</span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <div className="tcr-main">
              {error && (
                <p className="tcr-error" role="alert">
                  {error}
                </p>
              )}
              {diff ? (
                <FileChanges diff={diff} busy={busy} onRevert={(hunk) => void revert(hunk)} />
              ) : (
                <p className="tcr-note" lang={language}>
                  {t("rightPanel.turnChanges.loading")}
                </p>
              )}
            </div>
          </div>
        )}
        <p className="tcr-footer" lang={language}>
          {t("rightPanel.turnChanges.footer")}
        </p>
      </div>
    </div>
  );
}

/**
 * Review a turn's file changes in a portal over the app. The dialog itself lives in
 * TurnChangesReviewDialog so it can be server-rendered in tests.
 */
export function TurnChangesReview(props: TurnChangesReviewProps) {
  return createPortal(<TurnChangesReviewDialog {...props} />, document.body);
}
