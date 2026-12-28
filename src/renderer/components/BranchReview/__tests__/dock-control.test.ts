import { describe, expect, it } from "vitest";
import { fileReference } from "../FileReferenceButton";
import { isDiffShortcut } from "../dock-controls";

describe("session changes beside a draft", () => {
  const keys = {
    key: "D",
    metaKey: true,
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    repeat: false,
  };
  const source = { path: "lib/transform.ts", pending: false };
  const revision = "0123abcddead";
  const head = "ffeeddcc1111";
  it("only responds to the explicit, non-repeating keyboard shortcut", () => {
    expect(isDiffShortcut(keys)).toBe(true);
    expect(isDiffShortcut({ ...keys, key: "d", ctrlKey: true, metaKey: false })).toBe(true);
    for (const delta of [
      { shiftKey: false },
      { metaKey: false },
      { repeat: true },
      { altKey: true },
      { key: "Tab" },
    ]) {
      expect(isDiffShortcut({ ...keys, ...delta })).toBe(false);
    }
  });
  it("distinguishes selected lines, a removed line and historical or pending changes", () => {
    expect(
      fileReference({ ...source, lines: { start: 3, end: 6, removed: false } }, head, revision),
    ).toBe('"lib/transform.ts":3-6 (branch at ffeeddcc)');
    expect(
      fileReference(
        { ...source, lines: { start: 7, end: 7, removed: true }, checkpoint: "bbbbccccdddd" },
        head,
        revision,
      ),
    ).toBe('"lib/transform.ts" before removal:7 (commit bbbbcccc)');
    expect(fileReference({ ...source, pending: true }, head, revision)).toBe(
      '"lib/transform.ts" (pending 0123abcd on ffeeddcc)',
    );
  });
  it("quotes filenames and does not add their contents", () => {
    const text = fileReference({ ...source, path: 'one\n"two"' }, head, revision);
    expect(text.split("\n")).toHaveLength(1);
    expect(text).toContain(JSON.stringify('one\n"two"'));
  });
});
