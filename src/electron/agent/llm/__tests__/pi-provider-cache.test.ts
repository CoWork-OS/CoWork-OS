import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED } from "../../../../shared/anthropic-subscription-token";
import { PiProvider } from "../pi-provider";
import type { LLMRequest } from "../types";

const complete = vi.fn();
const completeSimple = vi.fn();
const getModels = vi.fn();
vi.mock("../pi-ai-loader", () => ({
  loadPiAiModule: async () => ({ complete, completeSimple, getModels }),
}));

const success = {
  model: "claude-sonnet-4-6",
  stopReason: "stop",
  content: [{ type: "text", text: "ok" }],
  usage: { input: 100, output: 5, cacheRead: 2_048, cacheWrite: 128 },
};
function request(): LLMRequest {
  return {
    model: "claude-sonnet-4-6",
    maxTokens: 128,
    system: "Legacy fallback",
    systemBlocks: [
      { text: "Stable instructions", scope: "session", cacheable: true },
      { text: "Only inspect the scratch fixture", scope: "turn", cacheable: false },
    ],
    messages: [{ role: "user", content: "Read the fixture" }],
    promptCache: { mode: "pi", ttl: "5m", cacheKey: "pi-cache-fixture", explicitRecentMessages: 3 },
  };
}
function provider(piProvider = "anthropic", model = "claude-sonnet-4-6") {
  return new PiProvider({ type: "pi", piProvider, model, piApiKey: "test-key" });
}

