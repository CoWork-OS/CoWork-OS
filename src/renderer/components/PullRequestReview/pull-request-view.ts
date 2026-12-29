import { useCallback, useState } from "react";

/** Where the person was on a pull request's page. */
export interface PullRequestView {
  tab: "discussion" | "changes";
  /** The one file that is shown, or "" for all of them. */
  file: string;
  /** Files the person opened or folded. The others follow the page's own choice. */
  folds: ReadonlyMap<string, boolean>;
  /** Written while the page scrolls and read when a tab comes back, so it is changed in place. */
  scroll: Record<"discussion" | "changes", number>;
}

const MAX_KEPT = 20;
/** Only for as long as the window is open. */
const views = new Map<string, PullRequestView>();

function remember(url: string, view: PullRequestView): PullRequestView {
  views.delete(url);
  views.set(url, view);
  for (const oldest of views.keys()) {
    if (views.size <= MAX_KEPT) break;
    views.delete(oldest);
  }
  return view;
}

const viewOf = (url: string): PullRequestView =>
  views.get(url) ??
  remember(url, {
    tab: "discussion",
    file: "",
    folds: new Map(),
    scroll: { discussion: 0, changes: 0 },
  });

export function usePullRequestView(url: string) {
  const [view, setView] = useState(() => viewOf(url));
  const change = useCallback(
    (next: Partial<PullRequestView>) => setView(remember(url, { ...viewOf(url), ...next })),
    [url],
  );
  return [view, change] as const;
}

/** How changes are shown, on every pull request. */
const layout = { split: false, wrap: true };
export function usePatchLayout() {
  const [shown, setShown] = useState({ ...layout });
  const toggle = (key: keyof typeof layout) => {
    layout[key] = !layout[key];
    setShown({ ...layout });
  };
  return { ...shown, toggle };
}
