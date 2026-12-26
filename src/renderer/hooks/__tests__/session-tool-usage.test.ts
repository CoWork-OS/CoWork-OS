import { describe, expect, it } from "vitest";
import { mergeToolUsage } from "../../../shared/task-tool-usage";
import type { TaskEvent } from "../../../shared/types";
import { eventsFrom } from "../useSessionToolUsage";

const event = (id: string, seq: number | undefined, timestamp: number) =>
  ({ id, seq, timestamp, taskId: "task", type: "tool_call", payload: {} }) as TaskEvent;

describe("session tool usage", () => {
  it("leaves out loaded events that the database counted", () => {
    const events = [event("a", 1, 10), event("b", 2, 20), event("c", 3, 30)];
    const ids = (start: Parameters<typeof eventsFrom>[1]) =>
      eventsFrom(events, start).map(({ id }) => id);
    expect(ids({ order: 2, timestamp: 20, id: "b" })).toEqual(["b", "c"]);
    // A session that was numbered after its page was read.
    expect(ids({ order: 20_000, timestamp: 20, id: "b" })).toEqual(["b", "c"]);
    expect(ids({ order: 3, timestamp: 30, id: "gone" })).toEqual(["c"]);
  });

  it("adds up the counts of both parts", () => {
    expect(
      mergeToolUsage(
        [
          { name: "run_command", count: 60, lastUsed: 5 },
          { name: "read_file", count: 2, lastUsed: 4 },
        ],
        [{ name: "run_command", count: 8, lastUsed: 9 }],
      ),
    ).toEqual([
      { name: "run_command", count: 68, lastUsed: 9 },
      { name: "read_file", count: 2, lastUsed: 4 },
    ]);
  });
});
