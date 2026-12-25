import { afterEach, describe, expect, it } from "vitest";
import { handleMaxTokensRecovery } from "../../executor-loop-utils";
import { ContextManager, estimateTotalTokens } from "../../context-manager";
import {
  buildReasoningExhaustedGuidance,
  classifyOutputTruncation,
  inferOutputBudgetRequestKind,
  resolveOutputTokenBudget,
  resolveOutputTokenParamName,
  withReasoningOutputHeadroom,
} from "../output-token-policy";
import { getModelPricing } from "../pricing";

describe("output-token-policy", () => {
  const envSnapshot = { ...process.env };

  afterEach(() => {
    process.env = { ...envSnapshot };
  });

  const direct = {
    providerType: "deepseek",
    modelId: "deepseek-v4-pro",
    messages: [],
    system: "",
    requestKind: "continuation",
    phase: "escalated",
  } as const;
  const routed = { ...direct, providerType: "openrouter", modelId: "deepseek/deepseek-v4-pro" };

  it("counts messages once and keeps tool-independent context overhead outside tokenizer inflation", () => {
    const manager = new ContextManager("claude-opus-4-7", { contextWindowLimit: () => 32_000 });
    let reads = 0;
    const input = {
      get content() {
        reads++;
        return "x".repeat(2500);
      },
    };
    const messages = [
      {
        role: "assistant" as const,
        content: [{ type: "tool_use" as const, id: "call", name: "edit_file", input }],
      },
    ];
    const system = "System message.";
    const budget = resolveOutputTokenBudget({
      ...direct,
      providerType: "anthropic",
      modelId: "claude-opus-4-7",
      contextManager: manager,
      system,
      messages,
      evidenceTokens: 650,
    });
    expect(reads).toBe(1);
    expect(budget.inputEstimateTokens).toBe(estimateTotalTokens(messages, system) + 650);
    expect(budget.contextLimit).toBe(manager.estimateMaxOutputTokens(messages, system) - 650);
  });

  it.each(["legacy", "adaptive"])(
    "aligns direct and routed DeepSeek under equivalent %s constraints",
    (mode) => {
      process.env.COWORK_LLM_OUTPUT_POLICY = mode;
      const budgets = [direct, routed].map((route) =>
        resolveOutputTokenBudget({ ...route, messages: [] }),
      );
      expect(budgets.map((b) => b.knownHardCap)).toEqual([393_216, 393_216]);
      expect(budgets.map((b) => b.chosenBudget)).toEqual([16_000, 16_000]);
      for (const budget of budgets) {
        expect(budget.modelIdentity).toBe("deepseek-v4-pro");
        expect(budget.limitingFactor).toBe("policy");
        expect(budget.reasoning).toBe("standard");
      }
    },
  );

  it("explains an intentional endpoint difference and still honors smaller overrides", () => {
    const route = { ...routed, messages: [], endpointMaxOutputTokens: 9_000 };
    const limited = resolveOutputTokenBudget(route);
    expect(limited).toMatchObject({
      chosenBudget: 9_000,
      limitingFactor: "endpoint",
      endpointLimit: 9_000,
    });
    expect(resolveOutputTokenBudget({ ...route, taskMaxTokens: 5_000 })).toMatchObject({
      chosenBudget: 5_000,
      limitingFactor: "task",
    });
  });

  it("reports the specific environment override independently of the default", () => {
    process.env.COWORK_LLM_AGENTIC_INITIAL_MAX_TOKENS = "4012";
    process.env.COWORK_LLM_AGENTIC_ESCALATED_MAX_TOKENS = "19123";
    const request = { ...direct, messages: [] };
    expect(
      resolveOutputTokenBudget({ ...request, requestKind: "agentic_main", phase: "initial" }),
    ).toMatchObject({
      capSource: "env",
      envLimit: 4012,
      policyDefault: 16000,
      hardOutputLimit: 4012,
    });
    expect(resolveOutputTokenBudget(request)).toMatchObject({
      capSource: "env",
      envLimit: 19123,
      policyDefault: 16000,
      hardOutputLimit: 19123,
    });
    process.env.COWORK_LLM_MAX_OUTPUT_TOKENS = "1234";
    expect(resolveOutputTokenBudget(request)).toMatchObject({
      chosenBudget: 1234,
      capSource: "env",
    });
    expect(resolveOutputTokenBudget({ ...request, taskMaxTokens: 2345 })).toMatchObject({
      chosenBudget: 2345,
      capSource: "task",
    });
  });

  it("reserves estimated input including tool schemas before spending the remaining budget", () => {
    const request = {
      ...direct,
      messages: [],
      system: "Instructions",
      remainingTokens: 500,
      tools: [
        {
          name: "test",
          description: "Test",
          input_schema: { type: "object" as const, properties: {} },
        },
      ],
    };
    const budget = resolveOutputTokenBudget(request);
    expect(budget.inputEstimateTokens).toBeGreaterThan(0);
    expect(budget.chosenBudget).toBe(500 - budget.inputEstimateTokens);
    expect(budget.limitingFactor).toBe("token_budget");
    expect(resolveOutputTokenBudget({ ...request, remainingTokens: 0 }).chosenBudget).toBe(0);
  });

  it("explains route pricing differences when a spend ceiling binds", () => {
    const [a, b] = [direct, routed].map((route) =>
      resolveOutputTokenBudget({ ...route, messages: [], remainingCostUsd: 0.00198 }),
    );
    expect(a).toMatchObject({ limitingFactor: "cost", chosenBudget: 1_000, priceStatus: "priced" });
    expect(b.limitingFactor).toBe("cost");
    // Read the rate from the catalogue: the weekly price sync changes it.
    const routedOutputRate = getModelPricing(routed.modelId)?.outputPer1M;
    expect(routedOutputRate).toBeGreaterThan(0);
    expect(b.chosenBudget).toBe(Math.floor(1_980 / routedOutputRate!));
    expect(
      resolveOutputTokenBudget({ ...direct, messages: [], remainingCostUsd: 0 }).chosenBudget,
    ).toBe(0);
  });

  it("does not mistake an unknown price for free output", () => {
    const request = {
      ...direct,
      messages: [],
      modelId: "unpriced-custom-model",
      remainingCostUsd: 0.5,
    };
    expect(resolveOutputTokenBudget(request)).toMatchObject({
      priceStatus: "unpriced",
      costLimit: null,
    });
    expect(resolveOutputTokenBudget({ ...request, costCeilingSource: "task" })).toMatchObject({
      priceStatus: "unpriced",
      costLimit: 0,
      chosenBudget: 0,
      limitingFactor: "cost",
    });
    expect(
      resolveOutputTokenBudget({
        ...request,
        costCeilingSource: "global",
        requirePricedRoute: true,
      }),
    ).toMatchObject({
      priceStatus: "unpriced",
      costLimit: 0,
      chosenBudget: 0,
      limitingFactor: "cost",
    });
  });

  it("caps an unpriced model by tokens alone when a price is not required", () => {
    const request = {
      ...direct,
      messages: [],
      remainingCostUsd: 0.00198,
      remainingTokens: 500,
      costCeilingSource: "task" as const,
      requirePricedRoute: false,
    };
    const unpriced = { ...request, modelId: "unpriced-custom-model" };
    expect(resolveOutputTokenBudget(unpriced)).toMatchObject({
      priceStatus: "unpriced",
      costLimit: null,
      chosenBudget: 500,
      limitingFactor: "token_budget",
    });
    // Spending already recorded on a priced model still ends the run.
    expect(resolveOutputTokenBudget({ ...unpriced, remainingCostUsd: 0 }).chosenBudget).toBe(0);
    // A known price keeps the cost limit in force.
    expect(resolveOutputTokenBudget({ ...request, remainingTokens: 100_000 })).toMatchObject({
      priceStatus: "priced",
      limitingFactor: "cost",
      chosenBudget: 1_000,
    });
  });

  it.each([
    ["deepseek", "deepseek-v4-pro", "deepseek/deepseek-v4-pro"],
    ["anthropic", "claude-sonnet-4-5", "anthropic/claude-sonnet-4-5"],
    ["openai", "gpt-5.4", "openai/gpt-5.4"],
    ["gemini", "gemini-2.5-pro", "google/gemini-2.5-pro"],
    ["custom", "unlisted-1", "vendor/unlisted-1"],
  ])(
    "aligns %s and routed limits when capabilities and reasoning match",
    (providerType, modelId, routedId) => {
      for (const phase of ["initial", "escalated"] as const) {
        for (const reasoningEffort of ["none", "high"]) {
          const request = {
            messages: [],
            system: "",
            phase,
            requestKind: "agentic_main" as const,
            reasoningEffort,
          };
          const a = resolveOutputTokenBudget({ ...request, providerType, modelId });
          const b = resolveOutputTokenBudget({
            ...request,
            providerType: "openrouter",
            modelId: routedId,
          });
          expect(b.modelIdentity).toBe(a.modelIdentity);
          expect(b.policyDefault).toBe(a.policyDefault);
          expect(b.chosenBudget).toBe(a.chosenBudget);
        }
      }
    },
  );

  it("respects a context manager reporting zero remaining tokens", () => {
    expect(
      resolveOutputTokenBudget({
        ...direct,
        messages: [],
        contextManager: { estimateMaxOutputTokens: () => 0 } as Any,
      }),
    ).toMatchObject({ chosenBudget: 0, limitingFactor: "context" });
  });

  it("keeps reasoning headroom inside the user and cost ceilings", () => {
    expect(withReasoningOutputHeadroom(128, "high", 160)).toBe(160);
    expect(withReasoningOutputHeadroom(1024, "high", 1024)).toBe(1024);
    expect(withReasoningOutputHeadroom(4096, "high", 2048)).toBe(2048);
  });

  it("infers tool follow-up turns from tool_result history", () => {
    expect(
      inferOutputBudgetRequestKind([
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "1", content: "ok" }] as Any,
        },
      ]),
    ).toBe("tool_followup");
  });

  it("gives the first agentic call room for a large tool call", () => {
    const resolve = (providerType: string, modelId: string) =>
      resolveOutputTokenBudget({
        providerType,
        modelId,
        messages: [{ role: "user", content: "step context" }],
        system: "system",
        contextManager: { estimateMaxOutputTokens: () => 500_000 } as Any,
        taskMaxTokens: null,
        requestKind: "agentic_main",
        phase: "initial",
      }).transport.value;

    expect(resolve("anthropic", "claude-sonnet-4-5")).toBeGreaterThanOrEqual(16_000);
    // Thinking/reasoning models spend part of the budget before the answer.
    expect(resolve("openai", "gpt-5.5")).toBeGreaterThanOrEqual(32_000);
    expect(resolve("anthropic", "claude-opus-5-5")).toBeGreaterThanOrEqual(32_000);
    expect(resolve("anthropic", "claude-opus-5-6")).toBeGreaterThanOrEqual(32_000);
    expect(resolve("bedrock", "global.anthropic.claude-sonnet-5-6")).toBeGreaterThanOrEqual(32_000);
    // Opus/Sonnet 4.6 think only when asked; the Anthropic providers ask.
    expect(resolve("anthropic", "claude-opus-4-6")).toBeGreaterThanOrEqual(32_000);
    expect(resolve("azure-anthropic", "claude-sonnet-4-6")).toBeGreaterThanOrEqual(32_000);
    expect(resolve("bedrock", "anthropic.claude-opus-4-6")).toBe(16_000);
    // Known model caps still apply.
    expect(resolve("anthropic", "claude-3-5-sonnet-20241022")).toBe(8_192);
  });

  it("escalates the request that follows a max_tokens recovery prompt", () => {
    const messages = [{ role: "user", content: "step context" }] as Any[];
    handleMaxTokensRecovery({
      response: { stopReason: "max_tokens", content: [{ type: "text", text: "partial" }] },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      log: () => undefined,
      emitMaxTokensRecovery: () => undefined,
    });

    const requestKind = inferOutputBudgetRequestKind(messages);
    expect(requestKind).toBe("continuation");
    const budget = resolveOutputTokenBudget({
      providerType: "anthropic",
      modelId: "claude-sonnet-4-5",
      messages,
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 500_000 } as Any,
      taskMaxTokens: null,
      requestKind,
      phase: "initial",
    });
    expect(budget.transport.value).toBe(64_000);
  });

  it.each([
    ["google-vertex", "google/gemini-4-neon"],
    ["qwencloud", "qwen4-max"],
  ])("raises the %s output budget on continuation", (providerType, modelId) => {
    const request = {
      providerType,
      modelId,
      messages: [],
      system: "",
    };
    const initial = resolveOutputTokenBudget({
      ...request,
      requestKind: "agentic_main",
      phase: "initial",
    });
    const continuation = resolveOutputTokenBudget({
      ...request,
      requestKind: "continuation",
      phase: "escalated",
    });

    expect(initial.chosenBudget).toBe(32_000);
    expect(continuation.chosenBudget).toBe(48_000);
  });

  it("routes OpenRouter Anthropic models through Anthropic-style defaults", () => {
    const budget = resolveOutputTokenBudget({
      providerType: "openrouter",
      modelId: "anthropic/claude-sonnet-4-5",
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 200_000 } as Any,
      taskMaxTokens: null,
      requestKind: "agentic_main",
      phase: "escalated",
    });

    expect(budget.providerFamily).toBe("openrouter");
    expect(budget.routedFamily).toBe("anthropic");
    expect(budget.transport.value).toBe(64_000);
  });

  it("gives task-level maxTokens precedence over env and policy defaults", () => {
    process.env.COWORK_LLM_OUTPUT_POLICY = "adaptive";
    process.env.COWORK_LLM_MAX_OUTPUT_TOKENS = "32000";

    const budget = resolveOutputTokenBudget({
      providerType: "openai",
      modelId: "gpt-5.4",
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 100_000 } as Any,
      taskMaxTokens: 12_345,
      requestKind: "agentic_main",
      phase: "initial",
    });

    expect(budget.capSource).toBe("task");
    expect(budget.transport.value).toBe(12_345);
  });

  it("uses Sonnet 4.6's catalogued output limit and respects a smaller runtime window", () => {
    const request = {
      providerType: "anthropic",
      modelId: "claude-sonnet-4-6",
      system: "",
      messages: [],
      requestKind: "agentic_main" as const,
      phase: "initial" as const,
      taskMaxTokens: 200_000,
    };
    expect(resolveOutputTokenBudget(request).transport.value).toBe(128_000);
    expect(
      resolveOutputTokenBudget({
        ...request,
        contextManager: { estimateMaxOutputTokens: () => 20_000 } as Any,
      }).transport.value,
    ).toBe(20_000);
  });

  it("caps env overrides at a sane upper bound", () => {
    process.env.COWORK_LLM_OUTPUT_POLICY = "adaptive";
    process.env.COWORK_LLM_MAX_OUTPUT_TOKENS = "9999999";

    const budget = resolveOutputTokenBudget({
      providerType: "openai",
      modelId: "gpt-5.4",
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 500_000 } as Any,
      taskMaxTokens: null,
      requestKind: "agentic_main",
      phase: "initial",
    });

    expect(budget.capSource).toBe("env");
    expect(budget.envLimit).toBe(128_000);
    expect(budget.transport.value).toBe(128_000);
  });

  it("clamps by context headroom after selecting the budget source", () => {
    process.env.COWORK_LLM_OUTPUT_POLICY = "adaptive";

    const budget = resolveOutputTokenBudget({
      providerType: "openai",
      modelId: "gpt-5.4",
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 2048 } as Any,
      taskMaxTokens: null,
      requestKind: "tool_followup",
      phase: "initial",
    });

    // gpt-5.4 reasons before answering, so its tool follow-up default is 32K.
    expect(budget.policyDefault).toBe(32_000);
    expect(budget.transport.value).toBe(2_048);
  });

  it("resolves transport param names for newer OpenAI/Azure reasoning models", () => {
    expect(
      resolveOutputTokenParamName({
        providerType: "openai",
        modelId: "gpt-6-astra",
        apiMode: "chat_completions",
      }),
    ).toBe("max_completion_tokens");
    expect(
      resolveOutputTokenParamName({
        providerType: "openai",
        modelId: "gpt-5.4",
        apiMode: "chat_completions",
      }),
    ).toBe("max_completion_tokens");
    expect(
      resolveOutputTokenParamName({
        providerType: "azure",
        modelId: "gpt-5.4",
        apiMode: "responses",
      }),
    ).toBe("max_output_tokens");
  });

  it.each([
    "gpt-6.3-astra",
    "openai/gpt-6.3-astra",
    "openai-codex/gpt-6.3-astra@fast",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "openai-codex/gpt-6.1-sol@fast",
    "gpt-6.1-terra",
    "openai/gpt-6.1-terra@fast",
  ])("caps %s output budgets at the documented 128K limit", (modelId) => {
    process.env.COWORK_LLM_OUTPUT_POLICY = "adaptive";
    process.env.COWORK_LLM_MAX_OUTPUT_TOKENS = "9999999";

    const budget = resolveOutputTokenBudget({
      providerType: "openai",
      modelId,
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager: { estimateMaxOutputTokens: () => 500_000 } as Any,
      taskMaxTokens: null,
      requestKind: "agentic_main",
      phase: "initial",
    });

    expect(budget.knownHardCap).toBe(128_000);
    expect(budget.transport.value).toBe(128_000);
  });

  it("classifies thinking-only truncation as reasoning exhausted", () => {
    expect(
      classifyOutputTruncation([
        { type: "text", text: "<think>internal chain of thought</think>" } as Any,
      ]),
    ).toBe("reasoning_exhausted");
    expect(
      classifyOutputTruncation([{ type: "text", text: "<think>x</think>Answer" } as Any]),
    ).toBe("visible_partial_output");
  });

  it("classifies a cut-off tool call as visible output rather than exhausted reasoning", () => {
    expect(
      classifyOutputTruncation([
        { type: "tool_use", id: "t1", name: "write_file", input: { path: "a.md" } } as Any,
      ]),
    ).toBe("visible_partial_output");
  });

  it("builds operator guidance for reasoning-only truncation", () => {
    expect(buildReasoningExhaustedGuidance()).toContain("higher output budget");
  });
});
