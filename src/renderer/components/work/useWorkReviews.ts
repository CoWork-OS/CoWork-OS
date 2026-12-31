import { useEffect, useMemo, useRef, useState } from "react";
import type { ReviewAttention } from "../../../shared/review-attention";
import type { Task } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import { workReviewKey } from "../../utils/work-review-navigation";
import { WORK_REVIEW_LIMIT, workReviewCandidates, reviewPriority } from "../../utils/work-view";

type Reviews = ReadonlyMap<string, readonly ReviewAttention[]>;
const EMPTY: Reviews = new Map();
const PRIORITY = ["release", "remote", "changed", "opinion", "ready"];

/** Leave decisions separate even when a checked patch also has reviewer feedback. */
export function indexReviews(taskIds: readonly string[], items: ReviewAttention[]): Reviews {
  const allowed = new Set(taskIds);
  const byId = new Map<string, ReviewAttention[]>(taskIds.map((id) => [id, []]));
  for (const item of items) {
    if (
      !allowed.has(item.taskId) ||
      !PRIORITY.includes(item.kind) ||
      !item.summary ||
      !item.action ||
      !Number.isFinite(item.at)
    )
      continue;
    const rows = byId.get(item.taskId) ?? [];
    const identity = workReviewKey(item);
    const existing = rows.findIndex((row) => workReviewKey(row) === identity);
    if (existing < 0) rows.push(item);
    else if (item.at > rows[existing].at) rows[existing] = item;
    byId.set(item.taskId, rows);
  }
  for (const rows of byId.values()) {
    rows.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
  }
  return byId;
}

/** Only explicit requests expand the initial scan. Never repeat a checked owner to fill a page. */
export function nextReviewBatch(candidates: readonly Task[], reviews: Reviews): string[] {
  return candidates
    .filter((task) => !reviews.has(task.id))
    .slice(0, WORK_REVIEW_LIMIT)
    .map((task) => task.id);
}

/** Preserve other successful pages, but never let a failed refresh stand in for fresh evidence. */
export function mergeReviewBatch(
  previous: Reviews,
  ids: string[],
  result?: ReviewAttention[],
): Reviews {
  const merged = new Map(previous);
  if (!result) {
    for (const id of ids) merged.delete(id);
  } else {
    for (const [id, rows] of indexReviews(ids, result)) merged.set(id, rows);
  }
  return merged;
}

/** Revisit the open decision and known blockers first, even if they fell outside the newest page. */
export function resumeReviewBatch(
  primary: string[],
  reviews: Reviews,
  selected: string[],
): string[] {
  const unresolved = [...reviews].filter(([, items]) =>
    items.some((item) => item.kind !== "ready"),
  );
  return [...new Set([...selected, ...unresolved.map(([id]) => id), ...primary])].slice(
    0,
    WORK_REVIEW_LIMIT,
  );
}

/** Ask only for summaries. Refresh on return from a review or another app, never on a timer. */
export function useWorkReviews(tasks: readonly Task[], selectedId: string | null, query: string) {
  const enabled =
    hasHostMethod("getReviewAttention") &&
    typeof window.electronAPI?.getReviewAttention === "function";
  const candidates = useMemo(
    () => (enabled ? workReviewCandidates(tasks, selectedId, query) : []),
    [tasks, selectedId, query, enabled],
  );
  const scope = useMemo(
    () =>
      JSON.stringify(
        candidates
          .map((task) => [
            task.id,
            task.runId,
            task.status,
            task.worktreeBranch,
            task.worktreeStatus,
            task.completedAt,
          ])
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ),
    [candidates],
  );
  // A selected row and matching search results come first, even outside the newest 20.
  const key = JSON.stringify(nextReviewBatch(candidates, EMPTY).sort());
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    reviews: Reviews;
    failed?: string[];
  }>();
  const [busy, setBusy] = useState(false);
  const request = useRef<((ids: string[]) => void) | undefined>(undefined);
  const latest = snapshot?.scope === scope ? snapshot : undefined;
  const reviews = latest?.reviews ?? EMPTY;
  const remaining = nextReviewBatch(candidates, reviews);
  const resumeState = useRef<{ reviews: Reviews; selected: string[] }>({
    reviews: EMPTY,
    selected: [],
  });
  useEffect(() => {
    resumeState.current = {
      reviews,
      selected: candidates
        .slice(0, WORK_REVIEW_LIMIT)
        .filter((task) => reviewPriority(task, selectedId, query) > 0)
        .map((task) => task.id),
    };
  }, [candidates, reviews, selectedId, query]);

  useEffect(() => {
    if (key === "[]") return;
    const primary: string[] = JSON.parse(key);
    let active = true;
    let inFlight = false;
    let queued: { ids: string[]; reset: boolean } | undefined;
    let timer: number;
    const load = async (taskIds: string[], reset: boolean) => {
      if (inFlight) {
        queued = { ids: taskIds, reset };
        return;
      }
      inFlight = true;
      let items: ReviewAttention[] | undefined;
      try {
        items = await window.electronAPI.getReviewAttention({ taskIds });
      } catch {
        // Missing results stay unscanned. The user can retry this page without discarding earlier ones.
      }
      inFlight = false;
      if (!active) return;
      if (queued) {
        const next = queued;
        queued = undefined;
        schedule(next.ids, next.reset);
        return;
      }
      setSnapshot((previous) => ({
        scope,
        reviews: mergeReviewBatch(
          !reset && previous?.scope === scope ? previous.reviews : EMPTY,
          taskIds,
          items,
        ),
        failed: items ? undefined : taskIds,
      }));
      setBusy(false);
    };
    const schedule = (ids: string[], reset = false) => {
      if (!ids.length) return;
      setBusy(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(ids, reset), 150);
    };
    const refresh = () => schedule(primary);
    // A return from another app starts a fresh, bounded scan. Never imply earlier pages
    // are current or silently re-inspect every checkout someone looked at before leaving.
    const resume = () => {
      const current = resumeState.current;
      schedule(resumeReviewBatch(primary, current.reviews, current.selected), true);
    };
    request.current = schedule;
    refresh();
    window.addEventListener("focus", resume);
    window.addEventListener("cowork:branch-review-closed", refresh);
    return () => {
      active = false;
      request.current = undefined;
      window.clearTimeout(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("cowork:branch-review-closed", refresh);
    };
  }, [key, scope]);

  return {
    reviews,
    failed: !!latest?.failed,
    retry: () => {
      if (!busy && latest?.failed) request.current?.(latest.failed);
    },
    coverage:
      candidates.length > WORK_REVIEW_LIMIT
        ? {
            total: candidates.length,
            scanned: reviews.size,
            next: remaining.length,
            loading: busy || !latest,
            scanNext: () => {
              if (!busy && latest) request.current?.(remaining);
            },
          }
        : undefined,
  };
}
