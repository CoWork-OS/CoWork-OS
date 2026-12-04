import { useEffect, useMemo, useState } from "react";
import {
  MAX_SESSION_PULL_REQUESTS,
  pullRequestsOpenedIn,
  type PullRequestRef,
} from "../../shared/pull-request-follow-up";
import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";

/** The two lists together, each pull request once, the session's own list first. */
export function mergePullRequestLists(
  stored: readonly PullRequestRef[],
  live: readonly PullRequestRef[],
): PullRequestRef[] {
  const seen = new Set<string>();
  const out: PullRequestRef[] = [];
  for (const ref of [...stored, ...live]) {
    const key = ref.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out.slice(0, MAX_SESSION_PULL_REQUESTS);
}

/**
 * Pull requests this session opened: the main process reads the whole session once when it
 * opens, and new ones show up from the live feed as the agent opens them.
 */
export function useTaskPullRequests(
  taskId: string | undefined,
  events: readonly TaskEvent[],
): PullRequestRef[] {
  const [stored, setStored] = useState<{ taskId: string; refs: PullRequestRef[] } | null>(null);

  useEffect(() => {
    if (!taskId || typeof window.electronAPI?.getTaskPullRequests !== "function") return;
    let cancelled = false;
    void Promise.resolve(window.electronAPI.getTaskPullRequests(taskId))
      .then((refs) => {
        if (!cancelled && Array.isArray(refs)) setStored({ taskId, refs });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  const live = useMemo(
    () =>
      pullRequestsOpenedIn(
        events
          .filter((event) => event.taskId === taskId)
          .map((event) => ({ type: getEffectiveTaskEventType(event), payload: event.payload })),
      ),
    [events, taskId],
  );
  const storedRefs = stored && stored.taskId === taskId ? stored.refs : [];
  const key = [...storedRefs, ...live].map((ref) => ref.url).join("\n");
  // Same list, same array: keeps the status hook from reloading on every feed update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => mergePullRequestLists(storedRefs, live), [key]);
}
