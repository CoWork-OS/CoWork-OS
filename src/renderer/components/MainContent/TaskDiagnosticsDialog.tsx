import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { Task, TaskEvent } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import {
  buildIssueReportUrl,
  buildTaskDiagnostics,
  type DiagnosticsAppInfo,
} from "../../utils/task-diagnostics";

import { ModalDialog } from "../ModalDialog";
import "../confirm-dialog.css";

interface TaskDiagnosticsDialogProps {
  task: Task;
  events: readonly TaskEvent[];
  onClose: () => void;
}

/** What went wrong in a session, to copy or paste into a bug report. */
export function TaskDiagnosticsDialog({ task, events, onClose }: TaskDiagnosticsDialogProps) {
  const { language, t } = useTranslation();

  const titleId = useId();
  const [app, setApp] = useState<DiagnosticsAppInfo>({});
  const [status, setStatus] = useState("");
  const canReport = hasHostMethod("openExternal");

  useEffect(() => {
    if (!hasHostMethod("getAppVersion")) return;
    let cancelled = false;
    void window.electronAPI
      .getAppVersion()
      .then((info) => {
        if (!cancelled)
          setApp({ version: info.version, isDev: info.isDev, gitCommit: info.gitCommit });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const report = useMemo(() => buildTaskDiagnostics(task, events, app), [app, events, task]);

  const copyReport = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(report);
      return true;
    } catch {
      setStatus(t("conversationPanel.diagnostics.copyFailed"));
      return false;
    }
  };

  return createPortal(
    <div className="confirm-dialog-overlay" onClick={onClose}>
      <ModalDialog
        onClose={onClose}
        className="confirm-dialog task-diagnostics-dialog"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className="confirm-dialog-title" lang={language}>
          {t("conversationPanel.diagnostics.title")}
        </h2>
        <p className="confirm-dialog-message" lang={language}>
          {t("conversationPanel.diagnostics.message")}
        </p>
        {canReport && (
          <p className="confirm-dialog-message">
            <strong>Report an issue</strong> copies this text and opens a GitHub issue with only the
            app version, system and status codes filled in. Paste the text there yourself.
          </p>
        )}
        <pre
          className="task-diagnostics-report"
          tabIndex={0}
          aria-label={t("conversationPanel.diagnostics.reportLabel")}
        >
          {report}
        </pre>
        {status && (
          <p className="task-diagnostics-status" role="status" lang={language}>
            {status}
          </p>
        )}
        <div className="confirm-dialog-actions" lang={language}>
          <button type="button" className="confirm-dialog-cancel" onClick={onClose}>
            {t("conversationPanel.diagnostics.close")}
          </button>
          <button
            type="button"
            className="confirm-dialog-cancel"
            onClick={async () => {
              if (await copyReport()) setStatus(t("conversationPanel.diagnostics.copied"));
            }}
          >
            {t("conversationPanel.diagnostics.copy")}
          </button>
          {canReport && (
            <button
              type="button"
              className="confirm-dialog-confirm"
              onClick={async () => {
                if (!(await copyReport())) return;
                setStatus(
                  "Copied, but not in the issue yet. Paste it under Diagnostics on the GitHub page that just opened, then submit.",
                );
                await window.electronAPI.openExternal(buildIssueReportUrl(task, app)).catch(() => {
                  setStatus(t("conversationPanel.diagnostics.copiedNoBrowser"));
                });
              }}
            >
              {t("conversationPanel.diagnostics.reportIssue")}
            </button>
          )}
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}
