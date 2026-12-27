import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Task, TaskStatus } from "../../../shared/types";
import type { TaskProposal, TaskProposalStartOptions } from "../../../shared/task-proposals";
import type { TaskProposalAction } from "../../hooks/useTaskProposals";
import type { Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { SuggestedTasksContext } from "./suggested-tasks-context";
import {
  SuggestedTaskOptionsPopover,
  type SuggestedTaskOptionsContext,
} from "./SuggestedTaskOptionsPopover";
import "./suggested-tasks.css";

const STATUS_EVENT_TYPES = new Set([
  "task_status",
  "task_started",
  "task_completed",
  "task_failed",
  "task_cancelled",
  "task_paused",
  "task_resumed",
  "task_interrupted",
  "follow_up_completed",
  // A failure arrives live as timeline_error, which keeps its own type.
  "timeline_error",
]);

type StartedTaskEvent = {
  taskId?: string;
  type?: string;
  legacyType?: string;
  status?: string;
  payload?: unknown;
};

/**
 * Whether a live event can change a started task's status. Live events arrive as timeline
 * projections (timeline_step_finished and friends), so the raw type alone never matches.
 */
export function isStartedTaskStatusEvent(event: StartedTaskEvent | null | undefined): boolean {
  if (!event?.type) return false;
  const effectiveType = getEffectiveTaskEventType({
    type: event.type,
    legacyType: event.legacyType,
    status: event.status,
    payload: event.payload,
  } as Parameters<typeof getEffectiveTaskEventType>[0]);
  return STATUS_EVENT_TYPES.has(effectiveType) || STATUS_EVENT_TYPES.has(event.type);
}

/** Live status of the tasks started from this card, kept current from task events. */
function useStartedTaskStatuses(taskIds: string[]): Record<string, TaskStatus | undefined> {
  const [statuses, setStatuses] = useState<Record<string, TaskStatus | undefined>>({});
  const idsKey = taskIds.join(",");
  useEffect(() => {
    const ids = idsKey ? idsKey.split(",") : [];
    if (ids.length === 0 || typeof window.electronAPI?.getTask !== "function") return;
    let current = true;
    const refresh = (id: string) => {
      void window.electronAPI
        .getTask(id)
        .then((task: Task | null | undefined) => {
          if (current && task?.status) setStatuses((prev) => ({ ...prev, [id]: task.status }));
        })
        .catch(() => undefined);
    };
    ids.forEach(refresh);
    const unsubscribe =
      typeof window.electronAPI.onTaskEvent === "function"
        ? window.electronAPI.onTaskEvent((event: StartedTaskEvent) => {
            if (event?.taskId && ids.includes(event.taskId) && isStartedTaskStatusEvent(event)) {
              refresh(event.taskId);
            }
          })
        : undefined;
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [idsKey]);
  return statuses;
}

function describeStartedStatus(
  status: TaskStatus | undefined,
  t: Translator,
): { label: string; tone: string } {
  switch (status) {
    case "completed":
      return { label: t("conversationCard.suggestedTasks.status.done"), tone: "done" };
    case "failed":
      return { label: t("conversationCard.suggestedTasks.status.failed"), tone: "failed" };
    case "cancelled":
      return { label: t("conversationCard.suggestedTasks.status.stopped"), tone: "muted" };
    case "paused":
    case "blocked":
      return { label: t("conversationCard.suggestedTasks.status.needsYou"), tone: "attention" };
    case "pending":
    case "queued":
      return { label: t("conversationCard.suggestedTasks.status.queued"), tone: "muted" };
    case undefined:
      return { label: t("conversationCard.suggestedTasks.status.started"), tone: "muted" };
    default:
      return { label: t("conversationCard.suggestedTasks.status.running"), tone: "running" };
  }
}

/** One turn's card, fed from SuggestedTasksContext. */
export function ConnectedSuggestedTasksCard({ proposalIds }: { proposalIds: string[] }) {
  const context = useContext(SuggestedTasksContext);
  if (!context || !context.state.available) return null;
  const { state, optionsContext, onOpenTask, doHereAvailable = true } = context;
  const proposals = proposalIds
    .map((id) => state.proposals.get(id))
    .filter((proposal): proposal is TaskProposal => Boolean(proposal));
  return (
    <SuggestedTasksCard
      proposals={proposals}
      busy={state.busy}
      errors={state.errors}
      optionsContext={optionsContext}
      onStart={(id, options) => void state.start(id, options)}
      onStartAll={(ids) => void state.startAll(ids)}
      onDoHere={doHereAvailable ? (id) => void state.doHere(id) : undefined}
      onDismiss={(id) => void state.dismiss(id)}
      onOpenTask={onOpenTask}
    />
  );
}

interface SuggestedTasksCardProps {
  proposals: TaskProposal[];
  busy: Record<string, TaskProposalAction | undefined>;
  errors: Record<string, string | undefined>;
  optionsContext: SuggestedTaskOptionsContext;
  onStart: (proposalId: string, options?: TaskProposalStartOptions) => void;
  onStartAll: (proposalIds: string[]) => void;
  /** Left out where the task takes no follow-ups; the card then has no "Do it here". */
  onDoHere?: (proposalId: string) => void;
  onDismiss: (proposalId: string) => void;
  onOpenTask?: (taskId: string) => void;
}

/**
 * The tasks the agent suggested in one turn: "N suggested tasks" with Start all, and per
 * task Options, Do it here and Start. Started tasks stay as a status row that opens them;
 * dismissed, withdrawn, expired and done-here suggestions leave the card.
 */
export function SuggestedTasksCard({
  proposals,
  busy,
  errors,
  optionsContext,
  onStart,
  onStartAll,
  onDoHere,
  onDismiss,
  onOpenTask,
}: SuggestedTasksCardProps) {
  const { language, t } = useTranslation();
  const visible = useMemo(
    () =>
      proposals.filter(
        (proposal) => proposal.status === "pending" || proposal.status === "started",
      ),
    [proposals],
  );
  const pending = visible.filter((proposal) => proposal.status === "pending");
  const startedIds = visible
    .map((proposal) => (proposal.status === "started" ? proposal.startedTaskId : undefined))
    .filter((id): id is string => Boolean(id));
  const startedStatuses = useStartedTaskStatuses(startedIds);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [optionsOpenFor, setOptionsOpenFor] = useState<string | null>(null);
  const [optionsById, setOptionsById] = useState<Record<string, TaskProposalStartOptions>>({});
  const anyBusy = pending.some((proposal) => busy[proposal.id]);

  if (visible.length === 0) return null;

  return (
    <section
      className="suggested-tasks"
      aria-label={t("conversationCard.suggestedTasks.regionAria")}
      lang={language}
    >
      <header className="suggested-tasks-header">
        <span className="suggested-tasks-heading">
          {visible.length === 1
            ? t("conversationCard.suggestedTasks.headingOne")
            : t("conversationCard.suggestedTasks.headingMany", { count: visible.length })}
        </span>
        {pending.length >= 2 && (
          <button
            type="button"
            className="suggested-tasks-start-all"
            disabled={anyBusy}
            onClick={() => onStartAll(pending.map((proposal) => proposal.id))}
          >
            {t("conversationCard.suggestedTasks.startAll")}
          </button>
        )}
      </header>
      <ul className="suggested-tasks-list">
        {visible.map((proposal) =>
          proposal.status === "started" ? (
            <StartedRow
              key={proposal.id}
              proposal={proposal}
              status={proposal.startedTaskId ? startedStatuses[proposal.startedTaskId] : undefined}
              onOpenTask={onOpenTask}
            />
          ) : (
            <PendingRow
              key={proposal.id}
              proposal={proposal}
              busy={busy[proposal.id]}
              error={errors[proposal.id]}
              expanded={expandedId === proposal.id}
              onToggleExpanded={() =>
                setExpandedId((current) => (current === proposal.id ? null : proposal.id))
              }
              optionsOpen={optionsOpenFor === proposal.id}
              onToggleOptions={() =>
                setOptionsOpenFor((current) => (current === proposal.id ? null : proposal.id))
              }
              onCloseOptions={() => setOptionsOpenFor(null)}
              options={optionsById[proposal.id]}
              onOptionsChange={(options) =>
                setOptionsById((prev) => ({ ...prev, [proposal.id]: options }))
              }
              optionsContext={optionsContext}
              onStart={() => {
                setOptionsOpenFor(null);
                onStart(proposal.id, optionsById[proposal.id]);
              }}
              onDoHere={onDoHere ? () => onDoHere(proposal.id) : undefined}
              onDismiss={() => onDismiss(proposal.id)}
            />
          ),
        )}
      </ul>
    </section>
  );
}

function PendingRow({
  proposal,
  busy,
  error,
  expanded,
  onToggleExpanded,
  optionsOpen,
  onToggleOptions,
  onCloseOptions,
  options,
  onOptionsChange,
  optionsContext,
  onStart,
  onDoHere,
  onDismiss,
}: {
  proposal: TaskProposal;
  busy: TaskProposalAction | undefined;
  error: string | undefined;
  expanded: boolean;
  onToggleExpanded: () => void;
  optionsOpen: boolean;
  onToggleOptions: () => void;
  onCloseOptions: () => void;
  options: TaskProposalStartOptions | undefined;
  onOptionsChange: (options: TaskProposalStartOptions) => void;
  optionsContext: SuggestedTaskOptionsContext;
  onStart: () => void;
  onDoHere?: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const isBusy = Boolean(busy);
  return (
    <li className="suggested-task" aria-busy={isBusy}>
      <div className="suggested-task-title-row">
        <h4 className="suggested-task-title">{proposal.title}</h4>
        <button
          type="button"
          className="suggested-task-dismiss"
          aria-label={t("conversationCard.suggestedTasks.dismissAria", {
            title: proposal.title,
          })}
          title={t("conversationCard.suggestedTasks.dismiss")}
          disabled={isBusy}
          onClick={onDismiss}
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        className={`suggested-task-summary ${expanded ? "expanded" : ""}`}
        aria-expanded={expanded}
        title={
          expanded
            ? t("conversationCard.suggestedTasks.collapseTitle")
            : t("conversationCard.suggestedTasks.expandTitle")
        }
        onClick={onToggleExpanded}
      >
        <span className="suggested-task-summary-text">{proposal.summary}</span>
      </button>
      {expanded && (
        <div
          className="suggested-task-brief"
          role="region"
          aria-label={t("conversationCard.suggestedTasks.fullTaskAria")}
        >
          {proposal.brief}
        </div>
      )}
      {error && (
        <p className="suggested-task-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggested-task-actions">
        <div className="suggested-task-options-anchor">
          <button
            ref={optionsButtonRef}
            type="button"
            className={`suggested-task-options-button ${optionsOpen ? "open" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={optionsOpen}
            disabled={isBusy}
            onClick={onToggleOptions}
          >
            {t("conversationCard.suggestedTasks.options")}
          </button>
          {optionsOpen && (
            <SuggestedTaskOptionsPopover
              proposal={proposal}
              context={optionsContext}
              value={options}
              onChange={onOptionsChange}
              onClose={onCloseOptions}
              anchorRef={optionsButtonRef}
            />
          )}
        </div>
        <div className="suggested-task-primary-actions">
          {onDoHere && (
            <button
              type="button"
              className="suggested-task-do-here"
              disabled={isBusy}
              onClick={onDoHere}
            >
              {busy === "here"
                ? t("conversationCard.suggestedTasks.sending")
                : t("conversationCard.suggestedTasks.doItHere")}
            </button>
          )}
          <button
            type="button"
            className="suggested-task-start"
            disabled={isBusy}
            onClick={onStart}
          >
            {busy === "start"
              ? t("conversationCard.suggestedTasks.starting")
              : t("conversationCard.suggestedTasks.start")}
          </button>
        </div>
      </div>
    </li>
  );
}

function StartedRow({
  proposal,
  status,
  onOpenTask,
}: {
  proposal: TaskProposal;
  status: TaskStatus | undefined;
  onOpenTask?: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const { label, tone } = describeStartedStatus(status, t);
  const taskId = proposal.startedTaskId;
  return (
    <li className="suggested-task suggested-task-started">
      <span className={`suggested-task-status-dot ${tone}`} aria-hidden="true" />
      <span className="suggested-task-started-title">{proposal.title}</span>
      <span className={`suggested-task-status ${tone}`}>{label}</span>
      {taskId && onOpenTask && (
        <button type="button" className="suggested-task-open" onClick={() => onOpenTask(taskId)}>
          {t("conversationCard.suggestedTasks.open")}
        </button>
      )}
    </li>
  );
}
