import { afterEach, describe, expect, it, vi } from "vitest";
import { ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED } from "../../../../shared/anthropic-subscription-token";
import { createAnthropicClient, lazyClient } from "../sdk-loaders";

describe("lazyClient", () => {
  it("creates the client once, on the first request", async () => {
    const create = vi.fn(async () => ({ id: "client" }));
    const getClient = lazyClient(create);
    expect(create).not.toHaveBeenCalled();

    const [first, second] = await Promise.all([getClient(), getClient()]);
    expect(first).toBe(second);
    expect(await getClient()).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed load", async () => {
    const create = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("module failed to load"))
      .mockResolvedValueOnce("client");
    const getClient = lazyClient(create);

    await expect(getClient()).rejects.toThrow("module failed to load");
    await expect(getClient()).resolves.toBe("client");
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe("createAnthropicClient", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses only the given API key, never a bearer token from the environment", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sk-ant-oat01-fixture");
    const client = await createAnthropicClient("sk-ant-api-test");
    expect(client.apiKey).toBe("sk-ant-api-test");
    expect(client.authToken).toBeNull();
  });

  it.each(["", "  ", undefined])(
    "refuses a missing key (%j), so the SDK never looks for a saved sign-in",
    async (key) => {
      await expect(createAnthropicClient(key as string)).rejects.toThrow("API key is required");
    },
  );

  it("refuses a subscription token as the key or in the SDK's custom headers", async () => {
    await expect(createAnthropicClient("sk-ant-oat01-fixture")).rejects.toThrow(
      ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
    );
    vi.stubEnv("ANTHROPIC_CUSTOM_HEADERS", "Authorization: Bearer sk-ant-oat01-fixture");
    await expect(createAnthropicClient("sk-ant-api-test")).rejects.toThrow(
      ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
    );
  });
});
