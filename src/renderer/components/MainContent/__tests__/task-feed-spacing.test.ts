import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import { getStepMessageEventIds, getTaskFeedRowSpacing } from "../task-feed-logic";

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
    expect(rows.map((row) => spacing.get(row.key))).toEqual([0, 16, 4, 16, 16, 4]);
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
