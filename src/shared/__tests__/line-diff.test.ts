import { describe, expect, it } from "vitest";
import {
  buildLineDiff,
  diffHunks,
  diffRows,
  revertHunk,
  splitLinesKeepEndings,
} from "../line-diff";

const before = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n") + "\n";
const after = ["a", "B", "c", "d", "e", "f", "g", "h", "i", "j", "k"].join("\n") + "\n";

describe("line diff", () => {
  it("uses the same hunk keys for review and undo across distant edits", () => {
    const body = "repeat\r\n".repeat(1500);
    const before = "first\n" + body + "last";
    const after = "changed\ninserted\n" + body + "end";
    const review = buildLineDiff(before, after)!;
    expect(review.hunks).toHaveLength(2);
    expect(review.hunks[1]).toMatchObject({ beforeStart: 1501, afterStart: 1502 });
    expect(review.rows).toContainEqual({ kind: "fold", count: 1494 });
    expect(revertHunk(before, after, 1, review.hunks[1].key)).toBe(
      "changed\ninserted\n" + body + "last",
    );
  });

  it("preserves deletion-first ties when optimal alignment leaves the narrow band", () => {
    const a = "a\n".repeat(60);
    const b = "b\n".repeat(60);
    const review = buildLineDiff(a + b, b + a)!;
    expect(review.hunks.map(({ removed, added }) => [removed.join(""), added.join("")])).toEqual([
      [a, ""],
      ["", a],
    ]);
  });

  it("still limits the middle span even if a narrow diff would fit", () => {
    const body = "same\n".repeat(1999);
    expect(buildLineDiff("a\n" + body + "z", "b\n" + body + "y")).toBeNull();
  });

  it("keeps line endings so joining gives the text back", () => {
    for (const text of ["", "x", "x\n", "a\r\nb", "a\n\nb\n"]) {
      expect(splitLinesKeepEndings(text).join("")).toBe(text);
    }
  });

  it("finds each separate change as a hunk", () => {
    const hunks = diffHunks(before, after)!;
    expect(hunks.map((h) => [h.removed, h.added])).toEqual([
      [["b\n"], ["B\n"]],
      [[], ["k\n"]],
    ]);
    expect(hunks[1].afterStart).toBe(10);
  });

  it("puts back one hunk and keeps the other", () => {
    const [first, second] = diffHunks(before, after)!;
    expect(revertHunk(before, after, 0, first.key)).toBe(before + "k\n");
    expect(revertHunk(before, after, 1, second.key)).toBe(before.replace("b\n", "B\n"));
  });

  it("refuses a hunk whose content doesn't match", () => {
    const [first] = diffHunks(before, after)!;
    expect(revertHunk(before, after, 1, first.key)).toBeNull();
    expect(revertHunk(before, after, 5, first.key)).toBeNull();
  });

  it("puts back a file's whole content when every hunk is reverted in turn", () => {
    let current = after;
    while (true) {
      const hunks = diffHunks(before, current)!;
      if (hunks.length === 0) break;
      current = revertHunk(before, current, 0, hunks[0].key)!;
    }
    expect(current).toBe(before);
  });

  it("handles a file created from nothing and one emptied", () => {
    expect(revertHunk("", "x\ny\n", 0, diffHunks("", "x\ny\n")![0].key)).toBe("");
    expect(revertHunk("x\n", "", 0, diffHunks("x\n", "")![0].key)).toBe("x\n");
  });

  it("shows context around changes and folds the rest", () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const changed = long.replace("line 15\n", "line fifteen\n");
    const rows = diffRows(long, changed)!;
    expect(rows[0]).toEqual({ kind: "fold", count: 12 });
    expect(rows.filter((r) => r.kind === "removed")).toEqual([
      { kind: "removed", text: "line 15", before: 15, hunk: 0 },
    ]);
    expect(rows.at(-1)).toEqual({ kind: "fold", count: 11 });
  });
});
