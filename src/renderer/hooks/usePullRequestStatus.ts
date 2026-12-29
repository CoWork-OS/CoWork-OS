import { useCallback, useEffect, useRef, useState } from "react";
import type { PullRequestRef, PullRequestStatusResult } from "../../shared/pull-request-follow-up";
import { usePageVisible } from "./usePageVisible";

/** How often an open pull request's status is read again while its session is on screen. */
export const PULL_REQUEST_POLL_MS = 60_000;
const REFUSED_RETRY_MS = 4_000;

type Entry = { result: PullRequestStatusResult | null; loading: boolean };

function isSettled(entry: Entry | undefined): boolean {
  if (!entry?.result?.ok || entry.result.checkout?.busy) return false;
  const { state } = entry.result.status;
  return state === "merged" || state === "closed";
}

/**
 * Live status of the pull requests a session opened. Read when the session opens, then every
 * minute while it's on screen and the pull request is still open, or its merged checkout is still
 * in use; `refresh` asks GitHub now.
 */
export function usePullRequestStatus(taskId: string, refs: readonly PullRequestRef[]) {
  const visible = usePageVisible();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const key = refs.map((ref) => ref.url).join("\n");

  // Another session's pull requests start from nothing.
  useEffect(() => setEntries({}), [taskId]);

  const load = useCallback(
    async (ref: PullRequestRef, force: boolean, retry = true): Promise<void> => {
      const api = window.electronAPI;
      if (typeof api?.getPullRequestStatus !== "function") return;
      setEntries((current) => ({
        ...current,
        [ref.url]: { result: current[ref.url]?.result ?? null, loading: true },
      }));
      let result: PullRequestStatusResult;
      let refused = false;
      try {
        result = await api.getPullRequestStatus(taskId, ref.url, force);
      } catch {
        refused = true;
        result = {
          ok: false,
          reason: "failed",
          message: "Couldn't read this pull request's status.",
        };
      }
      setEntries((current) => ({ ...current, [ref.url]: { result, loading: false } }));
      // A pull request opened a moment ago may not be in the app's list yet: try once more soon.
      if (refused && retry)
        window.setTimeout(() => void loadRef.current(ref, false, false), REFUSED_RETRY_MS);
    },
    [taskId],
  );
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!visible || refs.length === 0) return;
    for (const ref of refs) if (!isSettled(entriesRef.current[ref.url])) void load(ref, false);
    const timer = window.setInterval(() => {
      for (const ref of refs) if (!isSettled(entriesRef.current[ref.url])) void load(ref, false);
    }, PULL_REQUEST_POLL_MS);
    return () => window.clearInterval(timer);
    // `key` stands for `refs`, which is rebuilt on every feed update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, visible, load]);

  const refresh = useCallback((ref: PullRequestRef) => void load(ref, true), [load]);
  return { entries, refresh };
}
