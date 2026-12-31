import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { openBranchReview, type OpenReview } from "../BranchReview/open-review";
import type { WorkGroup } from "../../utils/work-view";
import {
  listenForNextWorkReview,
  nextReviewDestination,
  workReviewLocation,
  workReviewReturn,
} from "../../utils/work-review-navigation";
import type { useWorkReviews } from "./useWorkReviews";

type Location = NonNullable<ReturnType<typeof workReviewLocation>>;
type Snapshot = ReturnType<typeof useWorkReviews>["reviews"];
type Visit = {
  key: string;
  following?: OpenReview;
  detail: boolean;
  beforeRefresh?: Snapshot;
  focused?: Element | null;
};

function focusReview(body: HTMLElement, key?: string, detail = false) {
  const link =
    key &&
    Array.from(body.querySelectorAll<HTMLButtonElement>(".work-view-review-link")).find(
      (button) => button.dataset.reviewKey === key,
    );
  const preferred = detail && body.querySelector<HTMLButtonElement>(".work-view-actions .primary");
  const target =
    preferred ||
    link ||
    body.querySelector<HTMLButtonElement>(
      ".work-view-row.selected, .work-view-row[aria-expanded=true]",
    ) ||
    body.querySelector<HTMLButtonElement>(".work-view-row") ||
    body.closest(".work-view")?.querySelector<HTMLInputElement>(".work-view-search input");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

/** Preserve an exact Work destination across a modal, including a refresh that removes its opener. */
export function useWorkReviewNavigation(
  bodyRef: RefObject<HTMLDivElement | null>,
  groups: WorkGroup[],
  reviews: Snapshot,
  failed: boolean | undefined,
  initialKey: string | undefined,
  reveal: (location: Location) => void,
) {
  const [key, setKey] = useState(initialKey);
  const visit = useRef<Visit | undefined>(undefined);
  const last = useRef<OpenReview | undefined>(undefined);
  const resume = useRef<string | undefined>(undefined);
  const clear = () => {
    visit.current = undefined;
    resume.current = undefined;
    setKey(undefined);
  };
  const inspect = useCallback(
    (destination: OpenReview, detail = false) => {
      const location = workReviewLocation(groups, destination);
      if (!location) return false;
      last.current = destination;
      resume.current = undefined;
      visit.current = {
        key: location.key,
        following: nextReviewDestination(groups, destination),
        detail,
      };
      setKey(location.key);
      reveal(location);
      openBranchReview(destination);
      return true;
    },
    [groups, reveal],
  );

  useEffect(
    () =>
      listenForNextWorkReview(() => {
        const next =
          workReviewLocation(groups, resume.current)?.destination ??
          nextReviewDestination(groups, last.current);
        return next ? inspect(next) : false;
      }),
    [groups, inspect],
  );

  useEffect(() => {
    const close = () => {
      const request = visit.current;
      if (!request) return;
      request.beforeRefresh = reviews;
      requestAnimationFrame(() => {
        if (visit.current !== request || !bodyRef.current) return;
        focusReview(bodyRef.current, request.key, request.detail);
        request.focused = document.activeElement;
      });
    };
    window.addEventListener("cowork:branch-review-closed", close);
    return () => window.removeEventListener("cowork:branch-review-closed", close);
  }, [bodyRef, reviews]);

  useEffect(() => {
    const request = visit.current;
    if (!request?.beforeRefresh || request.beforeRefresh === reviews) return;
    if (!failed && !reviews.size && groups.length) return;
    visit.current = undefined;
    // Never steal focus if the user moved on while Work was refreshing.
    const moved = () =>
      document.activeElement !== document.body &&
      !!request.focused &&
      document.activeElement !== request.focused;
    if (moved()) return;
    const target = workReviewReturn(groups, request.key, request.following);
    const same = target?.key === request.key;
    if (!same) {
      setKey(target?.key);
      resume.current = target?.key;
      if (target) reveal(target);
    }
    requestAnimationFrame(() => {
      if (!visit.current && bodyRef.current && !moved())
        focusReview(bodyRef.current, target?.key, same && request.detail);
    });
  }, [bodyRef, failed, groups, reviews, reveal]);
  return { key, inspect, clear };
}
