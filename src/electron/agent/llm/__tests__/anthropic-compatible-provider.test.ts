import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appendAssistantResponseToConversation } from "../../executor-loop-utils";
import { AnthropicCompatibleProvider } from "../anthropic-compatible-provider";
import { AzureAnthropicProvider } from "../azure-anthropic-provider";
import type { LLMMessage, LLMRequest } from "../types";

function mockUnauthorizedResponse(message = "unauthorized"): Response {
  return {
    ok: false,
    status: 401,
    statusText: "Unauthorized",
    json: vi.fn().mockResolvedValue({ error: { message } }),
  } as unknown as Response;
}

describe("AnthropicCompatibleProvider URL resolution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses /v1/messages when base URL has no version segment", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockUnauthorizedResponse());
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "minimax-portal",
      providerName: "MiniMax Portal",
      apiKey: "minimax-test",
      baseUrl: "https://api.minimax.io/anthropic",
      defaultModel: "MiniMax-M2.1",
    });

    await provider.testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.minimax.io/anthropic/v1/messages",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("uses /messages when base URL already ends with /v1", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockUnauthorizedResponse());
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "qwen-portal",
      providerName: "Qwen",
      apiKey: "qwen-test",
      baseUrl: "https://portal.qwen.ai/v1",
      defaultModel: "qwen-model",
    });

    await provider.testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://portal.qwen.ai/v1/messages",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("uses the base URL directly when it already ends with /messages", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockUnauthorizedResponse());
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/custom/messages",
      defaultModel: "custom-model",
    });

    await provider.testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/custom/messages",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("sends bearer auth alongside x-api-key for compatible gateways", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockUnauthorizedResponse());
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "custom-model",
    });

    await provider.testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/anthropic/v1/messages",
      expect.objectContaining({
        headers: expect.objectContaining({
          "x-api-key": "test-key",
          Authorization: "Bearer test-key",
        }),
      }),
    );
  });

  it("surfaces simple gateway error strings during connection tests", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 402,
        statusText: "Payment Required",
        json: vi.fn().mockResolvedValue({
          error: "Insufficient balance",
          status: 402,
        }),
      } as unknown as Response),
    );

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "custom-model",
    });

    await expect(provider.testConnection()).resolves.toEqual({
      success: false,
      error: "Insufficient balance",
    });
  });

  it("uses /v1/models when refreshing models from an unversioned Anthropic-compatible base URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        data: [{ id: "MiniMax-M2.5", display_name: "MiniMax M2.5" }],
      }),
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "minimax-portal",
      providerName: "MiniMax Portal",
      apiKey: "minimax-test",
      baseUrl: "https://api.minimax.io/anthropic",
      defaultModel: "MiniMax-M2.1",
    });

    await expect(provider.getAvailableModels()).resolves.toEqual([
      { id: "MiniMax-M2.5", name: "MiniMax M2.5" },
    ]);

    expect(fetchMock).toHaveBeenCalledWith("https://api.minimax.io/anthropic/v1/models", {
      headers: {
        "anthropic-version": "2023-06-01",
        "x-api-key": "minimax-test",
        Authorization: "Bearer minimax-test",
      },
    });
  });
});

describe("AnthropicCompatibleProvider tool sequencing", () => {
  let capturedBody: Any = null;

  beforeEach(() => {
    capturedBody = null;
    vi.restoreAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
        return {
          ok: true,
          json: async () => ({
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
        } as Response;
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("omits orphan tool_result blocks before provider conversion", async () => {
    const provider = new AnthropicCompatibleProvider({
      type: "minimax-portal",
      providerName: "MiniMax Portal",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "MiniMax-M2.5-highspeed",
    });

    const request: LLMRequest = {
      model: "MiniMax-M2.5-highspeed",
      maxTokens: 64,
      system: "system",
      messages: [
        { role: "user", content: "start" },
        { role: "assistant", content: [{ type: "text", text: "done" }] },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "missing_tool_use",
              content: '{"error":"orphan"}',
              is_error: true,
            },
          ],
        },
      ],
    };

    await provider.createMessage(request);

    expect(capturedBody.messages).toHaveLength(2);
    expect(capturedBody.messages[1]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    });
  });

  it("never ends a request with an assistant prefill turn for Claude models that reject it", async () => {
    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "claude-opus-4-6",
    });

    await provider.createMessage({
      model: "claude-opus-4-6",
      maxTokens: 64,
      system: "system",
      messages: [
        { role: "user", content: "start" },
        { role: "assistant", content: [{ type: "text", text: "partial" }] },
      ],
    });

    expect(capturedBody.messages.at(-1).role).toBe("user");
    expect(capturedBody.messages.at(-2)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "partial" }],
    });
  });

  it("omits assistant tool_use blocks when the next user turn does not immediately return a matching tool_result", async () => {
    const provider = new AnthropicCompatibleProvider({
      type: "minimax-portal",
      providerName: "MiniMax Portal",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "MiniMax-M2.5-highspeed",
    });

    const request: LLMRequest = {
      model: "MiniMax-M2.5-highspeed",
      maxTokens: 64,
      system: "system",
      messages: [
        { role: "user", content: "start" },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "tool_missing_result",
              name: "read_file",
              input: { path: "a.ts" },
            },
          ],
        },
        { role: "user", content: "no tool results here" },
      ],
    };

    await provider.createMessage(request);

    expect(capturedBody.messages).toEqual([
      { role: "user", content: "start" },
      { role: "user", content: "no tool results here" },
    ]);
  });
});

