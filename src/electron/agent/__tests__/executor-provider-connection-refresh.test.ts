import { afterEach, describe, expect, it, vi } from "vitest";

import { ContextManager } from "../context-manager";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm";
import type { LLMSettings } from "../llm/provider-factory";

const route = {
  providerType: "openai-compatible",
  modelId: "fixture-model",
  modelKey: "fixture-model",
  llmProfileUsed: "cheap",
  resolvedModelKey: "fixture-model",
  modelSource: "provider_default",
  warnings: [],
};

function executorWith(provider: Any, connectionKey: string) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "task-1", title: "Chat", agentConfig: {} };
  executor.provider = provider;
  executor.providerConnection = {
    type: "openai-compatible",
    model: "fixture-model",
    key: connectionKey,
  };
  executor.modelId = "fixture-model";
  executor.modelKey = "fixture-model";
  executor.llmProfileUsed = "cheap";
  executor.resolvedModelKey = "fixture-model";
  executor.contextManager = new ContextManager("fixture-model");
  executor.abortController = new AbortController();
  executor.cancelled = false;
  executor.taskCompleted = false;
  executor.emitEvent = vi.fn();
  executor.logTag = "[Executor:test]";
  executor.getCumulativeInputTokens = vi.fn(() => 0);
  executor.getCumulativeOutputTokens = vi.fn(() => 0);
  executor.getEffectiveExecutionMode = vi.fn(() => "execute");
  return executor;
}

const send = (executor: Any) =>
  executor.createMessageWithTimeout(
    { model: "fixture-model", maxTokens: 64, system: "test", messages: [] },
    1000,
    "Test operation",
  );

