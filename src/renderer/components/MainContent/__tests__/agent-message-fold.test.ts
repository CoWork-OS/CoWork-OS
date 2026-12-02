import { describe, expect, it } from "vitest";
import type { EventType, TaskEvent } from "../../../../shared/types";
import { foldAdjacentAgentMessageRows, summarizeAgentMessageGroup } from "../agent-message-fold";
import { getTaskFeedRowEvent, type TaskFeedRow } from "../task-feed-logic";

function makeEvent(
  id: string,
  timestamp: number,
  type: EventType,
  payload: Record<string, unknown> = {},
  taskId = "task-1",
): TaskEvent {
  return { id, taskId, timestamp, type, payload } as TaskEvent;
}

function eventRow(event: TaskEvent): TaskFeedRow {
  return {
    kind: "timeline",
    key: `event:${event.id}`,
    estimatedHeight: 84,
    timelineIndex: event.timestamp,
    item: { kind: "event", event, eventIndex: event.timestamp, timestamp: event.timestamp },
    revision: event.id,
    visiblePerfEventId: event.id,
  };
}

function foldedIds(row: TaskFeedRow): string[] | undefined {
  if (row.kind !== "timeline" || row.item.kind !== "event") return undefined;
  return row.item.foldedAgentMessages?.map((entry) => entry.event.id);
}

describe("foldAdjacentAgentMessageRows", () => {
  it("joins a run of agent messages into its first row", () => {
    const rows = [
      eventRow(makeEvent("say", 10, "assistant_message", { message: "Handing this out." })),
      eventRow(makeEvent("m1", 20, "agent_message", { recipientLabel: "Ares" })),
      eventRow(makeEvent("m2", 30, "agent_follow_up_scheduled", { recipientLabel: "Anansi" })),
      eventRow(makeEvent("m3", 40, "agent_follow_up_started", { recipientLabel: "Anansi" })),
      eventRow(makeEvent("done", 50, "assistant_message", { message: "All briefed." })),
    ];
    const folded = foldAdjacentAgentMessageRows(rows);

    expect(folded.map((row) => row.key)).toEqual(["event:say", "event:m1", "event:done"]);
    expect(foldedIds(folded[1])).toEqual(["m1", "m2", "m3"]);
    // The joined row is still the first message's row everywhere else in the feed.
    expect(getTaskFeedRowEvent(folded[1])?.id).toBe("m1");
    expect(folded[1].revision).toBe("m1+m2+m3");
    expect(folded[1].visiblePerfEventId).toBe("m3");
    // The source rows are not changed.
    expect(foldedIds(rows[1])).toBeUndefined();
  });

  it("leaves a single message, and messages split by other rows, as they are", () => {
    const rows = [
      eventRow(makeEvent("m1", 10, "agent_message", { recipientLabel: "Ares" })),
      eventRow(makeEvent("spawn", 20, "agent_spawned", {})),
      eventRow(makeEvent("m2", 30, "agent_message", { recipientLabel: "Ares" })),
    ];
    const folded = foldAdjacentAgentMessageRows(rows);
    expect(folded).toEqual(rows);
    expect(folded.every((row) => foldedIds(row) === undefined)).toBe(true);
  });

  it("does not join messages that belong to different tasks", () => {
    const rows = [
      eventRow(makeEvent("m1", 10, "agent_message", {}, "task-1")),
      eventRow(makeEvent("m2", 20, "agent_message", {}, "task-2")),
    ];
    expect(foldAdjacentAgentMessageRows(rows)).toHaveLength(2);
  });
});

describe("summarizeAgentMessageGroup", () => {
  it("counts the messages and names who they went to, once each", () => {
    const summary = summarizeAgentMessageGroup([
      makeEvent("m1", 10, "agent_message", { recipientLabel: "Ares" }),
      makeEvent("m2", 20, "agent_message", { recipientLabel: "Anansi" }),
      makeEvent("m3", 30, "agent_follow_up_scheduled", { recipientLabel: "Ares" }),
    ]);
    expect(summary.title).toBe("3 agent messages · Ares, Anansi");
    expect(summary.recipients).toEqual(["Ares", "Anansi"]);
  });

  it("shortens a long list of agents and reports undelivered messages", () => {
    const summary = summarizeAgentMessageGroup([
      makeEvent("m1", 10, "agent_message", { recipientLabel: "Ares" }),
      makeEvent("m2", 20, "agent_message", { recipientLabel: "Anansi" }),
      makeEvent("m3", 30, "agent_message", { recipientLabel: "Loki" }),
      makeEvent("m4", 40, "agent_message", { recipientLabel: "Thoth", status: "failed" }),
    ]);
    expect(summary.title).toBe("4 agent messages · Ares, Anansi, Loki +1 · 1 not delivered");
    expect(summary.failedCount).toBe(1);
  });

  it("still reads when no message names its agent", () => {
    expect(
      summarizeAgentMessageGroup([
        makeEvent("m1", 10, "agent_message"),
        makeEvent("m2", 20, "agent_message"),
      ]).title,
    ).toBe("2 agent messages");
  });
});
