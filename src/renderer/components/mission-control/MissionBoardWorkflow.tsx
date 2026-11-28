import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  isMissionBoardRoleEligible,
  type CreateMissionBoardWorkflow,
  type MissionBoardWorkflowDetails,
  type MissionBoardWorkflowPhase,
} from "../../../shared/mission-board-workflow";
import type { AgentRole, Task, Workspace } from "../../../shared/types";

const PHASE_LABELS: Record<MissionBoardWorkflowPhase, string> = {
  queued: "Ready to start",
  waiting: "Waiting for dependency",
  working: "Worker in progress",
  reviewing: "With reviewer",
  needs_review: "Needs review",
  completed: "Review passed",
  cancelled: "Workflow stopped",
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
      setError(reason instanceof Error ? reason.message : "Could not start this workflow.");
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
      <h2 id="mc-v2-new-work-id">New work item</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <label>
          Workspace
          <select
            value={workspaceId}
            required
            disabled={submitting}
            onChange={(event) => {
              setWorkspaceId(event.target.value);
              setDependencyTaskId("");
            }}
          >
            {!workspaces.length && <option value="">No saved workspaces</option>}
            {workspaces.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Title
          <input
            value={title}
            required
            maxLength={120}
            disabled={submitting}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          Work brief
          <textarea
            value={brief}
            required
            maxLength={12_000}
            rows={5}
            disabled={submitting}
            placeholder="Describe the deliverable and how the reviewer should verify it"
            onChange={(event) => setBrief(event.target.value)}
          />
        </label>
        <div className="mc-v2-workflow-roles">
          <label>
            Assignee
            <select
              value={assigneeRoleId}
              required
              disabled={submitting}
              onChange={(event) => {
                setAssigneeRoleId(event.target.value);
                if (reviewerRoleId === event.target.value) setReviewerRoleId("");
              }}
            >
              <option value="">Choose an agent</option>
              {eligible.map(({ id, displayName }) => (
                <option key={id} value={id}>
                  {displayName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reviewer
            <select
              value={reviewerRoleId}
              required
              disabled={submitting}
              onChange={(event) => setReviewerRoleId(event.target.value)}
            >
              <option value="">Choose another agent</option>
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
          Dependency <span>Optional</span>
          <select
            value={dependencyTaskId}
            disabled={submitting}
            onChange={(event) => setDependencyTaskId(event.target.value)}
          >
            <option value="">Start as soon as an agent is free</option>
            {dependencies.map(({ id, title: name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {eligible.length < 2 && (
          <p role="status">This workflow needs two active agents that share the local workspace.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="mc-v2-workflow-actions">
          <button type="button" className="mc-v2-icon-btn" disabled={submitting} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="mc-v2-icon-btn mc-v2-workflow-primary"
            disabled={
              submitting || !workspaceId || eligible.length < 2 || !title.trim() || !brief.trim()
            }
          >
            {submitting ? "Creating…" : "Create and start"}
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
          setError(reason instanceof Error ? reason.message : "Could not load workflow.");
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
  }, [task.id, task.status, task.boardColumn]);

  async function stop() {
    setStopping(true);
    try {
      setDetails(await window.electronAPI.cancelMissionBoardWorkflow(task.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not stop the workflow.");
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
    <section className="mc-v2-workflow-evidence" aria-label="Workflow evidence">
      <h4>Workflow evidence</h4>
      {error && <p role="alert">{error}</p>}
      {!details && !error && <p role="status">Loading workflow…</p>}
      {details && (
        <>
          <p role="status">
            <strong>{PHASE_LABELS[details.phase]}</strong>
          </p>
          {details.reason && <p>{details.reason}</p>}
          {details.dependency && (
            <p>
              Dependency: {details.dependency.title || "Unavailable task"}
              {details.dependency.status ? ` · ${details.dependency.status}` : ""}
            </p>
          )}
          {reviewerName && <p>Reviewer: {reviewerName}</p>}
          {details.worker?.summary && (
            <details open>
              <summary>Worker handoff</summary>
              <pre>{details.worker.summary}</pre>
            </details>
          )}
          {Boolean(details.worker?.artifacts.length) && (
            <ul aria-label="Worker artifacts">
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
                Reviewer report{details.review.verdict ? ` · ${details.review.verdict}` : ""}
              </summary>
              <pre>{details.review.report}</pre>
            </details>
          )}
          <div className="mc-v2-workflow-actions">
            {openSession(details.worker?.taskId, "Open worker")}
            {openSession(details.review?.taskId, "Open reviewer")}
            {["waiting", "queued", "working", "reviewing"].includes(details.phase) && (
              <button
                type="button"
                className="mc-v2-icon-btn"
                disabled={stopping}
                onClick={() => void stop()}
              >
                {stopping ? "Stopping…" : "Stop workflow"}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
