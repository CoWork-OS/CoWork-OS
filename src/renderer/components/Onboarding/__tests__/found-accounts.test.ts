import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  type ClaudeCodeState,
} from "../../../../shared/claude-code-runtime";
import type { ConnectedAgentView } from "../../../../shared/connected-agents";
import { FoundAccountsView, type FoundAccountsState } from "../FoundAccounts";
import {
  firstTaskAgentConfig,
  leaveClaudeCode,
  leaveOwnAgents,
  readFirstTaskAccess,
} from "../first-task-access";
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

  it("goes back to a connected ChatGPT account without another sign-in", () => {
    const found = { claude: null, codex: "none", chatGptReady: true, agentChosen: true } as const;
    const markup = view(found, { onUseChatGPT: vi.fn() });
    expect(markup).toContain('aria-label="Use ChatGPT"');
    expect(markup).not.toContain("Ready");
    expect(view({ ...found, agentChosen: false })).toContain("Ready");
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
      getConnectedAgents: vi.fn(async () => ({ agents: [], programs: [], chosen: null })),
    };
    vi.stubGlobal("window", { electronAPI: api, dispatchEvent: vi.fn() });
    return api;
  };

  it("uses Claude Code with the person's model when it was picked", async () => {
    stub(inUse);
    const access = await readFirstTaskAccess();
    expect(access).toEqual({
      ready: true,
      route: { runtime: "claude-code" },
      agent: "Claude Code",
    });
    expect(await firstTaskAgentConfig(access.route)).toEqual({
      externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "opus" },
    });
  });

  it("does not fall back to another provider when Claude Code is signed out", async () => {
    stub({ ...inUse, status: null }, { ...inUse, status: signedOut.status });
    expect(await readFirstTaskAccess()).toEqual({
      ready: false,
      route: { runtime: "claude-code" },
      agent: "Claude Code",
    });
  });

  const AGENT_ID = "3f0c1f5e-6b7a-4c1d-9e2f-0a1b2c3d4e5f";
  const withAgent = (more: Partial<ConnectedAgentView> = {}, state = claude()) => {
    const agent = {
      id: AGENT_ID,
      program: "opencode",
      name: "OpenCode",
      enabled: true,
      variables: [],
      status: { state: "ready", signIn: [] },
      options: [],
      choices: { model: "fast" },
      ...more,
    } as ConnectedAgentView;
    let chosen: string | null = AGENT_ID;
    const api = Object.assign(stub(state), {
      getConnectedAgents: vi.fn(async () => ({ agents: [agent], programs: [], chosen })),
      setConnectedAgentNewSession: vi.fn(async (next: { agentId: string | null }) => {
        chosen = next.agentId;
      }),
    });
    return api;
  };

  it("runs in an added agent that asks before every change", async () => {
    withAgent();
    const access = await readFirstTaskAccess();
    expect(access).toEqual({
      ready: true,
      route: { runtime: "agent", agentId: AGENT_ID },
      agent: "OpenCode",
    });
    expect(await firstTaskAgentConfig(access.route)).toEqual({
      externalRuntime: {
        kind: "agent",
        agentId: AGENT_ID,
        name: "OpenCode",
        options: { model: "fast" },
      },
    });
  });

  it("says why a chosen agent can't take it, and never moves it to a provider", async () => {
    withAgent({ program: "codex-acp", name: "Codex ACP" });
    expect(await readFirstTaskAccess()).toMatchObject({
      ready: false,
      route: { runtime: "agent" },
      problem: expect.stringContaining("needs Full access"),
    });
    const status = { state: "ready" as const, signIn: [] };
    withAgent({ program: "codex", name: "Codex", status });
    expect(await readFirstTaskAccess()).toMatchObject({ ready: true, agent: "Codex" });
    withAgent({
      program: "codex",
      name: "Codex",
      status: { ...status, cannotAsk: "rules let commands run." },
    });
    expect(await readFirstTaskAccess()).toMatchObject({
      ready: false,
      problem: "Codex can't work with Ask for approval here: rules let commands run.",
    });
    withAgent({ status: { state: "sign_in", signIn: [] } });
    expect((await readFirstTaskAccess()).problem).toContain("isn't signed in");
    withAgent({ enabled: false });
    expect(await readFirstTaskAccess()).toMatchObject({ route: { providerType: "openai" } });
  });

  it("puts Claude Code first when both were chosen, and leaves both for a provider", async () => {
    const api = withAgent({}, inUse);
    expect((await readFirstTaskAccess()).agent).toBe("Claude Code");
    await leaveOwnAgents();
    expect(api.setClaudeCodeNewSession).toHaveBeenCalledWith({ chosen: false, model: "opus" });
    expect(api.setConnectedAgentNewSession).toHaveBeenCalledWith({ agentId: null });
  });

  it("doesn't start another agent than the one the task was written for", async () => {
    withAgent();
    await expect(firstTaskAgentConfig({ runtime: "agent", agentId: "another" })).rejects.toThrow(
      "changed",
    );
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

  it("restores a draft for an agent after a reload and notices a changed route", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const agent = { runtime: "agent", agentId: AGENT_ID } as const;
    const route = { runtime: "claude-code" } as const;
    for (const kept of [agent, route]) {
      const submission = new FirstTaskSubmission(storage);
      submission.clear();
      submission.begin({ kind: "submit", prompt: "Write it", workspaceId: null, route: kept });
      expect(new FirstTaskSubmission(storage).draft?.route).toEqual(kept);
    }
    expect(sameFirstTaskRoute(route, { runtime: "claude-code" })).toBe(true);
    expect(sameFirstTaskRoute(agent, { ...agent })).toBe(true);
    expect(sameFirstTaskRoute(agent, { ...agent, agentId: "another" })).toBe(false);
    expect(sameFirstTaskRoute(agent, route)).toBe(false);
    expect(sameFirstTaskRoute(route, { providerType: "openai", modelKey: "m" })).toBe(false);
  });
});
