import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicProvider } from "../anthropic-provider";
import { AzureOpenAIProvider } from "../azure-openai-provider";
import { BedrockProvider } from "../bedrock-provider";
import { OpenAIProvider } from "../openai-provider";
import { OpenRouterProvider, OPENROUTER_PARETO_CODE_MODEL } from "../openrouter-provider";
import { OPENROUTER_FREE_MODEL_ID } from "../../../../shared/llm-provider-catalog";
import { classifyProviderError } from "../provider-error-classifier";
import { LLMProviderFactory } from "../provider-factory";
import type { LLMRequest } from "../types";

const okResponse = {
  content: [{ type: "text" as const, text: "ok" }],
  stopReason: "end_turn" as const,
};

function request(model: string, maxTokens: number): LLMRequest {
  return {
    model,
    maxTokens,
    system: "system",
    messages: [{ role: "user", content: "hello" }],
  };
}

const anthropicCapError = () =>
  Anthropic.APIError.generate(
    400,
    {
      type: "error",
      error: {
        type: "invalid_request_error",
        message:
          "max_tokens: 70000 > 64000, which is the maximum allowed number of output tokens for claude-sonnet-4-5-20250929",
      },
    },
    undefined,
    new Headers(),
  );

describe("provider output-cap errors", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not replay a structured filter as a smaller-token compatibility request", async () => {
    const model = "filtered-model";
    const createMessage = vi.spyOn(OpenAIProvider.prototype, "createMessage").mockRejectedValue(
      Object.assign(new Error("max_tokens must be less than or equal to 1024"), {
        status: 400,
        error: { code: "content_filter" },
      }),
    );
    const provider = LLMProviderFactory.createProviderFromConfig({
      type: "openai",
      model,
      openaiApiKey: "fixture",
    });
    const error = await provider.createMessage(request(model, 12_000)).catch((failure) => failure);
    expect(classifyProviderError(error)).toMatchObject({
      reason: "refusal",
      retryable: false,
      failoverEligible: false,
      code: "content_filter",
    });
    expect(createMessage).toHaveBeenCalledOnce();
    expect(provider.getOutputBudgetSettings?.(model)?.endpointMaxOutputTokens).toBeUndefined();
  });

  it("exports learned endpoint bounds and clamps reasoning even when a smaller call follows", async () => {
    const model = "small-output-fixture";
    const createMessage = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockRejectedValueOnce(new Error("max_tokens must be less than or equal to 1024"))
      .mockResolvedValue(okResponse);
    const provider = LLMProviderFactory.createProviderFromConfig({
      type: "openai",
      model,
      openaiApiKey: "fixture",
    });
    await provider.createMessage(request(model, 16_000));
    expect(provider.getOutputBudgetSettings?.(model)).toMatchObject({
      endpointMaxOutputTokens: 1024,
    });
    expect(
      provider.getOutputBudgetSettings?.("other-model")?.endpointMaxOutputTokens,
    ).toBeUndefined();
    await provider.createMessage(request(model, 512));
    await provider.createMessage({ ...request(model, 128), outputTokenCap: 128 });
    expect(createMessage.mock.calls.map(([r]) => r.outputTokenCap)).toEqual([
      undefined,
      1024,
      1024,
      128,
    ]);
  });

  it("clamps to Anthropic's stated output limit, retries once, and remembers it for the model", async () => {
    const createMessage = vi
      .spyOn(AnthropicProvider.prototype, "createMessage")
      .mockRejectedValueOnce(anthropicCapError())
      .mockResolvedValue(okResponse);
    const provider = LLMProviderFactory.createProviderFromConfig({
      type: "anthropic",
      model: "output-cap-fixture-anthropic",
      anthropicApiKey: "sk-ant-api-fixture",
    });

    await expect(
      provider.createMessage(request("output-cap-fixture-anthropic", 70_000)),
    ).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(createMessage).toHaveBeenCalledTimes(2);
    expect(createMessage.mock.calls[1][0].maxTokens).toBe(64_000);

    // The learned cap applies before the next request, so it does not 400 again.
    await provider.createMessage(request("output-cap-fixture-anthropic", 70_000));
    expect(createMessage).toHaveBeenCalledTimes(3);
    expect(createMessage.mock.calls[2][0].maxTokens).toBe(64_000);
  });

  it.each([
    "max_tokens is too large: 48000. This model supports at most 16384 completion tokens, whereas you provided 48000.",
    "max_tokens (48000) exceeds the maximum of 16384 for this model",
  ])("clamps to the limit stated in %j", async (message) => {
    const { APIError } = OpenAI;
    const createMessage = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockRejectedValueOnce(
        APIError.generate(
          400,
          { error: { message, type: "invalid_request_error", code: null, param: "max_tokens" } },
          undefined,
          new Headers(),
        ),
      )
      .mockResolvedValue(okResponse);
    const model = `output-cap-fixture-openai-${message.length}`;
    const provider = LLMProviderFactory.createProviderFromConfig({
      type: "openai",
      model,
      openaiApiKey: "sk-fixture",
    });

    await provider.createMessage(request(model, 48_000));

    expect(createMessage).toHaveBeenCalledTimes(2);
    expect(createMessage.mock.calls[1][0].maxTokens).toBe(16_384);
  });

  it.each([
    new Error("tools must be less than or equal to 128"),
    new Error("max_tokens is valid; image count must be lower than 16"),
    new Error("The requested output plus input exceeds the context model limit of 8192"),
    new Error("max_tokens must be less than 200 given the current prompt length"),
    new Error("tools.0.input_schema.properties.max_tokens must be lower than 16"),
    new Error("tools[0].input_schema.properties['max_tokens'] must be lower than 16"),
    new Error(
      "max_tokens must be less than or equal to 128 because input plus output exceeds the context limit",
    ),
    new Error("max_tokens > 1024 is required for this reasoning model"),
    Object.assign(new Error("max_tokens must be lower than 16"), {
      status: 400,
      cause: {
        error: { param: "tools", message: "tool schema: max_tokens must be lower than 16" },
      },
    }),
  ])("leaves later requests intact after unrelated validation: %s", async (error) => {
    const createMessage = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockRejectedValueOnce(error)
      .mockResolvedValue(okResponse);
    const model = "unrelated-limit-" + error.message.length;
    const connect = () =>
      LLMProviderFactory.createProviderFromConfig({
        type: "openai",
        model,
        openaiApiKey: "test-key",
      });
    await expect(connect().createMessage(request(model, 32_000))).rejects.toBe(error);
    await connect().createMessage(request(model, 32_000));
    expect(createMessage.mock.calls.map(([r]) => r.maxTokens)).toEqual([32_000, 32_000]);
  });

  it("accepts a Bedrock Converse constraint naming the inference field", async () => {
    const model = "bedrock-constraint-fixture";
    const createMessage = vi
      .spyOn(BedrockProvider.prototype, "createMessage")
      .mockRejectedValueOnce(
        Object.assign(
          new Error(
            "Value '32000' at 'inferenceConfig.maxTokens' failed to satisfy constraint: Member must have value less than or equal to 8192",
          ),
          { $metadata: { httpStatusCode: 400 } },
        ),
      )
      .mockResolvedValue(okResponse);
    await LLMProviderFactory.createProviderFromConfig({
      type: "bedrock",
      model,
      awsRegion: "us-east-1",
    }).createMessage(request(model, 32_000));
    expect(createMessage.mock.calls.map(([r]) => r.maxTokens)).toEqual([32_000, 8192]);
  });

  it("uses an exclusive bound for a retry and caches only after it succeeds", async () => {
    const model = "unconfirmed-output-limit";
    const failure = new Error("backend unavailable");
    const createMessage = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockRejectedValueOnce(new Error("max_completion_tokens must be lower than 1024"))
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(okResponse);
    const connect = () =>
      LLMProviderFactory.createProviderFromConfig({
        type: "openai",
        model,
        openaiApiKey: "test-key",
      });
    await expect(connect().createMessage(request(model, 32_000))).rejects.toBe(failure);
    await connect().createMessage(request(model, 32_000));
    expect(createMessage.mock.calls.map(([r]) => r.maxTokens)).toEqual([32_000, 1023, 32_000]);
  });

  it.each([
    OPENROUTER_PARETO_CODE_MODEL,
    `${OPENROUTER_PARETO_CODE_MODEL}:nitro`,
    "openrouter/auto",
    "openrouter/auto-beta",
    "openrouter/auto-code",
    "openrouter/fusion",
    OPENROUTER_FREE_MODEL_ID,
  ])("corrects a request to %s without limiting its next upstream model", async (model) => {
    const createMessage = vi
      .spyOn(OpenRouterProvider.prototype, "createMessage")
      .mockRejectedValueOnce(new Error("max_tokens must be less than or equal to 4096"))
      .mockResolvedValue(okResponse);
    const connect = (openrouterParetoMinCodingScore: number) =>
      LLMProviderFactory.createProviderFromConfig({
        type: "openrouter",
        model,
        openrouterApiKey: "test-key",
        openrouterParetoMinCodingScore,
      });
    const provider = connect(0.5);
    await provider.createMessage(request(model, 32_000));
    await provider.createMessage(request(model, 32_000));
    await connect(0.9).createMessage(request(model, 32_000));
    expect(createMessage.mock.calls.map(([r]) => r.maxTokens)).toEqual([
      32_000, 4096, 32_000, 32_000,
    ]);
  });

  it("corrects only the routed MoA aggregator call and leaves later preset requests independent", async () => {
    const preset = "output-cap-council";
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "moa",
      modelKey: preset,
      openai: { apiKey: "test-key" },
      openrouter: { apiKey: "test-key", baseUrl: "https://moa-test.example/v1" },
      moa: {
        defaultPreset: preset,
        presets: {
          [preset]: {
            id: preset,
            name: "Output fixtures",
            referenceModels: [{ providerType: "openai", modelKey: "gpt-4o" }],
            aggregator: { providerType: "openrouter", modelKey: OPENROUTER_FREE_MODEL_ID },
          },
        },
      },
    });
    const reference = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockResolvedValue(okResponse);
    const aggregator = vi
      .spyOn(OpenRouterProvider.prototype, "createMessage")
      .mockRejectedValueOnce(new Error("max_tokens must be less than or equal to 1024"))
      .mockResolvedValue(okResponse);
    const connect = () =>
      LLMProviderFactory.createProviderFromConfig({ type: "moa", model: preset });
    await connect().createMessage(request(preset, 32_000));
    await connect().createMessage(request(preset, 32_000));
    expect(aggregator.mock.calls.map(([r]) => r.maxTokens)).toEqual([32_000, 1024, 32_000]);
    expect(reference).toHaveBeenCalledTimes(2);
  });

  it("reuses a confirmed inclusive bound only for the same provider, endpoint, deployment and model", async () => {
    const model = "route-limit";
    const createMessage = vi
      .spyOn(AzureOpenAIProvider.prototype, "createMessage")
      .mockRejectedValueOnce(new Error("maxTokens must be less than or equal to 1024"))
      .mockResolvedValue(okResponse);
    const send = (azureEndpoint: string, azureDeployment: string, requestedModel = model) =>
      LLMProviderFactory.createProviderFromConfig({
        type: "azure",
        model,
        azureApiKey: "test-key",
        azureEndpoint,
        azureDeployment,
      }).createMessage(request(requestedModel, 32_000));
    await send("https://a.example", "alpha");
    await send("https://a.example", "alpha");
    await send("https://b.example", "alpha");
    await send("https://a.example", "beta");
    await send("https://a.example", "alpha", "other-model");
    expect(createMessage.mock.calls.map(([r]) => r.maxTokens)).toEqual([
      32_000, 1024, 1024, 32_000, 32_000, 32_000,
    ]);
    const openai = vi
      .spyOn(OpenAIProvider.prototype, "createMessage")
      .mockResolvedValue(okResponse);
    await LLMProviderFactory.createProviderFromConfig({
      type: "openai",
      model,
      openaiApiKey: "test-key",
      openaiBaseUrl: "https://a.example",
    }).createMessage(request(model, 32_000));
    expect(openai.mock.calls[0][0].maxTokens).toBe(32_000);
  });

  it("never lets the retry loop replay an output-cap error unchanged", () => {
    expect(classifyProviderError(anthropicCapError())).toMatchObject({
      retryable: false,
      failoverEligible: false,
      reason: "invalid_request",
    });
  });
});

describe("detailed LLM call logging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports cached input tokens on the success line", async () => {
    vi.spyOn(OpenAIProvider.prototype, "createMessage").mockResolvedValue({
      ...okResponse,
      usage: { inputTokens: 12_000, outputTokens: 40, cachedTokens: 11_264 },
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const provider = LLMProviderFactory.createProviderFromConfig({
      type: "openai",
      model: "cache-telemetry-fixture",
      openaiApiKey: "sk-fixture",
    });

    await provider.createMessage(request("cache-telemetry-fixture", 1_000));

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[LLM:openai\] #\d+ success in \d+ms$/),
      expect.objectContaining({ inputTokens: 12_000, cachedTokens: 11_264, outputTokens: 40 }),
    );
  });
});
