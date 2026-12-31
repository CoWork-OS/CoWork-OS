import { isOlderRunSnapshot } from "./task-run-update";
import type { Task } from "../../shared/types";

export const SELECTED_TASK_HYDRATION_ATTEMPT_CACHE_MAX = 200;

export function hasFullTaskPrompt(task: Task | undefined): boolean {
  return Boolean(task && (task.rawPrompt || task.userPrompt || task.prompt));
}

export function shouldHydrateTaskSummary(task: Task | undefined, mentionsLoaded = false): boolean {
  if (!task || !hasFullTaskPrompt(task)) return true;
  if (mentionsLoaded || task.agentConfig?.integrationMentions) return false;
  const prompt = [task.rawPrompt, task.userPrompt, task.prompt].find(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
  return prompt?.includes("@") ?? false;
}

// An effect may be replaced while IPC is in flight. Let the new subscriber
// receive the same result, without caching a stale response or a failed read.
export function loadTaskForHydration(
  pending: Map<string, Promise<Task | null>>,
  key: string,
  read: () => Promise<Task | null>,
): Promise<Task | null> {
  const existing = pending.get(key);
  if (existing) return existing;
  const request = read().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function getTaskHydrationAttemptKey(taskId: string, task: Task | undefined): string {
  return [taskId, task?.updatedAt ?? "", task?.sidebarPromptPreview ?? ""].join(":");
}

export function getTaskIdFromHydrationAttemptKey(key: string): string {
  const separatorIndex = key.indexOf(":");
  return separatorIndex >= 0 ? key.slice(0, separatorIndex) : key;
}

export function hasTaskHydrationAttempted(
  keys: ReadonlySet<string>,
  taskId: string,
  task: Task | undefined,
): boolean {
  return keys.has(getTaskHydrationAttemptKey(taskId, task));
}

export function recordTaskHydrationAttemptSuccess(
  keys: Set<string>,
  taskId: string,
  task: Task | undefined,
  activeTaskIds: ReadonlySet<string>,
): void {
  keys.add(getTaskHydrationAttemptKey(taskId, task));
  pruneTaskHydrationAttemptKeys(keys, activeTaskIds);
}

export function pruneTaskHydrationAttemptKeys(
  keys: Set<string>,
  activeTaskIds: ReadonlySet<string>,
  maxEntries = SELECTED_TASK_HYDRATION_ATTEMPT_CACHE_MAX,
): void {
  for (const key of keys) {
    if (!activeTaskIds.has(getTaskIdFromHydrationAttemptKey(key))) {
      keys.delete(key);
    }
  }

  while (keys.size > maxEntries) {
    const oldest = keys.values().next().value;
    if (typeof oldest !== "string") break;
    keys.delete(oldest);
  }
}

export function mergeSidebarTaskSummariesWithExisting(
  existingTasks: Task[],
  summaries: Task[],
): Task[] {
  if (existingTasks.length === 0 || summaries.length === 0) return summaries;

  const existingById = new Map(existingTasks.map((task) => [task.id, task]));
  let changed = false;

  const merged = summaries.map((summary) => {
    const existing = existingById.get(summary.id);
    if (existing && isOlderRunSnapshot(existing, summary)) {
      changed = true;
      return existing;
    }
    if (!existing || !hasFullTaskPrompt(existing) || hasFullTaskPrompt(summary)) {
      return summary;
    }

    changed = true;
    const newerRun =
      summary.runRevision !== undefined && summary.runRevision > (existing.runRevision ?? -1);
    return {
      ...existing,
      ...summary,
      prompt: existing.prompt,
      rawPrompt: existing.rawPrompt,
      userPrompt: existing.userPrompt,
      sidebarPromptPreview: summary.sidebarPromptPreview ?? existing.sidebarPromptPreview,
      agentConfig: existing.agentConfig
        ? { ...existing.agentConfig, ...summary.agentConfig }
        : summary.agentConfig,
      // The list carries a shortened error, and only for failed sessions.
      error: newerRun ? summary.error : (existing.error ?? summary.error),
      resultSummary: newerRun
        ? summary.resultSummary
        : (existing.resultSummary ?? summary.resultSummary),
      semanticSummary: newerRun
        ? summary.semanticSummary
        : (existing.semanticSummary ?? summary.semanticSummary),
      bestKnownOutcome: newerRun ? summary.bestKnownOutcome : existing.bestKnownOutcome,
    };
  });

  return changed ? merged : summaries;
}

export function mergeSidebarInitialPageWithSelectedTask(
  existingTasks: Task[],
  summaries: Task[],
  selectedTaskId: string | null,
): Task[] {
  const merged = mergeSidebarTaskSummariesWithExisting(existingTasks, summaries);
  if (!selectedTaskId || merged.some((task) => task.id === selectedTaskId)) {
    return merged;
  }

  const selectedTask = existingTasks.find((task) => task.id === selectedTaskId);
  return selectedTask ? [...merged, selectedTask] : merged;
}

/**
 * How many sessions a sidebar reload asks for: everything already paged in, rounded up to a
 * whole page so sessions added since do not push the last ones out. Asking for only the first
 * page emptied the rest of the list on every new sub-agent and then paged it back in.
 */
export function getSidebarReloadLimit(
  loadedCount: number,
  firstPageSize: number,
  pageSize: number,
): number {
  const extraPages = Math.ceil(Math.max(0, loadedCount - firstPageSize) / pageSize);
  return firstPageSize + extraPages * pageSize;
}
