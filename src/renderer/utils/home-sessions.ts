import { classifyRunOutcome } from "../../shared/run-outcome";
import type { Task } from "../../shared/types";
import { isAutomatedTaskLike } from "../../shared/automated-task-detection";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { getSidebarSessionTitle, shouldShowTaskInSidebarSessions } from "../components/Sidebar";
import { withAttentionOverlay } from "./sidebar-session-state";
import { getPrimaryOutputFileName, resolveTaskOutputSummaryFromTask } from "./task-outputs";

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
  /** Manual work shown after decisions, with live sessions first. */
  recent: HomeWorkRow[];
}

export interface HomeWorkRow extends HomeSessionSummary {
  state: "active" | "finished" | "other";
  label: string;
  file?: string;
  folder?: string;
}

export const EMPTY_HOME_SESSIONS: HomeSessions = { needsYou: [], handled: [], recent: [] };

const NEEDS_YOU_LIMIT = 6;
const HANDLED_LIMIT = 4;
const RECENT_LIMIT = 4;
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
 * Home separates waiting sessions from recent manual work, with active sessions
 * first. Calm also shows automations that finished successfully in the last day.
 * Each parent session represents its sub-agents.
 */
export function buildHomeSessions(
  tasks: readonly Task[],
  now = Date.now(),
  waiting?: ReadonlyMap<string, string>,
  workspaces?: ReadonlyMap<string, { name: string }>,
): HomeSessions {
  const activityOf = withAttentionOverlay(waiting);
  const roots = tasks
    .filter((task) => !task.parentTaskId && !task.sessionArchived && !task.agentConfig?.temporary)
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

  const needsYou: HomeSessionSummary[] = [];
  const handled: HomeSessionSummary[] = [];
  const active: HomeWorkRow[] = [];
  const finished: HomeWorkRow[] = [];
  for (const task of roots) {
    const activity = activityOf(task);
    if (activity?.category === "needs-you") {
      if (needsYou.length < NEEDS_YOU_LIMIT) needsYou.push(summarize(task, activity.label));
      continue;
    }
    if (!isAutomatedTaskLike(task)) {
      if (!shouldShowTaskInSidebarSessions(task)) continue;
      if (activity) {
        if (active.length < RECENT_LIMIT) {
          active.push({ ...summarize(task), state: "active", label: activity.label });
        }
      } else if (finished.length < RECENT_LIMIT) {
        const outcome = classifyRunOutcome(task);
        const file = outcome.successful
          ? getPrimaryOutputFileName(resolveTaskOutputSummaryFromTask(task))
          : "";
        const folder = workspaces?.get(task.workspaceId)?.name;
        finished.push({
          ...summarize(task),
          state: outcome.successful ? "finished" : "other",
          label: outcome.label,
          ...(file ? { file } : {}),
          ...(folder ? { folder } : {}),
        });
      }
      continue;
    }
    if (handled.length >= HANDLED_LIMIT) continue;
    const finishedAt = task.completedAt || task.updatedAt || task.createdAt;
    if (classifyRunOutcome(task).successful && now - finishedAt <= HANDLED_WINDOW_MS) {
      handled.push({ ...summarize(task), updatedAt: finishedAt });
    }
  }
  const recent = [...active, ...finished].slice(0, RECENT_LIMIT);
  return needsYou.length === 0 && handled.length === 0 && recent.length === 0
    ? EMPTY_HOME_SESSIONS
    : { needsYou, handled, recent };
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
    sameList(a.recent, b.recent) &&
    a.recent.every(
      (item, index) =>
        item.state === b.recent[index].state &&
        item.label === b.recent[index].label &&
        item.file === b.recent[index].file &&
        item.folder === b.recent[index].folder,
    )
  );
}

export function formatHomeSessionTime(
  timestamp: number,
  now: number,
  language: SupportedLanguage = "en",
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffMs = Math.max(0, now - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return translate(language, "today.time.now");
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const date = new Date(timestamp);
  const days = Math.floor(hours / 24);
  const locale = language === "es-ES" ? language : undefined;
  if (days < 7) return date.toLocaleDateString(locale, { weekday: "short" });
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}
