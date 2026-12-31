import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  getSkillDraftNotice,
  groupsByLastTimelineItem,
  placeSkillDrafts,
  skillDraftRevision,
} from "../turn-skill-drafts";

let nextId = 0;
function event(type: string, payload: Record<string, unknown> = {}, timestamp?: number): TaskEvent {
  nextId += 1;
  return {
    id: `e${nextId}`,
    taskId: "task-1",
    type,
    payload,
    timestamp: timestamp ?? nextId,
  } as TaskEvent;
}

/** How live events arrive: a timeline envelope carrying the event's own type. */
const draftEvent = (type: string, draftId: string, turnEndedAt?: number, timestamp?: number) =>
  event(
    "timeline_step_updated",
    { legacyType: type, draftId, turnEndedAt, status: "completed" },
    timestamp,
  );

const place = (events: TaskEvent[], ids: string[], isTaskWorking = false) =>
  placeSkillDrafts(events, { isTaskWorking, shown: new Set(ids) });

describe("skill draft events", () => {
  it("are read from the live envelope and the stored event", () => {
    expect(getSkillDraftNotice(draftEvent("skill_draft_created", "d", 5))).toEqual({
      draftId: "d",
      turnEndedAt: 5,
    });
    expect(getSkillDraftNotice(event("skill_draft_updated", { draftId: "d" }))).toEqual({
      draftId: "d",
    });
    expect(getSkillDraftNotice(event("skill_draft_created", {}))).toBeNull();
    expect(getSkillDraftNotice(event("assistant_message", { draftId: "d" }))).toBeNull();
  });

  it("change the revision, and other events do not", () => {
    const created = draftEvent("skill_draft_created", "d");
    const before = skillDraftRevision([event("user_message"), created]);
    expect(skillDraftRevision([event("user_message")])).toBe("");
    expect(skillDraftRevision([created, event("assistant_message")])).toBe(before);
    expect(skillDraftRevision([created, draftEvent("skill_draft_updated", "d")])).not.toBe(before);
  });
});

describe("placeSkillDrafts", () => {
  it("puts a draft under the turn it came from", () => {
    const events = [
      event("user_message", {}, 10),
      event("assistant_message", {}, 20),
      draftEvent("skill_draft_created", "a", 25, 30),
      event("user_message", {}, 40),
      event("assistant_message", {}, 50),
    ];
    expect(place(events, ["a"])).toEqual([{ draftId: "a", startIndex: 0, endIndex: 2 }]);
  });

  it("keeps it there when the next message was sent before the draft was ready", () => {
    const events = [
      event("user_message", {}, 10),
      event("assistant_message", {}, 20),
      event("user_message", {}, 30),
      draftEvent("skill_draft_created", "a", 25, 40),
    ];
    expect(place(events, ["a"], true)).toEqual([{ draftId: "a", startIndex: 0, endIndex: 1 }]);
  });

  it("waits until the turn has ended", () => {
    const events = [event("user_message"), draftEvent("skill_draft_created", "a")];
    expect(place(events, ["a"], true)).toEqual([]);
    expect(place(events, ["a"])).toHaveLength(1);
  });

  it("shows each draft once, and none that was declined or is unknown", () => {
    const events = [
      event("user_message"),
      draftEvent("skill_draft_created", "a"),
      draftEvent("skill_draft_created", "a"),
      draftEvent("skill_draft_created", "declined"),
      draftEvent("skill_draft_updated", "only-updated"),
    ];
    expect(place(events, ["a", "only-updated"]).map(({ draftId }) => draftId)).toEqual(["a"]);
    expect(place(events, [])).toEqual([]);
  });
});

describe("groupsByLastTimelineItem", () => {
  it("finds the last item with an event of the group", () => {
    const events = [event("user_message"), event("assistant_message"), event("user_message")];
    const [first, second, third] = events;
    const groups = [
      { startIndex: 0, endIndex: 1 },
      { startIndex: 2, endIndex: 2 },
      { startIndex: 0, endIndex: 1 },
    ];
    const items = [[first], [second, null], [third]];
    expect([...groupsByLastTimelineItem(groups, events, items)]).toEqual([
      [1, [0, 2]],
      [2, [1]],
    ]);
    expect(groupsByLastTimelineItem(groups, events, []).size).toBe(0);
  });
});
