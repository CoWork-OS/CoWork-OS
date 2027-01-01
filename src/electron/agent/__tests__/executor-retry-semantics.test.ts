import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { ThrottlingException } from "@aws-sdk/client-bedrock-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm";
import { DeepSeekProvider } from "../llm/deepseek-provider";
import { LLMRefusalError } from "../llm/provider-error-classifier";
import { fromOpenAICompatibleResponse } from "../llm/openai-compatible";
import { extractAnthropicUsage, extractPiAiUsage } from "../llm/prompt-cache";

function createRetryExecutor(overrides?: {
  successCriteria?: Any;
  agentConfig?: Any;
  maxAttempts?: number;
}) {
  const executor = Object.create(TaskExecutor.prototype) as Any;

  executor.task = {
    id: "task-retry-1",
    title: "Retry semantics test",
    prompt: "Run the task",
    createdAt: Date.now() - 1000,
    successCriteria: overrides?.successCriteria,
    agentConfig: overrides?.agentConfig || {},
    maxAttempts: overrides?.maxAttempts,
  };
  executor.workspace = {
    id: "workspace-1",
    path: "/tmp",
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  executor.daemon = {
    updateTaskStatus: vi.fn(),
    updateTask: vi.fn(),
    logEvent: vi.fn(),
    getTaskEvents: vi.fn().mockReturnValue([]),
    getTransientRetryCount: vi.fn().mockReturnValue(0),
  };
  executor.emitEvent = vi.fn();
  executor.logTag = "[Executor:test]";
  executor.modelId = "gpt-5.3-codex";
  executor.initialImages = [];
  executor.provider = { createMessage: vi.fn() };
  executor.toolRegistry = { cleanup: vi.fn().mockResolvedValue(undefined) };
  executor.abortController = new AbortController();
  executor.conversationHistory = [];

  executor.cancelled = false;
  executor.wrapUpRequested = false;
  executor.waitingForUserInput = false;
  executor.softDeadlineTriggered = false;
  executor.taskCompleted = false;
  executor.requiresTestRun = false;
  executor.requiresExecutionToolRun = false;
  executor.allowExecutionWithoutShell = false;
  executor.executionToolRunObserved = false;
  executor.daemon.beginPlanRetry = vi.fn((_id: string, _runId: string, attempt: number) => ({
    ...executor.task,
    runId: "retry-" + attempt,
    currentAttempt: attempt,
  }));
  executor.executionToolAttemptObserved = false;
  executor.executionToolLastError = "";
  executor.planCompletedEffectively = false;

  executor.maybeHandleScheduleSlashCommand = vi.fn().mockResolvedValue(false);
  executor.analyzeTask = vi.fn().mockResolvedValue({});
  executor.shouldEmitAnswerFirst = vi.fn().mockReturnValue(false);
  executor.shouldShortCircuitAfterAnswerFirst = vi.fn().mockReturnValue(false);
  executor.shouldEmitPreflight = vi.fn().mockReturnValue(false);
  executor.startProgressJournal = vi.fn();
  executor.createPlan = vi.fn().mockResolvedValue(undefined);
  executor.appendConversationHistory = vi.fn((entry: Any) => {
    executor.conversationHistory.push(entry);
  });
  executor.dispatchMentionedAgentsAfterPlanning = vi.fn().mockResolvedValue(undefined);
  executor.executePlan = vi.fn().mockResolvedValue(undefined);
  executor.verifySuccessCriteria = vi
    .fn()
    .mockResolvedValue({ success: true, message: "criteria satisfied" });
  executor.spawnVerificationAgent = vi.fn().mockResolvedValue(undefined);
  executor.buildResultSummary = vi.fn().mockReturnValue("Done");
  executor.finalizeTask = vi.fn();
  executor.finalizeTaskBestEffort = vi.fn();
  executor.updateTracking = vi.fn();

  return executor as TaskExecutor & {
    emitEvent: ReturnType<typeof vi.fn>;
    executePlan: ReturnType<typeof vi.fn>;
    verifySuccessCriteria: ReturnType<typeof vi.fn>;
  };
}

describe("TaskExecutor executeUnlocked retry semantics", () => {
  it("executes only once when no success criteria and no explicit retry policy", async () => {
    const executor = createRetryExecutor({
      agentConfig: { deepWorkMode: true },
      maxAttempts: 3,
    });

    await (executor as Any).executeUnlocked();

    expect(executor.executePlan).toHaveBeenCalledTimes(1);
    expect(
      executor.emitEvent.mock.calls.filter((call: Any[]) => call[0] === "retry_started"),
    ).toHaveLength(0);
  });

  it("skips replaying the initial prompt and preflight framing on transient task retries", async () => {
    const executor = createRetryExecutor({
      agentConfig: { deepWorkMode: true },
    });
    executor.shouldEmitPreflight = vi.fn().mockReturnValue(true);
    executor.emitPreflightFraming = vi.fn().mockResolvedValue(undefined);
    executor.daemon.getTransientRetryCount = vi.fn().mockReturnValue(1);

    await (executor as Any).executeUnlocked();

    expect(
      executor.emitEvent.mock.calls.filter((call: Any[]) => call[0] === "user_message"),
    ).toHaveLength(0);
    expect(executor.emitPreflightFraming).not.toHaveBeenCalled();
  });

  it("retries only while success criteria are failing, then stops after pass", async () => {
    const executor = createRetryExecutor({
      successCriteria: { type: "assistant_assertion", assertion: "must be true" },
      agentConfig: { deepWorkMode: true },
      maxAttempts: 3,
    });
    executor.verifySuccessCriteria = vi
      .fn()
      .mockResolvedValueOnce({ success: false, message: "first attempt failed" })
      .mockResolvedValueOnce({ success: true, message: "second attempt passed" });

    await (executor as Any).executeUnlocked();

    expect(executor.executePlan).toHaveBeenCalledTimes(2);
    expect(executor.verifySuccessCriteria).toHaveBeenCalledTimes(2);
    expect((executor as Any).daemon.beginPlanRetry).toHaveBeenCalledOnce();
    expect((executor as Any).task.runId).toBe("retry-2");
  });
});

describe("TaskExecutor provider failover retry semantics", () => {
  it("does not replay an identical Ollama request after a local timeout", async () => {
    const executor = createRetryExecutor() as Any;
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "ollama", createMessage: vi.fn() };
    executor.modelId = "qwen3.8:27b-q8_0";
    executor.modelKey = "qwen3.8:27b-q8_0";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [];
    executor.appendRoutingFallbackStep = vi.fn();
    const requestFn = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Ollama request timed out after 5 minutes. The model may be too slow or not responding.",
        ),
      );

    await expect(
      executor.callLLMWithRetry(requestFn, "oversized local request", 3),
    ).rejects.toThrow(/timed out/i);

    expect(requestFn).toHaveBeenCalledTimes(1);
  });

  it("does not schedule task-level transient recovery for explicitly bounded failures", () => {
    const executor = createRetryExecutor() as Any;
    expect(
      executor.isTransientProviderError({
        message: "Document review synthesis timed out after 120s",
        retryable: false,
      }),
    ).toBe(false);
  });

  it("preserves image-aware failover context when retrying without an explicit modality override", async () => {
    const executor = createRetryExecutor() as Any;
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = false;
    executor.providerFailoverRequiresImageInput = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.ensureProviderFailoverSelectionsContext = vi.fn();

    await executor.callLLMWithRetry(
      vi.fn().mockResolvedValue({
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
      "image-aware retry",
    );

    expect(executor.ensureProviderFailoverSelectionsContext).toHaveBeenCalledWith(true);
  });

  it("switches to the next configured provider when a retryable LLM error occurs", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = false;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o-mini";
    executor.modelKey = "gpt-4o-mini";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "gpt-4o-mini";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openai",
        modelId: "gpt-4o-mini",
        modelKey: "gpt-4o-mini",
        llmProfileUsed: "cheap",
        resolvedModelKey: "gpt-4o-mini",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "anthropic",
        modelId: "claude-sonnet-4-5-20250514",
        modelKey: "sonnet-4-5",
        llmProfileUsed: "cheap",
        resolvedModelKey: "sonnet-4-5",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "openai",
      currentModel: "gpt-4o-mini",
      activeProvider: "openai",
      activeModel: "gpt-4o-mini",
      routeReason: "automatic_execution",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "openai",
        currentModel: "gpt-4o-mini",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "automatic_execution",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi.fn(async () => {
      if (executor.provider.type === "openai") {
        const error = new Error("rate limit exceeded");
        (error as Any).status = 429;
        throw error;
      }
      return {
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    });

    const response = await (executor as Any).callLLMWithRetry(requestFn, "provider failover");

    expect(response.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
    expect(executor.provider.type).toBe("anthropic");
    expect(executor.providerFailoverIndex).toBe(1);
    expect(executor.lastRoutingState?.fallbackOccurred).toBe(true);
    expect(executor.lastRoutingState?.fallbackChain).toEqual([
      expect.objectContaining({
        providerType: "openai",
        modelKey: "gpt-4o-mini",
        success: false,
      }),
      expect.objectContaining({
        providerType: "anthropic",
        modelKey: "sonnet-4-5",
        success: true,
      }),
    ]);
  });

  it("retries the next provider immediately after failover without backoff", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = false;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o-mini";
    executor.modelKey = "gpt-4o-mini";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "gpt-4o-mini";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openai",
        modelId: "gpt-4o-mini",
        modelKey: "gpt-4o-mini",
        llmProfileUsed: "cheap",
        resolvedModelKey: "gpt-4o-mini",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "anthropic",
        modelId: "claude-sonnet-4-5-20250514",
        modelKey: "sonnet-4-5",
        llmProfileUsed: "cheap",
        resolvedModelKey: "sonnet-4-5",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "openai",
      currentModel: "gpt-4o-mini",
      activeProvider: "openai",
      activeModel: "gpt-4o-mini",
      routeReason: "automatic_execution",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "openai",
        currentModel: "gpt-4o-mini",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "automatic_execution",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi.fn(async () => {
      if (executor.provider.type === "openai") {
        const error = new Error("rate limit exceeded");
        (error as Any).status = 429;
        throw error;
      }
      return {
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    });

    await (executor as Any).callLLMWithRetry(requestFn, "provider failover without delay");

    const retryEvents = executor.emitEvent.mock.calls
      .filter((call: Any[]) => call[0] === "llm_retry")
      .map((call: Any[]) => call[1]);
    expect(retryEvents).toEqual(
      expect.arrayContaining([expect.objectContaining({ attempt: 1, delayMs: 0 })]),
    );
  });

  it("retries the primary provider once before cross-provider failover on transient outages", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "azure", createMessage: vi.fn() };
    executor.modelId = "gpt-5.4";
    executor.modelKey = "gpt-5.4";
    executor.llmProfileUsed = "strong";
    executor.resolvedModelKey = "gpt-5.4";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "azure",
        modelId: "gpt-5.4",
        modelKey: "gpt-5.4",
        llmProfileUsed: "strong",
        resolvedModelKey: "gpt-5.4",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "openrouter",
        modelId: "qwen/qwen3.6-plus:free",
        modelKey: "qwen/qwen3.6-plus:free",
        llmProfileUsed: "strong",
        resolvedModelKey: "qwen/qwen3.6-plus:free",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "azure",
      currentModel: "gpt-5.4",
      activeProvider: "azure",
      activeModel: "gpt-5.4",
      routeReason: "profile_routing",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "azure",
        currentModel: "gpt-5.4",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "profile_routing",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("fetch failed"), { code: "ECONNRESET" }))
      .mockResolvedValueOnce({
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      });

    const response = await (executor as Any).callLLMWithRetry(requestFn, "provider outage retry");

    expect(response.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
    expect(executor.provider.type).toBe("azure");
    expect(executor.providerFailoverIndex).toBe(0);
    expect(executor.applyResolvedProviderSelection).not.toHaveBeenCalled();
  });

  it("uses the configured primary retry cooldown when failover activates", () => {
    const executor = createRetryExecutor() as Any;
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "minimax/minimax-m2.5:free";
    executor.modelKey = "minimax/minimax-m2.5:free";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openrouter",
        modelId: "minimax/minimax-m2.5:free",
        modelKey: "minimax/minimax-m2.5:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "minimax/minimax-m2.5:free",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "openrouter",
        modelId: "qwen/qwen3.6-plus:free",
        modelKey: "qwen/qwen3.6-plus:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "qwen/qwen3.6-plus:free",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.cachedLlmSettings = null;
    executor.lastRoutingState = { fallbackChain: [] };
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);
    executor.appendRoutingFallbackStep = vi.fn(() => []);
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn();

    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openrouter",
      modelKey: "openrouter/free",
      failoverPrimaryRetryCooldownSeconds: 5,
    } as Any);

    const before = Date.now();
    const didFailover = executor.failoverToNextProvider("quota", new Error("429"));

    expect(didFailover).toBe(true);
    expect(executor.providerFailoverPreserveUntil).toBeGreaterThanOrEqual(before + 5000);
    expect(executor.providerFailoverPreserveUntil).toBeLessThan(before + 7000);
  });

  it("stays on the fallback until the primary's plan limit resets", () => {
    const executor = createRetryExecutor() as Any;
    const selection = (providerType: string, modelId: string) => ({
      providerType,
      modelId,
      modelKey: modelId,
      llmProfileUsed: "cheap",
      resolvedModelKey: modelId,
      modelSource: "provider_default",
      warnings: [],
    });
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelKey = "gpt-5.3-codex";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      selection("openai", "gpt-5.3-codex"),
      selection("openrouter", "qwen/qwen3.6-plus"),
    ];
    executor.cachedLlmSettings = null;
    executor.lastRoutingState = { fallbackChain: [] };
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);
    executor.appendRoutingFallbackStep = vi.fn(() => []);
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn();
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      modelKey: "gpt-5.3-codex",
      failoverPrimaryRetryCooldownSeconds: 5,
    } as Any);

    const before = Date.now();
    executor.failoverToNextProvider(
      "quota",
      new Error("You have hit your ChatGPT usage limit (plus plan). Try again in ~94 min."),
    );

    expect(executor.providerFailoverPreserveUntil).toBeGreaterThanOrEqual(before + 94 * 60_000);
    expect(executor.providerFailoverPreserveUntil).toBeLessThan(before + 95 * 60_000);
  });

  it("fails over on retryable OpenRouter moderation route errors", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "minimax/minimax-m2.5:free";
    executor.modelKey = "minimax/minimax-m2.5:free";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "minimax/minimax-m2.5:free";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openrouter",
        modelId: "minimax/minimax-m2.5:free",
        modelKey: "minimax/minimax-m2.5:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "minimax/minimax-m2.5:free",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "openrouter",
        modelId: "qwen/qwen3.6-plus:free",
        modelKey: "qwen/qwen3.6-plus:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "qwen/qwen3.6-plus:free",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "openrouter",
      currentModel: "minimax/minimax-m2.5:free",
      activeProvider: "openrouter",
      activeModel: "minimax/minimax-m2.5:free",
      routeReason: "automatic_execution",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "openrouter",
        currentModel: "minimax/minimax-m2.5:free",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "automatic_execution",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi.fn(async () => {
      if (executor.modelId === "minimax/minimax-m2.5:free") {
        const error = new Error(
          'OpenRouter API error: 403 Forbidden - minimax/minimax-m2.5-20260211:free requires moderation on OpenInference. Your input was flagged for "violence/graphic". No credits were charged.',
        );
        (error as Any).status = 403;
        (error as Any).retryable = true;
        throw error;
      }
      return {
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    });

    const response = await (executor as Any).callLLMWithRetry(
      requestFn,
      "provider moderation failover",
    );

    expect(response.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
    expect(executor.modelId).toBe("qwen/qwen3.6-plus:free");
    expect(executor.providerFailoverIndex).toBe(1);
    expect(executor.lastRoutingState?.routeReason).toBe("model_capability");
    expect(executor.lastRoutingState?.fallbackOccurred).toBe(true);
    expect(executor.lastRoutingState?.fallbackChain).toEqual([
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "minimax/minimax-m2.5:free",
        reason: "model_capability",
        success: false,
      }),
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "qwen/qwen3.6-plus:free",
        success: true,
      }),
    ]);
  });

  it("fails over on retryable OpenRouter image-input route errors", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "minimax/minimax-m2.5:free";
    executor.modelKey = "minimax/minimax-m2.5:free";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "minimax/minimax-m2.5:free";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openrouter",
        modelId: "minimax/minimax-m2.5:free",
        modelKey: "minimax/minimax-m2.5:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "minimax/minimax-m2.5:free",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "openrouter",
        modelId: "qwen/qwen3.6-plus:free",
        modelKey: "qwen/qwen3.6-plus:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "qwen/qwen3.6-plus:free",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "openrouter",
      currentModel: "minimax/minimax-m2.5:free",
      activeProvider: "openrouter",
      activeModel: "minimax/minimax-m2.5:free",
      routeReason: "automatic_execution",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "openrouter",
        currentModel: "minimax/minimax-m2.5:free",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "automatic_execution",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi.fn(async () => {
      if (executor.modelId === "minimax/minimax-m2.5:free") {
        const error = new Error(
          "OpenRouter API error: 404 Not Found - No endpoints found that support image input",
        );
        (error as Any).status = 404;
        (error as Any).retryable = true;
        throw error;
      }
      return {
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    });

    const response = await (executor as Any).callLLMWithRetry(
      requestFn,
      "provider image-input failover",
    );

    expect(response.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
    expect(executor.modelId).toBe("qwen/qwen3.6-plus:free");
    expect(executor.providerFailoverIndex).toBe(1);
    expect(executor.lastRoutingState?.routeReason).toBe("model_capability");
    expect(executor.lastRoutingState?.fallbackOccurred).toBe(true);
    expect(executor.lastRoutingState?.fallbackChain).toEqual([
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "minimax/minimax-m2.5:free",
        reason: "model_capability",
        success: false,
      }),
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "qwen/qwen3.6-plus:free",
        success: true,
      }),
    ]);
  });

  it("fails over on retryable OpenRouter tool_choice route errors", async () => {
    const executor = createRetryExecutor();
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "nvidia/nemotron-3-super-120b-a12b:free";
    executor.modelKey = "nvidia/nemotron-3-super-120b-a12b:free";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "nvidia/nemotron-3-super-120b-a12b:free";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [
      {
        providerType: "openrouter",
        modelId: "nvidia/nemotron-3-super-120b-a12b:free",
        modelKey: "nvidia/nemotron-3-super-120b-a12b:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "nvidia/nemotron-3-super-120b-a12b:free",
        modelSource: "provider_default",
        warnings: [],
      },
      {
        providerType: "openrouter",
        modelId: "qwen/qwen3.6-plus:free",
        modelKey: "qwen/qwen3.6-plus:free",
        llmProfileUsed: "cheap",
        resolvedModelKey: "qwen/qwen3.6-plus:free",
        modelSource: "provider_default",
        warnings: [],
      },
    ];
    executor.lastRoutingState = {
      currentProvider: "openrouter",
      currentModel: "nvidia/nemotron-3-super-120b-a12b:free",
      activeProvider: "openrouter",
      activeModel: "nvidia/nemotron-3-super-120b-a12b:free",
      routeReason: "automatic_execution",
      fallbackChain: [],
      fallbackOccurred: false,
      manualOverride: false,
      updatedAt: Date.now(),
    };
    executor.emitRoutingState = vi.fn((overrides?: Any) => {
      executor.lastRoutingState = {
        currentProvider: "openrouter",
        currentModel: "nvidia/nemotron-3-super-120b-a12b:free",
        activeProvider: executor.provider.type,
        activeModel: executor.modelId,
        routeReason: overrides?.routeReason || "automatic_execution",
        fallbackChain: overrides?.fallbackChain || [],
        fallbackOccurred: overrides?.fallbackOccurred ?? false,
        manualOverride: overrides?.manualOverride ?? false,
        updatedAt: Date.now(),
      };
    });
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
      executor.llmProfileUsed = selection.llmProfileUsed;
      executor.resolvedModelKey = selection.resolvedModelKey;
    });

    const requestFn = vi.fn(async () => {
      if (executor.modelId === "nvidia/nemotron-3-super-120b-a12b:free") {
        const error = new Error(
          "OpenRouter API error: 404 Not Found - No endpoints found that support the provided 'tool_choice' value. To learn more about provider routing, visit: https://openrouter.ai/docs/guides/routing/provider-selection",
        );
        (error as Any).status = 404;
        (error as Any).retryable = true;
        throw error;
      }
      return {
        content: [],
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    });

    const response = await (executor as Any).callLLMWithRetry(
      requestFn,
      "provider tool-choice failover",
    );

    expect(response.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
    expect(executor.modelId).toBe("qwen/qwen3.6-plus:free");
    expect(executor.providerFailoverIndex).toBe(1);
    expect(executor.lastRoutingState?.routeReason).toBe("model_capability");
    expect(executor.lastRoutingState?.fallbackOccurred).toBe(true);
    expect(executor.lastRoutingState?.fallbackChain).toEqual([
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "nvidia/nemotron-3-super-120b-a12b:free",
        reason: "model_capability",
        success: false,
      }),
      expect.objectContaining({
        providerType: "openrouter",
        modelKey: "qwen/qwen3.6-plus:free",
        success: true,
      }),
    ]);
  });
});

