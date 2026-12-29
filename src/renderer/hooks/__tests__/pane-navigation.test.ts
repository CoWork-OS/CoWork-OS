import { describe, expect, it } from "vitest";
import {
  libraryPosition,
  rememberPaneValue,
  rememberPosition,
  type PaneNavigation,
} from "../usePaneNavigation";
import { NAVIGATION_HISTORY_LIMIT } from "../../utils/navigation-history";

function pane(id: string): PaneNavigation {
  return { id, positions: new Map(), files: new Map() };
}

describe("returning to a session tab", () => {
  it("keeps explicit file choices for a task in this tab only", () => {
    const left = pane("left");
    const right = pane("right");
    rememberPaneValue(left.files, "same", { open: true, all: true });
    expect(right.files.get("same")).toBeUndefined();
    expect(left.files.get("another")).toBeUndefined();
    expect(left.files.get("same")).toEqual({ open: true, all: true });
    for (let i = 0; i < NAVIGATION_HISTORY_LIMIT; i++)
      rememberPaneValue(left.files, String(i), { open: false, all: false });
    expect(left.files.has("same")).toBe(false);
  });
  it("keeps backward selections independent for the same task in separate tabs", () => {
    const left = pane("left");
    const right = pane("right");
    const saved = { anchor: 12, focus: 5, length: 23, revision: 1 };
    rememberPosition(left, "same", saved);
    rememberPosition(right, "same", { ...saved, anchor: 0, focus: 0 });
    expect(left.positions.get("same")).toEqual(saved);
    expect(right.positions.get("same")?.focus).toBe(0);
    expect(left.positions.get("different")).toBeUndefined();
  });

  it("prunes the least recently used task without retaining draft text", () => {
    const tab = pane("left");
    const saved = { anchor: 4, focus: 1, length: 5, revision: 2 };
    for (let i = 0; i < NAVIGATION_HISTORY_LIMIT; i++) rememberPosition(tab, String(i), saved);
    rememberPosition(tab, "0", saved);
    rememberPosition(tab, "new", saved);
    expect(tab.positions.size).toBe(NAVIGATION_HISTORY_LIMIT);
    expect(tab.positions.get("1")).toBeUndefined();
    expect(tab.positions.get("0")).toEqual(saved);
  });

  it("restores the created files after following one to a session in another project", () => {
    const tab = pane("left");
    const position = {
      workspaceId: "one",
      source: "artifacts",
      query: "report.csv",
      recent: false,
      folders: [],
      output: { id: "file-1", control: "source", index: 56 },
    } as const;
    tab.library = { ...position, folders: [] };
    expect(libraryPosition(tab, "two")).toEqual(position);
    tab.library.project = { id: "three", name: "Three" };
    expect(libraryPosition(tab, "two")?.project?.id).toBe("three");
    expect(libraryPosition(tab, "one")?.output?.id).toBe("file-1");
    tab.library.recent = true;
    expect(libraryPosition(tab, "two")).toBeUndefined();
    tab.library.recent = false;
    tab.library.source = "local";
    expect(libraryPosition(tab, "two")).toBeUndefined();
    expect(libraryPosition(tab, "one")?.source).toBe("local");
  });
});
