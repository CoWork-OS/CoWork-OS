import { afterEach, describe, expect, it, vi } from "vitest";

import type { TaskModelOptions } from "../../../../shared/types";
import { ContextManager } from "../../context-manager";
import { resolveOutputTokenBudget } from "../output-token-policy";
import { LLMProviderFactory } from "../provider-factory";
import type { LLMMessage, LLMReasoningItem, LLMRequest } from "../types";

const MODEL = "glm-5.3-flash";

function completion(message: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", ...message }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function provider(modelOptions?: TaskModelOptions, reasoningEffort?: "low" | "max") {
  return LLMProviderFactory.createProviderFromConfig({
    type: "openai-compatible",
    model: MODEL,
    openaiCompatibleApiKey: "fixture",
    openaiCompatibleBaseUrl: "http://127.0.0.1:9/v1",
    reasoningEffort,
    ...(modelOptions ? { modelOptions } : {}),
  });
}

function request(messages: LLMMessage[] = [{ role: "user", content: "hello" }]): LLMRequest {
  return { model: MODEL, maxTokens: 1_024, system: "system", messages };
}

function stubFetch(message: Record<string, unknown> = { content: "ok" }) {
  const fetchMock = vi.fn().mockImplementation(async () => completion(message));
  vi.stubGlobal("fetch", fetchMock);
  return () => {
    const [, init] = fetchMock.mock.lastCall as [string, RequestInit];
    return JSON.parse(String(init.body));
  };
}

describe("task model options on a custom endpoint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends the effort the task asked for", async () => {
    const body = stubFetch();
    const route = provider({ reasoningEffort: "max" }, "max");
    await route.createMessage(request());

    expect(body().reasoning_effort).toBe("max");
    expect(route.getOutputBudgetSettings?.(MODEL)?.reasoningEffort).toBe("max");
  });

  it("leaves a saved effort out, because the server may not know the field", async () => {
    const body = stubFetch();
    await provider(undefined, "low").createMessage(request());

    expect(body()).not.toHaveProperty("reasoning_effort");
  });

  it("sends earlier reasoning back only when the task turned it on", async () => {
    const body = stubFetch({ content: "ok", reasoning_content: "thought" });
    const plain = await provider().createMessage(request());
    expect(plain.reasoning).toBeUndefined();

    const replaying = provider({ replayReasoning: true });
    const first = await replaying.createMessage(request());
    const reasoning = first.reasoning as LLMReasoningItem[];
    expect(reasoning).toHaveLength(1);

    await replaying.createMessage(
      request([
        { role: "user", content: "hello" },
        { role: "assistant", content: first.content, reasoning } as LLMMessage,
        { role: "user", content: "go on" },
      ]),
    );
    const assistant = body().messages.find((m: { role: string }) => m.role === "assistant");
    expect(assistant.reasoning_content).toBe("thought");
  });
});

describe("a context window given by the task", () => {
  function budget(contextManager: ContextManager, taskMaxTokens: number) {
    return resolveOutputTokenBudget({
      providerType: "openai-compatible",
      modelId: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      system: "system",
      contextManager,
      requestKind: "agentic_main",
      phase: "initial",
      taskMaxTokens,
    });
  }

  it("replaces the default for a model CoWork does not know", () => {
    expect(new ContextManager("inkling-2-mini").getModelTokenLimit()).toBe(100_000);
    expect(
      new ContextManager("inkling-2-mini", { contextWindow: 262_144 }).getModelTokenLimit(),
    ).toBe(262_144);
  });

  it("wins over the catalogue in both directions", () => {
    expect(new ContextManager("gpt-4o", { contextWindow: 32_768 }).getModelTokenLimit()).toBe(
      32_768,
    );
    const small = budget(new ContextManager("gpt-4o", { contextWindow: 8_192 }), 16_000);
    expect(small.chosenBudget).toBeLessThan(8_192);
    expect(small.limitingFactor).toBe("context");
    const large = budget(new ContextManager("gpt-4o", { contextWindow: 1_000_000 }), 16_000);
    expect(large.contextLimit).toBeGreaterThan(900_000);
  });
});
