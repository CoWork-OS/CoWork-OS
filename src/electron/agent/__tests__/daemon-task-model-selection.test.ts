import { beforeEach, describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
import { ClaudeCodeSettingsManager } from "../claude-code/settings";
import { keepConnection } from "../connected-agents/connection";
import { ConnectedAgentsStore, type SavedAgent } from "../connected-agents/settings";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import type { Task } from "../../../shared/types";

function createDaemonLike(task: Task) {
  const rows = new Map<string, Task>([[task.id, task]]);
  const daemon = Object.create(AgentDaemon.prototype) as Any;
  daemon.taskRepo = {
    findById: (id: string) => rows.get(id),
    update: (id: string, updates: Partial<Task>) => {
      const current = rows.get(id);
      if (current) rows.set(id, { ...current, ...updates });
    },
  };
  daemon.activeTasks = new Map([[task.id, { lastAccessed: 0 }]]);
  daemon.logEvent = vi.fn();
  return { daemon, rows };
}

describe("AgentDaemon.setClaudeCodeOptions", () => {
  const enabled = vi.spyOn(ClaudeCodeSettingsManager, "isEnabled");
  const externalRuntime = { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "opus", effort: "max" };

  it("replaces the choice, also for an open session, and keeps everything else", () => {
    const { daemon, rows } = createDaemonLike({
      id: "task-1",
      agentConfig: { permissionMode: "default", externalRuntime },
    } as Any);
    const updateTaskAgentConfig = vi.fn();
    daemon.activeTasks.get("task-1").executor = { updateTaskAgentConfig };
    daemon.setClaudeCodeOptions("task-1", { model: "haiku" });
    const expected = {
      permissionMode: "default",
      externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "haiku" },
    };
    expect(rows.get("task-1")?.agentConfig).toEqual(expected);
    expect(updateTaskAgentConfig).toHaveBeenCalledWith(expected);
  });

  it("leaves Claude Code when another model is picked, but not in the middle of a turn", () => {
    const { daemon, rows } = createDaemonLike({
      id: "task-1",
      agentConfig: { accessProfileId: "full", externalRuntime },
    } as Any);
    const executor = { isRunning: true };
    daemon.activeTasks.get("task-1").executor = executor;
    const pick = () =>
      daemon.setTaskModelSelection("task-1", { providerType: "openai", modelKey: "gpt-test" });
    expect(pick).toThrow("still working");
    expect(rows.get("task-1")?.agentConfig?.externalRuntime).toEqual(externalRuntime);

    executor.isRunning = false;
    expect(pick().agentConfig).toEqual({
      accessProfileId: "full",
      providerType: "openai",
      modelKey: "gpt-test",
      modelPinned: true,
    });
    expect(daemon.activeTasks.has("task-1")).toBe(false);
    expect(daemon.logEvent.mock.calls.at(-1)[2]).toMatchObject({ leftExternalRuntime: true });
  });

  it("keeps any other external runtime when a model is picked", () => {
    const codex = { ...CLAUDE_CODE_RUNTIME_CONFIG, agent: "codex" };
    const { daemon } = createDaemonLike({
      id: "task-1",
      agentConfig: { externalRuntime: codex },
    } as Any);
    const updated = daemon.setTaskModelSelection("task-1", {
      providerType: "openai",
      modelKey: "gpt-test",
    });
    expect(updated.agentConfig.externalRuntime).toEqual(codex);
    expect(daemon.activeTasks.has("task-1")).toBe(true);
  });

  it("moves an idle session to Claude Code and leaves its old model behind", () => {
    enabled.mockReturnValue(true);
    const { daemon, rows } = createDaemonLike({
      id: "task-1",
      agentConfig: {
        accessProfileId: "full",
        providerType: "openai",
        modelKey: "gpt-test",
        modelPinned: true,
        modelOptions: { reasoningEffort: "low" },
      },
    } as Any);
    const executor = { isRunning: true };
    daemon.activeTasks.get("task-1").executor = executor;
    const enter = () => daemon.setClaudeCodeOptions("task-1", { model: "opus" });
    expect(enter).toThrow("still working");
    expect(rows.get("task-1")?.agentConfig?.externalRuntime).toBeUndefined();

    executor.isRunning = false;
    expect(enter().agentConfig).toEqual({
      accessProfileId: "full",
      externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "opus" },
    });
    expect(daemon.activeTasks.has("task-1")).toBe(false);
    expect(daemon.logEvent.mock.calls.at(-1)[2]).toMatchObject({ enteredClaudeCode: true });
  });

  it("refuses the move when Claude Code is off or can't run that kind of session", () => {
    const codex = { ...CLAUDE_CODE_RUNTIME_CONFIG, agent: "codex" };
    const refused = (task: object, on = true) => {
      enabled.mockReturnValue(on);
      const { daemon, rows } = createDaemonLike({ id: "task-1", agentConfig: {}, ...task } as Any);
      const before = rows.get("task-1");
      expect(() => daemon.setClaudeCodeOptions("task-1", {})).toThrow();
      expect(rows.get("task-1")).toBe(before);
      expect(daemon.activeTasks.has("task-1")).toBe(true);
    };
    refused({}, false);
    refused({ parentTaskId: "parent" });
    refused({ agentConfig: { externalRuntime: codex } });
    refused({ agentConfig: { botConversation: true } });
    refused({ agentConfig: { collaborativeMode: true } });
    refused({ agentConfig: { readOnlyExecution: true } });
    refused({ agentConfig: { executionMode: "plan" } });
  });
});

