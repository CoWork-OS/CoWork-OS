import { describe, expect, it } from "vitest";
import {
  SESSION_FIND_MAX_MATCHES,
  countOccurrences,
  findSessionMatches,
  formatSessionFindCount,
  isSessionFindShortcut,
  stepSessionFindIndex,
} from "../session-find";

function key(overrides: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "f",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  } as KeyboardEvent;
}

describe("session find", () => {
  it("counts non-overlapping matches, ignoring case", () => {
    expect(countOccurrences("Plan the plan; PLAN", "plan")).toBe(3);
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("nothing here", "plan")).toBe(0);
    expect(countOccurrences("anything", "")).toBe(0);
  });

  it("lists every match in reading order with its place inside the message", () => {
    const { matches, capped } = findSessionMatches(
      [
        { key: "initial-prompt", text: "Write the Q4 plan" },
        { key: "row-1", text: "No match" },
        { key: "row-2", text: "plan A or plan B" },
      ],
      " plan ",
    );
    expect(capped).toBe(false);
    expect(matches).toEqual([
      { key: "initial-prompt", occurrence: 0 },
      { key: "row-2", occurrence: 0 },
      { key: "row-2", occurrence: 1 },
    ]);
    expect(findSessionMatches([{ key: "a", text: "x" }], "   ").matches).toEqual([]);
  });

  it("stops at the match limit and says so", () => {
    const text = "a ".repeat(SESSION_FIND_MAX_MATCHES + 5);
    const { matches, capped } = findSessionMatches([{ key: "row", text }], "a");
    expect(matches).toHaveLength(SESSION_FIND_MAX_MATCHES);
    expect(capped).toBe(true);
  });

  it("labels the count", () => {
    expect(formatSessionFindCount("", 0, 0, false)).toBe("");
    expect(formatSessionFindCount("x", 0, 0, false)).toBe("No results");
    expect(formatSessionFindCount("x", 17, 2, false)).toBe("3 of 17");
    expect(formatSessionFindCount("x", 3, 9, false)).toBe("3 of 3");
    expect(formatSessionFindCount("x", 1000, 0, true)).toBe("1 of 1000+");
  });

  it("wraps around when moving past either end", () => {
    expect(stepSessionFindIndex(0, 3, true)).toBe(1);
    expect(stepSessionFindIndex(2, 3, true)).toBe(0);
    expect(stepSessionFindIndex(0, 3, false)).toBe(2);
    expect(stepSessionFindIndex(0, 0, true)).toBe(0);
  });

  it("takes Cmd+F on macOS and Ctrl+F elsewhere, without other modifiers", () => {
    expect(isSessionFindShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isSessionFindShortcut(key({ key: "F", metaKey: true }), true)).toBe(true);
    expect(isSessionFindShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSessionFindShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isSessionFindShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSessionFindShortcut(key({ metaKey: true }), false)).toBe(false);
    expect(isSessionFindShortcut(key({ key: "g", metaKey: true }), true)).toBe(false);
  });
});
