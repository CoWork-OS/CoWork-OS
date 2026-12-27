import { describe, expect, it } from "vitest";
import { isSupportedVersion, parseClaudeVersion, parseSignIn } from "../status";

describe("Claude Code status", () => {
  it("reads a version only from the exact line the program prints", () => {
    expect(parseClaudeVersion("2.1.358 (Claude Code)\n")).toBe("2.1.358");
    expect(parseClaudeVersion("2.1.358\n")).toBeUndefined();
    expect(parseClaudeVersion("other 2.1.358 (Claude Code)")).toBeUndefined();
  });

  it("supports the tested version and newer ones", () => {
    expect(isSupportedVersion("2.1.358")).toBe(true);
    expect(isSupportedVersion("2.2.0")).toBe(true);
    expect(isSupportedVersion("2.1.357")).toBe(false);
    expect(isSupportedVersion(undefined)).toBe(false);
  });

  it("returns the sign-in method and only a fingerprint of the account", () => {
    const read = (account: object) =>
      parseSignIn(
        JSON.stringify({
          loggedIn: true,
          authMethod: "claude.ai",
          apiProvider: "firstParty",
          email: "someone@example.org",
          orgId: "org-1",
          orgName: "Example",
          subscriptionType: "max",
          ...account,
        }),
      );
    const signIn = read({});
    expect(signIn).toEqual({
      signedIn: true,
      method: "claude_account",
      account: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(read({ subscriptionType: "pro" })).toEqual(signIn);
    expect(read({ email: "other@example.org" })?.account).not.toBe(signIn?.account);
    expect(read({ orgId: "org-2" })?.account).not.toBe(signIn?.account);
  });

  it.each([
    [
      { loggedIn: false, authMethod: "none" },
      { signedIn: false, method: "none" },
    ],
    [
      { loggedIn: true, authMethod: "api_key" },
      { signedIn: true, method: "api_key" },
    ],
    [
      { loggedIn: true, authMethod: "oauth_token" },
      { signedIn: true, method: "long_lived_token" },
    ],
    [
      { loggedIn: true, apiProvider: "bedrock" },
      { signedIn: true, method: "cloud" },
    ],
    [
      { loggedIn: true, authMethod: "new_way" },
      { signedIn: true, method: "other" },
    ],
  ])("reads %j", (raw, expected) => {
    expect(parseSignIn(JSON.stringify(raw))).toEqual(expected);
  });

  it("does not guess from output it can't read", () => {
    expect(parseSignIn("")).toBeNull();
    expect(parseSignIn("{}")).toBeNull();
    expect(parseSignIn('{"loggedIn":"yes"}')).toBeNull();
  });
});
