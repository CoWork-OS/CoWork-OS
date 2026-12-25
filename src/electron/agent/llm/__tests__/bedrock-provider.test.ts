import type { ContentBlock } from "@aws-sdk/client-bedrock-runtime";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LLMProviderConfig, LLMRequest } from "../types";
import { BedrockProvider } from "../bedrock-provider";

// Keep provider initialization predictable; no profile creds needed

let capturedConverseInput: Any = null;
let mockUsage: Any = { inputTokens: 10, outputTokens: 20 };

vi.mock("@aws-sdk/client-bedrock-runtime", () => ({
  BedrockRuntimeClient: vi.fn().mockImplementation(function (this: Any) {
    this.send = vi.fn(async (command: Any) => {
      capturedConverseInput = command?.input ?? null;
      return {
        output: {
          message: {
            content: [{ text: "ok" }],
          },
        },
        stopReason: "end_turn",
        usage: mockUsage,
      };
    });
  }),
  ConverseCommand: vi.fn().mockImplementation(function (input: Any) {
    return { input };
  }),
}));

const config: LLMProviderConfig = {
  type: "bedrock",
  model: "us.anthropic.claude-opus-4-6-v1",
  awsRegion: "us-east-1",
};

describe("BedrockProvider", () => {
  beforeEach(() => {
    capturedConverseInput = null;
    mockUsage = { inputTokens: 10, outputTokens: 20 };
    vi.clearAllMocks();
  });

  it.each([
    "global.anthropic.claude-fable-5-2",
    "global.anthropic.claude-opus-5-6",
    "in.anthropic.claude-sonnet-5-6",
    "us.anthropic.claude-opus-4-6-v1",
  ])("returns signed thinking and effort to the selected Bedrock model %s", async (model) => {
    const provider = new BedrockProvider({ ...config, model });
    const send = (await (provider as Any).getRuntime()).client.send;
    send.mockResolvedValueOnce({
      output: {
        message: {
          content: [
            { reasoningContent: { reasoningText: { text: "", signature: "signed-thinking" } } },
            {
              toolUse: { toolUseId: "tool_1", name: "lookup", input: {} },
            },
          ],
        },
      },
      stopReason: "tool_use",
    });
    const request: LLMRequest = {
      model,
      maxTokens: 200_000,
      reasoningEffort: "high",
      messages: [{ role: "user", content: "Check the fixture" }],
      tools: [{ name: "lookup", description: "Read fixture", input_schema: { type: "object" } }],
    };
    const first = await provider.createMessage(request);
    expect(first.stopReason).toBe("tool_use");
    expect(send.mock.calls[0][0].input).toMatchObject({
      modelId: model,
      inferenceConfig: { maxTokens: 128_000 },
      additionalModelRequestFields: {
        thinking: { type: "adaptive" },
        output_config: { effort: "high" },
      },
      toolConfig: {
        tools: [expect.objectContaining({ toolSpec: expect.objectContaining({ name: "lookup" }) })],
      },
    });

    const continuation: LLMRequest = {
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: first.content, reasoning: first.reasoning },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tool_1", content: "fixture" }],
        },
      ],
    };
    await provider.createMessage(continuation);
    expect(capturedConverseInput.messages[1].content[0]).toMatchObject({
      reasoningContent: { reasoningText: { text: "", signature: "signed-thinking" } },
    });
    expect(capturedConverseInput.modelId).toBe(model);
    expect(capturedConverseInput.messages.at(-1).content[0].toolResult).toMatchObject({
      toolUseId: "tool_1",
      content: [{ text: "fixture" }],
    });
    await provider.createMessage({ ...continuation, system: "Changed instructions" });
    expect(capturedConverseInput.messages[1].content[0]).toHaveProperty("toolUse");
  });

  it("sends MCP tool names as safe names of at most 64 characters and maps calls back", async () => {
    const mcpName = "google-workspace.calendar_events_list";
    const longName = `google-workspace.${"calendar_".repeat(6)}events_list`;
    const provider = new BedrockProvider(config);
    const send = (await (provider as Any).getRuntime()).client.send;
    send.mockImplementationOnce(async (command: Any) => {
      capturedConverseInput = command.input;
      const [offered, long] = command.input.toolConfig.tools;
      return {
        output: {
          message: {
            content: [
              { toolUse: { toolUseId: "tool_2", name: offered.toolSpec.name, input: {} } },
              { toolUse: { toolUseId: "tool_3", name: long.toolSpec.name, input: {} } },
            ],
          },
        },
        stopReason: "tool_use",
      };
    });
    const tool = (name: string) => ({
      name,
      description: "Fixture tool",
      input_schema: { type: "object" as const, properties: {} },
    });

    const response = await provider.createMessage({
      model: config.model!,
      maxTokens: 1_000,
      system: "system",
      tools: [tool(mcpName), tool(longName), tool("lookup")],
      messages: [
        { role: "user", content: "What is on my calendar today?" },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "tool_1", name: mcpName, input: {} }],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "tool_1", content: "[]" }] },
      ],
    });

    const names = capturedConverseInput.toolConfig.tools.map((item: Any) => item.toolSpec.name);
    expect(names[0]).toBe("google-workspace_calendar_events_list");
    expect(names[1]).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(names[2]).toBe("lookup");
    expect(capturedConverseInput.messages[1].content[0].toolUse.name).toBe(names[0]);
    expect(response.content).toEqual([
      { type: "tool_use", id: "tool_2", name: mcpName, input: {} },
      { type: "tool_use", id: "tool_3", name: longName, input: {} },
    ]);
  });

  it("does not retry a cache-related backend error when no cache controls were sent", async () => {
    const provider = new BedrockProvider(config);
    const send = (await (provider as Any).getRuntime()).client.send;
    const error = Object.assign(new Error("Unknown cachePoint parameter"), {
      $metadata: { httpStatusCode: 400 },
    });
    send.mockRejectedValueOnce(error).mockResolvedValueOnce({
      output: { message: { content: [{ text: "unexpected retry" }] } },
      stopReason: "end_turn",
      usage: {},
    });
    await expect(
      provider.createMessage({
        model: config.model,
        maxTokens: 64,
        system: "system",
        messages: [{ role: "user", content: "hello" }],
      }),
    ).rejects.toBe(error);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("remembers rejected cache points for subsequent calls to the same model", async () => {
    const provider = new BedrockProvider(config);
    const send = (await (provider as Any).getRuntime()).client.send;
    send.mockRejectedValueOnce(
      Object.assign(new Error("Unknown cachePoint parameter"), {
        $metadata: { httpStatusCode: 400 },
      }),
    );
    const input: LLMRequest = {
      model: config.model,
      maxTokens: 64,
      system: "Complete system instructions",
      messages: [{ role: "user", content: "hello" }],
      promptCache: { mode: "bedrock", ttl: "5m" },
    };
    await provider.createMessage(input);
    await provider.createMessage(input);
    expect(send).toHaveBeenCalledTimes(3);
    for (const [command] of send.mock.calls.slice(1)) {
      expect(JSON.stringify(command.input)).not.toContain("cachePoint");
      expect(command.input.system).toEqual([{ text: input.system }]);
    }
  });

  it("uses Nova's supported cache fields and short TTL even when long caching is requested", async () => {
    const provider = new BedrockProvider({ ...config, model: "us.amazon.nova-pro-v1:0" });
    await provider.createMessage({
      model: "us.amazon.nova-pro-v1:0",
      maxTokens: 64,
      system: "Stable system",
      messages: [{ role: "user", content: "hello" }],
      tools: [
        {
          name: "read_fixture",
          description: "Read fixture",
          input_schema: { type: "object", properties: {} },
        },
      ],
      promptCache: { mode: "bedrock", ttl: "1h" },
    });
    expect(capturedConverseInput.system.at(-1)).toEqual({ cachePoint: { type: "default" } });
    expect(capturedConverseInput.messages.at(-1).content.at(-1)).toEqual({
      cachePoint: { type: "default" },
    });
    expect(capturedConverseInput.toolConfig.tools).toHaveLength(1);
    expect(capturedConverseInput.toolConfig.tools[0].toolSpec.name).toBe("read_fixture");
    expect(JSON.stringify(capturedConverseInput.toolConfig)).not.toContain("cachePoint");
  });

  it("rewrites terminal synthetic assistant placeholder into a user message for Bedrock", async () => {
    const provider = new BedrockProvider(config);

    const request: LLMRequest = {
      model: config.model,
      maxTokens: 10,
      system: "system prompt",
      messages: [
        { role: "user", content: "start task" },
        {
          role: "assistant",
          content: [{ type: "text", text: "I understand. Let me continue." }],
        },
      ],
    };

    const response = await provider.createMessage(request);

    expect(response.content).toEqual([{ type: "text", text: "ok" }]);
    expect(capturedConverseInput).toBeDefined();
    expect(capturedConverseInput.messages).toHaveLength(1);
    expect(capturedConverseInput.messages[0]).toMatchObject({
      role: "user",
      content: expect.arrayContaining([
        { text: "start task" },
        { text: "I understand. Let me continue." },
      ]),
    });
  });

  it("does not rewrite terminal assistant messages that contain real assistant content", async () => {
    const provider = new BedrockProvider(config);

    const request: LLMRequest = {
      model: config.model,
      maxTokens: 10,
      system: "system prompt",
      messages: [
        { role: "user", content: "start task" },
        {
          role: "assistant",
          content: [{ type: "text", text: "I completed the step." }],
        },
      ],
    };

    await provider.createMessage(request);

    expect(capturedConverseInput).toBeDefined();
    expect(capturedConverseInput.messages[1]).toMatchObject({
      role: "assistant",
      content: [{ text: "I completed the step." }],
    });
  });

  it("writes Bedrock cache points and returns cache usage separately", async () => {
    mockUsage = {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadInputTokens: 60,
      cacheWriteInputTokens: 40,
      cacheDetails: [{ inputTokens: 40, ttl: "1h" }],
    };
    const provider = new BedrockProvider(config);

    const response = await provider.createMessage({
      model: config.model,
      maxTokens: 128,
      system: "stable instructions\n\ncurrent turn context",
      systemBlocks: [
        {
          text: "current turn context",
          scope: "turn",
          cacheable: false,
          stableKey: "time:1",
        },
        {
          text: "stable instructions",
          scope: "session",
          cacheable: true,
          stableKey: "identity:1",
        },
      ],
      promptCache: {
        mode: "bedrock",
        ttl: "1h",
        explicitRecentMessages: 3,
      },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(capturedConverseInput.system).toEqual([
      { text: "stable instructions" },
      { cachePoint: { type: "default", ttl: "1h" } },
      { text: "current turn context" },
    ]);
    expect(capturedConverseInput.messages.at(-1).content).toEqual([
      { text: "hello" },
      { cachePoint: { type: "default", ttl: "1h" } },
    ]);
    expect(response.usage).toEqual({
      // Inclusive usage contract: 100 uncached + 60 cache reads + 40 cache writes.
      inputTokens: 200,
      outputTokens: 20,
      cachedTokens: 60,
      cacheWriteTokens: 40,
      cacheWriteTtl: "1h",
    });
  });

  it("does not send an empty cache-only tool configuration", async () => {
    const provider = new BedrockProvider(config);

    await provider.createMessage({
      model: config.model,
      maxTokens: 64,
      system: "stable instructions",
      promptCache: {
        mode: "bedrock",
        ttl: "5m",
        explicitRecentMessages: 3,
      },
      messages: [{ role: "user", content: "hello" }],
      tools: [],
    });

    expect(capturedConverseInput.toolConfig).toBeUndefined();
  });

  it("merges consecutive user turns and keeps valid tool_result blocks aligned", async () => {
    const provider = new BedrockProvider(config);

    const request: LLMRequest = {
      model: config.model,
      maxTokens: 10,
      system: "system prompt",
      messages: [
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "tool_1",
              name: "read_file",
              input: { path: "README.md" },
            },
          ],
        },
        { role: "user", content: "<cowork_memory_recall>\ncontext\n</cowork_memory_recall>" },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tool_1",
              content: '{"ok":true}',
            },
          ],
        },
      ],
    };

    await provider.createMessage(request);

    expect(capturedConverseInput).toBeDefined();
    expect(capturedConverseInput.messages).toHaveLength(3);
    expect(capturedConverseInput.messages[1].role).toBe("user");
    expect(capturedConverseInput.messages[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toolResult: expect.objectContaining({ toolUseId: "tool_1", status: "success" }),
        }),
      ]),
    );
    expect(capturedConverseInput.messages[1].content.some((block: Any) => !!block.text)).toBe(
      false,
    );
    expect(capturedConverseInput.messages[2].role).toBe("user");
    expect(capturedConverseInput.messages[2].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: "<cowork_memory_recall>\ncontext\n</cowork_memory_recall>",
        }),
      ]),
    );
  });

  it("rewrites orphan tool_result blocks into text to keep transcript valid", async () => {
    const provider = new BedrockProvider(config);

    const request: LLMRequest = {
      model: config.model,
      maxTokens: 10,
      system: "system prompt",
      messages: [
        { role: "user", content: "start task" },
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

    expect(capturedConverseInput).toBeDefined();
    const lastContent = capturedConverseInput.messages[2].content;
    expect(lastContent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: "[Recovered prior tool output omitted to preserve valid tool-call sequencing.]",
        }),
      ]),
    );
    expect(lastContent.some((block: Any) => !!block.toolResult)).toBe(false);
  });

  it("rewrites assistant tool_use blocks when next user turn does not provide immediate tool_result", async () => {
    const provider = new BedrockProvider(config);

    const request: LLMRequest = {
      model: config.model,
      maxTokens: 10,
      system: "system prompt",
      messages: [
        { role: "user", content: "start task" },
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

    expect(capturedConverseInput).toBeDefined();
    const assistantContent = capturedConverseInput.messages[1].content;
    expect(assistantContent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: "[Recovered prior tool request omitted to preserve valid tool-call sequencing.]",
        }),
      ]),
    );
    expect(assistantContent.some((block: Any) => !!block.toolUse)).toBe(false);
  });

  it("normalizes Bedrock model tokens by stripping date/version suffixes", () => {
    const provider = new BedrockProvider(config) as Any;

    expect(provider.extractModelToken("anthropic.claude-haiku-4-5-20250514")).toBe(
      "claude-haiku-4-5",
    );
    expect(
      provider.extractModelToken(
        "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-3-5-sonnet-20241022-v2:0",
      ),
    ).toBe("claude-3-5-sonnet");
  });

  it("prefers the matching inference profile family instead of the first available profile", async () => {
    const provider = new BedrockProvider(config) as Any;

    provider.getClaudeInferenceProfiles = vi.fn().mockResolvedValue([
      {
        id: "us.anthropic.claude-3-sonnet-v1:0",
        type: "SYSTEM_DEFINED",
        modelArns: [
          "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-3-sonnet-20240229-v1:0",
        ],
      },
      {
        id: "us.anthropic.claude-haiku-4-5-v1:0",
        type: "SYSTEM_DEFINED",
        modelArns: [
          "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20250514-v1:0",
        ],
      },
    ]);

    const resolved = await provider.resolveInferenceProfileFallback(
      "anthropic.claude-haiku-4-5-20250514",
    );

    expect(resolved).toBe("us.anthropic.claude-haiku-4-5-v1:0");
  });

  it("does not silently downgrade to a different family when no compatible profile exists", async () => {
    const provider = new BedrockProvider(config) as Any;

    provider.getClaudeInferenceProfiles = vi.fn().mockResolvedValue([
      {
        id: "us.anthropic.claude-3-sonnet-v1:0",
        type: "SYSTEM_DEFINED",
        modelArns: [
          "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-3-sonnet-20240229-v1:0",
        ],
      },
    ]);

    const resolved = await provider.resolveInferenceProfileFallback(
      "anthropic.claude-haiku-4-5-20250514",
    );

    expect(resolved).toBeNull();
  });

  it.each([
    ["claude-opus-5-6", "claude-opus-5"],
    ["claude-sonnet-5-6", "claude-sonnet-5"],
  ])("does not route %s to an older %s profile", async (requested, older) => {
    const profile = (name: string) => ({
      id: `us.anthropic.${name}`,
      type: "SYSTEM_DEFINED",
      modelArns: [`arn:aws:bedrock:us-east-1::foundation-model/anthropic.${name}`],
    });
    const provider = new BedrockProvider(config) as Any;
    provider.getClaudeInferenceProfiles = vi.fn().mockResolvedValue([profile(older)]);
    await expect(
      provider.resolveInferenceProfileFallback(`anthropic.${requested}`),
    ).resolves.toBeNull();

    provider.getClaudeInferenceProfiles.mockResolvedValue([profile(older), profile(requested)]);
    await expect(provider.resolveInferenceProfileFallback(`anthropic.${requested}`)).resolves.toBe(
      `us.anthropic.${requested}`,
    );
  });

  it("clamps maxTokens on inference-profile retry path", async () => {
    const provider = new BedrockProvider(config) as Any;
    vi.spyOn(provider, "resolveModelId").mockResolvedValue("anthropic.claude-haiku-4-5-20250514");
    vi.spyOn(provider, "resolveInferenceProfileFallback").mockResolvedValue(
      "us.anthropic.claude-3-sonnet-20240229-v1:0",
    );

    const send = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Model requires an inference profile and does not support on-demand throughput."),
      )
      .mockResolvedValueOnce({
        output: {
          message: {
            content: [{ text: "ok" }],
          },
        },
        stopReason: "end_turn",
        usage: {
          inputTokens: 10,
          outputTokens: 20,
        },
      });
    // The runtime client is created on first use.
    (await provider.getRuntime()).client.send = send;

    await provider.createMessage({
      model: "anthropic.claude-haiku-4-5-20250514",
      maxTokens: 48_000,
      system: "system prompt",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(send).toHaveBeenCalledTimes(2);
    const retryInput = send.mock.calls[1][0].input;
    expect(retryInput.modelId).toBe("us.anthropic.claude-3-sonnet-20240229-v1:0");
    expect(retryInput.inferenceConfig.maxTokens).toBe(4096);
  });
});

