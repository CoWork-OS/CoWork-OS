import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Task } from "../../shared/types";
import { navigationModalOpen } from "./usePaneNavigation";
import { sessionTabShortcutFromEvent } from "../components/CommandMenu/keyboard-shortcuts";
import {
  isSameNavigationEntry,
  toNavigationEntry,
  type NavigationEntry,
} from "../utils/navigation-history";
import {
  closeTab,
  createSessionTabs,
  getActiveDestination,
  getActiveHistoryAvailability,
  openTab,
  readStoredSessionTabs,
  recordActiveLocation,
  rememberTabTitles,
  removeGoneSessions,
  restoreSessionTabs,
  selectRelativeTab,
  selectTab,
  selectTabAtPosition,
  stepActiveHistory,
  writeStoredSessionTabs,
  type SessionTabsState,
} from "../utils/session-tabs";

/** A tiny external store, so the strip re-renders on tab changes without re-rendering the app. */
export interface SessionTabsStore<View extends string = string> {
  getState: () => SessionTabsState<View>;
  subscribe: (listener: () => void) => () => void;
}

interface WritableSessionTabsStore<View extends string> extends SessionTabsStore<View> {
  setState: (next: SessionTabsState<View>) => void;
}

function createSessionTabsStore<View extends string>(
  initial: SessionTabsState<View>,
): WritableSessionTabsStore<View> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState: (next) => {
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function openSessionIds<View extends string>(state: SessionTabsState<View>): string[] {
  const ids = new Set<string>();
  for (const tab of state.tabs) {
    for (const entry of tab.history.entries) if (entry.taskId) ids.add(entry.taskId);
  }
  return [...ids];
}

/** Wait this long for a location to settle before recording it (as the back/forward history did). */
const SETTLE_MS = 150;
/** A tab switch or history step owns the window this long while its destination opens. */
const PENDING_MS = 1500;

export interface UseSessionTabsOptions<View extends string> {
  currentView: View;
  selectedTaskId: string | null;
  /** The view that shows a session; its entries carry the task id. */
  mainView: View;
  isKnownView: (view: string) => view is View;
  /** Only prompt when committing a new active destination, before mutating tab history. */
  canLeave?: () => boolean;
  /** Shows an entry in the window (opens the session, or switches the view). */
  applyEntryRef: MutableRefObject<(entry: NavigationEntry<View>) => void>;
  /** The sidebar's loaded sessions: titles, and a hint that one was archived or deleted. */
  tasks: readonly Task[];
  /** Resolves true when a session no longer exists or was archived. */
  isTaskGone: (taskId: string) => Promise<boolean>;
  /** False in a session's own window: the saved tabs are the main window's. */
  saved?: boolean;
}

export interface SessionTabsController<View extends string> {
  store: SessionTabsStore<View>;
  showStrip: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  navigateHistory: (delta: -1 | 1) => void;
  openInNewTab: (entry: NavigationEntry<View>, options?: { activate?: boolean }) => void;
  selectTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
}

/**
 * Open tabs, each with its own back/forward trail. The window always shows the active tab's
 * current entry: settled navigation is recorded into the active tab, and switching tabs or
 * stepping through a tab's trail applies that tab's entry to the window.
 */
export function useSessionTabs<View extends string>({
  currentView,
  selectedTaskId,
  mainView,
  isKnownView,
  applyEntryRef,
  canLeave,
  tasks,
  isTaskGone,
  saved = true,
}: UseSessionTabsOptions<View>): SessionTabsController<View> {
  const [store] = useState(() =>
    createSessionTabsStore(
      (saved ? restoreSessionTabs(readStoredSessionTabs(), isKnownView, mainView) : null) ??
        createSessionTabs<View>({ view: mainView, taskId: null }),
    ),
  );
  const location = toNavigationEntry<View>(currentView, selectedTaskId, mainView);
  const locationRef = useRef(location);
  locationRef.current = location;
  const initialLocationRef = useRef(location);
  const restoringRef = useRef(true);
  const pendingRef = useRef<{ entry: NavigationEntry<View>; startedAt: number } | null>(null);
  const isTaskGoneRef = useRef(isTaskGone);
  isTaskGoneRef.current = isTaskGone;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const readView = useCallback(() => {
    const state = store.getState();
    return { showStrip: state.tabs.length > 1, ...getActiveHistoryAvailability(state) };
  }, [store]);
  const [view, setView] = useState(readView);
  const syncView = useCallback(() => {
    const next = readView();
    setView((current) =>
      current.showStrip === next.showStrip &&
      current.canGoBack === next.canGoBack &&
      current.canGoForward === next.canGoForward
        ? current
        : next,
    );
  }, [readView]);

  /** Store the next state; when the active tab's place changed, show it in the window. */
  const commit = useCallback(
    (next: SessionTabsState<View>, forceApply = false) => {
      const entry = getActiveDestination(next);
      const changing = !isSameNavigationEntry(entry, locationRef.current);
      if (changing && canLeave?.() === false) return;
      store.setState(next);
      syncView();
      if (!forceApply && !changing) return;
      pendingRef.current = { entry, startedAt: Date.now() };
      applyEntryRef.current(entry);
    },
    [applyEntryRef, canLeave, store, syncView],
  );

  const removeGone = useCallback(
    (gone: ReadonlySet<string>) => {
      if (gone.size === 0) return;
      const state = store.getState();
      const next = removeGoneSessions(state, (taskId) => gone.has(taskId), {
        view: mainView,
        taskId: null,
      });
      if (next !== state) commit(next);
    },
    [commit, mainView, store],
  );

  const findGone = useCallback(async (taskIds: readonly string[]) => {
    const gone = new Set<string>();
    await Promise.all(
      taskIds.map(async (taskId) => {
        try {
          if (await isTaskGoneRef.current(taskId)) gone.add(taskId);
        } catch {
          // Unknown is not gone: keep the tab rather than lose it to a failed lookup.
        }
      }),
    );
    return gone;
  }, []);

  // Restore: drop sessions that no longer exist, then show the tab that was in front, unless
  // the person already went somewhere else while this ran.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const gone = await findGone(openSessionIds(store.getState()));
      if (cancelled) return;
      restoringRef.current = false;
      const state = store.getState();
      const pruned = removeGoneSessions(state, (taskId) => gone.has(taskId), {
        view: mainView,
        taskId: null,
      });
      if (isSameNavigationEntry(locationRef.current, initialLocationRef.current)) {
        commit(pruned);
      } else {
        store.setState(recordActiveLocation(pruned, locationRef.current));
        syncView();
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once: the store is created once and restoring is a one-time step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Record settled locations into the active tab. Opening a session switches the view first
  // and selects the task after the composer draft flushes, so wait for it to settle.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (restoringRef.current) return;
      const current = toNavigationEntry<View>(currentView, selectedTaskId, mainView);
      const pending = pendingRef.current;
      if (pending) {
        if (isSameNavigationEntry(pending.entry, current)) {
          pendingRef.current = null;
          return;
        }
        if (Date.now() - pending.startedAt < PENDING_MS) return;
        pendingRef.current = null;
      }
      store.setState(recordActiveLocation(store.getState(), current));
      syncView();
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [currentView, mainView, selectedTaskId, store, syncView]);

  // Sessions leave the sidebar list when archived or deleted (or when a reload pages them
  // out): check the ones that dropped out, and keep titles current.
  const loadedIdsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const loaded = new Map(tasks.map((task) => [task.id, task]));
    const previous = loadedIdsRef.current;
    loadedIdsRef.current = new Set(loaded.keys());
    const state = store.getState();
    const titled = rememberTabTitles(state, (taskId) => loaded.get(taskId)?.title);
    if (titled !== state) store.setState(titled);
    const open = openSessionIds(titled);
    removeGone(new Set(open.filter((taskId) => loaded.get(taskId)?.sessionArchived === true)));
    const dropped = open.filter((taskId) => previous.has(taskId) && !loaded.has(taskId));
    if (dropped.length === 0) return;
    let cancelled = false;
    void findGone(dropped).then((gone) => {
      if (!cancelled) removeGone(gone);
    });
    return () => {
      cancelled = true;
    };
  }, [findGone, removeGone, store, tasks]);

  // Persist the open tabs and the active one.
  useEffect(() => {
    if (!saved) return;
    let timer: number | null = null;
    const flush = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      writeStoredSessionTabs(store.getState());
    };
    const unsubscribe = store.subscribe(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, 200);
    });
    window.addEventListener("pagehide", flush);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      if (timer !== null) flush();
    };
  }, [saved, store]);

  const navigateHistory = useCallback(
    (delta: -1 | 1) => {
      const step = stepActiveHistory(store.getState(), delta);
      if (step) commit(step.state, true);
    },
    [commit, store],
  );

  const openInNewTab = useCallback(
    (entry: NavigationEntry<View>, options: { activate?: boolean } = {}) => {
      const title = entry.taskId
        ? tasksRef.current.find((task) => task.id === entry.taskId)?.title
        : undefined;
      // New tabs open behind the current one unless the caller asks to switch to them.
      commit(
        openTab(store.getState(), entry, { activate: options.activate === true, title }).state,
      );
    },
    [commit, store],
  );

  const handleSelectTab = useCallback(
    (tabId: string) => commit(selectTab(store.getState(), tabId)),
    [commit, store],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => commit(closeTab(store.getState(), tabId)),
    [commit, store],
  );

  // Keyboard: next/previous, close, and tab 1–8 or the last one. Only with two or more tabs,
  // so the keys do nothing while the strip is hidden.
  useEffect(() => {
    const isMac = /Mac/i.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const shortcut = sessionTabShortcutFromEvent(event, isMac);
      const state = store.getState();
      if (!shortcut || state.tabs.length < 2 || event.isComposing || navigationModalOpen()) return;
      event.preventDefault();
      if (shortcut.type === "next") commit(selectRelativeTab(state, 1));
      else if (shortcut.type === "previous") commit(selectRelativeTab(state, -1));
      else if (shortcut.type === "close") commit(closeTab(state, state.activeId));
      else commit(selectTabAtPosition(state, shortcut.position));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commit, store]);

  return {
    store,
    showStrip: view.showStrip,
    canGoBack: view.canGoBack,
    canGoForward: view.canGoForward,
    navigateHistory,
    openInNewTab,
    selectTab: handleSelectTab,
    closeTab: handleCloseTab,
  };
}