describe("AgentDaemon.setConnectedAgent", () => {
  const saved = (id: string, more: Partial<SavedAgent> = {}): SavedAgent => ({
    id,
    program: "opencode",
    name: "OpenCode",
    enabled: true,
    variables: {},
    status: { state: "ready", signIn: [] },
    options: [
      {
        id: "model",
        kind: "model",
        name: "Model",
        current: "small",
        values: [{ value: "big", name: "Big" }],
      },
    ],
    choices: {},
    ...more,
  });
  const runtime = { kind: "agent", agentId: "a1", name: "OpenCode" } as const;
  const get = vi.spyOn(ConnectedAgentsStore, "get");
  beforeEach(() => {
    get.mockImplementation((id) =>
      id === "a1" || id === "a2"
        ? saved(id)
        : id === "off"
          ? saved(id, { enabled: false })
          : undefined,
    );
  });

  it("moves a session there between turns, without the model it leaves", () => {
    const { daemon, rows } = createDaemonLike({
      id: "task-1",
      agentConfig: { accessProfileId: "full", providerType: "openai", modelKey: "x" },
    } as Any);
    const executor = { isRunning: true };
    daemon.activeTasks.get("task-1").executor = executor;
    const enter = () => daemon.setConnectedAgent("task-1", "a1", { model: "big", mode: "yolo" });
    expect(enter).toThrow("still working");
    expect(rows.get("task-1")?.agentConfig?.externalRuntime).toBeUndefined();

    executor.isRunning = false;
    expect(enter().agentConfig).toEqual({
      accessProfileId: "full",
      externalRuntime: { ...runtime, options: { model: "big" } },
    });
    expect(daemon.activeTasks.has("task-1")).toBe(false);
    expect(daemon.logEvent.mock.calls.at(-1)[2]).toMatchObject({ enteredConnectedAgent: true });
  });

  it("changes the choices of an open session without starting over", () => {
    const { daemon } = createDaemonLike({
      id: "task-1",
      agentConfig: { externalRuntime: runtime },
    } as Any);
    const updateTaskAgentConfig = vi.fn();
    daemon.activeTasks.get("task-1").executor = { isRunning: true, updateTaskAgentConfig };
    const { agentConfig } = daemon.setConnectedAgent("task-1", "a1", { model: "big" });
    expect(updateTaskAgentConfig).toHaveBeenCalledWith(agentConfig);
    expect(daemon.logEvent.mock.calls.at(-1)[2]).not.toHaveProperty("enteredConnectedAgent");
  });

  it("ends the agent's program when the session leaves for a model or another agent", () => {
    const leave = (pick: (daemon: Any) => unknown) => {
      const { daemon, rows } = createDaemonLike({
        id: "task-1",
        agentConfig: { externalRuntime: runtime },
      } as Any);
      // Its executor may be gone already; the program waits for a while on its own.
      daemon.activeTasks.clear();
      const stop = vi.fn(async () => {});
      keepConnection("task-1", { stop } as Any);
      pick(daemon);
      expect(stop).toHaveBeenCalledOnce();
      return { daemon, config: rows.get("task-1")?.agentConfig };
    };
    expect(leave((daemon) => daemon.setConnectedAgent("task-1", "a2", {})).config).toEqual({
      externalRuntime: { ...runtime, agentId: "a2" },
    });
    const { daemon, config } = leave((daemon) =>
      daemon.setTaskModelSelection("task-1", { providerType: "openai", modelKey: "gpt-test" }),
    );
    expect(config).toEqual({ providerType: "openai", modelKey: "gpt-test", modelPinned: true });
    expect(daemon.logEvent.mock.calls.at(-1)[2]).toMatchObject({ leftExternalRuntime: true });
  });

  it("refuses an agent that can't be used, and sessions it can't run", () => {
    const refused = (task: object, text: string, agentId = "a1") => {
      const { daemon, rows } = createDaemonLike({ id: "task-1", agentConfig: {}, ...task } as Any);
      const before = rows.get("task-1");
      expect(() => daemon.setConnectedAgent("task-1", agentId, {})).toThrow(text);
      expect(rows.get("task-1")).toBe(before);
      expect(daemon.activeTasks.has("task-1")).toBe(true);
    };
    refused({}, "no longer in", "gone");
    refused({}, "turned off", "off");
    refused({ parentTaskId: "parent" }, "another agent");
    refused({ source: "side_chat" }, "Start a new one");
    refused({ agentConfig: { externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG } }, "Start a new one");
    refused({ agentConfig: { botConversation: true } }, "a bot");
    refused({ agentConfig: { readOnlyExecution: true } }, "read-only");
  });
});

