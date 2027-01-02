import { describe, expect, it } from "vitest";
import {
  EMPTY_REMOTE_OAUTH_FORM,
  mcpErrorMessage,
  remoteOAuthFormFromServer,
  remoteOAuthFormReady,
  remoteOAuthRequest,
} from "../mcp-remote-oauth-form";

const MASK = "***configured***";

describe("Remote (OAuth) server form", () => {
  it("prefills an edit from the saved server with empty secret fields", () => {
    const { form, stored } = remoteOAuthFormFromServer({
      name: "Workday",
      url: "https://us.agent.workday.com/acme/mcp",
      auth: {
        clientId: "client-1",
        clientSecret: MASK,
        tokenUrl: "https://us.agent.workday.com/auth/oauth2/acme/token",
        oauth: {
          grant: "authorization_code",
          redirectUri: "https://127.0.0.1:18768/oauth/callback",
          scopes: ["a", "b"],
          preset: { kind: "workday", region: "us", tenant: "acme" },
        },
      },
    });
    expect(form).toMatchObject({
      kind: "workday",
      name: "Workday",
      region: "us",
      tenant: "acme",
      clientId: "client-1",
      clientSecret: "",
      privateKey: "",
      redirectUri: "https://127.0.0.1:18768/oauth/callback",
      scopes: "a b",
    });
    expect(JSON.stringify(form)).not.toContain(MASK);
    expect(stored).toEqual({ clientSecret: true, privateKey: false });
  });

  it("leaves blank secrets out of the request so the saved ones are kept", () => {
    const request = remoteOAuthRequest({
      ...EMPTY_REMOTE_OAUTH_FORM,
      tenant: "acme",
      clientId: " client-1 ",
    });
    expect(request).toMatchObject({ kind: "workday", region: "us", tenant: "acme" });
    expect(request.clientId).toBe("client-1");
    expect(request.clientSecret).toBeUndefined();
    expect(
      remoteOAuthRequest({ ...EMPTY_REMOTE_OAUTH_FORM, clientSecret: "s2" }).clientSecret,
    ).toBe("s2");
  });

  it("needs only a name and an address when the app finds its own client", () => {
    const form = {
      ...EMPTY_REMOTE_OAUTH_FORM,
      kind: "custom" as const,
      name: "Notes",
      url: "https://notes.example/mcp",
    };
    expect(remoteOAuthFormReady(form)).toBe(true);
    const request = remoteOAuthRequest(form);
    expect(request).toMatchObject({ kind: "custom", url: "https://notes.example/mcp" });
    expect(request.clientId).toBeUndefined();
    expect(request.tokenUrl).toBeUndefined();
    expect(remoteOAuthFormReady({ ...form, url: " " })).toBe(false);
    expect(remoteOAuthFormReady({ ...form, clientId: "c" })).toBe(false);
    expect(remoteOAuthFormReady({ ...form, grant: "jwt_bearer" })).toBe(false);
    expect(remoteOAuthFormReady({ ...EMPTY_REMOTE_OAUTH_FORM, tenant: "acme" })).toBe(false);
  });

  it("lets an edit keep a saved agent key", () => {
    const { form, stored } = remoteOAuthFormFromServer({
      name: "Agent",
      url: "https://a.example/mcp",
      auth: {
        clientId: "c",
        privateKey: MASK,
        tokenUrl: "https://a.example/token",
        oauth: { grant: "jwt_bearer", jwt: { subject: "agent-1" } },
      },
    });
    expect(form).toMatchObject({ kind: "custom", url: "https://a.example/mcp", privateKey: "" });
    expect(remoteOAuthFormReady(form)).toBe(false);
    expect(remoteOAuthFormReady(form, stored)).toBe(true);
    expect(remoteOAuthRequest(form)).not.toHaveProperty("privateKey");
  });

  it("shows main's error without Electron's IPC prefix", () => {
    expect(
      mcpErrorMessage(
        new Error(
          "Error invoking remote method 'mcp:oauthAuthorize': Error: Sign-in timed out. Try again.",
        ),
        "Sign-in failed",
      ),
    ).toBe("Sign-in timed out. Try again.");
    expect(
      mcpErrorMessage(new Error("Error invoking remote method 'mcp:connect': TypeError: bad"), "x"),
    ).toBe("bad");
    expect(mcpErrorMessage(new Error("Plain failure"), "x")).toBe("Plain failure");
    expect(
      mcpErrorMessage(new Error("Error invoking remote method 'mcp:connect': "), "Fallback"),
    ).toBe("Fallback");
    expect(mcpErrorMessage(undefined, "Fallback")).toBe("Fallback");
  });
});
