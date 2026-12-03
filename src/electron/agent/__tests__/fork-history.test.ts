import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { findUndeliveredFollowUpIds, withoutPendingFollowUps } from "../fork-history";

const receipt = (messageId: string, deliveryStatus: string, deliveryMode = "follow_up") =>
  ({
    id: `${messageId}-${deliveryStatus}`,
    taskId: "t",
    timestamp: 0,
    type: "user_message",
    payload: { messageId, message: "hi", deliveryMode, deliveryStatus },
  }) as unknown as TaskEvent;

const typeOf = (event: TaskEvent) => event.type;

describe("findUndeliveredFollowUpIds", () => {
  it("lists follow-ups whose latest receipt is still waiting", () => {
    const events = [
      receipt("a", "queued"),
      receipt("a", "delivered"),
      receipt("b", "queued"),
      receipt("c", "started"),
      receipt("d", "failed"),
    ];
    expect([...findUndeliveredFollowUpIds(events, typeOf)].sort()).toEqual(["b", "c"]);
  });

  it("ignores user messages that are not queued deliveries", () => {
    const initial = {
      id: "p",
      taskId: "t",
      timestamp: 0,
      type: "user_message",
      payload: { messageId: "p", message: "start" },
    } as unknown as TaskEvent;
    expect(findUndeliveredFollowUpIds([initial], typeOf).size).toBe(0);
  });
});

describe("withoutPendingFollowUps", () => {
  it("empties the snapshot's waiting follow-ups and keeps the rest of its queues", () => {
    expect(
      withoutPendingFollowUps({
        queues: { pendingFollowUps: [{ message: "x" }], consumedFollowUpMessageIds: ["y"] },
      }),
    ).toEqual({ queues: { pendingFollowUps: [], consumedFollowUpMessageIds: ["y"] } });
  });

  it("changes nothing in a snapshot without queues", () => {
    expect(withoutPendingFollowUps({ version: 2 })).toEqual({});
  });
});
