import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { messageRerunBlock } from "../../../../shared/message-rerun";
import type { TurnChangeSet } from "../../../../shared/turn-changes";
import type { Task, TaskEvent } from "../../../../shared/types";
import {
  endMessageEdit,
  startMessageEdit,
  updateMessageEdit,
} from "../../../state/message-edit-store";
import {
  describeKeptFiles,
  describeRerun,
  EditableMessage,
  isEditableMessage,
  MessageEditButton,
  MessageEditingContext,
  type MessageEditing,
} from "../MessageEdit";

const editing: MessageEditing = {
  taskId: "t2",
  versions: [{ messageIds: ["m1", "m1-read"], taskIds: ["t1", "t2", "t3"] }],
  onOpen: () => undefined,
  onHoldView: () => undefined,
};
const render = (value: MessageEditing | null, messageId = "m1") =>
  renderToStaticMarkup(
    createElement(
      MessageEditingContext.Provider,
      { value },
      createElement(MessageEditButton, { messageId, text: "Add a chart" }),
      createElement(EditableMessage, { messageId, text: "Add a chart", children: "the bubble" }),
    ),
  );

describe("a sent message", () => {
  afterEach(() => endMessageEdit({ taskId: "t2", messageId: "m1" }));

  it("offers Edit only where the session can run again", () => {
    expect(render(editing)).toContain("Edit and run again");
    expect(render(null)).toBe("the bubble");
  });

  it("shows which version this is, under every id the message has", () => {
    expect(render(editing)).toContain("2 / 3");
    expect(render(editing, "m1-read")).toContain("2 / 3");
    expect(render(editing, "other")).not.toContain("Versions of this message");
  });

  it("becomes an editor that keeps its text, and one that closed takes no late answer", () => {
    startMessageEdit("t2", "m1", "Add a chart");
    updateMessageEdit({ taskId: "t2", messageId: "m1" }, { text: "Add two charts" });
    const html = render(editing);
    expect(html).toContain("Add two charts</textarea>");
    expect(html).not.toContain("the bubble");
    updateMessageEdit({ taskId: "t2", messageId: "other" }, { text: "Wrong" });
    expect(render(editing)).toContain("Add two charts</textarea>");
    endMessageEdit({ taskId: "t2", messageId: "m1" });
    updateMessageEdit({ taskId: "t2", messageId: "m1" }, { error: "Late" });
    expect(render(editing)).toContain("the bubble");
  });

  it("isn't editable while it waits, from another session, or when the app wrote it", () => {
    const event = (payload: object, taskId = "t2") =>
      ({ id: "m1", taskId, type: "user_message", payload: { message: "Hi", ...payload } }) as Any;
    expect(isEditableMessage(event({}) as TaskEvent, "t2")).toBe(true);
    expect(isEditableMessage(event({ deliveryStatus: "delivered" }), "t2")).toBe(true);
    expect(isEditableMessage(event({ deliveryStatus: "queued" }), "t2")).toBe(false);
    expect(isEditableMessage(event({}, "t9"), "t2")).toBe(false);
    expect(isEditableMessage(event({ messageSource: "agent" }), "t2")).toBe(false);
    expect(isEditableMessage(event({ surfaceOrigin: "answer" }), "t2")).toBe(false);
  });
});

describe("what running again says", () => {
  it("names the stop, the branch and what stays behind", () => {
    expect(describeRerun({ working: false, missingPictures: [] })).toEqual([
      "Runs in a new session. This one is kept.",
    ]);
    expect(
      describeRerun({ working: true, branch: { uncommittedFiles: 1 }, missingPictures: ["a.png"] }),
    ).toEqual([
      "Stops this session, then runs in a new session on a new branch, from the last commit before this message. This one is kept.",
      "1 file with uncommitted changes stays on this session's branch.",
      "Not sent again, because it is no longer on disk: a.png.",
    ]);
  });

  it("says which file keeps the others from going back", () => {
    const file = (displayPath: string, blocked?: string) =>
      ({ path: displayPath, displayPath, kind: "modified", added: 1, removed: 0, blocked }) as Any;
    const set = (...files: unknown[]) => ({ turnKey: "x", files, canUndo: false }) as TurnChangeSet;
    expect(describeKeptFiles(set(file("a.ts")))).toBeNull();
    expect(describeKeptFiles(set(file("a.ts"), file("src/b.ts", "changed_since")))).toBe(
      "2 files changed since this message stay as they are: b.ts has other changes too.",
    );
  });
});

describe("sessions whose messages can't be edited", () => {
  it("gives the reason", () => {
    const block = (task: Partial<Task>) => messageRerunBlock(task as Task);
    expect(block({ agentConfig: { modelKey: "m" } as Any })).toBeNull();
    expect(block({ source: "side_chat" })).toContain("side chat");
    expect(block({ parentTaskId: "p" })).toContain("main session");
    expect(block({ agentConfig: { liveSession: true } as Any })).toContain("live session");
    expect(block({ agentConfig: { compareGroupId: "g" } as Any })).toContain("comparison");
  });
});
