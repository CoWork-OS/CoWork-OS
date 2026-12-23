import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicProvider } from "../anthropic-provider";
import { OpenAIProvider } from "../openai-provider";
import { XAIProvider } from "../xai-provider";

const endpoint = "http://127.0.0.1:8127";

// Use the installed SDKs with a completely synthetic HTTP transport. A typed
// refusal can accompany a transient status or an explicit retry header.
describe("SDK retries respect the provider decision", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const adapters = [
    {
      provider: "openai",
      model: "gpt-5.5",
      create: (model: string) =>
        new OpenAIProvider({
          type: "openai",
          model,
          openaiApiKey: "fixture",
          openaiBaseUrl: endpoint + "/v1",
        }),
    },
    {
      provider: "xai-oauth",
      model: "grok-4.3",
      create: (model: string) =>
        new XAIProvider({
          type: "xai-oauth",
          model,
          xaiAccessToken: "fixture",
          xaiRefreshToken: "fixture",
          xaiTokenExpiresAt: Date.now() + 3_600_000,
          xaiBaseUrl: endpoint + "/v1",
        }),
    },
    {
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      create: (model: string) =>
        new AnthropicProvider({ type: "anthropic", model, anthropicApiKey: "fixture" }),
    },
  ];
  const request = (model: string) => ({
    model,
    system: "",
    maxTokens: 512,
    messages: [{ role: "user" as const, content: "hello" }],
  });
  it.each(adapters)("sends a blocked $provider request exactly once", async ({ create, model }) => {
    vi.stubEnv("ANTHROPIC_BASE_URL", endpoint);
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            type: "error",
            error: { code: "content_filter", type: "content_filter", message: "private refusal" },
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after-ms": "1",
              "x-should-retry": "true",
            },
          },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(create(model).createMessage(request(model))).rejects.toMatchObject({
      code: "model_refusal",
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it.each(adapters)(
    "keeps normal $provider transient retries",
    async ({ create, model, provider }) => {
      vi.stubEnv("ANTHROPIC_BASE_URL", endpoint);
      const ok =
        provider === "anthropic"
          ? {
              type: "message",
              role: "assistant",
              stop_reason: "end_turn",
              content: [{ type: "text", text: "Success" }],
              usage: { input_tokens: 2, output_tokens: 1 },
            }
          : {
              status: "completed",
              output: [{ type: "message", content: [{ type: "output_text", text: "Success" }] }],
            };
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: "rate_limited", message: "Busy processing content_filter logs" } },
            { status: 429, headers: { "retry-after-ms": "1" } },
          ),
        )
        .mockResolvedValueOnce(Response.json(ok));
      vi.stubGlobal("fetch", fetchMock);
      await expect(create(model).createMessage(request(model))).resolves.toMatchObject({
        stopReason: "end_turn",
        content: [{ type: "text", text: "Success" }],
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );
});
