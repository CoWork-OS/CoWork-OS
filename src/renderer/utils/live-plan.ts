import type {
  PlanStep,
  SessionChecklistState,
  Task,
  TaskEvent,
  TaskStatusStripState,
  TaskStatusStripViewModel,
} from "../../shared/types";
import { generatedPlanStepLabel } from "../../shared/generated-plan-steps";
import { eventPlanStepId, findRunningPlanStepIndex, planEventType } from "./task-status-projection";

/**
 * The live plan is the ordered list a running task works through, shown above the
 * composer while the task runs and folded away once it ends. It reads either the
 * agent's own session checklist (`task_list_*`) or the planner's steps.
 */
export type LivePlanItemStatus = "pending" | "active" | "done" | "skipped" | "blocked" | "failed";

export interface LivePlanItem {
  id: string;
  label: string;
  status: LivePlanItemStatus;
  /** Planner step id, so a row can jump to that step's activity group. */
  planStepId?: string;
}

export interface LivePlanModel {
  source: "checklist" | "plan";
  items: LivePlanItem[];
  doneCount: number;
  /** The item being worked on; absent between steps. */
  activeId?: string;
}

/** A one-item list says nothing the status strip doesn't already say. */
const MIN_LIVE_PLAN_ITEMS = 2;

const LIVE_STATES = new Set<TaskStatusStripState>([
  "working",
  "paused",
  "blocked",
  "waiting_for_approval",
  "waiting_for_input",
]);

const CHECKLIST_EVENT_TYPES = new Set<string>([
  "task_list_created",
  "task_list_updated",
  "task_list_verification_nudged",
]);

const PLAN_EVENT_TYPES = new Set<string>(["plan_created", "plan_updated", "plan_revised"]);

const PLAN_STEP_END_EVENT_TYPES = new Set<string>([
  "step_completed",
  "step_failed",
  "step_skipped",
]);

const RUN_END_EVENT_TYPES = new Set<string>(["task_completed", "task_cancelled"]);

function checklistItemStatus(
  status: SessionChecklistState["items"][number]["status"],
): LivePlanItemStatus {
  if (status === "completed") return "done";
  if (status === "in_progress") return "active";
  if (status === "blocked") return "blocked";
  return "pending";
}

function planStepStatus(status: PlanStep["status"]): LivePlanItemStatus {
  if (status === "completed") return "done";
  if (status === "in_progress") return "active";
  if (status === "failed") return "failed";
  if (status === "skipped") return "skipped";
  return "pending";
}

/**
 * When each plan source was last touched, relative to the latest user message.
 * A follow-up turn keeps the previous turn's checklist and plan in the event log;
 * only a source written during the current turn describes the work in progress. A message
 * that arrives while a plan step runs (the user steering, or a sub-agent reporting back)
 * doesn't end that plan's turn.
 */
function sourceFreshness(
  events: TaskEvent[],
  planSteps: PlanStep[],
): { checklist: boolean; plan: boolean } {
  // Tool calls and tool groups log step events too; only the plan's own steps count.
  const planStepIds = new Set(planSteps.map((step) => step.id));
  const runningStepIds = new Set<string>();
  let latestUserAt = -Infinity;
  let latestChecklistAt = -Infinity;
  let latestPlanAt = -Infinity;
  for (const event of events) {
    const type = planEventType(event);
    const at = event.timestamp || 0;
    if (type === "user_message") {
      if (runningStepIds.size === 0) latestUserAt = Math.max(latestUserAt, at);
    } else if (CHECKLIST_EVENT_TYPES.has(type)) {
      latestChecklistAt = Math.max(latestChecklistAt, at);
    } else if (PLAN_EVENT_TYPES.has(type)) {
      latestPlanAt = Math.max(latestPlanAt, at);
      // The plan the strip shows leaves out verification steps, but they run as well.
      const steps: unknown = event.payload?.plan?.steps;
      if (Array.isArray(steps)) {
        for (const step of steps) if (typeof step?.id === "string") planStepIds.add(step.id);
      }
    } else if (RUN_END_EVENT_TYPES.has(type)) {
      runningStepIds.clear();
    } else if (type === "task_resumed" && event.payload?.newRunStarted === true) {
      // A follow-up to a run that ended, however it ended. An error alone doesn't tell: a failed
      // tool call logs one too, and the step goes on.
      runningStepIds.clear();
      latestUserAt = Math.max(latestUserAt, at);
    } else if (type === "step_started" || PLAN_STEP_END_EVENT_TYPES.has(type)) {
      const stepId = eventPlanStepId(event);
      if (!planStepIds.has(stepId)) continue;
      latestPlanAt = Math.max(latestPlanAt, at);
      if (type === "step_started") runningStepIds.add(stepId);
      else runningStepIds.delete(stepId);
    }
  }
  return {
    checklist: latestChecklistAt >= latestUserAt,
    plan: latestPlanAt >= latestUserAt,
  };
}

function finalize(
  source: LivePlanModel["source"],
  items: LivePlanItem[],
  active: LivePlanItem | undefined,
): LivePlanModel | null {
  if (items.length < MIN_LIVE_PLAN_ITEMS) return null;
  return {
    source,
    items,
    doneCount: items.filter((item) => item.status === "done" || item.status === "skipped").length,
    ...(active ? { activeId: active.id } : {}),
  };
}

