import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startSalesforceOAuth, type ConnectorOAuthRequest } from "../connector-oauth";

const localFetch = globalThis.fetch;
const input: ConnectorOAuthRequest = {
  provider: "salesforce",
  clientId: randomUUID(),
  clientSecret: randomUUID(),
};
const callback = "http://localhost:18765/oauth/callback";

async function redirect(auth: URL, code: string, state = auth.searchParams.get("state")) {
  expect(auth.searchParams.get("redirect_uri")).toBe(callback);
  const target = new URL(callback);
  target.searchParams.set("code", code);
  target.searchParams.set("state", state!);
  const response = await localFetch(target, {
    redirect: "error",
    headers: { Connection: "close" },
  });
  const valid = state === auth.searchParams.get("state");
  expect(response.status).toBe(valid ? 200 : 400);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toContain(valid ? "Sign-in response received" : "Sign-in failed");
}

describe("Salesforce PKCE with the desktop loopback callback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("binds each exchange to a fresh S256 challenge without putting secrets in the browser", async () => {
    const challenges = new Set<string>();
    for (const host of [
      "login.salesforce.com",
      "test.salesforce.com",
      "example.my.salesforce.com",
    ]) {
      const clientSecret = host.startsWith("example.") ? undefined : input.clientSecret;
      const code = randomUUID();
      let challenge = "";
      const exchange = vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe("https://" + host + "/services/oauth2/token");
        expect(init.method).toBe("POST");
        expect(init.redirect).toBe("error");
        const form = new URLSearchParams(String(init.body));
        expect(form.get("code") === code).toBe(true);
        expect(form.get("client_secret") === (clientSecret ?? null)).toBe(true);
        expect(form.get("redirect_uri")).toBe(callback);
        const verifier = form.get("code_verifier")!;
        expect(/^[A-Za-z0-9_-]{43}$/.test(verifier)).toBe(true);
        expect(createHash("sha256").update(verifier).digest("base64url")).toEqual(challenge);
        return Response.json({
          instance_url: "https://example.my.salesforce.com",
          access_token: randomUUID(),
          refresh_token: randomUUID(),
        });
      });
      vi.stubGlobal("fetch", exchange);
      const result = await startSalesforceOAuth(
        { ...input, clientSecret, loginUrl: "https://" + host },
        async (url) => {
          const auth = new URL(url);
          expect(auth.origin).toBe("https://" + host);
          expect(auth.searchParams.get("scope")).toBe("api refresh_token");
          expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
          expect(auth.searchParams.has("code_verifier")).toBe(false);
          expect(auth.searchParams.has("client_secret")).toBe(false);
          challenge = auth.searchParams.get("code_challenge")!;
          challenges.add(challenge);
          await redirect(auth, code);
        },
      );
      expect(exchange).toHaveBeenCalledOnce();
      expect(result).not.toHaveProperty("code_verifier");
      expect(result.refreshToken).toBeTruthy();
    }
    expect(challenges.size).toBe(3);
  });

  it("releases the port on browser launch failure and rejects mismatched state before exchange", async () => {
    const exchange = vi.fn();
    vi.stubGlobal("fetch", exchange);
    await expect(
      startSalesforceOAuth(input, async () => {
        throw new Error("Cannot launch");
      }),
    ).rejects.toThrow("Cannot launch");
    await expect(
      startSalesforceOAuth(input, (url) => redirect(new URL(url), randomUUID(), randomUUID())),
    ).rejects.toThrow("state mismatch");
    expect(exchange).not.toHaveBeenCalled();
  });

  it("does not echo token exchange data or retry without PKCE", async () => {
    const exchange = vi.fn(async (_url: string, init: RequestInit) =>
      Response.json({ error: "invalid_grant", error_description: init.body }, { status: 400 }),
    );
    vi.stubGlobal("fetch", exchange);
    await expect(
      startSalesforceOAuth(input, (url) => redirect(new URL(url), randomUUID())),
    ).rejects.toThrow(
      /^Salesforce OAuth failed with HTTP 400 \(invalid_grant\). Check the client settings and authorize again\.$/,
    );
    expect(exchange).toHaveBeenCalledOnce();
  });
});
