import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import { sessionBranchName } from "../../shared/message-rerun";
import type { Task } from "../../shared/types";
import { classifyTaskActivity } from "../../shared/attention";
import { taskAgentLabel } from "../../shared/task-agent-label";

export function sidebarSessionIdentity(task: Task): string {
  const variant = task.agentConfig?.compareVariant;
  const branch = sessionBranchName(task);
  const computer = task.pairedComputer;
  // Keep ordinary chats to a single line.
  if (
    !branch &&
    !variant &&
    !computer &&
    !task.worktreePath &&
    !task.agentConfig?.externalRuntime &&
    !task.sidebarAgentLabel
  )
    return "";
  return [
    computer?.name,
    computer?.online === false && "Offline",
    variant && `#${variant}`,
    branch,
    taskAgentLabel(task),
  ]
    .filter(Boolean)
    .join(" · ");
}

export type SidebarSessionFilter = "all" | "running" | "needs-you";

interface SidebarSessionActivity {
  category: Exclude<SidebarSessionFilter, "all"> | null;
  label: string;
}

/**
 * Keep the filter, row explanation, and automated activity summary in agreement. The rule
 * is shared with the attention queue, so the sidebar and Today count the same sessions.
 */
export function getSidebarSessionActivity(task: Task): SidebarSessionActivity | null {
  return classifyTaskActivity(task);
}

/** How a session's activity is decided: the plain task rule, or with the queue overlaid. */
export type SidebarSessionActivityResolver = (task: Task) => SidebarSessionActivity | null;

/**
 * The task rule plus the shared queue: a session the queue lists (a pending approval, an
 * agent's question, or the session itself waiting) needs you, with the queue's reason. This
 * catches sessions the task status alone shows as running while they wait on an approval.
 */
export function withAttentionOverlay(
  waiting: ReadonlyMap<string, string> | undefined,
  deferred?: ReadonlyMap<string, number>,
): SidebarSessionActivityResolver {
  if (!waiting || waiting.size === 0) return getSidebarSessionActivity;
  return (task) => {
    const label =
      canRespondToTaskRequest(task) && task.pairedComputer?.online !== false
        ? waiting.get(task.id)
        : undefined;
    const until = deferred?.get(task.id);
    if (until && label === "Response needed" && task.terminalStatus !== "awaiting_approval") {
      return {
        category: null,
        label: `Later · ${new Date(until).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
      };
    }
    return label ? { category: "needs-you", label } : getSidebarSessionActivity(task);
  };
}

/**
 * Whether a session's state sits beside its title instead of on a second line. Work that starts
 * or stops by itself does: a second line that came and went moved every session below it. When
 * the list is grouped by activity, a finished session has a result line, so the line stays.
 */
export function showsActivityBesideTitle(
  activity: SidebarSessionActivity | null,
  groupByActivity: boolean,
): boolean {
  return activity !== null && activity.category !== "needs-you" && !groupByActivity;
}

export function getSidebarSessionRowHeight(
  task: Task,
  activityOf: SidebarSessionActivityResolver = getSidebarSessionActivity,
  /** The row shows another second line, such as a result line. */
  hasSecondLine = false,
  groupByActivity = false,
): number {
  const activity = activityOf(task);
  const activityLine = activity !== null && !showsActivityBesideTitle(activity, groupByActivity);
  return activityLine || hasSecondLine || sidebarSessionIdentity(task) ? 46 : 32;
}

interface SessionTreeNode<T> {
  task: Task;
  children: T[];
  synthetic?: boolean;
}

function hasMatchingSession<T extends SessionTreeNode<T>>(
  node: T,
  filter: Exclude<SidebarSessionFilter, "all">,
  activityOf: SidebarSessionActivityResolver,
): boolean {
  return (
    (!node.synthetic && activityOf(node.task)?.category === filter) ||
    node.children.some((child) => hasMatchingSession(child, filter, activityOf))
  );
}

/**
 * A session needs you when it, or one of its sub-agent sessions, does. The same rule backs the
 * "Needs you" count and filter, so the group at the top of the list holds what the count says.
 */
export function sidebarSessionNeedsYou<T extends SessionTreeNode<T>>(
  node: T,
  activityOf: SidebarSessionActivityResolver = getSidebarSessionActivity,
): boolean {
  return hasMatchingSession(node, "needs-you", activityOf);
}

/** Counts are sessions (roots), including a session with an actionable child. */
export function countSidebarSessionStates<T extends SessionTreeNode<T>>(
  nodes: readonly T[],
  activityOf: SidebarSessionActivityResolver = getSidebarSessionActivity,
) {
  return {
    all: nodes.length,
    running: nodes.filter((node) => hasMatchingSession(node, "running", activityOf)).length,
    "needs-you": nodes.filter((node) => hasMatchingSession(node, "needs-you", activityOf)).length,
  };
}

/** Retain ancestors as context, but don't include unrelated child sessions. */
export function filterSidebarSessionsByState<T extends SessionTreeNode<T>>(
  nodes: T[],
  filter: SidebarSessionFilter,
  activityOf: SidebarSessionActivityResolver = getSidebarSessionActivity,
): T[] {
  if (filter === "all") return nodes;
  return nodes.flatMap((node) => {
    const children = filterSidebarSessionsByState(node.children, filter, activityOf);
    const matches = !node.synthetic && activityOf(node.task)?.category === filter;
    return matches || children.length > 0 ? [{ ...node, children }] : [];
  });
}
