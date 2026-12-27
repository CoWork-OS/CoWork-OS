import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  type ClaudeCodeState,
} from "../../../../shared/claude-code-runtime";
import { FoundAccountsView, type FoundAccountsState } from "../FoundAccounts";
import { firstTaskAgentConfig, leaveClaudeCode, readFirstTaskAccess } from "../first-task-access";
import { FirstTaskSubmission, sameFirstTaskRoute } from "../first-task-submission";

const claude = (more: Partial<ClaudeCodeState> = {}): ClaudeCodeState => ({
  enabled: false,
  newSession: { chosen: false },
  status: {
    installed: true,
    version: "2.1.358",
    supported: true,
    signedIn: true,
    method: "claude_account",
    checkedAt: 1,
  },
  limits: { state: "unchecked", windows: [] },
  ...more,
});
const inUse = claude({ enabled: true, newSession: { chosen: true, model: "opus" } });
const signedOut = claude({
  status: { ...claude().status!, signedIn: false, method: "none" },
});

const view = (found: FoundAccountsState | null, more: object = {}) =>
  renderToStaticMarkup(
    createElement(FoundAccountsView, {
      found,
      signingIn: false,
      showNotice: false,
      onShowNotice: vi.fn(),
      onUseClaudeCode: vi.fn(),
      onAccept: vi.fn(),
      onConnectChatGPT: vi.fn(),
      ...more,
    }),
  );

afterEach(() => vi.unstubAllGlobals());

describe("accounts found on this computer", () => {
  it("offers Claude Code and ChatGPT when both are signed in", () => {
    const markup = view({ claude: claude(), codex: "chatgpt", chatGptReady: false });
    expect(markup).toContain("Signed in with your Claude account");
    expect(markup).toContain('aria-label="Use Claude Code"');
    expect(markup).toContain('aria-label="Connect ChatGPT"');
    expect(markup).not.toContain("Ready");
  });

  it("shows nothing when nothing is signed in", () => {
    expect(view({ claude: signedOut, codex: "none", chatGptReady: false })).toBe("");
    expect(view({ claude: null, codex: "other", chatGptReady: false })).toBe("");
  });

  it("asks for the notice to be accepted before Claude Code is turned on", () => {
    const markup = view(
      { claude: claude(), codex: "none", chatGptReady: false },
      { showNotice: true },
    );
    expect(markup).toContain("Anthropic has not approved this integration");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Turn on/);
  });

  it("marks one account as ready, never both", () => {
    const markup = view({ claude: inUse, codex: "chatgpt", chatGptReady: true });
    expect(markup.match(/Ready/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Connect ChatGPT"');
  });

  it("lets a waiting browser sign-in be cancelled", () => {
    const markup = view(
      { claude: null, codex: "chatgpt", chatGptReady: false },
      { signingIn: true, onCancelSignIn: vi.fn() },
    );
    expect(markup).toContain("Finish signing in in your browser");
    expect(markup).toContain("Cancel");
  });
});

describe("what the first task runs with", () => {
  const config = {
    currentProvider: "openai",
    currentModel: "model",
    providers: [{ type: "openai", configured: true }],
  };
  const stub = (state: ClaudeCodeState, checked = state) => {
    const api = {
      getClaudeCodeState: vi.fn(async () => state),
      checkClaudeCode: vi.fn(async () => checked),
      setClaudeCodeEnabled: vi.fn(),
      setClaudeCodeNewSession: vi.fn(async () => {}),
      getLLMConfigStatus: vi.fn(async () => config),
    };
    vi.stubGlobal("window", { electronAPI: api, dispatchEvent: vi.fn() });
    return api;
  };

  it("uses Claude Code with the person's model when it was picked", async () => {
    stub(inUse);
    const access = await readFirstTaskAccess();
    expect(access).toEqual({ ready: true, route: { runtime: "claude-code" } });
    expect(await firstTaskAgentConfig(access.route)).toEqual({
      externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "opus" },
    });
  });

  it("does not fall back to another provider when Claude Code is signed out", async () => {
    stub({ ...inUse, status: null }, { ...inUse, status: signedOut.status });
    expect(await readFirstTaskAccess()).toEqual({
      ready: false,
      route: { runtime: "claude-code" },
    });
  });

  it("uses the connected provider otherwise", async () => {
    stub(claude({ enabled: true }));
    const route = { providerType: "openai", modelKey: "model" };
    expect(await readFirstTaskAccess()).toEqual({ ready: true, route });
    expect(await firstTaskAgentConfig(route as never)).toEqual(route);
  });

  it("drops the Claude Code choice when a provider is picked, and keeps its model", async () => {
    const api = stub(inUse);
    await leaveClaudeCode();
    expect(api.setClaudeCodeNewSession).toHaveBeenCalledWith({ chosen: false, model: "opus" });
  });

  it("says so when the choice could not be saved", async () => {
    const api = stub(inUse);
    api.setClaudeCodeNewSession.mockRejectedValue(new Error("not saved"));
    await expect(leaveClaudeCode()).rejects.toThrow("not saved");
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });

  it("restores a Claude Code draft after a reload and notices a changed route", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const route = { runtime: "claude-code" } as const;
    new FirstTaskSubmission(storage).begin({
      kind: "submit",
      prompt: "Write it",
      workspaceId: null,
      route,
    });
    expect(new FirstTaskSubmission(storage).draft?.route).toEqual(route);
    expect(sameFirstTaskRoute(route, { runtime: "claude-code" })).toBe(true);
    expect(sameFirstTaskRoute(route, { providerType: "openai", modelKey: "m" })).toBe(false);
  });
});
