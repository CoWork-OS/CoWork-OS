import { describe, expect, it } from "vitest";
import { patchHunks } from "../code";

const diff = (name: string, text = "@@ -1 +1 @@\n-one\n+two\n") =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${text}`;

describe("release review of the complete patch", () => {
  it("binds a hunk to the exact file, text, header and revision", () => {
    const read = (file = "a", revision = "a", source = diff(file)) =>
      patchHunks(source, revision, [file]).hunks[0].id;
    const edits = diff("a") + "@@ -14 +14 @@\n-old\n+new\n";
    const result = patchHunks(edits, "a", ["a"]);
    expect(result.partial).toBe(false);
    expect(result.hunks).toHaveLength(2);
    expect(
      new Set([
        read(),
        read("b"),
        read("a", "b"),
        read("a", "a", diff("a").replace("two", "three")),
        read("a", "a", diff("a").replace("--- a/a", "old mode 100644\nnew mode 100755\n--- a/a")),
        result.hunks[1].id,
      ]).size,
    ).toBe(6);
  });
  it("supports deleted files, spaces and quoted paths", () => {
    const text =
      diff("with space").replace("+++ b/with space", "+++ /dev/null") +
      diff("other").replace("+++ b/other", '+++ "b/\\303\\251tude"');
    const result = patchHunks(text, "rev", ["with space", "étude"]);
    expect(result.partial).toBe(false);
    expect(result.hunks.map((h) => h.path)).toEqual(["with space", "étude"]);
  });
  it.each([
    ["no text", "", []],
    ["extra paths", diff("a"), ["a", "b"]],
    ["unlisted file", diff("b"), ["a"]],
    ["config omitted", diff(".env"), [".env"]],
    ["binary", diff("a", "GIT binary patch\nliteral 4\n"), ["a"]],
    ["large", diff("a", "@@ -1 +1 @@\n+" + "z".repeat(256001)), ["a"]],
    ["many hunks", diff("a", "@@ -1 +1 @@\n-x\n+y\n".repeat(241)), ["a"]],
    ["symlink", diff("a").replace("---", "new file mode 120000\n---"), ["a"]],
    ["submodule", diff("a").replace("---", "new file mode 160000\n---"), ["a"]],
    ["only mode", diff("a", ""), ["a"]],
  ] as const)("fails closed with %s", (_label, text, paths) => {
    expect(patchHunks(text, "v", [...paths]).partial).toBe(true);
  });
});
