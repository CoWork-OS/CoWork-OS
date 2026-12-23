import { beforeEach, describe, expect, it, vi } from "vitest";

import { appendAssistantResponseToConversation } from "../../executor-loop-utils";
import { ContextManager } from "../../context-manager";
import { AnthropicProvider } from "../anthropic-provider";
import type { LLMMessage, LLMRequest } from "../types";

const anthropicCreateMock = vi.fn();
const anthropicStreamFinalMessageMock = vi.fn();
const anthropicStreamMock = vi.fn();
const anthropicConstructorMock = vi.fn();

vi.mock("@anthropic-ai/sdk", () => ({
  default: vi.fn().mockImplementation(function AnthropicMock(options: Any) {
    anthropicConstructorMock(options);
    return {
      messages: {
        create: (...args: Any[]) => anthropicCreateMock(...args),
        stream: (...args: Any[]) => anthropicStreamMock(...args),
      },
    };
  }),
}));

function makeRequest(): LLMRequest {
  return {
    model: "claude-sonnet-4-6",
    maxTokens: 128,
    system: "system",
    messages: [{ role: "user", content: "hello" }],
  };
}

describe("AnthropicProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    anthropicCreateMock.mockResolvedValue({
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    anthropicStreamFinalMessageMock.mockResolvedValue({
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    anthropicStreamMock.mockReturnValue({
      finalMessage: anthropicStreamFinalMessageMock,
    });
  });

  it("creates the SDK client on the first request and reuses it", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "sk-ant-api-test",
    });
    expect(anthropicConstructorMock).not.toHaveBeenCalled();

    await provider.createMessage(makeRequest());
    await provider.createMessage(makeRequest());

    expect(anthropicConstructorMock).toHaveBeenCalledTimes(1);
  });

  it("uses API key auth for standard Claude API keys", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "sk-ant-api-test",
    });

    await provider.createMessage(makeRequest());

    expect(anthropicConstructorMock).toHaveBeenCalledWith({
      apiKey: "sk-ant-api-test",
      fetch: expect.any(Function),
    });
  });

  it("falls back through automatic and explicit cache rejection once, preserving instructions", async () => {
    const cacheError = Object.assign(new Error("cache_control is not supported"), { status: 400 });
    anthropicCreateMock.mockRejectedValueOnce(cacheError).mockRejectedValueOnce(cacheError);
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "test-key",
    });
    const input = {
      ...makeRequest(),
      promptCache: { mode: "anthropic_auto", ttl: "5m" },
    } as LLMRequest;
    await provider.createMessage(input);
    await provider.createMessage(input);
    expect(anthropicCreateMock).toHaveBeenCalledTimes(4);
    const payloads = anthropicCreateMock.mock.calls.map(([payload]) => payload);
    expect(payloads[0].cache_control).toBeDefined();
    expect(payloads[1].cache_control).toBeUndefined();
    expect(payloads[1].system[0].cache_control).toBeDefined();
    for (const payload of payloads.slice(2)) {
      expect(JSON.stringify(payload)).not.toContain("cache_control");
      expect(JSON.stringify(payload.system)).toContain("system");
    }
  });

  it.each([0, 10])(
    "keeps explicit cache breakpoints within the provider limit for %s recent messages",
    async (recent) => {
      const provider = new AnthropicProvider({
        type: "anthropic",
        model: "claude-sonnet-4-6",
        anthropicApiKey: "test-key",
      });
      await provider.createMessage({
        ...makeRequest(),
        messages: Array.from({ length: 8 }, (_, i) => ({
          role: i % 2 ? "assistant" : "user",
          content: `message ${i}`,
        })),
        promptCache: { mode: "anthropic_explicit", ttl: "5m", explicitRecentMessages: recent },
      });
      const count =
        JSON.stringify(anthropicCreateMock.mock.calls[0][0]).split('"cache_control"').length - 1;
      expect(count).toBe(recent === 0 ? 1 : 4);
    },
  );

  it("uses authToken headers for Claude subscription tokens", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "sk-ant-oat01-subscription-token",
    });

    await provider.createMessage(makeRequest());

    expect(anthropicConstructorMock).toHaveBeenCalledWith({
      apiKey: null,
      fetch: expect.any(Function),
      authToken: "sk-ant-oat01-subscription-token",
      defaultHeaders: {
        "anthropic-beta": "claude-code-20250219,oauth-2025-04-20",
        "x-app": "cli",
      },
    });
  });

  it("uses the same cache-write request controls for Claude subscription tokens", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "sk-ant-oat01-subscription-token",
    });

    await provider.createMessage({
      ...makeRequest(),
      promptCache: {
        mode: "anthropic_auto",
        ttl: "1h",
        explicitRecentMessages: 3,
      },
    });

    expect(anthropicCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ cache_control: { type: "ephemeral", ttl: "1h" } }),
      undefined,
    );
  });

  it("preserves scoped-context headers and handles feature/cache fallbacks on SDK streaming requests", async () => {
    anthropicCreateMock.mockRejectedValue(
      new Error("Streaming is required for operations that may take longer than 10 minutes"),
    );
    anthropicStreamFinalMessageMock
      .mockRejectedValueOnce(Object.assign(new Error("clear_at is not supported"), { status: 400 }))
      .mockRejectedValueOnce(
        Object.assign(new Error("cache_control is not supported"), { status: 400 }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error("cache_control is not supported"), { status: 400 }),
      );
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-opus-5-5",
      anthropicApiKey: "sk-ant-oat01-fixture",
    });
    const response = await provider.createMessage({
      ...makeRequest(),
      model: "claude-opus-5-5",
      systemBlocks: [
        { text: "Stable", scope: "session", cacheable: true, stableKey: "stable" },
        { text: "Current", scope: "turn", cacheable: false, stableKey: "turn" },
      ],
      promptCache: { mode: "anthropic_auto", ttl: "5m" },
    });
    expect(anthropicStreamMock).toHaveBeenCalledTimes(4);
    expect(anthropicStreamMock.mock.calls[0][1].headers["anthropic-beta"]).toContain(
      "oauth-2025-04-20",
    );
    expect(anthropicStreamMock.mock.calls[0][1].headers["anthropic-beta"]).toContain(
      "mid-conversation-system-clear-at-2026-08-21",
    );
    const payload = anthropicStreamMock.mock.calls[3][0];
    expect(JSON.stringify(payload)).not.toContain("cache_control");
    expect(payload.system.map((block: Any) => block.text)).toEqual(["Stable", "Current"]);
    expect(response.providerContext).toBeUndefined();
  });

  it("normalizes legacy Claude snapshot IDs before making requests", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-haiku-4-5-20250514",
      anthropicApiKey: "sk-ant-api-test",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "claude-haiku-4-5-20250514",
    });

    expect(anthropicCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-haiku-4-5-20251001",
      }),
      undefined,
    );
  });

  it("tests the configured Claude model instead of the retired Haiku 3.5 health check", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-3-5-haiku-20241022",
      anthropicApiKey: "sk-ant-api-test",
    });

    const result = await provider.testConnection();

    expect(result).toEqual({ success: true });
    expect(anthropicCreateMock).toHaveBeenCalledWith({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 10,
      messages: [{ role: "user", content: "Hi" }],
    });
  });

  it("retries with streaming when Anthropic SDK rejects a long non-streaming request", async () => {
    anthropicCreateMock.mockRejectedValueOnce(
      new Error(
        "Streaming is required for operations that may take longer than 10 minutes. See https://github.com/anthropics/anthropic-sdk-typescript#long-requests for more details",
      ),
    );

    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-haiku-4-5",
      anthropicApiKey: "sk-ant-api-test",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "claude-haiku-4-5",
      maxTokens: 48000,
      tools: [
        {
          name: "test_tool",
          description: "test tool",
          input_schema: {
            type: "object",
            properties: {},
          },
        },
      ],
    });

    expect(anthropicCreateMock).toHaveBeenCalledTimes(1);
    expect(anthropicStreamMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 48000,
      }),
      undefined,
    );
    expect(anthropicStreamFinalMessageMock).toHaveBeenCalledTimes(1);
  });

  it.each(["claude-opus-4-6", "claude-sonnet-5"])(
    "never ends a %s request with an assistant prefill turn",
    async (model) => {
      const provider = new AnthropicProvider({
        type: "anthropic",
        model,
        anthropicApiKey: "sk-ant-api-test",
      });

      await provider.createMessage({
        ...makeRequest(),
        model,
        messages: [
          { role: "user", content: "Write the report" },
          { role: "assistant", content: [{ type: "text", text: "Section one is" }] },
        ],
      });

      const sent = anthropicCreateMock.mock.calls[0][0].messages;
      expect(sent.at(-1).role).toBe("user");
      expect(sent.at(-2)).toEqual({
        role: "assistant",
        content: [{ type: "text", text: "Section one is" }],
      });
    },
  );

  it("keeps assistant prefill for models that still support it", async () => {
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-haiku-4-5",
      anthropicApiKey: "sk-ant-api-test",
    });

    await provider.createMessage({
      ...makeRequest(),
      model: "claude-haiku-4-5",
      messages: [
        { role: "user", content: "Return JSON" },
        { role: "assistant", content: [{ type: "text", text: "{" }] },
      ],
    });

    expect(anthropicCreateMock.mock.calls[0][0].messages.at(-1).role).toBe("assistant");
  });

  it.each([
    ["refusal", "refusal"],
    ["model_context_window_exceeded", "max_tokens"],
    ["pause_turn", "max_tokens"],
    ["end_turn", "end_turn"],
  ])("maps the %s stop reason to %s", async (stopReason, expected) => {
    anthropicCreateMock.mockResolvedValueOnce({
      content: [{ type: "text", text: "partial" }],
      stop_reason: stopReason,
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const provider = new AnthropicProvider({
      type: "anthropic",
      model: "claude-sonnet-4-6",
      anthropicApiKey: "sk-ant-api-test",
    });

    const response = await provider.createMessage(makeRequest());

    expect(response.stopReason).toBe(expected);
  });

  it.each(["5m", "1h"] as const)(
    "pins the static system prefix with an explicit breakpoint under automatic caching (%s)",
    async (ttl) => {
      const provider = new AnthropicProvider({
        type: "anthropic",
        model: "claude-sonnet-4-6",
        anthropicApiKey: "sk-ant-api-test",
      });

      await provider.createMessage({
        ...makeRequest(),
        system: "Stable instructions\n\nCurrent time: now",
        systemBlocks: [
          { text: "Stable instructions", scope: "session", cacheable: true, stableKey: "id:1" },
          { text: "Current time: now", scope: "turn", cacheable: false, stableKey: "time:1" },
        ],
        promptCache: { mode: "anthropic_auto", ttl, explicitRecentMessages: 3 },
      });

      const payload = anthropicCreateMock.mock.calls[0][0];
      const marker = ttl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
      // Automatic caching follows the conversation tail; the explicit marker keeps
      // a guaranteed read point on the stable system prefix (same TTL, so the
      // longer-TTL-first ordering rule holds).
      expect(payload.cache_control).toEqual(marker);
      expect(payload.system[0]).toEqual({
        type: "text",
        text: "Stable instructions",
        cache_control: marker,
      });
      expect(payload.system[1].cache_control).toBeUndefined();
      const breakpoints = JSON.stringify(payload).split('"cache_control"').length - 1;
      expect(breakpoints).toBeLessThanOrEqual(4);
    },
  );

  describe("thinking and effort", () => {
    function providerFor(model: string, effort?: LLMRequest["reasoningEffort"]) {
      return new AnthropicProvider({
        type: "anthropic",
        model,
        anthropicApiKey: "sk-ant-api-test",
        ...(effort ? { anthropicReasoningEffort: effort } : {}),
      });
    }

    function sentPayload(callIndex = 0) {
      return anthropicCreateMock.mock.calls[callIndex][0];
    }

    function expectNoSamplingOrForcedToolChoice(payload: Any) {
      expect(payload).not.toHaveProperty("temperature");
      expect(payload).not.toHaveProperty("top_p");
      expect(payload).not.toHaveProperty("top_k");
      expect(payload).not.toHaveProperty("tool_choice");
      expect(JSON.stringify(payload)).not.toContain('"disabled"');
    }

    it("sends adaptive thinking explicitly and the saved effort on Opus 4.6", async () => {
      await providerFor("claude-opus-4-6", "high").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-6",
        maxTokens: 16_000,
      });

      const payload = sentPayload();
      expect(payload.thinking).toEqual({ type: "adaptive" });
      expect(payload.output_config).toEqual({ effort: "high" });
      expect(payload.max_tokens).toBe(16_000);
      expectNoSamplingOrForcedToolChoice(payload);
    });

    it("allows xhigh on Opus 4.8 and clamps it to high on Opus 4.6", async () => {
      await providerFor("claude-opus-4-8", "xhigh").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        maxTokens: 16_000,
      });
      await providerFor("claude-opus-4-6", "xhigh").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-6",
        maxTokens: 16_000,
      });

      expect(sentPayload(0).output_config).toEqual({ effort: "xhigh" });
      expect(sentPayload(1).output_config).toEqual({ effort: "high" });
    });

    it("leaves Opus 5.5 on its medium default effort and never disables its thinking", async () => {
      await providerFor("claude-opus-5-5").createMessage({
        ...makeRequest(),
        model: "claude-opus-5-5",
        maxTokens: 16_000,
      });
      await providerFor("claude-opus-5-5", "none").createMessage({
        ...makeRequest(),
        model: "claude-opus-5-5",
        maxTokens: 16_000,
      });

      expect(sentPayload(0).thinking).toEqual({ type: "adaptive" });
      expect(sentPayload(0)).not.toHaveProperty("output_config");
      expect(sentPayload(1)).not.toHaveProperty("thinking");
      expect(sentPayload(1).output_config).toEqual({ effort: "low" });
      expectNoSamplingOrForcedToolChoice(sentPayload(0));
      expectNoSamplingOrForcedToolChoice(sentPayload(1));
    });

    it("prefers the per-request effort over the saved one", async () => {
      await providerFor("claude-opus-4-8", "max").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        maxTokens: 16_000,
        reasoningEffort: "low",
      });

      expect(sentPayload().output_config).toEqual({ effort: "low" });
    });

    it("uses budget thinking on Sonnet 4 only when an effort is chosen", async () => {
      await providerFor("claude-sonnet-4-20250514").createMessage({
        ...makeRequest(),
        model: "claude-sonnet-4-20250514",
        maxTokens: 16_000,
      });
      await providerFor("claude-sonnet-4-20250514", "high").createMessage({
        ...makeRequest(),
        model: "claude-sonnet-4-20250514",
        maxTokens: 16_000,
      });

      expect(sentPayload(0)).not.toHaveProperty("thinking");
      const enabled = sentPayload(1);
      expect(enabled.thinking).toEqual({ type: "enabled", budget_tokens: 16_384 });
      expect(enabled.max_tokens).toBeGreaterThan(enabled.thinking.budget_tokens);
      // Sonnet 4 rejects effort.
      expect(enabled).not.toHaveProperty("output_config");
      expectNoSamplingOrForcedToolChoice(enabled);
    });

    it("never sends effort to Haiku 4.5", async () => {
      await providerFor("claude-haiku-4-5", "medium").createMessage({
        ...makeRequest(),
        model: "claude-haiku-4-5",
        maxTokens: 16_000,
      });

      expect(sentPayload()).not.toHaveProperty("output_config");
      expect(sentPayload().thinking).toEqual({ type: "enabled", budget_tokens: 8_192 });
    });

    it("keeps thinking and redacted thinking with their signatures out of the visible content", async () => {
      anthropicCreateMock.mockResolvedValueOnce({
        content: [
          { type: "thinking", thinking: "", signature: "sig-a" },
          { type: "redacted_thinking", data: "redacted-a" },
          { type: "text", text: "Reading the file." },
          { type: "tool_use", id: "tool-1", name: "read_file", input: { path: "a.ts" } },
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      const response = await providerFor("claude-opus-4-8").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
      });

      expect(response.content).toEqual([
        { type: "text", text: "Reading the file." },
        { type: "tool_use", id: "tool-1", name: "read_file", input: { path: "a.ts" } },
      ]);
      expect(response.reasoning?.map((item) => [item.format, item.model])).toEqual([
        ["anthropic", "claude-opus-4-8"],
        ["anthropic", "claude-opus-4-8"],
      ]);
      expect(response.reasoning?.map((item) => (item.data as Any).block)).toEqual([
        { type: "thinking", thinking: "", signature: "sig-a" },
        { type: "redacted_thinking", data: "redacted-a" },
      ]);
    });

    it("keeps thinking blocks from streamed responses", async () => {
      anthropicCreateMock.mockRejectedValueOnce(
        new Error("Streaming is required for operations that may take longer than 10 minutes"),
      );
      anthropicStreamFinalMessageMock.mockResolvedValueOnce({
        content: [
          { type: "thinking", thinking: "summary", signature: "sig-stream" },
          { type: "text", text: "done" },
        ],
        stop_reason: "end_turn",
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      const response = await providerFor("claude-opus-4-8").createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        maxTokens: 64_000,
      });

      expect(anthropicStreamMock.mock.calls[0][0].thinking).toEqual({ type: "adaptive" });
      expect(response.reasoning).toHaveLength(1);
      expect((response.reasoning![0].data as Any).block.signature).toBe("sig-stream");
    });

    const firstTurnContent = [
      { type: "thinking", thinking: "", signature: "sig-1" },
      { type: "text", text: "Checking." },
      { type: "redacted_thinking", data: "redacted-1" },
      { type: "tool_use", id: "tool-1", name: "read_file", input: { path: "a.ts" } },
    ];

    async function runFirstToolRound(model: string, effort?: LLMRequest["reasoningEffort"]) {
      const provider = providerFor(model, effort);
      const messages: LLMMessage[] = [{ role: "user", content: "Read a.ts" }];
      anthropicCreateMock.mockResolvedValueOnce({
        content: firstTurnContent,
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      const response = await provider.createMessage({ ...makeRequest(), model, messages });
      appendAssistantResponseToConversation(messages, response, 0);
      messages.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-1", content: "file contents" }],
      });
      return { provider, messages };
    }

    it.each(["claude-opus-4-8", "claude-fable-5-2"])(
      "replays signed thinking before the tool result with %s",
      async (model) => {
        const { provider, messages } = await runFirstToolRound(model);

        await provider.createMessage({ ...makeRequest(), model, messages });

        expect(sentPayload(1)).toMatchObject({ model, thinking: { type: "adaptive" } });
        expect(sentPayload(1).messages[1]).toEqual({
          role: "assistant",
          content: firstTurnContent,
        });
        expect(sentPayload(1).messages[2].content[0]).toMatchObject({
          type: "tool_result",
          tool_use_id: "tool-1",
        });
      },
    );

    it("replays thinking blocks under explicit prompt caching without marking them", async () => {
      const { provider, messages } = await runFirstToolRound("claude-opus-4-8");

      await provider.createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        messages,
        promptCache: { mode: "anthropic_explicit", ttl: "5m", explicitRecentMessages: 3 },
      });

      const assistant = sentPayload(1).messages[1];
      expect(assistant.content.map((block: Any) => block.type)).toEqual([
        "thinking",
        "text",
        "redacted_thinking",
        "tool_use",
      ]);
      expect(assistant.content[0]).toEqual(firstTurnContent[0]);
      expect(assistant.content[2]).toEqual(firstTurnContent[2]);
    });

    it("strips the blocks when the conversation moves to another model", async () => {
      const { messages } = await runFirstToolRound("claude-opus-4-8");

      await providerFor("claude-sonnet-4-6").createMessage({
        ...makeRequest(),
        model: "claude-sonnet-4-6",
        messages,
      });

      expect(sentPayload(1).messages[1]).toEqual({
        role: "assistant",
        content: [
          { type: "text", text: "Checking." },
          { type: "tool_use", id: "tool-1", name: "read_file", input: { path: "a.ts" } },
        ],
      });
    });

    it.each(["claude-opus-4-8", "claude-fable-5-2"])(
      "drops the signed thinking block for %s after a prefix edit",
      async (model) => {
        const { provider, messages } = await runFirstToolRound(model);
        messages[0] = { role: "user", content: "Read a.ts (edited reminder)" };

        await provider.createMessage({ ...makeRequest(), model, messages });

        expect(JSON.stringify(sentPayload(1))).not.toContain("sig-1");
        expect(sentPayload(1).messages[1].content).toContainEqual(firstTurnContent.at(-1));
      },
    );

    it("keeps compacted turns whole and drops blocks whose earlier turns were removed", async () => {
      const { provider, messages } = await runFirstToolRound("claude-opus-4-8");
      anthropicCreateMock.mockResolvedValueOnce({
        content: [
          { type: "thinking", thinking: "", signature: "sig-2" },
          { type: "tool_use", id: "tool-2", name: "read_file", input: { path: "b.ts" } },
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      const second = await provider.createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        messages,
      });
      appendAssistantResponseToConversation(messages, second, 0);
      messages.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-2", content: "x".repeat(400) }],
      });

      // Without compaction both turns replay their blocks.
      await provider.createMessage({ ...makeRequest(), model: "claude-opus-4-8", messages });
      expect(JSON.stringify(sentPayload(2))).toContain("sig-1");
      expect(JSON.stringify(sentPayload(2))).toContain("sig-2");

      // Compaction removes the first tool round as a whole and keeps the latest
      // one unchanged, reasoning included.
      const manager = new ContextManager("claude-opus-4-8");
      const kept: LLMMessage[] = (manager as Any).removeOlderMessagesWithMeta(
        messages,
        50,
      ).messages;
      expect(kept).toEqual([messages[0], messages[3], messages[4]]);
      expect(kept[1].reasoning).toBe(messages[3].reasoning);

      await provider.createMessage({ ...makeRequest(), model: "claude-opus-4-8", messages: kept });

      // Turn 2's block was produced with turn 1 in its prefix, so it is not replayed.
      const compacted = sentPayload(3);
      expect(JSON.stringify(compacted)).not.toContain("sig-2");
      expect(compacted.messages[1].content).toEqual([
        { type: "tool_use", id: "tool-2", name: "read_file", input: { path: "b.ts" } },
      ]);
    });

    it("sends budget thinking only when the tool turn can start with its thinking", async () => {
      const { messages } = await runFirstToolRound("claude-opus-4-8", "high");

      await providerFor("claude-haiku-4-5", "high").createMessage({
        ...makeRequest(),
        model: "claude-haiku-4-5",
        messages,
      });

      expect(sentPayload(1)).not.toHaveProperty("thinking");
    });

    it("retries without thinking when the API rejects a replayed block", async () => {
      const { provider, messages } = await runFirstToolRound("claude-opus-4-8");
      anthropicCreateMock.mockRejectedValueOnce(
        Object.assign(
          new Error(
            "400 messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
          ),
          { status: 400 },
        ),
      );

      const response = await provider.createMessage({
        ...makeRequest(),
        model: "claude-opus-4-8",
        messages,
      });

      expect(response.content).toEqual([{ type: "text", text: "ok" }]);
      expect(JSON.stringify(sentPayload(1))).toContain("sig-1");
      const retry = sentPayload(2);
      expect(JSON.stringify(retry)).not.toContain("sig-1");
      expect(retry).not.toHaveProperty("thinking");
      // A rejected block is a property of this history, not of the model: the
      // next request sends thinking parameters again.
      await provider.createMessage({ ...makeRequest(), model: "claude-opus-4-8" });
      expect(sentPayload(3).thinking).toEqual({ type: "adaptive" });
    });

    it("stops sending thinking parameters a model's endpoint rejects", async () => {
      const provider = providerFor("claude-opus-4-6", "high");
      anthropicCreateMock.mockRejectedValueOnce(
        Object.assign(new Error("400 output_config: Extra inputs are not permitted"), {
          status: 400,
        }),
      );

      await provider.createMessage({ ...makeRequest(), model: "claude-opus-4-6" });
      await provider.createMessage({ ...makeRequest(), model: "claude-opus-4-6" });

      expect(sentPayload(0).output_config).toEqual({ effort: "high" });
      expect(sentPayload(1)).not.toHaveProperty("output_config");
      expect(sentPayload(2)).not.toHaveProperty("output_config");
      expect(sentPayload(2)).not.toHaveProperty("thinking");
    });
  });

  describe("tool names", () => {
    const tool = (name: string) => ({
      name,
      description: "Fixture tool",
      input_schema: { type: "object" as const, properties: {} },
    });
    const mcpName = "mcp_google-workspace.calendar_events_list";
    const safeName = "mcp_google-workspace_calendar_events_list";

    it("sends a dotted MCP tool name under a safe alias and returns the original name", async () => {
      const provider = new AnthropicProvider({
        type: "anthropic",
        model: "claude-opus-4-8",
        anthropicApiKey: "sk-ant-api-test",
      });
      const aliasTurn = [
        { type: "thinking", thinking: "", signature: "sig-mcp" },
        { type: "tool_use", id: "tool-1", name: safeName, input: {} },
      ];
      anthropicCreateMock.mockResolvedValueOnce({
        content: aliasTurn,
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      const request = {
        ...makeRequest(),
        model: "claude-opus-4-8",
        tools: [tool(mcpName), tool("read_file")],
      };
      const messages: LLMMessage[] = [{ role: "user", content: "What is on my calendar today?" }];

      const response = await provider.createMessage({ ...request, messages });

      const first = anthropicCreateMock.mock.calls[0][0];
      expect(first.tools.map((item: Any) => item.name)).toEqual([safeName, "read_file"]);
      expect(response.content).toEqual([
        { type: "tool_use", id: "tool-1", name: mcpName, input: {} },
      ]);

      appendAssistantResponseToConversation(messages, response, 0);
      messages.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-1", content: "[]" }],
      });
      await provider.createMessage({ ...request, messages });

      // The history goes back under the alias, so the signed thinking still replays.
      const second = anthropicCreateMock.mock.calls[1][0];
      expect(second.messages[1]).toEqual({ role: "assistant", content: aliasTurn });
      expect(JSON.stringify(second)).not.toContain(mcpName);
    });

    it("sends tool names that already match the API pattern unchanged", async () => {
      const provider = new AnthropicProvider({
        type: "anthropic",
        model: "claude-sonnet-4-6",
        anthropicApiKey: "sk-ant-api-test",
      });
      anthropicCreateMock.mockResolvedValueOnce({
        content: [{ type: "tool_use", id: "tool-1", name: "mcp_github-search", input: {} }],
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      const response = await provider.createMessage({
        ...makeRequest(),
        tools: [tool("read_file"), tool("mcp_github-search")],
      });

      expect(anthropicCreateMock.mock.calls[0][0].tools.map((item: Any) => item.name)).toEqual([
        "read_file",
        "mcp_github-search",
      ]);
      expect(response.content).toEqual([
        { type: "tool_use", id: "tool-1", name: "mcp_github-search", input: {} },
      ]);
    });
  });
});
