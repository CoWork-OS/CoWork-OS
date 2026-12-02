import { describe, expect, it } from "vitest";
import {
  SESSION_TABS_RESTORE_LIMIT,
  SESSION_TABS_STORAGE_KEY,
  closeTab,
  createSessionTabs,
  findTabByDestination,
  getActiveDestination,
  getActiveHistoryAvailability,
  getTabDestination,
  openTab,
  readStoredSessionTabs,
  recordActiveLocation,
  rememberTabTitles,
  removeGoneSessions,
  restoreSessionTabs,
  selectRelativeTab,
  selectTab,
  selectTabAtPosition,
  serializeSessionTabs,
  stepActiveHistory,
  writeStoredSessionTabs,
  type SessionTabsState,
} from "../session-tabs";

type View = "main" | "inbox" | "work" | "settings";
const VIEWS: readonly View[] = ["main", "inbox", "work", "settings"];
const isView = (value: string): value is View => (VIEWS as readonly string[]).includes(value);

const home = { view: "main" as View, taskId: null };
const session = (taskId: string) => ({ view: "main" as View, taskId });
const page = (view: View) => ({ view, taskId: null });

function destinations(state: SessionTabsState<View>) {
  return state.tabs.map((tab) => getTabDestination(tab));
}

function withTabs(...entries: Array<{ view: View; taskId: string | null }>) {
  let state = createSessionTabs<View>(entries[0]);
  for (const entry of entries.slice(1)) state = openTab(state, entry, { activate: false }).state;
  return state;
}

describe("opening tabs", () => {
  it("starts with one tab on the first destination", () => {
    const state = createSessionTabs<View>(home);
    expect(state.tabs).toHaveLength(1);
    expect(getActiveDestination(state)).toEqual(home);
  });

  it("adds a tab at the end, in front or behind", () => {
    const start = createSessionTabs<View>(home);
    const behind = openTab(start, session("a"), { activate: false });
    expect(behind.created).toBe(true);
    expect(destinations(behind.state)).toEqual([home, session("a")]);
    expect(getActiveDestination(behind.state)).toEqual(home);

    const front = openTab(behind.state, page("inbox"));
    expect(destinations(front.state)).toEqual([home, session("a"), page("inbox")]);
    expect(front.state.activeId).toBe(front.tabId);
  });

  it("selects the open tab instead of opening a destination twice", () => {
    const state = withTabs(home, session("a"));
    const again = openTab(state, session("a"), { activate: false });
    expect(again.created).toBe(false);
    expect(again.state.tabs).toHaveLength(2);
    expect(getActiveDestination(again.state)).toEqual(session("a"));
  });

  it("gives every tab its own id", () => {
    const state = withTabs(home, session("a"), session("b"), page("work"));
    expect(new Set(state.tabs.map((tab) => tab.id)).size).toBe(4);
  });

  it("finds the active tab first when two tabs show the same place", () => {
    let state = withTabs(home, session("a"));
    state = selectTab(state, state.tabs[1].id);
    state = recordActiveLocation(state, home);
    expect(findTabByDestination(state, home)?.id).toBe(state.tabs[1].id);
  });
});

describe("selecting tabs", () => {
  it("wraps next and previous around the ends", () => {
    const state = withTabs(home, session("a"), session("b"));
    const previous = selectRelativeTab(state, -1);
    expect(getActiveDestination(previous)).toEqual(session("b"));
    expect(getActiveDestination(selectRelativeTab(previous, 1))).toEqual(home);
  });

  it("does nothing with one tab", () => {
    const state = createSessionTabs<View>(home);
    expect(selectRelativeTab(state, 1)).toBe(state);
  });

  it("selects by position, with 9 meaning the last tab", () => {
    const state = withTabs(home, session("a"), session("b"));
    expect(getActiveDestination(selectTabAtPosition(state, 2))).toEqual(session("a"));
    expect(getActiveDestination(selectTabAtPosition(state, 9))).toEqual(session("b"));
    expect(selectTabAtPosition(state, 5)).toBe(state);
  });

  it("ignores an unknown tab id", () => {
    const state = withTabs(home, session("a"));
    expect(selectTab(state, "tab-missing")).toBe(state);
  });
});

