import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileText, FolderOpen, ListChecks, Plus, Trash2 } from "lucide-react";
import { isTempWorkspaceId, type Workspace } from "../../../shared/types";
import {
  PROJECT_CONSTRAINTS_MAX,
  PROJECT_GOAL_MAX,
  PROJECT_MAX_TASKS,
  PROJECT_NAME_MAX,
  PROJECT_TASK_TEXT_MAX,
  PROJECT_TASK_TITLE_MAX,
  type WorkspaceProjectOverview,
  type WorkspaceProjectPhase,
  type WorkspaceProjectPlan,
  type WorkspaceProjectTaskState,
  type WorkspaceProjectTaskView,
} from "../../../shared/workspace-project";
import {
  PROJECT_MATCH_MAX,
  PROJECT_PATH_MAX,
  PROJECT_SOURCE_MAX,
  projectDeliveryDescription,
  projectDeliverySchema,
  type ProjectRevision,
} from "../../../shared/project-delivery";
import { ProjectRevisionReview } from "./ProjectRevisionReview";
import {
  addPlanTask,
  canAddTask,
  draftFromPlan,
  isPlanDraftChanged,
  planDraftProblem,
  planSaveRequest,
  removePlanTask,
  togglePlanDependency,
  updatePlanTask,
  type PlanDraft,
} from "./project-plan-draft";
import "./project-panel.css";

/** How often the screen re-reads a running project, on top of task events. */
const RUNNING_REFRESH_MS = 2_000;
const EVENT_REFRESH_DEBOUNCE_MS = 300;

const PHASE_LABELS: Record<WorkspaceProjectPhase, string> = {
  planning: "Planning",
  needs_you: "Needs you",
  working: "Working",
  blocked: "Blocked",
  ready_for_review: "Ready for review",
  stopped: "Stopped",
};

const STATE_LABELS: Record<WorkspaceProjectTaskState, string> = {
  waiting: "Waiting",
  queued: "Queued",
  working: "Working",
  needs_you: "Needs you",
  done: "Done",
  failed: "Failed",
  blocked: "Blocked",
  cancelled: "Stopped",
};

/** One status pill colour per meaning, shared by phases and task states. */
function toneFor(value: WorkspaceProjectPhase | WorkspaceProjectTaskState): string {
  switch (value) {
    case "needs_you":
      return "needs";
    case "working":
      return "running";
    case "done":
    case "ready_for_review":
      return "done";
    case "failed":
    case "blocked":
      return "failed";
    default:
      return "idle";
  }
}

function errorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  // IPC errors arrive as "Error invoking remote method '…': Error: <message>".
  const cleaned = message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
  return cleaned.trim() || fallback;
}

/** A due date picked as a calendar day means the end of that day, in local time. */
function dueAtFromDateInput(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    23,
    59,
    59,
    999,
  ).getTime();
}

