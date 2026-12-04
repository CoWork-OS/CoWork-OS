import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildSessionFindTargets } from "../components/MainContent/session-find-targets";
import type { TaskFeedRow } from "../components/MainContent/task-feed-logic";
import {
  SESSION_FIND_EVENT,
  SESSION_FIND_PROMPT_KEY,
  clearSessionFindHighlights,
  findSessionMatches,
  isSessionFindShortcut,
  paintSessionFindHighlights,
  stepSessionFindIndex,
} from "../utils/session-find";

/** A dialog owns the keyboard; the browser workbench has its own find bar. */
function sessionFindBlocked(): boolean {
  if (document.querySelector('[aria-modal="true"], dialog[open], .modal-overlay, .command-menu')) {
    return true;
  }
  const active = document.activeElement;
  return Boolean(active?.closest(".browser-workbench, .browser-workbench-findbar, webview"));
}

interface UseSessionFindOptions {
  taskId: string | undefined;
  rows: readonly TaskFeedRow[];
  containerRef: React.RefObject<HTMLElement | null>;
  /**
   * Scrolls an unrendered feed row into the window, for a virtualized feed. Returns false
   * when the row is not in the feed.
   */
  revealRow: (key: string) => boolean;
}

export interface SessionFindState {
  open: boolean;
  query: string;
  index: number;
  matchCount: number;
  capped: boolean;
  focusToken: number;
  setQuery: (query: string) => void;
  step: (forward: boolean) => void;
  close: () => void;
}

/**
 * Find in the open session. Matches come from the messages' text, so rows the virtualized
 * feed has not rendered still count; moving to one scrolls it in, then highlights it.
 */
export function useSessionFind({
  taskId,
  rows,
  containerRef,
  revealRow,
}: UseSessionFindOptions): SessionFindState {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState("");
  const [index, setIndex] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  // Bumped by each move, so moving to the only match scrolls back to it.
  const [navToken, setNavToken] = useState(0);
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

  const openFind = useCallback(() => {
    setOpen(true);
    setFocusToken((token) => token + 1);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isSessionFindShortcut(event, isMac)) {
        return;
      }
      if (sessionFindBlocked()) return;
      event.preventDefault();
      openFind();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(SESSION_FIND_EVENT, openFind);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(SESSION_FIND_EVENT, openFind);
    };
  }, [isMac, openFind]);

  // Another session starts with the bar closed.
  useEffect(() => {
    setOpen(false);
    setQueryState("");
    setIndex(0);
  }, [taskId]);

  const { matches, capped } = useMemo(() => {
    if (!open || !query.trim()) return { matches: [], capped: false };
    // The opening prompt is drawn outside the feed and always rendered: read what it shows.
    const prompt = containerRef.current?.querySelector<HTMLElement>(
      `[data-session-find-root="${SESSION_FIND_PROMPT_KEY}"]`,
    )?.innerText;
    return findSessionMatches(buildSessionFindTargets(rows, prompt), query);
  }, [containerRef, open, query, rows]);
  const matchKeys = useMemo(() => new Set(matches.map((match) => match.key)), [matches]);
  const current = matches.length > 0 ? matches[Math.min(index, matches.length - 1)] : null;

  // Move to the current match: bring its row into the DOM, then center the highlighted text.
  // A row the feed cannot render after a few tries is left where it is.
  const pendingScrollRef = useRef(false);
  const revealTriesRef = useRef(0);
  // A layout effect, so it runs before the paint below in the same commit.
  useLayoutEffect(() => {
    pendingScrollRef.current = true;
    revealTriesRef.current = 0;
  }, [current?.key, current?.occurrence, navToken, query]);

  const paint = useCallback(() => {
    const container = containerRef.current;
    if (!container || !open || !query.trim()) {
      clearSessionFindHighlights();
      return;
    }
    const range = paintSessionFindHighlights(container, matchKeys, query, current);
    if (!pendingScrollRef.current || !current) return;
    const containerRect = container.getBoundingClientRect();
    const row = container.querySelector<HTMLElement>(
      current.key === SESSION_FIND_PROMPT_KEY
        ? `[data-session-find-root="${SESSION_FIND_PROMPT_KEY}"]`
        : `[data-task-feed-row="${CSS.escape(current.key)}"]`,
    );
    if (!row) {
      // Not rendered yet: scroll the feed to it; the next paint finds it.
      revealTriesRef.current += 1;
      if (revealTriesRef.current <= 3 && revealRow(current.key)) return;
      pendingScrollRef.current = false;
      return;
    }
    const rect = (range ?? row).getBoundingClientRect();
    const top = rect.top - containerRect.top;
    if (top < containerRect.height * 0.15 || rect.bottom > containerRect.bottom - 40) {
      container.scrollTop += top - container.clientHeight / 3;
    }
    pendingScrollRef.current = false;
  }, [containerRef, current, matchKeys, open, query, revealRow]);

  useLayoutEffect(() => {
    paint();
    // A row scrolled into the window renders on the next commit; paint again after it.
    const frame = requestAnimationFrame(() => paint());
    return () => cancelAnimationFrame(frame);
  }, [navToken, paint, rows]);

  // Rows mounting as the reader scrolls get their highlights too.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !open || !query.trim()) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [containerRef, open, paint, query]);

  useEffect(() => clearSessionFindHighlights, []);

  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setIndex(0);
  }, []);
  const step = useCallback(
    (forward: boolean) => {
      setIndex((value) => stepSessionFindIndex(value, matches.length, forward));
      setNavToken((token) => token + 1);
    },
    [matches.length],
  );
  const close = useCallback(() => {
    setOpen(false);
    setQueryState("");
    setIndex(0);
    clearSessionFindHighlights();
  }, []);

  return {
    open,
    query,
    index,
    matchCount: matches.length,
    capped,
    focusToken,
    setQuery,
    step,
    close,
  };
}
