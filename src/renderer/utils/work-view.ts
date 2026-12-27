import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import { classifyRunOutcome } from "../../shared/run-outcome";
import {
  attentionActorForTask,
  attentionOriginForTask,
  attentionPlaceForTask,
  classifyTaskActivity,
  type AttentionActor,
  type AttentionItem,
  type AttentionOrigin,
  type AttentionPlace,
  type AttentionSystemActorId,
  type AttentionTaskContext,
} from "../../shared/attention";
import {
  deriveCanonicalTaskStatus,
  isActiveTaskStatus,
  isIdleFork,
} from "../../shared/task-status";
import type { Task, Workspace } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { getSidebarSessionTitle, isSidebarRecentWorkspace } from "../components/Sidebar";

/**
 * The Work view: every root session, whoever started it, grouped by project, with repeated
 * runs of the same work collapsed into one row. Status and "next decision" come from the
 * same rules and queue as the Today stack and the sidebar, so the three agree.
 */

export type WorkStatus =
  | "needs"
  | "running"
  | "done"
  | "review"
  | "partial"
  | "cancelled"
  | "failed";
export type WorkStatusFilter = "all" | WorkStatus;
export type WorkOriginFilter = "any" | AttentionOrigin["kind"];
type WorkActorFilter = "anyone" | `system:${AttentionSystemActorId}` | `named:${string}`;

export interface WorkFilters {
  status: WorkStatusFilter;
  origin: WorkOriginFilter;
  actor: WorkActorFilter;
  query: string;
}

export const DEFAULT_WORK_FILTERS: WorkFilters = {
  status: "all",
  origin: "any",
  actor: "anyone",
  query: "",
};

export interface WorkRun {
  task: Task;
  status: WorkStatus;
  statusLabel: string;
  at: number;
}

export interface WorkRow {
  /** Stable while the runs and project labels load: the workspace and normalized title. */
  id: string;
  title: string;
  status: WorkStatus;
  statusLabel: string;
  /** The run the row stands for: the one waiting on the user, else running, else the latest. */
  task: Task;
  /** All runs of this work, newest first. More than one when repeated runs were collapsed. */
  runs: WorkRun[];
  /** One representative task ID per other idle session that can be archived. */
  archivableTaskIds: string[];
  /** The queue item waiting on the user for this work, when there is one. */
  decision?: AttentionItem;
  actor: AttentionActor;
  origin: AttentionOrigin;
  place: AttentionPlace;
  at: number;
}

export interface WorkGroup {
  /** The workspace id, or "none" for sessions outside a project. */
  id: string;
  label: string;
  rows: WorkRow[];
  needs: number;
  running: number;
}

export interface WorkModel {
  groups: WorkGroup[];
  /** Rows per status after the search, origin and actor filters, before the status filter. */
  counts: Record<WorkStatusFilter, number>;
  /** Owners present, with the current user first. Values stay stable across languages. */
  actors: { value: WorkActorFilter; actor: AttentionActor }[];
}

const NO_PROJECT = "none";

/**
 * Sessions that belong to another surface: sub-agents, side chats, agent panel turns and the
 * record of a project run, which is followed on the project's page.
 */
function isWorkSession(task: Task): boolean {
  if (task.parentTaskId || task.agentConfig?.workspaceProjectRun) return false;
  return task.source !== "managed_agent_panel" && task.source !== "side_chat";
}

const STATUS_ORDER: Record<WorkStatus, number> = {
  needs: 0,
  running: 1,
  failed: 2,
  review: 3,
  done: 3,
  partial: 3,
  cancelled: 3,
};

function normalizeTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function runAt(task: Task): number {
  return task.updatedAt || task.completedAt || task.createdAt;
}

function sessionIdForTask(task: Task): string {
  return task.sessionId || task.id;
}

/**
 * The status labels the shared rules produce, as catalog keys. Run-outcome and activity
 * labels already published for the sidebar and the conversation flow are reused; the rest
 * belong to this view. Unknown or dynamic labels (queue states the main process adds later)
 * pass through untranslated.
 */
