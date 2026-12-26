import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import type { CommandOutputSession } from "../../../utils/task-event-derived";
import { groupCommandsByInsertIndex } from "../command-placement";

const event = (id: string, timestamp: number) => ({ id, timestamp }) as TaskEvent;
const session = (id: string, startTimestamp: number) =>
  ({ id, startTimestamp }) as CommandOutputSession;
const place = (events: TaskEvent[], sessions: CommandOutputSession[], skipped: string[] = []) =>
  Object.fromEntries(
    [...groupCommandsByInsertIndex(events, sessions, new Set(skipped))].map(([index, group]) => [
      index,
      group.map(({ id }) => id),
    ]),
  );

describe("groupCommandsByInsertIndex", () => {
  const events = [event("a", 10), event("b", 20), event("c", 20), event("d", 30)];

  it("hangs a command on the last event at or before its start", () => {
    const sessions = [session("w", 5), session("x", 10), session("y", 25), session("z", 99)];
    expect(place(events, sessions)).toEqual({ "-1": ["w"], 0: ["x"], 2: ["y"], 3: ["z"] });
  });

  it("passes over events that have no place of their own", () => {
    expect(place(events, [session("x", 25), session("y", 40)], ["c", "d"])).toEqual({
      1: ["x", "y"],
    });
  });

  it("does not hang a command on the player of a new video, which moves below the answer", () => {
    const player = { ...event("video", 25), payload: { generatedBy: "media_preview" } };
    expect(place([events[0], player as TaskEvent], [session("x", 28)])).toEqual({ 0: ["x"] });
  });

  it("finds the last fitting event also when the events are not in order of time", () => {
    const mixed = [event("a", 10), event("b", 40), event("c", 20), event("d", 35)];
    expect(place(mixed, [session("x", 25), session("y", 36), session("z", 12)])).toEqual({
      0: ["z"],
      2: ["x"],
      3: ["y"],
    });
  });
});
