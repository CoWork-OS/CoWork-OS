import { describeUsageLimit } from "../../shared/usage-limit-text";
import type { UsageLimitWait } from "../../shared/usage-limit-wait";
import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import { classifyRunOutcome } from "../../shared/run-outcome";
import { taskAgentLabel } from "../../shared/task-agent-label";
import {
  attentionActorForTask,
  attentionOriginForTask,
  attentionPlaceForTask,
  classifyTaskActivity,
  type AttentionActor,
  type AttentionItem,
  type AttentionOrigin,
  type AttentionPlace,
  type AttentionTaskContext,
} from "../../shared/attention";
import {
  deriveCanonicalTaskStatus,
  isActiveTaskStatus,
  isIdleFork,
} from "../../shared/task-status";
import type { Task, Workspace } from "../../shared/types";
import type { ReviewAttention } from "../../shared/review-attention";
import { getSidebarSessionTitle, isSidebarRecentWorkspace } from "../components/Sidebar";
import { workReviewKey } from "./work-review-navigation";

/**
 * The Work view: every root session, whoever started it, grouped by project, with repeated
 * runs of the same work collapsed into one row. Status and "next decision" come from the
 * same rules and queue as the Today stack and the sidebar, so the three agree.
 */

export type WorkStatus =
  | "needs"
  | "later"
  | "running"
  | "done"
  | "review"
  | "partial"
  | "cancelled"
  | "failed";
export type WorkStatusFilter = "all" | WorkStatus;
export type WorkOriginFilter = "any" | AttentionOrigin["kind"];

export interface WorkFilters {
  status: WorkStatusFilter;
  origin: WorkOriginFilter;
  /** An actor name, or "anyone". */
  actor: string;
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
  review?: ReviewAttention;
  deferredUntil?: number;
  /** Set while the session is stopped at a plan's usage limit. */
  limit?: UsageLimitWait;
}

export interface WorkRow {
  /** Stable across renames and project loading. Titles never establish lineage. */
  id: string;
  title: string;
  status: WorkStatus;
  statusLabel: string;
  /** The run the row stands for: the one waiting on the user, else running, else the latest. */
  task: Task;
  /** All runs of this work, newest first. More than one when repeated runs were collapsed. */
  runs: WorkRun[];
  isComparison: boolean;
  variantCount: number;
  nextAction: string;
  /** One action per piece of evidence, including other current variants in a comparison. */
  reviews: { task: Task; item: ReviewAttention }[];
  /** When present, the main button goes straight to the evidence, not the conversation. */
  review?: ReviewAttention;
  deferredUntil?: number;
  /** Set while the session is stopped at a plan's usage limit. */
  limit?: UsageLimitWait;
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
  /** Rows per status before status filtering. A comparison can have multiple current outcomes. */
  counts: Record<WorkStatusFilter, number>;
  /** Actor names present, "You" first, for the actor filter. */
  actors: string[];
}