describe("closing tabs", () => {
  it("selects the tab to the right of the active tab it closes", () => {
    let state = withTabs(home, session("a"), session("b"));
    state = selectTab(state, state.tabs[1].id);
    const closed = closeTab(state, state.activeId);
    expect(destinations(closed)).toEqual([home, session("b")]);
    expect(getActiveDestination(closed)).toEqual(session("b"));
  });

  it("selects the tab to the left when the last tab closes", () => {
    let state = withTabs(home, session("a"), session("b"));
    state = selectTab(state, state.tabs[2].id);
    expect(getActiveDestination(closeTab(state, state.activeId))).toEqual(session("a"));
  });

  it("keeps the active tab when another one closes", () => {
    const state = withTabs(home, session("a"));
    const closed = closeTab(state, state.tabs[1].id);
    expect(destinations(closed)).toEqual([home]);
    expect(closed.activeId).toBe(state.activeId);
  });

  it("never closes the last tab", () => {
    const state = createSessionTabs<View>(home);
    expect(closeTab(state, state.activeId)).toBe(state);
  });
});

describe("back and forward per tab", () => {
  it("records the window's location in the active tab only", () => {
    let state = withTabs(home, session("a"));
    state = recordActiveLocation(state, session("b"));
    expect(destinations(state)).toEqual([session("b"), session("a")]);
    expect(getActiveHistoryAvailability(state)).toEqual({ canGoBack: true, canGoForward: false });
  });

  it("ignores a location the active tab already shows", () => {
    const state = withTabs(home, session("a"));
    expect(recordActiveLocation(state, home)).toBe(state);
  });

  it("steps back within the active tab, and the tab then shows that step", () => {
    let state = withTabs(home, session("a"));
    state = recordActiveLocation(state, page("inbox"));
    const back = stepActiveHistory(state, -1);
    expect(back?.entry).toEqual(home);
    expect(getActiveDestination(back!.state)).toEqual(home);
    expect(getActiveHistoryAvailability(back!.state)).toEqual({
      canGoBack: false,
      canGoForward: true,
    });
    const forward = stepActiveHistory(back!.state, 1);
    expect(forward?.entry).toEqual(page("inbox"));
  });

  it("does not step into another tab's places", () => {
    let state = withTabs(home, session("a"));
    state = selectTab(state, state.tabs[1].id);
    expect(stepActiveHistory(state, -1)).toBeNull();
    expect(getActiveHistoryAvailability(state)).toEqual({
      canGoBack: false,
      canGoForward: false,
    });
  });

  it("drops forward steps when a new place is recorded after going back", () => {
    let state = createSessionTabs<View>(home);
    state = recordActiveLocation(state, session("a"));
    state = stepActiveHistory(state, -1)!.state;
    state = recordActiveLocation(state, page("work"));
    expect(getActiveHistoryAvailability(state).canGoForward).toBe(false);
    expect(stepActiveHistory(state, -1)?.entry).toEqual(home);
  });
});

describe("sessions that no longer exist", () => {
  it("closes their tabs and selects a neighbour for the active one", () => {
    let state = withTabs(home, session("a"), session("b"));
    state = selectTab(state, state.tabs[1].id);
    const next = removeGoneSessions(state, (id) => id === "a", home);
    expect(destinations(next)).toEqual([home, session("b")]);
    expect(getActiveDestination(next)).toEqual(session("b"));
  });

  it("opens the fallback when every tab is gone", () => {
    const state = withTabs(session("a"), session("b"));
    const next = removeGoneSessions(state, () => true, home);
    expect(destinations(next)).toEqual([home]);
    expect(next.tabs.map((tab) => tab.id)).toContain(next.activeId);
  });

  it("forgets back and forward steps that name them", () => {
    let state = createSessionTabs<View>(home);
    state = recordActiveLocation(state, session("a"));
    state = recordActiveLocation(state, page("inbox"));
    const next = removeGoneSessions(state, (id) => id === "a", home);
    expect(getActiveDestination(next)).toEqual(page("inbox"));
    expect(stepActiveHistory(next, -1)?.entry).toEqual(home);
  });

  it("returns the same state when nothing is gone", () => {
    const state = withTabs(home, session("a"));
    expect(removeGoneSessions(state, () => false, home)).toBe(state);
  });
});

