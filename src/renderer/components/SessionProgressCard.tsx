import { useEffect, useRef, useState } from "react";
import { FileText, RotateCw } from "lucide-react";
import { AWAITING_EVENT_REASON } from "../../shared/run-outcome";
import type { SessionProgressState, Task } from "../../shared/types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { NoticeActions, NoticeMessage, TaskNotice } from "./TaskNotice/TaskNotice";
import { TruncatedText } from "./TruncatedText";

interface SessionProgressCardProps {
  task?: Task;
  onSelectTask?: (taskId: string) => void;
  refreshKey?: string | number;
  /** Leave out the card, for use inside one. */
  messageOnly?: boolean;
}

function statusLabel(progress: SessionProgressState): string {
  if (progress.status === "interrupted") return "Turn interrupted";
  if (progress.waiting?.kind === "approval") return "Approval needed";
  if (progress.waiting?.kind === "input") return "Waiting for your answer";
  if (progress.waiting?.kind === "reconnect") return "Reconnect required";
  if (progress.phase === "completed") return "Completed";
  if (progress.phase === "failed") return "Failed";
  if (progress.phase === "stale") return "Stale session";
  if (progress.phase === "paused") return "Paused";
  if (progress.phase === "blocked") return "Blocked";
  if (progress.phase === "ready") return "Ready";
  return progress.phase === "queued" ? "Queued" : "In progress";
}

/**
 * Whether the session can be recovered from here. A session waiting on an approval or an
 * answer is not stuck: the card in the conversation asks for that decision, and Resume would
 * not answer it.
 */
export function canOfferSessionRecovery(progress: SessionProgressState | undefined): boolean {
  if (!progress) return false;
  if (progress.waiting?.kind === "approval" || progress.waiting?.kind === "input") return false;
  return (
    progress.status === "interrupted" ||
    progress.status === "paused" ||
    progress.status === "blocked"
  );
}

/** The waiting reason, when it adds to the headline (the headline is often that reason). */
export function sessionRecoveryDetail(progress: SessionProgressState): string | undefined {
  const reason = progress.waiting?.reason?.trim();
  if (!reason) return undefined;
  return reason === progress.headline.trim() ? undefined : reason;
}

