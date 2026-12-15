import { describe, expect, it } from "vitest";
import { buildSessionRetentionFilters } from "../direct-run";

type Args = Parameters<typeof buildSessionRetentionFilters>[0];

function filters(overrides: Record<string, unknown>) {
  return buildSessionRetentionFilters({ command: "sessions-prune", ...overrides } as Args);
}

const DAY_MS = 24 * 60 * 60 * 1000;

describe("buildSessionRetentionFilters", () => {
  it("keeps a valid --older-than duration", () => {
    expect(filters({ olderThan: "7d" }).olderThanMs).toBe(7 * DAY_MS);
  });

  it("falls back to the 30 day window when no filter is given", () => {
    expect(filters({}).olderThanMs).toBe(30 * DAY_MS);
  });

  it.each(["7days", "0", "-1d", "abc"])(
    "rejects --older-than %s instead of dropping it",
    (value) => {
      expect(() => filters({ olderThan: value })).toThrow(/Invalid --older-than value/);
    },
  );

  it("rejects an invalid --newer-than duration", () => {
    expect(() => filters({ newerThan: "yesterday" })).toThrow(/Invalid --newer-than value/);
  });

  it.each([
    ["after", "--after"],
    ["before", "--before"],
  ])("rejects an invalid %s timestamp", (key, flag) => {
    expect(() => filters({ [key]: "not-a-date" })).toThrow(`Invalid ${flag} value`);
  });

  it("accepts valid timestamps", () => {
    const result = filters({ after: "2026-01-31", before: "2026-02-28" });
    expect(result.afterMs).toBe(Date.parse("2026-01-31"));
    expect(result.beforeMs).toBe(Date.parse("2026-02-28"));
  });

  it.each([
    ["minTokens", "--min-tokens", "10k"],
    ["maxTokens", "--max-tokens", "-1"],
    ["minCost", "--min-cost", "$1"],
    ["maxCost", "--max-cost", "abc"],
  ])("rejects an invalid %s bound instead of dropping it", (key, flag, value) => {
    expect(() => filters({ olderThan: "1d", [key]: value })).toThrow(`Invalid ${flag} value`);
  });

  it.each([
    ["maxTokens", "--max-tokens"],
    ["minCost", "--min-cost"],
    ["olderThan", "--older-than"],
    ["before", "--before"],
    ["title", "--title"],
    ["cwdFilter", "--cwd-filter"],
  ])("rejects %s given without a value instead of dropping it", (key, flag) => {
    expect(() => filters({ olderThan: "1d", [key]: "" })).toThrow(`Missing value for ${flag}.`);
    expect(() => filters({ olderThan: "1d", [key]: "  " })).toThrow(`Missing value for ${flag}.`);
  });

  it("keeps valid token and cost bounds, including 0", () => {
    const result = filters({ minTokens: "0", maxTokens: "5000", minCost: "0.25", maxCost: "2" });
    expect(result).toMatchObject({ minTokens: 0, maxTokens: 5000, minCost: 0.25, maxCost: 2 });
    expect(result.olderThanMs).toBeUndefined();
  });
});
