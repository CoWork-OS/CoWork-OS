import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { FIRST_TURN_KEY, type TurnChangeSet } from "../../../shared/turn-changes";
import { DockContext } from "../BranchReview/dock-controls";
import { collectTurnOutputSummaries } from "../MainContent/turn-outputs";
import {
  TurnOutputsRow,
  describeUndoBlock,
  describeUndoLimit,
  summarizeLineChanges,
} from "../MainContent/TurnOutputsRow";

vi.mock("../FileActionMenu", () => ({
  useFileActionMenu: () => ({ openFileActionMenu: () => {}, menu: null }),
}));

const event = (id: string, type: string, payload: Record<string, unknown> = {}): TaskEvent =>
  ({ id, taskId: "t", timestamp: 0, type, payload }) as TaskEvent;

const changeSet = (overrides: Partial<TurnChangeSet> = {}): TurnChangeSet => ({
  turnKey: "msg-1",
  canUndo: true,
  files: [
    { path: "/w/a.ts", displayPath: "a.ts", kind: "modified", added: 3, removed: 1 },
    { path: "/w/b.md", displayPath: "b.md", kind: "created", added: 2, removed: 0 },
  ],
  ...overrides,
});

describe("turn change keys", () => {
  it("keys the first turn as the first turn and later turns by their user message", () => {
    const summaries = collectTurnOutputSummaries(
      [
        event("start", "log"),
        event("w1", "file_created", { path: "a.md" }),
        event("msg-2", "user_message", { message: "more" }),
        event("w2", "file_modified", { path: "a.md" }),
      ],
      { isTaskWorking: false },
    );
    expect(summaries.map((summary) => summary.changeKey)).toEqual([FIRST_TURN_KEY, "msg-2"]);
  });
});

describe("what a turn did besides writing files", () => {
  it("keeps a turn that only ran a command, which may have deleted files", () => {
    const [summary] = collectTurnOutputSummaries(
      [event("s1", "command_output", { type: "start", commandId: "c1" })],
      { isTaskWorking: false },
    );
    expect(summary).toMatchObject({ commandCount: 1, files: [] });
  });

  it("counts each command once and keeps a turn that only deleted files", () => {
    const [first, second] = collectTurnOutputSummaries(
      [
        event("start", "log"),
        event("s1", "command_output", { type: "start", commandId: "c1" }),
        event("o1", "command_output", { type: "stdout", commandId: "c1" }),
        event("s2", "command_output", { type: "start", commandId: "c2" }),
        event("w1", "file_created", { path: "a.md" }),
        event("msg-2", "user_message", { message: "remove it" }),
        event("d1", "file_deleted", { path: "a.md" }),
      ],
      { isTaskWorking: false },
    );
    expect(first).toMatchObject({ commandCount: 2, files: [{ path: "a.md" }] });
    expect(second).toMatchObject({ changeKey: "msg-2", commandCount: 0, files: [] });
  });

  it("says what Undo leaves as it is", () => {
    expect(describeUndoLimit(0)).toBe("Changes made by commands or other apps are not undone.");
    expect(describeUndoLimit(1)).toContain("also ran a command");
    expect(describeUndoLimit(3)).toContain("3 commands");
  });
});

describe("summarizeLineChanges and describeUndoBlock", () => {
  it("adds up line counts when there are any", () => {
    expect(summarizeLineChanges(changeSet().files)).toEqual({ added: 5, removed: 1 });
    expect(
      summarizeLineChanges([{ path: "/w/x.bin", displayPath: "x.bin", kind: "modified" }]),
    ).toBeNull();
  });

  it("names the first file in the way", () => {
    expect(describeUndoBlock(changeSet())).toBeNull();
    expect(
      describeUndoBlock(
        changeSet({
          canUndo: false,
          files: [
            {
              path: "/w/src/a.ts",
              displayPath: "src/a.ts",
              kind: "modified",
              blocked: "changed_since",
            },
            { path: "/w/b.md", displayPath: "b.md", kind: "created", blocked: "changed_since" },
          ],
        }),
      ),
    ).toBe("Can't undo: a.ts was changed after this turn (and 1 more)");
    expect(describeUndoBlock(changeSet({ undoneAt: 5, canUndo: false }))).toBe("Already undone");
  });
});

