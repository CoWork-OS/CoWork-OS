import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LLMProviderConfig, LLMRequest } from "../types";
import { OpenAIProvider, resetPromptCacheRejectionsForTests } from "../openai-provider";

const completeMock = vi.fn();
const getModelsMock = vi.fn();
const getApiKeyFromTokensMock = vi.fn();
const loadPiAiModuleMock = vi.fn();
const chatCompletionsCreateMock = vi.fn();
const responsesCreateMock = vi.fn();
const modelsListMock = vi.fn();

vi.mock("openai", () => ({
  default: vi.fn().mockImplementation(function OpenAIClientMock() {
    this.chat = {
      completions: {
        create: (...args: Any[]) => chatCompletionsCreateMock(...args),
      },
    };
    this.models = { list: (...args: Any[]) => modelsListMock(...args) };
    this.responses = {
      create: (...args: Any[]) => responsesCreateMock(...args),
    };
  }),
}));

vi.mock("../pi-ai-loader", () => ({
  loadPiAiModule: (...args: Any[]) => loadPiAiModuleMock(...args),
}));

vi.mock("../openai-oauth", () => ({
  OpenAIOAuth: {
    getApiKeyFromTokens: (...args: Any[]) => getApiKeyFromTokensMock(...args),
  },
}));

function makeConfig(): LLMProviderConfig {
  return {
    type: "openai",
    model: "gpt-5.3-codex-spark",
    openaiAccessToken: "header.payload.signature",
    openaiRefreshToken: "refresh-token",
    openaiTokenExpiresAt: Date.now() + 60_000,
  };
}

function makeRequest(): LLMRequest {
  return {
    model: "gpt-5.3-codex-spark",
    maxTokens: 512,
    system: "system",
    messages: [{ role: "user", content: "test" }],
  };
}

