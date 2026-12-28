import { describe, expect, it } from "vitest";
import { alignPatches } from "../align-patches";
import { patchLineText } from "../patch-header";

const added = (...lines: string[]) =>
  `new file mode 100644\n@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => "+" + l).join("\n");
const text = (patch: ReturnType<typeof alignPatches>) =>
  patch!.rows.map((row) => [row.left?.line ?? null, row.right?.line ?? null, row.same]);

describe("line up two approaches to the same file", () => {
  it("keeps shared headings on one row when the text between them has a different length", () => {
    const patch = alignPatches(
      added("## Problem", "", "One order.", "", "## Proposal", "", "Sort once."),
      added("## Problem", "", "Two orders.", "It jumps.", "", "## Proposal", "", "Share it."),
    );
    expect(text(patch)).toEqual([
      ["new file mode 100644", "new file mode 100644", true],
      ["@@ -0,0 +1,7 @@", "@@ -0,0 +1,8 @@", true],
      ["+## Problem", "+## Problem", true],
      ["+", "+", true],
      ["+One order.", "+Two orders.", false],
      [null, "+It jumps.", false],
      ["+", "+", true],
      ["+## Proposal", "+## Proposal", true],
      ["+", "+", true],
      ["+Sort once.", "+Share it.", false],
    ]);
    expect(patch).toMatchObject({ onlyLeft: 2, onlyRight: 3, shared: 2 });
  });

  it("reports identical patches as having no differences", () => {
    const patch = alignPatches(added("a", "b"), added("a", "b"));
    expect(patch!.rows.every((row) => row.same)).toBe(true);
    expect(patch).toMatchObject({ onlyLeft: 0, onlyRight: 0, shared: 2 });
  });

  it("does not treat a kept line and a removed line as the same", () => {
    const patch = alignPatches("@@ -1,2 +1,2 @@\n keep\n+x", "@@ -1,2 +1,1 @@\n-keep\n+x");
    expect(text(patch)).toEqual([
      ["@@ -1,2 +1,2 @@", "@@ -1,2 +1,1 @@", true],
      [" keep", "-keep", false],
      ["+x", "+x", true],
    ]);
  });

  it("never puts a block header beside a line of code", () => {
    const patch = alignPatches(
      "@@ -1 +1 @@\n-a\n+b\n@@ -40 +40 @@\n-c\n+d",
      "@@ -1 +1 @@\n-a\n+z\n+y\n+w",
    );
    for (const row of patch!.rows)
      if (row.left && row.right)
        expect(row.left.tone === "hunk", row.left.line).toBe(row.right.tone === "hunk");
    expect(patch!.rows.flatMap((row) => row.left ?? []).map((l) => l.line)).toHaveLength(6);
    expect(patch!.rows.flatMap((row) => row.right ?? []).map((l) => l.line)).toHaveLength(5);
  });

  it("gives up on a pair that is too large instead of blocking the window", () => {
    const many = (prefix: string) =>
      added(...Array.from({ length: 2100 }, (_, i) => prefix + " " + i));
    expect(alignPatches(many("a"), many("b"))).toBeUndefined();
    expect(alignPatches(many("a"), many("a"))?.shared).toBe(2100);
  });
});

describe("patch headers in words", () => {
  const hunk = (line: string) => patchLineText({ line, tone: "hunk" });
  const info = (line: string) => patchLineText({ line, tone: "info" });
  it("names the lines and keeps the surrounding function", () => {
    expect(hunk("@@ -0,0 +1,11 @@")).toBe("Lines 1–11");
    expect(hunk("@@ -8 +9 @@ function rows() {")).toBe("Line 9 · function rows() {");
    expect(hunk("@@ -4,3 +3,0 @@")).toBe("Lines 4–6");
  });
  it("still says when a new file can run or is a link", () => {
    expect(info("new file mode 100644")).toBe("New file");
    expect(info("new file mode 100755")).toBe("New file · executable");
    expect(info("new file mode 120000")).toBe("New file · link");
    expect(info("deleted file mode 100644")).toBe("Deleted file");
    expect(info("old mode 100644")).toBe("old mode 100644");
  });
  it("leaves file contents alone, even when they look like a header", () => {
    expect(patchLineText({ line: "+@@ -0,0 +1 @@", tone: "add" })).toBe("+@@ -0,0 +1 @@");
  });
});