const STATUS_LABEL_KEYS: Record<string, CatalogStringKey> = {
  Stopping: "sidebar.activityLabels.Stopping",
  Cancelled: "conversationFlow.activityLabels.cancelled",
  Failed: "conversationFlow.activityLabels.failed",
  "Needs attention": "sidebar.activityLabels.NeedsAttention",
  Verifying: "sidebar.activityLabels.Verifying",
  Waiting: "sidebar.activityLabels.Waiting",
  "In progress": "conversationFlow.inProgress",
  "Verification failed": "conversationFlow.activityLabels.verificationFailed",
  Completed: "conversationFlow.activityLabels.completed",
  Queued: "sidebar.activityLabels.Queued",
  Interrupted: "work.statusLabels.interrupted",
  "Verification unavailable": "work.statusLabels.verificationUnavailable",
  "Partly done": "work.statusLabels.partlyDone",
  Unverified: "work.statusLabels.unverified",
  "Unknown outcome": "work.statusLabels.unknownOutcome",
  Idle: "work.statusLabels.idle",
  "Approval needed": "sidebar.activityLabels.ApprovalNeeded",
  "Response needed": "sidebar.activityLabels.ResponseNeeded",
  Question: "work.decisionStates.question",
  "Check result": "sidebar.activityLabels.CheckResult",
  "Resume available": "sidebar.activityLabels.ResumeAvailable",
  "Action needed": "sidebar.activityLabels.ActionNeeded",
  Paused: "sidebar.activityLabels.Paused",
  Planning: "sidebar.activityLabels.Planning",
  Running: "sidebar.activityLabels.Running",
};

function statusLabelFor(label: string, language: SupportedLanguage): string {
  if (Object.hasOwn(STATUS_LABEL_KEYS, label)) return translate(language, STATUS_LABEL_KEYS[label]);
  const questions = /^(\d+) questions$/.exec(label);
  if (questions) {
    return translate(language, "work.decisionStates.questions", { count: Number(questions[1]) });
  }
  return label;
}

function statusOf(
  task: Task,
  decision: AttentionItem | undefined,
  language: SupportedLanguage,
): Omit<WorkRun, "task" | "at"> {
  const outcome = classifyRunOutcome({ ...task, status: deriveCanonicalTaskStatus(task) });
  const statusLabel = statusLabelFor(outcome.label, language);
  switch (outcome.kind) {
    case "verified":
      return { status: "done", statusLabel };
    case "partial":
      return { status: "partial", statusLabel };
    case "needs_action":
    case "legacy":
      return { status: "review", statusLabel };
    case "cancelled":
      return { status: "cancelled", statusLabel };
    case "failed":
    case "verification_failed":
      return { status: "failed", statusLabel };
    case "interrupted":
      return { status: "needs", statusLabel };
  }
  if (decision) return { status: "needs", statusLabel: statusLabelFor(decision.state, language) };
  const activity = classifyTaskActivity(task);
  if (activity?.category === "needs-you")
    return { status: "needs", statusLabel: statusLabelFor(activity.label, language) };
  if (activity?.category === "running")
    return { status: "running", statusLabel: statusLabelFor(activity.label, language) };
  if (activity?.label === "Queued")
    return { status: "running", statusLabel: statusLabelFor("Queued", language) };
  return { status: "review", statusLabel: statusLabelFor("Idle", language) };
}

/** The first queue item per task: approvals and questions outrank a plain waiting session. */
function decisionsByTask(attention: readonly AttentionItem[]): Map<string, AttentionItem> {
  const byTask = new Map<string, AttentionItem>();
  for (const item of attention) {
    if (!item.taskId) continue;
    if (item.kind !== "approval" && item.kind !== "question" && item.kind !== "session") continue;
    const existing = byTask.get(item.taskId);
    if (!existing || (existing.kind === "session" && item.kind !== "session")) {
      byTask.set(item.taskId, item);
    }
  }
  return byTask;
}

function actorFilterValue(actor: AttentionActor): WorkActorFilter {
  return actor.systemId ? `system:${actor.systemId}` : `named:${actor.name}`;
}

function matches(row: WorkRow, filters: WorkFilters): boolean {
  const query = filters.query.trim().toLocaleLowerCase();
  if (query && !row.title.toLocaleLowerCase().includes(query)) return false;
  if (filters.origin !== "any" && row.origin.kind !== filters.origin) return false;
  if (filters.actor !== "anyone" && actorFilterValue(row.actor) !== filters.actor) return false;
  return true;
}

