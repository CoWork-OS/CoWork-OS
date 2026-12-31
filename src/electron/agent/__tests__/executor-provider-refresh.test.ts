import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ContextManager } from "../context-manager";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm";

describe("TaskExecutor provider refresh", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    "counts a successful response exactly once when usage is present=%s",
    async (hasUsage) => {
      const recordLlmTurn = vi.fn();
      const executor = Object.assign(Object.create(TaskExecutor.prototype), {
        _runtime: { recordLlmTurn },
        provider: {
          type: "openai",
          createMessage: vi.fn().mockResolvedValue({
            content: [],
            ...(hasUsage ? { usage: { inputTokens: 1, outputTokens: 1 } } : {}),
          }),
        },
        modelId: "test-model",
        abortController: new AbortController(),
        refreshProviderIfSettingsChanged: vi.fn(),
        emitEvent: vi.fn(),
      });
      await executor.createMessageWithTimeout(
        { model: "test-model", maxTokens: 8, messages: [] },
        1000,
        "test",
      );
      // Usage-bearing responses are counted by updateTracking at their existing callsites.
      expect(recordLlmTurn).toHaveBeenCalledTimes(hasUsage ? 0 : 1);
      executor.provider.createMessage.mockRejectedValue(new Error("provider failed"));
      await expect(
        executor.createMessageWithTimeout(
          { model: "test-model", maxTokens: 8, messages: [] },
          1000,
          "test",
        ),
      ).rejects.toThrow("provider failed");
      expect(recordLlmTurn).toHaveBeenCalledTimes(hasUsage ? 0 : 1);
    },
  );

  it.each([
    ["document", false],
    ["document", true],
    ["canvas", false],
    ["canvas", true],
    ["report", false],
    ["report", true],
  ])("accounts for %s helper turns when usage is present=%s", async (kind, hasUsage) => {
    const recordLlmTurn = vi.fn();
    const updateTracking = vi.fn(() => recordLlmTurn());
    const executor = Object.assign(Object.create(TaskExecutor.prototype), {
      _runtime: { recordLlmTurn },
      task: { id: "accounting-test", title: "test", agentConfig: { autoReportEnabled: true } },
      provider: {
        type: "openai",
        createMessage: vi.fn().mockResolvedValue({
          content: [{ type: "text", text: "<html><body>ok</body></html>" }],
          ...(hasUsage
            ? { usage: { inputTokens: 3, outputTokens: 2, cachedTokens: 1, cacheWriteTokens: 0 } }
            : {}),
        }),
      },
      modelId: "test-model",
      abortController: new AbortController(),
      refreshProviderIfSettingsChanged: vi.fn(),
      emitEvent: vi.fn(),
      updateTracking,
      getContractPrompt: () => "test",
      callLLMWithRetry: (fn: () => Promise<unknown>) => fn(),
      extractTextFromLLMContent: (content: Any[]) =>
        content.map((item) => item.text || "").join(""),
    });
    if (kind === "document") {
      await executor.requestBoundedDocumentAnalysisTurn({
        system: "test",
        prompt: "test",
        label: "test",
        maxTokens: 8,
      });
    } else if (kind === "canvas") {
      expect(await executor.generateCanvasHtml("test")).toContain("<html>");
    } else {
      // Deliberately short output: account for the response, then stop before file creation.
      await executor.autoGenerateReport();
    }
    expect(executor.provider.createMessage).toHaveBeenCalledOnce();
    expect(recordLlmTurn).toHaveBeenCalledOnce();
    expect(updateTracking).toHaveBeenCalledTimes(hasUsage ? 1 : 0);
    if (hasUsage) expect(updateTracking).toHaveBeenCalledWith(3, 2, 1, 0, undefined);
  });

  it("refreshes provider before an LLM call and uses the refreshed model id", async () => {
    const oldProvider = {
      type: "ollama",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };
    const newProvider = {
      type: "minimax-portal",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };

    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "minimax-portal",
      modelId: "mini-max-model",
      modelKey: "gpt-4.1",
      llmProfileUsed: "strong",
      resolvedModelKey: "gpt-4.1",
      modelSource: "provider_default",
    } as Any);
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue(newProvider as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-1",
      title: "Automatic task",
      agentConfig: {},
    };
    executor.provider = oldProvider;
    executor.modelId = "qwen3.5:35b";
    executor.modelKey = "opus-4-5";
    executor.llmProfileUsed = "strong";
    executor.resolvedModelKey = "opus-4-5";
    executor.contextManager = new ContextManager("opus-4-5");
    executor.abortController = new AbortController();
    executor.cancelled = false;
    executor.taskCompleted = false;
    executor.emitEvent = vi.fn();
    executor.logTag = "[Executor:test]";
    executor.getCumulativeInputTokens = vi.fn(() => 0);
    executor.getCumulativeOutputTokens = vi.fn(() => 0);
    executor.getEffectiveExecutionMode = vi.fn(() => "execute");

    await executor.createMessageWithTimeout(
      {
        model: "qwen3.5:35b",
        maxTokens: 64,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );

    expect(oldProvider.createMessage).not.toHaveBeenCalled();
    expect(newProvider.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "mini-max-model",
      }),
    );
    expect(executor.provider).toBe(newProvider);
    expect(executor.modelId).toBe("mini-max-model");
    expect(executor.contextManager).toBeInstanceOf(ContextManager);
    expect(executor.iterationCount).toBe(1);
    expect(executor.globalTurnCount).toBe(1);
    expect(executor.lifetimeTurnCount).toBe(1);
  });

  it("switches to the new global provider even when the task has an older model override", async () => {
    const oldProvider = {
      type: "minimax-portal",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };
    const newProvider = {
      type: "ollama",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };

    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "ollama",
      ollama: { model: "qwen3.5:latest" },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "ollama",
      modelId: "qwen3.5:latest",
      modelKey: "qwen3.5:latest",
      llmProfileUsed: "cheap",
      resolvedModelKey: "qwen3.5:latest",
      modelSource: "provider_default",
      warnings: [],
    } as Any);
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue(newProvider as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-2",
      title: "Automatic task",
      agentConfig: {
        modelKey: "MiniMax-M2.5-highspeed",
      },
    };
    executor.provider = oldProvider;
    executor.modelId = "MiniMax-M2.5-highspeed";
    executor.modelKey = "MiniMax-M2.5-highspeed";
    executor.llmProfileUsed = "strong";
    executor.resolvedModelKey = "MiniMax-M2.5-highspeed";
    executor.contextManager = new ContextManager("MiniMax-M2.5-highspeed");
    executor.abortController = new AbortController();
    executor.cancelled = false;
    executor.taskCompleted = false;
    executor.emitEvent = vi.fn();
    executor.logTag = "[Executor:test]";
    executor.getCumulativeInputTokens = vi.fn(() => 0);
    executor.getCumulativeOutputTokens = vi.fn(() => 0);
    executor.getEffectiveExecutionMode = vi.fn(() => "execute");

    await executor.createMessageWithTimeout(
      {
        model: "MiniMax-M2.5-highspeed",
        maxTokens: 64,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );

    expect(oldProvider.createMessage).not.toHaveBeenCalled();
    expect(newProvider.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "qwen3.5:latest",
      }),
    );
    expect(LLMProviderFactory.resolveTaskModelSelection).toHaveBeenCalledWith(
      expect.not.objectContaining({
        modelKey: "MiniMax-M2.5-highspeed",
      }),
      expect.any(Object),
    );
    expect(executor.provider).toBe(newProvider);
    expect(executor.modelId).toBe("qwen3.5:latest");
  });

  it("switches from the strong planning profile to the cheap execution profile before an LLM call", async () => {
    const oldProvider = {
      type: "openai",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };
    const newProvider = {
      type: "openai",
      createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
    };

    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "openai",
      modelId: "gpt-5.4-mini",
      modelKey: "gpt-5.4-mini",
      llmProfileUsed: "cheap",
      resolvedModelKey: "gpt-5.4-mini",
      modelSource: "profile_model",
      warnings: [],
    } as Any);
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue(newProvider as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-3",
      title: "Build a simple app",
      agentConfig: {
        llmProfileHint: "strong",
      },
    };
    executor.provider = oldProvider;
    executor.modelId = "gpt-5.4";
    executor.modelKey = "gpt-5.4";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "gpt-5.4";
    executor.contextManager = new ContextManager("gpt-5.4");
    executor.abortController = new AbortController();
    executor.cancelled = false;
    executor.taskCompleted = false;
    executor.emitEvent = vi.fn();
    executor.logTag = "[Executor:test]";
    executor.getCumulativeInputTokens = vi.fn(() => 0);
    executor.getCumulativeOutputTokens = vi.fn(() => 0);
    executor.getEffectiveExecutionMode = vi.fn(() => "execute");

    await executor.createMessageWithTimeout(
      {
        model: "gpt-5.4",
        maxTokens: 64,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );

    expect(LLMProviderFactory.resolveTaskModelSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        llmProfileHint: "strong",
      }),
      expect.objectContaining({
        forceProfile: "cheap",
      }),
    );
    expect(oldProvider.createMessage).not.toHaveBeenCalled();
    expect(newProvider.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-5.4-mini",
      }),
    );
    expect(executor.modelId).toBe("gpt-5.4-mini");
    expect(executor.llmProfileUsed).toBe("cheap");
  });

  it("does not revert an active failover route back to the primary settings route", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openrouter",
      modelKey: "openrouter/free",
      openrouter: {
        apiKey: "openrouter-key",
        model: "minimax/minimax-m2.5:free",
      },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "openrouter",
      modelId: "minimax/minimax-m2.5:free",
      modelKey: "minimax/minimax-m2.5:free",
      llmProfileUsed: "cheap",
      resolvedModelKey: "minimax/minimax-m2.5:free",
      modelSource: "provider_default",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-failover-refresh",
      title: "Automatic task",
      agentConfig: {},
    };
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "qwen/qwen3.6-plus:free";
    executor.modelKey = "qwen/qwen3.6-plus:free";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "qwen/qwen3.6-plus:free";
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
        modelSource: "explicit_override",
        warnings: [],
      },
    ];
    executor.providerFailoverIndex = 1;
    executor.providerFailoverPreserveUntil = Date.now() + 60_000;
    executor.cachedLlmSettings = null;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn();
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);

    executor.refreshProviderIfSettingsChanged();

    expect(executor.applyResolvedProviderSelection).not.toHaveBeenCalled();
    expect(executor.rebuildProviderFailoverSelections).not.toHaveBeenCalled();
    expect(executor.provider.type).toBe("openrouter");
    expect(executor.modelId).toBe("qwen/qwen3.6-plus:free");
  });

  it("returns to the primary route after the failover cooldown expires", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openrouter",
      modelKey: "openrouter/free",
      openrouter: {
        apiKey: "openrouter-key",
        model: "minimax/minimax-m2.5:free",
      },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "openrouter",
      modelId: "minimax/minimax-m2.5:free",
      modelKey: "minimax/minimax-m2.5:free",
      llmProfileUsed: "cheap",
      resolvedModelKey: "minimax/minimax-m2.5:free",
      modelSource: "provider_default",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-failover-retry-primary",
      title: "Automatic task",
      agentConfig: {},
    };
    executor.provider = { type: "openrouter", createMessage: vi.fn() };
    executor.modelId = "qwen/qwen3.6-plus:free";
    executor.modelKey = "qwen/qwen3.6-plus:free";
    executor.llmProfileUsed = "cheap";
    executor.resolvedModelKey = "qwen/qwen3.6-plus:free";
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
        modelSource: "explicit_override",
        warnings: [],
      },
    ];
    executor.providerFailoverIndex = 1;
    executor.providerFailoverPreserveUntil = Date.now() - 1;
    executor.cachedLlmSettings = null;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn();
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);

    executor.refreshProviderIfSettingsChanged();

    expect(executor.applyResolvedProviderSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        providerType: "openrouter",
        modelId: "minimax/minimax-m2.5:free",
      }),
    );
    expect(executor.rebuildProviderFailoverSelections).toHaveBeenCalledWith(
      expect.objectContaining({
        providerType: "openrouter",
        modelId: "minimax/minimax-m2.5:free",
      }),
      "cheap",
    );
  });

  it("passes stream callbacks for Azure chat and execute modes", async () => {
    const makeExecutor = (providerType: string, executionMode: string) => {
      const provider = {
        type: providerType,
        createMessage: vi.fn(async () => ({ content: [], usage: undefined })),
      };

      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = {
        id: "task-stream",
        title: "Stream test",
        agentConfig: {},
      };
      executor.provider = provider;
      executor.modelId = "gpt-4o";
      executor.abortController = new AbortController();
      executor.cancelled = false;
      executor.taskCompleted = false;
      executor.emitEvent = vi.fn();
      executor.logTag = "[Executor:test]";
      executor.getCumulativeInputTokens = vi.fn(() => 0);
      executor.getCumulativeOutputTokens = vi.fn(() => 0);
      executor.refreshProviderIfSettingsChanged = vi.fn();
      executor.getEffectiveExecutionMode = vi.fn().mockReturnValue(executionMode);
      return { executor, provider };
    };

    const azureChat = makeExecutor("azure", "chat");
    await azureChat.executor.createMessageWithTimeout(
      {
        model: "gpt-4o",
        maxTokens: 32,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );
    expect((azureChat.provider.createMessage as Any).mock.calls[0][0].onStreamProgress).toEqual(
      expect.any(Function),
    );

    const azureExecute = makeExecutor("azure", "execute");
    await azureExecute.executor.createMessageWithTimeout(
      {
        model: "gpt-4o",
        maxTokens: 32,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );
    expect((azureExecute.provider.createMessage as Any).mock.calls[0][0].onStreamProgress).toEqual(
      expect.any(Function),
    );

    const openaiChat = makeExecutor("openai", "chat");
    await openaiChat.executor.createMessageWithTimeout(
      {
        model: "gpt-4o",
        maxTokens: 32,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );
    expect(
      (openaiChat.provider.createMessage as Any).mock.calls[0][0].onStreamProgress,
    ).toBeUndefined();
  });

  it("forwards Azure execute stream text into llm_streaming events", async () => {
    const provider = {
      type: "azure",
      createMessage: vi.fn(async (request: Any) => {
        request.onStreamProgress?.({
          inputTokens: 11,
          outputTokens: 7,
          outputChars: 28,
          elapsedMs: 240,
          streaming: true,
          text: "Checking the repo state first.",
        });
        return { content: [], usage: undefined };
      }),
    };

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-stream-text",
      title: "Stream text test",
      agentConfig: {},
    };
    executor.provider = provider;
    executor.modelId = "gpt-4o";
    executor.abortController = new AbortController();
    executor.cancelled = false;
    executor.taskCompleted = false;
    executor.emitEvent = vi.fn();
    executor.logTag = "[Executor:test]";
    executor.getCumulativeInputTokens = vi.fn(() => 3);
    executor.getCumulativeOutputTokens = vi.fn(() => 5);
    executor.refreshProviderIfSettingsChanged = vi.fn();
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");

    await executor.createMessageWithTimeout(
      {
        model: "gpt-4o",
        maxTokens: 32,
        system: "test",
        messages: [],
      },
      1000,
      "Test operation",
    );

    expect(executor.emitEvent).toHaveBeenCalledWith(
      "llm_streaming",
      expect.objectContaining({
        text: "Checking the repo state first.",
        streaming: true,
        totalInputTokens: 14,
        totalOutputTokens: 12,
      }),
    );
  });

  it("does not start a report generator that could add a file to a task checkout", async () => {
    const request = vi.fn();
    const executor = Object.assign(Object.create(TaskExecutor.prototype), {
      task: {
        id: "branch",
        worktreePath: "/sample/branch",
        agentConfig: { autoReportEnabled: true },
      },
      getContractPrompt: request,
      createMessageWithTimeout: request,
    });
    await executor.autoGenerateReport();
    expect(request).not.toHaveBeenCalled();
  });

  it("includes final result facts and labels recovered steps in the auto-report prompt", async () => {
    const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-auto-report-"));
    const finalAnswer =
      "Verified 3 unique attendees and 10 total tickets. City totals: Lisbon 3, Porto 3, Porto, Norte 4.";
    const report =
      "## Summary\n- Created and verified the attendee summary.\n\n## What Was Done\n- Read the CSV.\n\n## Issues Encountered\n- The calculation step recovered.\n\n## Results\n- 3 attendees, 10 tickets.";
    let reportPrompt = "";
    const response = { content: [{ type: "text", text: report }] };
    const executor = Object.assign(Object.create(TaskExecutor.prototype), {
      daemon: {
        getTask: () => ({
          id: "auto-re",
          runId: "run-1",
          status: "completed",
          terminalStatus: "ok",
        }),
      },
      task: {
        id: "auto-re",
        runId: "run-1",
        title: "Attendee Summary Report",
        prompt: "Read the CSV and summarize attendee totals.",
        resultSummary: "Created attendees-summary.md and verified the read-back.",
        agentConfig: { autoReportEnabled: true },
        createdAt: Date.now() - 60_000,
      },
      workspace: {
        id: "auto-report-workspace",
        path: workspacePath,
        isTemp: true,
        permissions: { read: true, write: true, delete: true, network: false, shell: false },
      },
      plan: {
        steps: [
          {
            id: "calculate",
            description: "Calculate attendee and ticket totals.",
            status: "failed",
            error: "The step stopped at a limitation statement.",
          },
          {
            id: "recover-calculate",
            description: "Recalculate from the CSV rows.",
            status: "completed",
          },
        ],
      },
      bestKnownOutcome: { resultSummary: finalAnswer },
      lastNonVerificationOutput: finalAnswer,
      lastAssistantOutput: finalAnswer,
      lastAssistantText: finalAnswer,
      conversationHistory: [{ role: "assistant", content: [{ type: "text", text: finalAnswer }] }],
      modelId: "test-model",
      logTag: "[Executor:auto-report-test]",
      callLLMWithRetry: (fn: () => Promise<unknown>) => fn(),
      createMessageWithTimeout: vi.fn(async (request: Any) => {
        reportPrompt = String(request.messages?.[0]?.content?.[0]?.text || "");
        return response;
      }),
      getContractPrompt: () => "Read the CSV and summarize attendee totals.",
      getResolvedRecoveredFailureStepIds: () => ["calculate"],
      extractTextFromLLMContent: (content: Any[]) =>
        content.map((item) => item.text || "").join(""),
      emitEvent: vi.fn(),
      updateTracking: vi.fn(),
    });

    try {
      await executor.autoGenerateReport();

      expect(reportPrompt).toContain(finalAnswer);
      expect(reportPrompt).toContain("Recovered steps:");
      expect(reportPrompt).toContain("Calculate attendee and ticket totals.");
      expect(reportPrompt).not.toContain("Failed steps:\n- Calculate attendee and ticket totals.");
      expect(
        fs.readFileSync(path.join(workspacePath, ".cowork", "cowork-report-auto-re.md"), "utf8"),
      ).toBe(report);
    } finally {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("keeps a pinned thread model on its own provider and notes the handoff once", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      openai: { apiKey: "openai-key", model: "gpt-4o" },
      anthropic: { apiKey: "anthropic-key" },
    } as Any);
    const resolveSpy = vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "anthropic",
      modelId: "claude-opus-4-5",
      modelKey: "opus-4-5",
      llmProfileUsed: "cheap",
      resolvedModelKey: "opus-4-5",
      modelSource: "explicit_override",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-thread-model",
      title: "Bot conversation",
      agentConfig: { providerType: "anthropic", modelKey: "opus-4-5", modelPinned: true },
    };
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o";
    executor.llmProfileUsed = "cheap";
    executor.providerFailoverIndex = 0;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
    });
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => true);
    executor.conversationHistory = [
      { role: "user", content: "Find the latest release notes" },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "web_search", input: {} }],
      },
    ];

    executor.refreshProviderIfSettingsChanged();

    // The global provider differs, but the pinned thread model is not dropped.
    expect(resolveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ modelKey: "opus-4-5", modelPinned: true }),
      expect.any(Object),
    );
    expect(executor.provider.type).toBe("anthropic");
    expect(executor.modelId).toBe("claude-opus-4-5");

    const note = executor.takeModelHandoffNote();
    expect(note).toContain("openai/gpt-4o");
    expect(note).toContain("anthropic/claude-opus-4-5");
    expect(note).toContain("turn 1: web_search");
    expect(executor.takeModelHandoffNote()).toBeNull();
  });

  it("does not note a handoff for a model change on the same provider", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "anthropic",
      anthropic: { apiKey: "anthropic-key" },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "anthropic",
      modelId: "claude-opus-4-5",
      modelKey: "opus-4-5",
      llmProfileUsed: "cheap",
      resolvedModelKey: "opus-4-5",
      modelSource: "explicit_override",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-thread-model-same-provider",
      title: "Bot conversation",
      agentConfig: { providerType: "anthropic", modelKey: "opus-4-5", modelPinned: true },
    };
    executor.provider = { type: "anthropic", createMessage: vi.fn() };
    executor.modelId = "claude-sonnet-4-5";
    executor.llmProfileUsed = "cheap";
    executor.providerFailoverIndex = 0;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.modelId = selection.modelId;
    });
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => true);
    executor.conversationHistory = [];

    executor.refreshProviderIfSettingsChanged();

    expect(executor.modelId).toBe("claude-opus-4-5");
    expect(executor.takeModelHandoffNote()).toBeNull();
  });

  it("does not note a handoff for a global provider switch on an unpinned task", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "anthropic",
      anthropic: { apiKey: "anthropic-key" },
      openai: { apiKey: "openai-key", model: "gpt-4o" },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "anthropic",
      modelId: "claude-opus-4-5",
      modelKey: "opus-4-5",
      llmProfileUsed: "cheap",
      resolvedModelKey: "opus-4-5",
      modelSource: "provider_default",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "task-global-switch", title: "Task", agentConfig: {} };
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o";
    executor.llmProfileUsed = "cheap";
    executor.providerFailoverIndex = 0;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
    });
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);
    executor.conversationHistory = [];
    // A note left over from an earlier switch is dropped by the next route change.
    executor.pendingModelHandoff = {
      from: { providerType: "gemini", modelId: "g" },
      to: { providerType: "openai", modelId: "gpt-4o" },
    };

    executor.refreshProviderIfSettingsChanged();

    expect(executor.provider.type).toBe("anthropic");
    expect(executor.takeModelHandoffNote()).toBeNull();
  });

  it("runs a bot's conversation on the bot's model, below the conversation's own pick", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      openai: { apiKey: "openai-key", model: "gpt-4o" },
      anthropic: { apiKey: "anthropic-key" },
    } as Any);
    const resolveSpy = vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "anthropic",
      modelId: "claude-opus-4-5",
      modelKey: "opus-4-5",
      llmProfileUsed: "cheap",
      resolvedModelKey: "opus-4-5",
      modelSource: "explicit_override",
      warnings: [],
    } as Any);
    let role: Any = { id: "role-1", modelKey: "opus-4-5", providerType: "anthropic" };

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-bot-model",
      title: "Bot conversation",
      assignedAgentRoleId: "role-1",
      agentConfig: { botConversation: true, modelKey: "stale-copy" },
    };
    executor.daemon = { getAgentRoleById: vi.fn(() => role) };
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o";
    executor.llmProfileUsed = "cheap";
    executor.providerFailoverIndex = 0;
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn();
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => true);
    executor.conversationHistory = [];

    executor.refreshProviderIfSettingsChanged();
    // The global provider differs, yet the bot's model is kept, not dropped.
    expect(resolveSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        providerType: "anthropic",
        modelKey: "opus-4-5",
        modelPinned: true,
      }),
      expect.any(Object),
    );

    // The person picked a model for this conversation: that wins over the bot's.
    executor.task.agentConfig = {
      botConversation: true,
      providerType: "openai",
      modelKey: "gpt-4o-mini",
      modelPinned: true,
    };
    executor.refreshProviderIfSettingsChanged();
    expect(resolveSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerType: "openai", modelKey: "gpt-4o-mini" }),
      expect.any(Object),
    );

    // No pick and the bot's model cleared: back to the global model.
    executor.task.agentConfig = { botConversation: true, modelKey: "stale-copy" };
    role = { id: "role-1", modelKey: null, providerType: null };
    executor.refreshProviderIfSettingsChanged();
    expect(resolveSpy).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ modelPinned: true }),
      expect.any(Object),
    );
  });

  it("notes a handoff when a bot's own model moves its conversation to another provider", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      openai: { apiKey: "openai-key", model: "gpt-4o" },
      anthropic: { apiKey: "anthropic-key" },
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "anthropic",
      modelId: "claude-opus-4-5",
      modelKey: "opus-4-5",
      llmProfileUsed: "cheap",
      resolvedModelKey: "opus-4-5",
      modelSource: "explicit_override",
      warnings: [],
    } as Any);

    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-bot-handoff",
      title: "Bot conversation",
      assignedAgentRoleId: "role-1",
      agentConfig: { botConversation: true },
    };
    executor.daemon = {
      getAgentRoleById: vi.fn(() => ({
        id: "role-1",
        modelKey: "opus-4-5",
        providerType: "anthropic",
      })),
    };
    executor.provider = { type: "openai", createMessage: vi.fn() };
    executor.modelId = "gpt-4o";
    executor.llmProfileUsed = "cheap";
    executor.modelKey = "gpt-4o";
    executor.logTag = "[Executor:test]";
    executor.emitEvent = vi.fn();
    executor.emitRoutingState = vi.fn();
    executor.applyResolvedProviderSelection = vi.fn((selection: Any) => {
      executor.provider = { type: selection.providerType, createMessage: vi.fn() };
      executor.modelId = selection.modelId;
    });
    executor.rebuildProviderFailoverSelections = vi.fn();
    executor.isVerificationTaskRoute = vi.fn(() => false);
    executor.hasExplicitTaskRouteOverride = vi.fn(() => false);
    executor.conversationHistory = [];

    executor.refreshProviderIfSettingsChanged();

    expect(executor.provider.type).toBe("anthropic");
    expect(executor.takeModelHandoffNote()).not.toBeNull();
  });
});