export function deriveLivePlan(args: {
  state: TaskStatusStripState;
  planSteps: PlanStep[];
  checklistState: SessionChecklistState | null;
  events: TaskEvent[];
}): LivePlanModel | null {
  if (!LIVE_STATES.has(args.state)) return null;
  const fresh = sourceFreshness(args.events, args.planSteps);

  // The agent keeps its checklist current as it works, so it wins over the planner.
  if (fresh.checklist && args.checklistState) {
    const items = args.checklistState.items.map((item) => ({
      id: item.id,
      label: item.title,
      status: checklistItemStatus(item.status),
    }));
    const fromChecklist = finalize(
      "checklist",
      items,
      items.find((item) => item.status === "active") ??
        items.find((item) => item.status === "blocked"),
    );
    if (fromChecklist) return fromChecklist;
  }

  if (fresh.plan) {
    const steps = args.planSteps.filter((step) => step.description.trim().length > 0);
    const items = steps.map((step) => ({
      id: step.id,
      label: generatedPlanStepLabel(step.description) ?? step.description,
      status: planStepStatus(step.status),
      planStepId: step.id,
    }));
    // The task goes on after a failed step, so a failure alone never makes a step current.
    return finalize("plan", items, items[findRunningPlanStepIndex(steps)]);
  }
  return null;
}

/**
 * Where the work is: the current item, else the next one still open, else the last item once
 * everything has finished. A failed item is behind the work, like a done one.
 */
function focusIndexOf({ items, activeId }: LivePlanModel): number {
  const active = activeId ? items.findIndex((item) => item.id === activeId) : -1;
  if (active >= 0) return active;
  const open = items.findIndex(
    (item) => item.status !== "done" && item.status !== "skipped" && item.status !== "failed",
  );
  return open >= 0 ? open : items.length - 1;
}

/**
 * The strip counts the planner's steps. While the list above it is the agent's checklist,
 * "Step N / M" has to count that list instead.
 */
export function matchStripToLivePlan(
  strip: TaskStatusStripViewModel,
  plan: LivePlanModel | null,
): TaskStatusStripViewModel {
  // A plan of one step has no count of its own, but its checklist does.
  const countsSteps =
    strip.totalPlanSteps === 1
      ? strip.activeStepOrdinal === 1 && strip.primaryLabel === "Working"
      : strip.primaryLabel === `Step ${strip.activeStepOrdinal} / ${strip.totalPlanSteps}`;
  if (plan?.source !== "checklist" || !countsSteps) {
    return strip;
  }
  return { ...strip, primaryLabel: `Step ${focusIndexOf(plan) + 1} / ${plan.items.length}` };
}

export const LIVE_PLAN_MAX_ROWS = 5;

export type LivePlanRow =
  | { kind: "item"; item: LivePlanItem; index: number }
  | { kind: "more-before"; count: number; failedCount: number }
  | { kind: "more-after"; count: number };

/**
 * Long plans show a window around the current item: one finished item for context,
 * the current one, and what comes next. The hidden ends fold into "N done" and
 * "N more" rows that expand the full list.
 */
export function windowLivePlanRows(
  plan: LivePlanModel,
  expanded: boolean,
  maxRows = LIVE_PLAN_MAX_ROWS,
): LivePlanRow[] {
  const all: LivePlanRow[] = plan.items.map((item, index) => ({ kind: "item", item, index }));
  const total = plan.items.length;
  if (expanded || total <= maxRows) return all;

  const focusIndex = focusIndexOf(plan);
  // Each fold row takes one of the `maxRows` slots.
  let start = Math.max(0, focusIndex - 1);
  // Near the end, pull the window back so it stays full instead of leaving slots empty.
  if (start > 0 && total - start < maxRows - 1) start = total - (maxRows - 1);
  const itemSlots = maxRows - (start > 0 ? 1 : 0);
  const end = total - start <= itemSlots ? total : start + itemSlots - 1;

  const rows: LivePlanRow[] = [];
  if (start > 0) {
    const failedCount = plan.items
      .slice(0, start)
      .filter((item) => item.status === "failed").length;
    rows.push({ kind: "more-before", count: start, failedCount });
  }
  rows.push(...all.slice(start, end));
  if (end < total) rows.push({ kind: "more-after", count: total - end });
  return rows;
}

/** The one row a collapsed plan keeps: where the work is. */
export function collapsedLivePlanRow(plan: LivePlanModel): LivePlanRow | null {
  if (plan.items.length === 0) return null;
  const index = focusIndexOf(plan);
  return { kind: "item", item: plan.items[index], index };
}

/** Child statuses that mean a sub-agent is doing work right now. */
const WORKING_SUB_AGENT_STATUSES = new Set<Task["status"]>(["planning", "executing"]);

/** How many of a task's sub-agents are working right now. */
export function countWorkingSubAgents(childTasks: ReadonlyArray<Pick<Task, "status">>): number {
  let count = 0;
  for (const child of childTasks) if (WORKING_SUB_AGENT_STATUSES.has(child.status)) count += 1;
  return count;
}

/** The line under the current step while sub-agents run: "1 subagent working". */
export function subAgentsWorkingLabel(count: number): string {
  return `${count} ${count === 1 ? "subagent" : "subagents"} working`;
}