describe("titles", () => {
  it("remembers session titles and leaves pages alone", () => {
    const state = withTabs(home, session("a"));
    const next = rememberTabTitles(state, (id) => (id === "a" ? " Fix the build " : undefined));
    expect(next.tabs[1].title).toBe("Fix the build");
    expect(next.tabs[0].title).toBeUndefined();
    expect(rememberTabTitles(next, () => "Fix the build")).toBe(next);
  });
});

describe("saving and restoring", () => {
  it("round-trips the tabs and the active one", () => {
    let state = withTabs(home, session("a"), page("inbox"));
    state = rememberTabTitles(state, () => "Session A");
    state = selectTab(state, state.tabs[1].id);
    const restored = restoreSessionTabs(
      JSON.parse(JSON.stringify(serializeSessionTabs(state))),
      isView,
      "main",
    );
    expect(restored && destinations(restored)).toEqual([home, session("a"), page("inbox")]);
    expect(restored && getActiveDestination(restored)).toEqual(session("a"));
    expect(restored?.tabs[1].title).toBe("Session A");
    expect(restored && getActiveHistoryAvailability(restored).canGoBack).toBe(false);
  });

  it("drops unknown views, malformed rows and repeats", () => {
    const restored = restoreSessionTabs(
      {
        version: 1,
        active: 4,
        tabs: [
          { view: "main", taskId: "a" },
          { view: "gone-view", taskId: null },
          null,
          { view: "main", taskId: 42 },
          { view: "main", taskId: "a" },
          { view: "inbox", taskId: "stray" },
        ],
      },
      isView,
      "main",
    );
    expect(restored && destinations(restored)).toEqual([session("a"), page("inbox")]);
    // The stored active row was a repeat that was dropped: the first tab is in front.
    expect(restored && getActiveDestination(restored)).toEqual(session("a"));
  });

  it("does not bring back a single tab, so a window without tabs still opens on Home", () => {
    expect(
      restoreSessionTabs(
        { version: 1, active: 0, tabs: [{ view: "main", taskId: "a" }] },
        isView,
        "main",
      ),
    ).toBeNull();
    // Two rows that collapse to one destination are a single tab too.
    expect(
      restoreSessionTabs(
        {
          version: 1,
          active: 1,
          tabs: [
            { view: "main", taskId: "a" },
            { view: "main", taskId: "a" },
          ],
        },
        isView,
        "main",
      ),
    ).toBeNull();
  });

  it("returns null for nothing usable", () => {
    expect(restoreSessionTabs(null, isView, "main")).toBeNull();
    expect(restoreSessionTabs({ version: 2, tabs: [] }, isView, "main")).toBeNull();
    expect(restoreSessionTabs({ version: 1, tabs: [{ view: "x" }] }, isView, "main")).toBeNull();
  });

  it("restores at most the limit", () => {
    const tabs = Array.from({ length: SESSION_TABS_RESTORE_LIMIT + 5 }, (_, index) => ({
      view: "main",
      taskId: `t${index}`,
    }));
    const restored = restoreSessionTabs({ version: 1, tabs, active: 0 }, isView, "main");
    expect(restored?.tabs).toHaveLength(SESSION_TABS_RESTORE_LIMIT);
  });

  it("reads and writes storage, and survives broken storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    writeStoredSessionTabs(withTabs(home, session("a")), storage);
    expect(values.has(SESSION_TABS_STORAGE_KEY)).toBe(true);
    expect(restoreSessionTabs(readStoredSessionTabs(storage), isView, "main")?.tabs).toHaveLength(
      2,
    );

    values.set(SESSION_TABS_STORAGE_KEY, "{not json");
    expect(readStoredSessionTabs(storage)).toBeNull();
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readStoredSessionTabs(throwing)).toBeNull();
    expect(() => writeStoredSessionTabs(withTabs(home), throwing)).not.toThrow();
  });
});
