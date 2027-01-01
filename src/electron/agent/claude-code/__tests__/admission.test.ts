import { beforeEach, describe, expect, it } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../../shared/claude-code-runtime";
import type { AgentConfig, Task } from "../../../../shared/types";
import { admitClaudeCodeTurn, type ClaudeCodeTurn } from "../admission";
import { ClaudeCodeTurnPermits } from "../provenance";

const task = (agentConfig: AgentConfig = {}, more: Partial<Task> = {}) =>
  ({ id: "t1", title: "T", prompt: "Do it", agentConfig, ...more }) as Task;

const REVIEW = {
  source: "side_chat",
  branchFromTaskId: "s",
  agentConfig: {
    readOnlyExecution: true,
    externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG,
    secondOpinion: { reviewer: { label: "Opus 5.6", runtime: "claude-code", modelKey: "opus" } },
  },
} as unknown as Partial<Task>;

describe("Claude Code admission", () => {
  let permits: ClaudeCodeTurnPermits;
  let now: number;
  let deps: Parameters<typeof admitClaudeCodeTurn>[2];
  const initial: ClaudeCodeTurn = { kind: "initial" };
  const followUp = (message: string, more = {}): ClaudeCodeTurn => ({
    kind: "follow_up",
    message,
    fromPerson: true,
    ...more,
  });

  beforeEach(() => {
    now = 1_000_000;
    permits = new ClaudeCodeTurnPermits(() => now);
    deps = { isEnabled: () => true, headless: () => false, permits };
  });

  it("revokes only the deleted message when two queued messages have identical text", () => {
    permits.permitMessage("t1", "same", "keep");
    permits.permitMessage("t1", "same", "delete");
    permits.revokeMessage("t1", "delete");
    expect(permits.hasMessage("t1", "edited", "delete")).toBe(false);
    expect(permits.takeMessage("t1", "edited", "keep")).toBe(true);
    expect(permits.hasMessage("t1", "same")).toBe(false);
  });

  it("lets one start through for each task the person creates", () => {
    permits.permitTask("t1");
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).not.toThrow();
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).toThrow("you send yourself");
  });

  // None of these goes through the desktop window's handlers, so none has a permit.
  it.each([
    ["a schedule", { source: "cron" }],
    ["a hook", { source: "hook" }],
    ["an API or remote client", { source: "api" }],
    ["a channel message or restart", {}],
  ])("refuses %s", (_name, more) => {
    expect(() => admitClaudeCodeTurn(task({}, more as Partial<Task>), initial, deps)).toThrow(
      "you send yourself",
    );
  });

  it("matches a message by its text or its id, once", () => {
    permits.permitMessage("t1", "Go on", "m1");
    expect(() => admitClaudeCodeTurn(task(), followUp("Something else"), deps)).toThrow();
    expect(() => admitClaudeCodeTurn(task(), followUp("Go on"), deps)).not.toThrow();
    expect(() => admitClaudeCodeTurn(task(), followUp("x", { messageId: "m1" }), deps)).toThrow();
    permits.permitMessage("t1", "Go on", "m2");
    expect(() =>
      admitClaudeCodeTurn(task(), followUp("Go on\n[added]", { messageId: "m2" }), deps),
    ).not.toThrow();
  });

  it("never takes a message from an agent or another task", () => {
    permits.permitMessage("t1", "Go on");
    expect(() =>
      admitClaudeCodeTurn(task(), followUp("Go on", { fromPerson: false }), deps),
    ).toThrow();
    expect(() => admitClaudeCodeTurn(task({}, { id: "t2" }), followUp("Go on"), deps)).toThrow();
  });

  it("takes the one message or start that the person's Studio project allows", () => {
    const fromCrew = (messageId?: string) => followUp("Go on", { fromPerson: false, messageId });
    permits.permitProjectMessage("t1", "w1", "p1");
    expect(() => admitClaudeCodeTurn(task(), fromCrew("w2"), deps)).toThrow("you send yourself");
    expect(() => admitClaudeCodeTurn(task(), fromCrew(), deps)).toThrow("you send yourself");
    expect(() => admitClaudeCodeTurn(task({}, { id: "t2" }), fromCrew("w1"), deps)).toThrow();
    expect(() => admitClaudeCodeTurn(task(), fromCrew("w1"), deps)).not.toThrow();
    expect(() => admitClaudeCodeTurn(task(), fromCrew("w1"), deps)).toThrow("you send yourself");

    permits.permitProjectTask("t1", "p1");
    expect(() => admitClaudeCodeTurn(task(), { kind: "resume" }, deps)).toThrow();
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).not.toThrow();
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).toThrow("you send yourself");
    // It is not the person's own task, so an agent in it can't hand on a brief.
    expect(permits.permitBrief("t1", "Check it")).toBe(false);
  });

  it("lets a permit expire", () => {
    permits.permitTask("t1");
    now += 25 * 60 * 60 * 1000;
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).toThrow();
  });

  it("starts a child only with the approved brief of a person-started parent", () => {
    const child = (prompt: string) => task({}, { id: "c", parentTaskId: "parent", prompt });
    expect(permits.permitBrief("parent", "Brief")).toBe(false);
    permits.permitTask("parent");
    expect(permits.permitBrief("parent", "Brief")).toBe(true);
    expect(() => admitClaudeCodeTurn(child("Changed"), initial, deps)).toThrow();
    expect(() => admitClaudeCodeTurn(child("Brief"), initial, deps)).not.toThrow();
    expect(() => admitClaudeCodeTurn(child("Brief"), initial, deps)).toThrow();
  });

  it("refuses while turned off or headless, and uses the permit up", () => {
    permits.permitTask("t1");
    expect(() => admitClaudeCodeTurn(task(), initial, { ...deps, isEnabled: () => false })).toThrow(
      "turned off",
    );
    expect(() => admitClaudeCodeTurn(task(), initial, deps)).toThrow("you send yourself");
    permits.permitTask("t1");
    expect(() => admitClaudeCodeTurn(task(), initial, { ...deps, headless: () => true })).toThrow(
      "you send yourself",
    );
  });

  it("is off when settings storage is not available", () => {
    permits.permitTask("t1");
    expect(() => admitClaudeCodeTurn(task(), initial, { headless: () => false, permits })).toThrow(
      "turned off",
    );
  });

  it.each<[string, AgentConfig]>([
    ["a chat-only session", { interactionMode: { mode: "chat" } }],
    ["a chat-only session", { executionMode: "chat" }],
    ["an analysis session", { executionMode: "analyze", executionModeSource: "user" }],
    ["a read-only task", { readOnlyExecution: true }],
    ["an autonomous task", { autonomousMode: true }],
    ["a bot", { botConversation: true } as AgentConfig],
    ["a team", { collaborativeMode: true }],
    ["a team", { multitaskMode: true }],
    ["a temporary session", { temporary: true }],
  ])("refuses %s even when the person started it", (what, config) => {
    permits.permitTask("t1");
    expect(() => admitClaudeCodeTurn(task(config), initial, deps)).toThrow(what);
  });

  it("lets it plan, because then it starts with reading tools only", () => {
    permits.permitTask("t1");
    const planned = task({ executionMode: "plan", executionModeSource: "user" });
    expect(() => admitClaudeCodeTurn(planned, initial, deps)).not.toThrow();
  });

  it("lets a second opinion be read-only, but only one the person asked for", () => {
    const ask = followUp("Check this");
    expect(() => admitClaudeCodeTurn(task({}, REVIEW), ask, deps)).toThrow("you send yourself");
    permits.permitMessage("t1", "Check this");
    expect(() => admitClaudeCodeTurn(task({}, REVIEW), ask, deps)).not.toThrow();
  });

  it.each<[string, Partial<Task>, Partial<AgentConfig>]>([
    ["is not a side session", { source: "manual" }, {}],
    ["is about no session", { branchFromTaskId: undefined }, {}],
    ["belongs to another agent", { parentTaskId: "p" }, {}],
    ["has no reviewer", {}, { secondOpinion: undefined }],
  ])("keeps refusing a read-only session that %s", (_name, more, config) => {
    permits.permitMessage("t1", "Check this");
    const session = { ...REVIEW, ...more, agentConfig: { ...REVIEW.agentConfig, ...config } };
    expect(() =>
      admitClaudeCodeTurn(task({}, session as Partial<Task>), followUp("Check this"), deps),
    ).toThrow("a read-only task");
  });

  it("does not mistake CoWork's own guess about a prompt for a chosen mode", () => {
    permits.permitTask("t1");
    expect(() =>
      admitClaudeCodeTurn(
        task({ executionMode: "analyze", executionModeSource: "strategy" }),
        initial,
        deps,
      ),
    ).not.toThrow();
  });
});
