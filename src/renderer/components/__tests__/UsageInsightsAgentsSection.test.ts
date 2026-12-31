import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentUsageReport, AgentUsageTotals } from "../../../shared/agent-usage";
import { AgentUsageView, type AgentUsageViewProps } from "../UsageInsightsAgentsSection";

const none: AgentUsageTotals = {
  sessions: 0,
  inputTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
  cost: 0,
  unpricedTokens: 0,
};
const report: AgentUsageReport = {
  agents: [
    {
      agent: "claude",
      outside: {
        ...none,
        sessions: 12,
        inputTokens: 2_900_000_000,
        cachedTokens: 2_890_000_000,
        outputTokens: 100_000_000,
        cost: 1234.5,
      },
      inCowork: { ...none, sessions: 1, inputTokens: 1000 },
      models: [{ model: "claude-opus-4-8", tokens: 3_000_000_000, cost: 1234.5 }],
    },
    {
      agent: "codex",
      outside: {
        ...none,
        sessions: 1,
        inputTokens: 900_000_000,
        outputTokens: 100_000_000,
        cost: 2,
        unpricedTokens: 5,
      },
      inCowork: none,
      models: [{ model: "codex-auto-review", tokens: 1_000_000_000, cost: null }],
    },
  ],
  unreadFiles: 0,
  readAt: 1,
};

const render = (props: Partial<AgentUsageViewProps> = {}) =>
  renderToStaticMarkup(
    React.createElement(AgentUsageView, {
      state: { agents: ["claude", "codex"], enabled: true },
      allWorkspaces: true,
      report,
      loading: false,
      error: null,
      onEnable: () => {},
      onRefresh: () => {},
      ...props,
    }),
  );

describe("AgentUsageView", () => {
  it("explains what it would read before anything is read", () => {
    const markup = render({ state: { agents: ["codex"], enabled: false }, report: null });
    expect(markup).toContain("See how much you use Codex outside CoWork OS.");
    expect(markup).toContain("Show usage");
    expect(markup).not.toContain("Claude Code");
    expect(markup).not.toContain("Turn off");
    const failed = render({
      state: { agents: ["codex"], enabled: false },
      report: null,
      error: "Wait a moment, then try again.",
    });
    expect(failed).toContain("Wait a moment, then try again.");
    expect(failed).toContain("Show usage");
  });

  it("shows each agent's share, and CoWork's own sessions apart", () => {
    const markup = render();
    expect(markup).toContain("3.0B tokens");
    expect(markup).toContain("75%");
    expect(markup).toContain("12 sessions · 99% of input from cache · $1,235 at API prices");
    expect(markup).toContain("1 session · at least $2.00 at API prices");
    expect(markup).toContain("Not included: 1 session that CoWork OS started, with 1.0K tokens.");
    expect(markup).toContain("price unknown");
    expect(markup).toContain("With a subscription you pay for the plan instead.");
    expect(markup).toContain("Refresh");
  });

  it("says what is missing", () => {
    const [claude, codex] = report.agents;
    const markup = render({
      report: {
        ...report,
        partial: "time",
        unreadFiles: 2,
        agents: [{ ...claude, recordsSince: Date.UTC(2026, 11, 3, 12) }, codex],
      },
    });
    expect(markup).toContain("the real use is higher");
    expect(markup).toContain("Read the rest");
    expect(markup).toContain("2 session files could not be read.");
    expect(markup).toMatch(/Records on this computer start on [^<]*2026 \(Claude Code\)\./);
  });

  it("covers a quiet period, a project, reading and a failure", () => {
    const quiet = { ...report, agents: [{ ...report.agents[0], outside: none, models: [] }] };
    const empty = render({ report: quiet, allWorkspaces: false });
    expect(empty).toContain("No use outside CoWork OS in this period.");
    expect(empty).toContain("outside CoWork OS, in this project&#x27;s folder");
    expect(empty).not.toContain("API list prices");
    expect(render({ report: null, loading: true })).toContain("Reading session records…");
    const failed = render({ report: null, error: "Wait a moment, then try again." });
    expect(failed).toContain("Wait a moment, then try again.");
    expect(failed).toContain("Try again");
  });
});