describe("TurnOutputsRow with recorded changes", () => {
  const render = (props: Partial<React.ComponentProps<typeof TurnOutputsRow>>) =>
    renderToStaticMarkup(
      React.createElement(TurnOutputsRow, {
        files: [{ path: "a.ts", action: "updated" }],
        workspacePath: "/w",
        onOpenFile: () => {},
        ...props,
      }),
    );

  it("shows line counts and Undo", () => {
    const markup = render({
      changeSet: changeSet(),
      onUndo: async () => ({ ok: true, restored: [] }),
    });
    expect(markup).toContain("+5");
    expect(markup).toContain("−1");
    expect(markup).toContain("turn-outputs-undo");
    expect(markup).toContain("Put the files this turn changed back as they were");
  });

  it("says Undone instead of offering Undo again", () => {
    const markup = render({
      changeSet: changeSet({ undoneAt: 10, canUndo: false }),
      onUndo: async () => ({ ok: true, restored: [] }),
    });
    expect(markup).toContain("Undone");
    expect(markup).not.toContain('class="turn-outputs-undo"');
  });

  it("limits Undo to journalled files when a command produced another output", () => {
    const markup = render({
      files: [
        { path: "a.ts", action: "updated" },
        { path: "delivery.csv", action: "updated" },
      ],
      changeSet: changeSet({ files: [changeSet().files[0]] }),
      onUndo: async () => ({ ok: true, restored: [] }),
    });
    expect(markup).toContain("Undo 1 file");
    expect(markup).not.toContain("turn-outputs-lines");
  });

  it("leads to the changes pane where the turn has no full review of its own", () => {
    const review = { onLoadFileDiff: vi.fn(), onRevertFile: vi.fn() };
    const row = (
      props: Partial<React.ComponentProps<typeof TurnOutputsRow>>,
      dock: React.ContextType<typeof DockContext> = {
        taskId: "t",
        visible: false,
        toggle: vi.fn(),
      },
    ) =>
      renderToStaticMarkup(
        React.createElement(
          DockContext.Provider,
          { value: dock },
          React.createElement(TurnOutputsRow, {
            files: [{ path: "a.ts", action: "updated" }],
            workspacePath: "/w",
            onOpenFile: () => {},
            changesTaskId: "t",
            ...props,
          }),
        ),
      );
    expect(row({})).toContain("See changes");
    expect(row({ changesTaskId: undefined })).not.toContain("See changes");
    expect(row({}, null)).not.toContain("See changes");
    expect(row({}, { taskId: "t", visible: true, toggle: vi.fn() })).not.toContain("See changes");
    // "Review" shows the same, unless a command made one of the files.
    expect(row({ changeSet: changeSet(), ...review })).not.toContain("See changes");
    const files = [
      { path: "a.ts", action: "updated" as const },
      { path: "made.csv", action: "created" as const },
    ];
    expect(row({ files, changeSet: changeSet(), ...review })).toContain("See changes");
  });

  it("offers Undo for a turn that only deleted files, once that is recorded", () => {
    const onUndo = async () => ({ ok: true, restored: [] });
    expect(render({ files: [], onUndo })).toBe("");
    const markup = render({
      files: [],
      changeSet: changeSet({
        files: [{ path: "/w/old.ts", displayPath: "old.ts", kind: "deleted", removed: 4 }],
      }),
      onUndo,
      onViewAll: () => {},
    });
    expect(markup).toContain("Deleted 1 file");
    expect(markup).toContain("old");
    expect(markup).toContain("turn-outputs-undo");
    // There is no file to open or to list.
    expect(markup).not.toContain("More file actions");
  });

  it("stays the plain file line without recorded changes", () => {
    const markup = render({});
    expect(markup).not.toContain("turn-outputs-undo");
    expect(markup).not.toContain("turn-outputs-lines");
  });
});