export function buildWorkModel(input: {
  tasks: readonly Task[];
  workspaces: readonly Workspace[];
  attention: readonly AttentionItem[];
  context: AttentionTaskContext;
  filters: WorkFilters;
  /** The interface language for the labels this view produces; English by default. */
  language?: SupportedLanguage;
}): WorkModel {
  const { context, filters, language = "en" } = input;
  const projects = new Map(
    input.workspaces
      .filter((workspace) => !isSidebarRecentWorkspace(workspace))
      .map((workspace) => [
        workspace.id,
        workspace.name || translate(language, "work.group.untitledProject"),
      ]),
  );
  const decisions = decisionsByTask(input.attention);

  // The host refuses to archive a session while any task in its lineage is running.
  const runningSessions = new Set(
    input.tasks
      .filter((task) => isActiveTaskStatus(task.status) && !isIdleFork(task))
      .map(sessionIdForTask),
  );
  // Keep workspaces distinct, even when their rows share the "No project" group.
  const runsByKey = new Map<string, { projectId: string; title: string; runs: WorkRun[] }>();
  for (const task of input.tasks) {
    if (!isWorkSession(task)) continue;
    const projectId = projects.has(task.workspaceId) ? task.workspaceId : NO_PROJECT;
    const title = getSidebarSessionTitle({ task, displayTitle: undefined });
    const key = `${task.workspaceId || NO_PROJECT}:${normalizeTitle(title)}`;
    if (!canRespondToTaskRequest(task)) {
      decisions.delete(task.id);
    }
    const run: WorkRun = {
      task,
      at: runAt(task),
      ...statusOf(task, decisions.get(task.id), language),
    };
    const entry = runsByKey.get(key);
    if (entry) entry.runs.push(run);
    else runsByKey.set(key, { projectId, title, runs: [run] });
  }

  const rows: Array<WorkRow & { projectId: string }> = [];
  for (const [key, entry] of runsByKey) {
    const runs = entry.runs.sort((a, b) => b.at - a.at);
    const lead =
      runs.find((run) => run.status === "needs") ??
      runs.find((run) => run.status === "running") ??
      runs[0];
    // Archive acts on whole sessions. Keep every task in the shown session and send
    // at most one task ID for each other session.
    const seenSessions = new Set([sessionIdForTask(lead.task)]);
    const archivableTaskIds: string[] = [];
    for (const { task } of runs) {
      const sessionId = sessionIdForTask(task);
      if (seenSessions.has(sessionId) || runningSessions.has(sessionId)) continue;
      seenSessions.add(sessionId);
      archivableTaskIds.push(task.id);
    }
    rows.push({
      id: key,
      projectId: entry.projectId,
      title: entry.title,
      status: lead.status,
      statusLabel: lead.statusLabel,
      task: lead.task,
      runs,
      archivableTaskIds,
      decision: decisions.get(lead.task.id),
      actor: attentionActorForTask(lead.task, context),
      origin: attentionOriginForTask(lead.task),
      place: attentionPlaceForTask(lead.task, context),
      at: runs[0].at,
    });
  }

  const visible = rows.filter((row) => matches(row, filters));
  const counts: Record<WorkStatusFilter, number> = {
    all: visible.length,
    needs: 0,
    running: 0,
    review: 0,
    done: 0,
    partial: 0,
    cancelled: 0,
    failed: 0,
  };
  for (const row of visible) counts[row.status] += 1;

  const actorsByValue = new Map(rows.map(({ actor }) => [actorFilterValue(actor), actor]));
  const actors = Array.from(actorsByValue, ([value, actor]) => ({ value, actor })).sort((a, b) => {
    if (a.value === "system:you") return -1;
    if (b.value === "system:you") return 1;
    return a.actor.name.localeCompare(b.actor.name);
  });

  const groupsById = new Map<string, WorkGroup & { latest: number }>();
  for (const row of visible) {
    if (filters.status !== "all" && row.status !== filters.status) continue;
    let group = groupsById.get(row.projectId);
    if (!group) {
      group = {
        id: row.projectId,
        label: projects.get(row.projectId) ?? translate(language, "work.group.noProject"),
        rows: [],
        needs: 0,
        running: 0,
        latest: 0,
      };
      groupsById.set(row.projectId, group);
    }
    const { projectId: _projectId, ...plain } = row;
    group.rows.push(plain);
    if (row.status === "needs") group.needs += 1;
    if (row.status === "running") group.running += 1;
    group.latest = Math.max(group.latest, row.at);
  }

  const groups = [...groupsById.values()]
    .map(({ latest, ...group }) => ({
      ...group,
      latest,
      rows: group.rows.sort(
        (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.at - a.at,
      ),
    }))
    .sort((a, b) => {
      if ((a.id === NO_PROJECT) !== (b.id === NO_PROJECT)) return a.id === NO_PROJECT ? 1 : -1;
      return b.latest - a.latest;
    })
    .map(({ latest: _latest, ...group }) => group);

  return { groups, counts, actors };
}

/** "3 need you · 1 running", or the row count when nothing is active. */
export function workGroupSummary(group: WorkGroup, language: SupportedLanguage = "en"): string {
  const parts: string[] = [];
  if (group.needs) {
    parts.push(
      group.needs === 1
        ? translate(language, "work.groupSummary.needsYou.one", { count: group.needs })
        : translate(language, "work.groupSummary.needsYou.many", { count: group.needs }),
    );
  }
  if (group.running) {
    parts.push(translate(language, "work.groupSummary.running", { count: group.running }));
  }
  if (parts.length === 0) {
    parts.push(
      group.rows.length === 1
        ? translate(language, "work.groupSummary.sessions.one", { count: group.rows.length })
        : translate(language, "work.groupSummary.sessions.many", { count: group.rows.length }),
    );
  }
  return parts.join(" · ");
}

/** What started the work, as the value of a "Started by" field: "A schedule", "You". */
export function originFactLabel(
  origin: AttentionOrigin,
  language: SupportedLanguage = "en",
): string {
  switch (origin.kind) {
    case "you":
      return translate(language, "work.filters.you");
    case "schedule":
      return translate(language, "work.filters.schedule");
    case "event":
      return translate(language, "work.filters.event");
    case "api":
      return translate(language, "work.filters.api");
    case "agent":
      return translate(language, "work.filters.agent");
    case "flow":
      return translate(language, "work.origin.automation");
    case "memory":
      return translate(language, "work.origin.notes");
    case "background":
      return /heartbeat/i.test(origin.label)
        ? translate(language, "work.origin.heartbeat")
        : translate(language, "work.filters.background");
  }
}

/**
 * The actor names the shared queue uses for itself, as catalog keys. Agent and bot names
 * are user data and pass through untranslated, as does "Heartbeat", a product name.
 */
const ACTOR_LABEL_KEYS: Record<AttentionSystemActorId, CatalogStringKey> = {
  you: "work.filters.you",
  scheduledTask: "work.actor.scheduledTask",
  selfImprovement: "work.actor.selfImprovement",
  subAgent: "work.actor.subAgent",
  heartbeat: "work.origin.heartbeat",
};

export function actorLabelFor(actor: AttentionActor, language: SupportedLanguage = "en"): string {
  return actor.systemId ? translate(language, ACTOR_LABEL_KEYS[actor.systemId]) : actor.name;
}

/** The queue's "Started by …" chips, as catalog keys; unknown labels pass through. */
const ORIGIN_CHIP_KEYS: Record<string, CatalogStringKey> = {
  "Started by another agent": "work.originChip.anotherAgent",
  "Started by Heartbeat": "work.originChip.heartbeat",
  "Started by a schedule": "work.originChip.schedule",
  "Started by an event": "work.originChip.event",
  "Started from the API": "work.originChip.api",
  "Started in the background": "work.originChip.background",
  "Started by an agent": "work.originChip.agent",
};

export function originChipLabelFor(label: string, language: SupportedLanguage = "en"): string {
  return Object.hasOwn(ORIGIN_CHIP_KEYS, label)
    ? translate(language, ORIGIN_CHIP_KEYS[label])
    : label;
}

/**
 * Where the work runs: this machine by platform name, or the remote device's name. The
 * shared "Another device" fallback is translated; real device names are user data.
 */
export function placeLabelFor(
  place: AttentionPlace,
  language: SupportedLanguage = "en",
  isMac: boolean,
): string {
  if (place.kind === "local") {
    return translate(language, isMac ? "work.place.thisMac" : "work.place.thisComputer");
  }
  return place.isFallback ? translate(language, "work.place.anotherDevice") : place.label;
}

/** Short initials for an actor's avatar: "Ops bot" → "OB", "You" → "Y". */
export function actorInitials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0][0] : words[0][0] + words[1][0];
  return letters.toLocaleUpperCase();
}
