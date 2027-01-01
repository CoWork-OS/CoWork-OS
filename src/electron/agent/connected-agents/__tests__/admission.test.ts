import { beforeEach, describe, expect, it } from "vitest";
import type { AgentConfig, Task } from "../../../../shared/types";
import type { ClaudeCodeTurn } from "../../claude-code/admission";
import { ClaudeCodeTurnPermits } from "../../claude-code/provenance";
import { admitConnectedAgentTurn } from "../admission";

const RUNTIME = { kind: "agent", agentId: "a1", name: "OpenCode" } as const;
const task = (agentConfig: AgentConfig = {}, more: Partial<Task> = {}) =>
  ({
    id: "t1",
    title: "T",
    prompt: "Do it",
    agentConfig: { externalRuntime: RUNTIME, ...agentConfig },
    ...more,
  }) as Task;

describe("admitting a turn of an added agent", () => {
  let permits: ClaudeCodeTurnPermits;
  const admit = (turn: ClaudeCodeTurn, subject = task(), headless = false) =>
    admitConnectedAgentTurn(subject, turn, { headless: () => headless, permits });

  beforeEach(() => {
    permits = new ClaudeCodeTurnPermits();
  });

  it("takes one turn for each thing the person does in the window", () => {
    permits.permitTask("t1");
    expect(() => admit({ kind: "initial" })).not.toThrow();
    expect(() => admit({ kind: "initial" })).toThrow("you send yourself");

    permits.permitMessage("t1", "Go on", "m1");
    const message = { kind: "follow_up", message: "Go on", messageId: "m1" } as const;
    expect(() => admit({ ...message, fromPerson: true })).not.toThrow();
    expect(() => admit({ ...message, fromPerson: true })).toThrow("you send yourself");

    permits.permitResume("t1");
    expect(() => admit({ kind: "resume" })).not.toThrow();
    expect(() => admit({ kind: "resume" })).toThrow("you send yourself");
  });

  it.each<[string, ClaudeCodeTurn, Partial<Task>]>([
    ["a schedule", { kind: "initial" }, { source: "cron" }],
    ["an API or remote client", { kind: "initial" }, { source: "api" }],
    ["a restart", { kind: "resume" }, {}],
    ["another agent's message", { kind: "follow_up", message: "x", fromPerson: false }, {}],
  ])("refuses %s", (_name, turn, more) => {
    expect(() => admit(turn, task({}, more))).toThrow("OpenCode runs only for a task or message");
  });

  it("takes a message of the crew that the person's Studio project allows, once", () => {
    const turn = { kind: "follow_up", message: "x", messageId: "w1", fromPerson: false } as const;
    permits.permitProjectMessage("t1", "w1");
    expect(() => admit(turn, task(), true)).toThrow("you send yourself");
    permits.permitProjectMessage("t1", "w1");
    expect(() => admit(turn)).not.toThrow();
    expect(() => admit(turn)).toThrow("you send yourself");
  });

  it("refuses the server without a window, and uses the permit up", () => {
    permits.permitTask("t1");
    expect(() => admit({ kind: "initial" }, task(), true)).toThrow("you send yourself");
    expect(() => admit({ kind: "initial" })).toThrow("you send yourself");
  });

  it.each<[string, AgentConfig]>([
    ["chat-only", { executionMode: "chat" }],
    ["planning", { executionMode: "plan" }],
    ["read-only", { readOnlyExecution: true }],
    ["autonomous", { autonomousMode: true }],
    ["a bot", { botConversation: true }],
    ["team", { collaborativeMode: true }],
    ["temporary", { temporary: true }],
  ])("refuses a %s session, whose limits can't be enforced", (text, config) => {
    permits.permitTask("t1");
    expect(() => admit({ kind: "initial" }, task(config))).toThrow(text);
  });

  it("refuses a sub-agent, also after a message the person sent to it", () => {
    const child = task({}, { parentTaskId: "p1" });
    permits.permitTask("t1");
    expect(() => admit({ kind: "initial" }, child)).toThrow("you send yourself");
    permits.permitMessage("t1", "Go on", "m1");
    const turn = {
      kind: "follow_up",
      message: "Go on",
      messageId: "m1",
      fromPerson: true,
    } as const;
    expect(() => admit(turn, child)).toThrow("a task of another agent");
  });
});
