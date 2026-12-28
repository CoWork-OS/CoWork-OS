import { describe, it, expect } from "vitest";
import { patchPath, splitPatch } from "../review-patch";

describe("Git patch headers", () => {
  it("binds plain, quoted, international and deleted files to their actual names", () => {
    expect(patchPath("--- a/name one.txt\t\n+++ b/name one.txt\t\n@@ -0,0 +1 @@")).toBe(
      "name one.txt",
    );
    expect(patchPath('+++ "b/a\\tb\\n.txt"\n')).toBe("a\tb\n.txt");
    expect(patchPath('+++ "b/\\303\\247al\\304\\261\\305\\237ma.ts"\n')).toBe("çalışma.ts");
    expect(patchPath('+++ "b/folder\\\\assets.txt"\n')).toBe("folder\\assets.txt");
    expect(patchPath("--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n+++ b/other.ts")).toBe("old.ts");
    expect(patchPath("@@ -1 +0,0 @@\n+++ b/fake.ts")).toBeUndefined();
    expect(patchPath('+++ "b/\\377.txt"\n')).toBeUndefined();
  });
  it("shows a real top-level new file independently of added lines containing apparent headers", () => {
    const result = splitPatch(
      'New file · note.md\n--- /dev/null\n+++ "b/note.md"\n@@ -0,0 +1,2 @@\n+diff --git a/a b/a\n+New file · tmp\n',
    );
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("note.md");
    expect(result[0].content).toContain("+diff --git a/a");
  });
  it("distinguishes a binary patch from a code line mentioning one", () => {
    expect(splitPatch("diff --git a/x b/x\nGIT binary patch\nliteral 5\nabc")[0].binary).toBe(true);
    expect(splitPatch("diff --git a/x b/x\n@@ -0,0 +1 @@\n+GIT binary patch")[0].binary).toBe(
      false,
    );
  });
});
