import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveOutputTokenBudget } from "../output-token-policy";
import { calculateCost } from "../pricing";

/**
 * Fixed output demand at the executor's fallback 35 tokens/second. Prices come
 * from the local catalog. This measures a policy trade-off, not service performance.
 */
describe("continuation budget comparison", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("compares both direct and routed DeepSeek with the old routed allowance", () => {
    for (const setting of [
      "COWORK_LLM_MAX_OUTPUT_TOKENS",
      "COWORK_LLM_AGENTIC_ESCALATED_MAX_TOKENS",
      "COWORK_LOCAL_MODEL_PROFILE",
    ])
      vi.stubEnv(setting, undefined);

    const scenarios = [
      { providerType: "deepseek", modelId: "deepseek-v4-pro" },
      { providerType: "openrouter", modelId: "deepseek/deepseek-v4-pro" },
      { providerType: "openrouter", modelId: "deepseek/deepseek-v4-pro", taskMaxTokens: 48_000 },
    ];
    const results = scenarios.map((scenario) => {
      const budget = resolveOutputTokenBudget({
        ...scenario,
        messages: [],
        system: "",
        requestKind: "continuation",
        phase: "escalated",
      });
      const limit = budget.chosenBudget;
      const runs = [8_000, 20_000, 48_000].map((demand) => {
        const tokens = Math.min(demand, limit);
        return {
          demand,
          tokens,
          truncated: demand > limit,
          outputUsd: calculateCost(scenario.modelId, 0, tokens),
          projectedSeconds: Math.round(tokens / 35),
        };
      });
      const maximum = runs[runs.length - 1];
      expect(budget.estimatedCostUsd).toBeCloseTo(maximum.outputUsd, 7);
      return {
        model: scenario.modelId,
        limit,
        truncated: runs.filter((run) => run.truncated).length,
        outputUsdAtLimit: maximum.outputUsd,
        secondsAtLimit: maximum.projectedSeconds,
      };
    });
    expect(results.map(({ limit }) => limit)).toEqual([16_000, 16_000, 48_000]);
    expect(results.map(({ truncated }) => truncated)).toEqual([2, 2, 0]);
    expect(results.map(({ secondsAtLimit }) => secondsAtLimit)).toEqual([457, 457, 1371]);
    expect(results[2].outputUsdAtLimit).toBeCloseTo(3 * results[1].outputUsdAtLimit, 7);
    console.table(results);
  });
});