/** An explicit drill-in can target a sibling. Keep the list's urgency and archive scope intact. */
export function workReviewDetail(
  row: WorkRow,
  key: string | undefined,
  context: AttentionTaskContext,
) {
  if (!key) return row;
  const match = row.reviews.find(({ item }) => workReviewKey(item) === key);
  if (!match || match.item === row.review) return row;
  const { task, item } = match;
  const detail: WorkRow = {
    ...row,
    task,
    title: getSidebarSessionTitle({ task, displayTitle: undefined }),
    status: item.kind === "ready" ? "done" : "needs",
    statusLabel: item.kind === "ready" ? "Checked" : "Needs review",
    nextAction: item.action,
    review: item,
    decision: undefined,
    deferredUntil: undefined,
    limit: undefined,
    archivableTaskIds: [],
    actor: attentionActorForTask(task, context),
    origin: attentionOriginForTask(task),
    place: attentionPlaceForTask(task, context),
  };
  return detail;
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

function statusOf(task: Task, decision: AttentionItem | undefined): Omit<WorkRun, "task" | "at"> {
  const outcome = classifyRunOutcome({ ...task, status: deriveCanonicalTaskStatus(task) });
  const statusLabel = outcome.label;
  if (outcome.nextAction === "reconcile") return { status: "needs", statusLabel };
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
  if (decision) return { status: "needs", statusLabel: decision.state };
  const activity = classifyTaskActivity(task);
  if (activity?.category === "needs-you") return { status: "needs", statusLabel: activity.label };
  if (activity?.category === "running") return { status: "running", statusLabel: activity.label };
  if (activity?.label === "Queued") return { status: "running", statusLabel: "Queued" };
  return { status: "review", statusLabel: "Idle" };
}

/** What waits on the person, then what runs. Everything that ended is listed by time alone. */
const STATUS_ORDER: Record<WorkStatus, number> = {
  needs: 0,
  running: 1,
  failed: 2,
  review: 2,
  done: 2,
  partial: 2,
  cancelled: 2,
  later: 3,
};

function groupKey(task: Task): string {
  const comparison = task.agentConfig?.compareGroupId;
  const branch = task.worktreeBranch || task.worktreePath || "";
  // Every run of one schedule is the same work. A run with its own branch has its own review.
  const schedule = branch ? undefined : task.agentConfig?.scheduledJobId;
  const identity = comparison?.trim()
    ? ["compare", comparison]
    : schedule
      ? ["schedule", schedule]
      : ["session", sessionIdForTask(task), branch];
  return JSON.stringify([task.workspaceId, ...identity]);
}

export const WORK_REVIEW_LIMIT = 20;

export function reviewPriority(task: Task, selectedId: string | null, query: string) {
  const search = query.trim().toLocaleLowerCase();
  if (selectedId && groupKey(task) === selectedId) return 2;
  return search &&
    [task.id, task.title, task.worktreeBranch, taskAgentLabel(task)].some((value) =>
      value?.toLocaleLowerCase().includes(search),
    )
    ? 1
    : 0;
}

/** A merge can remove the directory while leaving release work. Include each owner only once. */
export function workReviewCandidates(
  tasks: readonly Task[],
  selectedId: string | null,
  query: string,
) {
  const eligible = tasks.filter(
    (task) => task.worktreeBranch && !task.agentConfig?.temporary && isWorkSession(task),
  );
  const candidates = eligible.map((task) => ({
    task,
    priority: reviewPriority(task, selectedId, query),
  }));
  candidates.sort((a, b) => b.priority - a.priority || runAt(b.task) - runAt(a.task));
  const batch = new Map<string, Task>();
  for (const { task } of candidates) {
    if (!batch.has(task.id)) batch.set(task.id, task);
  }
  return [...batch.values()];
}

export function workReviewBatch(tasks: readonly Task[], selectedId: string | null, query: string) {
  // Selecting another row inside the batch must not trigger another host request.
  return workReviewCandidates(tasks, selectedId, query)
    .slice(0, WORK_REVIEW_LIMIT)
    .sort((a, b) => a.id.localeCompare(b.id));
}

const MAX_REASON = 240;

/** Why a run failed, in one line: the error's own message without the raw response around it. */
export function workFailureReason(error: string | null | undefined): string {
  const text = (error ?? "").trim();
  const body = text.search(/[{[]\s*"/);
  const message = body < 0 ? undefined : /"message"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(text)?.[1];
  const lead = body < 0 ? text : text.slice(0, body).trim();
  const reason = (message ? `${lead} ${message.replace(/\\(.)/g, "$1")}` : lead)
    .replace(/\s+/g, " ")
    .replace(/[:\s]+$/, "")
    .trim();
  if (reason.length <= MAX_REASON) return reason;
  return `${reason.slice(0, MAX_REASON).replace(/\s+\S*$/, "")}…`;
}

function nextAction(run: WorkRun, decision?: AttentionItem): string {
  if (run.review) return run.review.action;
  if (
    decision?.kind === "approval" ||
    decision?.approvalDecision ||
    (run.status === "needs" && run.task.terminalStatus === "awaiting_approval")
  )
    return "Review approval";
  if (decision?.kind === "question") return "Answer question";
  if (run.limit) return "Open session";
  if (run.status === "running") return "View progress";
  if (run.status === "done") return "View result";
  if (run.status === "failed") return "Review failure";
  if (run.status === "partial") return "Review remaining work";
  if (run.status === "needs") {
    const outcome = classifyRunOutcome(run.task);
    if (outcome.nextAction === "reconcile") return "Check result";
    if (outcome.nextAction === "resume") return "Review before resuming";
    return "Respond in session";
  }
  return "Open session";
}

function runAt(task: Task): number {
  return task.updatedAt || task.completedAt || task.createdAt;
}

function sessionIdForTask(task: Task): string {
  return task.sessionId || task.id;
}

function variantKey(run: WorkRun): number | string {
  return run.task.agentConfig?.compareVariant ?? sessionIdForTask(run.task);
}

/** Newest first. A finished retry cannot hide another turn that is still waiting for a decision. */
function comparisonHeads(runs: WorkRun[]): WorkRun[] {
  const seen = new Set<number | string>();
  return runs.filter((run) => {
    const key = variantKey(run);
    if (seen.has(key))
      return run.status === "needs" || run.status === "running" || run.status === "later";
    seen.add(key);
    return true;
  });
}

/** The first queue item per task: approvals and questions outrank a plain waiting session. */
function decisionsByTask(attention: readonly AttentionItem[]): Map<string, AttentionItem> {
  const byTask = new Map<string, AttentionItem>();
  for (const item of attention) {
    if (!item.taskId) continue;
    if (item.kind !== "approval" && item.kind !== "question" && item.kind !== "session") continue;
    const existing = byTask.get(item.taskId);
    if (
      !existing ||
      (existing.kind === "session" && item.kind !== "session") ||
      (item.kind === "approval" && existing.kind === "question")
    ) {
      byTask.set(item.taskId, item);
    }
  }
  return byTask;
}

export function buildWorkModel(input: {
  tasks: readonly Task[];
  workspaces: readonly Workspace[];
  attention: readonly AttentionItem[];
  context: AttentionTaskContext;
  filters: WorkFilters;
  deferred?: ReadonlyMap<string, number>;
  reviews?: ReadonlyMap<string, readonly ReviewAttention[]>;
  /** Sessions stopped at a plan's usage limit. */
  limits?: readonly UsageLimitWait[];
  now?: number;
}): WorkModel {
  const { context, filters } = input;
  const projects = new Map(
    input.workspaces
      .filter((workspace) => !isSidebarRecentWorkspace(workspace))
      .map((workspace) => [workspace.id, workspace.name || "Untitled project"]),
  );
  const decisions = decisionsByTask(input.attention);
  const limits = new Map(input.limits?.map((wait) => [wait.taskId, wait]));

  // The host refuses to archive a session while any task in its lineage is running.
  const protectedSessions = new Set(
    input.tasks
      .filter(
        (task) =>
          // It is archived on the computer it runs on.
          Boolean(task.targetNodeId) ||
          (isActiveTaskStatus(task.status) && !isIdleFork(task)) ||
          classifyTaskActivity(task)?.category === "needs-you" ||
          (canRespondToTaskRequest(task) && decisions.has(task.id)) ||
          // A completed checkout outside the current batch can still have an unreviewed release.
          (task.worktreeBranch && input.reviews && !input.reviews.has(task.id)) ||
          input.reviews?.get(task.id)?.some((item) => item.kind !== "ready") ||
          ((task.worktreePath || task.worktreeBranch || task.worktreeStatus) &&
            task.worktreeStatus !== "merged" &&
            task.worktreeStatus !== "cleaned"),
      )
      .map(sessionIdForTask),
  );
  // Keep workspaces distinct, even when their rows share the "No project" group.
  const runsByKey = new Map<string, { projectId: string; runs: WorkRun[] }>();
  for (const task of input.tasks) {
    if (!isWorkSession(task)) continue;
    const projectId = projects.has(task.workspaceId) ? task.workspaceId : NO_PROJECT;
    const key = groupKey(task);
    if (!canRespondToTaskRequest(task)) {
      decisions.delete(task.id);
    }
    const decision = decisions.get(task.id);
    const run: WorkRun = { task, at: runAt(task), ...statusOf(task, decision) };
    // Stopped at a limit is not broken: it goes on by itself, or waits for the person's choice.
    const limit = limits.get(task.id);
    if (limit && (run.status === "failed" || run.status === "partial" || run.status === "review")) {
      run.limit = limit;
      run.status = limit.next ? "later" : "needs";
      run.statusLabel = describeUsageLimit(limit, input.now);
    }
    if (
      run.status === "needs" &&
      decision?.kind === "question" &&
      !decision.approvalDecision &&
      task.terminalStatus !== "awaiting_approval" &&
      input.deferred?.has(task.id)
    ) {
      run.status = "later";
      run.statusLabel = "Snoozed";
      run.deferredUntil = input.deferred.get(task.id);
    }
    // Snoozing one question must not put an independent release obligation to sleep.
    const review = input.reviews?.get(task.id)?.[0];
    if (
      review &&
      (!decision || run.deferredUntil) &&
      run.status !== "needs" &&
      run.status !== "running" &&
      (review.kind !== "ready" || run.status === "done" || run.status === "review")
    ) {
      run.review = review;
      run.status = review.kind === "ready" ? "done" : "needs";
      run.statusLabel = review.kind === "ready" ? "Checked" : "Needs review";
    }
    const entry = runsByKey.get(key);
    if (entry) entry.runs.push(run);
    else runsByKey.set(key, { projectId, runs: [run] });
  }

  const rows: Array<WorkRow & { projectId: string }> = [];
  const counts: Record<WorkStatusFilter, number> = {
    all: 0,
    needs: 0,
    later: 0,
    running: 0,
    review: 0,
    done: 0,
    partial: 0,
    cancelled: 0,
    failed: 0,
  };
  const actorNames = new Set<string>();
  const query = filters.query.trim().toLocaleLowerCase();
  for (const [key, entry] of runsByKey) {
    const runs = entry.runs.sort((a, b) => b.at - a.at);
    const candidates = runs.filter(({ task, statusLabel }) => {
      const owner = attentionActorForTask(task, context).name;
      actorNames.add(owner);
      if (filters.actor !== "anyone" && owner !== filters.actor) return false;
      if (filters.origin !== "any" && attentionOriginForTask(task).kind !== filters.origin)
        return false;
      if (!query) return true;
      return [
        getSidebarSessionTitle({ task, displayTitle: undefined }),
        projects.get(task.workspaceId),
        owner,
        taskAgentLabel(task),
        task.worktreeBranch,
        task.branchLabel,
        statusLabel,
        ...(input.reviews?.get(task.id) ?? []).flatMap((item) => [item.summary, item.action]),
        task.agentConfig?.compareVariant && `Variant ${task.agentConfig.compareVariant}`,
        decisions.get(task.id)?.title,
        task.id,
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase()
        .includes(query);
    });
    if (!candidates.length) continue;
    const isComparison = Boolean(candidates[0].task.agentConfig?.compareGroupId?.trim());
    const current = isComparison ? comparisonHeads(candidates) : candidates;
    const priority =
      current.find((run) => run.status === "needs" && !run.review) ??
      current.find((run) => run.status === "needs") ??
      current.find((run) => run.status === "running") ??
      (isComparison
        ? current.find((run) => run.status === "failed" || run.status === "partial")
        : undefined) ??
      current.find((run) => run.status === "later") ??
      current[0];
    counts.all += 1;
    const statuses = new Set(isComparison ? current.map((run) => run.status) : [priority.status]);
    const snoozed = current.find((run) => run.deferredUntil);
    if (snoozed) statuses.add("later");
    for (const status of statuses) counts[status] += 1;
    let lead: WorkRun | undefined = priority;
    if (filters.status === "later" && snoozed) {
      lead = { ...snoozed, status: "later", statusLabel: "Snoozed", review: undefined };
    } else if (filters.status !== "all" && filters.status !== priority.status) {
      lead = isComparison ? current.find((run) => run.status === filters.status) : undefined;
    }
    if (!lead) continue;
    // Archive acts on whole sessions. Keep every task in the shown session and send
    // at most one task ID for each other session.
    const seenSessions = new Set([sessionIdForTask(lead.task)]);
    const archivableTaskIds: string[] = [];
    for (const { task } of runs) {
      const sessionId = sessionIdForTask(task);
      if (seenSessions.has(sessionId) || protectedSessions.has(sessionId)) continue;
      seenSessions.add(sessionId);
      archivableTaskIds.push(task.id);
    }
    const reviews = [
      lead,
      ...current.filter(
        (run) =>
          run.task.id !== lead.task.id &&
          (filters.status === "all" || run.status === filters.status),
      ),
    ].flatMap(({ task }) => (input.reviews?.get(task.id) ?? []).map((item) => ({ task, item })));
    rows.push({
      id: key,
      projectId: entry.projectId,
      title: getSidebarSessionTitle({ task: lead.task, displayTitle: undefined }),
      status: lead.status,
      statusLabel: lead.statusLabel,
      task: lead.task,
      isComparison,
      variantCount: isComparison ? new Set(runs.map(variantKey)).size : 0,
      nextAction: nextAction(lead, decisions.get(lead.task.id)),
      reviews,
      review: lead.review,
      deferredUntil: lead.deferredUntil,
      limit: lead.limit,
      runs,
      archivableTaskIds,
      decision: decisions.get(lead.task.id),
      actor: attentionActorForTask(lead.task, context),
      origin: attentionOriginForTask(lead.task),
      place: attentionPlaceForTask(lead.task, context),
      at: reviews.reduce((at, { item }) => Math.max(at, item.at), runs[0].at),
    });
  }

  const actors = [...actorNames].sort((a, b) =>
    a === "You" ? -1 : b === "You" ? 1 : a.localeCompare(b),
  );

  const groupsById = new Map<string, WorkGroup & { latest: number }>();
  for (const row of rows) {
    let group = groupsById.get(row.projectId);
    if (!group) {
      group = {
        id: row.projectId,
        label: projects.get(row.projectId) ?? "No project",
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
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          Number(a.status === "needs" && !!a.review) - Number(b.status === "needs" && !!b.review) ||
          b.at - a.at,
      ),
    }))
    .sort((a, b) => {
      if (Boolean(a.needs) !== Boolean(b.needs)) return a.needs ? -1 : 1;
      if (a.needs && b.needs && Boolean(a.rows[0].review) !== Boolean(b.rows[0].review))
        return a.rows[0].review ? 1 : -1;
      if ((a.id === NO_PROJECT) !== (b.id === NO_PROJECT)) return a.id === NO_PROJECT ? 1 : -1;
      return b.latest - a.latest;
    })
    .map(({ latest: _latest, ...group }) => group);

  return { groups, counts, actors };
}

/**
 * The label a row in the list carries. Finished work has none: nothing waits on the person, and
 * the detail panel still says how it ended, also when an older run left no result to check.
 */
export function workRowLabel(
  row: Pick<WorkRow, "status" | "statusLabel" | "review" | "task">,
): string {
  if (row.review) return row.statusLabel;
  const quiet =
    row.status === "done" ||
    (row.status === "review" && classifyRunOutcome(row.task).kind === "legacy");
  return quiet ? "" : row.statusLabel;
}

/** "3 need you · 1 running", or the row count when nothing is active. */
export function workGroupSummary(group: WorkGroup): string {
  const parts: string[] = [];
  if (group.needs) parts.push(`${group.needs} ${group.needs === 1 ? "needs" : "need"} you`);
  if (group.running) parts.push(`${group.running} running`);
  if (parts.length === 0) {
    parts.push(`${group.rows.length} ${group.rows.length === 1 ? "session" : "sessions"}`);
  }
  return parts.join(" · ");
}

/** What started the work, as the value of a "Started by" field: "A schedule", "You". */
export function originFactLabel(origin: AttentionOrigin): string {
  switch (origin.kind) {
    case "you":
      return "You";
    case "person":
      return origin.label.replace(/^Asked by /, "");
    case "schedule":
      return "A schedule";
    case "event":
      return "An event";
    case "api":
      return "The API";
    case "agent":
      return "Another agent";
    case "flow":
      return "An automation";
    case "memory":
      return "Your notes";
    case "background":
      return /heartbeat/i.test(origin.label) ? "Heartbeat" : "Background work";
  }
}

/** Short initials for an actor's avatar: "Ops bot" → "OB", "You" → "Y". */
export function actorInitials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0][0] : words[0][0] + words[1][0];
  return letters.toLocaleUpperCase();
}
