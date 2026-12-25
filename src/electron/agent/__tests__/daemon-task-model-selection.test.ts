import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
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

  it("refuses a session that runs in anything else", () => {
    const codex = { ...CLAUDE_CODE_RUNTIME_CONFIG, agent: "codex" };
    for (const agentConfig of [{}, { externalRuntime: codex }]) {
      const { daemon } = createDaemonLike({ id: "task-1", agentConfig } as Any);
      expect(() => daemon.setClaudeCodeOptions("task-1", {})).toThrow("does not run in");
    }
  });
});

describe("AgentDaemon.setTaskModelSelection", () => {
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
