import { MissionBoardWorkflowEvidence } from "./MissionBoardWorkflow";
import { hasHostMethod } from "../../host/browser-capabilities";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Calendar, PackageOpen, Tag, X, Zap } from "lucide-react";
import { ActivityFeed } from "../ActivityFeed";
import { MentionInput } from "../MentionInput";
import { MentionList } from "../MentionList";
import { BOARD_COLUMNS, TASK_PRIORITY_OPTIONS, missionTaskStatus } from "./useMissionControlData";
import type { MissionControlData } from "./useMissionControlData";
import type {
  EvidenceRef,
  TaskLearningProgress,
  UnifiedRecallResult,
  UnifiedRecallSourceType,
} from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import type { SupportedLanguage } from "../../i18n";

interface MCTaskDetailProps {
  onOpenTask?: (id: string) => void;
  data: MissionControlData;
  taskId: string;
}

const UNIFIED_RECALL_SOURCES: Array<{
  value: UnifiedRecallSourceType;
  labelKey: CatalogStringKey;
}> = [
  { value: "task", labelKey: "missionControl.recall.tasks" },
  { value: "message", labelKey: "missionControl.recall.messages" },
  { value: "conversation", labelKey: "missionControl.recall.conversation" },
  { value: "file", labelKey: "missionControl.recall.files" },
  { value: "workspace_note", labelKey: "missionControl.recall.workspaceNotes" },
  { value: "memory", labelKey: "missionControl.recall.memory" },
  { value: "screen_context", labelKey: "missionControl.recall.screenContext" },
  { value: "knowledge_graph", labelKey: "missionControl.recall.knowledgeGraph" },
];

const ESTIMATE_OPTIONS: Array<{ value: string; labelKey: CatalogStringKey }> = [
  { value: "", labelKey: "missionControl.taskDetail.noEstimate" },
  { value: "15", labelKey: "missionControl.taskDetail.estimate15Min" },
  { value: "30", labelKey: "missionControl.taskDetail.estimate30Min" },
  { value: "60", labelKey: "missionControl.taskDetail.estimate1Hour" },
  { value: "120", labelKey: "missionControl.taskDetail.estimate2Hours" },
  { value: "240", labelKey: "missionControl.taskDetail.estimate4Hours" },
  { value: "480", labelKey: "missionControl.taskDetail.estimate1Day" },
  { value: "960", labelKey: "missionControl.taskDetail.estimate2Days" },
  { value: "2400", labelKey: "missionControl.taskDetail.estimate1Week" },
];

/** Localized labels for the hook-computed agent status identifiers (also used as CSS classes). */
const AGENT_STATUS_LABEL_KEYS: Record<string, CatalogStringKey> = {
  working: "missionControl.agentStatus.working",
  idle: "missionControl.agentStatus.idle",
  offline: "missionControl.agentStatus.offline",
};

function statusTone(status: string): string {
  return `status-${status.replace(/[^a-z0-9_-]/gi, "-")}`;
}

function renderEvidenceLabel(ref: EvidenceRef, language: SupportedLanguage): string {
  const prefix =
    ref.sourceType === "file"
      ? translate(language, "missionControl.evidence.file")
      : ref.sourceType === "url"
        ? translate(language, "missionControl.evidence.link")
        : ref.sourceType === "screen_context"
          ? translate(language, "missionControl.evidence.screenContext")
          : translate(language, "missionControl.evidence.evidence");
  return ref.snippet ? `${prefix}: ${ref.snippet}` : `${prefix}: ${ref.sourceUrlOrPath}`;
}

