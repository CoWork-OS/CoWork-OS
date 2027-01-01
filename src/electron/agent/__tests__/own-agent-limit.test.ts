import { describe, expect, it } from "vitest";
import { claudeCodeErrors, ClaudeCodeError } from "../claude-code/errors";
import { connectedAgentErrors } from "../connected-agents/errors";
import { agentPlanLimits } from "../connected-agents/plan-limits";
import { ownAgentLimit } from "../own-agent-limit";

describe("ownAgentLimit", () => {
  it("takes Claude Code's own word for a limit", () => {
    const error = new ClaudeCodeError("limit_reached", "Limit reached", 5);
    expect(ownAgentLimit(error, "Claude Code")).toEqual({ provider: "claude-code", resetsAt: 5 });
    expect(ownAgentLimit(claudeCodeErrors.disabled(), "Claude Code")).toBeNull();
  });

  it("reads an added agent's words, and a reset only when they state one", () => {
    const said = (detail: string) =>
      ownAgentLimit(connectedAgentErrors.agent("My Codex", detail), "My Codex");
    expect(said("You've hit your usage limit.")).toEqual({ provider: "agent:My Codex" });
    const hit = said("You've hit your usage limit. Try again in 2 hours.");
    expect(hit!.resetsAt! - Date.now()).toBeGreaterThan(119 * 60_000);
    expect(said("The file was not found.")).toBeNull();
    expect(said("Memory usage limit exceeded.")).toBeNull();
  });

  it("takes the time from the limit that is used up, when the words don't state one", () => {
    const soon = Date.now() + 60_000;
    const window = (percent: number, resetsAt: number) => ({
      kind: "named" as const,
      percent,
      severity: "normal" as const,
      resetsAt,
    });
    const error = connectedAgentErrors.agent("Codex", "You've hit your usage limit.");
    agentPlanLimits.set("c1", {
      state: "available",
      windows: [window(100, soon), window(40, soon * 2)],
    });
    expect(ownAgentLimit(error, "Codex", "c1")).toEqual({
      provider: "agent:Codex",
      resetsAt: soon,
    });
    expect(ownAgentLimit(error, "Codex", "another")).toEqual({ provider: "agent:Codex" });
    agentPlanLimits.set("c1", undefined);
    expect(ownAgentLimit(error, "Codex", "c1")).toEqual({ provider: "agent:Codex" });
  });

  it("ignores every other failure", () => {
    expect(ownAgentLimit(connectedAgentErrors.timeout("My Codex"), "My Codex")).toBeNull();
    expect(ownAgentLimit(new Error("You've hit your usage limit."), "My Codex")).toBeNull();
  });
});
