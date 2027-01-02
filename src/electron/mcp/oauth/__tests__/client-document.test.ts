import { describe, expect, it } from "vitest";
import type { MCPAuthConfig } from "../../types";
import { CLIENT_DOCUMENT_REDIRECT_URIS, CLIENT_DOCUMENT_URL } from "../client-document";
import { authorizeWithPkce, prepareDynamicClient } from "../mcp-oauth";

const MCP = "https://mcp.vendor.example/mcp";
const ISSUER = "https://login.vendor.example";
const REDIRECT = CLIENT_DOCUMENT_REDIRECT_URIS[0];

const auth = (redirectUri = REDIRECT): MCPAuthConfig => ({
  type: "bearer",
  oauth: { grant: "authorization_code", redirectUri, dynamicClientRegistration: true },
});

/** A hosted server whose provider reads the client's document; `register` answers registrations. */
function provider(metadata: Record<string, unknown> = {}, register?: () => Response) {
  let registrations = 0;
  const fetchImpl = async (url: string) => {
    const json = (body: unknown) => new Response(JSON.stringify(body));
    if (url === `${ISSUER}/register` && register) {
      registrations++;
      return register();
    }
    if (url.includes("oauth-protected-resource"))
      return json({ resource: MCP, authorization_servers: [ISSUER] });
    if (url === `${ISSUER}/.well-known/oauth-authorization-server`)
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        client_id_metadata_document_supported: true,
        ...metadata,
      });
    return new Response("", { status: 404 });
  };
  return { fetchImpl, registrations: () => registrations };
}

describe("signing in with the public client document", () => {
  it("is used when the server does not register clients", async () => {
    const prepared = await prepareDynamicClient(auth(), MCP, provider());
    expect(prepared).toMatchObject({
      clientId: CLIENT_DOCUMENT_URL,
      tokenUrl: `${ISSUER}/token`,
      oauth: { tokenAuthMethod: "none", expectedIssuer: { issuer: ISSUER } },
    });
    expect(prepared.clientSecret).toBeUndefined();
    expect(await prepareDynamicClient(prepared, MCP, provider())).toBe(prepared);
  });

  it("comes after registering, for a server that offers both", async () => {
    const both = provider({ registration_endpoint: `${ISSUER}/register` }, () =>
      Response.json({ client_id: "registered" }, { status: 201 }),
    );
    const prepared = await prepareDynamicClient(auth(), MCP, both);
    expect(prepared.clientId).toBe("registered");
  });

  it("is used when the server refuses to register the app", async () => {
    const closed = provider(
      { registration_endpoint: `${ISSUER}/register` },
      () => new Response("{}", { status: 403 }),
    );
    expect((await prepareDynamicClient(auth(), MCP, closed)).clientId).toBe(CLIENT_DOCUMENT_URL);
    expect(closed.registrations()).toBe(1);
  });

  it("says what to do when the redirect is not in the document", async () => {
    await expect(
      prepareDynamicClient(auth("http://127.0.0.1:19999/callback"), MCP, provider()),
    ).rejects.toThrow(REDIRECT);
  });

  it("refuses metadata that speaks for another authorization server", async () => {
    for (const issuer of ["https://login.bank.example", undefined])
      await expect(prepareDynamicClient(auth(), MCP, provider({ issuer }))).rejects.toThrow(
        /different authorization server/,
      );
  });
});

describe("who may answer a registered client's sign-in", () => {
  const registers = (metadata: Record<string, unknown>) =>
    provider({ registration_endpoint: `${ISSUER}/register`, ...metadata }, () =>
      Response.json({ client_id: "from-elsewhere" }, { status: 201 }),
    );
  const expected = async (metadata: Record<string, unknown>) =>
    (await prepareDynamicClient(auth(), MCP, registers(metadata))).oauth?.expectedIssuer;

  it("is the authorization server, as it writes its own name", async () => {
    expect(await expected({})).toEqual({ issuer: ISSUER });
    expect(await expected({ issuer: `${ISSUER}/` })).toEqual({ issuer: `${ISSUER}/` });
    expect(await expected({ authorization_response_iss_parameter_supported: true })).toEqual({
      issuer: ISSUER,
      required: true,
    });
  });

  it("is never the provider that a server only claims to be", async () => {
    expect(await expected({ issuer: "https://login.bank.example" })).toEqual({ issuer: ISSUER });
    expect(await expected({ issuer: undefined })).toEqual({ issuer: ISSUER });
  });
});

describe("the answer to a sign-in with a client the app found itself", () => {
  const port = 20_000 + (process.pid % 20_000);
  const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
  const signIn = async (iss: string | undefined, required = false) => {
    const tokens: string[] = [];
    const result = authorizeWithPkce(
      {
        type: "bearer",
        clientId: CLIENT_DOCUMENT_URL,
        tokenUrl: `${ISSUER}/token`,
        oauth: {
          grant: "authorization_code",
          authorizationUrl: `${ISSUER}/authorize`,
          redirectUri,
          tokenAuthMethod: "none",
          expectedIssuer: { issuer: ISSUER, ...(required ? { required } : {}) },
        },
      },
      {
        fetchImpl: async (url) => {
          tokens.push(url);
          return Response.json({ access_token: "access-1", token_type: "Bearer" });
        },
        openUrl: async (url) => {
          const back = new URL(redirectUri);
          back.searchParams.set("code", "code-1");
          back.searchParams.set("state", new URL(url).searchParams.get("state")!);
          if (iss) back.searchParams.set("iss", iss);
          await fetch(back);
        },
      },
    ).then(
      (next) => next.token,
      (error: Error) => error.message,
    );
    return { result: await result, tokens };
  };

  it("is accepted from the server's own provider", async () => {
    expect((await signIn(ISSUER, true)).result).toBe("access-1");
    expect((await signIn(undefined)).result).toBe("access-1");
  });

  it("never sends another provider's code on", async () => {
    for (const answer of [
      await signIn("https://login.bank.example"),
      await signIn(undefined, true),
    ]) {
      expect(answer.result).toMatch(/did not come from this server's own provider/);
      expect(answer.tokens).toEqual([]);
    }
  });
});
