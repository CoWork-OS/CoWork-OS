import {
  isSameNavigationEntry,
  recordNavigationEntry,
  stepNavigationHistory,
  type NavigationEntry,
  type NavigationHistory,
} from "./navigation-history";

/**
 * Tabs over app destinations: each tab is one place (a session, or a page such as Home or
 * Inbox) with its own back/forward trail. The tab's destination is the current entry of that
 * trail, so the active tab and the window always name the same place.
 */
export interface SessionTab<View extends string = string> {
  id: string;
  history: NavigationHistory<View>;
  /** Last known session title, so a restored tab has a name before the sessions load. */
  title?: string;
}

export interface SessionTabsState<View extends string = string> {
  tabs: SessionTab<View>[];
  activeId: string;
  /** Source of new tab ids; ids only need to be unique within one state. */
  nextId: number;
}

/** Restored tabs beyond this many are dropped; the strip still takes any number at runtime. */
export const SESSION_TABS_RESTORE_LIMIT = 30;
export const SESSION_TABS_STORAGE_KEY = "cowork.session-tabs.v1";

function makeTab<View extends string>(
  id: string,
  entry: NavigationEntry<View>,
  title?: string,
): SessionTab<View> {
  return {
    id,
    history: { entries: [entry], index: 0 },
    ...(title ? { title } : {}),
  };
}

export function createSessionTabs<View extends string>(
  initial: NavigationEntry<View>,
): SessionTabsState<View> {
  return { tabs: [makeTab("tab-1", initial)], activeId: "tab-1", nextId: 2 };
}

export function getTabDestination<View extends string>(
  tab: SessionTab<View>,
): NavigationEntry<View> {
  return tab.history.entries[tab.history.index] ?? tab.history.entries[0];
}

export function getActiveTab<View extends string>(state: SessionTabsState<View>): SessionTab<View> {
  return state.tabs.find((tab) => tab.id === state.activeId) ?? state.tabs[0];
}

export function getActiveDestination<View extends string>(
  state: SessionTabsState<View>,
): NavigationEntry<View> {
  return getTabDestination(getActiveTab(state));
}

/** The open tab showing `entry`, preferring the active one when several do. */
export function findTabByDestination<View extends string>(
  state: SessionTabsState<View>,
  entry: NavigationEntry<View>,
): SessionTab<View> | undefined {
  const active = getActiveTab(state);
  if (isSameNavigationEntry(getTabDestination(active), entry)) return active;
  return state.tabs.find((tab) => isSameNavigationEntry(getTabDestination(tab), entry));
}

function replaceTab<View extends string>(
  state: SessionTabsState<View>,
  tab: SessionTab<View>,
): SessionTabsState<View> {
  return {
    ...state,
    tabs: state.tabs.map((candidate) => (candidate.id === tab.id ? tab : candidate)),
  };
}

/** The window settled on `entry`: the active tab now shows it, as a new step in its trail. */
export function recordActiveLocation<View extends string>(
  state: SessionTabsState<View>,
  entry: NavigationEntry<View>,
): SessionTabsState<View> {
  const active = getActiveTab(state);
  const history = recordNavigationEntry(active.history, entry);
  if (history === active.history) return state;
  const sameSession = entry.taskId !== null && getTabDestination(active).taskId === entry.taskId;
  return replaceTab(state, {
    id: active.id,
    history,
    ...(sameSession && active.title ? { title: active.title } : {}),
  });
}

/** Back (-1) or forward (1) within the active tab only; null when there is nowhere to go. */
export function stepActiveHistory<View extends string>(
  state: SessionTabsState<View>,
  delta: -1 | 1,
): { state: SessionTabsState<View>; entry: NavigationEntry<View> } | null {
  const active = getActiveTab(state);
  const step = stepNavigationHistory(active.history, delta);
  if (!step) return null;
  // The title belonged to the step being left; the next title refresh names the new one.
  return { state: replaceTab(state, { id: active.id, history: step.history }), entry: step.entry };
}

