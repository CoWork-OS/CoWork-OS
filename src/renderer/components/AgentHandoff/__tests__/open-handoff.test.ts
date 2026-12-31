import { describe, expect, it } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../../shared/claude-code-runtime";
import type { HandoffDestination } from "../../../../shared/agent-handoff";
import { leavingLast, programOfTask } from "../open-handoff";

describe("continuing elsewhere after a plan limit", () => {
  const values: HandoffDestination[] = [
    { kind: "claude-code", model: "opus" },
    { kind: "agent", agentId: "a", choices: {} },
    { kind: "model", providerType: "groq", modelKey: "x" },
  ];
  const order = (leaving?: string) =>
    leavingLast(
      values.map((value) => ({ value })),
      leaving,
    ).map(({ value }) => value.kind);

  it("offers the program whose plan is used up last, and hides nothing", () => {
    expect(order()).toEqual(["claude-code", "agent", "model"]);
    expect(order("claude-code")).toEqual(["agent", "model", "claude-code"]);
    expect(order("a")).toEqual(["claude-code", "model", "agent"]);
  });

  it("knows which program a session runs in", () => {
    expect(programOfTask({ externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG })).toBe("claude-code");
    expect(programOfTask({ externalRuntime: { kind: "agent", agentId: "a" } })).toBe("a");
    expect(programOfTask({ providerType: "groq" })).toBeUndefined();
  });
});
