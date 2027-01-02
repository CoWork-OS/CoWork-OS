import { classifyRunOutcome } from "../../shared/run-outcome";
import type { Task } from "../../shared/types";
import { isAutomatedTaskLike } from "../../shared/automated-task-detection";
import { getSidebarSessionTitle, shouldShowTaskInSidebarSessions } from "../components/Sidebar";
import { formatShortDate } from "./short-date";
import { withAttentionOverlay } from "./sidebar-session-state";

export interface HomeSessionSummary {
  id: string;
  title: string;
  updatedAt: number;
  /** Why the session is waiting on the user, e.g. "Approval needed". */
  attention?: string;
}

export interface HomeSessions {
  needsYou: HomeSessionSummary[];
  /** Automated sessions that finished cleanly in the last day: work handled without the user. */
  handled: HomeSessionSummary[];
  /** Whether the sidebar lists any manual work that isn't waiting: Home then offers no starters. */
  hasRecent: boolean;
}

export const EMPTY_HOME_SESSIONS: HomeSessions = { needsYou: [], handled: [], hasRecent: false };

const NEEDS_YOU_LIMIT = 6;
const HANDLED_LIMIT = 4;
const HANDLED_WINDOW_MS = 24 * 60 * 60 * 1000;

function summarize(task: Task, attention?: string): HomeSessionSummary {
  return {
    id: task.id,
    title: getSidebarSessionTitle({ task, displayTitle: undefined }),
    updatedAt: task.updatedAt || task.createdAt,
    ...(attention ? { attention } : {}),
  };
}

/**
 * Home lists only sessions waiting on the user; the sidebar has the rest. Calm also
 * shows automations that finished successfully in the last day.
 * Each parent session represents its sub-agents.
 */
export function buildHomeSessions(
  tasks: readonly Task[],
  now = Date.now(),
  waiting?: ReadonlyMap<string, string>,
): HomeSessions {
  const activityOf = withAttentionOverlay(waiting);
  const roots = tasks
    .filter((task) => !task.parentTaskId && !task.sessionArchived && !task.agentConfig?.temporary)
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

  const needsYou: HomeSessionSummary[] = [];
  const handled: HomeSessionSummary[] = [];
  let hasRecent = false;
  for (const task of roots) {
    const activity = activityOf(task);
    if (activity?.category === "needs-you") {
      if (needsYou.length < NEEDS_YOU_LIMIT) needsYou.push(summarize(task, activity.label));
      continue;
    }
    if (!isAutomatedTaskLike(task)) {
      hasRecent ||= shouldShowTaskInSidebarSessions(task);
      continue;
    }
    if (handled.length >= HANDLED_LIMIT) continue;
    const finishedAt = task.completedAt || task.updatedAt || task.createdAt;
    if (classifyRunOutcome(task).successful && now - finishedAt <= HANDLED_WINDOW_MS) {
      handled.push({ ...summarize(task), updatedAt: finishedAt });
    }
  }
  return needsYou.length === 0 && handled.length === 0 && !hasRecent
    ? EMPTY_HOME_SESSIONS
    : { needsYou, handled, hasRecent };
}

/** Value equality, so callers can keep a stable reference across task updates. */
export function sameHomeSessions(a: HomeSessions, b: HomeSessions): boolean {
  const sameList = (x: HomeSessionSummary[], y: HomeSessionSummary[]) =>
    x.length === y.length &&
    x.every(
      (item, index) =>
        item.id === y[index].id &&
        item.title === y[index].title &&
        item.updatedAt === y[index].updatedAt &&
        item.attention === y[index].attention,
    );
  return (
    sameList(a.needsYou, b.needsYou) &&
    sameList(a.handled, b.handled) &&
    a.hasRecent === b.hasRecent
  );
}

export function formatHomeSessionTime(timestamp: number, now: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffMs = Math.max(0, now - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const date = new Date(timestamp);
  const days = Math.floor(hours / 24);
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: "short" });
  return formatShortDate(timestamp, now);
}
