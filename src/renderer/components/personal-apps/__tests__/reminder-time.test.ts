import { describe, expect, it } from "vitest";
import { reminderDueAt } from "../PersonalAppReminders";

describe("record reminder local time", () => {
  it("converts the selected calendar date and time to the same local instant", () => {
    expect(reminderDueAt("2027-01-06", "08:21")).toBe(new Date(2027, 0, 6, 8, 21).getTime());
  });

  it.each([
    ["2027-02-29", "08:00"],
    ["2026-04-31", "09:25"],
    ["2026-04-30", "24:00"],
    ["2026-04-30", "9:25"],
    ["2026-04-30", ""],
  ])("rejects dates or times the calendar would otherwise round or default", (day, time) => {
    expect(reminderDueAt(day, time)).toBeNull();
  });
});
