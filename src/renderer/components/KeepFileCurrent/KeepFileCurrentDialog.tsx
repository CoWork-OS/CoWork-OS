import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_KEEP_CURRENT_TIME,
  KEEP_CURRENT_EVERY_OPTIONS,
  buildKeepCurrentRoutineCreate,
  buildKeepCurrentRoutineUpdate,
  describeKeepCurrentEvery,
  isValidKeepCurrentTime,
  type KeepCurrentEvery,
  type KeepCurrentRoutineLike,
  type KeepCurrentRunIn,
  type KeptCurrentFile,
} from "../../../shared/keep-file-current";
import { ModalDialog } from "../ModalDialog";
import "../confirm-dialog.css";
import "./keep-file-current.css";

const EVERY_LABEL: Record<KeepCurrentEvery, string> = {
  hourly: "Every hour",
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Every Monday",
};

interface KeepFileCurrentDialogProps {
  /** Workspace-relative path of the file. */
  relativePath: string;
  kept: KeptCurrentFile | null;
  workspaceId: string;
  sourceTask: { id: string; title: string; assignedAgentRoleId?: string };
  deeplink?: string;
  onClose: () => void;
  /** Called after a routine was created, changed or removed. */
  onChanged: () => void | Promise<void>;
}

interface LastRun {
  startedAt: number;
  status?: string;
}

function describeLastRun(run: LastRun | null, now = Date.now()): string {
  if (!run) return "Not updated yet.";
  const minutes = Math.round((now - run.startedAt) / 60000);
  const when =
    minutes < 1
      ? "just now"
      : minutes < 60
        ? `${minutes} min ago`
        : minutes < 60 * 24
          ? `${Math.round(minutes / 60)} h ago`
          : new Date(run.startedAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            });
  const failed = run.status === "failed" || run.status === "error";
  return failed ? `Last update failed ${when}.` : `Last updated ${when}.`;
}

/**
 * Set a file to be updated on a schedule, or change or stop that. Saves an ordinary routine
 * tied to the file, so it also shows with the person's other routines.
 */
