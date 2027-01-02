import { describe, expect, it } from "vitest";

import {
  formatUsageCost,
  formatUsageCount,
  formatUsageTokens,
  pickBookComparison,
  taskSuccessRate,
  usageLineValue,
} from "../usageInsightsFormatting";

describe("formatUsageCount", () => {
  it("renders counts with a multiplication sign instead of the escaped token text", () => {
    expect(formatUsageCount(22)).toBe("22×");
    expect(formatUsageCount(22)).not.toContain("\\u00D7");
  });
});

describe("taskSuccessRate", () => {
  it("has no rate while no task has finished", () => {
    expect(taskSuccessRate({ completed: 0, failed: 0, cancelled: 0 })).toBeNull();
  });

  it("compares the completed tasks with all that finished", () => {
    expect(taskSuccessRate({ completed: 2, failed: 1, cancelled: 0 })).toBe(67);
    expect(taskSuccessRate({ completed: 1, failed: 0, cancelled: 1 })).toBe(50);
    expect(taskSuccessRate({ completed: 0, failed: 1, cancelled: 0 })).toBe(0);
  });
});

describe("formatUsageCost and formatUsageTokens", () => {
  it("shows cents, then more digits only for small amounts", () => {
    expect(formatUsageCost(0)).toBe("$0");
    expect(formatUsageCost(12.345)).toBe("$12.35");
    expect(formatUsageCost(0.4)).toBe("$0.40");
    expect(formatUsageCost(0.005)).toBe("$0.005");
    expect(formatUsageCost(0.00012)).toBe("$0.0001");
    expect(formatUsageCost(12_345.6)).toBe("$12,346");
  });

  it("shortens token counts", () => {
    expect(formatUsageTokens(950)).toBe("950");
    expect(formatUsageTokens(10_500)).toBe("10.5K");
    expect(formatUsageTokens(2_400_000)).toBe("2.4M");
    expect(formatUsageTokens(7_370_000_000)).toBe("7.4B");
  });
});

describe("pickBookComparison", () => {
  it("returns nothing before any tokens are used", () => {
    expect(pickBookComparison(0)).toBeNull();
  });

  it("describes a multiple above one as a times comparison", () => {
    expect(pickBookComparison(1_350_000)).toBe("You've used ~5.0× as many tokens as Moby-Dick.");
    expect(pickBookComparison(100_000_000)).toBe(
      "You've used ~71× as many tokens as the Harry Potter series.",
    );
  });

  it("says about as many when the multiple rounds to one", () => {
    expect(pickBookComparison(270_000)).toBe("You've used about as many tokens as Moby-Dick.");
  });

  it("describes a multiple below one as a share instead of 'more'", () => {
    expect(pickBookComparison(54_000)).toBe("You've used about 20% as many tokens as Moby-Dick.");
    expect(pickBookComparison(13_500)).toBe("You've used about 5% as many tokens as Moby-Dick.");
    expect(pickBookComparison(1_000)).toBe("You've used under 1% as many tokens as Moby-Dick.");
    expect(pickBookComparison(54_000)).not.toContain("more tokens than");
  });
});

describe("work unit trend", () => {
  const day = { costPerAwu: 2, tokensPerAwu: 750 };
  it("leaves unverified and legacy days blank on the verified-cost line", () => {
    expect(usageLineValue({ ...day, costPerVerifiedAwu: null }, "cost")).toBeNull();
    expect(usageLineValue(day, "cost")).toBeNull();
  });

  it("preserves verified costs, including zero, and keeps tokens per completed unit", () => {
    expect(usageLineValue({ ...day, costPerVerifiedAwu: 0 }, "cost")).toBe(0);
    expect(usageLineValue({ ...day, costPerVerifiedAwu: 5 }, "cost")).toBe(5);
    expect(usageLineValue(day, "tokens")).toBe(750);
  });
});