describe("AgentDaemon.setTaskModelSelection", () => {
  it("keeps a requested reasoning effort with this conversation and drops the previous model context window", () => {
    const { daemon } = createDaemonLike({
      id: "task-1",
      agentConfig: { modelOptions: { reasoningEffort: "low", contextWindow: 65_536 } },
    } as Task);
    const updated = daemon.setTaskModelSelection("task-1", {
      providerType: "openai",
      modelKey: "fixture",
      reasoningEffort: "high",
    });
    expect(updated.agentConfig?.modelOptions).toEqual({ reasoningEffort: "high" });
  });
  it("pins the model on the task only and keeps the rest of its config", () => {
    const { daemon, rows } = createDaemonLike({
      id: "task-1",
      title: "Chat with Ember",
      prompt: "hi",
      status: "completed",
      workspaceId: "ws",
      createdAt: 1,
      updatedAt: 1,
      agentConfig: {
        botConversation: true,
        modelKey: "stale-model",
        llmProfile: "strong",
        llmProfileForced: true,
        modelOptions: { reasoningEffort: "low", contextWindow: 65_536 },
      },
    } as Any);

    const updated = daemon.setTaskModelSelection("task-1", {
      providerType: "anthropic",
      modelKey: "opus-4-5",
    });

    expect(updated.agentConfig).toEqual({
      botConversation: true,
      providerType: "anthropic",
      modelKey: "opus-4-5",
      modelPinned: true,
      llmProfile: "strong",
    });
    expect(rows.get("task-1")?.agentConfig?.modelPinned).toBe(true);
    expect(daemon.activeTasks.get("task-1").lastAccessed).toBeGreaterThan(0);
    expect(daemon.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({ providerType: "anthropic", modelKey: "opus-4-5" }),
    );
  });

  it("rejects an unknown task", () => {
    const { daemon } = createDaemonLike({ id: "task-1", agentConfig: {} } as Any);
    expect(() =>
      daemon.setTaskModelSelection("missing", { providerType: "openai", modelKey: "gpt-4o" }),
    ).toThrow("Task missing not found");
  });
});
