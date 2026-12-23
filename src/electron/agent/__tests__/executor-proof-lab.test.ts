import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as policies from "../../admin/policies";
import * as extensions from "../../extensions/registry";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import { TaskExecutor } from "../executor";
import { ApprovedProofLabCase, PROOF_LAB_TOOL } from "../tools/proof-lab-tools";

const digest = "a".repeat(64);
const prompt = `/proof --approved . core ${digest}`;
const content = [
  { type: "tool_use", id: "1", name: PROOF_LAB_TOOL.name, input: { mode: "prove" } },
];
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;

function createExecutor(allowedTools?: string[]) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "proof", prompt, agentConfig: { allowedTools } };
  executor.workspace = { permissions: { read: true, write: true, shell: false } };
  executor.getEffectiveExecutionMode = () => "execute";
  executor.daemon = { updateTaskStatus: vi.fn() };
  executor.toolRegistry = {
    getTools: () => [PROOF_LAB_TOOL],
    setApprovedProofLabCase: vi.fn(),
  };
  executor.abortController = new AbortController();
  executor.refreshProviderIfSettingsChanged = vi.fn();
  executor.provider = {
    type: "openai",
    createMessage: vi.fn().mockResolvedValue({
      content,
      usage: { inputTokens: 10, outputTokens: 5, cacheWriteTokens: 2 },
    }),
  };
  executor.callLLMWithRetry = (request: () => Promise<unknown>) => request();
  Object.assign(executor, {
    modelId: "gpt-4o",
    unpricedModelIds: new Set(),
    iterationCount: 0,
    lifetimeTurnCount: 0,
    globalTurnCount: 0,
    maxGlobalTurns: null,
    usageOffsetInputTokens: 0,
    usageOffsetOutputTokens: 0,
    usageOffsetCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCost: 0,
  });
  executor.emitEvent = vi.fn();
  executor.finalizeTaskBestEffort = vi.fn();
  executor.runToolWithHeartbeat = vi.fn().mockResolvedValue({
    result: { success: true, status: "accepted", verdict: "proved", statementSha256: digest },
  });
  return executor;
}

describe("approved Proof Lab execution", () => {
  beforeEach(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    if (process.getuid) vi.spyOn(process, "getuid").mockReturnValue(1000);
    vi.spyOn(extensions, "getPluginRegistry").mockReturnValue({
      getPlugin: () => ({ state: "active" }),
      getSkillEnabled: () => true,
    } as Any);
    vi.spyOn(GuardrailManager, "loadSettings").mockReturnValue({
      iterationLimitEnabled: true,
      maxIterationsPerTask: 1,
    } as Any);
    vi.spyOn(policies, "isPackAllowed").mockReturnValue(true);
    vi.spyOn(ApprovedProofLabCase, "fromApproval").mockResolvedValue({ statement: "test" } as Any);
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", platform);
    vi.restoreAllMocks();
  });

  it.each([[], ["read_file"]].map((allowedTools) => ({ allowedTools })))(
    "enforces a task allowlist of $allowedTools before reading the statement",
    async ({ allowedTools }) => {
      const executor = createExecutor(allowedTools);
      await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow(/policy/i);
      expect(ApprovedProofLabCase.fromApproval).not.toHaveBeenCalled();
      expect(executor.provider.createMessage).not.toHaveBeenCalled();
      expect(executor.runToolWithHeartbeat).not.toHaveBeenCalled();
    },
  );

  it("rechecks the task policy before writing evidence", async () => {
    const executor = createExecutor(["*"]);
    executor.provider.createMessage.mockImplementation(async () => {
      executor.task.agentConfig.toolRestrictions = ["group:write"];
      return { content };
    });
    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow(/policy/i);
    expect(executor.runToolWithHeartbeat).not.toHaveBeenCalled();
    expect(executor.toolRegistry.setApprovedProofLabCase).toHaveBeenLastCalledWith(undefined);
  });

  it("allows explicit verifier access and accounts for cache writes", async () => {
    const executor = createExecutor([PROOF_LAB_TOOL.name]);
    await expect(executor.runApprovedProofLabCase(prompt)).resolves.toBe(true);
    expect(executor.runToolWithHeartbeat).toHaveBeenCalledOnce();
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "llm_usage",
      expect.objectContaining({ delta: expect.objectContaining({ cacheWriteTokens: 2 }) }),
    );
  });

  it("stops before the first request when the budget is exhausted", async () => {
    const executor = createExecutor();
    executor.task.budgetCost = 0;
    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow("Cost budget exceeded");
    expect(executor.provider.createMessage).not.toHaveBeenCalled();
    expect(executor.toolRegistry.setApprovedProofLabCase).toHaveBeenLastCalledWith(undefined);
  });

  it("respects the token budget after a text-only reply", async () => {
    const executor = createExecutor();
    executor.task.budgetTokens = 16_000;
    vi.mocked(GuardrailManager.loadSettings).mockReturnValue({
      iterationLimitEnabled: false,
    } as Any);
    executor.provider.createMessage.mockResolvedValue({
      content: [{ type: "text", text: "Thinking" }],
      usage: { inputTokens: 15_999, outputTokens: 1 },
    });
    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow("Token budget exceeded");
    expect(executor.provider.createMessage).toHaveBeenCalledOnce();
    expect(executor.runToolWithHeartbeat).not.toHaveBeenCalled();
  });

  it("reserves the next request input before invoking the provider", async () => {
    const executor = createExecutor();
    executor.task.budgetTokens = 1;
    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow(
      /output budget exceeded/i,
    );
    expect(executor.provider.createMessage).not.toHaveBeenCalled();
    expect(executor.runToolWithHeartbeat).not.toHaveBeenCalled();
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "llm_output_budget",
      expect.objectContaining({
        phase: "preflight",
        limitingFactor: "token_budget",
        effectiveMaxTokens: 0,
        inputEstimateTokens: expect.any(Number),
      }),
    );
  });

  it("never dispatches a tool payload marked as a refusal", async () => {
    const executor = createExecutor();
    executor.provider.createMessage.mockResolvedValue({
      content,
      stopReason: "refusal",
      providerStopReason: "content_filter",
    });
    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toMatchObject({
      code: "model_refusal",
    });
    expect(executor.provider.createMessage).toHaveBeenCalledOnce();
    expect(executor.runToolWithHeartbeat).not.toHaveBeenCalled();
    expect(executor.task.providerStop).toBe("refusal");
  });

  it("checks again after a failed candidate, even without reported usage", async () => {
    const executor = createExecutor(["*"]);
    executor.provider.createMessage.mockResolvedValue({ content });
    executor.runToolWithHeartbeat.mockResolvedValueOnce({
      result: { status: "failed", receiptPath: "check-a/receipt.json" },
    });

    await expect(executor.runApprovedProofLabCase(prompt)).rejects.toThrow(
      "Iteration limit exceeded",
    );
    expect(executor.provider.createMessage).toHaveBeenCalledOnce();
    expect(executor.runToolWithHeartbeat).toHaveBeenCalledOnce();
    expect(executor.toolRegistry.setApprovedProofLabCase).toHaveBeenLastCalledWith(undefined);
  });
});