describe("Pi provider prompt caching", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    complete.mockResolvedValue(success);
    getModels.mockReturnValue([
      { id: "claude-sonnet-4-6", provider: "anthropic", api: "anthropic-messages" },
    ]);
  });

  it("refuses a Claude subscription token before pi-ai can use it", () => {
    expect(
      () =>
        new PiProvider({
          type: "pi",
          piProvider: "anthropic",
          model: "claude-sonnet-4-6",
          piApiKey: "sk-ant-oat01-fixture",
        }),
    ).toThrow(ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED);
  });

  it.each([
    ["openai", "gpt-6.3-astra", "openai-responses"],
    ["openai-codex", "gpt-6.3-astra", "openai-codex-responses"],
    ["openrouter", "openai/gpt-6.3-astra", "openai-completions"],
  ])(
    "lists and sends the exact Astra 6.3 ID on %s with an older registry",
    async (backend, model, api) => {
      const template = {
        id: model.replace("6.3", "6.2"),
        api,
        reasoning: true,
        contextWindow: 272_000,
      };
      getModels.mockReturnValue([template]);
      const choices = await PiProvider.getAvailableModels(backend);
      expect(choices.map(({ id }) => id)).toEqual([model, template.id]);
      completeSimple.mockResolvedValue({ ...success, model });
      await provider(backend, model).createMessage({ ...request(), model, reasoningEffort: "max" });
      expect(completeSimple.mock.calls[0][0]).toMatchObject({
        id: model,
        api,
        contextWindow: 1_050_000,
      });
      getModels.mockReturnValue([template, { ...template, id: model, name: "SDK Astra" }]);
      expect(
        (await PiProvider.getAvailableModels(backend)).filter(({ id }) => id === model),
      ).toEqual([expect.objectContaining({ name: "SDK Astra" })]);
    },
  );

  it.each([
    [true, "high", "high"],
    [true, "ultra", "max"],
    [true, "none", undefined],
    [false, "high", undefined],
  ] as const)(
    "maps effort %s/%s through the SDK reasoning interface",
    async (reasoning, effort, expected) => {
      const input = request();
      getModels.mockReturnValue([
        { id: input.model, provider: "anthropic", api: "anthropic-messages", reasoning },
      ]);
      completeSimple.mockResolvedValue(success);
      await provider().createMessage({ ...input, reasoningEffort: effort });
      expect(completeSimple).toHaveBeenCalledTimes(reasoning ? 1 : 0);
      expect(complete).toHaveBeenCalledTimes(reasoning ? 0 : 1);
      const options = (reasoning ? completeSimple : complete).mock.calls[0][2];
      expect(options.reasoning).toBe(expected);
      expect(options.sessionId).toBe("pi-cache-fixture");
    },
  );

  it("replays signed Pi state with the selected model and an unchanged history prefix", async () => {
    const client = provider("anthropic", "default-model");
    const input = request();
    const calls = complete;
    getModels.mockReturnValue([
      { id: input.model, api: "anthropic-messages", provider: "anthropic" },
      { id: "default-model", api: "anthropic-messages", provider: "anthropic" },
    ]);
    const cipher = { type: "thinking", thinking: "", thinkingSignature: "synthetic-signature" };
    calls.mockResolvedValue({
      model: input.model,
      api: "anthropic-messages",
      provider: "anthropic",
      stopReason: "toolUse",
      usage: { input: 3, output: 1 },
      content: [cipher, { type: "toolCall", id: "t1", name: "lookup", arguments: {} }],
    });
    const first = await client.createMessage(input);
    const follow: LLMRequest["messages"] = [
      ...input.messages,
      { role: "assistant", content: first.content, reasoning: first.reasoning },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
    ];
    for (const [model, messages, expected] of [
      [input.model, follow, true],
      ["default-model", follow, false],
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

  it.each(["absent", "disabled"] as const)(
    "keeps every system block when caching is %s",
    async (state) => {
      const input = request();
      input.promptCache =
        state === "absent" ? undefined : { ...input.promptCache!, mode: "disabled" };
      await provider().createMessage(input);
      const [, context, options] = complete.mock.calls[0];
      expect(context.systemPrompt).toBe("Stable instructions\n\nOnly inspect the scratch fixture");
      expect(context.messages[0].content).toEqual([{ type: "text", text: "Read the fixture" }]);
      expect(options.cacheRetention).toBe("none");
      expect(options.sessionId).toBeUndefined();
      expect(options.onPayload).toBeUndefined();
    },
  );

  it("protects the Anthropic stable system prefix without rewriting user history", async () => {
    const input = request();
    const snapshot = structuredClone(input);
    const response = await provider().createMessage(input);
    const [, context, options] = complete.mock.calls[0];
    expect(context.messages[0].content).toEqual([{ type: "text", text: "Read the fixture" }]);
    const payload = {
      model: input.model,
      system: [{ type: "text", text: context.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "Read the fixture" }],
    };
    const body = options.onPayload(payload);
    expect(body.system).toEqual([
      { type: "text", text: "Stable instructions", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Only inspect the scratch fixture" },
    ]);
    const identity = {
      type: "text",
      text: "SDK-owned authentication identity",
      cache_control: { type: "ephemeral" },
    };
    const oauthBody = options.onPayload({ ...payload, system: [identity, ...payload.system] });
    expect(oauthBody.system[0]).toEqual(identity);
    expect(oauthBody.system.slice(1)).toEqual(body.system);
    expect(body.messages).toEqual(payload.messages);
    expect(input).toEqual(snapshot);
    expect(response.usage).toEqual({
      inputTokens: 2_276,
      outputTokens: 5,
      cachedTokens: 2_048,
      cacheWriteTokens: 128,
    });
  });

  it("puts changing context after history on Pi OpenAI Responses requests", async () => {
    getModels.mockReturnValue([{ id: "gpt-5.4", provider: "openai", api: "openai-responses" }]);
    const input = { ...request(), model: "gpt-5.4" };
    await provider("openai", input.model).createMessage(input);
    const [, context, options] = complete.mock.calls[0];
    expect(context.systemPrompt).toBe("Stable instructions");
    expect(context.messages[0].content).toEqual([{ type: "text", text: "Read the fixture" }]);
    const body = options.onPayload({ input: [{ role: "user", content: "Read the fixture" }] });
    expect(body.input[0]).toEqual({ role: "user", content: "Read the fixture" });
    expect(body.input.at(-1)).toEqual({
      role: "developer",
      content: [{ type: "input_text", text: "Only inspect the scratch fixture" }],
    });
    expect(body.prompt_cache_key).toBe("pi-cache-fixture");
  });

  it("throws SDK error responses and retries cache rejection without losing instructions", async () => {
    complete
      .mockResolvedValueOnce({
        stopReason: "error",
        errorMessage: "Unsupported parameter: cache_control",
      })
      .mockResolvedValue(success);
    const p = provider();
    const input = request();
    await p.createMessage(input);
    await p.createMessage(input);
    expect(complete).toHaveBeenCalledTimes(3);
    for (const [, context, options] of complete.mock.calls.slice(1)) {
      expect(context.systemPrompt).toBe("Stable instructions\n\nOnly inspect the scratch fixture");
      expect(options.cacheRetention).toBe("none");
      expect(options.sessionId).toBeUndefined();
      expect(options.onPayload).toBeUndefined();
    }
  });

  it.each(["returned", "thrown"])("halts a %s policy block before cache recovery", async (kind) => {
    const message = "Unsupported parameter: cache_control";
    if (kind === "returned")
      complete.mockResolvedValueOnce({
        stopReason: "error",
        errorMessage: message,
        code: "content_filter",
      });
    else
      complete.mockRejectedValueOnce(Object.assign(new Error(message), { code: "content_filter" }));
    await expect(provider().createMessage(request())).rejects.toMatchObject({
      code: "model_refusal",
    });
    expect(complete).toHaveBeenCalledOnce();
  });

  it.each(["error", "aborted"])(
    "does not report an SDK %s response as a completed turn",
    async (stopReason) => {
      complete.mockResolvedValue({ stopReason, errorMessage: "fixture request failed" });
      await expect(provider().createMessage(request())).rejects.toThrow(
        stopReason === "aborted" ? "cancelled" : "fixture request failed",
      );
      expect(complete).toHaveBeenCalledTimes(1);
    },
  );
});
