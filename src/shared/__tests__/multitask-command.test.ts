import { describe, expect, it } from "vitest";
import {
  MULTITASK_DEFAULT_LANE_COUNT,
  parseMultitaskCommand,
  resolveCollaborationRequest,
} from "../multitask-command";
import { detectModeSuggestions } from "../mode-suggestion-detection";

describe("resolveCollaborationRequest", () => {
  it.each([
    "Spawn 3 sub-agents",
    "Please spawn 3 subagents to write the report",
    "Don't spawn any agents",
    "Should you spawn 4 agents?",
    "Explain how to spawn agents in software.",
    "Collaborate with a team of agents in parallel",
    "Example:\n/multitask 2 review",
    "'/multitask 2 review'",
    "`/multitask do the work`",
    "Não use agentes nem /multitask.",
    "¿Puedes explicar «spawn 3 agents»?",
    "Ne lancez pas d’agents.",
    "Keine Agenten starten.",
    "Alt ajanları çalıştırma. ‘spawn 3 agents’ ne demek?",
    "请不要启动子代理。什么是 /multitask？",
    "「spawn 3 agents」とは何ですか？",
  ])("keeps ordinary text in its selected mode, including %s", (text) => {
    expect(resolveCollaborationRequest(text)).toEqual({ command: null, collaborative: false });
  });

  it("only suggests Collab for an explicit natural language request", () => {
    expect(detectModeSuggestions("spawn 3 agents")).toContainEqual(
      expect.objectContaining({ mode: "collaborative" }),
    );
    expect(detectModeSuggestions("do not spawn 3 agents")).toEqual([]);
    expect(detectModeSuggestions("spawn 3 agents?")).toEqual([]);
  });

  it("preserves explicit controls and a leading command", () => {
    expect(resolveCollaborationRequest("/multitask 3 review")).toMatchObject({
      command: { prompt: "review", laneCount: 3 },
      collaborative: true,
    });
    expect(resolveCollaborationRequest("/multitask").collaborative).toBe(false);
    for (const options of [{ collaborativeMode: true }, { multitaskMode: true }]) {
      expect(resolveCollaborationRequest("review", options).collaborative).toBe(true);
      expect(resolveCollaborationRequest("review", { agentConfig: options }).collaborative).toBe(
        true,
      );
    }
  });
});

describe("parseMultitaskCommand", () => {
  it("returns non-multitask for ordinary prompts", () => {
    const parsed = parseMultitaskCommand("fix the onboarding flow");
    expect(parsed.isMultitask).toBe(false);
  });

  it("parses /multitask with the default lane count", () => {
    const parsed = parseMultitaskCommand("/multitask fix the onboarding bugs");
    expect(parsed).toMatchObject({
      isMultitask: true,
      valid: true,
      prompt: "fix the onboarding bugs",
      laneCount: MULTITASK_DEFAULT_LANE_COUNT,
      assignmentMode: "auto_split",
    });
  });

  it("parses an explicit lane count", () => {
    const parsed = parseMultitaskCommand("/multitask 6 audit the repo");
    expect(parsed.valid).toBe(true);
    expect(parsed.prompt).toBe("audit the repo");
    expect(parsed.laneCount).toBe(6);
  });

  it("clamps explicit lane counts to the supported range", () => {
    expect(parseMultitaskCommand("/multitask 1 do work").laneCount).toBe(2);
    expect(parseMultitaskCommand("/multitask 99 do work").laneCount).toBe(8);
  });

  it("rejects an empty multitask command", () => {
    const parsed = parseMultitaskCommand("/multitask");
    expect(parsed.isMultitask).toBe(true);
    expect(parsed.valid).toBe(false);
    expect(parsed.error).toContain("request");
  });
});
