import { describe, expect, it } from "vitest";
import { firstChangedLine } from "../CandidatePatch";

const patch = (...lines: string[]) => ["--- a/app.ts", "+++ b/app.ts", ...lines].join("\n");

describe("the line a file of a diff opens at", () => {
  it("is the first change, not the start of the shown part", () => {
    expect(firstChangedLine(patch("@@ -8,3 +8,3 @@", " a", "-b", "+B", " c"))).toBe(9);
  });

  it("is what follows a removal, and nothing for a deleted file or a renamed one", () => {
    expect(firstChangedLine(patch("@@ -8,3 +8,2 @@", " a", "-b", " c"))).toBe(9);
    expect(firstChangedLine(patch("@@ -1,2 +0,0 @@", "-a", "-b"))).toBeUndefined();
    expect(firstChangedLine("similarity index 100%\nrename from a.ts")).toBeUndefined();
  });
});
