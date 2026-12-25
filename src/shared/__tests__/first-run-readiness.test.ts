import { describe, expect, it } from "vitest";
import { getFirstRunReadiness } from "../first-run-readiness";
import type { LLMSettingsData } from "../types";

const workspace = { id: "workspace-1", path: "/tmp/workspace", isTemp: true };

describe("first-run readiness", () => {
  it("uses redacted credential presence without needing secret values", () => {
    const settings = {
      providerType: "openai",
      modelKey: "gpt-5.5",
      openai: { authMethod: "api_key", apiKeyConfigured: true },
    } as unknown as LLMSettingsData;
    expect(getFirstRunReadiness(settings).modelReady).toBe(true);
    settings.openai = {
      authMethod: "api_key",
      apiKeyConfigured: false,
    } as unknown as LLMSettingsData["openai"];
    expect(getFirstRunReadiness(settings).modelReady).toBe(false);
  });

  it("treats ChatGPT subscription OAuth as the easiest ready path", () => {
    const settings: LLMSettingsData = {
      providerType: "anthropic",
      modelKey: "sonnet-4-5",
      openai: {
        authMethod: "oauth",
        accessToken: "access-token",
        refreshToken: "refresh-token",
      },
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: true,
      modelPath: "account_or_subscription",
      providerType: "openai",
      safeStarterReady: true,
    });
  });

  it("requires both ChatGPT OAuth tokens before marking the model ready", () => {
    const settings: LLMSettingsData = {
      providerType: "openai",
      modelKey: "gpt-5.5",
      openai: {
        authMethod: "oauth",
        accessToken: "access-token",
      },
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: false,
      modelPath: "missing",
      safeStarterReady: false,
    });
  });

  it("treats configured Ollama as local ready path without an API key", () => {
    const settings: LLMSettingsData = {
      providerType: "ollama",
      modelKey: "llama3.2",
      ollama: {
        baseUrl: "http://localhost:11434",
        model: "llama3.2",
      },
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: true,
      modelPath: "local_model",
      providerType: "ollama",
    });
  });

  it("treats configured MLX-LM as local ready path without an API key", () => {
    const settings: LLMSettingsData = {
      providerType: "mlx",
      modelKey: "mlx-community/Qwen3-8B-4bit",
      customProviders: {
        mlx: {
          baseUrl: "http://localhost:8080/v1",
          model: "mlx-community/Qwen3-8B-4bit",
        },
      },
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: true,
      modelPath: "local_model",
      providerType: "mlx",
    });
  });

  it("does not treat the default Anthropic route as ready without credentials", () => {
    const settings: LLMSettingsData = {
      providerType: "anthropic",
      modelKey: "sonnet-4-5",
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: false,
      modelPath: "missing",
    });
  });

  it("counts a Claude API key, never a subscription token", () => {
    const settings = (apiKey: string): LLMSettingsData => ({
      providerType: "anthropic",
      modelKey: "sonnet-4-5",
      anthropic: { apiKey },
    });

    expect(getFirstRunReadiness(settings("sk-ant-api-example"), { workspace })).toMatchObject({
      modelReady: true,
      modelPath: "api_key",
      providerType: "anthropic",
    });
    expect(getFirstRunReadiness(settings("sk-ant-oat-example"), { workspace })).toMatchObject({
      modelReady: false,
      modelPath: "missing",
    });
  });

  it("recognizes a configured compatible gateway", () => {
    const settings: LLMSettingsData = {
      providerType: "openai-compatible",
      modelKey: "custom-model",
      openaiCompatible: {
        baseUrl: "https://gateway.example.test/v1",
        model: "custom-model",
      },
    };

    expect(getFirstRunReadiness(settings, { workspace })).toMatchObject({
      modelReady: true,
      modelPath: "gateway_or_cloud",
      providerType: "openai-compatible",
    });
  });
});