export function getActiveHistoryAvailability<View extends string>(
  state: SessionTabsState<View>,
): { canGoBack: boolean; canGoForward: boolean } {
  const { history } = getActiveTab(state);
  return {
    canGoBack: history.index > 0,
    canGoForward: history.index < history.entries.length - 1,
  };
}

export function selectTab<View extends string>(
  state: SessionTabsState<View>,
  tabId: string,
): SessionTabsState<View> {
  if (state.activeId === tabId || !state.tabs.some((tab) => tab.id === tabId)) return state;
  return { ...state, activeId: tabId };
}

/** Next (1) or previous (-1) tab, wrapping around at either end. */
export function selectRelativeTab<View extends string>(
  state: SessionTabsState<View>,
  delta: -1 | 1,
): SessionTabsState<View> {
  if (state.tabs.length < 2) return state;
  const index = state.tabs.findIndex((tab) => tab.id === state.activeId);
  const next = state.tabs[(index + delta + state.tabs.length) % state.tabs.length];
  return selectTab(state, next.id);
}

/** Tab 1–8 by position; 9 is always the last tab. */
export function selectTabAtPosition<View extends string>(
  state: SessionTabsState<View>,
  position: number,
): SessionTabsState<View> {
  const tab = position >= 9 ? state.tabs[state.tabs.length - 1] : state.tabs[position - 1];
  return tab ? selectTab(state, tab.id) : state;
}

/**
 * Open `entry` in a tab of its own, after the others. A destination that is already open is
 * selected instead of opened twice. `activate: false` leaves the current tab in front unless
 * the destination was already open.
 */
export function openTab<View extends string>(
  state: SessionTabsState<View>,
  entry: NavigationEntry<View>,
  options: { activate?: boolean; title?: string } = {},
): { state: SessionTabsState<View>; tabId: string; created: boolean } {
  const existing = findTabByDestination(state, entry);
  if (existing) return { state: selectTab(state, existing.id), tabId: existing.id, created: false };
  const tabId = `tab-${state.nextId}`;
  const tabs = [...state.tabs, makeTab(tabId, entry, options.title)];
  return {
    state: {
      tabs,
      activeId: options.activate === false ? state.activeId : tabId,
      nextId: state.nextId + 1,
    },
    tabId,
    created: true,
  };
}

/**
 * Close a tab. The last tab can't be closed. Closing the active tab selects the tab to its
 * right, or to its left when it was the last one.
 */
export function closeTab<View extends string>(
  state: SessionTabsState<View>,
  tabId: string,
): SessionTabsState<View> {
  const index = state.tabs.findIndex((tab) => tab.id === tabId);
  if (index === -1 || state.tabs.length < 2) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== tabId);
  if (state.activeId !== tabId) return { ...state, tabs };
  const neighbour = tabs[Math.min(index, tabs.length - 1)];
  return { ...state, tabs, activeId: neighbour.id };
}

/**
 * Drop sessions that no longer exist (archived or deleted). A tab showing one is closed, as
 * with closeTab; earlier or later steps in a tab's trail that name one are forgotten. With no
 * tab left, one tab opens on `fallback`.
 */
export function removeGoneSessions<View extends string>(
  state: SessionTabsState<View>,
  isGone: (taskId: string) => boolean,
  fallback: NavigationEntry<View>,
): SessionTabsState<View> {
  const gone = (entry: NavigationEntry<View>) => entry.taskId !== null && isGone(entry.taskId);
  let changed = false;
  let next = state;
  for (const tab of state.tabs) {
    if (gone(getTabDestination(tab)) && next.tabs.some((candidate) => candidate.id === tab.id)) {
      changed = true;
      const closed = closeTab(next, tab.id);
      if (closed === next) {
        // The only tab left: show the fallback in it instead.
        next = {
          tabs: [makeTab(`tab-${next.nextId}`, fallback)],
          activeId: `tab-${next.nextId}`,
          nextId: next.nextId + 1,
        };
      } else {
        next = closed;
      }
    }
  }
  const tabs = next.tabs.map((tab) => {
    if (!tab.history.entries.some(gone)) return tab;
    changed = true;
    const current = getTabDestination(tab);
    const entries = tab.history.entries.filter((entry) => !gone(entry));
    return { ...tab, history: { entries, index: Math.max(0, entries.indexOf(current)) } };
  });
  return changed ? { ...next, tabs } : state;
}