describe("TaskExecutor provider error classification with real SDK errors", () => {
  const successResponse = {
    content: [{ type: "text", text: "ok" }],
    stopReason: "end_turn",
    usage: { inputTokens: 10, outputTokens: 5 },
  };
  const anthropicOverloaded = () =>
    Anthropic.APIError.generate(
      529,
      { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
      undefined,
      new Headers({ "request-id": "req_overloaded" }),
    );
  const anthropicServerError = () =>
    Anthropic.APIError.generate(
      500,
      { type: "error", error: { type: "api_error", message: "Internal server error" } },
      undefined,
      new Headers({ "request-id": "req_server" }),
    );
  const anthropicConnectionError = () =>
    new Anthropic.APIConnectionError({
      cause: new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.anthropic.com"), {
          code: "ENOTFOUND",
        }),
      }),
    });
  const openAIQuotaError = () =>
    OpenAI.APIError.generate(
      429,
      {
        error: {
          message: "You exceeded your current quota, please check your plan and billing details.",
          type: "insufficient_quota",
          code: "insufficient_quota",
          param: null,
        },
      },
      undefined,
      new Headers(),
    );
  const bedrockThrottling = () =>
    new ThrottlingException({
      message: "Too many requests, please wait before trying your request again.",
      $metadata: { httpStatusCode: 429 },
    });

  function createCallExecutor(
    primary: { providerType: string; modelId: string },
    fallback?: {
      providerType: string;
      modelId: string;
    },
  ) {
    const executor = createRetryExecutor() as Any;
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: primary.providerType, createMessage: vi.fn() };
    executor.modelId = primary.modelId;
    executor.modelKey = primary.modelId;
    executor.llmProfileUsed = "strong";
    executor.resolvedModelKey = primary.modelId;
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [primary, ...(fallback ? [fallback] : [])].map(
      (selection) => ({
        providerType: selection.providerType,
        modelId: selection.modelId,
        modelKey: selection.modelId,
        llmProfileUsed: "strong",
        resolvedModelKey: selection.modelId,
        modelSource: "provider_default",
        warnings: [],
      }),
    );
    executor.lastRoutingState = { fallbackChain: [] };
    executor.emitRoutingState = vi.fn();
    executor.appendRoutingFallbackStep = vi.fn(() => []);
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
      executor.modelKey = selection.modelKey;
    });
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: primary.providerType,
      modelKey: primary.modelId,
    } as Any);
    return executor;
  }

  async function settle<T>(promise: Promise<T>): Promise<{ value?: T; error?: Any }> {
    const outcome = promise.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    await vi.runAllTimersAsync();
    return outcome;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ["Anthropic 529 overloaded_error", anthropicOverloaded],
    ["Anthropic 500 api_error", anthropicServerError],
    ["Anthropic connection error with a nested errno", anthropicConnectionError],
    ["Bedrock ThrottlingException", bedrockThrottling],
  ])("retries a transient %s in-call", async (_label, makeError) => {
    const executor = createCallExecutor({
      providerType: "anthropic",
      modelId: "claude-sonnet-4-6",
    });
    const requestFn = vi.fn().mockRejectedValueOnce(makeError()).mockResolvedValue(successResponse);

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "sdk transient retry", 3));

    expect(outcome.error).toBeUndefined();
    expect(outcome.value?.stopReason).toBe("end_turn");
    expect(requestFn).toHaveBeenCalledTimes(2);
  });

  it("fails over to the configured fallback when Anthropic stays overloaded", async () => {
    const executor = createCallExecutor(
      { providerType: "anthropic", modelId: "claude-sonnet-4-6" },
      { providerType: "openai", modelId: "gpt-5.5" },
    );
    const requestFn = vi.fn(async () => {
      if (executor.provider.type === "anthropic") throw anthropicOverloaded();
      return successResponse;
    });

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "overloaded failover", 3));

    expect(outcome.error).toBeUndefined();
    expect(executor.provider.type).toBe("openai");
    expect(executor.providerFailoverIndex).toBe(1);
    // One local retry of the primary, then the fallback provider.
    expect(requestFn).toHaveBeenCalledTimes(3);
  });

  it("backs off, then fails over when DeepSeek keeps running out of capacity mid-reply", async () => {
    const executor = createCallExecutor(
      { providerType: "deepseek", modelId: "deepseek-chat" },
      { providerType: "openai", modelId: "gpt-5.5" },
    );
    const deepseek = new DeepSeekProvider({
      type: "deepseek",
      model: "deepseek-chat",
      deepseekApiKey: "test-key",
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        choices: [
          { finish_reason: "insufficient_system_resource", message: { content: "Partial" } },
        ],
      }),
    );
    const requestFn = vi.fn(async () =>
      executor.provider.type === "deepseek"
        ? deepseek.createMessage({
            model: "deepseek-chat",
            maxTokens: 1024,
            messages: [{ role: "user", content: "Hi" }],
          })
        : successResponse,
    );

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "capacity failover", 3));

    expect(outcome.value).toEqual(successResponse);
    expect(executor.provider.type).toBe("openai");
    // One delayed retry of DeepSeek, then the fallback provider.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retries = executor.emitEvent.mock.calls
      .filter(([type]: Any[]) => type === "llm_retry")
      .map(([, payload]: Any[]) => payload);
    expect(retries[0]).toMatchObject({ providerReason: "overloaded" });
    expect(retries[0].delayMs).toBeGreaterThan(0);
  });

  it("does not retry an exhausted OpenAI quota even though it arrives as HTTP 429", async () => {
    const executor = createCallExecutor({ providerType: "openai", modelId: "gpt-5.5" });
    const requestFn = vi.fn().mockRejectedValue(openAIQuotaError());

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "quota exhausted", 5));

    expect(outcome.error?.status).toBe(429);
    expect(requestFn).toHaveBeenCalledTimes(1);
  });

  it("reports a used-up plan at once, and that the model answered again", async () => {
    const executor = createCallExecutor({ providerType: "openai", modelId: "gpt-5.3-codex" });
    executor.daemon.reportUsageLimit = vi.fn();
    const limit = Object.assign(
      new Error("You have hit your ChatGPT usage limit (plus plan). Try again in ~94 min."),
      { code: "PI_AI_ERROR" },
    );
    const request = vi.fn().mockRejectedValue(limit);
    const before = Date.now();
    await expect(executor.callLLMWithRetry(request, "test")).rejects.toThrow("usage limit");
    expect(request).toHaveBeenCalledTimes(1);
    const [taskId, hit] = executor.daemon.reportUsageLimit.mock.calls[0];
    expect(taskId).toBe(executor.task.id);
    expect(hit).toMatchObject({ provider: "chatgpt", modelKey: "gpt-5.3-codex" });
    expect(Math.round((hit.resetsAt - before) / 60_000)).toBe(94);

    // Another failure says nothing about the plan, and neither does another model's answer
    // while the refused turn winds down.
    executor.daemon.reportUsageLimit.mockClear();
    const refused = Object.assign(new Error("Invalid API key"), { status: 401 });
    await expect(
      executor.callLLMWithRetry(vi.fn().mockRejectedValue(refused), "test"),
    ).rejects.toThrow("Invalid API key");
    const answer = { content: [{ type: "text", text: "Hi" }], stopReason: "end_turn" };
    executor.modelId = "another-model";
    await executor.callLLMWithRetry(vi.fn().mockResolvedValue(answer), "test");
    expect(executor.daemon.reportUsageLimit).not.toHaveBeenCalled();

    // The next run is a new start, whatever model it uses.
    executor.task.runId = "next-run";
    await expect(
      executor.callLLMWithRetry(vi.fn().mockRejectedValue(refused), "test"),
    ).rejects.toThrow("Invalid API key");
    expect(executor.daemon.reportUsageLimit).toHaveBeenLastCalledWith(
      executor.task.id,
      expect.objectContaining({ failed: true }),
    );
    await executor.callLLMWithRetry(vi.fn().mockResolvedValue(answer), "test");
    expect(executor.daemon.reportUsageLimit).toHaveBeenLastCalledWith(
      executor.task.id,
      expect.objectContaining({ answered: true, provider: "openai" }),
    );
  });

  it("fails over immediately on an exhausted quota when a fallback is configured", async () => {
    const executor = createCallExecutor(
      { providerType: "openai", modelId: "gpt-5.5" },
      { providerType: "anthropic", modelId: "claude-sonnet-4-6" },
    );
    const requestFn = vi.fn(async () => {
      if (executor.provider.type === "openai") throw openAIQuotaError();
      return successResponse;
    });

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "quota failover", 5));

    expect(outcome.error).toBeUndefined();
    expect(executor.provider.type).toBe("anthropic");
    expect(requestFn).toHaveBeenCalledTimes(2);
  });

  it("surfaces a provider refusal without retrying or failing over", async () => {
    const executor = createCallExecutor(
      { providerType: "anthropic", modelId: "claude-sonnet-4-6" },
      { providerType: "openai", modelId: "gpt-5.5" },
    );
    const requestFn = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "" }],
      stopReason: "refusal",
      usage: { inputTokens: 10, outputTokens: 0 },
    });

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "refusal", 5));

    expect(outcome.error).toBeInstanceOf(LLMRefusalError);
    expect(requestFn).toHaveBeenCalledTimes(1);
    expect(executor.provider.type).toBe("anthropic");
  });

  it.each(["initial", "follow-up"])(
    "blocks subsequent %s recovery calls after explicit prompt filtering",
    async (turn) => {
      const executor = createCallExecutor(
        { providerType: "gemini", modelId: "gemini-2.5-pro" },
        { providerType: "openai", modelId: "gpt-5.5" },
      );
      const request = vi.fn().mockResolvedValue({
        stopReason: "refusal",
        providerStopReason: "SAFETY",
        providerBlock: "prompt",
        content: [],
      });
      const first = await settle(executor.callLLMWithRetry(request, turn, 5));
      const recovery = await settle(executor.callLLMWithRetry(request, "automated recovery", 5));
      expect(first.error).toBeInstanceOf(LLMRefusalError);
      expect(recovery.error).toBeInstanceOf(LLMRefusalError);
      expect(request).toHaveBeenCalledOnce();
      expect(executor.task.providerStop).toBe("refusal");
      expect(executor.emitEvent).toHaveBeenCalledWith(
        "llm_provider_stop",
        expect.objectContaining({
          providerStop: "refusal",
          providerStopReason: "SAFETY",
          providerBlock: "prompt",
        }),
      );
    },
  );

  it.each(["empty", "malformed"])(
    "does not mistake %s output for a successful answer",
    async (stopReason) => {
      const executor = createCallExecutor({ providerType: "gemini", modelId: "gemini-2.5-pro" });
      const request = vi
        .fn()
        .mockResolvedValue({ stopReason, content: [], providerStopReason: "raw private reason" });
      const result = await settle(executor.callLLMWithRetry(request, "response", 5));
      expect(result.error).toMatchObject({ code: "model_" + stopReason, retryable: false });
      expect(executor.task.providerStop).toBe(stopReason);
      expect(request).toHaveBeenCalledOnce();
      expect(JSON.stringify(executor.emitEvent.mock.calls)).not.toContain("raw private reason");
    },
  );

  it("preserves the partial token stop until a successful continuation", async () => {
    const executor = createCallExecutor({ providerType: "gemini", modelId: "gemini-2.5-pro" });
    const request = vi
      .fn()
      .mockResolvedValueOnce({ stopReason: "max_tokens", content: [] })
      .mockResolvedValue(successResponse);
    await settle(executor.callLLMWithRetry(request, "initial"));
    expect(executor.task.providerStop).toBe("max_tokens");
    await settle(executor.callLLMWithRetry(request, "continuation"));
    expect(executor.task.providerStop).toBeUndefined();
  });

  it("records implicit empty output while allowing the bounded empty-answer recovery", async () => {
    const executor = createCallExecutor({
      providerType: "anthropic",
      modelId: "claude-sonnet-4-6",
    });
    const request = vi
      .fn()
      .mockResolvedValueOnce({ stopReason: "end_turn", content: [] })
      .mockResolvedValue(successResponse);
    await settle(executor.callLLMWithRetry(request, "initial"));
    expect(executor.task.providerStop).toBe("empty");
    await settle(executor.callLLMWithRetry(request, "recovery"));
    expect(executor.task.providerStop).toBeUndefined();
  });

  it.each([
    ["connection", "ECONNRESET", "transport_error"],
    ["malformed_model_output", "malformed_model_output", "malformed"],
    ["malformed_tool_use", "malformed_tool_use", "malformed"],
  ])("diagnoses exhausted %s without successful completion", async (_, code, stop) => {
    const executor = createCallExecutor({ providerType: "bedrock", modelId: "test" });
    const request = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("provider failed"), { code }));
    const result = await settle(executor.callLLMWithRetry(request, "final", 0));
    expect(result.error).toMatchObject({ code });
    expect(executor.task.providerStop).toBe(stop);
  });

  it("keeps a filtered tool payload from reaching execution or any agent follow-up", async () => {
    const executor = createCallExecutor(
      { providerType: "gemini", modelId: "gemini-2.5-pro" },
      { providerType: "openai", modelId: "gpt-5.5" },
    );
    const request = vi.fn().mockResolvedValue({
      stopReason: "refusal",
      providerStopReason: "SAFETY",
      providerBlock: "response",
      content: [{ type: "tool_use", name: "write_file", id: "1", input: {} }],
    });
    const result = await settle(executor.callLLMWithRetry(request, "initial", 5));
    expect(result.error).toBeInstanceOf(LLMRefusalError);
    executor.executeWithAcpxRuntime = vi.fn();
    executor.sendMessageWithAcpxRuntime = vi.fn();
    await expect(
      executor.sendMessageUnlocked("resume", undefined, undefined, { messageSource: "agent" }),
    ).rejects.toBeInstanceOf(LLMRefusalError);
    expect(executor.sendMessageWithAcpxRuntime).not.toHaveBeenCalled();
    expect(executor.provider.type).toBe("gemini");
    expect(request).toHaveBeenCalledOnce();
    expect(executor.task.providerStop).toBe("refusal");
  });

  it("applies budget and refusal checks to best-effort planning calls", async () => {
    const executor = createCallExecutor({ providerType: "gemini", modelId: "gemini-2.5-pro" });
    executor.refreshProviderIfSettingsChanged = vi.fn();
    executor.task.agentConfig.maxTokens = 55;
    executor.provider.createMessage.mockResolvedValue({
      stopReason: "refusal",
      providerStopReason: "SAFETY",
      providerBlock: "prompt",
      content: [],
    });
    const request = {
      model: executor.modelId,
      system: "Break down this task",
      messages: [],
      maxTokens: 1024,
    };
    await expect(executor.decompositionProvider().createMessage(request)).rejects.toBeInstanceOf(
      LLMRefusalError,
    );
    await expect(executor.decompositionProvider().createMessage(request)).rejects.toBeInstanceOf(
      LLMRefusalError,
    );
    expect(executor.provider.createMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ maxTokens: 55, outputTokenCap: 55 }),
    );
    expect(executor.task.providerStop).toBe("refusal");
  });

  it("prioritizes a structured safety rejection over retry hints and transport status", async () => {
    const executor = createCallExecutor(
      { providerType: "anthropic", modelId: "claude-sonnet-4-6" },
      { providerType: "openai", modelId: "gpt-5.5" },
    );
    const request = vi.fn().mockRejectedValue(
      Object.assign(new Error("private provider echo"), {
        status: 503,
        retryable: true,
        errorData: { error: { code: "content_filter" } },
      }),
    );
    const result = await settle(executor.callLLMWithRetry(request, "filter", 5));
    expect(result.error).toBeInstanceOf(LLMRefusalError);
    expect(request).toHaveBeenCalledOnce();
    expect(executor.task.providerStop).toBe("refusal");
    expect(JSON.stringify(executor.emitEvent.mock.calls)).not.toContain("private provider echo");
  });

  it("waits at least the provider's retry-after before retrying", async () => {
    const executor = createCallExecutor({
      providerType: "anthropic",
      modelId: "claude-sonnet-4-6",
    });
    const rateLimited = Anthropic.APIError.generate(
      429,
      { type: "error", error: { type: "rate_limit_error", message: "Rate limited" } },
      undefined,
      new Headers({ "retry-after": "7" }),
    );
    const requestFn = vi.fn().mockRejectedValueOnce(rateLimited).mockResolvedValue(successResponse);

    const outcome = await settle(executor.callLLMWithRetry(requestFn, "retry-after", 3));

    expect(outcome.error).toBeUndefined();
    const retryEvents = executor.emitEvent.mock.calls
      .filter((call: Any[]) => call[0] === "llm_retry")
      .map((call: Any[]) => call[1]);
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0].delayMs).toBeGreaterThanOrEqual(7_000);
    expect(retryEvents[0].delayMs).toBeLessThanOrEqual(8_000);
  });
});

