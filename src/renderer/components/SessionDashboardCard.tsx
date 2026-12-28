import { hasHostMethods } from "../host/browser-capabilities";
import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileOutput,
  GitBranch,
  KeyRound,
  ListChecks,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  Users,
  Workflow,
} from "lucide-react";
import type {
  SessionShareSnapshot,
  SessionProgressState,
  Task,
  TaskEvent,
} from "../../shared/types";
import type {
  LocalPreviewCommandTemplate,
  LocalPreviewProcessInfo,
  LocalPreviewTemplateId,
} from "../../shared/local-preview";
import { buildSessionDashboardMetrics } from "../utils/session-dashboard";
import { hasLocalPreviewDevScript } from "../utils/session-sidebar-visibility";
import { taskFilePath, taskFilePrefix } from "../utils/task-file-path";
import { ipcErrorMessage } from "../utils/ipc-error-message";

interface SessionDashboardCardProps {
  task?: Task;
  events: TaskEvent[];
  refreshKey?: string | number;
  showSummary?: boolean;
  onSelectTask?: (taskId: string) => void;
  onOpenFile?: (path: string) => void;
  workspacePath?: string;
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
  workspacePath,
}: SessionDashboardCardProps) {
  const [progress, setProgress] = useState<SessionProgressState>();
  const [artifactCount, setArtifactCount] = useState(0);
  const [memberCount, setMemberCount] = useState(0);
  const [preview, setPreview] = useState<LocalPreviewProcessInfo>();
  const [previewTemplates, setPreviewTemplates] = useState<LocalPreviewCommandTemplate[]>([]);
  const [hasDevScript, setHasDevScript] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewTemplateId, setPreviewTemplateId] = useState<LocalPreviewTemplateId>("npm-dev");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    if (
      !task?.id ||
      !workspacePath ||
      !hasHostMethods("listLocalPreviewTemplates", "listLocalPreviews")
    ) {
      setPreview(undefined);
      setPreviewTemplates([]);
      setHasDevScript(false);
      return;
    }
    void Promise.all([
      window.electronAPI.listLocalPreviewTemplates().catch(() => []),
      window.electronAPI.listLocalPreviews(task.workspaceId).catch(() => []),
    ]).then(([templates, previews]) => {
      if (cancelled) return;
      const nextTemplates = Array.isArray(templates) ? templates : [];
      const taskPreviews = Array.isArray(previews)
        ? previews.filter((candidate) => candidate.taskId === task.id)
        : [];
      const nextPreview =
        taskPreviews.find(
          (candidate) => candidate.status === "ready" || candidate.status === "starting",
        ) ?? taskPreviews.at(-1);
      setPreviewTemplates(nextTemplates);
      setPreview(nextPreview);
      setPreviewTemplateId(nextPreview?.templateId || nextTemplates[0]?.id || "npm-dev");
      setPreviewError(null);
    });
    return () => {
      cancelled = true;
    };
  }, [task?.id, task?.workspaceId, workspacePath, refreshKey]);

  const manifest = taskFilePath(taskFilePrefix(workspacePath, task), workspacePath, "package.json");
  useEffect(() => {
    let cancelled = false;
    if (!workspacePath || !manifest || !window.electronAPI?.readFileForViewer) {
      setHasDevScript(false);
      return;
    }
    void window.electronAPI
      .readFileForViewer(manifest, workspacePath, { includeImageContent: false })
      .then((result) => {
        if (cancelled) return;
        if (!result.success || typeof result.data?.content !== "string") {
          setHasDevScript(false);
          return;
        }
        try {
          setHasDevScript(hasLocalPreviewDevScript(JSON.parse(result.data.content)));
        } catch {
          setHasDevScript(false);
        }
      })
      .catch(() => {
        if (!cancelled) setHasDevScript(false);
      });
    return () => {
      cancelled = true;
    };
  }, [manifest, workspacePath, refreshKey]);

  useEffect(() => {
    setPreviewExpanded(false);
  }, [task?.id]);

  const metrics = useMemo(
    () =>
      task && progress
        ? buildSessionDashboardMetrics(task, progress, events, { artifactCount, memberCount })
        : undefined,
    [artifactCount, events, memberCount, progress, task],
  );

  const startPreview = async () => {
    if (!task || !workspacePath || previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      const next = await window.electronAPI.startLocalPreview({
        taskId: task.id,
        workspaceId: task.workspaceId,
        templateId: previewTemplateId,
      });
      setPreview(next);
    } catch (cause) {
      setPreviewError(ipcErrorMessage(cause) || "Unable to start local preview.");
    } finally {
      setPreviewBusy(false);
    }
  };

  const stopPreview = async () => {
    if (!preview || previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      setPreview(await window.electronAPI.stopLocalPreview(preview.id));
    } catch (cause) {
      setPreviewError(ipcErrorMessage(cause) || "Unable to stop local preview.");
    } finally {
      setPreviewBusy(false);
    }
  };

  const restartPreview = async () => {
    if (!preview || previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      setPreview(await window.electronAPI.restartLocalPreview(preview.id));
    } catch (cause) {
      setPreviewError(ipcErrorMessage(cause) || "Unable to restart local preview.");
    } finally {
      setPreviewBusy(false);
    }
  };

  const openPreview = async () => {
    if (!preview || preview.status === "stopped" || preview.status === "failed" || previewBusy)
      return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      setPreview(await window.electronAPI.openLocalPreview(preview.id));
    } catch (cause) {
      setPreviewError(ipcErrorMessage(cause) || "Unable to open local preview.");
    } finally {
      setPreviewBusy(false);
    }
  };

  if (!task) return null;
  const branchLabel = task.branchLabel || (task.branchFromTaskId ? "Branch" : undefined);
  const hasPreviewCapability = Boolean(
    workspacePath && previewTemplates.length > 0 && hasDevScript,
  );
  const showPreviewTrigger = hasPreviewCapability && !preview && !previewExpanded;
  const hasPreviewTools = Boolean(workspacePath && (preview || previewExpanded));
  // Secrets a task asks for are answered on the card in the session, not here.
  const hasSessionTools = hasPreviewTools || Boolean(task.branchFromTaskId);

  if (!showSummary && !hasSessionTools && !showPreviewTrigger) return null;
  if (showSummary && (!progress || !metrics) && !hasSessionTools) return null;

  if (!showSummary && !hasSessionTools && showPreviewTrigger) {
    return (
      <button
        type="button"
        className="session-dashboard-preview-trigger"
        onClick={() => setPreviewExpanded(true)}
        aria-expanded={false}
      >
        <Play size={15} strokeWidth={1.75} aria-hidden="true" />
        <span>Local preview</span>
      </button>
    );
  }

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
      {showPreviewTrigger ? (
        <button
          type="button"
          className="session-dashboard-preview-trigger"
          onClick={() => setPreviewExpanded(true)}
          aria-expanded={false}
        >
          <Play size={12} aria-hidden="true" />
          <span>Local preview</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      ) : null}
      {hasPreviewTools ? (
        <div className="session-dashboard-preview">
          <div className="session-dashboard-section-label">
            Local preview{task.worktreeBranch ? ` · ${task.worktreeBranch}` : ""}
          </div>
          <div className="session-dashboard-preview-controls">
            <select
              aria-label="Local preview command"
              value={previewTemplateId}
              onChange={(event) =>
                setPreviewTemplateId(event.target.value as LocalPreviewTemplateId)
              }
              disabled={
                previewBusy ||
                Boolean(preview && preview.status !== "stopped" && preview.status !== "failed")
              }
            >
              {previewTemplates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.label}
                </option>
              ))}
            </select>
            {!preview || preview.status === "stopped" || preview.status === "failed" ? (
              <button type="button" onClick={() => void startPreview()} disabled={previewBusy}>
                <Play size={12} aria-hidden="true" />
                {previewBusy ? "Starting…" : "Start"}
              </button>
            ) : null}
            {preview && preview.status !== "stopped" && preview.status !== "failed" ? (
              <>
                <button type="button" onClick={() => void openPreview()} disabled={previewBusy}>
                  <ExternalLink size={12} aria-hidden="true" />
                  Open
                </button>
                <button type="button" onClick={() => void restartPreview()} disabled={previewBusy}>
                  <RotateCw size={12} aria-hidden="true" />
                  Restart
                </button>
                <button type="button" onClick={() => void stopPreview()} disabled={previewBusy}>
                  <Square size={12} aria-hidden="true" />
                  Stop
                </button>
              </>
            ) : null}
          </div>
          {preview ? (
            <div className={`session-dashboard-preview-status ${preview.status}`}>
              <span>{preview.status}</span>
              <code>{preview.url}</code>
            </div>
          ) : (
            <small className="session-dashboard-preview-help">
              Starts the project’s named dev script on loopback only.
            </small>
          )}
          {previewError || preview?.lastError ? (
            <div className="session-dashboard-preview-error" role="alert">
              {previewError || preview?.lastError}
            </div>
          ) : null}
        </div>
      ) : null}
      {showSummary && metrics && metrics.approvalCount > 0 ? (
        <span className="session-dashboard-refresh-hint">
          <RefreshCw size={11} /> Approval or input is waiting in this session
        </span>
      ) : null}
    </section>
  );
}
