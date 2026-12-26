import { describe, expect, it } from "vitest";
import {
  hasAnthropicSubscriptionToken,
  isAnthropicSubscriptionToken,
  removeAnthropicSubscriptionTokens,
} from "../anthropic-subscription-token";

const TOKEN = "sk-ant-oat01-fixture";

describe("isAnthropicSubscriptionToken", () => {
  it.each([TOKEN, `  ${TOKEN}\n`, `Bearer ${TOKEN}`, "sk-ant-\n  oat01-fixture", "SK-ANT-OAT01-X"])(
    "recognises %j",
    (value) => expect(isAnthropicSubscriptionToken(value)).toBe(true),
  );

  it.each(["sk-ant-api03-key", "sk-test", "op://Private/Claude/key", "", undefined, null, 42])(
    "leaves %j alone",
    (value) => expect(isAnthropicSubscriptionToken(value)).toBe(false),
  );
});

describe("removeAnthropicSubscriptionTokens", () => {
  it("drops a lone token and records why Claude has no credential", () => {
    expect(
      removeAnthropicSubscriptionTokens({
        providerType: "anthropic",
        modelKey: "opus-5-6",
        anthropic: { subscriptionToken: TOKEN, authMethod: "subscription", strongModelKey: "s" },
      }),
    ).toEqual({
      settings: {
        providerType: "anthropic",
        modelKey: "opus-5-6",
        anthropic: { strongModelKey: "s", legacySignInRemoved: true },
      },
      changed: true,
      tokenRemoved: true,
    });
  });

  it("keeps a valid API key next to a token", () => {
    const { settings } = removeAnthropicSubscriptionTokens({
      anthropic: { apiKey: "sk-ant-api-key", subscriptionToken: TOKEN, authMethod: "subscription" },
    });
    expect(settings).toEqual({ anthropic: { apiKey: "sk-ant-api-key" } });
  });

  it("drops a token stored as the API key", () => {
    const { settings } = removeAnthropicSubscriptionTokens({ anthropic: { apiKey: TOKEN } });
    expect(settings).toEqual({ anthropic: { legacySignInRemoved: true } });
  });

  it("drops a token from any other provider, and nothing else", () => {
    const input = {
      anthropic: { apiKey: "sk-ant-api-key" },
      openai: { accessToken: "openai-token", authMethod: "oauth" },
      pi: { apiKey: TOKEN, provider: "anthropic" },
      customProviders: { zai: { apiKey: TOKEN, model: "m" }, other: { apiKey: "k" } },
      note: `text about ${TOKEN}`,
    };
    const before = structuredClone(input);
    const { settings } = removeAnthropicSubscriptionTokens(input);
    expect(settings).toEqual({
      ...before,
      pi: { provider: "anthropic" },
      customProviders: { zai: { model: "m" }, other: { apiKey: "k" } },
    });
    expect(input).toEqual(before);
  });

  it("returns the same object when there is nothing to do, also on its own output", () => {
    const clean = { anthropic: { apiKey: "sk-ant-api-key" }, openai: { authMethod: "oauth" } };
    const untouched = removeAnthropicSubscriptionTokens(clean);
    expect(untouched).toEqual({ settings: clean, changed: false, tokenRemoved: false });
    expect(untouched.settings).toBe(clean);
    const first = removeAnthropicSubscriptionTokens({ anthropic: { subscriptionToken: TOKEN } });
    const second = removeAnthropicSubscriptionTokens(first.settings);
    expect(second.settings).toBe(first.settings);
    expect(second.changed).toBe(false);
  });

  it("drops only the leftover sign-in choice without reporting a token", () => {
    expect(
      removeAnthropicSubscriptionTokens({
        anthropic: { apiKey: "sk-ant-api-key", authMethod: "api_key" },
      }),
    ).toEqual({
      settings: { anthropic: { apiKey: "sk-ant-api-key" } },
      changed: true,
      tokenRemoved: false,
    });
  });

  it("clears the record once an API key is there", () => {
    const { settings } = removeAnthropicSubscriptionTokens({
      anthropic: { apiKey: "sk-ant-api-key", legacySignInRemoved: true },
    });
    expect(settings).toEqual({ anthropic: { apiKey: "sk-ant-api-key" } });
  });

  it("finds a token in nested credentials", () => {
    expect(hasAnthropicSubscriptionToken({ jev: { typesafe: { apiKey: TOKEN } } })).toBe(true);
    expect(hasAnthropicSubscriptionToken({ jev: { typesafe: { apiKey: "k" } } })).toBe(false);
  });
});
