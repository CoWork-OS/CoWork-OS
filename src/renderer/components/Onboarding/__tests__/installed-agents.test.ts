import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  connectedAgentNotice,
  type ConnectedAgentsState,
  type ConnectedAgentStatus,
  type ConnectedAgentView,
} from "../../../../shared/connected-agents";
import { describeAgentRow, InstalledAgents, listAgentRows } from "../InstalledAgents";

const agent = (more: Partial<ConnectedAgentView> = {}): ConnectedAgentView => ({
  id: "one",
  program: "opencode",
  name: "OpenCode",
  enabled: true,
  variables: [],
  status: { state: "ready", signIn: [] },
  options: [],
  choices: {},
  ...more,
});
const state = (more: Partial<ConnectedAgentsState> = {}): ConnectedAgentsState => ({
  agents: [],
  chosen: null,
  programs: [
    { program: "codex-acp", installed: true },
    { program: "opencode", installed: true },
    { program: "droid", installed: false },
  ],
  ...more,
});
const view = (shown: ConnectedAgentsState, inUse: string | null = null) =>
  renderToStaticMarkup(
    createElement(InstalledAgents, {
      state: shown,
      inUse,
      choice: "",
      disabled: false,
      onChosen: vi.fn(),
    }),
  );

describe("the agents on the first screen", () => {
  it("gives each installed program one row and one button", () => {
    const markup = view(state());
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).toContain('aria-label="Use Codex ACP"');
    expect(markup).toContain('aria-label="Use OpenCode"');
    expect(markup).not.toContain("Factory Droid");
  });

  it("keeps the row in its place once the program was added", () => {
    const rows = listAgentRows(
      state({
        agents: [
          agent({ id: "goose", program: "registry", name: "Goose" }),
          agent(),
          agent({ id: "two", name: "OpenCode 2" }),
        ],
      }),
    );
    expect(rows.map((row) => [row.key, row.name])).toEqual([
      ["codex-acp", "Codex ACP"],
      ["opencode", "OpenCode"],
      ["two", "OpenCode 2"],
      ["goose", "Goose"],
    ]);
    expect(listAgentRows(null)).toEqual([]);
  });

  it("marks only the agent in use as ready", () => {
    const markup = view(state({ agents: [agent()] }), "one");
    expect(markup.match(/Ready/g)).toHaveLength(1);
    expect(markup).not.toContain('aria-label="Use OpenCode"');
    expect(markup).toContain('aria-label="Use Codex ACP"');
  });

  it("keeps the button of a chosen agent that can't start now", () => {
    const signedOut = agent({ status: { state: "sign_in", signIn: [] } });
    const markup = view(state({ agents: [signedOut] }), "one");
    expect(markup).not.toContain("Ready");
    expect(markup).toContain('aria-label="Check again: OpenCode"');
  });

  it("says the one thing to do next", () => {
    const next = (
      status: Partial<ConnectedAgentStatus>,
      more: Partial<ConnectedAgentView> = {},
    ) => {
      const added = agent({ status: { state: "sign_in", signIn: [], ...status }, ...more });
      return describeAgentRow({
        key: "row",
        program: added.program,
        name: added.name,
        agent: added,
      });
    };
    expect(next({ signIn: [{ id: "a", name: "A", command: "opencode auth login" }] })).toEqual({
      detail: "Run opencode auth login in a terminal, then check again.",
      button: "Check again",
    });
    expect(next({ signIn: [{ id: "browser", name: "Browser" }] })).toEqual({
      detail: "Not signed in",
      button: "Sign in",
      signInWith: "browser",
    });
    // Codex ACP keeps its sign-in in its own terminal, whatever it offers.
    expect(
      next({ signIn: [{ id: "browser", name: "Browser" }] }, { program: "codex-acp" }).button,
    ).toBe("Check again");
    expect(next({ state: "failed", message: "No plan" }).detail).toContain("It said: No plan");
    expect(next({ state: "ready" }, { enabled: false }).button).toBe("Turn on");
  });

  it("offers a new check when Codex can't ask first here", () => {
    const limited = agent({
      program: "codex",
      name: "Codex",
      status: { state: "ready", signIn: [], cannotAsk: "rules let commands run." },
    });
    const row = { key: "codex", program: limited.program, name: "Codex", agent: limited };
    expect(describeAgentRow(row)).toEqual({
      detail: "Signed in · Needs Full access",
      button: "Check again",
    });
    const markup = view(
      state({ agents: [limited], programs: [{ program: "codex", installed: true }] }),
      "one",
    );
    expect(markup).toContain('aria-label="Check again: Codex"');
    expect(markup).not.toContain("Ready");
    const ready = { ...limited, status: { state: "ready" as const, signIn: [] } };
    expect(describeAgentRow({ ...row, agent: ready }).detail).toBe(
      "Signed in · Asks before every change",
    );
    expect(connectedAgentNotice("codex").join(" ")).toContain("Its web search is off");
  });

  it("says which agents ask first and which need Full access", () => {
    const [codex, opencode] = listAgentRows(state());
    expect(describeAgentRow(opencode).detail).toContain("Asks before every change");
    expect(describeAgentRow(codex).detail).toContain("Needs Full access");
    expect(connectedAgentNotice("opencode").join(" ")).not.toContain("only in sessions with Full");
    expect(connectedAgentNotice("codex-acp").join(" ")).toContain("only in sessions with Full");
  });
});
