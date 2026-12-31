import { describe, expect, it } from "vitest";
import { hasAnyLlmCredentials } from "../llm-credentials";

describe("hasAnyLlmCredentials", () => {
  it.each([
    { anthropic: { apiKey: "k" } },
    { openai: { accessToken: "t" } },
    { bedrock: { accessKeyId: "id" } },
    { bedrock: { profile: "work" } },
    { customProviders: { deepseek: { apiKey: "k" } } },
    { aProviderAddedLater: { apiKey: "k" } },
  ])("finds the credential in %j", (settings) => {
    expect(hasAnyLlmCredentials(settings)).toBe(true);
  });

  it.each([
    undefined,
    null,
    {},
    { providerType: "anthropic", modelKey: "opus" },
    { anthropic: { apiKey: "  " }, openai: undefined, ollama: { model: "llama3.2" } },
    { customProviders: { deepseek: { model: "chat" } } },
  ])("finds none in %j", (settings) => {
    expect(hasAnyLlmCredentials(settings)).toBe(false);
  });
});
