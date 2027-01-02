import { describe, expect, it } from "vitest";
import { buildHeatmap } from "../UsageInsightsOverview";

const key = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;

/** One row a day from January 1, 2026, like the report; tokens by day number. */
function rows(days: number, tokens: (day: number) => number) {
  return Array.from({ length: days }, (_, day) => ({
    dateKey: key(new Date(2026, 0, 1 + day)),
    llmCalls: tokens(day) > 0 ? 1 : 0,
    cost: 0,
    inputTokens: tokens(day),
    outputTokens: 0,
    cachedTokens: 0,
  }));
}

const levels = (data: ReturnType<typeof rows>, mode: "daily" | "weekly" | "cumulative") => {
  const known = new Set(data.map((row) => row.dateKey));
  return buildHeatmap(data, mode)
    .weeks.flat()
    .filter((cell) => known.has(cell.dateKey))
    .map((cell) => cell.intensity);
};

describe("token activity map", () => {
  it("keeps every day before the first use empty", () => {
    for (const mode of ["daily", "weekly", "cumulative"] as const) {
      const shades = levels(
        rows(100, (day) => (day >= 60 ? 100 : 0)),
        mode,
      );
      expect(new Set(shades.slice(0, 60))).toEqual(new Set([0]));
      expect(shades[60]).toBeGreaterThan(0);
    }
  });

  it("shows cumulative growth from the first day, also after a very busy start", () => {
    const shades = levels(
      rows(50, (day) => (day === 10 ? 1_000_000 : day > 10 ? 1_000 : 0)),
      "cumulative",
    );
    expect(shades[10]).toBe(1);
    expect(shades.at(-1)).toBe(4);
    expect(new Set(shades.slice(10))).toEqual(new Set([1, 2, 3, 4]));
  });

  it("still compares daily use with the busiest day", () => {
    const shades = levels(
      rows(4, (day) => [10, 30, 60, 100][day]),
      "daily",
    );
    expect(shades).toEqual([1, 2, 3, 4]);
  });
});
