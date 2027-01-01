import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_ACCESS_PROFILES } from "../../../shared/access-profiles";
import {
  CONNECTED_AGENT_NOTICE,
  type ConnectedAgentStatus,
  type ConnectedAgentView,
} from "../../../shared/connected-agents";
import { PLAN_MODE } from "../../../shared/interaction-mode";
import { describeUnsupportedDraft } from "../../claude-code/composer";
import {
  describeAgentAccess,
  describeAgentModel,
  describeAgentProblem,
  type AgentChoice,
} from "../../connected-agents/use-connected-agents";
import {
  AgentCard,
  ConnectedAgentsSettings,
  describeAgentStatus,
} from "../ConnectedAgentsSettings";
import { AgentLimitRing } from "../AgentLimits";
import { filterRegistry, RegistryAgentRow } from "../AgentRegistry";
import { AgentSource } from "../MainContent/AgentSource";
import { AgentQuickPanel } from "../MainContent/ModelDropdown";
import type { ModelCapacity } from "../MainContent/ProviderCapacity";

const status = (more: Partial<ConnectedAgentStatus> = {}): ConnectedAgentStatus => ({
  state: "ready",
  signIn: [],
  ...more,
});
const agent = (more: Partial<ConnectedAgentView> = {}): ConnectedAgentView => ({
  id: "a1",
  program: "opencode",
  name: "Work agent",
  enabled: true,
  variables: [],
  status: status(),
  options: [
    {
      id: "model",
      kind: "model",
      name: "Model",
      current: "zen/small",
      values: [
        { value: "zen/small", name: "Small" },
        { value: "zen/big", name: "Big", description: "Costs more" },
      ],
    },
    {
      id: "effort",
      kind: "thought_level",
      name: "Reasoning",
      current: "low",
      values: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
  ],
  choices: {},
  ...more,
});
const choice = (more: Partial<AgentChoice> = {}): AgentChoice => ({
  agents: [agent()],
  chosen: null,
  choices: {},
  onChoose: async () => {},
  session: false,
  ...more,
});

afterEach(() => vi.unstubAllGlobals());

describe("the settings of added agents", () => {
  const card = (more: Partial<ConnectedAgentView>, busy?: string) =>
    renderToStaticMarkup(
      createElement(AgentCard, { agent: agent(more), busy, act: async () => true }),
    );

  it("says what an agent may do before one is added", () => {
    vi.stubGlobal("window", {
      electronAPI: { getConnectedAgents: () => {}, addConnectedAgent: () => {} },
    });
    const markup = renderToStaticMarkup(createElement(ConnectedAgentsSettings));
    for (const line of CONNECTED_AGENT_NOTICE) {
      expect(markup).toContain(line.replaceAll("'", "&#x27;"));
    }
    vi.stubGlobal("window", { coworkBrowserHost: true });
    expect(renderToStaticMarkup(createElement(ConnectedAgentsSettings))).toContain("desktop app");
  });
  it("keeps sign-in and environment configuration with the installed adapters", () => {
    const programs = ["codex-acp", "agy", "muse"] as const;
    for (const program of programs) {
      const markup = card({
        program,
        status: status({ state: "sign_in", signIn: [{ id: "browser", name: "Browser" }] }),
      });
      expect(markup).toContain("terminal");
      expect(markup).not.toContain("Environment variables");
      expect(markup).not.toContain(">Sign in</button>");
    }
  });

  it("says how to sign in to Codex, and why it can't ask first", () => {
    const signIn = [{ id: "terminal", name: "Sign in from a terminal", command: "codex login" }];
    const signedOut = card({ program: "codex", status: status({ state: "sign_in", signIn }) });
    expect(signedOut).toContain("codex login");
    // Another CODEX_HOME is another account.
    expect(signedOut).toContain("Environment variables");
    const cannotAsk = "rules saved in ~/.codex/rules/default.rules let commands run.";
    expect(card({ program: "codex", status: status({ state: "ready", cannotAsk }) })).toContain(
      cannotAsk,
    );
    expect(card({ program: "codex" })).not.toContain("With Ask for approval:");
  });

  it("offers a registry agent only where it is installed, with what would start", () => {
    const listed = {
      id: "goose",
      name: "goose",
      description: "An extensible agent",
      authors: "Block",
      license: "Apache-2.0",
      website: "https://example.com/",
    };
    const row = (more: object) =>
      renderToStaticMarkup(
        createElement(RegistryAgentRow, {
          agent: { ...listed, ...more },
          busy: false,
          onAdd: () => {},
        }),
      );
    const found = row({ starts: "/opt/homebrew/bin/goose acp" });
    expect(found).toContain('aria-label="Add goose"');
    expect(found).toContain("<code>/opt/homebrew/bin/goose acp</code>");
    const missing = row({ install: "npm install -g goose" });
    expect(missing).not.toContain("Add goose");
    expect(missing).toContain("npm install -g goose");
    expect(missing).toContain('href="https://example.com/"');
    expect(filterRegistry([listed], "BLOCK agent")).toHaveLength(1);
    expect(filterRegistry([listed], "gemini")).toEqual([]);
    expect(card({ program: "registry", command: "goose acp" })).toContain("goose acp");
  });

  it.each<[ConnectedAgentStatus["state"], string]>([
    ["ready", "Version 1.2 is ready"],
    ["sign_in", "not signed in"],
    ["not_installed", "Install it"],
    ["failed", "The check failed"],
    ["unchecked", "Not checked yet"],
  ])("explains the state %s", (state, text) => {
    expect(describeAgentStatus(status({ state, version: "1.2" }))).toContain(text);
  });

  it("offers a button only where CoWork can ask the agent to sign in", () => {
    const signIn = [
      { id: "web", name: "Browser" },
      { id: "cli", name: "Terminal", command: "opencode auth login" },
    ];
    const markup = card({ status: status({ state: "sign_in", signIn }) });
    expect(markup.match(/>Sign in<\/button>/g)).toHaveLength(1);
    expect(markup).toContain("opencode auth login");
    expect(card({ status: status({ signIn }) })).not.toContain("Browser");
  });

  it("lists variables by name only, and shows a running check", () => {
    const markup = card({ variables: ["API_KEY"] });
    expect(markup).toContain("Environment variables (1)");
    expect(markup).toContain("<code>API_KEY</code>");
    expect(markup).toContain('type="password"');
    expect(card({}, "check")).toMatch(/disabled="">Checking…/);
  });
});

describe("the plan limits an agent reported", () => {
  const limits = (percent: number) => ({
    state: "available" as const,
    windows: [
      { kind: "named" as const, scope: "5-hour limit", percent, severity: "normal" as const },
      { kind: "named" as const, scope: "Weekly limit", percent: 12, severity: "normal" as const },
    ],
    checkedAt: Date.now() - 4 * 60_000,
  });

  it("are in its card, with who said so and how old they are", () => {
    const card = (shown: ConnectedAgentView) =>
      renderToStaticMarkup(
        createElement(AgentCard, { agent: shown, busy: undefined, act: async () => false }),
      );
    const markup = card(agent({ name: "Codex", program: "codex", limits: limits(42) }));
    expect(markup).toContain("5-hour limit");
    expect(markup).toContain("42% used");
    expect(markup).toMatch(/Codex reported them 4 minutes ago, at /);
    expect(markup).toContain("also outside CoWork OS");
    expect(card(agent())).not.toContain("Plan limits");
  });

  it("fill the ring to the fullest one", () => {
    const ring = renderToStaticMarkup(
      createElement(AgentLimitRing, { name: "Codex", limits: limits(42) }),
    );
    expect(ring).toContain('aria-label="Plan limits: 5-hour limit 42% used"');
  });
});

describe("added agents in the model menu", () => {
  const source = (more: Partial<AgentChoice> = {}, shown = agent()) =>
    renderToStaticMarkup(
      createElement(AgentSource, { agent: shown, choice: choice(more), onPicked: () => {} }),
    );

  it("lists the agent's own choice first, then its models and other options", () => {
    const markup = source();
    const order = ["Default", "last seen as Small", "Big", "Costs more", "Reasoning", "High"];
    const places = order.map((text) => markup.indexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(0);
    expect(markup).not.toContain('aria-selected="true"');
    expect(markup).not.toContain("Your next message sends");
  });

  it("marks what is in use, and warns before a session's messages go to the agent", () => {
    const inUse = source({ chosen: agent(), choices: { model: "zen/big" }, session: true });
    expect(inUse).toMatch(/aria-selected="true"[^>]*title="zen\/big"/);
    expect(inUse).not.toContain("Your next message sends");
    expect(source({ session: true })).toContain("sends this conversation to Work agent");
  });

  it("shows options that only appear after the model changes", () => {
    const [model, effort] = agent().options;
    const shown = agent({
      options: [model],
      modelOptions: [{ model: "zen/big", options: [effort] }],
    });
    expect(source({ chosen: shown, choices: { model: "zen/big" } }, shown)).toContain("Reasoning");
    expect(source({ chosen: shown, choices: { model: "zen/small" } }, shown)).not.toContain(
      "Reasoning",
    );
  });

  it("points to the settings when the agent can't be used", () => {
    const signedOut = agent({ status: status({ state: "sign_in" }) });
    const markup = source({ onOpenSettings: () => {} }, signedOut);
    expect(markup).toContain("isn&#x27;t signed in");
    expect(markup).toContain("Open agent settings");
    expect(markup).not.toContain("Costs more");
    expect(describeAgentProblem(agent({ status: status({ state: "unchecked" }) }))).toBeNull();
  });

  it("offers the model again for a new session, and another provider in a running one", () => {
    const panel = (more: Partial<AgentChoice>, shown = agent()) =>
      renderToStaticMarkup(
        createElement(AgentQuickPanel, {
          favorites: createElement("button", null, "Use favorite Gateway"),
          choice: { ...choice(more), chosen: shown },
          modelLabel: "GPT Test",
          onUseModel: () => {},
          onOpenAdvanced: () => {},
        }),
      );
    expect(panel({})).toContain("Use GPT Test instead");
    expect(panel({})).toContain("Use favorite Gateway");
    expect(panel({ choices: { model: "zen/big" } })).toContain("Model: Big");
    const session = panel({ session: true });
    expect(session).toContain("Use another provider");
    expect(session).toContain("Use favorite Gateway");
    expect(session).not.toContain("GPT Test");
    // Removed from the settings: there is nothing left to choose in it.
    expect(panel({ session: true, agents: [] })).not.toContain("Model:");
  });

  it("shows how much of the plan is used, when the agent says so", () => {
    const panel = (capacity?: ModelCapacity) =>
      renderToStaticMarkup(
        createElement(AgentQuickPanel, {
          choice: { ...choice({ session: true }), chosen: agent() },
          capacity,
          modelLabel: "Kimi",
          onUseModel: () => {},
          onOpenAdvanced: () => {},
        }),
      );
    const capacity = { summary: "Weekly limit 42% used", detail: "Codex plan", warning: false };
    expect(panel(capacity)).toContain("Weekly limit 42% used");
    expect(panel()).not.toContain("plan");
  });

  it("names the chosen model, or the agent's own", () => {
    expect(describeAgentModel(agent(), {})).toEqual({ name: "Small", chosen: false });
    expect(describeAgentModel(agent(), { model: "zen/big" })).toEqual({
      name: "Big",
      chosen: true,
    });
    expect(describeAgentModel(agent({ options: [] }), {})).toBeNull();
  });

  it("explains which access and which drafts it takes", () => {
    const access = (id: string, program?: "opencode" | "codex") =>
      describeAgentAccess(
        "Work agent",
        BUILTIN_ACCESS_PROFILES.find((item) => item.id === id)!,
        program,
      );
    expect(access("full_access")).toContain("decides itself what to ask");
    expect(access("ask_for_approval")).toContain("works only with Full access");
    expect(access("approve_for_me")).toContain("works only with Full access");
    expect(access("ask_for_approval", "opencode")).toContain("asks you before every change");
    const codex = access("ask_for_approval", "codex");
    expect(codex).toContain("asks you before every change");
    expect(codex).toContain("can read files, also outside the workspace, without asking");
    expect(access("approve_for_me", "opencode")).toContain("only with Ask for approval or Full");
    expect(access("full_access", "opencode")).toContain("decides itself what to ask");
    expect(describeUnsupportedDraft("Work agent", {}, false)).toBeNull();
    expect(describeUnsupportedDraft("Work agent", { mentions: true }, true)).toMatch(
      /^Work agent can't/,
    );
    const plans = (canPlan: boolean) =>
      describeUnsupportedDraft("Work agent", { mode: PLAN_MODE }, canPlan);
    expect(plans(true)).toBeNull();
    expect(plans(false)).toContain("can't plan first");
  });
});