describe("OpenAIProvider structured errors", () => {
  beforeEach(() => {
    resetPromptCacheRejectionsForTests();
    vi.clearAllMocks();
    getModelsMock.mockReturnValue([{ id: "gpt-5.3-codex-spark" }]);
    getApiKeyFromTokensMock.mockResolvedValue({ apiKey: "test-key", newTokens: null });
    loadPiAiModuleMock.mockResolvedValue({
      getModels: (...args: Any[]) => getModelsMock(...args),
      complete: (...args: Any[]) => completeMock(...args),
    });
  });

  it("replays signed Pi state with the selected model and an unchanged history prefix", async () => {
    const client = new OpenAIProvider({ ...makeConfig(), model: "gpt-5.3-codex-spark" });
    const input = { ...makeRequest(), model: "gpt-5.5", reasoningEffort: "none" as const };
    const calls = completeMock;
    getModelsMock.mockReturnValue([
      { id: "gpt-5.5", api: "openai-codex-responses", provider: "openai-codex" },
      { id: "gpt-5.3-codex-spark", api: "openai-codex-responses", provider: "openai-codex" },
    ]);
    const cipher = { type: "thinking", thinking: "", thinkingSignature: "synthetic-signature" };
    calls.mockResolvedValue({
      model: input.model,
      api: "openai-codex-responses",
      provider: "openai-codex",
      stopReason: "toolUse",
      usage: { input: 3, output: 1 },
      content: [cipher, { type: "toolCall", id: "t1", name: "lookup", arguments: {} }],
    });
    const first = await client.createMessage(input);
    expect(calls.mock.calls[0][2].reasoningEffort).toBe("none");
    const follow: LLMRequest["messages"] = [
      ...input.messages,
      { role: "assistant", content: first.content, reasoning: first.reasoning },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
    ];
    for (const [model, messages, expected] of [
      [input.model, follow, true],
      ["gpt-5.3-codex-spark", follow, false],
      [input.model, [{ role: "user", content: "edited" }, ...follow.slice(1)], false],
    ] as const) {
      await client.createMessage({ ...input, model, messages: [...messages] });
      const assistant = calls.mock.calls
        .at(-1)![1]
        .messages.find((m: Any) => m.role === "assistant");
      expect(
        assistant.content.some((b: Any) => b.thinkingSignature === cipher.thinkingSignature),
      ).toBe(expected);
      expect(assistant.model).toBe(model);
    }
  });

  it.each(["gpt-5.5", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"])(
    "round-trips a tool call and encrypted reasoning with %s",
    async (model) => {
      responsesCreateMock.mockResolvedValue({
        model,
        output: [
          { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc-1" },
          { type: "function_call", call_id: "call_1", name: "lookup", arguments: "{}" },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      const provider = new OpenAIProvider({
        type: "openai",
        model,
        openaiApiKey: "sk-test",
        openaiReasoningEffort: "high",
      });

      const tool = {
        name: "lookup",
        description: "Look up a status",
        input_schema: { type: "object" as const },
      };
      const first = await provider.createMessage({
        model,
        maxTokens: 64,
        tools: [tool],
        messages: [{ role: "user", content: "check status" }],
      });
      expect(responsesCreateMock.mock.calls[0][0].include).toEqual(["reasoning.encrypted_content"]);
      expect(first.stopReason).toBe("tool_use");
      expect(first.reasoning).toHaveLength(1);
      expect(responsesCreateMock.mock.calls[0][0]).toMatchObject({
        model,
        reasoning: { effort: "high" },
        tools: [expect.objectContaining({ type: "function", name: "lookup" })],
      });

      await provider.createMessage({
        model,
        maxTokens: 64,
        tools: [tool],
        messages: [
          { role: "user", content: "check status" },
          { role: "assistant", content: first.content, reasoning: first.reasoning },
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "call_1", content: "ok" }],
          },
        ],
      });
      expect(responsesCreateMock.mock.calls[1][0].model).toBe(model);
      const replayed = responsesCreateMock.mock.calls[1][0].input;
      expect(replayed).toContainEqual({
        type: "function_call_output",
        call_id: "call_1",
        output: "ok",
      });
      expect(replayed).toContainEqual({
        type: "reasoning",
        id: "rs_1",
        summary: [],
        encrypted_content: "enc-1",
      });
      expect(replayed.findIndex((item: Any) => item.type === "reasoning")).toBeLessThan(
        replayed.findIndex((item: Any) => item.type === "function_call"),
      );
    },
  );

  it("uses Responses API with reasoning, verbosity, tools, prompt cache, and replayed phase for API-key GPT-5 models", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: "checking" }],
        },
        {
          type: "function_call",
          call_id: "call_lookup",
          name: "lookup",
          arguments: '{"query":"status"}',
        },
      ],
      usage: {
        input_tokens: 100,
        output_tokens: 25,
        input_tokens_details: {
          cached_tokens: 60,
          cache_creation_input_tokens: 40,
        },
      },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
      openaiReasoningEffort: "high",
      openaiTextVerbosity: "low",
    });

    const response = await provider.createMessage({
      model: "gpt-5.5",
      maxTokens: 128,
      system: "Stable instructions\n\nCurrent time: 2026-04-04T10:00:00Z",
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
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "stable-prefix-hash",
        retention: "24h",
      },
      messages: [
        {
          role: "assistant",
          phase: "commentary",
          content: [{ type: "text", text: "I will check status." }],
        },
        {
          role: "user",
          content: [
            { type: "text", text: "hello" },
            { type: "image", data: "base64-image", mimeType: "image/png" },
          ],
        },
      ],
      tools: [
        {
          name: "lookup",
          description: "Lookup status",
          input_schema: {
            type: "object",
            properties: {
              query: { type: "string" },
              chamber: { type: "string" },
            },
            required: ["query"],
          },
        },
      ],
    });

    expect(chatCompletionsCreateMock).not.toHaveBeenCalled();
    expect(responsesCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-5.5",
        instructions: "Stable instructions",
        // 128 tokens at high effort would be spent entirely on hidden reasoning.
        max_output_tokens: 128 + 4_096,
        reasoning: { effort: "high" },
        text: { verbosity: "low" },
        prompt_cache_key: "stable-prefix-hash",
        prompt_cache_retention: "24h",
        tool_choice: "auto",
        tools: [
          {
            type: "function",
            name: "lookup",
            description: "Lookup status",
            parameters: expect.objectContaining({
              type: "object",
              properties: { query: { type: "string" }, chamber: { type: "string" } },
              required: ["query"],
            }),
            strict: false,
          },
        ],
        input: [
          {
            type: "message",
            role: "assistant",
            phase: "commentary",
            content: [{ type: "output_text", text: "I will check status." }],
          },
          {
            type: "message",
            role: "user",
            content: [
              { type: "input_text", text: "hello" },
              {
                type: "input_image",
                image_url: "data:image/png;base64,base64-image",
              },
            ],
          },
          {
            type: "message",
            role: "system",
            content: [{ type: "input_text", text: "Current time: 2026-04-04T10:00:00Z" }],
          },
        ],
      }),
      undefined,
    );
    expect(response).toEqual({
      content: [
        { type: "text", text: "checking" },
        {
          type: "tool_use",
          id: "call_lookup",
          name: "lookup",
          input: { query: "status" },
        },
      ],
      stopReason: "tool_use",
      usage: {
        inputTokens: 100,
        outputTokens: 25,
        cachedTokens: 60,
        cacheWriteTokens: 40,
      },
    });
  });

  it("reserves reasoning headroom when a Responses request has a small output budget", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [{ type: "message", content: [{ type: "output_text", text: "Hi there" }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });

    await provider.createMessage({ ...makeRequest(), model: "gpt-5.5", maxTokens: 260 });
    await provider.createMessage({ ...makeRequest(), model: "gpt-5.5", maxTokens: 16_000 });

    // Hidden reasoning counts against max_output_tokens; at the default medium
    // effort a 260-token cap is spent on reasoning and returns no text.
    const smallBody = responsesCreateMock.mock.calls[0][0];
    expect(smallBody.reasoning).toEqual({ effort: "medium" });
    expect(smallBody.max_output_tokens).toBe(260 + 2_048);
    expect(responsesCreateMock.mock.calls[1][0].max_output_tokens).toBe(16_000);
  });

  it("reserves reasoning headroom for small ChatGPT subscription budgets", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    const provider = new OpenAIProvider(makeConfig());

    await provider.createMessage({ ...makeRequest(), maxTokens: 260 });

    expect(completeMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({ maxTokens: 260 + 2_048, reasoningEffort: "medium" }),
    );
  });

  it.each([
    { status: "incomplete", expected: "max_tokens" },
    { status: "failed", expected: "malformed" },
    { status: "completed", itemStatus: "incomplete", expected: "malformed" },
  ])(
    "does not expose a function call from a non-final Responses result %#",
    async ({ status, itemStatus, expected }) => {
      responsesCreateMock.mockResolvedValue({
        status,
        output: [
          {
            type: "function_call",
            status: itemStatus,
            name: "write_file",
            call_id: "write",
            arguments: "{}",
          },
        ],
      });
      const provider = new OpenAIProvider({
        type: "openai",
        model: "gpt-5.5",
        openaiApiKey: "sk-test",
      });
      const response = await provider.createMessage({ ...makeRequest(), model: "gpt-5.5" });
      expect(response.stopReason).toBe(expected);
      expect(response.content.some((block) => block.type === "tool_use")).toBe(false);
    },
  );

  it("stops a structured error on a failed Responses envelope before tool use", async () => {
    responsesCreateMock.mockResolvedValue({
      status: "failed",
      error: { code: "content_filter" },
      output: [{ type: "function_call", name: "write_file", call_id: "write", arguments: "{}" }],
    });
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });
    await expect(
      provider.createMessage({ ...makeRequest(), model: "gpt-5.5" }),
    ).rejects.toMatchObject({ code: "model_refusal", retryable: false });
    expect(responsesCreateMock).toHaveBeenCalledOnce();
  });

  it("reports content-filtered Responses output as a refusal", async () => {
    responsesCreateMock.mockResolvedValue({
      status: "incomplete",
      incomplete_details: { reason: "content_filter" },
      output: [],
      usage: { input_tokens: 10, output_tokens: 0 },
    });
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });

    const response = await provider.createMessage({ ...makeRequest(), model: "gpt-5.5" });

    expect(response.stopReason).toBe("refusal");
  });

  it("reports a content-filtered chat completion as a refusal", async () => {
    chatCompletionsCreateMock.mockResolvedValue({
      choices: [{ message: { content: "" }, finish_reason: "content_filter" }],
      usage: { prompt_tokens: 10, completion_tokens: 0 },
    });
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-4o",
      openaiApiKey: "sk-test",
    });

    const response = await provider.createMessage({ ...makeRequest(), model: "gpt-4o" });

    expect(response.stopReason).toBe("refusal");
  });

  it("uses Responses API controls for other GPT-5-family OpenAI API-key models", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: "ok" }],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 2 },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.4",
      openaiApiKey: "sk-test",
      openaiReasoningEffort: "low",
      openaiTextVerbosity: "high",
    });

    await provider.createMessage({
      model: "gpt-5.4",
      maxTokens: 64,
      messages: [{ role: "user", content: "test" }],
    });

    expect(chatCompletionsCreateMock).not.toHaveBeenCalled();
    expect(responsesCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-5.4",
        reasoning: { effort: "low" },
        text: { verbosity: "high" },
      }),
      undefined,
    );
  });

  it("preserves OpenAI Responses tool siblings when one has rejected arguments", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [
        {
          type: "function_call",
          call_id: "call_bad",
          name: "write_file",
          arguments: '{"path":',
        },
        {
          type: "function_call",
          call_id: "call_good",
          name: "read_file",
          arguments: '{"path":"a.ts"}',
        },
        {
          type: "function_call",
          call_id: "call_scalar",
          name: "glob",
          arguments: "42",
        },
      ],
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });

    const response = await provider.createMessage({
      model: "gpt-5.5",
      maxTokens: 64,
      messages: [{ role: "user", content: "inspect the file" }],
    });

    expect(response.content).toEqual([
      {
        type: "tool_use",
        id: "call_bad",
        name: "write_file",
        input: {},
        inputError: {
          code: "malformed_json",
          message: "Tool call arguments must be valid JSON.",
        },
      },
      {
        type: "tool_use",
        id: "call_good",
        name: "read_file",
        input: { path: "a.ts" },
      },
      {
        type: "tool_use",
        id: "call_scalar",
        name: "glob",
        input: {},
        inputError: {
          code: "invalid_shape",
          message: "Tool call arguments must be a JSON object.",
        },
      },
    ]);
    expect(response.stopReason).toBe("tool_use");
  });

  it("rejects malformed OpenAI Chat Completions arguments without dropping valid siblings", async () => {
    chatCompletionsCreateMock.mockResolvedValue({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              {
                type: "function",
                id: "call_bad",
                function: { name: "write_file", arguments: "null" },
              },
              {
                type: "function",
                id: "call_good",
                function: { name: "read_file", arguments: '{"path":"a.ts"}' },
              },
            ],
          },
        },
      ],
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-4o",
      openaiApiKey: "sk-test",
    });

    const response = await provider.createMessage({
      model: "gpt-4o",
      maxTokens: 64,
      messages: [{ role: "user", content: "inspect the file" }],
    });

    expect(response.content).toEqual([
      {
        type: "tool_use",
        id: "call_bad",
        name: "write_file",
        input: {},
        inputError: {
          code: "invalid_shape",
          message: "Tool call arguments must be a JSON object.",
        },
      },
      {
        type: "tool_use",
        id: "call_good",
        name: "read_file",
        input: { path: "a.ts" },
      },
    ]);
  });

  it("routes GPT-6 Astra API-key calls through Responses with modern cache controls", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
      usage: {
        input_tokens: 15_000,
        output_tokens: 12,
        input_tokens_details: { cached_tokens: 12_000, cache_write_tokens: 3_000 },
      },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-6-astra",
      openaiApiKey: "sk-test",
      openaiReasoningEffort: "ultra",
    });

    const response = await provider.createMessage({
      model: "gpt-6-astra",
      maxTokens: 128,
      system: "Stable instructions",
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "astra-session",
        retention: "24h",
      },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(chatCompletionsCreateMock).not.toHaveBeenCalled();
    expect(responsesCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-6-astra",
        reasoning: { effort: "max" },
        prompt_cache_key: "astra-session",
        prompt_cache_options: { mode: "implicit", ttl: "30m" },
      }),
      undefined,
    );
    expect(responsesCreateMock.mock.calls[0][0].prompt_cache_retention).toBeUndefined();
    expect(response.usage).toEqual({
      inputTokens: 15_000,
      outputTokens: 12,
      cachedTokens: 12_000,
      cacheWriteTokens: 3_000,
    });
  });

  it.each(["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"])(
    "routes %s API-key tool calls through Responses",
    async (model) => {
      responsesCreateMock.mockResolvedValue({
        output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
      });
      const provider = new OpenAIProvider({
        type: "openai",
        model,
        openaiApiKey: "sk-test",
        openaiReasoningEffort: "max",
      });

      await provider.createMessage({
        model: `openai/${model}@fast`,
        maxTokens: 128,
        messages: [{ role: "user", content: "hello" }],
      });

      expect(chatCompletionsCreateMock).not.toHaveBeenCalled();
      expect(responsesCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ model, reasoning: { effort: "max" } }),
        undefined,
      );
    },
  );

  it("uses modern cache fields and supported reasoning for GPT-6.1 Sol API requests", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
    });
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-6.1-sol",
      openaiApiKey: "sk-test",
    });
    await provider.createMessage({
      ...makeRequest(),
      model: "openai/gpt-6.1-sol@fast",
      reasoningEffort: "none",
      tools: [
        {
          name: "lookup",
          description: "Look up an item",
          input_schema: { type: "object", properties: {} },
        },
      ],
      promptCache: {
        mode: "openai_key",
        cacheKey: "test-cache",
        ttl: "1h",
        explicitRecentMessages: 3,
      },
    });
    expect(chatCompletionsCreateMock).not.toHaveBeenCalled();
    expect(responsesCreateMock.mock.calls[0][0]).toMatchObject({
      model: "gpt-6.1-sol",
      reasoning: { effort: "low" },
      prompt_cache_options: { mode: "implicit", ttl: "30m" },
      tools: [expect.objectContaining({ name: "lookup" })],
    });
  });

  describe("tiered prompt-cache fallback on the Responses API route", () => {
    const okResponse = {
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
    };
    const cachedRequest: LLMRequest = {
      model: "gpt-5.6-sol",
      maxTokens: 64,
      system: "system",
      promptCache: {
        mode: "openai_key",
        ttl: "5m",
        explicitRecentMessages: 3,
        cacheKey: "stable-prefix",
      },
      messages: [{ role: "user", content: "hello" }],
    };
    const apiKeyConfig: LLMProviderConfig = {
      type: "openai",
      model: "gpt-5.6-sol",
      openaiApiKey: "sk-test",
    };
    let consoleSpies: Array<{ mockRestore: () => void }> = [];
    beforeEach(() => {
      consoleSpies = [
        vi.spyOn(console, "warn").mockImplementation(() => {}),
        vi.spyOn(console, "error").mockImplementation(() => {}),
      ];
    });
    afterEach(() => {
      for (const spy of consoleSpies) spy.mockRestore();
    });

    it("retries with prompt_cache_key only when the optional cache options are rejected", async () => {
      responsesCreateMock
        .mockRejectedValueOnce(
          Object.assign(new Error("400 Unknown parameter: 'prompt_cache_options'."), {
            status: 400,
          }),
        )
        .mockResolvedValue(okResponse);

      await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);

      expect(responsesCreateMock).toHaveBeenCalledTimes(2);
      expect(responsesCreateMock.mock.calls[0][0]).toMatchObject({
        prompt_cache_key: "stable-prefix",
        prompt_cache_options: { mode: "implicit", ttl: "30m" },
      });
      const retryBody = responsesCreateMock.mock.calls[1][0];
      expect(retryBody.prompt_cache_key).toBe("stable-prefix");
      expect(retryBody).not.toHaveProperty("prompt_cache_options");
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining("retrying with prompt_cache_key only"),
        expect.objectContaining({
          model: "gpt-5.6-sol",
          status: 400,
          nextTier: "key_only",
          providerMessage: expect.stringContaining("prompt_cache_options"),
        }),
      );
    });

    it("remembers the key-only tier across provider instances", async () => {
      responsesCreateMock
        .mockRejectedValueOnce(
          Object.assign(new Error("Unknown parameter: prompt_cache_options"), { status: 400 }),
        )
        .mockResolvedValue(okResponse);

      await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);
      await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);

      // One rejected attempt, then key-only requests without a repeat rejection.
      expect(responsesCreateMock).toHaveBeenCalledTimes(3);
      const nextTaskBody = responsesCreateMock.mock.calls[2][0];
      expect(nextTaskBody.prompt_cache_key).toBe("stable-prefix");
      expect(nextTaskBody).not.toHaveProperty("prompt_cache_options");
    });

    it("drops every cache field only when the key-only retry is rejected too", async () => {
      responsesCreateMock
        .mockRejectedValueOnce(
          Object.assign(new Error("Unknown parameter: prompt_cache_options"), { status: 400 }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error("Unsupported prompt cache request"), { status: 400 }),
        )
        .mockResolvedValue(okResponse);

      await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);
      await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);

      expect(responsesCreateMock).toHaveBeenCalledTimes(4);
      expect(responsesCreateMock.mock.calls[1][0].prompt_cache_key).toBe("stable-prefix");
      expect(responsesCreateMock.mock.calls[2][0]).not.toHaveProperty("prompt_cache_key");
      expect(responsesCreateMock.mock.calls[3][0]).not.toHaveProperty("prompt_cache_key");
    });

    it("does not retry when the rejection is unrelated to prompt caching", async () => {
      responsesCreateMock.mockRejectedValueOnce(
        Object.assign(new Error("Invalid API key"), { status: 401 }),
      );

      await expect(new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest)).rejects.toThrow();
      expect(responsesCreateMock).toHaveBeenCalledTimes(1);
    });

    it("surfaces cached input tokens from Responses usage", async () => {
      responsesCreateMock.mockResolvedValue({
        ...okResponse,
        usage: {
          input_tokens: 12_000,
          output_tokens: 40,
          input_tokens_details: { cached_tokens: 11_264 },
        },
      });

      const response = await new OpenAIProvider(apiKeyConfig).createMessage(cachedRequest);

      expect(response.usage).toMatchObject({
        inputTokens: 12_000,
        outputTokens: 40,
        cachedTokens: 11_264,
      });
    });
  });

  it("strips provider and profile routing suffixes before an Astra API request", async () => {
    responsesCreateMock.mockResolvedValue({
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-6-astra",
      openaiApiKey: "sk-test",
    });

    await provider.createMessage({
      model: "openai/gpt-6-astra@fast",
      maxTokens: 64,
      messages: [{ role: "user", content: "hello" }],
    });

    expect(responsesCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-6-astra" }),
      undefined,
    );
  });

  it("sends prompt_cache_key with a split stable/turn system prefix for API-key requests", async () => {
    chatCompletionsCreateMock.mockResolvedValue({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 25,
        prompt_tokens_details: {
          cached_tokens: 60,
          cache_creation_input_tokens: 40,
        },
      },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-4o",
      openaiApiKey: "sk-test",
    });

    const response = await provider.createMessage({
      model: "gpt-4o",
      maxTokens: 128,
      system: "Stable instructions\n\nCurrent time: 2026-04-04T10:00:00Z",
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
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "stable-prefix-hash",
        retention: "24h",
      },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(chatCompletionsCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gpt-4o",
        prompt_cache_key: "stable-prefix-hash",
        prompt_cache_retention: "24h",
        messages: [
          { role: "system", content: "Stable instructions" },
          { role: "user", content: "hello" },
          { role: "system", content: "Current time: 2026-04-04T10:00:00Z" },
        ],
      }),
      undefined,
    );
    expect(response.usage).toEqual({
      inputTokens: 100,
      outputTokens: 25,
      cachedTokens: 60,
      cacheWriteTokens: 40,
    });
  });

  it("uses max_completion_tokens for newer OpenAI chat-completions models", async () => {
    chatCompletionsCreateMock.mockResolvedValue({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 4,
      },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "o1",
      openaiApiKey: "sk-test",
    });

    await provider.createMessage({
      model: "o1",
      maxTokens: 128,
      system: "system",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(chatCompletionsCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        max_completion_tokens: 128,
      }),
      undefined,
    );
  });

  it("honors toolChoice=none for API-key requests", async () => {
    chatCompletionsCreateMock.mockResolvedValue({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 4,
      },
    });

    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-4o",
      openaiApiKey: "sk-test",
    });

    await provider.createMessage({
      model: "gpt-4o",
      maxTokens: 128,
      system: "system",
      messages: [{ role: "user", content: "hello" }],
      tools: [
        {
          name: "write_file",
          description: "Write a file",
          input_schema: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
            },
            required: ["path", "content"],
          },
        },
      ],
      toolChoice: "none",
    });

    expect(chatCompletionsCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tool_choice: "none",
        tools: expect.any(Array),
      }),
      undefined,
    );
  });

  it("reports ChatGPT subscription usage with cache reads included in inputTokens", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1_000, output: 50, cacheRead: 9_000, cacheWrite: 0 },
    });
    const provider = new OpenAIProvider(makeConfig());

    const response = await provider.createMessage(makeRequest());

    expect(response.usage).toEqual({ inputTokens: 10_000, outputTokens: 50, cachedTokens: 9_000 });
  });

  it("marks terminated OAuth stopReason errors as retryable", async () => {
    completeMock.mockResolvedValue({
      stopReason: "error",
      errorMessage: "terminated",
      content: [],
    });

    const provider = new OpenAIProvider(makeConfig());
    const request = makeRequest();

    await expect(provider.createMessage(request)).rejects.toMatchObject({
      retryable: true,
      phase: "oauth",
      code: "PI_AI_ERROR",
    });
  });

  it("wraps stream interruption exceptions with retryable metadata", async () => {
    completeMock.mockRejectedValue(new Error("stream disconnected by upstream"));

    const provider = new OpenAIProvider(makeConfig());
    const request = makeRequest();

    await expect(provider.createMessage(request)).rejects.toMatchObject({
      retryable: true,
      phase: "oauth",
    });
  });

  it("preserves an OAuth provider's typed refusal before mapping the transport error", async () => {
    completeMock.mockResolvedValue({
      stopReason: "error",
      code: "content_filter",
      errorMessage: "fetch failed",
      content: [],
    });
    await expect(
      new OpenAIProvider(makeConfig()).createMessage(makeRequest()),
    ).rejects.toMatchObject({ code: "model_refusal", retryable: false });
    expect(completeMock).toHaveBeenCalledOnce();
  });

  it("marks OAuth fetch transport failures as retryable", async () => {
    completeMock.mockResolvedValue({
      stopReason: "error",
      errorMessage: "fetch failed",
      content: [],
    });

    const provider = new OpenAIProvider(makeConfig());
    const request = makeRequest();

    await expect(provider.createMessage(request)).rejects.toMatchObject({
      retryable: true,
      phase: "oauth",
      code: "PI_AI_ERROR",
    });
  });

  it("marks overloaded Codex service errors as retryable", async () => {
    completeMock.mockRejectedValue(
      new Error(
        'Codex error: {"type":"error","error":{"type":"service_unavailable_error","code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later.","param":null},"sequence_number":2}',
      ),
    );

    const provider = new OpenAIProvider(makeConfig());
    const request = makeRequest();

    await expect(provider.createMessage(request)).rejects.toMatchObject({
      retryable: true,
      phase: "oauth",
    });
  });

  it("marks SDK connection errors from API-key requests as retryable", async () => {
    const { APIConnectionError } = await vi.importActual<typeof import("openai")>("openai");
    responsesCreateMock.mockRejectedValue(
      new APIConnectionError({
        cause: new TypeError("fetch failed", {
          cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.openai.com"), {
            code: "ENOTFOUND",
          }),
        }),
      }),
    );
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });

    await expect(
      provider.createMessage({ ...makeRequest(), model: "gpt-5.5" }),
    ).rejects.toMatchObject({
      message: "Connection error.",
      retryable: true,
      phase: "api_key",
      code: "ENOTFOUND",
    });
  });

  it("does not mark an exhausted quota as retryable even though it is a 429", async () => {
    const { APIError } = await vi.importActual<typeof import("openai")>("openai");
    responsesCreateMock.mockRejectedValue(
      APIError.generate(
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
      ),
    );
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.5",
      openaiApiKey: "sk-test",
    });

    await expect(
      provider.createMessage({ ...makeRequest(), model: "gpt-5.5" }),
    ).rejects.toMatchObject({ retryable: false, status: 429, code: "insufficient_quota" });
  });

  it("marks temporarily unavailable provider errors as retryable", async () => {
    completeMock.mockRejectedValue(new Error("The provider is temporarily unavailable"));

    const provider = new OpenAIProvider(makeConfig());
    const request = makeRequest();

    await expect(provider.createMessage(request)).rejects.toMatchObject({
      retryable: true,
      phase: "oauth",
    });
  });

  it("accepts OpenClaw-style openai-codex model refs for ChatGPT subscription requests", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    getModelsMock.mockReturnValue([{ id: "gpt-5.1-codex-mini" }]);

    const provider = new OpenAIProvider({
      ...makeConfig(),
      model: "openai-codex/gpt-5.4",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "openai-codex/gpt-5.4",
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "codex-session",
      },
    });

    expect(completeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "gpt-5.4",
        api: "openai-codex-responses",
        provider: "openai-codex",
      }),
      expect.any(Object),
      expect.objectContaining({
        sessionId: "codex-session",
        cacheRetention: "long",
      }),
    );
  });

  it.each([
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
  ])("routes ChatGPT subscription model %s through the Codex compatibility shim", async (model) => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    getModelsMock.mockReturnValue([{ id: "gpt-5.5" }]);
    const provider = new OpenAIProvider({ ...makeConfig(), model });

    await provider.createMessage({ ...makeRequest(), model });

    expect(completeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: model,
        api: "openai-codex-responses",
        provider: "openai-codex",
        ...(["gpt-6.3-astra", "gpt-6.1-sol", "gpt-6.1-terra"].includes(model)
          ? { contextWindow: 1_050_000, maxTokens: 128_000 }
          : {}),
      }),
      expect.any(Object),
      expect.any(Object),
    );
  });

  it("forwards GPT-5.6 Ultra reasoning and response verbosity to the ChatGPT backend", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    getModelsMock.mockReturnValue([{ id: "gpt-5.5" }]);
    const provider = new OpenAIProvider({
      ...makeConfig(),
      model: "gpt-5.6-sol",
      openaiReasoningEffort: "ultra",
      openaiTextVerbosity: "high",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "gpt-5.6-sol",
      reasoningEffort: "ultra",
      textVerbosity: "high",
    });

    expect(completeMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        reasoningEffort: "ultra",
        textVerbosity: "high",
      }),
    );
  });

  it.each(["absent", "disabled", "rejected"] as const)(
    "preserves every system block when OAuth cache controls are %s",
    async (cacheState) => {
      completeMock.mockResolvedValue({
        stopReason: "stop",
        content: [{ type: "text", text: "ok" }],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      });
      if (cacheState === "rejected") {
        completeMock.mockResolvedValueOnce({
          stopReason: "error",
          errorMessage: "Unsupported parameter: prompt_cache_key",
        });
      }
      const provider = new OpenAIProvider(makeConfig());
      const request: LLMRequest = {
        ...makeRequest(),
        system: "Stable instructions\n\nCurrent turn: only modify the scratch CSV.",
        systemBlocks: [
          { text: "Stable instructions", scope: "session", cacheable: true },
          { text: "Current turn: only modify the scratch CSV.", scope: "turn", cacheable: false },
        ],
        promptCache:
          cacheState === "absent"
            ? undefined
            : {
                mode: cacheState === "disabled" ? "disabled" : "openai_key",
                ttl: "1h",
                explicitRecentMessages: 3,
                cacheKey: "test-context",
              },
      };
      await provider.createMessage(request);
      const context = completeMock.mock.calls.at(-1)?.[1];
      expect(context.systemPrompt).toBe(request.system);
      expect(JSON.stringify(context.messages)).not.toContain("Current turn:");
      expect(completeMock).toHaveBeenCalledTimes(cacheState === "rejected" ? 2 : 1);
      expect(request.messages).toEqual(makeRequest().messages);
    },
  );

  it("remembers an OAuth prompt-cache rejection for later turns", async () => {
    completeMock
      .mockResolvedValueOnce({
        stopReason: "error",
        errorMessage: "Unsupported parameter: prompt_cache_key",
      })
      .mockResolvedValue({
        stopReason: "stop",
        content: [{ type: "text", text: "ok" }],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      });
    const provider = new OpenAIProvider(makeConfig());
    const cachedRequest: LLMRequest = {
      ...makeRequest(),
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "unsupported-session",
      },
    };

    await provider.createMessage(cachedRequest);
    await provider.createMessage(cachedRequest);

    expect(completeMock).toHaveBeenCalledTimes(3);
    const secondTurnOptions = completeMock.mock.calls[2]?.[2] as Any;
    expect(secondTurnOptions.cacheRetention).toBe("none");
    expect(secondTurnOptions.sessionId).toBeUndefined();
    expect(secondTurnOptions.onPayload).toBeUndefined();
  });

  it("remembers an OAuth prompt-cache rejection across provider instances", async () => {
    completeMock
      .mockResolvedValueOnce({
        stopReason: "error",
        errorMessage: "Unsupported parameter: prompt_cache_key",
      })
      .mockResolvedValue({
        stopReason: "stop",
        content: [{ type: "text", text: "ok" }],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      });
    const cachedRequest: LLMRequest = {
      ...makeRequest(),
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "unsupported-session",
      },
    };

    // Providers are created per task: the second task must not repeat the rejected request.
    await new OpenAIProvider(makeConfig()).createMessage(cachedRequest);
    await new OpenAIProvider(makeConfig()).createMessage(cachedRequest);

    expect(completeMock).toHaveBeenCalledTimes(3);
    expect(completeMock.mock.calls[2]?.[2]).toMatchObject({ cacheRetention: "none" });
  });

  it("includes turn-only context once when cache prefix splitting is enabled", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    const provider = new OpenAIProvider(makeConfig());
    await provider.createMessage({
      ...makeRequest(),
      system: "Current turn context",
      systemBlocks: [{ text: "Current turn context", scope: "turn", cacheable: false }],
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "turn-only",
      },
    });
    const context = completeMock.mock.calls.at(-1)?.[1];
    expect(context.systemPrompt).toBeUndefined();
    expect(JSON.stringify(context.messages)).not.toContain("Current turn context");
    const payload = { input: [{ role: "user", content: "test" }] };
    const options = completeMock.mock.calls.at(-1)?.[2];
    const body = options.onPayload(payload);
    expect(body.input.at(-1)).toEqual({
      role: "developer",
      content: [{ type: "input_text", text: "Current turn context" }],
    });
    expect(JSON.stringify(body).match(/Current turn context/g)).toHaveLength(1);
  });

  it("keeps subscription history unchanged when turn context changes across tool rounds and follow-ups", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 100, output: 5, cacheRead: 2_048, cacheWrite: 128 },
    });
    const provider = new OpenAIProvider(makeConfig());
    const messages: LLMRequest["messages"] = [
      { role: "user", content: "Inspect the report" },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "call_1", name: "read_file", input: {} }],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "call_1", content: "Report contents" }],
      },
    ];
    const request: LLMRequest = {
      ...makeRequest(),
      systemBlocks: [
        { text: "Stable instructions", scope: "session", cacheable: true },
        { text: "Current time: first", scope: "turn", cacheable: false },
      ],
      messages,
      promptCache: {
        mode: "openai_key",
        ttl: "5m",
        cacheKey: "stable-session",
        explicitRecentMessages: 3,
      },
    };
    const snapshot = structuredClone(request);
    const first = await provider.createMessage(request);
    await provider.createMessage({
      ...request,
      systemBlocks: [
        request.systemBlocks![0],
        { text: "Current time: second", scope: "turn", cacheable: false },
      ],
      messages: [
        ...messages,
        { role: "assistant", content: "The report is ready" },
        { role: "user", content: "Summarize it" },
      ],
    });

    const [firstCall, secondCall] = completeMock.mock.calls;
    expect(firstCall[1].systemPrompt).toBe("Stable instructions");
    expect(secondCall[1].systemPrompt).toBe(firstCall[1].systemPrompt);
    // Conversion timestamps are local SDK metadata, never request content.
    const withoutTimestamps = (items: Any[]) =>
      items.map(({ timestamp: _timestamp, ...item }) => item);
    expect(withoutTimestamps(secondCall[1].messages.slice(0, 3))).toEqual(
      withoutTimestamps(firstCall[1].messages),
    );
    expect(firstCall[1].messages[0].content).toEqual([
      { type: "text", text: "Inspect the report" },
    ]);
    for (const [index, call] of [firstCall, secondCall].entries()) {
      const input = [
        { type: "function_call_output", call_id: "call_1", output: "Report contents" },
      ];
      const payload = { input, prompt_cache_key: "stable-session" };
      const body = call[2].onPayload(payload);
      expect(body.input.slice(0, -1)).toEqual(input);
      expect(body.input.at(-1).role).toBe("developer");
      expect(body.input.at(-1).content[0].text).toBe(
        `Current time: ${index === 0 ? "first" : "second"}`,
      );
      expect(body.prompt_cache_key).toBe("stable-session");
      expect(call[2].sessionId).toBe("stable-session");
    }
    expect(request).toEqual(snapshot);
    expect(first.usage).toEqual({
      inputTokens: 2_276,
      outputTokens: 5,
      cachedTokens: 2_048,
      cacheWriteTokens: 128,
    });
  });

  it("sends only the session prompt_cache_key on the subscription transport", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    getModelsMock.mockReturnValue([{ id: "gpt-5.6-sol" }]);
    const provider = new OpenAIProvider({ ...makeConfig(), model: "gpt-5.6-sol" });

    await provider.createMessage({
      ...makeRequest(),
      model: "gpt-5.6-sol",
      promptCache: {
        mode: "openai_key",
        ttl: "1h",
        explicitRecentMessages: 3,
        cacheKey: "codex-session",
      },
    });

    const options = completeMock.mock.calls.at(-1)?.[2] as Any;
    expect(options.transport).toBe("sse");
    expect(options.cacheRetention).toBe("long");
    // pi-ai's Codex transport sends sessionId as prompt_cache_key and session routing.
    expect(options.sessionId).toBe("codex-session");
    // The ChatGPT backend rejects prompt_cache_options/retention: never inject them.
    expect(options.onPayload).toBeUndefined();
    expect(JSON.stringify(options)).not.toContain("prompt_cache_options");
  });

  it("drops the OAuth session cache key after a key rejection and keeps it dropped", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    completeMock
      .mockResolvedValueOnce({
        stopReason: "error",
        errorMessage: "Unsupported parameter: prompt_cache_key",
      })
      .mockResolvedValue({
        stopReason: "stop",
        content: [{ type: "text", text: "ok" }],
        usage: { input: 100, output: 1, cacheRead: 0, cacheWrite: 0 },
      });
    getModelsMock.mockReturnValue([{ id: "gpt-6-luna" }]);
    const cachedRequest: LLMRequest = {
      ...makeRequest(),
      model: "gpt-6-luna",
      promptCache: {
        mode: "openai_key",
        ttl: "5m",
        explicitRecentMessages: 3,
        cacheKey: "luna-session",
      },
    };

    await new OpenAIProvider({ ...makeConfig(), model: "gpt-6-luna" }).createMessage(cachedRequest);

    expect((completeMock.mock.calls[0][2] as Any).sessionId).toBe("luna-session");
    expect((completeMock.mock.calls[0][2] as Any).onPayload).toBeUndefined();
    expect((completeMock.mock.calls[1][2] as Any).sessionId).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("ChatGPT prompt cache controls rejected"),
      expect.objectContaining({
        model: "gpt-6-luna",
        nextTier: "none",
        providerMessage: "Unsupported parameter: prompt_cache_key",
      }),
    );
    warnSpy.mockRestore();
  });

  it("forwards GPT-6 Astra Ultra reasoning and response verbosity to the ChatGPT backend", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    getModelsMock.mockReturnValue([{ id: "gpt-5.5" }]);
    const provider = new OpenAIProvider({
      ...makeConfig(),
      model: "gpt-6-astra",
      openaiReasoningEffort: "ultra",
      openaiTextVerbosity: "high",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "gpt-6-astra",
      reasoningEffort: "ultra",
      textVerbosity: "high",
    });

    expect(completeMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        reasoningEffort: "ultra",
        textVerbosity: "high",
      }),
    );
  });

  it.each([false, true])(
    "offers Terra once when the API catalog includes it: %s",
    async (listed) => {
      modelsListMock.mockResolvedValue({
        data: [{ id: "gpt-4o" }, ...(listed ? [{ id: "gpt-6.1-terra" }] : [])],
      });
      const provider = new OpenAIProvider({ type: "openai", openaiApiKey: "test-key" });
      const models = await provider.getAvailableModels();
      expect(models.filter((model) => model.id === "gpt-6.1-terra")).toEqual([
        {
          id: "gpt-6.1-terra",
          name: "GPT-6.1 Terra",
          description: "Visual reasoning, computer use, and writing",
        },
      ]);
    },
  );

  it("includes GPT-6 and GPT-5.6 variants in the ChatGPT subscription model catalog", async () => {
    getModelsMock.mockReturnValue([{ id: "gpt-5.5", name: "GPT-5.5" }]);
    const provider = new OpenAIProvider(makeConfig());

    const models = await provider.getAvailableModels();

    expect(models.slice(0, 11).map((model) => model.id)).toEqual([
      "gpt-6-astra",
      "gpt-6.3-astra",
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
    ]);
  });

  it("persists refreshed ChatGPT OAuth credentials after an OAuth request", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    const tokenUpdater = vi.fn();
    const newTokens = {
      access_token: "new-access",
      refresh_token: "new-refresh",
      expires_at: Date.now() + 120_000,
      accountId: "acct_new",
      email: "user@example.com",
    };
    getApiKeyFromTokensMock.mockResolvedValue({ apiKey: "test-key", newTokens });

    const provider = new OpenAIProvider({
      ...makeConfig(),
      openaiOAuthTokenUpdater: tokenUpdater,
    });

    await provider.createMessage(makeRequest());

    expect(tokenUpdater).toHaveBeenCalledWith(newTokens);
  });

  it("passes images through to ChatGPT subscription models and suppresses tools when requested", async () => {
    completeMock.mockResolvedValue({
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    });

    const provider = new OpenAIProvider({
      ...makeConfig(),
      model: "gpt-5.4",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "gpt-5.4",
      toolChoice: "none",
      tools: [
        {
          name: "lookup",
          description: "Lookup",
          input_schema: { type: "object", properties: {} },
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "describe" },
            { type: "image", data: "base64-image", mimeType: "image/png" },
          ],
        },
      ],
    });

    expect(completeMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            content: [
              { type: "text", text: "describe" },
              { type: "image", data: "base64-image", mimeType: "image/png" },
            ],
          }),
        ],
        tools: undefined,
      }),
      expect.any(Object),
    );
  });

  it("does not derive OAuth expiry from the JWT payload", () => {
    const provider = new OpenAIProvider({
      type: "openai",
      model: "gpt-5.3-codex-spark",
      openaiAccessToken: "not-a-real-jwt",
      openaiRefreshToken: "refresh-token",
    });

    expect((provider as Any).oauthTokens?.expires_at).toBe(0);
  });

  describe("tool names", () => {
    const mcpName = "google-workspace.calendar_events_list";
    const safeName = "google-workspace_calendar_events_list";
    const tool = (name: string) => ({
      name,
      description: "Fixture tool",
      input_schema: { type: "object" as const, properties: {} },
    });
    const history = (name: string): LLMRequest["messages"] => [
      { role: "user", content: "What is on my calendar today?" },
      { role: "assistant", content: [{ type: "tool_use", id: "call_1", name, input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "[]" }] },
    ];

    it("sends dotted MCP tool names to the Responses API under a safe alias", async () => {
      responsesCreateMock.mockResolvedValue({
        output: [{ type: "function_call", call_id: "call_2", name: safeName, arguments: "{}" }],
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      const provider = new OpenAIProvider({ type: "openai", model: "gpt-5.5", openaiApiKey: "sk" });

      const response = await provider.createMessage({
        model: "gpt-5.5",
        maxTokens: 64,
        system: "system",
        tools: [tool(mcpName), tool("read_file")],
        messages: history(mcpName),
      });

      const body = responsesCreateMock.mock.calls[0][0];
      expect(body.tools.map((item: Any) => item.name)).toEqual([safeName, "read_file"]);
      expect(body.input).toContainEqual(
        expect.objectContaining({ type: "function_call", call_id: "call_1", name: safeName }),
      );
      expect(JSON.stringify(body)).not.toContain(mcpName);
      expect(response.content).toEqual([
        { type: "tool_use", id: "call_2", name: mcpName, input: {} },
      ]);
    });

    it("keeps Chat Completions tool names within 64 characters and maps calls back", async () => {
      const longName = `google-workspace.${"calendar_".repeat(6)}events_list`;
      // The model calls the first tool it was offered, under the name it was offered.
      chatCompletionsCreateMock.mockImplementationOnce(async (body: Any) => ({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              tool_calls: [
                {
                  type: "function",
                  id: "call_2",
                  function: { name: body.tools[0].function.name, arguments: "{}" },
                },
              ],
            },
          },
        ],
      }));
      const provider = new OpenAIProvider({ type: "openai", model: "gpt-4o", openaiApiKey: "sk" });

      const response = await provider.createMessage({
        model: "gpt-4o",
        maxTokens: 64,
        system: "system",
        tools: [tool(longName), tool("read_file")],
        messages: history(longName),
      });

      const body = chatCompletionsCreateMock.mock.calls[0][0];
      const alias = body.tools[0].function.name;
      expect(alias).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(body.tools.map((item: Any) => item.function.name)).toEqual([alias, "read_file"]);
      expect(JSON.stringify(body.messages)).toContain(`"name":"${alias}"`);
      expect(JSON.stringify(body)).not.toContain(longName);
      expect(response.content).toEqual([
        { type: "tool_use", id: "call_2", name: longName, input: {} },
      ]);
    });

    it("maps ChatGPT subscription tool calls back to the dotted MCP name", async () => {
      completeMock.mockResolvedValue({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "call_2", name: safeName, arguments: {} }],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      });
      const provider = new OpenAIProvider(makeConfig());

      const response = await provider.createMessage({
        ...makeRequest(),
        tools: [tool(mcpName)],
        messages: history(mcpName),
      });

      const context = completeMock.mock.calls[0][1];
      expect(context.tools.map((item: Any) => item.name)).toEqual([safeName]);
      expect(context.messages[1].content).toContainEqual(
        expect.objectContaining({ type: "toolCall", id: "call_1", name: safeName }),
      );
      expect(response.content).toEqual([
        { type: "tool_use", id: "call_2", name: mcpName, input: {} },
      ]);
    });

    it("sends tool names that already match the API pattern unchanged", async () => {
      chatCompletionsCreateMock.mockResolvedValue({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              tool_calls: [
                {
                  type: "function",
                  id: "call_1",
                  function: { name: "read_file", arguments: "{}" },
                },
              ],
            },
          },
        ],
      });
      const provider = new OpenAIProvider({ type: "openai", model: "gpt-4o", openaiApiKey: "sk" });

      const response = await provider.createMessage({
        model: "gpt-4o",
        maxTokens: 64,
        system: "system",
        tools: [tool("read_file"), tool("mcp_github-search")],
        messages: [{ role: "user", content: "inspect the file" }],
      });

      const body = chatCompletionsCreateMock.mock.calls[0][0];
      expect(body.tools.map((item: Any) => item.function.name)).toEqual([
        "read_file",
        "mcp_github-search",
      ]);
      expect(response.content).toEqual([
        { type: "tool_use", id: "call_1", name: "read_file", input: {} },
      ]);
    });
  });
});