export function MCTaskDetail({ data, taskId, onOpenTask }: MCTaskDetailProps) {
  const {
    tasks,
    agents,
    taskLabels,
    selectedWorkspaceId,
    handleAssignTask,
    handleMoveTask,
    handleSetTaskPriority,
    handleSetTaskDueDate,
    handleSetTaskEstimate,
    handleAddTaskLabel,
    handleRemoveTaskLabel,
    handleTriggerHeartbeat,
    getMissionColumnForTask,
    getTaskLabels,
    getTaskAttentionReason,
    getTaskNextMissionColumn,
    getTaskDueInfo,
    getTaskPriorityMeta,
    getAgentStatus,
    formatTaskEstimate,
    isTaskStale,
    isTaskTerminal,
    commentText,
    setCommentText,
    postingComment,
    handlePostComment,
    formatRelativeTime,
    isAllWorkspacesSelected,
    getWorkspaceName,
  } = data;
  const { t, language } = useTranslation();

  const task = tasks.find((t) => t.id === taskId);
  const [learningProgress, setLearningProgress] = useState<TaskLearningProgress[]>([]);
  const [learningLoading, setLearningLoading] = useState(false);
  const [learningError, setLearningError] = useState<string | null>(null);
  const [recallQuery, setRecallQuery] = useState("");
  const [recallSource, setRecallSource] = useState<UnifiedRecallSourceType | "">("");
  const [recallResults, setRecallResults] = useState<UnifiedRecallResult[]>([]);
  const [recallLoading, setRecallLoading] = useState(false);
  const [recallError, setRecallError] = useState<string | null>(null);
  const [labelToAdd, setLabelToAdd] = useState("");
  const [handoffExporting, setHandoffExporting] = useState(false);
  const [handoffStatus, setHandoffStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const taskWorkspaceId = task?.workspaceId || selectedWorkspaceId || undefined;

  const handleExportHandoff = useCallback(async () => {
    if (!task?.id || !window.electronAPI?.exportSessionHandoff) return;
    setHandoffExporting(true);
    setHandoffStatus(null);
    try {
      const result = await window.electronAPI.exportSessionHandoff({ taskId: task.id });
      // Resolve copy when the async notice is emitted, not at module load.
      const files =
        result.artifactsCopied === 1
          ? translate(language, "missionControl.taskDetail.handoffOneFile")
          : translate(language, "missionControl.taskDetail.handoffFiles", {
              count: result.artifactsCopied,
            });
      const notes =
        result.warnings.length > 0
          ? translate(language, "missionControl.taskDetail.handoffNotes", {
              count: result.warnings.length,
            })
          : "";
      setHandoffStatus({
        ok: true,
        text: translate(language, "missionControl.taskDetail.handoffSaved", {
          dir: result.packageDir,
          files,
          notes,
        }),
      });
    } catch (error) {
      setHandoffStatus({
        ok: false,
        text:
          error instanceof Error
            ? error.message
            : translate(language, "missionControl.taskDetail.handoffFailed"),
      });
    } finally {
      setHandoffExporting(false);
    }
  }, [task?.id, language]);

  const loadLearningProgress = useCallback(async () => {
    if (!task?.id || !window.electronAPI?.getTaskLearningProgress) return;
    setLearningLoading(true);
    try {
      const progress = await window.electronAPI.getTaskLearningProgress(task.id);
      setLearningProgress(progress || []);
      setLearningError(null);
    } catch (error) {
      console.error("Failed to load task learning progress:", error);
      setLearningError(translate(language, "missionControl.taskDetail.learningError"));
    } finally {
      setLearningLoading(false);
    }
  }, [task?.id, language]);

  const loadRecall = useCallback(async () => {
    if (!window.electronAPI?.queryUnifiedRecall) return;
    const query = recallQuery.trim();
    if (!query) {
      setRecallResults([]);
      setRecallError(null);
      return;
    }

    setRecallLoading(true);
    try {
      const response = await window.electronAPI.queryUnifiedRecall({
        workspaceId: taskWorkspaceId,
        query,
        limit: 12,
        ...(recallSource ? { sourceTypes: [recallSource] } : {}),
      });
      setRecallResults(response.results || []);
      setRecallError(null);
    } catch (error) {
      console.error("Failed to query unified recall:", error);
      setRecallError(translate(language, "missionControl.taskDetail.searchError"));
    } finally {
      setRecallLoading(false);
    }
  }, [recallQuery, recallSource, taskWorkspaceId, language]);

  useEffect(() => {
    void loadLearningProgress();
  }, [loadLearningProgress]);

  useEffect(() => {
    setLabelToAdd("");
  }, [taskId]);

  useEffect(() => {
    if (!window.electronAPI?.onTaskLearningEvent || !task?.id) return;

    const unsubscribe = window.electronAPI.onTaskLearningEvent((event) => {
      if (event.taskId !== task.id) return;
      setLearningProgress((prev) => {
        const withoutEvent = prev.filter((item) => item.id !== event.id);
        return [event, ...withoutEvent].sort((a, b) => b.completedAt - a.completedAt);
      });
      setLearningError(null);
    });

    return unsubscribe;
  }, [task?.id]);

  if (!task) return <div className="mc-v2-empty">{t("missionControl.taskDetail.empty")}</div>;

  const visibleLearningProgress = [...learningProgress].sort(
    (a, b) => b.completedAt - a.completedAt,
  );
  const workflow = task.agentConfig?.missionBoardWorkflow;
  const assignedAgent = task.assignedAgentRoleId
    ? agents.find((agent) => agent.id === task.assignedAgentRoleId) || null
    : null;
  const currentLabels = getTaskLabels(task);
  const availableLabels = taskLabels.filter((label) => !task.labels?.includes(label.id));
  const attentionReason = getTaskAttentionReason(task);
  const dueInfo = getTaskDueInfo(task);
  const priority = getTaskPriorityMeta(task.priority);
  const estimate = formatTaskEstimate(task.estimatedMinutes);
  const stale = isTaskStale(task);
  const terminal = isTaskTerminal(task);
  const result = missionTaskStatus(task, language);
  const nextMissionColumn = getTaskNextMissionColumn(task);
  const nextMissionLabel = t(
    BOARD_COLUMNS.find((column) => column.id === nextMissionColumn)?.labelKey ??
      "missionControl.board.columnDone",
  );
  const ownerStatus = assignedAgent ? getAgentStatus(assignedAgent.id) : "offline";

  return (
    <>
      <div>
        <div className="mc-v2-task-detail-title">
          <h3>{task.title}</h3>
          {isAllWorkspacesSelected && (
            <span className="mc-v2-workspace-tag">{getWorkspaceName(task.workspaceId)}</span>
          )}
          <span className={`mc-v2-status-pill status-${result.tone}`}>{result.label}</span>
        </div>
        <div className="mc-v2-detail-updated">
          {t("missionControl.common.updatedAtTask", { time: formatRelativeTime(task.updatedAt) })}
        </div>
        {attentionReason && <div className="mc-v2-task-reason">{attentionReason}</div>}
      </div>

      {workflow && hasHostMethod("getMissionBoardWorkflow") && (
        <MissionBoardWorkflowEvidence
          task={task}
          key={task.id}
          reviewerName={agents.find(({ id }) => id === workflow.reviewerRoleId)?.displayName}
          onOpenTask={onOpenTask}
        />
      )}

      <div className="mc-v2-task-action-row">
        {!workflow && assignedAgent && !terminal && (
          <button
            className="mc-v2-task-primary-action"
            onClick={() => handleTriggerHeartbeat(assignedAgent.id)}
          >
            <Zap size={14} />
            {t("missionControl.common.wakeOwner")}
          </button>
        )}
        {!workflow && !terminal && getMissionColumnForTask(task) !== "done" && (
          <button
            className="mc-v2-task-primary-action"
            onClick={() => handleMoveTask(task.id, nextMissionColumn)}
          >
            <ArrowRight size={14} />
            {t("missionControl.taskDetail.moveTo", { stage: nextMissionLabel })}
          </button>
        )}
        {!terminal && (
          <button
            className="mc-v2-task-primary-action"
            onClick={() => {
              const dueDate = new Date();
              dueDate.setHours(23, 59, 59, 999);
              handleSetTaskDueDate(task.id, dueDate.getTime());
            }}
          >
            <Calendar size={14} />
            {t("missionControl.taskDetail.dueToday")}
          </button>
        )}
        <button
          className="mc-v2-task-primary-action"
          onClick={() => void handleExportHandoff()}
          disabled={handoffExporting}
          title={t("missionControl.taskDetail.exportHandoffTitle")}
        >
          <PackageOpen size={14} />
          {handoffExporting
            ? t("missionControl.taskDetail.exporting")
            : t("missionControl.taskDetail.exportHandoff")}
        </button>
      </div>
      {handoffStatus && (
        <div
          className={`mc-v2-task-handoff-status${handoffStatus.ok ? "" : " is-error"}`}
          role="status"
        >
          {handoffStatus.text}
        </div>
      )}

      <div className="mc-v2-task-summary-grid">
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.owner")}</span>
          <strong>
            {assignedAgent ? assignedAgent.displayName : t("missionControl.common.unassigned")}
          </strong>
          {assignedAgent && (
            <small className={`mc-v2-summary-status ${ownerStatus}`}>
              {AGENT_STATUS_LABEL_KEYS[ownerStatus]
                ? t(AGENT_STATUS_LABEL_KEYS[ownerStatus])
                : ownerStatus}
            </small>
          )}
        </div>
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.priority")}</span>
          <strong>{t(priority.labelKey)}</strong>
        </div>
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.due")}</span>
          <strong>{dueInfo?.label || t("missionControl.taskDetail.notSet")}</strong>
        </div>
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.estimate")}</span>
          <strong>{estimate || t("missionControl.taskDetail.notSet")}</strong>
        </div>
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.health")}</span>
          <strong>
            {stale
              ? t("missionControl.state.stale")
              : terminal
                ? t("missionControl.taskDetail.closed")
                : t("missionControl.taskDetail.active")}
          </strong>
        </div>
        <div className="mc-v2-task-summary-item">
          <span>{t("missionControl.taskDetail.labels")}</span>
          <strong>
            {currentLabels.length > 0
              ? currentLabels.length
              : t("missionControl.taskDetail.noLabels")}
          </strong>
        </div>
      </div>

      <div className="mc-v2-detail-meta mc-v2-detail-meta-wide">
        <label>
          {t("missionControl.common.assignee")}
          <select
            value={task.assignedAgentRoleId || ""}
            disabled={Boolean(workflow)}
            onChange={(e) => handleAssignTask(task.id, e.target.value || null)}
          >
            <option value="">{t("missionControl.common.unassigned")}</option>
            {agents
              .filter((agent) => agent.isActive)
              .map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.displayName}
                </option>
              ))}
          </select>
        </label>
        <label>
          {t("missionControl.taskDetail.stage")}
          <select
            value={getMissionColumnForTask(task)}
            disabled={Boolean(workflow)}
            onChange={(e) => handleMoveTask(task.id, e.target.value)}
          >
            {BOARD_COLUMNS.map((column) => (
              <option key={column.id} value={column.id}>
                {t(column.labelKey)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("missionControl.taskDetail.priority")}
          <select
            value={String(task.priority ?? 0)}
            onChange={(e) => handleSetTaskPriority(task.id, Number(e.target.value))}
          >
            {TASK_PRIORITY_OPTIONS.map((option) => (
              <option key={option.value} value={String(option.value)}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("missionControl.taskDetail.estimate")}
          <select
            value={task.estimatedMinutes ? String(task.estimatedMinutes) : ""}
            onChange={(e) =>
              handleSetTaskEstimate(task.id, e.target.value ? Number(e.target.value) : null)
            }
          >
            {ESTIMATE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("missionControl.taskDetail.dueDate")}
          <input
            type="date"
            value={task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : ""}
            onChange={(e) => {
              if (!e.target.value) {
                handleSetTaskDueDate(task.id, null);
                return;
              }
              const dueDate = new Date(e.target.value);
              dueDate.setHours(23, 59, 59, 999);
              handleSetTaskDueDate(task.id, dueDate.getTime());
            }}
          />
        </label>
        <label className="mc-v2-detail-label-manager">
          <span>
            <Tag size={12} />
            {t("missionControl.taskDetail.labels")}
          </span>
          <div className="mc-v2-detail-label-controls">
            <select value={labelToAdd} onChange={(e) => setLabelToAdd(e.target.value)}>
              <option value="">{t("missionControl.taskDetail.addLabel")}</option>
              {availableLabels.map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </select>
            <button
              className="mc-v2-task-secondary-btn"
              onClick={() => {
                if (!labelToAdd) return;
                handleAddTaskLabel(task.id, labelToAdd);
                setLabelToAdd("");
              }}
              disabled={!labelToAdd}
            >
              {t("missionControl.taskDetail.add")}
            </button>
          </div>
        </label>
      </div>

      <div className="mc-v2-detail-section">
        <div className="mc-v2-section-header">
          <h4>{t("missionControl.taskDetail.controls")}</h4>
          <span className="mc-v2-section-hint">{t("missionControl.taskDetail.controlsHint")}</span>
        </div>
        <div className="mc-v2-label-list">
          {currentLabels.length === 0 ? (
            <span className="mc-v2-empty-inline">{t("missionControl.taskDetail.noLabelsYet")}</span>
          ) : (
            currentLabels.map((label) => (
              <span
                key={label.id}
                className="mc-v2-label-pill"
                style={{
                  backgroundColor: `${label.color}22`,
                  borderColor: `${label.color}44`,
                  color: label.color,
                }}
              >
                {label.name}
                <button
                  className="mc-v2-label-remove"
                  onClick={() => handleRemoveTaskLabel(task.id, label.id)}
                  title={t("missionControl.taskDetail.removeLabel", { label: label.name })}
                >
                  <X size={10} />
                </button>
              </span>
            ))
          )}
        </div>
      </div>

      <div className="mc-v2-detail-section mc-v2-detail-section-brief">
        <h4 className="mc-v2-detail-brief-title">{t("missionControl.taskDetail.briefTitle")}</h4>
        <div className="mc-v2-detail-brief-scroll">
          <p className="mc-v2-detail-brief">{task.prompt}</p>
        </div>
      </div>

      <div className="mc-v2-detail-section mc-v2-learning-section">
        <div className="mc-v2-section-header">
          <h4>{t("missionControl.taskDetail.learnedTitle")}</h4>
          <span className="mc-v2-section-hint">{t("missionControl.taskDetail.learnedHint")}</span>
        </div>
        {learningLoading && learningProgress.length === 0 ? (
          <div className="mc-v2-empty">{t("missionControl.taskDetail.learningLoading")}</div>
        ) : learningError ? (
          <div className="mc-v2-error">{learningError}</div>
        ) : visibleLearningProgress.length > 0 ? (
          <div className="mc-v2-learning-list">
            {visibleLearningProgress.map((progress) => (
              <article key={progress.id} className="mc-v2-learning-card">
                <div className="mc-v2-learning-card-header">
                  <div>
                    <div className="mc-v2-learning-outcome">
                      <span className={`mc-v2-status-pill ${statusTone(progress.outcome)}`}>
                        {progress.outcome.replace("_", " ")}
                      </span>
                      <span className="mc-v2-learning-time">
                        {formatRelativeTime(progress.completedAt)}
                      </span>
                    </div>
                    <h5>{progress.summary}</h5>
                  </div>
                  <div className="mc-v2-learning-next">
                    <span>{t("missionControl.taskDetail.next")}</span>
                    <strong>
                      {progress.nextAction || t("missionControl.taskDetail.noFollowUp")}
                    </strong>
                  </div>
                </div>

                <div className="mc-v2-learning-steps">
                  {progress.steps.map((step) => (
                    <section
                      key={`${progress.id}:${step.stage}`}
                      className={`mc-v2-learning-step mc-v2-learning-step-${step.status}`}
                    >
                      <div className="mc-v2-learning-step-header">
                        <strong>{step.title}</strong>
                        <span className={`mc-v2-status-pill ${statusTone(step.status)}`}>
                          {step.status}
                        </span>
                      </div>
                      <p>{step.summary}</p>
                      {step.relatedIds && (
                        <div className="mc-v2-learning-related">
                          {step.relatedIds.memoryId && (
                            <span>
                              {t("missionControl.learning.memoryColon", {
                                id: step.relatedIds.memoryId,
                              })}
                            </span>
                          )}
                          {step.relatedIds.proposalId && (
                            <span>
                              {t("missionControl.learning.proposalColon", {
                                id: step.relatedIds.proposalId,
                              })}
                            </span>
                          )}
                          {step.relatedIds.skillId && (
                            <span>
                              {t("missionControl.learning.skillColon", {
                                id: step.relatedIds.skillId,
                              })}
                            </span>
                          )}
                        </div>
                      )}
                      {step.evidenceRefs.length > 0 && (
                        <ul className="mc-v2-learning-evidence">
                          {step.evidenceRefs.map((ref) => (
                            <li key={ref.evidenceId}>
                              <span className="mc-v2-learning-evidence-source">
                                {ref.sourceType}
                              </span>
                              <span>{renderEvidenceLabel(ref, language)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  ))}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="mc-v2-empty">{t("missionControl.taskDetail.learningEmpty")}</div>
        )}
      </div>

      <div className="mc-v2-detail-section mc-v2-recall-section">
        <div className="mc-v2-section-header">
          <h4>{t("missionControl.taskDetail.searchEverything")}</h4>
          <span className="mc-v2-section-hint">
            {t("missionControl.taskDetail.searchEverythingHint")}
          </span>
        </div>
        <form
          className="mc-v2-recall-search"
          onSubmit={(event) => {
            event.preventDefault();
            void loadRecall();
          }}
        >
          <input
            type="search"
            className="mc-v2-recall-input"
            placeholder={t("missionControl.taskDetail.searchPlaceholder")}
            value={recallQuery}
            onChange={(e) => setRecallQuery(e.target.value)}
          />
          <select
            className="mc-v2-recall-source"
            value={recallSource}
            onChange={(e) => setRecallSource(e.target.value as UnifiedRecallSourceType | "")}
          >
            <option value="">{t("missionControl.recall.allSources")}</option>
            {UNIFIED_RECALL_SOURCES.map((source) => (
              <option key={source.value} value={source.value}>
                {t(source.labelKey)}
              </option>
            ))}
          </select>
          <button type="submit" className="mc-v2-recall-submit" disabled={recallLoading}>
            {recallLoading
              ? t("missionControl.taskDetail.searching")
              : t("missionControl.taskDetail.search")}
          </button>
        </form>
        {recallError && <div className="mc-v2-error">{recallError}</div>}
        {recallResults.length > 0 ? (
          <div className="mc-v2-recall-results">
            {recallResults.map((result) => (
              <article
                key={`${result.sourceType}:${result.objectId}`}
                className="mc-v2-recall-result"
              >
                <div className="mc-v2-recall-result-header">
                  <div>
                    <strong>{result.title || result.sourceLabel || result.sourceType}</strong>
                    <div className="mc-v2-recall-result-meta">
                      <span>{result.sourceLabel || result.sourceType}</span>
                      <span>{formatRelativeTime(result.timestamp)}</span>
                      {typeof result.rank === "number" && (
                        <span>
                          {t("missionControl.taskDetail.rank", { rank: result.rank.toFixed(2) })}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="mc-v2-status-pill status-info">{result.sourceType}</span>
                </div>
                <p>{result.snippet}</p>
                {result.workspaceId && (
                  <div className="mc-v2-recall-result-foot">
                    {t("missionControl.taskDetail.workspaceColon", {
                      name: getWorkspaceName(result.workspaceId),
                    })}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="mc-v2-empty">
            {recallLoading
              ? t("missionControl.taskDetail.searchingMemory")
              : t("missionControl.taskDetail.searchEmpty")}
          </div>
        )}
      </div>

      <div className="mc-v2-detail-section">
        <h4>{t("missionControl.taskDetail.updatesTitle")}</h4>
        {taskWorkspaceId && (
          <ActivityFeed
            workspaceId={taskWorkspaceId}
            taskId={task.id}
            compact
            maxItems={20}
            showFilters={false}
          />
        )}
        <div className="mc-v2-comment-box">
          <textarea
            placeholder={t("missionControl.taskDetail.updatePlaceholder")}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            rows={3}
          />
          <button
            className="mc-v2-comment-submit"
            onClick={handlePostComment}
            disabled={postingComment || commentText.trim().length === 0}
          >
            {postingComment
              ? t("missionControl.taskDetail.posting")
              : t("missionControl.taskDetail.postUpdate")}
          </button>
        </div>
      </div>

      <div className="mc-v2-detail-section">
        <h4>{t("missionControl.taskDetail.mentionsTitle")}</h4>
        {taskWorkspaceId && (
          <>
            <MentionInput
              workspaceId={taskWorkspaceId}
              taskId={task.id}
              placeholder={t("missionControl.taskDetail.mentionPlaceholder")}
            />
            <MentionList workspaceId={taskWorkspaceId} taskId={task.id} />
          </>
        )}
      </div>
    </>
  );
}
