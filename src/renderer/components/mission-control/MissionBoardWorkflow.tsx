import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  isMissionBoardRoleEligible,
  type CreateMissionBoardWorkflow,
  type MissionBoardWorkflowDetails,
  type MissionBoardWorkflowPhase,
} from "../../../shared/mission-board-workflow";
import type { AgentRole, Task, Workspace } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

const PHASE_LABEL_KEYS: Record<MissionBoardWorkflowPhase, CatalogStringKey> = {
  queued: "missionControl.state.readyToStart",
  waiting: "missionControl.state.waitingForDependency",
  working: "missionControl.state.workerInProgress",
  reviewing: "missionControl.state.withReviewer",
  needs_review: "missionControl.state.needsReview",
  completed: "missionControl.state.reviewPassed",
  cancelled: "missionControl.state.workflowStopped",
};

interface CreateWorkflowDialogProps {
  workspaces: Workspace[];
  initialWorkspaceId: string | null;
  agents: Pick<AgentRole, "id" | "displayName" | "isActive" | "worksOn" | "executionEnvironment">[];
  tasks: Task[];
  onClose: () => void;
  onCreated: (task: Task) => void;
}

export function CreateWorkflowDialog({
  workspaces,
  initialWorkspaceId,
  agents,
  tasks,
  onClose,
  onCreated,
}: CreateWorkflowDialogProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const request = useRef<CreateMissionBoardWorkflow | undefined>(undefined);
  const [workspaceId, setWorkspaceId] = useState(
    workspaces.find(({ id }) => id === initialWorkspaceId)?.id ?? workspaces[0]?.id ?? "",
  );
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [assigneeRoleId, setAssigneeRoleId] = useState("");
  const [reviewerRoleId, setReviewerRoleId] = useState("");
  const [dependencyTaskId, setDependencyTaskId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const { t, language } = useTranslation();
  const eligible = agents.filter(isMissionBoardRoleEligible);
  const dependencies = tasks.filter(
    (task) =>
      task.workspaceId === workspaceId && !task.parentTaskId && !task.agentConfig?.botConversation,
  );

  useEffect(() => {
    modal.current?.showModal();
  }, []);

  async function create(): Promise<void> {
    if (submitting) return;
    setSubmitting(true);
    setError("");
    const draft = {
      workspaceId,
      title: title.trim(),
      brief: brief.trim(),
      assigneeRoleId,
      reviewerRoleId,
      ...(dependencyTaskId ? { dependencyTaskId } : {}),
    };
    const previous = request.current;
    if (
      !previous ||
      Object.entries(draft).some(([key, value]) => previous[key as keyof typeof draft] !== value) ||
      previous.dependencyTaskId !== draft.dependencyTaskId
    ) {
      request.current = { requestId: crypto.randomUUID(), ...draft };
    }
    try {
      const result = await window.electronAPI.createMissionBoardWorkflow(request.current!);
      onCreated(result);
    } catch (reason) {
      // Resolve the localized fallback when the async error surfaces.
      setError(
        reason instanceof Error
          ? reason.message
          : translate(language, "missionControl.workflow.createError"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <dialog
      ref={modal}
      className="mc-v2-workflow-dialog"
      aria-labelledby="mc-v2-new-work-id"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onClose();
      }}
    >
      <h2 id="mc-v2-new-work-id">{t("missionControl.common.newWorkItem")}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <label>
          {t("missionControl.common.workspaceLabel")}
          <select
            value={workspaceId}
            required
            disabled={submitting}
            onChange={(event) => {
              setWorkspaceId(event.target.value);
              setDependencyTaskId("");
            }}
          >
            {!workspaces.length && (
              <option value="">{t("missionControl.workflow.noSavedWorkspaces")}</option>
            )}
            {workspaces.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("missionControl.workflow.titleLabel")}
          <input
            value={title}
            required
            maxLength={120}
            disabled={submitting}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          {t("missionControl.workflow.brief")}
          <textarea
            value={brief}
            required
            maxLength={12_000}
            rows={5}
            disabled={submitting}
            placeholder={t("missionControl.workflow.briefPlaceholder")}
            onChange={(event) => setBrief(event.target.value)}
          />
        </label>
        <div className="mc-v2-workflow-roles">
          <label>
            {t("missionControl.common.assignee")}
            <select
              value={assigneeRoleId}
              required
              disabled={submitting}
              onChange={(event) => {
                setAssigneeRoleId(event.target.value);
                if (reviewerRoleId === event.target.value) setReviewerRoleId("");
              }}
            >
              <option value="">{t("missionControl.workflow.chooseAgent")}</option>
              {eligible.map(({ id, displayName }) => (
                <option key={id} value={id}>
                  {displayName}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("missionControl.workflow.reviewerLabel")}
            <select
              value={reviewerRoleId}
              required
              disabled={submitting}
              onChange={(event) => setReviewerRoleId(event.target.value)}
            >
              <option value="">{t("missionControl.workflow.chooseAnotherAgent")}</option>
              {eligible
                .filter(({ id }) => id !== assigneeRoleId)
                .map(({ id, displayName }) => (
                  <option key={id} value={id}>
                    {displayName}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          {t("missionControl.workflow.dependencyLabel")}{" "}
          <span>{t("missionControl.workflow.optional")}</span>
          <select
            value={dependencyTaskId}
            disabled={submitting}
            onChange={(event) => setDependencyTaskId(event.target.value)}
          >
            <option value="">{t("missionControl.workflow.startWhenFree")}</option>
            {dependencies.map(({ id, title: name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {eligible.length < 2 && <p role="status">{t("missionControl.workflow.needsTwoAgents")}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="mc-v2-workflow-actions">
          <button type="button" className="mc-v2-icon-btn" disabled={submitting} onClick={onClose}>
            {t("missionControl.workflow.cancel")}
          </button>
          <button
            type="submit"
            className="mc-v2-icon-btn mc-v2-workflow-primary"
            disabled={
              submitting || !workspaceId || eligible.length < 2 || !title.trim() || !brief.trim()
            }
          >
            {submitting
              ? t("missionControl.workflow.creating")
              : t("missionControl.workflow.createAndStart")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

export function MissionBoardWorkflowEvidence({
  task,
  reviewerName,
  onOpenTask,
}: {
  task: Task;
  reviewerName?: string;
  onOpenTask?: (id: string) => void;
}) {
  const [details, setDetails] = useState<MissionBoardWorkflowDetails>();
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const { t, language } = useTranslation();
  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const update = await window.electronAPI.getMissionBoardWorkflow(task.id);
        if (!disposed) {
          setDetails(update);
          setError("");
        }
      } catch (reason) {
        if (!disposed)
          setError(
            reason instanceof Error
              ? reason.message
              : translate(language, "missionControl.workflow.loadError"),
          );
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const poll = ["completed", "cancelled"].includes(task.status)
      ? undefined
      : window.setInterval(() => void refresh(), 4_000);
    return () => {
      disposed = true;
      clearInterval(poll);
    };
    // `language` re-resolves the localized error fallback when the UI language changes.
  }, [task.id, task.status, task.boardColumn, language]);

  async function stop() {
    setStopping(true);
    try {
      setDetails(await window.electronAPI.cancelMissionBoardWorkflow(task.id));
    } catch (reason) {
      // Resolve the localized fallback when the async error surfaces.
      setError(
        reason instanceof Error
          ? reason.message
          : translate(language, "missionControl.workflow.stopError"),
      );
    } finally {
      setStopping(false);
    }
  }

  const openSession = (id: string | undefined, label: string) =>
    id &&
    onOpenTask && (
      <button type="button" className="mc-v2-icon-btn" onClick={() => onOpenTask(id)}>
        {label}
      </button>
    );

  return (
    <section className="mc-v2-workflow-evidence" aria-label={t("missionControl.workflow.title")}>
      <h4>{t("missionControl.workflow.title")}</h4>
      {error && <p role="alert">{error}</p>}
      {!details && !error && <p role="status">{t("missionControl.workflow.loading")}</p>}
      {details && (
        <>
          <p role="status">
            <strong>{t(PHASE_LABEL_KEYS[details.phase])}</strong>
          </p>
          {details.reason && <p>{details.reason}</p>}
          {details.dependency && (
            <p>
              {t("missionControl.workflow.dependency", {
                title:
                  details.dependency.title ||
                  t("missionControl.workflow.dependencyUnavailableTask"),
              })}
              {/* The dependency status is protocol data; it stays raw. */}
              {details.dependency.status ? ` · ${details.dependency.status}` : ""}
            </p>
          )}
          {reviewerName && <p>{t("missionControl.workflow.reviewer", { name: reviewerName })}</p>}
          {details.worker?.summary && (
            <details open>
              <summary>{t("missionControl.workflow.workerHandoff")}</summary>
              <pre>{details.worker.summary}</pre>
            </details>
          )}
          {Boolean(details.worker?.artifacts.length) && (
            <ul aria-label={t("missionControl.workflow.workerArtifacts")}>
              {details.worker?.artifacts.map(({ path, sha256 }) => (
                <li key={path}>
                  <code title={sha256 ? `SHA-256 ${sha256}` : undefined}>{path}</code>
                </li>
              ))}
            </ul>
          )}
          {details.review?.report && (
            <details open>
              <summary>
                {t("missionControl.workflow.reviewerReport")}
                {/* The verdict is protocol data; it stays raw. */}
                {details.review.verdict ? ` · ${details.review.verdict}` : ""}
              </summary>
              <pre>{details.review.report}</pre>
            </details>
          )}
          <div className="mc-v2-workflow-actions">
            {openSession(details.worker?.taskId, t("missionControl.workflow.openWorker"))}
            {openSession(details.review?.taskId, t("missionControl.workflow.openReviewer"))}
            {["waiting", "queued", "working", "reviewing"].includes(details.phase) && (
              <button
                type="button"
                className="mc-v2-icon-btn"
                disabled={stopping}
                onClick={() => void stop()}
              >
                {stopping
                  ? t("missionControl.workflow.stopping")
                  : t("missionControl.workflow.stop")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
