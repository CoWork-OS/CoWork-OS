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

  const copy = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(report);
      return true;
    } catch {
      setStatus("Could not copy. Select the text and copy it instead.");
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
        <h2 id={titleId} className="confirm-dialog-title">
          Session diagnostics
        </h2>
        <p className="confirm-dialog-message">
          The app version, model, settings and errors for this session. Your messages and files
          aren't included, and folder names, emails and anything that looks like a key are masked.
          Error text is shown as the model or tool wrote it and can quote parts of your work, so
          read it before you share it.
        </p>
        {canReport && (
          <p className="confirm-dialog-message">
            <strong>Report an issue</strong> copies this text and opens a GitHub issue with only the
            app version, system and status codes filled in. Paste the text there yourself.
          </p>
        )}
        <pre className="task-diagnostics-report" tabIndex={0} aria-label="Diagnostics">
          {report}
        </pre>
        {status && (
          <p className="task-diagnostics-status" role="status">
            {status}
          </p>
        )}
        <div className="confirm-dialog-actions">
          <button type="button" className="confirm-dialog-cancel" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="confirm-dialog-cancel"
            onClick={async () => {
              if (await copy()) setStatus("Copied.");
            }}
          >
            Copy
          </button>
          {canReport && (
            <button
              type="button"
              className="confirm-dialog-confirm"
              onClick={async () => {
                if (!(await copy())) return;
                setStatus(
                  "Copied, but not in the issue yet. Paste it under Diagnostics on the GitHub page that just opened, then submit.",
                );
                await window.electronAPI.openExternal(buildIssueReportUrl(task, app)).catch(() => {
                  setStatus("Copied, but the browser did not open.");
                });
              }}
            >
              Report an issue
            </button>
          )}
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}
