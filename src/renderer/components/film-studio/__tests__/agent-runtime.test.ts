import { describe, expect, it } from "vitest";
import {
  CLAUDE_CODE_LIMITS_UNCHECKED,
  type ClaudeCodeState,
} from "../../../../shared/claude-code-runtime";
import type { ConnectedAgentsState, ConnectedAgentView } from "../../../../shared/connected-agents";
import {
  accountOf,
  areSourcesRead,
  changedRuntime,
  defaultModel,
  localSources,
  NEW_RUNTIME,
  pickedRuntime,
  serverSignInKey,
  sourceOf,
  withDefaults,
  type AgentSources,
  type ProviderStatus,
  type RuntimeDraft,
} from "../agent-runtime";
import { suggestConfigDir } from "../SignInDialog";
import { machinesSnapshot } from "./fixtures";

const claude = (change: Partial<ClaudeCodeState> = {}): ClaudeCodeState =>
  ({
    enabled: true,
    newSession: { chosen: false },
    status: { installed: true, version: "9.0.0", supported: true, signedIn: true, method: null },
    limits: CLAUDE_CODE_LIMITS_UNCHECKED,
    ...change,
  }) as ClaudeCodeState;

const codexAgent: ConnectedAgentView = {
  id: "0b7f4c1e-0000-4000-8000-000000000001",
  program: "codex-acp",
  name: "Codex ACP",
  enabled: true,
  variables: [],
  status: { state: "ready", signIn: [] },
  options: [
    {
      id: "model",
      kind: "model",
      name: "Model",
      current: "gpt-6.2-sol",
      values: [
        { value: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
        { value: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
      ],
    },
  ],
  choices: { gone: "x" },
};

const agents = (list: ConnectedAgentView[]): ConnectedAgentsState => ({
  agents: list,
  programs: [{ program: "codex-acp", installed: true }],
  chosen: null,
});

const providers: ProviderStatus = {
  currentProvider: "gemini",
  currentModel: "gemini-pro",
  providers: [
    { type: "openai", name: "OpenAI", configured: true },
    { type: "gemini", name: "Google Gemini", configured: true },
    { type: "groq", name: "Groq", configured: false },
  ],
};

const everything: AgentSources = { claude: claude(), agents: agents([codexAgent]), providers };
const pick = (
  draft: Partial<RuntimeDraft>,
  models: { key: string; displayName: string }[] | null = null,
) =>
  pickedRuntime(
    { ...NEW_RUNTIME, ...draft },
    { sources: everything, accounts: machinesSnapshot().accounts, models },
  );

describe("choices on this computer", () => {
  it("has the ready ones first and says what the others need", () => {
    const sources = localSources(everything);
    expect(sources.map((source) => [source.name, source.problem])).toEqual([
      ["Claude Code", null],
      ["Codex ACP", null],
      ["OpenAI", null],
      ["Google Gemini", null],
      ["GLM (Z.AI)", "Add an API key in Settings."],
    ]);
  });

  it("keeps what is not ready in view, each with its own settings page", () => {
    const sources = localSources({
      claude: claude({ enabled: false }),
      agents: agents([]),
      providers: { ...providers, providers: [] },
    });
    expect(sources.every((source) => source.problem)).toBe(true);
    expect(sources.map((source) => [source.name, source.settings.sub])).toEqual([
      ["Claude Code", "claude"],
      ["Codex ACP", "agents"],
      ["OpenAI", "llm"],
      ["Google Gemini", "llm"],
      ["GLM (Z.AI)", "llm"],
    ]);
  });
});

describe("the picked runtime", () => {
  it("starts with Opus in Claude Code when that is ready", () => {
    expect(pick({})).toEqual({
      name: "opus",
      runtime: { kind: "claude_code", model: "opus" },
    });
    // Empty means: leave it to Claude Code.
    expect(pick({ models: { claude_code: "" }, effort: "high" }).runtime).toEqual({
      kind: "claude_code",
      effort: "high",
    });
  });

  it("takes a provider's current or strongest model", () => {
    const models = [
      { key: "gpt-6.2-sol", displayName: "GPT-6.2 Sol" },
      { key: "gpt-6.3-astra", displayName: "GPT-6.3 Astra" },
    ];
    expect(pick({ source: "provider:openai" }, models)).toEqual({
      name: "astra",
      runtime: { kind: "provider", providerType: "openai", modelKey: "gpt-6.3-astra" },
    });
    expect(
      defaultModel(
        "gemini",
        [
          { key: "a", displayName: "" },
          { key: "gemini-pro", displayName: "" },
        ],
        providers,
      )?.key,
    ).toBe("gemini-pro");
    expect(pick({ source: "provider:openai" }).runtime).toBeNull();
    expect(pick({ source: "provider:openai" }, []).runtime).toBeNull();
  });

  it("sends only options the added agent still offers", () => {
    const source = `agent:${codexAgent.id}`;
    expect(pick({ source })).toEqual({
      name: "codex",
      runtime: { kind: "agent", agentId: codexAgent.id },
    });
    expect(
      pick({ source, choices: { [codexAgent.id]: { model: "gpt-6.3-astra", old: "1" } } }),
    ).toEqual({
      name: "astra",
      runtime: { kind: "agent", agentId: codexAgent.id, options: { model: "gpt-6.3-astra" } },
    });
  });

  it("uses only sign-ins on servers that were seen to work", () => {
    const { accounts } = machinesSnapshot();
    const broken = accounts.find((account) => account.status.signedIn !== true);
    expect(accountOf({ accountId: null }, accounts)?.id).toBe("account-codex");
    // Never another account than the chosen one: each is somebody's plan.
    expect(broken).toBeDefined();
    expect(accountOf({ accountId: broken?.id ?? "" }, accounts)).toBeUndefined();
    expect(pick({ place: "server", accountId: broken?.id ?? "" })).toMatchObject({
      problem: expect.stringContaining(`${broken?.label} is not ready: `),
    });
    expect(pick({ place: "server", serverFolder: " ~/films/foundry " })).toEqual({
      name: "codex",
      runtime: {
        kind: "server",
        accountId: "account-codex",
        access: "edit",
        folder: "~/films/foundry",
      },
    });
  });

  it("does not carry full access over to another account", () => {
    const full: RuntimeDraft = {
      ...NEW_RUNTIME,
      place: "server",
      accountId: "a",
      serverAccess: "full",
    };
    expect(changedRuntime(full, { accountId: "b" }).serverAccess).toBe("edit");
    expect(changedRuntime(full, { accountId: "a" }).serverAccess).toBe("full");
    expect(changedRuntime(full, { serverFolder: "x" }).serverAccess).toBe("full");
  });

  it("requires a fresh confirmation when an account entry points to another sign-in", () => {
    const account = machinesSnapshot().accounts.find((entry) => entry.id === "account-codex")!;
    const draft: RuntimeDraft = {
      ...NEW_RUNTIME,
      place: "server",
      accountId: account.id,
      serverAccess: "full",
      serverGrant: serverSignInKey(account),
    };
    const picked = (next: typeof account) =>
      pickedRuntime(draft, { sources: everything, accounts: [next], models: null }).runtime;
    expect(picked({ ...account, label: "Renamed" })).toMatchObject({ access: "full" });
    for (const change of [
      { program: "claude" as const },
      { configDir: ".other" },
      { machineId: "other" },
    ]) {
      expect(picked({ ...account, ...change })).toMatchObject({ access: "edit" });
    }
  });

  it("does not move the selection when a source is found late", () => {
    const early: AgentSources = { ...everything, claude: null };
    expect(areSourcesRead(early)).toBe(false);
    expect(areSourcesRead(everything)).toBe(true);
    const draft = withDefaults(NEW_RUNTIME, early, []);
    const first = sourceOf(NEW_RUNTIME, localSources(early));
    expect(first).toBeDefined();
    expect(draft.source).toBe(first?.id);
    expect(sourceOf(NEW_RUNTIME, localSources(everything))?.id).not.toBe(first?.id);
    expect(sourceOf(draft, localSources(everything))?.id).toBe(first?.id);
    expect(withDefaults(draft, everything, [])).toBe(draft);
  });

  it("gives a second account on a machine a folder of its own", () => {
    const first = { machineId: "m", program: "claude" as const, configDir: "" };
    expect(suggestConfigDir("claude", "m", [])).toBe("");
    expect(suggestConfigDir("claude", "m", [first])).toBe("~/.claude-2");
    expect(suggestConfigDir("claude", "m", [first, { ...first, configDir: ".claude-2" }])).toBe(
      "~/.claude-3",
    );
    expect(suggestConfigDir("codex", "m", [first])).toBe("");
  });
});