describe("AnthropicCompatibleProvider prompt caching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("serializes automatic prompt caching and normalizes cache usage", async () => {
    let capturedBody: Any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
        return {
          ok: true,
          json: async () => ({
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: {
              input_tokens: 100,
              output_tokens: 25,
              cache_read_input_tokens: 60,
              cache_creation_input_tokens: 40,
            },
          }),
        } as Response;
      }),
    );

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "claude-sonnet-4-5",
    });

    const response = await provider.createMessage({
      model: "claude-sonnet-4-5",
      maxTokens: 128,
      system: "legacy system",
      systemBlocks: [
        {
          text: "Stable instructions",
          scope: "session",
          cacheable: true,
          stableKey: "identity:1",
        },
        {
          text: "Current time: 2026-04-04T10:00:00Z",
          scope: "turn",
          cacheable: false,
          stableKey: "time:1",
        },
      ],
      promptCache: {
        mode: "anthropic_auto",
        ttl: "5m",
        explicitRecentMessages: 3,
      },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(capturedBody.cache_control).toEqual({ type: "ephemeral" });
    expect(capturedBody.system).toEqual([
      { type: "text", text: "Stable instructions", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Current time: 2026-04-04T10:00:00Z" },
    ]);
    expect(response.usage).toEqual({
      // Inclusive usage contract: 100 uncached + 60 cache reads + 40 cache writes.
      inputTokens: 200,
      outputTokens: 25,
      cachedTokens: 60,
      cacheWriteTokens: 40,
    });
  });

  it("downgrades unsupported automatic caching to explicit cache breakpoints", async () => {
    const requestBodies: Any[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        requestBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
        return {
          ok: false,
          status: 400,
          statusText: "Bad Request",
          json: async () => ({
            error: {
              message: "cache_control is not supported on this endpoint",
            },
          }),
        } as Response;
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        requestBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
        return {
          ok: true,
          json: async () => ({
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
          }),
        } as Response;
      });
    vi.stubGlobal("fetch", fetchMock);

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "claude-sonnet-4-5",
    });

    await provider.createMessage({
      model: "claude-sonnet-4-5",
      maxTokens: 128,
      system: "legacy system",
      systemBlocks: [
        {
          text: "Stable instructions",
          scope: "session",
          cacheable: true,
          stableKey: "identity:1",
        },
        {
          text: "Current time: 2026-04-04T10:00:00Z",
          scope: "turn",
          cacheable: false,
          stableKey: "time:1",
        },
      ],
      promptCache: {
        mode: "anthropic_auto",
        ttl: "5m",
        explicitRecentMessages: 3,
      },
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: [{ type: "text", text: "hi" }] },
        { role: "user", content: "continue" },
      ],
    });

    expect(requestBodies[0].cache_control).toEqual({ type: "ephemeral" });
    expect(requestBodies[1].cache_control).toBeUndefined();
    expect(requestBodies[1].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(requestBodies[1].messages[0].content[0].cache_control).toEqual({ type: "ephemeral" });
    expect(requestBodies[1].messages[1].content[0].cache_control).toEqual({ type: "ephemeral" });
    expect(requestBodies[1].messages[2].content[0].cache_control).toEqual({ type: "ephemeral" });
  });

  it("does not send managed prompt-cache controls to NanoGPT", async () => {
    let capturedBody: Any = null;
    let capturedHeaders: HeadersInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
        capturedHeaders = init?.headers;
        return {
          ok: true,
          json: async () => ({
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
          }),
        } as Response;
      }),
    );

    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://nano-gpt.com/api/v1",
      defaultModel: "moonshotai/kimi-k2.6:thinking",
    });

    await provider.createMessage({
      model: "moonshotai/kimi-k2.6:thinking",
      maxTokens: 4096,
      system: "legacy system",
      systemBlocks: [
        {
          text: "Stable instructions",
          scope: "session",
          cacheable: true,
          stableKey: "identity:1",
        },
      ],
      promptCache: {
        mode: "anthropic_auto",
        ttl: "5m",
        explicitRecentMessages: 3,
      },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(capturedBody.cache_control).toBeUndefined();
    expect(capturedBody.system).toEqual([{ type: "text", text: "Stable instructions" }]);
    expect(capturedBody.messages).toEqual([{ role: "user", content: "hello" }]);
    expect(capturedHeaders).toEqual(
      expect.objectContaining({
        "x-api-key": "test-key",
        Authorization: "Bearer test-key",
      }),
    );
  });
});

