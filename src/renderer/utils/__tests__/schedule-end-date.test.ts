import { describe, expect, it } from "vitest";
import { endOfLocalDay, formatLocalDateInput } from "../schedule-end-date";

describe("schedule end date", () => {
  it("is the last millisecond of the chosen local day", () => {
    const end = endOfLocalDay("2026-12-24") as number;
    const date = new Date(end);
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 11, 24]);
    expect([date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()]).toEqual(
      [23, 59, 59, 999],
    );
    expect(formatLocalDateInput(end)).toBe("2026-12-24");
  });

  it("is nothing for an empty or impossible date", () => {
    expect(endOfLocalDay("")).toBeNull();
    expect(endOfLocalDay("2026-02-30")).toBeNull();
    expect(endOfLocalDay("next week")).toBeNull();
  });
});
