import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import { ContextManager } from "../context-manager";
import { TaskExecutor } from "../executor";

const responsibilityRun = {
  id: "responsibility",
  workspaceId: "workspace",
  agentRoleId: "bot",
  revision: 1,
  controlVersion: 1,
  engine: { kind: "routine", id: "routine" },
};

function createExecutor(task: Record<string, unknown>, modelId = "unpriced-custom-model") {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "task", budgetCost: 2, budgetTokens: 20_000, ...task };
  executor.modelId = modelId;
  executor.contextManager = new ContextManager(modelId);
  executor.abortController = new AbortController();
  executor.refreshProviderIfSettingsChanged = vi.fn();
  executor.emitEvent = vi.fn();
  executor.recordLlmTurnWithoutUsage = vi.fn();
  executor.getCumulativeInputTokens = () => 0;
  executor.getCumulativeOutputTokens = () => 0;
  executor.getCumulativeCost = () => 0;
  executor.provider = {
    type: "openai-compatible",
    createMessage: vi.fn(async () => ({
      content: [{ type: "text", text: "x".repeat(400) }],
      stopReason: "end_turn",
    })),
  };
  return executor;
}

const send = (executor: Any) =>
  executor.createMessageWithTimeout(
    {
      model: executor.modelId,
      maxTokens: 64_000,
      system: "s".repeat(4_000),
      messages: [{ role: "user", content: "Hello" }],
    },
    1_000,
    "Test operation",
  );

describe("bot runs on a model without a known price", () => {
  beforeEach(() => {
    vi.spyOn(GuardrailManager, "loadSettings").mockReturnValue({
      tokenBudgetEnabled: false,
      costBudgetEnabled: false,
    } as Any);
  });
  afterEach(() => vi.restoreAllMocks());

  it("runs a responsibility and caps the request by its token budget", async () => {
    const executor = createExecutor({ agentConfig: { responsibilityRun } });
    await send(executor);
    const sent = executor.provider.createMessage.mock.calls[0][0];
    expect(sent.maxTokens).toBeGreaterThan(0);
    expect(sent.maxTokens).toBeLessThan(20_000 - 1_000);
  });

  it.each([
    ["a task that is not a bot run", { agentConfig: {} }],
    ["a bot run without a token budget", { agentConfig: { responsibilityRun }, budgetTokens: 0 }],
  ])("still refuses %s", async (_label, task) => {
    const executor = createExecutor(task);
    await expect(send(executor)).rejects.toThrow("No model price is available");
    expect(executor.provider.createMessage).not.toHaveBeenCalled();
  });

  it("counts estimated tokens when the endpoint reports none", async () => {
    const executor = createExecutor({ agentConfig: { responsibilityRun } });
    for (const usage of [undefined, { inputTokens: 0, outputTokens: 0 }]) {
      executor.provider.createMessage.mockResolvedValueOnce({
        content: [{ type: "text", text: "x".repeat(400) }],
        stopReason: "end_turn",
        usage,
      });
      const response = await send(executor);
      expect(response.usage.inputTokens).toBeGreaterThan(1_000);
      expect(response.usage.outputTokens).toBeGreaterThanOrEqual(100);
    }
    expect(executor.recordLlmTurnWithoutUsage).not.toHaveBeenCalled();
  });

  it("leaves reported usage and other tasks alone", async () => {
    const reported = createExecutor({ agentConfig: { responsibilityRun } });
    const usage = { inputTokens: 12, outputTokens: 3 };
    reported.provider.createMessage.mockResolvedValueOnce({
      content: [{ type: "text", text: "Done" }],
      stopReason: "end_turn",
      usage,
    });
    expect((await send(reported)).usage).toEqual(usage);

    const plain = createExecutor({ agentConfig: {}, budgetCost: undefined });
    expect((await send(plain)).usage).toBeUndefined();
    expect(plain.recordLlmTurnWithoutUsage).toHaveBeenCalledOnce();
  });
});
