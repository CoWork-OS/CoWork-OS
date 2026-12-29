import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  endsWithLiveRow,
  getMidTurnReplyEventIds,
  getStepMessageEventIds,
  getFeedTailSpacing,
  getTaskFeedRowSpacing,
} from "../task-feed-logic";

type FeedRow = Parameters<typeof getTaskFeedRowSpacing>[0][number];

function event(id: string, type: string, payload: Record<string, unknown> = {}): TaskEvent {
  return { id, taskId: "task-1", timestamp: 1, type, payload } as TaskEvent;
}

function eventRow(value: TaskEvent): FeedRow {
  return { kind: "timeline", key: value.id, item: { kind: "event", event: value } } as FeedRow;
}

function blockRow(key: string): FeedRow {
  return { kind: "timeline", key, item: { kind: "action_block" } } as FeedRow;
}

describe("endsWithLiveRow", () => {
  const live = (rows: FeedRow[], waitsForCommand = true) =>
    endsWithLiveRow(rows, ({ key }) => key === "current", waitsForCommand);
  const stepRun = (isRunning: boolean, icon?: string) =>
    ({ kind: "step-run", key: "run", run: { isRunning, icon } }) as FeedRow;
  const commands = (isRunning: boolean) =>
    ({ kind: "command-outputs", key: "cmd", sessions: [{ isRunning }] }) as FeedRow;
  const file = eventRow(event("file-1", "file_created", { path: "a.txt" }));

  it("needs no extra line while the last row says what goes on", () => {
    expect(live([file, blockRow("current")])).toBe(true);
    expect(live([file, stepRun(true)])).toBe(true);
    expect(live([file, commands(true)])).toBe(true);
  });

  it("does not take a command left in the background for what goes on", () => {
    expect(live([commands(true)], false)).toBe(false);
    expect(live([stepRun(true, "command")], false)).toBe(false);
    expect(live([stepRun(true, "command")])).toBe(true);
    expect(live([stepRun(true)], false)).toBe(true);
  });

  it("leaves room for one after a file, a finished step or nothing", () => {
    expect(live([blockRow("current"), file])).toBe(false);
    expect(live([blockRow("earlier")])).toBe(false);
    expect(live([stepRun(false)])).toBe(false);
    expect(live([commands(false)])).toBe(false);
    expect(live([])).toBe(false);
  });
});

describe("getTaskFeedRowSpacing", () => {
  it("sets sections apart and keeps a run of steps together", () => {
    const rows = [
      eventRow(event("prose-1", "assistant_message", { message: "First." })),
      blockRow("block-1"),
      eventRow(event("file-1", "file_created", { path: "a.txt" })),
      eventRow(event("prose-2", "assistant_message", { message: "Second." })),
      eventRow(event("receipt", "assistant_message", { message: "You chose" })),
      blockRow("block-2"),
    ];
    const spacing = getTaskFeedRowSpacing(rows, new Map([["receipt", {}]]));
    expect(rows.map((row) => spacing.get(row.key))).toEqual([0, 2, 0, 16, 2, 0]);
  });

  it("keeps agent rows with the steps and gives images less room than a card", () => {
    const rows = [
      { kind: "turn-header", key: "header" } as FeedRow,
      blockRow("block-1"),
      { kind: "timeline", key: "agents", item: { kind: "agent-lifecycle" } } as FeedRow,
      { kind: "image-stack", key: "images" } as FeedRow,
      blockRow("block-2"),
      eventRow(event("user", "user_message", { message: "Next." })),
      eventRow(event("prose", "assistant_message", { message: "Sure." })),
    ];
    const spacing = getTaskFeedRowSpacing(rows, new Map());
    expect(rows.map((row) => spacing.get(row.key))).toEqual([0, 0, 0, 8, 8, 16, 16]);
  });

  it("leaves no space for a message with nothing to read", () => {
    const rows = [
      eventRow(event("file-1", "file_created", { path: "a.png" })),
      eventRow(event("empty", "assistant_message", { message: "" })),
      eventRow(event("file-2", "file_created", { path: "b.png" })),
    ];
    const spacing = getTaskFeedRowSpacing(rows, new Map());
    expect(rows.map((row) => spacing.get(row.key))).toEqual([0, 0, 0]);
  });
});

describe("getFeedTailSpacing", () => {
  it("leaves the space that a row of the same kind would get there", () => {
    const question = eventRow(event("user", "user_message", { message: "Next." }));
    const empty = eventRow(event("empty", "assistant_message", { message: "" }));
    expect(getFeedTailSpacing([], new Map(), "reply")).toBe(0);
    expect(getFeedTailSpacing([blockRow("block-1")], new Map(), "step")).toBe(0);
    expect(getFeedTailSpacing([blockRow("block-1"), empty], new Map(), "reply")).toBe(16);
    expect(getFeedTailSpacing([question], new Map(), "reply")).toBe(16);
    expect(getFeedTailSpacing([question], new Map(), "line")).toBe(8);
    expect(getFeedTailSpacing([blockRow("block-1")], new Map(), "line")).toBe(0);
  });
});

describe("getMidTurnReplyEventIds", () => {
  it("picks the replies that another reply follows in the same turn", () => {
    const items = [
      event("a1", "assistant_message", { message: "Looking." }),
      event("a2", "assistant_message", { message: "Done." }),
      event("empty", "assistant_message", { message: "" }),
      event("u1", "user_message", { message: "Thanks." }),
      event("a3", "assistant_message", { message: "Any time." }),
    ].map((value) => ({ kind: "event", event: value }));
    expect([...getMidTurnReplyEventIds(items)]).toEqual(["a1"]);
  });

  it("picks a reply that a stop or more work follows, before the next reply arrives", () => {
    const item = (value: TaskEvent) => ({ kind: "event", event: value });
    const reply = item(event("a1", "assistant_message", { message: "Still running." }));
    const stop = item(event("stop", "task_interrupted"));
    const resume = item(event("resume", "task_resumed", { stoppedForMs: 33_000 }));
    const file = item(event("file", "file_created", { path: "a.txt" }));
    const next = item(event("u1", "user_message", { message: "Go on." }));
    const block = { kind: "action_block" };
    const picked = (...items: Array<{ kind: string; event?: TaskEvent }>) => [
      ...getMidTurnReplyEventIds(items),
    ];
    expect(picked(reply, stop)).toEqual(["a1"]);
    expect(picked(reply, stop, resume, block)).toEqual(["a1"]);
    expect(picked(reply, file, block)).toEqual(["a1"]);
    expect(picked(reply, file)).toEqual([]);
    expect(picked(reply, next, block)).toEqual([]);
  });
});

describe("getStepMessageEventIds with answered approvals", () => {
  it("reads past folded rows and counts the receipt as a step", () => {
    const items = [
      event("prose", "assistant_message", { message: "I'll check it." }),
      event("prompt", "assistant_message", { message: "Choose below." }),
      event("answer", "assistant_message", { message: "You chose" }),
    ].map((value) => ({ kind: "event", event: value }));
    const ids = getStepMessageEventIds(items, false, {
      foldedEventIds: new Set(["prompt"]),
      receiptEventIds: new Map([["answer", {}]]),
    });
    expect([...ids]).toEqual(["prose"]);
  });
});
