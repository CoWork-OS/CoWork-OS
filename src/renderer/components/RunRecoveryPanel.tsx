import { useRef, useState } from "react";
import {
  canRetryVerification,
  type AttemptResolution,
  type RecoveryCommand,
  type RecoveryResult,
} from "../../shared/run-recovery";
import { classifyRunOutcome } from "../../shared/run-outcome";
import type { Task } from "../../shared/types";
import { NoticeActions, NoticeMessage, TaskNotice } from "./TaskNotice/TaskNotice";
import "./run-recovery-panel.css";

export function RunRecoveryPanel({
  task,
  onChanged,
}: {
  task: Task;
  onChanged?: () => void | Promise<void>;
}) {
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RecoveryResult>();
  const [error, setError] = useState("");
  const [selection, setSelection] = useState<AttemptResolution>();
  const retry = canRetryVerification(task);
  if (!retry && classifyRunOutcome(task).nextAction !== "reconcile") return null;
  if (typeof window !== "undefined" && !window.electronAPI?.recoverTaskRun) return null;
  const ref = { taskId: task.id, runId: task.runId ?? task.id, runRevision: task.runRevision ?? 0 };
  const run = async (command: RecoveryCommand) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await window.electronAPI.recoverTaskRun(command);
      setResult(updated);
      setSelection(undefined);
      if (command.action !== "inspect") await onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The run could not be refreshed.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <TaskNotice tone="warning" className="run-recovery" label="Run recovery" busy={busy}>
      <NoticeMessage
        title={retry ? "Independent verification" : "Check outstanding changes"}
        detail={
          <span role="status">
            {result?.message ??
              (retry
                ? "Check the saved work again without running the original task."
                : "A tool may have made a change. Check the destination before trying again.")}
          </span>
        }
      >
        {error && <span role="alert">{error}</span>}
        {result && result.pending.length > 0 && (
          <ul aria-label="Changes awaiting confirmation">
            {result.pending.map((change) => {
              const choose = (decision: AttemptResolution["decision"]) =>
                setSelection({
                  decision,
                  attemptId: change.attemptId,
                  operationId: change.operationId,
                });
              const confirming = selection?.attemptId === change.attemptId;
              return (
                <li key={change.attemptId}>
                  <div className="run-recovery-change">
                    <strong>
                      {change.toolName}
                      {change.target ? " · " + change.target : ""}
                    </strong>
                    <span className="notice-detail">
                      {new Date(change.startedAt).toLocaleString()} · {change.attemptId.slice(0, 8)}
                    </span>
                  </div>
                  {!change.canResolve ? (
                    <span>Waiting for the tool to stop</span>
                  ) : confirming ? (
                    <div className="notice-actions">
                      <span>
                        {selection.decision === "observed"
                          ? "I verified the change happened."
                          : "I verified no change happened."}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        className="notice-btn"
                        onClick={() => setSelection(undefined)}
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="notice-btn primary"
                        onClick={() => void run({ ...ref, ...selection, action: "resolve" })}
                      >
                        Save decision
                      </button>
                    </div>
                  ) : (
                    <div className="notice-actions">
                      <button
                        type="button"
                        disabled={busy}
                        className="notice-btn"
                        onClick={() => choose("observed")}
                      >
                        Change confirmed
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="notice-btn"
                        onClick={() => choose("not_applied")}
                      >
                        No change
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <NoticeActions>
          {!retry && result && !result.pending.length && result.runRevision === ref.runRevision && (
            <button
              type="button"
              className="notice-btn primary"
              disabled={busy}
              onClick={() => void run({ ...ref, action: "finish_review" })}
            >
              Finish review
            </button>
          )}
          <button
            type="button"
            className={`notice-btn${result ? "" : " primary"}`}
            disabled={busy}
            onClick={() => void run({ ...ref, action: retry ? "retry_verification" : "inspect" })}
          >
            {busy
              ? retry
                ? "Verifying…"
                : "Checking…"
              : retry
                ? "Retry verification"
                : result
                  ? "Refresh"
                  : "Inspect changes"}
          </button>
        </NoticeActions>
      </NoticeMessage>
    </TaskNotice>
  );
}
