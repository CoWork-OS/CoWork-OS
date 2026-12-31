import type { ReviewAttention } from "../../shared/review-attention";
import type { Task } from "../../shared/types";
import type { OpenReview } from "../components/BranchReview/open-review";
import type { WorkGroup } from "./work-view";

/** Work is lazy-loaded. Only a mounted pane with an unresolved review consumes this request. */
const nextReview = "cowork:next-work-review";
export function tryNextWorkReview() {
  return !window.dispatchEvent(new Event(nextReview, { cancelable: true }));
}

export function listenForNextWorkReview(openNext: () => boolean) {
  const receive = (event: Event) => {
    if (!event.defaultPrevented && openNext()) event.preventDefault();
  };
  window.addEventListener(nextReview, receive);
  return () => window.removeEventListener(nextReview, receive);
}

export function workReviewKey(item: ReviewAttention): string {
  return JSON.stringify([item.taskId, item.kind, item.section, item.reviewId]);
}

export function sameReviewDestination(target: OpenReview, other?: OpenReview): boolean {
  return (
    target.taskId === other?.taskId &&
    target.workspaceId === other.workspaceId &&
    target.view === other.view &&
    target.section === other.section &&
    target.reviewId === other.reviewId
  );
}

export function reviewDestination(task: Task, item: ReviewAttention): OpenReview {
  return {
    taskId: task.id,
    workspaceId: task.workspaceId,
    ...(item.section ? { section: item.section } : {}),
    ...(item.reviewId ? { reviewId: item.reviewId } : {}),
    view:
      item.kind === "release" || item.kind === "remote"
        ? "release"
        : item.kind === "opinion"
          ? "opinion"
          : "patch",
  };
}

/** Locate the exact action, even when it belongs to a non-leading variant in a folded group. */
export function workReviewLocation(
  groups: readonly WorkGroup[],
  target: string | OpenReview | undefined,
) {
  if (!target) return;
  for (const group of groups) {
    for (const [index, row] of group.rows.entries()) {
      for (const { task, item } of row.reviews) {
        const key = workReviewKey(item);
        const destination = reviewDestination(task, item);
        if (
          typeof target === "string" ? key === target : sameReviewDestination(destination, target)
        )
          return { groupId: group.id, rowId: row.id, index, key, destination, kind: item.kind };
      }
    }
  }
}

/** Prefer the same decision. Once resolved, continue at the next outstanding item in visual order. */
export function workReviewReturn(
  groups: readonly WorkGroup[],
  key: string,
  following?: OpenReview,
) {
  const same = workReviewLocation(groups, key);
  if (same) return same;
  const next = workReviewLocation(groups, following);
  if (next && next.kind !== "ready") return next;
  return workReviewLocation(groups, nextReviewDestination(groups));
}

/** Follow visual order, including folded groups. Two sections in a release can need separate decisions. */
export function nextReviewDestination(groups: readonly WorkGroup[], previous?: OpenReview) {
  const destinations: OpenReview[] = [];
  for (const group of groups) {
    for (const row of group.rows) {
      for (const { task, item } of row.reviews) {
        if (item.kind === "ready") continue;
        const target = reviewDestination(task, item);
        if (!destinations.some((other) => sameReviewDestination(target, other)))
          destinations.push(target);
      }
    }
  }
  const index = destinations.findIndex((item) => sameReviewDestination(item, previous));
  return destinations[index + 1] ?? destinations[0];
}
