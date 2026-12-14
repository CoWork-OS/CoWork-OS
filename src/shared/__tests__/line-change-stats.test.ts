import { describe, expect, it } from "vitest";
import { countLineChanges } from "../line-change-stats";

describe("countLineChanges", () => {
  it("only trims complete matching lines around an edit, even inside long lines", () => {
    const pad = "a".repeat(5000);
    const prefix = "first\r\n".repeat(700) + pad;
    const suffix = pad + "\n" + "last\n".repeat(900);
    expect(countLineChanges(prefix + "old" + suffix, prefix + "new\n" + suffix)).toEqual({
      added: 2,
      removed: 1,
    });
    expect(countLineChanges(pad, pad + "x")).toEqual({ added: 1, removed: 1 });
  });

  it("counts empty lines but ignores a final newline when creating and deleting files", () => {
    for (const text of ["\n\n", "a\r\n\r\n", "a\nb"]) {
      expect(countLineChanges("", text)).toEqual({ added: 2, removed: 0 });
      expect(countLineChanges(text, "")).toEqual({ added: 0, removed: 2 });
    }
  });

  it("counts every line of new content as added", () => {
    expect(countLineChanges("", "a\nb\nc\n")).toEqual({ added: 3, removed: 0 });
  });

  it("counts replaced lines on both sides", () => {
    expect(countLineChanges("a\nb\nc", "a\nB\nc\nd")).toEqual({ added: 2, removed: 1 });
  });

  it("treats a moved line as unchanged", () => {
    expect(countLineChanges("a\nb\nc", "c\na\nb")).toEqual({ added: 0, removed: 0 });
  });

  it("matches repeated lines one for one", () => {
    expect(countLineChanges("x\nx\nx", "x")).toEqual({ added: 0, removed: 2 });
  });

  it("ignores Windows line endings and a trailing newline", () => {
    expect(countLineChanges("a\r\nb\r\n", "a\nb")).toEqual({ added: 0, removed: 0 });
  });
});
