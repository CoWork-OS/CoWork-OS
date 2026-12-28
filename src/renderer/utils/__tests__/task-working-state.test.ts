import { describe, expect, it } from "vitest";

import type { EventType, Task, TaskEvent } from "../../../shared/types";
import {
  isTaskActivelyWorking,
  isTurnAwaitingAnswer,
  selectLiveProjectionEvents,
} from "../task-working-state";

let seq = 0;
function event(type: string, payload: Record<string, unknown> = {}): TaskEvent {
  seq += 1;
  return {
    id: `${type}-${seq}`,
    taskId: "task-1",
    timestamp: 1_000 + seq,
    seq,
    type: type as EventType,
    payload,
    schemaVersion: 2,
  };
}

const task = (status: Task["status"]) => ({ id: "task-1", status }) as Task;

describe("isTurnAwaitingAnswer", () => {
  it("holds the turn open for a question until it is answered", () => {
    const asked = [event("user_message"), event("tool_call"), event("input_request_created")];
    expect(isTurnAwaitingAnswer(task("paused"), [...asked, event("task_paused")])).toBe(true);
    expect(isTurnAwaitingAnswer(task("paused"), [...asked, event("input_request_dismissed")])).toBe(
      false,
    );
  });

  it("holds the turn open for a pending approval", () => {
    const asked = [event("approval_requested", { approval: { id: "a", status: "pending" } })];
    expect(isTurnAwaitingAnswer(task("blocked"), asked)).toBe(true);
    expect(
      isTurnAwaitingAnswer(task("paused"), [
        ...asked,
        event("approval_denied", { approvalId: "a" }),
      ]),
    ).toBe(false);
  });

  it("ends the turn when the task only paused, stopped or finished", () => {
    expect(isTurnAwaitingAnswer(task("paused"), [event("task_paused")])).toBe(false);
    expect(isTurnAwaitingAnswer(task("cancelled"), [event("input_request_created")])).toBe(false);
  });
});

describe("isTaskActivelyWorking around an approval", () => {
  it.each(["approval_granted", "input_request_resolved"])(
    "works again from %s, before the approved step reports",
    (type) => {
      const events = [event("tool_call"), event("task_paused"), event(type)];
      expect(isTaskActivelyWorking(task("executing"), events, false)).toBe(true);
    },
  );

  it("does not stop for an approval the app gives by itself", () => {
    const events = [event("tool_call"), event("approval_requested", { autoApproved: true })];
    expect(isTaskActivelyWorking(task("executing"), events, false)).toBe(true);
  });
});

describe("selectLiveProjectionEvents", () => {
  const old = [event("task_completed")];
  const fresh = [...old, event("user_message")];
  const at = (events: TaskEvent[], status: Task["status"], taskId = "task-1") => ({
    events,
    taskId,
    status,
  });

  it("lets events lag only within one status of one task", () => {
    expect(selectLiveProjectionEvents(at(fresh, "executing"), at(old, "executing"))).toBe(old);
    expect(selectLiveProjectionEvents(at(fresh, "executing"), at(old, "completed"))).toBe(fresh);
    expect(selectLiveProjectionEvents(at(fresh, "executing"), at(old, "executing", "task-2"))).toBe(
      fresh,
    );
  });
});