/** Keep each session tab's title current, so a restart can name it before sessions load. */
export function rememberTabTitles<View extends string>(
  state: SessionTabsState<View>,
  titleOf: (taskId: string) => string | undefined,
): SessionTabsState<View> {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    const { taskId } = getTabDestination(tab);
    const title = taskId ? titleOf(taskId)?.trim() : undefined;
    if (!title || title === tab.title) return tab;
    changed = true;
    return { ...tab, title };
  });
  return changed ? { ...state, tabs } : state;
}

interface StoredSessionTab {
  view: string;
  taskId: string | null;
  title?: string;
}

export interface StoredSessionTabs {
  version: 1;
  tabs: StoredSessionTab[];
  active: number;
}

/** What survives a restart: each tab's destination and title, and which one is in front. */
export function serializeSessionTabs<View extends string>(
  state: SessionTabsState<View>,
): StoredSessionTabs {
  return {
    version: 1,
    tabs: state.tabs.map((tab) => {
      const { view, taskId } = getTabDestination(tab);
      return { view, taskId, ...(tab.title ? { title: tab.title } : {}) };
    }),
    active: Math.max(
      0,
      state.tabs.findIndex((tab) => tab.id === state.activeId),
    ),
  };
}

/**
 * Tabs from stored data, or null when fewer than two usable tabs were stored. Unknown views,
 * malformed rows and repeated destinations are dropped; whether each session still exists is checked
 * separately (removeGoneSessions), since that needs the main process.
 */
export function restoreSessionTabs<View extends string>(
  stored: unknown,
  isKnownView: (view: string) => view is View,
  mainView: View,
): SessionTabsState<View> | null {
  if (!stored || typeof stored !== "object") return null;
  const { version, tabs, active } = stored as Partial<StoredSessionTabs>;
  if (version !== 1 || !Array.isArray(tabs)) return null;
  const activeRow = typeof active === "number" ? tabs[active] : undefined;
  const entries: Array<{ entry: NavigationEntry<View>; title?: string; wasActive: boolean }> = [];
  for (const row of tabs.slice(0, SESSION_TABS_RESTORE_LIMIT)) {
    if (!row || typeof row !== "object") continue;
    const { view, taskId, title } = row as Partial<StoredSessionTab>;
    if (typeof view !== "string" || !isKnownView(view)) continue;
    if (taskId !== null && taskId !== undefined && typeof taskId !== "string") continue;
    // Only the main view names a session, as in the back/forward history.
    const entry: NavigationEntry<View> = {
      view,
      taskId: view === mainView && taskId ? taskId : null,
    };
    if (entries.some((candidate) => isSameNavigationEntry(candidate.entry, entry))) continue;
    entries.push({
      entry,
      title: typeof title === "string" && title.trim() ? title.trim() : undefined,
      wasActive: row === activeRow,
    });
  }
  // One stored tab is not a set of tabs to bring back: without tabs the app opens on Home, as
  // it always has, instead of reopening wherever that single tab last pointed.
  if (entries.length < 2) return null;
  const restoredTabs = entries.map(({ entry, title }, index) =>
    makeTab(`tab-${index + 1}`, entry, title),
  );
  const activeIndex = Math.max(
    0,
    entries.findIndex(({ wasActive }) => wasActive),
  );
  return {
    tabs: restoredTabs,
    activeId: restoredTabs[activeIndex].id,
    nextId: restoredTabs.length + 1,
  };
}

export function readStoredSessionTabs(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): unknown {
  try {
    const raw = storage?.getItem(SESSION_TABS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeStoredSessionTabs<View extends string>(
  state: SessionTabsState<View>,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): void {
  try {
    storage?.setItem(SESSION_TABS_STORAGE_KEY, JSON.stringify(serializeSessionTabs(state)));
  } catch {
    // Open tabs are a convenience; keep working from memory when storage is unavailable.
  }
}