export function KeepFileCurrentDialog({
  relativePath,
  kept,
  workspaceId,
  sourceTask,
  deeplink,
  onClose,
  onChanged,
}: KeepFileCurrentDialogProps) {
  const titleId = useId();
  const [every, setEvery] = useState<KeepCurrentEvery>(kept?.settings.every ?? "daily");
  const [time, setTime] = useState(kept?.settings.time ?? DEFAULT_KEEP_CURRENT_TIME);
  const [runIn, setRunIn] = useState<KeepCurrentRunIn>(kept?.settings.runIn ?? "this_session");
  const [notes, setNotes] = useState(kept?.settings.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const fileName = relativePath.slice(relativePath.lastIndexOf("/") + 1) || relativePath;
  const routineId = kept?.routineId;

  useEffect(() => {
    if (!routineId) return;
    let cancelled = false;
    void window.electronAPI
      .listRoutineRuns(routineId, 1)
      .then((runs) => {
        const run = Array.isArray(runs) ? runs[0] : null;
        if (!cancelled && run && typeof run.startedAt === "number") {
          setLastRun({ startedAt: run.startedAt, status: run.status });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [routineId]);

  const timeValid = every === "hourly" || isValidKeepCurrentTime(time);
  const settings = { every, time, runIn, notes };

  const run = async (action: () => Promise<void>, failure: string) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (actionError) {
      setError(actionError instanceof Error && actionError.message ? actionError.message : failure);
    } finally {
      setBusy(false);
    }
  };

  const params = { relativePath, workspaceId, settings, sourceTask, deeplink };

  const save = () =>
    run(async () => {
      if (routineId) {
        const routine = (await window.electronAPI.getRoutine(routineId)) as
          | KeepCurrentRoutineLike
          | null
          | undefined;
        if (!routine) throw new Error("This file is no longer kept current. Close and try again.");
        const updated = await window.electronAPI.updateRoutine(
          routineId,
          buildKeepCurrentRoutineUpdate(routine, params),
        );
        if (!updated) throw new Error("Could not save the changes.");
      } else {
        const created = await window.electronAPI.createRoutine(
          buildKeepCurrentRoutineCreate(params),
        );
        if (!created?.id) throw new Error("Could not set this file to be kept current.");
      }
      await onChanged();
      onClose();
    }, "Could not save the changes.");

  const updateNow = () =>
    run(async () => {
      if (!routineId) return;
      const started = await window.electronAPI.runRoutineNow(routineId);
      if (!started) throw new Error("Could not start an update. Try again.");
      setStatus(
        kept?.settings.runIn === "this_session"
          ? "Updating it now in this session."
          : "Updating it now in a new session.",
      );
      setLastRun({ startedAt: Date.now(), status: "running" });
    }, "Could not start an update.");

  const stop = () =>
    run(async () => {
      if (!routineId) return;
      const removed = await window.electronAPI.removeRoutine(routineId);
      if (!removed) throw new Error("Could not stop updating this file.");
      await onChanged();
      onClose();
    }, "Could not stop updating this file.");

  return createPortal(
    <div className="confirm-dialog-overlay" onClick={busy ? undefined : onClose}>
      <ModalDialog
        onClose={busy ? () => undefined : onClose}
        className="confirm-dialog keep-current-dialog"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className="confirm-dialog-title">
          Keep {fileName} current
        </h2>
        <p className="confirm-dialog-message">
          {kept
            ? kept.enabled
              ? `${describeKeepCurrentEvery(kept.settings)}, the agent updates this file. ${describeLastRun(lastRun)}`
              : `Updating this file is paused in Routines. ${describeLastRun(lastRun)}`
            : "The agent updates this file on a schedule, the same way it made it. Updates run while CoWork OS is open."}
        </p>

        <div className="keep-current-fields">
          <div className="keep-current-row">
            <label className="keep-current-label" htmlFor={`${titleId}-every`}>
              Update
            </label>
            <select
              id={`${titleId}-every`}
              className="keep-current-select"
              value={every}
              onChange={(event) => setEvery(event.target.value as KeepCurrentEvery)}
              disabled={busy}
            >
              {KEEP_CURRENT_EVERY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {EVERY_LABEL[option]}
                </option>
              ))}
            </select>
            {every !== "hourly" && (
              <input
                type="time"
                className="keep-current-time"
                aria-label="At"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                disabled={busy}
              />
            )}
          </div>

          <fieldset className="keep-current-run-in" disabled={busy}>
            <legend className="keep-current-label">Run each update</legend>
            <label>
              <input
                type="radio"
                name={`${titleId}-run-in`}
                checked={runIn === "this_session"}
                onChange={() => setRunIn("this_session")}
              />
              <span>
                In this session
                <small>
                  It follows up here, so it knows how the file was made, with this session's access
                  settings.
                </small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name={`${titleId}-run-in`}
                checked={runIn === "new_session"}
                onChange={() => setRunIn("new_session")}
              />
              <span>
                In a new session each time
                <small>
                  Keeps this session quiet. Each update starts from the file itself, with your
                  settings for new sessions.
                </small>
              </span>
            </label>
          </fieldset>

          <label className="keep-current-notes">
            <span className="keep-current-label">Anything to keep in mind (optional)</span>
            <textarea
              className="confirm-dialog-input keep-current-notes-input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="For example: use last week's numbers, keep the summary under 100 words"
              rows={3}
              maxLength={2000}
              disabled={busy}
            />
          </label>
        </div>

        {(error || status) && (
          <p
            className={`keep-current-status${error ? " is-error" : ""}`}
            role={error ? "alert" : "status"}
          >
            {error || status}
          </p>
        )}

        <div className="confirm-dialog-actions keep-current-actions">
          {kept && (
            <button
              type="button"
              className="confirm-dialog-cancel keep-current-stop"
              onClick={() => void stop()}
              disabled={busy}
            >
              Stop updating
            </button>
          )}
          <span className="keep-current-actions-spacer" />
          {kept ? (
            <button
              type="button"
              className="confirm-dialog-cancel"
              onClick={() => void updateNow()}
              disabled={busy || !kept.enabled}
            >
              Update now
            </button>
          ) : (
            <button
              type="button"
              className="confirm-dialog-cancel"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="confirm-dialog-confirm"
            onClick={() => void save()}
            disabled={busy || !timeValid}
          >
            {kept ? "Save" : "Keep current"}
          </button>
        </div>
      </ModalDialog>
    </div>,
    document.body,
  );
}