describe("TaskExecutor LLM deadlines and output caps", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createDeadlineExecutor(observedTps: number | null) {
    const executor = createRetryExecutor() as Any;
    executor.observedOutputTokensPerSecond = observedTps;
    return executor;
  }

  it("never shortens a deadline on retry", () => {
    const executor = createDeadlineExecutor(40);
    const deadlines = [0, 1, 2, 3].map((attempt) =>
      executor.getRetryTimeoutMs(120_000, attempt, false),
    );
    expect(new Set(deadlines).size).toBe(1);
    expect(deadlines[0]).toBe(120_000);
  });

  it("sizes a text call's deadline from its output budget and observed throughput", () => {
    const executor = createDeadlineExecutor(40);
    // ~5.3K tokens of a 4,000-word answer at 40 tok/s needs more than 120 s.
    expect(executor.getRetryTimeoutMs(120_000, 0, false, 6_000)).toBe(
      Math.ceil((6_000 / 40) * 1.3) * 1_000,
    );
    // Very large budgets stay bounded.
    expect(executor.getRetryTimeoutMs(120_000, 0, false, 48_000)).toBe(600_000);
    // Small budgets keep the base deadline.
    expect(executor.getRetryTimeoutMs(120_000, 0, false, 1_000)).toBe(120_000);
  });

  it("keeps an output floor for tool-less requests at low observed throughput", () => {
    // Local models report low throughput because elapsed time includes prompt
    // processing; the cap must not shrink to a few hundred tokens.
    const executor = createDeadlineExecutor(8);
    const caps = [0, 1, 2].map((attempt) =>
      executor.applyRetryTokenCap(16_000, attempt, 120_000, false),
    );
    expect(caps.every((cap: number) => cap >= 8_192)).toBe(true);
    expect(new Set(caps).size).toBe(1);
    expect(executor.applyRetryTokenCap(2_000, 0, 120_000, false)).toBe(2_000);
  });

  it("caps tool calls at 48K tokens unless the task set its own limit", () => {
    const executor = createDeadlineExecutor(40);
    expect(executor.applyRetryTokenCap(65_536, 0, 120_000, true)).toBe(48_000);

    executor.task = { ...executor.task, agentConfig: { maxTokens: 65_536 } };
    expect(executor.applyRetryTokenCap(65_536, 0, 120_000, true)).toBe(65_536);
  });

  it("retries an identical timed-out request at most once", async () => {
    vi.useFakeTimers();
    const executor = createRetryExecutor() as Any;
    executor.llmCallSequence = 0;
    executor.providerRetryV2Enabled = true;
    executor.recordObservedOutputThroughput = vi.fn();
    executor.provider = { type: "anthropic", createMessage: vi.fn() };
    executor.modelId = "claude-sonnet-4-6";
    executor.modelKey = "claude-sonnet-4-6";
    executor.providerFailoverIndex = 0;
    executor.providerFailoverSelections = [];
    executor.appendRoutingFallbackStep = vi.fn();
    const requestFn = vi
      .fn()
      .mockRejectedValue(new Error("Chat-mode follow-up response timed out after 120s"));

    const outcome = callAndCapture(executor.callLLMWithRetry(requestFn, "slow chat reply", 5));
    await vi.runAllTimersAsync();

    expect((await outcome).error?.message).toMatch(/timed out/);
    expect(requestFn).toHaveBeenCalledTimes(2);
  });
});