describe("TaskExecutor provider connection refresh", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses a picker effort change on the next request of an existing task", async () => {
    const model = "openai/gpt-6.2-sol";
    let settings: LLMSettings = {
      providerType: "openrouter",
      modelKey: model,
      openrouter: { model, apiKey: "fixture", reasoningEffort: "low" },
    };
    vi.spyOn(LLMProviderFactory, "loadSettings").mockImplementation(() => settings);
    const efforts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(body.model).toBe(model);
        efforts.push(body.reasoning?.effort);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Ok" } }] });
      }),
    );
    const executor = executorWith(undefined, "");
    executor.applyResolvedProviderSelection(LLMProviderFactory.resolveTaskModelSelection());
    const request = { model, maxTokens: 64, messages: [{ role: "user", content: "Hello" }] };
    await executor.createMessageWithTimeout(request, 1_000, "Initial turn");
    settings = LLMProviderFactory.applyReasoningEffortSelection(settings, "openrouter", "high");
    await executor.createMessageWithTimeout(request, 1_000, "Follow-up");
    expect(efforts).toEqual(["low", "high"]);
  });

  it("keeps a task's own model options when the saved connection changes", async () => {
    let settings = {
      providerType: "openai-compatible",
      modelKey: "global-model",
      openaiCompatible: {
        apiKey: "before",
        baseUrl: "http://127.0.0.1:9/v1",
        model: "global-model",
      },
    } as LLMSettings;
    vi.spyOn(LLMProviderFactory, "loadSettings").mockImplementation(() => settings);
    const sent: Array<{ key: string | null; effort: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push({
          key: new Headers(init.headers).get("authorization"),
          effort: JSON.parse(String(init.body)).reasoning_effort,
        });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Ok" } }] });
      }),
    );
    const executor = executorWith(undefined, "");
    executor.task.agentConfig = {
      providerType: "openai-compatible",
      modelKey: "fixture-model",
      modelPinned: true,
      modelOptions: { reasoningEffort: "low", contextWindow: 65_536 },
    };
    executor.applyResolvedProviderSelection(
      LLMProviderFactory.resolveTaskModelSelection(executor.task.agentConfig),
    );
    expect(executor.contextManager.getModelTokenLimit()).toBe(65_536);

    await send(executor);
    settings = {
      ...settings,
      openaiCompatible: { ...settings.openaiCompatible, apiKey: "after" },
    };
    await send(executor);
    expect(sent).toEqual([
      { key: "Bearer before", effort: "low" },
      { key: "Bearer after", effort: "low" },
    ]);
  });

  it("plans for the context Trace Engine gives its local models", () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "trace-engine",
      modelKey: "default",
      customProviders: { "trace-engine": { apiKey: "fixture" } },
    } as LLMSettings);
    const windowFor = (modelKey: string, modelOptions?: { contextWindow: number }) => {
      const executor = executorWith(undefined, "");
      executor.task.agentConfig = {
        providerType: "trace-engine",
        modelKey,
        modelPinned: true,
        ...(modelOptions ? { modelOptions } : {}),
      };
      executor.applyResolvedProviderSelection(
        LLMProviderFactory.resolveTaskModelSelection(executor.task.agentConfig),
      );
      return executor.contextManager.getModelTokenLimit();
    };
    expect(windowFor("default")).toBe(16_384);
    expect(windowFor("gemma4:e4b")).toBe(16_384);
    expect(windowFor("gemma4:e4b", { contextWindow: 65_536 })).toBe(65_536);
    expect(windowFor("cloud/openai/gpt-4.1")).toBe(
      new ContextManager("gpt-4.1").getModelTokenLimit(),
    );
  });

  it("rebuilds the client when the saved key or base URL of the same provider changes", async () => {
    const oldProvider = {
      type: "openai-compatible",
      createMessage: vi.fn(async () => ({ content: [] })),
    };
    const newProvider = {
      type: "openai-compatible",
      createMessage: vi.fn(async () => ({ content: [] })),
    };
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai-compatible",
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue(route as Any);
    vi.spyOn(LLMProviderFactory, "providerConnectionKey").mockReturnValue("key-after-edit");
    const create = vi
      .spyOn(LLMProviderFactory, "createProvider")
      .mockReturnValue(newProvider as Any);

    const executor = executorWith(oldProvider, "key-before-edit");
    await send(executor);

    expect(create).toHaveBeenCalledWith({ type: "openai-compatible", model: "fixture-model" });
    expect(oldProvider.createMessage).not.toHaveBeenCalled();
    expect(newProvider.createMessage).toHaveBeenCalledOnce();
    expect(executor.providerConnection.key).toBe("key-after-edit");
  });

  it("keeps the client while the saved connection is unchanged", async () => {
    const provider = {
      type: "openai-compatible",
      createMessage: vi.fn(async () => ({ content: [] })),
    };
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai-compatible",
    } as Any);
    vi.spyOn(LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue(route as Any);
    vi.spyOn(LLMProviderFactory, "providerConnectionKey").mockReturnValue("same-key");
    const create = vi.spyOn(LLMProviderFactory, "createProvider");

    const executor = executorWith(provider, "same-key");
    await send(executor);

    expect(create).not.toHaveBeenCalled();
    expect(provider.createMessage).toHaveBeenCalledOnce();
  });
});

describe("LLMProviderFactory.providerConnectionKey", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const keyFor = (openaiCompatible: Record<string, string>) => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai-compatible",
      modelKey: "fixture-model",
      openaiCompatible,
    } as Any);
    return LLMProviderFactory.providerConnectionKey("openai-compatible", "fixture-model");
  };

  it("changes with the provider's key or base URL and is stable otherwise", () => {
    const base = { apiKey: "key-1", baseUrl: "http://127.0.0.1:1/v1", model: "fixture-model" };
    const original = keyFor(base);
    expect(keyFor({ ...base })).toBe(original);
    expect(keyFor({ ...base, apiKey: "key-2" })).not.toBe(original);
    expect(keyFor({ ...base, baseUrl: "http://127.0.0.1:2/v1" })).not.toBe(original);
    expect(original).not.toContain("key-1");
  });
});