describe("AnthropicCompatibleProvider stop reasons", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["refusal", "refusal"],
    ["model_context_window_exceeded", "max_tokens"],
    ["pause_turn", "max_tokens"],
  ])("maps the %s stop reason to %s", async (stopReason, expected) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          content: [{ type: "text", text: "partial" }],
          stop_reason: stopReason,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      })),
    );
    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "claude-sonnet-4-6",
    });

    const response = await provider.createMessage({
      model: "claude-sonnet-4-6",
      maxTokens: 64,
      system: "system",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(response.stopReason).toBe(expected);
  });
});

describe("Anthropic-compatible thinking", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const toolTurn = [
    { type: "thinking", thinking: "", signature: "sig-compat" },
    { type: "tool_use", id: "tool-1", name: "read_file", input: { path: "a.ts" } },
  ];

  function okResponse(content: unknown[], stopReason = "end_turn") {
    return {
      ok: true,
      json: async () => ({
        content,
        stop_reason: stopReason,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    };
  }

  function sentBodies(fetchMock: ReturnType<typeof vi.fn>): Any[] {
    return fetchMock.mock.calls.map((call: Any[]) => JSON.parse(call[1].body));
  }

  function azureProvider(effort?: LLMRequest["reasoningEffort"]) {
    return new AzureAnthropicProvider({
      type: "azure-anthropic",
      model: "claude-opus-4-6",
      azureAnthropicApiKey: "azure-key",
      azureAnthropicEndpoint: "https://example.openai.azure.com",
      azureAnthropicDeployment: "claude-opus-4-6",
      ...(effort ? { azureAnthropicReasoningEffort: effort } : {}),
    });
  }

  it("sends adaptive thinking and the saved effort to Claude models on Azure Anthropic", async () => {
    const fetchMock = vi.fn(async () => okResponse([{ type: "text", text: "ok" }]));
    vi.stubGlobal("fetch", fetchMock);

    await azureProvider("high").createMessage({
      model: "claude-opus-4-6",
      maxTokens: 16_000,
      system: "system",
      messages: [{ role: "user", content: "hello" }],
    });

    const [body] = sentBodies(fetchMock);
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("tool_choice");
  });

  it("uses Foundry's xhigh effort and returns a Fable 5.2 tool result", async () => {
    const model = "claude-fable-5-2";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(toolTurn, "tool_use"))
      .mockResolvedValueOnce(okResponse([{ type: "text", text: "done" }]));
    vi.stubGlobal("fetch", fetchMock);
    const provider = azureProvider("max");
    const request: LLMRequest = {
      model,
      maxTokens: 16_000,
      messages: [{ role: "user", content: "Read a.ts" }],
      tools: [{ name: "read_file", description: "Read fixture", input_schema: { type: "object" } }],
    };
    const first = await provider.createMessage(request);
    await provider.createMessage({
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: first.content, reasoning: first.reasoning },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tool-1", content: "fixture" }],
        },
      ],
    });
    const [firstRequest, secondRequest] = sentBodies(fetchMock);
    expect(firstRequest).toMatchObject({
      model,
      thinking: { type: "adaptive" },
      output_config: { effort: "xhigh" },
    });
    expect(secondRequest.messages.slice(1)).toEqual([
      { role: "assistant", content: toolTurn },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-1", content: "fixture" }],
      },
    ]);
  });

  it("sends no thinking parameters to generic Anthropic-compatible endpoints", async () => {
    const fetchMock = vi.fn(async () => okResponse([{ type: "text", text: "ok" }]));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new AnthropicCompatibleProvider({
      type: "anthropic-compatible",
      providerName: "Anthropic-Compatible",
      apiKey: "test-key",
      baseUrl: "https://example.com/anthropic",
      defaultModel: "claude-opus-4-6",
    });

    await provider.createMessage({
      model: "claude-opus-4-6",
      maxTokens: 16_000,
      system: "system",
      messages: [{ role: "user", content: "hello" }],
      reasoningEffort: "high",
    });

    const [body] = sentBodies(fetchMock);
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("output_config");
    expect(body.max_tokens).toBe(16_000);
  });

  it("replays an endpoint's thinking blocks to the same model and strips them elsewhere", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(toolTurn, "tool_use"))
      .mockResolvedValue(okResponse([{ type: "text", text: "done" }]));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new AnthropicCompatibleProvider({
      type: "minimax-portal",
      providerName: "MiniMax Portal",
      apiKey: "minimax-test",
      baseUrl: "https://api.minimax.io/anthropic",
      defaultModel: "MiniMax-M2.1",
    });
    const messages: LLMMessage[] = [{ role: "user", content: "Read a.ts" }];
    const base = { maxTokens: 1_000, system: "system" };

    const first = await provider.createMessage({ ...base, model: "MiniMax-M2.1", messages });
    expect(first.content).toEqual([toolTurn[1]]);
    appendAssistantResponseToConversation(messages, first, 0);
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tool-1", content: "contents" }],
    });

    await provider.createMessage({ ...base, model: "MiniMax-M2.1", messages });
    await provider.createMessage({ ...base, model: "MiniMax-M2.5", messages });

    const bodies = sentBodies(fetchMock);
    expect(bodies[1].messages[1]).toEqual({ role: "assistant", content: toolTurn });
    expect(bodies[2].messages[1]).toEqual({ role: "assistant", content: [toolTurn[1]] });
  });

  it("retries once without thinking when the endpoint rejects a replayed block", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(toolTurn, "tool_use"))
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        json: async () => ({ error: { message: "Invalid `signature` in `thinking` block" } }),
      })
      .mockResolvedValue(okResponse([{ type: "text", text: "done" }]));
    vi.stubGlobal("fetch", fetchMock);
    const provider = azureProvider();
    const messages: LLMMessage[] = [{ role: "user", content: "Read a.ts" }];
    const base = { model: "claude-opus-4-6", maxTokens: 16_000, system: "system" };

    appendAssistantResponseToConversation(
      messages,
      await provider.createMessage({ ...base, messages }),
      0,
    );
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tool-1", content: "contents" }],
    });
    const response = await provider.createMessage({ ...base, messages });

    expect(response.content).toEqual([{ type: "text", text: "done" }]);
    const bodies = sentBodies(fetchMock);
    expect(JSON.stringify(bodies[1])).toContain("sig-compat");
    expect(JSON.stringify(bodies[2])).not.toContain("sig-compat");
    expect(bodies[2]).not.toHaveProperty("thinking");
  });
});

