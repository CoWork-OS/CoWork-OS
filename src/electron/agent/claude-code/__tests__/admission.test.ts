import { beforeEach, describe, expect, it } from "vitest";
import type { AgentConfig, Task } from "../../../../shared/types";
import { admitClaudeCodeTurn, type ClaudeCodeTurn } from "../admission";
import { ClaudeCodeTurnPermits } from "../provenance";

const task = (agentConfig: AgentConfig = {}, more: Partial<Task> = {}) =>
  ({ id: "t1", title: "T", prompt: "Do it", agentConfig, ...more }) as Task;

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
    ["a planning", { executionMode: "plan" }],
    ["a planning", { executionMode: "analyze", executionModeSource: "user" }],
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