describe("BedrockProvider stop reasons", () => {
  const convert = (stopReason: string) =>
    (new BedrockProvider(config) as Any).convertResponse({
      output: { message: { content: [{ text: "partial" }] } },
      stopReason,
      usage: { inputTokens: 1, outputTokens: 1 },
    });

  it.each([
    ["content_filtered", "refusal"],
    ["guardrail_intervened", "refusal"],
    ["model_context_window_exceeded", "max_tokens"],
    ["end_turn", "end_turn"],
  ])("maps %s to %s", (stopReason, expected) => {
    expect(convert(stopReason).stopReason).toBe(expected);
  });

  it.each(["malformed_model_output", "malformed_tool_use"])(
    "raises a retryable error for %s instead of accepting the output as final",
    (stopReason) => {
      expect(() => convert(stopReason)).toThrow(
        expect.objectContaining({ retryable: true, code: stopReason }),
      );
    },
  );
});

describe("BedrockProvider usage", () => {
  it("reports cache reads and writes inside inputTokens", () => {
    const response = (new BedrockProvider(config) as Any).convertResponse({
      output: { message: { content: [{ text: "ok" }] } },
      stopReason: "end_turn",
      usage: {
        inputTokens: 1_000,
        outputTokens: 50,
        cacheReadInputTokens: 9_000,
        cacheWriteInputTokens: 500,
      },
    });

    expect(response.usage).toMatchObject({
      inputTokens: 10_500,
      outputTokens: 50,
      cachedTokens: 9_000,
      cacheWriteTokens: 500,
    });
  });

  describe("extended thinking", () => {
    const budgetModel = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
    const request: LLMRequest = {
      model: budgetModel,
      maxTokens: 1_024,
      system: "system",
      messages: [{ role: "user", content: "Check the fixture" }],
    };
    const awsError = (message: string, status = 400) =>
      Object.assign(new Error(message), { $metadata: { httpStatusCode: status } });

    it("uses saved effort for the Converse thinking budget and honors an explicit opt-out", async () => {
      const provider = new BedrockProvider({ ...config, anthropicReasoningEffort: "medium" });
      await provider.createMessage(request);
      expect(capturedConverseInput).toMatchObject({
        additionalModelRequestFields: { thinking: { type: "enabled", budget_tokens: 8_192 } },
        inferenceConfig: { maxTokens: 9_216 },
      });
      await provider.createMessage({ ...request, reasoningEffort: "none" });
      expect(capturedConverseInput.additionalModelRequestFields).toBeUndefined();
      expect(capturedConverseInput.inferenceConfig.maxTokens).toBe(1_024);
    });

    it("uses the saved Anthropic extra_high alias with the Converse budget shape", async () => {
      const provider = new BedrockProvider({ ...config, anthropicReasoningEffort: "extra_high" });
      await provider.createMessage(request);
      expect(capturedConverseInput).toMatchObject({
        additionalModelRequestFields: { thinking: { type: "enabled", budget_tokens: 32_768 } },
        inferenceConfig: { maxTokens: 33_792 },
      });
    });

    it("sends no thinking fields for non-Claude Bedrock models with saved effort", async () => {
      const provider = new BedrockProvider({ ...config, anthropicReasoningEffort: "high" });
      await provider.createMessage({ ...request, model: "us.amazon.nova-pro-v1" });
      expect(capturedConverseInput.additionalModelRequestFields).toBeUndefined();
      expect(capturedConverseInput.inferenceConfig.maxTokens).toBe(1_024);
    });

    it("round-trips signed and redacted SDK reasoning blocks through a merged user and tool turn", async () => {
      const provider = new BedrockProvider(config);
      const send = (await (provider as Any).getRuntime()).client.send;
      const signed = { reasoningContent: { reasoningText: { text: "plan", signature: "sig-1" } } };
      const redacted = { reasoningContent: { redactedContent: Uint8Array.of(0, 128, 255) } };
      const toolUse = { toolUse: { toolUseId: "tool_1", name: "lookup", input: {} } };
      const content = [signed, redacted, toolUse] satisfies ContentBlock[];
      send.mockResolvedValueOnce({ output: { message: { content } }, stopReason: "tool_use" });
      const firstRequest: LLMRequest = {
        ...request,
        reasoningEffort: "low",
        messages: [{ role: "user", content: "Pinned context" }, ...request.messages],
        tools: [{ name: "lookup", description: "Read fixture", input_schema: { type: "object" } }],
      };
      const first = await provider.createMessage(firstRequest);
      expect(first.reasoning).toHaveLength(2);
      expect(first.content).toEqual([
        { type: "tool_use", id: "tool_1", name: "lookup", input: {} },
      ]);
      const continuation: LLMRequest = {
        ...firstRequest,
        messages: [
          ...firstRequest.messages,
          { role: "assistant", content: first.content, reasoning: first.reasoning },
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "tool_1", content: "ok" }],
          },
        ],
      };
      await provider.createMessage(continuation);
      expect(capturedConverseInput.messages[1].content).toEqual(content);
      expect(capturedConverseInput.additionalModelRequestFields).toEqual({
        thinking: { type: "enabled", budget_tokens: 4_096 },
      });
      await provider.createMessage({ ...continuation, system: "Changed instructions" });
      expect(capturedConverseInput.messages[1].content).toEqual([toolUse]);
      expect(capturedConverseInput.additionalModelRequestFields).toBeUndefined();
      expect(capturedConverseInput.inferenceConfig.maxTokens).toBe(1_024);
    });

    it("retries a rejected signature without replay and keeps adaptive thinking enabled", async () => {
      const provider = new BedrockProvider(config);
      const send = (await (provider as Any).getRuntime()).client.send;
      const signed = { reasoningContent: { reasoningText: { text: "plan", signature: "sig-1" } } };
      send.mockResolvedValueOnce({
        output: { message: { content: [signed, { text: "first" }] satisfies ContentBlock[] } },
        stopReason: "end_turn",
      });
      const firstRequest: LLMRequest = { ...request, model: config.model, reasoningEffort: "high" };
      const first = await provider.createMessage(firstRequest);
      const continuation: LLMRequest = {
        ...firstRequest,
        messages: [
          ...firstRequest.messages,
          { role: "assistant", content: first.content, reasoning: first.reasoning },
          { role: "user", content: "Continue" },
        ],
      };
      send.mockRejectedValueOnce(awsError("Invalid signature in the thinking block"));
      await provider.createMessage(continuation);
      expect(send.mock.calls[1][0].input.messages[1].content[0]).toEqual(signed);
      expect(capturedConverseInput.messages[1].content).toEqual([{ text: "first" }]);
      expect(capturedConverseInput.additionalModelRequestFields.thinking).toEqual({
        type: "adaptive",
      });
      await provider.createMessage(firstRequest);
      expect(capturedConverseInput.additionalModelRequestFields.thinking).toEqual({
        type: "adaptive",
      });
    });

    it("retries a rejected thinking configuration and remembers it only for that model", async () => {
      const provider = new BedrockProvider({ ...config, anthropicReasoningEffort: "high" });
      const send = (await (provider as Any).getRuntime()).client.send;
      send.mockRejectedValueOnce(
        awsError("Unexpected field 'thinking' in additionalModelRequestFields"),
      );
      await provider.createMessage(request);
      expect(send.mock.calls[0][0].input.additionalModelRequestFields.thinking).toMatchObject({
        type: "enabled",
      });
      expect(capturedConverseInput.additionalModelRequestFields).toBeUndefined();
      await provider.createMessage(request);
      expect(capturedConverseInput.additionalModelRequestFields).toBeUndefined();
      await provider.createMessage({ ...request, model: config.model });
      expect(capturedConverseInput.additionalModelRequestFields.thinking).toEqual({
        type: "adaptive",
      });
      expect(send).toHaveBeenCalledTimes(4);
    });

    it.each([
      ["ValidationException: invalid tool schema", 400],
      ["Unauthorized to invoke thinking", 403],
    ])("does not retry unrelated Bedrock errors (%s)", async (message, status) => {
      const provider = new BedrockProvider(config);
      const send = (await (provider as Any).getRuntime()).client.send;
      const error = awsError(message, status);
      send.mockRejectedValueOnce(error);
      const withThinking: LLMRequest = { ...request, reasoningEffort: "medium" };
      await expect(provider.createMessage(withThinking)).rejects.toBe(error);
      expect(send).toHaveBeenCalledTimes(1);
      await provider.createMessage(withThinking);
      expect(capturedConverseInput.additionalModelRequestFields.thinking.type).toBe("enabled");
    });

    it("handles an abort during a thinking retry through the normal error path", async () => {
      const provider = new BedrockProvider(config);
      const send = (await (provider as Any).getRuntime()).client.send;
      send
        .mockRejectedValueOnce(awsError("Unsupported thinking configuration"))
        .mockRejectedValueOnce(Object.assign(new Error("request aborted"), { name: "AbortError" }));
      const signal = new AbortController().signal;
      await expect(
        provider.createMessage({ ...request, reasoningEffort: "low", signal }),
      ).rejects.toThrow("Request cancelled");
      expect(send.mock.calls.map((call: Any) => call[1])).toEqual([
        { abortSignal: signal },
        { abortSignal: signal },
      ]);
    });
  });
});