function formatDue(dueAt: number | undefined): string | null {
  if (!dueAt) return null;
  return `Due ${new Date(dueAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export function summarizeProjectCounts(overview: WorkspaceProjectOverview): string {
  const { counts } = overview;
  const parts = [
    counts.working ? `${counts.working} working` : "",
    counts.needsYou ? `${counts.needsYou} needs you` : "",
    // The count holds tasks waiting on earlier ones as well as queued ones.
    counts.queued ? `${counts.queued} waiting` : "",
    counts.blocked ? `${counts.blocked} blocked` : "",
    counts.failed ? `${counts.failed} failed` : "",
    counts.done ? `${counts.done} done` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

/**
 * What waits on the person: open approval cards, plus any task paused for a reply whose card
 * was withdrawn (after a restart, say) and so has no decision of its own.
 */
export interface ProjectNeedsYouRow {
  key: string;
  taskId?: string;
  taskTitle: string;
  summary: string;
}

export function projectNeedsYouRows(overview: WorkspaceProjectOverview): ProjectNeedsYouRow[] {
  const titles = new Map(overview.tasks.map((task) => [task.key, task.title]));
  const rows: ProjectNeedsYouRow[] = overview.decisions.map((decision) => ({
    key: `decision:${decision.id}`,
    taskId: decision.taskId,
    taskTitle: titles.get(decision.taskKey) ?? decision.taskKey,
    summary: decision.summary,
  }));
  const withDecision = new Set(overview.decisions.map((decision) => decision.taskKey));
  for (const task of overview.tasks) {
    if (task.state !== "needs_you" || withDecision.has(task.key)) continue;
    rows.push({
      key: `task:${task.key}`,
      taskId: task.taskId,
      taskTitle: task.title,
      summary: task.label || "Waiting for your reply",
    });
  }
  return rows;
}

export interface ProjectPanelProps {
  workspace: Workspace | null;
  onOpenTask: (taskId: string) => void;
  /** Opens the folder picker; left out where folders cannot be picked. */
  onPickFolder?: () => void;
}

export function ProjectPanel(props: ProjectPanelProps) {
  // Each selection owns its drafts and pending operations, including A → B → A switches.
  return <WorkspaceProjectPanel key={props.workspace?.id} {...props} />;
}

function WorkspaceProjectPanel({ workspace, onOpenTask, onPickFolder }: ProjectPanelProps) {
  const api = window.electronAPI;
  const workspaceId =
    workspace && !workspace.isTemp && !isTempWorkspaceId(workspace.id) ? workspace.id : null;
  const available = Boolean(api?.getWorkspaceProject);

  // undefined while the first read is in flight; null when the folder has no project yet.
  const [overview, setOverview] = useState<WorkspaceProjectOverview | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"create" | "save" | "start" | "stop" | null>(null);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [revision, setRevision] = useState<ProjectRevision | null>(null);
  // A Start that failed in transit is retried with the same id, so it cannot start twice.
  const startRequestRef = useRef<{ planId: string; requestId: string } | null>(null);
  const loadSeqRef = useRef(0);
  const workspaceIdRef = useRef(workspaceId);
  useLayoutEffect(() => {
    workspaceIdRef.current = workspaceId;
    return () => {
      workspaceIdRef.current = null;
    };
  }, [workspaceId]);

  const refresh = useCallback(async () => {
    if (!workspaceId || !api?.getWorkspaceProject) return;
    const seq = ++loadSeqRef.current;
    try {
      const next = await api.getWorkspaceProject(workspaceId);
      if (seq !== loadSeqRef.current || workspaceIdRef.current !== workspaceId) return;
      if (next?.run?.id && next.run.id === startRequestRef.current?.requestId) {
        startRequestRef.current = null;
      }
      setOverview(next);
      setLoadError(null);
    } catch (error) {
      if (seq !== loadSeqRef.current || workspaceIdRef.current !== workspaceId) return;
      setLoadError(errorMessage(error, "Could not load this project."));
    }
  }, [api, workspaceId]);

  // A different folder is a different project: start over.
  useEffect(() => {
    setOverview(undefined);
    setLoadError(null);
    setActionError(null);
    setNotice(null);
    setDraft(null);
    setEditing(false);
    setConfirmStop(false);
    setRevision(null);
    startRequestRef.current = null;
    void refresh();
  }, [refresh]);

  const running = overview?.runStatus === "running";

  // Task activity and coming back to the window both change what the project shows.
  useEffect(() => {
    if (!workspaceId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refresh();
      }, EVENT_REFRESH_DEBOUNCE_MS);
    };
    const unsubscribe = api?.onTaskEvent?.(schedule);
    window.addEventListener("focus", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe?.();
      window.removeEventListener("focus", schedule);
    };
  }, [api, refresh, workspaceId]);

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => void refresh(), RUNNING_REFRESH_MS);
    return () => clearInterval(interval);
  }, [refresh, running]);

  // Until a run starts, the plan editor is the screen.
  useEffect(() => {
    if (overview && !overview.run && !draft) {
      setDraft(draftFromPlan(overview.plan, overview.project.goal));
    }
  }, [overview, draft]);

  const handleCreate = async (input: { name: string; goal: string; dueAt?: number }) => {
    if (!workspaceId || !api?.enableWorkspaceProject) return;
    setBusy("create");
    setActionError(null);
    try {
      const created = await api.enableWorkspaceProject({ workspaceId, ...input });
      if (workspaceIdRef.current !== workspaceId) return;
      loadSeqRef.current += 1;
      setOverview(created);
      setDraft(draftFromPlan(created.plan, created.project.goal));
    } catch (error) {
      setActionError(errorMessage(error, "Could not create the project."));
    } finally {
      setBusy(null);
    }
  };

  /** Saves the draft when it differs from the latest plan; returns the plan to start. */
  const saveDraft = async (
    current: WorkspaceProjectOverview,
    edit: PlanDraft,
  ): Promise<WorkspaceProjectPlan> => {
    if (current.plan && !isPlanDraftChanged(edit, current.plan)) return current.plan;
    const saved = await api.saveWorkspaceProjectPlan(planSaveRequest(current.project.id, edit));
    if (
      workspaceIdRef.current !== current.project.workspaceId ||
      saved.projectId !== current.project.id
    ) {
      throw new Error("The project changed. Review the saved plan before starting work.");
    }
    setDraft(draftFromPlan(saved, current.project.goal));
    setOverview((previous) => (previous ? { ...previous, plan: saved } : previous));
    return saved;
  };

  const handleSave = async () => {
    if (!overview || !draft) return;
    const problem = planDraftProblem(draft);
    if (problem) {
      setActionError(problem);
      return;
    }
    setBusy("save");
    setActionError(null);
    setNotice(null);
    try {
      const saved = await saveDraft(overview, draft);
      setNotice(`Plan saved (version ${saved.revision}).`);
    } catch (error) {
      setActionError(errorMessage(error, "Could not save the plan."));
    } finally {
      setBusy(null);
    }
  };

  const startPlan = async (current: WorkspaceProjectOverview, plan: WorkspaceProjectPlan) => {
    if (
      workspaceIdRef.current !== current.project.workspaceId ||
      plan.projectId !== current.project.id
    )
      return;
    const pending = startRequestRef.current;
    const requestId = pending?.planId === plan.id ? pending.requestId : newRequestId();
    startRequestRef.current = { planId: plan.id, requestId };
    await api.startWorkspaceProject({ projectId: current.project.id, planId: plan.id, requestId });
    const next = await api.getWorkspaceProject(current.project.workspaceId);
    if (workspaceIdRef.current !== current.project.workspaceId) return;
    if (next?.run?.id !== requestId)
      throw new Error(
        "The project run could not be confirmed. Refresh the project before retrying.",
      );
    startRequestRef.current = null;
    loadSeqRef.current += 1;
    setOverview(next);
    setEditing(false);
    setDraft(null);
  };

  const handleStartDraft = async () => {
    if (!overview || !draft) return;
    const problem = planDraftProblem(draft);
    if (problem) {
      setActionError(problem);
      return;
    }
    setBusy("start");
    setActionError(null);
    setNotice(null);
    try {
      const plan = await saveDraft(overview, draft);
      await startPlan(overview, plan);
    } catch (error) {
      setActionError(errorMessage(error, "Could not start the work."));
    } finally {
      setBusy(null);
    }
  };

  const handleStartLatest = async () => {
    if (!overview?.plan) return;
    setBusy("start");
    setActionError(null);
    setNotice(null);
    try {
      await startPlan(overview, overview.plan);
    } catch (error) {
      setActionError(errorMessage(error, "Could not start the work."));
    } finally {
      setBusy(null);
    }
  };

  const handleStop = async () => {
    if (!overview) return;
    setBusy("stop");
    setActionError(null);
    try {
      const next = await api.stopWorkspaceProject(overview.project.id);
      loadSeqRef.current += 1;
      setOverview(next);
      setConfirmStop(false);
    } catch (error) {
      setActionError(errorMessage(error, "Could not stop the work."));
    } finally {
      setBusy(null);
    }
  };

  const openEditor = () => {
    if (!overview) return;
    setDraft(draftFromPlan(overview.plan, overview.project.goal));
    setEditing(true);
    setActionError(null);
    setNotice(null);
  };

  const closeEditor = () => {
    setEditing(false);
    setDraft(null);
    setActionError(null);
    setNotice(null);
  };

  let body: React.ReactNode;
  let title = "Project plan";
  let subtitle: React.ReactNode =
    "Give a folder a goal, plan up to five tasks, and follow the work to its files.";

  if (!available) {
    body = <p className="project-panel-empty">Project plans are available in the desktop app.</p>;
  } else if (!workspaceId) {
    body = (
      <section className="calm-card project-panel-card project-panel-intro">
        <ListChecks size={22} aria-hidden="true" />
        <h2>Choose a folder first</h2>
        <p>
          A project belongs to a saved folder: its tasks run there and leave their files there. You
          can also choose <strong>Plan work</strong> from a folder&apos;s menu in the sidebar.
        </p>
        {onPickFolder && (
          <div className="project-panel-actions project-panel-actions-start">
            <button type="button" className="primary" onClick={onPickFolder}>
              <FolderOpen size={15} aria-hidden="true" />
              Choose folder
            </button>
          </div>
        )}
      </section>
    );
  } else if (overview === undefined) {
    body = loadError ? (
      <p className="project-panel-error" role="alert">
        {loadError}{" "}
        <button type="button" className="project-panel-link" onClick={() => void refresh()}>
          Try again
        </button>
      </p>
    ) : (
      <p className="project-panel-empty loading-note">Loading…</p>
    );
  } else if (overview === null) {
    body = (
      <ProjectCreateForm
        defaultName={workspace?.name ?? ""}
        busy={busy === "create"}
        error={actionError}
        onCreate={handleCreate}
      />
    );
  } else {
    title = overview.project.name;
    subtitle = (
      <>
        {workspace?.name}
        {formatDue(overview.project.dueAt) ? ` · ${formatDue(overview.project.dueAt)}` : ""}
      </>
    );
    const showEditor = (!overview.run || editing) && draft;
    body = showEditor ? (
      <PlanEditor
        draft={draft}
        plan={overview.plan}
        editingRun={Boolean(overview.run)}
        running={running}
        busy={busy}
        error={actionError}
        notice={notice}
        onChange={(next) => {
          setDraft(next);
          setNotice(null);
        }}
        onSave={() => void handleSave()}
        onStart={() => void handleStartDraft()}
        onCancel={overview.run ? closeEditor : undefined}
      />
    ) : overview.run ? (
      <ProjectRunView
        overview={overview}
        running={running}
        busy={busy}
        error={actionError}
        confirmStop={confirmStop}
        onConfirmStop={setConfirmStop}
        onStop={() => void handleStop()}
        onEditPlan={openEditor}
        onStartAgain={() => void handleStartLatest()}
        onOpenTask={onOpenTask}
        onPreview={setRevision}
      />
    ) : (
      <p className="project-panel-empty loading-note">Loading…</p>
    );
  }

  return (
    <main className="main-content calm-view project-panel">
      <div className="calm-view-inner project-panel-inner">
        <header className="calm-view-header project-panel-header">
          <div className="project-panel-heading">
            <h1 className="calm-view-title">{title}</h1>
            <p className="calm-view-subtitle">{subtitle}</p>
          </div>
          {overview && (
            <span className={`project-panel-status tone-${toneFor(overview.phase)}`}>
              {PHASE_LABELS[overview.phase]}
            </span>
          )}
        </header>
        {body}
      </div>
      {revision && workspace && overview?.project.id === revision.projectId && (
        <ProjectRevisionReview
          key={`${revision.runId}:${revision.artifactId}:${revision.sha256}`}
          revision={revision}
          onClose={() => setRevision(null)}
        />
      )}
    </main>
  );
}

export function ProjectCreateForm({
  defaultName,
  busy,
  error,
  onCreate,
}: {
  defaultName: string;
  busy: boolean;
  error: string | null;
  onCreate: (input: { name: string; goal: string; dueAt?: number }) => void;
}) {
  const id = useId();
  const [name, setName] = useState(defaultName);
  const [goal, setGoal] = useState("");
  const [due, setDue] = useState("");
  const missing = !name.trim()
    ? "Give the project a name."
    : !goal.trim()
      ? "Say what it should achieve."
      : null;

  return (
    <form
      className="calm-card project-panel-card project-panel-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (missing || busy) return;
        onCreate({ name: name.trim(), goal: goal.trim(), dueAt: dueAtFromDateInput(due) });
      }}
    >
      <h2>Start a project in this folder</h2>
      <p className="project-panel-help">
        A project keeps a goal and a short plan. Tasks run in this folder and leave their files
        here.
      </p>
      <label htmlFor={`${id}-name`}>Name</label>
      <input
        id={`${id}-name`}
        value={name}
        maxLength={PROJECT_NAME_MAX}
        onChange={(event) => setName(event.target.value)}
      />
      <label htmlFor={`${id}-goal`}>Goal</label>
      <textarea
        id={`${id}-goal`}
        value={goal}
        rows={3}
        maxLength={PROJECT_GOAL_MAX}
        placeholder="What should be true when this project is done?"
        onChange={(event) => setGoal(event.target.value)}
      />
      <label htmlFor={`${id}-due`}>
        Due date <span className="project-panel-optional">optional</span>
      </label>
      <input
        id={`${id}-due`}
        type="date"
        value={due}
        onChange={(event) => setDue(event.target.value)}
      />
      {error && (
        <p className="project-panel-error" role="alert">
          {error}
        </p>
      )}
      <div className="project-panel-actions">
        <button type="submit" className="primary" disabled={Boolean(missing) || busy}>
          {busy ? "Creating…" : "Create project"}
        </button>
      </div>
    </form>
  );
}

export function PlanEditor({
  draft,
  plan,
  editingRun,
  running,
  busy,
  error,
  notice,
  onChange,
  onSave,
  onStart,
  onCancel,
}: {
  draft: PlanDraft;
  plan: WorkspaceProjectPlan | undefined;
  editingRun: boolean;
  running: boolean;
  busy: "create" | "save" | "start" | "stop" | null;
  error: string | null;
  notice: string | null;
  onChange: (draft: PlanDraft) => void;
  onSave: () => void;
  onStart: () => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const changed = !plan || isPlanDraftChanged(draft, plan);
  const problem = planDraftProblem(draft);

  return (
    <fieldset
      className="calm-card project-panel-card project-panel-editor"
      aria-label="Plan"
      disabled={busy !== null}
    >
      <div className="project-panel-section-head">
        <h2>{editingRun ? "Edit plan" : "Plan"}</h2>
        {plan && <span className="project-panel-meta">Version {plan.revision}</span>}
      </div>
      <label htmlFor={`${id}-goal`}>Goal</label>
      <textarea
        id={`${id}-goal`}
        value={draft.goal}
        rows={2}
        maxLength={PROJECT_GOAL_MAX}
        onChange={(event) => onChange({ ...draft, goal: event.target.value })}
      />
      <label htmlFor={`${id}-constraints`}>
        Constraints <span className="project-panel-optional">optional</span>
      </label>
      <textarea
        id={`${id}-constraints`}
        value={draft.constraints}
        rows={2}
        maxLength={PROJECT_CONSTRAINTS_MAX}
        placeholder="Tone, sources to use, files not to touch…"
        onChange={(event) => onChange({ ...draft, constraints: event.target.value })}
      />
      <ol className="project-panel-plan-tasks">
        {draft.tasks.map((task, index) => (
          <PlanTaskEditor key={task.key} draft={draft} index={index} onChange={onChange} />
        ))}
      </ol>
      <button
        type="button"
        className="project-panel-add"
        disabled={!canAddTask(draft)}
        onClick={() => onChange(addPlanTask(draft))}
      >
        <Plus size={15} aria-hidden="true" />
        {canAddTask(draft) ? "Add task" : `Up to ${PROJECT_MAX_TASKS} tasks`}
      </button>
      {error ? (
        <p className="project-panel-error" role="alert">
          {error}
        </p>
      ) : notice ? (
        <p className="project-panel-notice" role="status">
          {notice}
        </p>
      ) : problem ? (
        <p className="project-panel-hint">{problem}</p>
      ) : running ? (
        <p className="project-panel-hint">Work is running. Start this plan once it stops.</p>
      ) : null}
      <div className="project-panel-actions">
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={busy !== null}>
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={onSave}
          disabled={!changed || Boolean(problem) || busy !== null}
        >
          {busy === "save" ? "Saving…" : "Save plan"}
        </button>
        <button
          type="button"
          className="primary"
          onClick={onStart}
          disabled={Boolean(problem) || running || busy !== null}
        >
          {busy === "start" ? "Starting…" : "Start work"}
        </button>
      </div>
    </fieldset>
  );
}

function PlanTaskEditor({
  draft,
  index,
  onChange,
}: {
  draft: PlanDraft;
  index: number;
  onChange: (draft: PlanDraft) => void;
}) {
  const id = useId();
  const task = draft.tasks[index];
  const delivery = task.delivery;
  const others = draft.tasks.filter((entry) => entry.key !== task.key);
  const patch = (fields: Parameters<typeof updatePlanTask>[2]) =>
    onChange(updatePlanTask(draft, task.key, fields));

  return (
    <li className="project-panel-plan-task">
      <div className="project-panel-plan-task-head">
        <span className="project-panel-plan-task-number">Task {index + 1}</span>
        <button
          type="button"
          className="project-panel-icon-button"
          aria-label={`Remove task ${index + 1}`}
          title="Remove task"
          disabled={draft.tasks.length === 1}
          onClick={() => onChange(removePlanTask(draft, task.key))}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
      <label htmlFor={`${id}-title`} className="project-panel-visually-hidden">
        Task {index + 1} name
      </label>
      <input
        id={`${id}-title`}
        className="project-panel-plan-task-title"
        value={task.title}
        maxLength={PROJECT_TASK_TITLE_MAX}
        placeholder="Name"
        onChange={(event) => patch({ title: event.target.value })}
      />
      <label htmlFor={`${id}-instructions`}>Instructions</label>
      <textarea
        id={`${id}-instructions`}
        value={task.instructions}
        rows={3}
        maxLength={PROJECT_TASK_TEXT_MAX}
        placeholder="What should this task do?"
        onChange={(event) => patch({ instructions: event.target.value })}
      />
      <div className="project-panel-plan-task-grid">
        <div>
          <label htmlFor={`${id}-kind`}>Output type</label>
          <select
            id={`${id}-kind`}
            value={delivery?.kind ?? ""}
            onChange={(event) => {
              const kind = event.target.value;
              patch({
                delivery:
                  kind === "file"
                    ? { version: 1, kind, path: "" }
                    : kind === "text"
                      ? { version: 1, kind }
                      : kind === "external_receipt"
                        ? { version: 1, kind, source: "" }
                        : undefined,
              });
            }}
          >
            <option value="">Choose an output</option>
            <option value="text">Text response</option>
            <option value="file">File</option>
            <option value="external_receipt">External receipt</option>
          </select>
        </div>
        {delivery?.kind === "file" && (
          <div>
            <label htmlFor={`${id}-path`}>Exact file path in this folder</label>
            <input
              id={`${id}-path`}
              value={delivery.path}
              maxLength={PROJECT_PATH_MAX}
              placeholder="reports/brief.md"
              spellCheck={false}
              onChange={(event) => patch({ delivery: { ...delivery, path: event.target.value } })}
            />
          </div>
        )}
        {delivery?.kind === "external_receipt" && (
          <div>
            <label htmlFor={`${id}-source`}>Receipt source</label>
            <input
              id={`${id}-source`}
              value={delivery.source}
              maxLength={PROJECT_SOURCE_MAX}
              placeholder="mcp:Linear:create_issue"
              spellCheck={false}
              onChange={(event) => patch({ delivery: { ...delivery, source: event.target.value } })}
            />
          </div>
        )}
        {(delivery?.kind === "file" || delivery?.kind === "text") && (
          <div>
            <label htmlFor={`${id}-contains`}>
              Must contain <span className="project-panel-optional">optional</span>
            </label>
            <input
              id={`${id}-contains`}
              value={delivery.contains ?? ""}
              maxLength={PROJECT_MATCH_MAX}
              placeholder="Exact text, case-sensitive"
              onChange={(event) =>
                patch({ delivery: { ...delivery, contains: event.target.value } })
              }
            />
          </div>
        )}
      </div>
      {delivery?.kind === "external_receipt" && (
        <p className="project-panel-hint">
          Use mcp:server:tool or application:capability. This task needs a verified receipt.
          Approval rules still apply.
        </p>
      )}
      {delivery?.kind === "file" && (
        <p className="project-panel-hint">
          The task must write this file. CoWork OS checks the recorded version, up to 16 MB. Text
          checks require UTF-8.
        </p>
      )}
      <div className="project-panel-plan-task-grid">
        <div>
          <label htmlFor={`${id}-output`}>Delivers</label>
          <input
            id={`${id}-output`}
            value={task.output}
            maxLength={PROJECT_TASK_TEXT_MAX}
            placeholder="Describe the expected result"
            onChange={(event) => patch({ output: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor={`${id}-check`}>
            Done when <span className="project-panel-optional">human review</span>
          </label>
          <input
            id={`${id}-check`}
            value={task.check}
            maxLength={PROJECT_TASK_TEXT_MAX}
            placeholder="How to tell it is finished"
            onChange={(event) => patch({ check: event.target.value })}
          />
        </div>
      </div>
      {others.length > 0 && (
        <div className="project-panel-needs" role="group" aria-label={`Task ${index + 1} needs`}>
          <span>Needs</span>
          {others.map((other) => {
            const otherIndex = draft.tasks.indexOf(other);
            const selected = task.dependsOn.includes(other.key);
            return (
              <button
                key={other.key}
                type="button"
                className={`project-panel-chip${selected ? " selected" : ""}`}
                aria-pressed={selected}
                onClick={() => onChange(togglePlanDependency(draft, task.key, other.key))}
              >
                {other.title.trim() || `Task ${otherIndex + 1}`}
              </button>
            );
          })}
        </div>
      )}
    </li>
  );
}

export function ProjectRunView({
  overview,
  running,
  busy,
  error,
  confirmStop,
  onConfirmStop,
  onStop,
  onEditPlan,
  onStartAgain,
  onOpenTask,
  onPreview,
}: {
  overview: WorkspaceProjectOverview;
  running: boolean;
  busy: "create" | "save" | "start" | "stop" | null;
  error: string | null;
  confirmStop: boolean;
  onConfirmStop: (value: boolean) => void;
  onStop: () => void;
  onEditPlan: () => void;
  onStartAgain: () => void;
  onOpenTask: (taskId: string) => void;
  onPreview: (revision: ProjectRevision) => void;
}) {
  const plan = overview.runPlan ?? overview.plan;
  const needsOutputReview = overview.plan?.tasks.some(
    (step) => !projectDeliverySchema.safeParse(step.delivery).success,
  );
  const responses = overview.tasks.filter((task) => task.text || task.receiptId);
  const needsYou = useMemo(() => projectNeedsYouRows(overview), [overview]);
  const summary = summarizeProjectCounts(overview);
  const titles = useMemo(
    () => new Map(overview.tasks.map((task) => [task.key, task.title])),
    [overview.tasks],
  );
  const newerPlan =
    overview.plan && overview.runPlan && overview.plan.revision > overview.runPlan.revision
      ? overview.plan
      : undefined;

  return (
    <div className="project-panel-run">
      <section className="calm-card project-panel-card project-panel-goal" aria-label="Goal">
        <p className="project-panel-goal-text">{plan?.goal ?? overview.project.goal}</p>
        {plan?.constraints && <p className="project-panel-help">{plan.constraints}</p>}
        {summary && <p className="project-panel-summary">{summary}</p>}
        {needsOutputReview && (
          <p className="project-panel-hint">
            Edit this plan and choose an output type for each task before starting again.
          </p>
        )}
        {newerPlan && (
          <p className="project-panel-hint">
            Plan version {newerPlan.revision} is saved but not started.
          </p>
        )}
        {error && (
          <p className="project-panel-error" role="alert">
            {error}
          </p>
        )}
        <div className="project-panel-actions">
          {running ? (
            confirmStop ? (
              <span className="project-panel-confirm">
                Stop every task in this project?
                <button type="button" className="danger" onClick={onStop} disabled={busy !== null}>
                  {busy === "stop" ? "Stopping…" : "Stop work"}
                </button>
                <button type="button" onClick={() => onConfirmStop(false)} disabled={busy !== null}>
                  Keep working
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => onConfirmStop(true)}>
                Stop
              </button>
            )
          ) : (
            <>
              <button type="button" onClick={onEditPlan} disabled={busy !== null}>
                Edit plan
              </button>
              {overview.plan && (
                <button
                  type="button"
                  className="primary"
                  onClick={onStartAgain}
                  disabled={busy !== null || needsOutputReview}
                >
                  {busy === "start" ? "Starting…" : newerPlan ? "Start new plan" : "Start again"}
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {needsYou.length > 0 && (
        <section className="project-panel-section" aria-label="Needs you">
          <h2>Needs you</h2>
          <ul className="project-panel-rows">
            {needsYou.map((row) => (
              <li key={row.key} className="project-panel-row">
                <span className="project-panel-status tone-needs">Needs you</span>
                <span className="project-panel-row-main">
                  <span className="project-panel-row-title" title={row.summary}>
                    {row.summary}
                  </span>
                  <span className="project-panel-row-meta">{row.taskTitle}</span>
                </span>
                {row.taskId && (
                  <button
                    type="button"
                    className="project-panel-row-action"
                    onClick={() => onOpenTask(row.taskId!)}
                  >
                    Open task
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="project-panel-section" aria-label="Work">
        <h2>Work</h2>
        <ul className="project-panel-rows">
          {overview.tasks.map((task) => (
            <ProjectTaskRow key={task.key} task={task} titles={titles} onOpenTask={onOpenTask} />
          ))}
        </ul>
      </section>

      <section className="project-panel-section" aria-label="Deliverables">
        <h2>Deliverables</h2>
        {responses.map((task) => (
          <details className="project-panel-response" key={task.key}>
            <summary>
              {task.title} · {task.receiptId ? "Verified receipt" : "Text response"}
            </summary>
            {task.receiptId && (
              <p>
                {task.delivery?.kind === "external_receipt" && task.delivery.source} ·{" "}
                {task.receiptId}
              </p>
            )}
            {task.text && <pre>{task.text}</pre>}
            <p className="project-panel-help">Review for {task.check}</p>
          </details>
        ))}
        {overview.deliverables.length === 0 ? (
          !responses.length && (
            <p className="project-panel-empty">Verified outputs will appear here.</p>
          )
        ) : (
          <ul className="project-panel-rows">
            {overview.deliverables.map((file) => (
              <li key={`${file.runId}:${file.taskKey}:${file.path}`} className="project-panel-row">
                <FileText size={16} aria-hidden="true" className="project-panel-file-icon" />
                <span className="project-panel-row-main">
                  <span className="project-panel-row-title project-panel-path" title={file.path}>
                    {file.path}
                  </span>
                  <span className="project-panel-row-meta">
                    From{" "}
                    {file.earlierRun
                      ? `${file.earlierRun.taskTitle}, an earlier run`
                      : (titles.get(file.taskKey) ?? file.taskKey)}{" "}
                    · <span title={`SHA-256 ${file.sha256}`}>{file.sha256.slice(0, 8)}</span>
                  </span>
                </span>
                {file.runId && file.artifactId && file.taskId ? (
                  <button
                    type="button"
                    className="project-panel-row-action"
                    onClick={() =>
                      onPreview({
                        projectId: overview.project.id,
                        runId: file.runId!,
                        taskKey: file.taskKey,
                        taskId: file.taskId!,
                        artifactId: file.artifactId!,
                        path: file.path,
                        sha256: file.sha256,
                      })
                    }
                  >
                    Preview
                  </button>
                ) : (
                  <span className="project-panel-meta">Historical file · unverified</span>
                )}
                {file.taskId && (
                  <button
                    type="button"
                    className="project-panel-row-action"
                    onClick={() => onOpenTask(file.taskId!)}
                  >
                    Open task
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ProjectTaskRow({
  task,
  titles,
  onOpenTask,
}: {
  task: WorkspaceProjectTaskView;
  titles: ReadonlyMap<string, string>;
  onOpenTask: (taskId: string) => void;
}) {
  const stateLabel = STATE_LABELS[task.state];
  const detail =
    task.error ||
    (task.state === "waiting" && task.dependsOn.length > 0
      ? `After ${task.dependsOn.map((key) => titles.get(key) ?? key).join(", ")}`
      : "") ||
    (task.label && task.label !== stateLabel ? task.label : "");
  return (
    <li className="project-panel-row">
      <span className={`project-panel-status tone-${toneFor(task.state)}`}>{stateLabel}</span>
      <span className="project-panel-row-main">
        <span className="project-panel-row-title" title={task.title}>
          {task.title}
        </span>
        {task.delivery && (
          <span
            className="project-panel-row-meta"
            title={projectDeliveryDescription(task.delivery)}
          >
            {projectDeliveryDescription(task.delivery)}
          </span>
        )}
        {detail && (
          <span className="project-panel-row-meta" title={detail}>
            {detail}
          </span>
        )}
      </span>
      {task.taskId && (
        <button
          type="button"
          className="project-panel-row-action"
          onClick={() => onOpenTask(task.taskId!)}
        >
          Open task
        </button>
      )}
    </li>
  );
}