function callAndCapture<T>(promise: Promise<T>): Promise<{ value?: T; error?: Any }> {
  return promise.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
}

describe("TaskExecutor token budget accounting", () => {
  function trackUsage(
    providerType: string,
    modelId: string,
    usage: { inputTokens: number; outputTokens: number; cachedTokens?: number },
  ) {
    const executor = createRetryExecutor() as Any;
    executor.provider = { type: providerType };
    executor.modelId = modelId;
    executor.modelKey = modelId;
    executor.unpricedModelIds = new Set();
    executor.totalInputTokens = 0;
    executor.totalOutputTokens = 0;
    executor.totalCost = 0;
    executor.usageOffsetInputTokens = 0;
    executor.usageOffsetOutputTokens = 0;
    executor.usageOffsetCost = 0;
    executor.iterationCount = 0;
    executor.globalTurnCount = 0;
    executor.lifetimeTurnCount = 0;
    executor.describeCostCap = () => ({ costLimit: null, costLimitSource: "none" });
    (TaskExecutor.prototype as Any).updateTracking.call(
      executor,
      usage.inputTokens,
      usage.outputTokens,
      usage.cachedTokens ?? 0,
      0,
    );
    return {
      budgetTokens: executor.getCumulativeInputTokens() + executor.getCumulativeOutputTokens(),
      cost: executor.getCumulativeCost(),
    };
  }

  it("feeds the token guard the same new tokens for equivalent Anthropic and OpenAI work", () => {
    // One turn over a 100K-token prompt, 90K of it served from the prompt cache.
    const anthropic = trackUsage(
      "anthropic",
      "claude-sonnet-4-6",
      extractAnthropicUsage({
        input_tokens: 10_000,
        output_tokens: 1_000,
        cache_read_input_tokens: 90_000,
      })!,
    );
    const openAI = trackUsage(
      "openai",
      "gpt-5.4",
      fromOpenAICompatibleResponse({
        choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 100_000,
          completion_tokens: 1_000,
          prompt_tokens_details: { cached_tokens: 90_000 },
        },
      }).usage!,
    );

    expect(anthropic.budgetTokens).toBe(11_000);
    expect(openAI.budgetTokens).toBe(11_000);
    expect(anthropic.cost).toBeGreaterThan(0);
    expect(openAI.cost).toBeGreaterThan(0);
  });

  it("never records a negative cost for ChatGPT subscription usage with cache reads", () => {
    const usage = extractPiAiUsage({
      input: 1_000,
      output: 100,
      cacheRead: 90_000,
      cacheWrite: 0,
    })!;
    expect(trackUsage("openai", "gpt-5.4", usage).cost).toBeGreaterThan(0);
  });
});

describe("TaskExecutor Ollama context budget", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("budgets context for the window Ollama runs the model with, not the catalogue window", () => {
    const executor = createRetryExecutor() as Any;
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue({
      type: "ollama",
      createMessage: vi.fn(),
    } as Any);

    executor.applyResolvedProviderSelection({
      providerType: "ollama",
      modelId: "qwen3:32b",
      modelKey: "qwen3:32b",
      llmProfileUsed: "strong",
      resolvedModelKey: "qwen3:32b",
      modelSource: "provider_default",
      warnings: [],
    });

    expect(executor.contextManager.getModelTokenLimit()).toBe(32_768);
  });
});

describe("TaskExecutor planning warmup tool routing", () => {
  it("skips planning warmup tools on OpenRouter failover routes", () => {
    const executor = createRetryExecutor() as Any;
    executor.provider = { type: "openrouter" };
    executor.providerFailoverIndex = 1;
    executor.getEffectivePromptCachingSettings = vi.fn().mockReturnValue({
      mode: "auto",
      surfaceCoverage: { executor: true },
    });

    expect(executor.shouldWarmPlanningPromptCacheWithTools("openrouter-openai", "executor")).toBe(
      false,
    );
  });
});
