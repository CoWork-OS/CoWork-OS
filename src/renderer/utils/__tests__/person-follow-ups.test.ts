import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { deriveSharedTaskEventUiState } from "../task-event-derived";
import { normalizeEventsForTimelineUi } from "../timeline-projection";

const event = (
  id: string,
  timestamp: number,
  type: string,
  payload: Record<string, unknown> = {},
): TaskEvent =>
  ({ id, taskId: "task", timestamp, type, payload, schemaVersion: 2 }) as unknown as TaskEvent;

const sent = (id: string, at: number, receipt: Record<string, unknown> = {}) =>
  event(id, at, "user_message", {
    message: id,
    messageId: id,
    deliveryMode: "follow_up",
    deliveryStatus: "accepted",
    queuedAt: at,
    acceptedAt: at,
    ...receipt,
  });
const said = (id: string, at: number) => event(id, at, "assistant_message", { message: id });
const order = (events: TaskEvent[]) => normalizeEventsForTimelineUi(events).map(({ id }) => id);

describe("the person's messages sent while the agent works", () => {
  it("stand where the agent read them, in the order sent", () => {
    const events = [
      event("ask", 1, "user_message", { message: "ask" }),
      sent("later", 10, { startedAt: 50 }),
      sent("first", 11, { startedAt: 30 }),
      sent("second", 12, { startedAt: 30 }),
      said("working", 20),
      said("changed", 40),
      said("done", 60),
    ];
    expect(order(events)).toEqual([
      "ask",
      "working",
      "first",
      "second",
      "changed",
      "later",
      "done",
    ]);
    const later = normalizeEventsForTimelineUi(events).find(({ id }) => id === "later");
    expect(later?.timestamp).toBe(50);
    expect(events[1].timestamp).toBe(10);
  });

  it("stand below the answer of the run they waited for, which ends as they are taken up", () => {
    const waited = sent("next", 10, { startedAt: 30, providerDispatchStartedAt: 50 });
    expect(order([waited, said("first answer", 31), said("its answer", 60)])).toEqual([
      "first answer",
      "next",
      "its answer",
    ]);
  });

  it("use the time another program reported", () => {
    expect(
      order([sent("note", 10, { providerDispatchStartedAt: 30 }), said("a", 20), said("b", 40)]),
    ).toEqual(["a", "note", "b"]);
  });

  it("stay where they were sent while unread, and when nothing says when they were read", () => {
    const answer = said("answer", 40);
    expect(order([sent("waiting", 10, { deliveryStatus: "queued" }), answer])).toEqual([
      "waiting",
      "answer",
    ]);
    expect(order([sent("old", 10), answer])).toEqual(["old", "answer"]);
  });

  it("leaves messages from another agent where they arrived", () => {
    const handoff = sent("handoff", 10, { startedAt: 50, messageSource: "agent" });
    expect(order([handoff, said("answer", 40)])).toEqual(["handoff", "answer"]);
  });

  it.each([false, true])("have no rows repeating them (verbose: %s)", (verboseSteps) => {
    const { baseTimelineItems } = deriveSharedTaskEventUiState({
      rawEvents: [
        event("ask", 1, "user_message", { message: "ask" }),
        event("mine-queued", 10, "agent_follow_up_scheduled", { deliveryMode: "follow_up" }),
        sent("mine", 10, { startedAt: 30 }),
        event("theirs-queued", 11, "agent_follow_up_scheduled", {
          deliveryMode: "message",
          senderTaskId: "other",
        }),
        event("mine-started", 30, "agent_follow_up_started", { deliveryMode: "follow_up" }),
        said("done", 40),
      ],
      task: null,
      workspace: null,
      verboseSteps,
      projectionMode: "live",
    } as unknown as Parameters<typeof deriveSharedTaskEventUiState>[0]);
    const ids = baseTimelineItems.flatMap((item) =>
      item.kind === "event" ? [item.event.id] : item.events.map(({ id }) => id),
    );
    expect(ids.filter((id) => id !== "theirs-queued")).toEqual(["ask", "mine", "done"]);
    // The detailed view has always left these out.
    expect(ids.includes("theirs-queued")).toBe(!verboseSteps);
  });
});
