import { describe, expect, it } from "vitest";
import {
  addSidebarSection,
  assignSessionToSection,
  cleanSectionName,
  moveSidebarSection,
  normalizeSidebarSections,
  removeSidebarSection,
  renameSidebarSection,
  sectionOfSession,
  splitBySections,
  toggleSidebarSectionCollapsed,
  EMPTY_SIDEBAR_SECTIONS,
} from "../sidebar-sections";
import { bookmarkLabel, readTurnBookmarks, toggleTurnBookmark } from "../turn-bookmarks";
import { browserTabMentionCandidates, browserTabMentionMarkdown } from "../browser-tab-mentions";
import { normalizeSessionCleanupSettings } from "../../../shared/session-cleanup";
import { describeCleanup } from "../../components/SessionCleanup/SessionCleanupSection";

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

describe("sidebar sections", () => {
  it("adds, renames, moves, assigns and removes sections", () => {
    let state = addSidebarSection(EMPTY_SIDEBAR_SECTIONS, " Client   work ", "a").state;
    state = addSidebarSection(state, "Research", "b").state;
    expect(state.sections).toEqual([
      { id: "a", name: "Client work" },
      { id: "b", name: "Research" },
    ]);
    state = renameSidebarSection(state, "a", "Clients");
    state = moveSidebarSection(state, "b", -1);
    expect(state.sections.map((s) => s.name)).toEqual(["Research", "Clients"]);
    state = assignSessionToSection(state, "t1", "a");
    state = assignSessionToSection(state, "t2", "missing");
    expect(sectionOfSession(state, "t1")).toBe("a");
    expect(sectionOfSession(state, "t2")).toBeUndefined();
    state = toggleSidebarSectionCollapsed(state, "a");
    expect(state.collapsedSectionIds).toEqual(["a"]);
    state = removeSidebarSection(state, "a");
    expect(state).toEqual({
      sections: [{ id: "b", name: "Research" }],
      taskSections: {},
      collapsedSectionIds: [],
    });
  });

  it("splits sessions into their sections and the rest, in order", () => {
    const state = {
      sections: [{ id: "a", name: "A" }],
      taskSections: { t2: "a" },
      collapsedSectionIds: [],
    };
    const nodes = ["t1", "t2", "t3"].map((id) => ({ task: { id } }));
    const { bySection, rest } = splitBySections(nodes, state);
    expect(bySection.get("a")!.map((n) => n.task.id)).toEqual(["t2"]);
    expect(rest.map((n) => n.task.id)).toEqual(["t1", "t3"]);
  });

  it("reads stored sections safely", () => {
    const bell = String.fromCharCode(7);
    expect(
      normalizeSidebarSections({
        sections: [
          { id: "a", name: `Work${bell}` },
          { id: "bad id!", name: "x" },
          { id: "a", name: "dup" },
          { id: "c", name: "  " },
        ],
        taskSections: { t1: "a", t2: "zzz" },
        collapsedSectionIds: ["a", "zzz"],
      }),
    ).toEqual({
      sections: [{ id: "a", name: "Work" }],
      taskSections: { t1: "a" },
      collapsedSectionIds: ["a"],
    });
    expect(cleanSectionName("x".repeat(100))).toHaveLength(40);
  });
});

describe("turn bookmarks", () => {
  it("toggles a bookmark with a short label from the message", () => {
    const storage = memoryStorage();
    expect(toggleTurnBookmark("task", "e1", "\n  Fix the login bug\nmore", 1, storage)).toBe(true);
    expect(readTurnBookmarks("task", storage)).toEqual([
      { eventId: "e1", label: "Fix the login bug", at: 1 },
    ]);
    expect(toggleTurnBookmark("task", "e1", "x", 2, storage)).toBe(false);
    expect(readTurnBookmarks("task", storage)).toEqual([]);
    expect(bookmarkLabel("y".repeat(200))).toHaveLength(80);
  });
});

describe("browser tab mentions", () => {
  const tabs = [
    { tabId: "t1", title: "Docs", url: "https://docs.example.com/a" },
    { tabId: "t2", title: "Bank [login]", url: "https://bank.example.com/", active: true },
    { tabId: "t3", title: "Local", url: "file:///etc/passwd" },
  ];

  it("lists web pages matching the query, the active tab first", () => {
    expect(browserTabMentionCandidates(tabs, "").map((t) => t.tabId)).toEqual(["t2", "t1"]);
    expect(browserTabMentionCandidates(tabs, "docs").map((t) => t.tabId)).toEqual(["t1"]);
  });

  it("writes a link to the page and names its tab", () => {
    expect(browserTabMentionMarkdown(tabs[1])).toBe(
      "[Bank login](https://bank.example.com/) (open in the browser, tab t2)",
    );
    expect(browserTabMentionMarkdown({ tabId: "x y", title: "T", url: "https://a.com/(x)" })).toBe(
      "T (open in the browser, tab xy)",
    );
  });
});

describe("session cleanup", () => {
  it("keeps only the offered day counts", () => {
    expect(
      normalizeSessionCleanupSettings({ archiveAfterDays: 30, deleteArchivedAfterDays: 5 }),
    ).toEqual({
      archiveAfterDays: 30,
      deleteArchivedAfterDays: 0,
    });
  });

  it("says what a cleanup would do and did", () => {
    expect(describeCleanup({ archived: 3, deleted: 1, dryRun: true })).toBe(
      "This archives 3 sessions and deletes 1 archived session for good.",
    );
    expect(describeCleanup({ archived: 1, deleted: 0, dryRun: false })).toBe("Archived 1 session.");
    expect(describeCleanup({ archived: 0, deleted: 0, dryRun: true })).toBe(
      "Nothing to clean up right now.",
    );
  });
});
