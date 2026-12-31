import { describe, expect, it } from "vitest";
import type { MergeReviewTask } from "../../../../shared/types";
import { alignPatches } from "../align-patches";
import {
  approachName,
  approachNames,
  comparisonContext,
  differenceSummary,
  pairedApproaches,
  pairedFiles,
} from "../compare-patches";

const a = {
  taskId: "a",
  title: "Same goal",
  branch: "one",
  variant: 1,
  candidate: { target: "main", startingCommit: "abc", ancestor: "root", command: "npm test" },
} as MergeReviewTask;
const b = { ...a, taskId: "b", branch: "two", variant: 2 };
const group = { compareGroupId: "pair", intent: "Same goal", tasks: [b, a] };
const diff = (name: string, text: string) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+${text}\n`;

describe("compare approaches from the same explicit launch", () => {
  it("uses A then B for either entry point and omits unrelated branches with the same title", () => {
    const order = pairedApproaches(
      [{ intent: group.intent, tasks: [{ ...a, taskId: "third" }] }, group],
      "b",
    );
    expect(order).toEqual([a, b]);
    expect(approachName(order[0], order)).toBe("A");
    expect(approachName(order[1], order)).toBe("B");
    expect(approachNames(order)).toBe("A and B");
    expect(approachNames([a, b, { ...a, taskId: "c", variant: 3 }])).toBe("A, B and C");
    expect(pairedApproaches([{ intent: group.intent, tasks: [a, b] }], "a")).toEqual([]);
    expect(pairedApproaches([group], "other")).toEqual([]);
    expect(pairedApproaches([{ ...group, tasks: [a] }], "a")).toEqual([]);
  });
  it("shows files touched by both first, then one-sided files, independently of pending changes", () => {
    const left = {
      success: true,
      message: "",
      diff: diff("a", "first") + diff("shared", "set"),
      pendingDiff: diff("local", "pending"),
    };
    const right = {
      success: true,
      message: "",
      diff: diff("shared", "filter") + diff("b", "second"),
    };
    const pairs = pairedFiles(left, right);
    expect(pairs.map((p) => p.file)).toEqual(["shared", "a", "b"]);
    expect(pairs[0].left?.content).toContain("+set");
    expect(pairs[0].right?.content).toContain("+filter");
    expect(pairs[1].right).toBeUndefined();
    expect(pairs[2].left).toBeUndefined();
    expect(pairedFiles(left, right, true).map((p) => p.file)).toEqual(["local"]);
    expect(pairedFiles(left, { ...right, success: false })).toEqual([]);
  });
  it("says in one line how the two versions of a file relate", () => {
    const patch = (text: string) => ({ success: true, message: "", diff: diff("shared", text) });
    const say = (left: string, right: string) => {
      const [file] = pairedFiles(patch(left), patch(right));
      const aligned = alignPatches(file.left!.content, file.right!.content);
      return differenceSummary(file, aligned, "A", "B");
    };
    expect(say("set", "filter")).toBe(
      "Marked lines differ · 1 only in A · 1 only in B · 1 the same",
    );
    expect(say("set", "set")).toBe("Both make the same change");
    const [oneSided] = pairedFiles(patch("set"), { ...patch("set"), diff: "" });
    expect(differenceSummary(oneSided, undefined, "A", "B")).toBe("Only A changes this file");
  });
  it("distinguishes divergent bases, targets, checks and environments", () => {
    expect(comparisonContext(a, b)).toBeUndefined();
    const differ = (change: object) =>
      comparisonContext(a, { ...b, candidate: { ...b.candidate!, ...change } });
    expect(differ({ startingCommit: "def" })).toContain("started");
    expect(differ({ target: "release" })).toContain("targets");
    expect(differ({ ancestor: "prior" })).toContain("ancestors");
    expect(differ({ command: "test second" })).toContain("checks");
    expect(differ({ environment: "other host" })).toContain("environments");
    expect(comparisonContext(a, { ...b, candidate: undefined })).toContain("available");
  });
});
