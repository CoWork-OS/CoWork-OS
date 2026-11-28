import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import { buildSessionFindTargets, getTaskFeedRowFindText } from "../session-find-targets";
import type { TaskFeedRow } from "../task-feed-logic";

function eventRow(key: string, type: string, payload: Record<string, unknown>): TaskFeedRow {
  const event = { id: key, taskId: "t1", type, timestamp: 1, payload } as unknown as TaskEvent;
  return {
    kind: "timeline",
    key,
    estimatedHeight: 40,
    timelineIndex: 0,
    item: { kind: "event", event, eventIndex: 0, timestamp: 1 },
    revision: "1",
    visiblePerfEventId: null,
  };
}

describe("session find targets", () => {
  it("searches your messages and the replies, not steps or internal notes", () => {
    expect(
      getTaskFeedRowFindText(eventRow("u", "user_message", { message: "Find the plan" })),
    ).toBe("Find the plan");
    expect(
      getTaskFeedRowFindText(eventRow("a", "assistant_message", { message: "Here it is." })),
    ).toBe("Here it is.");
    expect(
      getTaskFeedRowFindText(
        eventRow("i", "assistant_message", { message: "internal", internal: true }),
      ),
    ).toBe("");
    expect(getTaskFeedRowFindText(eventRow("t", "tool_call", { tool: "grep" }))).toBe("");
  });

  it("puts the opening prompt first and skips rows with no text", () => {
    const targets = buildSessionFindTargets(
      [
        eventRow("u", "user_message", { message: "Follow-up" }),
        eventRow("t", "tool_call", { tool: "grep" }),
        eventRow("a", "assistant_message", { message: "Done" }),
      ],
      "  Opening prompt  ",
    );
    expect(targets.map((target) => target.key)).toEqual(["initial-prompt", "u", "a"]);
    expect(targets[0].text).toBe("Opening prompt");
    expect(buildSessionFindTargets([], undefined)).toEqual([]);
  });
});