export function SessionProgressCard({
  task,
  onSelectTask,
  refreshKey,
  messageOnly = false,
}: SessionProgressCardProps) {
  const [loadedProgress, setProgress] = useState<SessionProgressState | undefined>();
  const [busyAction, setBusyAction] = useState<"resume" | "discard" | "checkpoint" | null>(null);
  const busy = busyAction !== null;
  const [actionError, setActionError] = useState<string | null>(null);
  // The task revision a successful discard answered; the card stays hidden until the task changes.
  const [discardedRevision, setDiscardedRevision] = useState<number | null>(null);
  const currentTaskId = useRef(task?.id);
  currentTaskId.current = task?.id;
  useEffect(() => {
    setBusyAction(null);
    setActionError(null);
    setDiscardedRevision(null);
  }, [task?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!task?.id || !window.electronAPI?.getSessionProgress) {
      setProgress(undefined);
      return;
    }
    void window.electronAPI
      .getSessionProgress(task.id)
      .then((next) => {
        if (!cancelled) setProgress(next);
      })
      .catch(() => {
        if (!cancelled) setProgress(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [task?.id, task?.updatedAt, refreshKey]);

  // The interrupted task itself is enough to expose recovery, even when its projection is unavailable.
  // Keep the last projection while a refresh is in flight; drop one loaded for another task.
  const loaded = loadedProgress?.taskId === task?.id ? loadedProgress : undefined;
  const progress: SessionProgressState | undefined =
    loaded ??
    (task?.status === "interrupted"
      ? {
          schemaVersion: 1,
          taskId: task.id,
          status: "interrupted",
          phase: "paused",
          headline: "This turn stopped before finishing.",
          completedSteps: 0,
          totalSteps: 0,
          activeAgentCount: 0,
          pendingApprovals: [],
          pendingInputRequests: [],
          connectionState: "stale",
          updatedAt: task.updatedAt,
        }
      : undefined);
  const canResume = canOfferSessionRecovery(progress);
  const canResumeFromCheckpoint = canResume && Boolean(progress?.resumeFromEventId);

  // The composer status strip owns routine live progress. This card is reserved
  // for the exceptional state where the user can actually recover a session.
  if (!task || !progress) return null;
  // It goes on by itself once the event arrives, so there is nothing to recover.
  const goesOnByItself = task.status === "paused" && task.outcomeReason === AWAITING_EVENT_REASON;
  if (!canResume || goesOnByItself)
    return messageOnly ? (
      <NoticeMessage title={statusLabel(progress)} detail={progress.headline} />
    ) : null;
  if (task.status === "interrupted" && discardedRevision === task.updatedAt)
    return messageOnly ? <NoticeMessage title="Discarded" /> : null;
  const detail = sessionRecoveryDetail(progress);

  const resume = async () => {
    if (!canResume || busy) return;
    setBusyAction("resume");
    setActionError(null);
    try {
      await window.electronAPI.resumeTask(task.id);
      const next = await window.electronAPI.getSessionProgress?.(task.id);
      if (currentTaskId.current === task.id) setProgress(next);
    } catch (cause) {
      if (currentTaskId.current === task.id)
        setActionError(cause instanceof Error ? cause.message : "Unable to resume this session.");
    } finally {
      if (currentTaskId.current === task.id) setBusyAction(null);
    }
  };

  const discard = async () => {
    if (busy || task.status !== "interrupted") return;
    setBusyAction("discard");
    setActionError(null);
    try {
      await window.electronAPI.discardInterruptedTask(task.id, task.updatedAt);
      if (currentTaskId.current === task.id) {
        setProgress(undefined);
        setDiscardedRevision(task.updatedAt);
      }
    } catch (cause) {
      if (currentTaskId.current === task.id)
        setActionError(cause instanceof Error ? cause.message : "Unable to discard this turn.");
    } finally {
      if (currentTaskId.current === task.id) setBusyAction(null);
    }
  };

  const resumeFromCheckpoint = async () => {
    if (!progress.resumeFromEventId || busy || !window.electronAPI?.forkTaskSession) return;
    setBusyAction("checkpoint");
    setActionError(null);
    try {
      const forked = await window.electronAPI.forkTaskSession({
        taskId: task.id,
        branchLabel: "resume",
        fromEventId: progress.resumeFromEventId,
      });
      if (forked?.id) onSelectTask?.(forked.id);
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "Unable to resume from this checkpoint.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const message = (
    <NoticeMessage
      className="session-progress-card"
      label={messageOnly ? "Session recovery" : undefined}
      title={statusLabel(progress)}
      detail={
        <>
          <div className="session-progress-card-headline markdown-content">
            <MarkdownRenderer>{progress.headline}</MarkdownRenderer>
          </div>
          {task.status === "interrupted" && (
            <div>
              {task.error || "The runtime stopped before this turn finished."} Progress and saved
              outputs are preserved.
            </div>
          )}
          {detail ? <div>{detail}</div> : null}
        </>
      }
    >
      {progress.latestArtifact ? (
        <div className="session-progress-card-artifact" title={progress.latestArtifact.path}>
          <FileText size={12} aria-hidden="true" />
          <TruncatedText
            mode="middle"
            text={progress.latestArtifact.path.split(/[\\/]/).pop() ?? ""}
            title={null}
          />
        </div>
      ) : null}
      {actionError ? (
        <div className="session-progress-card-error" role="alert">
          {actionError}
        </div>
      ) : null}
      <NoticeActions>
        <button
          type="button"
          className="notice-btn primary"
          onClick={() => void resume()}
          disabled={busy}
        >
          {busyAction === "resume" ? "Resuming…" : "Resume"}
        </button>
        {canResumeFromCheckpoint ? (
          <button
            type="button"
            className="notice-btn"
            onClick={() => void resumeFromCheckpoint()}
            disabled={busy}
          >
            Resume from checkpoint
          </button>
        ) : null}
        {task.status === "interrupted" && (
          <button
            type="button"
            className="notice-btn"
            disabled={busy}
            onClick={() => void discard()}
          >
            {busyAction === "discard" ? "Discarding…" : "Discard turn"}
          </button>
        )}
      </NoticeActions>
    </NoticeMessage>
  );
  if (messageOnly) return message;
  return (
    <TaskNotice
      tone={progress.status === "interrupted" ? "neutral" : "warning"}
      icon={<RotateCw />}
      className="session-progress-notice"
      label="Session recovery"
    >
      {message}
    </TaskNotice>
  );
}
