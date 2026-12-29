import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { snoozeChoices, withSnooze } from "../session-snooze";

const local = (day: number, hour: number) => new Date(2027, 0, day, hour);
const ids = (now: Date) => snoozeChoices(now).map((choice) => choice.id);

describe("snooze times", () => {
  it("offers mornings and evenings by the clock on the wall", () => {
    // 6 January 2027 is a Wednesday.
    const until = Object.fromEntries(
      snoozeChoices(local(6, 10)).map((choice) => [choice.id, choice.until]),
    );
    expect(until).toEqual({
      hour: local(6, 11).getTime(),
      evening: local(6, 18).getTime(),
      tomorrow: local(7, 9).getTime(),
      monday: local(11, 9).getTime(),
    });
  });

  it("leaves out an evening that is here and a Monday that is tomorrow", () => {
    expect(ids(local(6, 17))).toEqual(["hour", "tomorrow", "monday"]);
    expect(ids(local(10, 10))).toEqual(["hour", "evening", "tomorrow"]);
    const monday = snoozeChoices(local(11, 10)).find((choice) => choice.id === "monday");
    expect(monday?.until).toBe(local(18, 9).getTime());
  });
});

describe("a snoozed session's state", () => {
  const task = (id: string) => ({ id }) as Task;
  const activityOf = withSnooze(
    ({ id }) =>
      id === "asks"
        ? { category: "needs-you", label: "Response needed" }
        : id === "works"
          ? { category: "running", label: "Running" }
          : null,
    {
      asleep: new Map(["asks", "works", "quiet"].map((id) => [id, Date.now() + 60_000])),
      back: new Set(["back"]),
    },
  );

  it("shows a request at once, and a returned session with those that need you", () => {
    expect(activityOf(task("asks"))?.label).toBe("Response needed");
    expect(activityOf(task("works"))?.label).toBe("Running");
    expect(activityOf(task("quiet"))?.category).toBeNull();
    expect(activityOf(task("back"))).toEqual({ category: "needs-you", label: "Back from snooze" });
    expect(activityOf(task("other"))).toBeNull();
  });
});
