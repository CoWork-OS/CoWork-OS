import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  FileOutput,
  GitBranch,
  KeyRound,
  ListChecks,
  RefreshCw,
  Users,
  Workflow,
} from "lucide-react";
import type {
  SessionShareSnapshot,
  SessionProgressState,
  Task,
  TaskEvent,
} from "../../shared/types";
import { buildSessionDashboardMetrics } from "../utils/session-dashboard";

interface SessionDashboardCardProps {
  task?: Task;
  events: TaskEvent[];
  refreshKey?: string | number;
  showSummary?: boolean;
  onSelectTask?: (taskId: string) => void;
  onOpenFile?: (path: string) => void;
}

function Metric({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="session-dashboard-metric">
      <span className="session-dashboard-metric-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="session-dashboard-metric-copy">
        <span className="session-dashboard-metric-label">{label}</span>
        <strong>{value}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
    </div>
  );
}

export function SessionDashboardCard({
  task,
  events,
  refreshKey,
  showSummary = true,
  onSelectTask,
  onOpenFile,
}: SessionDashboardCardProps) {
  const [progress, setProgress] = useState<SessionProgressState>();
  const [artifactCount, setArtifactCount] = useState(0);
  const [memberCount, setMemberCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (!task?.id || !showSummary) {
      setProgress(undefined);
      setArtifactCount(0);
      setMemberCount(0);
      return;
    }
    void Promise.all([
      window.electronAPI.getSessionProgress?.(task.id),
      window.electronAPI.listArtifacts(task.id).catch(() => []),
      window.electronAPI
        .getSessionMembers({ taskId: task.id })
        .catch(() => undefined as SessionShareSnapshot | undefined),
    ])
      .then(([nextProgress, artifacts, members]) => {
        if (cancelled) return;
        setProgress(nextProgress);
        setArtifactCount(Array.isArray(artifacts) ? artifacts.length : 0);
        setMemberCount(members?.members.filter((member) => member.status === "active").length || 0);
      })
      .catch(() => {
        if (!cancelled) setProgress(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [task?.id, task?.updatedAt, refreshKey, showSummary]);

  const metrics = useMemo(
    () =>
      task && progress
        ? buildSessionDashboardMetrics(task, progress, events, { artifactCount, memberCount })
        : undefined,
    [artifactCount, events, memberCount, progress, task],
  );

  if (!task) return null;
  const branchLabel = task.branchLabel || (task.branchFromTaskId ? "Branch" : undefined);
  // Secrets a task asks for are answered on the card in the session, not here.
  const hasSessionTools = Boolean(task.branchFromTaskId);

  if (!showSummary && !hasSessionTools) return null;
  if (showSummary && (!progress || !metrics) && !hasSessionTools) return null;

  return (
    <section
      className={`session-dashboard-card${showSummary ? "" : " tools-only"}`}
      aria-label={showSummary ? "Session dashboard" : "Session tools"}
    >
      {showSummary && progress && metrics ? (
        <>
          <div className="session-dashboard-header">
            <div>
              <span className="session-dashboard-eyebrow">
                <ListChecks size={13} /> Session dashboard
              </span>
              <strong>{progress.headline}</strong>
            </div>
            <span className={`session-dashboard-phase ${progress.phase}`}>{progress.phase}</span>
          </div>
          <div className="session-dashboard-grid">
            {metrics.progressPercent !== null ? (
              <Metric
                icon={<CheckCircle2 size={14} />}
                label="Progress"
                value={`${metrics.progressPercent}%`}
                detail={`${metrics.completedSteps}/${metrics.totalSteps} steps`}
              />
            ) : null}
            <Metric
              icon={<FileOutput size={14} />}
              label="Artifacts"
              value={String(metrics.artifactCount)}
              detail="outputs"
            />
            <Metric
              icon={<KeyRound size={14} />}
              label="Approvals"
              value={String(metrics.approvalCount)}
              detail={metrics.approvalCount ? "needs attention" : "clear"}
            />
            <Metric
              icon={<Users size={14} />}
              label="Members"
              value={String(metrics.memberCount)}
              detail="active"
            />
            <Metric
              icon={<Workflow size={14} />}
              label="Automation"
              value={String(metrics.automationRunCount)}
              detail="runs"
            />
            <Metric
              icon={<GitBranch size={14} />}
              label="Workspace"
              value={String(metrics.workspaceChangeCount)}
              detail={branchLabel || "changes"}
            />
          </div>
        </>
      ) : null}
      {showSummary && metrics && metrics.recentChanges.length > 0 ? (
        <div className="session-dashboard-changes">
          <span className="session-dashboard-section-label">Recent workspace changes</span>
          {metrics.recentChanges.map(({ id, label, path, deleted }) => (
            <button
              type="button"
              className="session-dashboard-change"
              key={id}
              title={path}
              onClick={() => path && onOpenFile?.(path)}
              disabled={!path || deleted || !onOpenFile}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {task.branchFromTaskId && onSelectTask ? (
        <button
          type="button"
          className="session-dashboard-branch"
          onClick={() => onSelectTask(task.branchFromTaskId!)}
        >
          <GitBranch size={13} /> Open parent session
        </button>
      ) : null}
      {showSummary && metrics && metrics.approvalCount > 0 ? (
        <span className="session-dashboard-refresh-hint">
          <RefreshCw size={11} /> Approval or input is waiting in this session
        </span>
      ) : null}
    </section>
  );
}
