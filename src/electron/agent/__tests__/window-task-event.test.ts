import { describe, expect, it } from "vitest";
import { toWindowTaskEvent } from "../window-task-event";

describe("toWindowTaskEvent", () => {
  it("leaves the conversation and the prompt out of a snapshot", () => {
    const event = {
      id: "e1",
      type: "timeline_step_updated",
      payload: {
        legacyType: "conversation_snapshot",
        conversationHistory: [{ role: "user", content: "x".repeat(50_000) }],
        promptCache: { stableSystemBlocks: [{ text: "y".repeat(50_000) }] },
        message: "z".repeat(5_000),
        checklist: { items: [{ id: "1", title: "Book the hall", status: "pending" }] },
        usageTotals: { inputTokens: 10 },
        messageCount: 1,
      },
    };
    const sent = toWindowTaskEvent(event, "conversation_snapshot");
    expect(sent).toEqual({
      id: "e1",
      type: "timeline_step_updated",
      payload: {
        legacyType: "conversation_snapshot",
        checklist: event.payload.checklist,
        usageTotals: { inputTokens: 10 },
        messageCount: 1,
      },
    });
    // Listeners in the main process share the original event.
    expect(event.payload.conversationHistory).toHaveLength(1);
  });

  it("sends every other event unchanged", () => {
    const event = { payload: { result: "x".repeat(50_000) } };
    expect(toWindowTaskEvent(event, "tool_result")).toBe(event);
  });
});
