import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ApprovalDraftPresentation } from "../../../../../shared/approval-draft-presentation";
import { describeFileChanges } from "../file-change-view";
import { FileChangePreview } from "../FileChangePreview";

const target = "/w/src/a.ts";
const sha256 = "a".repeat(64);
const edit = (before: string | undefined, after: string) => ({
  path: "src/a.ts",
  target,
  ...(before === undefined ? {} : { before }),
  after,
});
const present: ApprovalDraftPresentation = {
  state: "bound",
  files: [{ reference: target, status: "present", sha256, size: 9 }],
};
const missing: ApprovalDraftPresentation = {
  state: "bound",
  files: [{ reference: target, status: "missing" }],
};
const copy = (text: string, more = {}) => [
  { reference: target, sha256, text, truncated: false, ...more },
];

describe("describeFileChanges", () => {
  it("shows an edit as removed and added lines", () => {
    const [view] = describeFileChanges([edit("a\nb\nc", "a\nB\nc")], undefined, [])!;
    expect(view.size).toBe("+1 −1");
    expect(view.rows.map((row) => row.kind)).toEqual(["context", "removed", "added", "context"]);
    expect(view.notes).toEqual([]);
  });

  it("compares a whole file with the copy captured for the request", () => {
    const after = "a\nB\nc\n";
    expect(describeFileChanges([edit(undefined, after)], present, copy("a\nb\nc\n"))![0].size).toBe(
      "+1 −1",
    );
    expect(describeFileChanges([edit(undefined, after)], missing, [])![0].size).toBe(
      "New file · 3 lines",
    );
  });

  it("says so when the file it replaces can't be compared", () => {
    const unread = "Replaces the whole file. What is in it now can't be shown here.";
    for (const previews of [
      [],
      copy("a", { truncated: true }),
      copy("a", { sha256: "b".repeat(64) }),
    ]) {
      const [view] = describeFileChanges([edit(undefined, "x\ny\n")], present, previews)!;
      expect(view).toMatchObject({ size: "2 lines", notes: [unread] });
    }
    // Until the captured file has arrived it is unknown, and nothing is claimed about it.
    expect(describeFileChanges([edit(undefined, "x\n")], undefined, [])![0]).toMatchObject({
      size: "1 line",
      notes: [],
    });
  });

  it("names a difference the lines don't show", () => {
    const notes = (before: string, after: string) =>
      describeFileChanges([edit(before, after)], undefined, [])?.[0].notes;
    expect(notes("a\r\nb\r\n", "a\nb\n")).toEqual(["The line endings change too."]);
    expect(notes("a\n", "a")).toEqual(["Removes the line break at the end."]);
    expect(
      describeFileChanges([{ ...edit("a", "b"), everyMatch: true }], undefined, [])![0].notes,
    ).toEqual(["Every match in the file is replaced."]);
  });
});

describe("FileChangePreview", () => {
  const draw = (files: Parameters<typeof describeFileChanges>[0], asked = "Allow it?") =>
    renderToStaticMarkup(
      <FileChangePreview
        files={describeFileChanges(files, undefined, [])!}
        text="copy"
        asked={asked}
      />,
    );

  it("folds a long change and says how long it is", () => {
    const html = draw([
      edit(undefined, Array.from({ length: 40 }, (_, i) => `line-${i}`).join("\n")),
    ]);
    expect(html).toContain("Show all 40 lines");
    expect(html).toContain("line-11");
    expect(html).not.toContain("line-12");
    expect(draw([edit(undefined, "a\nb")])).not.toContain("Show all");
  });

  it("names each of several files, also when the change is folded", () => {
    const long = Array.from({ length: 20 }, (_, i) => `line-${i}`).join("\n");
    const html = draw([
      edit(undefined, long),
      { path: "src/b.ts", target: "/w/src/b.ts", before: "x", after: "y" },
    ]);
    expect(html).toContain("src/a.ts");
    expect(html).toContain("src/b.ts");
  });

  it("names the file unless the title does", () => {
    const files = [edit("a", "b")];
    expect(draw(files, "OpenCode wants to change src/a.ts.")).not.toContain("file-change-head");
    expect(draw(files, "Allow CoWork OS to write a file?")).toContain("src/a.ts");
    // Another file whose name only ends the same way is not this one.
    expect(draw(files, "OpenCode wants to change lib/src/a.ts.")).toContain("file-change-head");
  });

  it("shows markup as text", () => {
    expect(draw([edit("<b>", "<img src=x>")])).not.toContain("<img");
  });
});
