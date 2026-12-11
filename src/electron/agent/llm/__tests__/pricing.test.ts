import { describe, expect, it } from "vitest";

import { calculateCost, getCacheTokenAccounting, getModelPricing } from "../pricing";

describe("Astra pricing", () => {
  it("exposes the documented standard and cache rates", () => {
    expect(getModelPricing("gpt-6-astra")).toMatchObject({
      inputPer1M: 10,
      outputPer1M: 50,
      cachedInputPer1M: 1,
      cacheWritePer1M: 12.5,
    });
  });

  it("prices Astra 6.3 gateway cache reads and writes at both context tiers", () => {
    const model = "openai/gpt-6.3-astra";
    expect(getCacheTokenAccounting("vercel-ai-gateway", model)).toBe("inclusive");
    expect(calculateCost(model, 272_000, 0, 100_000, 100_000)).toBeCloseTo(
      0.072 * 8 + 0.1 * 0.4 + 0.1 * 10,
      8,
    );
    expect(calculateCost(model, 272_001, 0, 100_000, 100_000)).toBeCloseTo(
      0.072001 * 16 + 0.1 * 0.8 + 0.1 * 20,
      8,
    );
  });

  it("charges cached reads and writes separately from regular input", () => {
    expect(calculateCost("gpt-6-astra", 15_000, 12, 12_000, 3_000)).toBeCloseTo(
      (12_000 / 1_000_000) * 1 + (3_000 / 1_000_000) * 12.5 + (12 / 1_000_000) * 50,
      10,
    );
  });

  it("applies Astra long-context multipliers above 272K input tokens", () => {
    expect(calculateCost("openai/gpt-6-astra", 300_000, 100_000)).toBeCloseTo(
      0.3 * 10 * 2 + 0.1 * 50 * 1.5,
      8,
    );
  });

  it("treats Anthropic and Bedrock cache counters as disjoint from regular input", () => {
    const cost = calculateCost("claude-sonnet-4-5", 100, 0, 50, 50, "disjoint");

    expect(cost).toBeCloseTo(
      // Cache writes use the catalogue's 5-minute rate (1.25x input).
      (100 / 1_000_000) * 3 + (50 / 1_000_000) * 0.3 + (50 / 1_000_000) * 3.75,
      10,
    );
    expect(getCacheTokenAccounting("anthropic", "claude-sonnet-4-5")).toBe("disjoint");
    expect(getCacheTokenAccounting("bedrock", "anthropic.claude-sonnet-4-5")).toBe("disjoint");
    expect(getCacheTokenAccounting("qwen-portal", "qwen3-coder")).toBe("disjoint");
    expect(getCacheTokenAccounting("openai", "gpt-5.6-sol")).toBe("inclusive");
  });
});

describe("GPT-6 Sol and Luna pricing", () => {
  it.each([
    ["gpt-6.1-sol", 2, 10, 0.1, 2.5],
    ["gpt-6.1-terra", 1, 5, 0.05, 1.25],
    ["gpt-6-sol", 2, 10, 0.2, 2.5],
    ["gpt-6-luna", 0.1, 0.5, 0.01, 0.125],
  ] as const)(
    "prices %s at published rates and applies the long-context multiplier",
    (model, input, output, cached, write) => {
      expect(getModelPricing(model)).toMatchObject({
        inputPer1M: input,
        outputPer1M: output,
        cachedInputPer1M: cached,
        cacheWritePer1M: write,
      });
      expect(calculateCost(model, 300_000, 100_000)).toBeCloseTo(
        0.3 * input * 2 + 0.1 * output * 1.5,
        8,
      );
    },
  );
});

describe("legacy OpenAI model pricing", () => {
  it.each([
    ["gpt-4", 30, 60, undefined],
    ["gpt-3.5-turbo", 0.5, 1.5, undefined],
    ["o1", 15, 60, 7.5],
    ["o1-pro", 150, 600, undefined],
    ["o3-mini", 1.1, 4.4, 0.55],
    ["o4-mini", 1.1, 4.4, 0.275],
  ] as const)("keeps the published rates for saved %s selections", (id, input, output, cached) => {
    const pricing = getModelPricing(id);
    expect(pricing).toMatchObject({ inputPer1M: input, outputPer1M: output });
    expect(pricing?.cachedInputPer1M).toBe(cached);
  });
});

describe("current OpenAI prompt-cache pricing", () => {
  it("uses the published GPT-5.6 Sol standard pricing", () => {
    expect(getModelPricing("gpt-5.6-sol")).toMatchObject({
      inputPer1M: 5,
      outputPer1M: 30,
      cachedInputPer1M: 0.5,
      cacheWritePer1M: 6.25,
    });
    expect(
      calculateCost("gpt-5.6-sol", 200_000, 0, 0, 200_000, "inclusive", {
        providerType: "openai",
        cacheTtl: "5m",
      }),
    ).toBeCloseTo(1.25, 10);
  });

  it("uses the Anthropic TTL multiplier for cache writes", () => {
    expect(
      calculateCost("claude-sonnet-4-5", 0, 0, 0, 1_000_000, "disjoint", {
        providerType: "anthropic",
        cacheTtl: "5m",
      }),
    ).toBeCloseTo(3.75, 10);
    expect(
      calculateCost("claude-sonnet-4-5", 0, 0, 0, 1_000_000, "disjoint", {
        providerType: "anthropic",
        cacheTtl: "1h",
      }),
    ).toBeCloseTo(6, 10);
  });
});

describe("cost accounting guards", () => {
  it("never bills a negative cost when cache counters do not fit inside the input count", () => {
    // Disjoint counters (input excludes a large cache read) reported for a route
    // treated as inclusive used to produce a negative regular-input charge.
    const cost = calculateCost("gpt-5.4", 1_000, 100, 90_000, 0, "inclusive", {
      providerType: "openai",
    });
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeCloseTo(calculateCost("gpt-5.4", 1_000, 100, 90_000, 0, "disjoint"), 10);
  });
});
