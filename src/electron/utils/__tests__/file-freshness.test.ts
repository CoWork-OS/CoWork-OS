import { describe, expect, it } from "vitest";
import { FILE_MTIME_SKEW_MS, modifiedSince } from "../file-freshness";

describe("modifiedSince", () => {
  const since = 1_765_800_000_000;

  it("accepts a write stamped at or after the reading", () => {
    expect(modifiedSince(since, since)).toBe(true);
    expect(modifiedSince(since + 0.4, since)).toBe(true);
    expect(modifiedSince(since + 5_000, since)).toBe(true);
  });

  it("accepts a write the coarse file clock stamped up to the allowance earlier", () => {
    expect(modifiedSince(since - 0.6, since)).toBe(true);
    expect(modifiedSince(since - 10, since)).toBe(true);
    expect(modifiedSince(since - FILE_MTIME_SKEW_MS, since)).toBe(true);
  });

  it("rejects a file older than the allowance and a missing mtime", () => {
    expect(modifiedSince(since - FILE_MTIME_SKEW_MS - 1, since)).toBe(false);
    expect(modifiedSince(since - 150, since)).toBe(false);
    expect(modifiedSince(since - 3_600_000, since)).toBe(false);
    expect(modifiedSince(undefined, since)).toBe(false);
    expect(modifiedSince(Number.NaN, since)).toBe(false);
  });
});