describe("Anthropic-compatible tool names", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const mcpName = "google-workspace.calendar_events_list";
  const safeName = "google-workspace_calendar_events_list";

  function okResponse(content: unknown[], stopReason: string) {
    return {
      ok: true,
      json: async () => ({
        content,
        stop_reason: stopReason,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    };
  }

  it("sends dotted MCP tool names to Azure Anthropic under a safe alias and maps calls back", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        okResponse([{ type: "tool_use", id: "tool-1", name: safeName, input: {} }], "tool_use"),
      )
      .mockResolvedValue(okResponse([{ type: "text", text: "done" }], "end_turn"));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new AzureAnthropicProvider({
      type: "azure-anthropic",
      model: "claude-opus-4-6",
      azureAnthropicApiKey: "azure-key",
      azureAnthropicEndpoint: "https://example.openai.azure.com",
      azureAnthropicDeployment: "claude-opus-4-6",
    });
    const tool = (name: string) => ({
      name,
      description: "Fixture tool",
      input_schema: { type: "object" as const, properties: {} },
    });
    const request: LLMRequest = {
      model: "claude-opus-4-6",
      maxTokens: 1_000,
      system: "system",
      messages: [{ role: "user", content: "What is on my calendar today?" }],
      tools: [tool(mcpName), tool("read_file")],
    };

    const first = await provider.createMessage(request);
    await provider.createMessage({
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: first.content },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tool-1", content: "[]" }] },
      ],
    });

    expect(first.content).toEqual([{ type: "tool_use", id: "tool-1", name: mcpName, input: {} }]);
    const bodies = fetchMock.mock.calls.map((call: Any[]) => JSON.parse(call[1].body));
    expect(bodies[0].tools.map((item: Any) => item.name)).toEqual([safeName, "read_file"]);
    expect(bodies[1].messages[1]).toEqual({
      role: "assistant",
      content: [{ type: "tool_use", id: "tool-1", name: safeName, input: {} }],
    });
    expect(JSON.stringify(bodies)).not.toContain(mcpName);
  });
});
