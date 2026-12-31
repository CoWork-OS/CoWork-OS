import { describe, expect, it } from "vitest";
import { MAX_APPROVAL_PREVIEW_LENGTH } from "../../../shared/approval-draft-presentation";
import { ownFileChangePreview, readFileChanges } from "../approval-file-changes";
import { buildAssistantApprovalRequest } from "../assistant-approval";

const change = { path: "a.txt", target: "/w/a.txt", before: "one", after: "two" };

describe("readFileChanges", () => {
  it("keeps what the card can draw, and drops an empty text to replace", () => {
    expect(readFileChanges([{ ...change, everyMatch: true, extra: "x" }])).toEqual([
      { ...change, everyMatch: true },
    ]);
    expect(readFileChanges([{ ...change, before: "" }])).toEqual([
      { path: "a.txt", target: "/w/a.txt", after: "two" },
    ]);
  });

  it("gives up on all of them when one is unreadable, changes nothing or is too long", () => {
    for (const bad of [
      undefined,
      [],
      "text",
      [change, null],
      [change, { ...change, after: 1 }],
      [{ ...change, path: " " }],
      [{ ...change, after: "one" }],
      [{ ...change, after: "x".repeat(MAX_APPROVAL_PREVIEW_LENGTH) }],
    ])
      expect(readFileChanges(bad)).toBeUndefined();
  });
});

describe("the change of CoWork OS's own file tools", () => {
  const preview = (tool: string, params: unknown) => ownFileChangePreview({ tool, params });

  it("reads a whole file and an edit from the call", () => {
    expect(preview("write_file", { path: "a.txt", content: "one\ntwo" })).toEqual({
      label: "New content",
      text: "a.txt\n\none\ntwo",
      changes: [{ path: "a.txt", target: "a.txt", after: "one\ntwo" }],
    });
    expect(
      preview("edit_file", {
        file_path: "a.txt",
        old_string: "one",
        new_string: "two",
        replace_all: true,
      }),
    ).toEqual({
      label: "Change",
      text: "a.txt\n\nReplace every match\n\n- one\n+ two",
      changes: [{ path: "a.txt", target: "a.txt", before: "one", after: "two", everyMatch: true }],
    });
  });

  it("says how much of a very long text it leaves out, and draws no part of it", () => {
    const long = preview("write_file", {
      path: "a.txt",
      content: "x".repeat(MAX_APPROVAL_PREVIEW_LENGTH),
    });
    expect(long?.text).toHaveLength(MAX_APPROVAL_PREVIEW_LENGTH);
    expect(long?.omittedChars).toBe("a.txt\n\n".length);
    expect(long).not.toHaveProperty("changes");
  });

  it("has nothing to show for another tool or an incomplete call", () => {
    expect(preview("delete_file", { path: "a.txt" })).toBeUndefined();
    expect(preview("write_file", { path: "a.txt" })).toBeUndefined();
    expect(preview("edit_file", { file_path: "a.txt", new_string: "two" })).toBeUndefined();
    expect(ownFileChangePreview(undefined)).toBeUndefined();
  });

  it("reaches the approval question", () => {
    const question = (details: Record<string, unknown>) =>
      buildAssistantApprovalRequest("workspace_write", "Change a file?", details).questions[0];
    expect(
      question({ tool: "write_file", params: { path: "a.txt", content: "one" } }).preview?.changes,
    ).toEqual([{ path: "a.txt", target: "a.txt", after: "one" }]);
    // A tool that prepared its own preview keeps it.
    expect(
      question({
        tool: "write_file",
        params: { path: "a.txt", content: "one" },
        approvalPreview: { label: "Change", text: "a.txt", changes: [change] },
      }).preview,
    ).toMatchObject({ label: "Change", changes: [change] });
  });
});
