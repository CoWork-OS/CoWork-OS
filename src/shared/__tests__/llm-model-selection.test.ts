import { describe, expect, it } from "vitest";

import {
  getLlmModelDefaultReasoningEffort,
  getLlmReasoningEffortOptions,
  getLlmModelReasoningEfforts,
  withLlmModelSelectionMetadata,
} from "../llm-model-selection";

describe("llm model selection metadata", () => {
  it.each([
    "openai",
    "azure",
    "openrouter",
    "opencode",
    "openai-compatible",
    "vercel-ai-gateway",
    "google-vertex",
    "github-copilot",
    "nano-gpt",
    "pi",
  ])("offers only supported GPT-6.3 Astra reasoning efforts on %s", (provider) => {
    for (const model of [
      "gpt-6.3-astra",
      "openai-codex/gpt-6.3-astra@fast",
      "openai/gpt-6.3-astra",
    ]) {
      for (const auth of ["api_key", "oauth"] as const) {
        expect(getLlmModelReasoningEfforts(provider, model, auth)).toEqual([
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
        ]);
      }
    }
  });

  it.each(["gpt-6-astra", "openai-codex/gpt-6-astra@fast", "openai/gpt-6-astra"])(
    "exposes all Astra reasoning efforts for %s",
    (model) => {
      expect(getLlmModelReasoningEfforts("openai", model, "oauth")).toEqual([
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra",
      ]);
    },
  );

  it.each(["gpt-6.1-sol", "openai/gpt-6.1-sol@fast", "openai-codex/gpt-6.1-sol"])(
    "exposes GPT-6.1 Sol reasoning capabilities for %s",
    (model) => {
      expect(getLlmModelReasoningEfforts("openai", model, "api_key")).toEqual([
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]);
      expect(getLlmModelReasoningEfforts("openai", model, "oauth")).toEqual([
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra",
      ]);
    },
  );

  it.each(["openai", "azure", "openrouter", "opencode"])(
    "exposes Terra's documented reasoning levels for %s",
    (provider) => {
      for (const model of [
        "gpt-6.1-terra",
        "openai/gpt-6.1-terra@fast",
        "openai-codex/gpt-6.1-terra",
      ]) {
        for (const auth of ["api_key", "oauth"] as const) {
          expect(getLlmModelReasoningEfforts(provider, model, auth)).toEqual(
            provider === "openai" && auth === "oauth"
              ? ["low", "medium", "high", "xhigh", "max", "ultra"]
              : ["none", "low", "medium", "high", "xhigh", "max"],
          );
        }
      }
    },
  );

  it("keeps Ultra subscription-only for Astra", () => {
    expect(getLlmModelReasoningEfforts("openai", "gpt-6-astra", "api_key")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  });

  it.each(["gpt-6-sol", "gpt-6-luna"])(
    "exposes documented direct API reasoning levels for %s",
    (model) => {
      expect(getLlmModelReasoningEfforts("openai", model, "api_key")).toEqual([
        "none",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]);
      expect(getLlmModelReasoningEfforts("azure", model)).toEqual([
        "none",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]);
    },
  );

  it("declares model-specific Intelligence controls for GPT-5.6 subscription models", () => {
    expect(getLlmModelReasoningEfforts("azure", "deployment-a")).toEqual([
      "low",
      "medium",
      "high",
      "extra_high",
    ]);
    expect(getLlmModelReasoningEfforts("openai", "gpt-5.4")).toEqual([]);
    expect(getLlmModelReasoningEfforts("openai", "gpt-5.6-sol", "oauth")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultra",
    ]);
    expect(
      getLlmModelReasoningEfforts("openai", "openai-codex/gpt-5.6-terra@fast", "oauth"),
    ).toEqual(["low", "medium", "high", "xhigh", "max", "ultra"]);
    expect(getLlmModelReasoningEfforts("openai", "gpt-5.6-luna")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(getLlmModelReasoningEfforts("xai", "grok-4-fast-reasoning")).toEqual([]);
    expect(getLlmModelReasoningEfforts("kimi", "kimi-k2-thinking")).toEqual([]);
  });

  it("adds reasoning metadata to supported provider models only", () => {
    const azureModels = withLlmModelSelectionMetadata("azure", [
      { key: "my-deployment", displayName: "My deployment", description: "Azure" },
    ]);
    const openAiModels = withLlmModelSelectionMetadata("openai", [
      { key: "gpt-5.6-sol", displayName: "GPT-5.6 Sol", description: "OpenAI" },
    ]);

    expect(azureModels[0].reasoningEfforts).toEqual(["low", "medium", "high", "extra_high"]);
    expect(openAiModels[0].reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
});

describe("Anthropic model effort selection", () => {
  it("exposes the effort levels each Anthropic model accepts", () => {
    expect(getLlmModelReasoningEfforts("anthropic", "opus-4-6")).toEqual([
      "none",
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(getLlmModelReasoningEfforts("anthropic", "claude-opus-4-8")).toEqual([
      "none",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(getLlmModelReasoningEfforts("anthropic", "claude-opus-5-5")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(getLlmModelReasoningEfforts("azure-anthropic", "claude-sonnet-4-6")).toEqual([
      "none",
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(getLlmModelReasoningEfforts("azure-anthropic", "my-deployment")).toEqual([]);
    // Bedrock does not send thinking parameters yet.
    expect(getLlmModelReasoningEfforts("bedrock", "anthropic.claude-opus-4-6")).toEqual([]);
  });

  it("preselects each model's API default effort", () => {
    expect(getLlmModelDefaultReasoningEffort("anthropic", "claude-opus-5-5")).toBe("medium");
    expect(getLlmModelDefaultReasoningEffort("anthropic", "opus-4-6")).toBe("high");
    expect(getLlmModelDefaultReasoningEffort("anthropic", "haiku-4-5")).toBe("none");
    expect(getLlmModelDefaultReasoningEffort("openai", "gpt-6-sol")).toBeUndefined();
  });

  it("attaches Anthropic effort metadata to the model list", () => {
    const models = withLlmModelSelectionMetadata("anthropic", [
      { key: "opus-4-6", displayName: "Opus 4.6", description: "Anthropic" },
      { key: "sonnet-3-5", displayName: "Sonnet 3.5", description: "Anthropic" },
    ]);
    expect(models[0].reasoningEfforts).toEqual(["none", "low", "medium", "high", "max"]);
    expect(models[1].reasoningEfforts).toBeUndefined();
  });
});

describe("reasoning effort display labels", () => {
  it("uses Light only for OpenAI ChatGPT subscription access", () => {
    expect(getLlmReasoningEffortOptions("openai", "oauth").map((option) => option.label)).toEqual([
      "Light",
      "Medium",
      "High",
      "Extra High",
      "Max",
      "Ultra",
      "Extra High",
    ]);
    for (const [provider, auth] of [
      ["openai", "api_key"],
      ["openai", undefined],
      ["azure", "oauth"],
    ] as const) {
      expect(getLlmReasoningEffortOptions(provider, auth)[0]).toEqual({
        value: "low",
        label: "Low",
      });
    }
  });

  it("filters display options to the selected model capabilities", () => {
    expect(getLlmReasoningEffortOptions("openai", "oauth", ["low", "high", "ultra"])).toEqual([
      { value: "low", label: "Light" },
      { value: "high", label: "High" },
      { value: "ultra", label: "Ultra" },
    ]);
    expect(getLlmReasoningEffortOptions("azure", undefined, ["extra_high"])).toEqual([
      { value: "extra_high", label: "Extra High" },
    ]);
  });
});
