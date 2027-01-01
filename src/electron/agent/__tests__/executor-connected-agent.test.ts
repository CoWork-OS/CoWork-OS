import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig } from "../../../shared/types";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { ConnectedAgentRunner } from "../connected-agents/runner";
import { ConnectedAgentsStore, type SavedAgent } from "../connected-agents/settings";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

const AGENT: SavedAgent = {
  id: "a1",
  program: "opencode",
  name: "Work agent",
  enabled: true,
  variables: {},
  status: { state: "ready", signIn: [] },
  options: [],
  choices: {},
};

describe("a task that runs in an added agent", () => {
  let prompt: ReturnType<typeof vi.spyOn>;
  let nextId = 0;

  function create(more: AgentConfig = {}) {
    nextId += 1;
    const externalRuntime = { kind: "agent", agentId: AGENT.id, name: AGENT.name } as const;
    const task = {
      id: `agent-task-${nextId}`,
      prompt: "First",
      rawPrompt: "First",
      status: "completed",
      agentConfig: { externalRuntime, ...more },
    };
    const executor = Object.create(TaskExecutor.prototype) as Any;
    Object.assign(executor, {
      task,
      workspace: { id: "ws", path: "/repo", permissions: {} },
      daemon: { updateTaskStatus: vi.fn(), getTaskEvents: vi.fn(() => []) },
      getContractPrompt: () => "First",
      emitEvent: vi.fn(),
      isCurrentProviderRun: () => true,
      assertProviderTurnOpen: vi.fn(),
      buildQuotedAssistantContextMessage: (message: string) => message,
      buildMessageProvenanceEventPayload: () => ({}),
      buildIntegrationMentionEventPayload: () => ({}),
      buildUserMessageAttachmentEventPayload: () => ({}),
      buildAttachmentReceiptEventPayload: () => ({}),
      applyAcpPromptResult: vi.fn(),
      finalizeFollowUpFailure: vi.fn(),
      sendMessageUnified: vi.fn(),
      sendMessageLegacy: vi.fn(),
    });
    return executor;
  }

  beforeEach(() => {
    vi.spyOn(ConnectedAgentsStore, "get").mockReturnValue(AGENT);
    prompt = vi
      .spyOn(ConnectedAgentRunner.prototype, "prompt")
      .mockResolvedValue({ assistantText: "Done", stopReason: "end_turn" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("starts only for a task the person created, and tells the runner it is the first turn", async () => {
    const executor = create();
    const admitted = vi.spyOn(ConnectedAgentRunner.prototype, "admitTurn");
    await expect(executor.executeWithAcpxRuntime("First")).rejects.toThrow(
      "Work agent runs only for a task or message you send yourself",
    );
    expect(prompt).not.toHaveBeenCalled();
    claudeCodeTurnPermits.permitTask(executor.task.id);
    await executor.executeWithAcpxRuntime("First");
    expect(prompt).toHaveBeenCalledOnce();
    expect(admitted).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("rebuilds history from the stored receipts even when the session view only has text", () => {
    const executor = create();
    const messages = [
      { type: "assistant_message", payload: { message: "Earlier answer" } },
      { type: "user_message", payload: { message: "Current", deliveryStatus: "accepted" } },
      { type: "user_message", payload: { message: "Next", deliveryStatus: "queued" } },
      { type: "user_message", payload: { message: "Later", deliveryStatus: "queued" } },
    ];
    executor.daemon.getTaskEvents.mockReturnValue(
      messages.map(({ type, payload }) => ({ type, payload: { message: payload.message } })),
    );
    executor.daemon.getAgentReplayEvents = AgentDaemon.prototype.getAgentReplayEvents;
    executor.daemon.eventRepo = { findByTaskIdAndTypes: vi.fn(() => messages) };
    const runner = executor.getAcpxRuntimeRunner();
    expect(runner.input.earlierConversation()).toBe("User: First\n\nAssistant: Earlier answer");
    expect(executor.daemon.eventRepo.findByTaskIdAndTypes).toHaveBeenCalledWith(executor.task.id, [
      "user_message",
      "assistant_message",
    ]);
  });

  it("continues after a restart only when the person resumes it", async () => {
    const executor = create();
    executor.daemon.takeMessagesAtRestart = vi.fn(async () => ({
      interrupted: { message: "Make it blue" },
      waiting: [],
    }));
    vi.spyOn(ConnectedAgentRunner.prototype, "hasConversation").mockReturnValue(true);
    await expect(executor.continueClaudeCodeTurn()).rejects.toThrow("press Resume");
    claudeCodeTurnPermits.permitResume(executor.task.id);
    await executor.continueClaudeCodeTurn();
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt.mock.calls[0][0]).toMatch(/Continue from where you left off[\s\S]*Make it blue$/);
  });

  describe("a message sent while it works", () => {
    const setUp = (program: SavedAgent["program"]) => {
      const executor = create();
      vi.spyOn(ConnectedAgentsStore, "get").mockReturnValue({ ...AGENT, program });
      const queue = [{ message: "Also this", messageId: "m1", deliveryMode: "follow_up" }];
      const runtime = {
        state: { queues: { pendingFollowUps: queue } },
        changesInteractionMode: () => false,
        markFollowUpMessageConsumed: vi.fn(),
        removeFollowUpAtTurnBoundary: () => void queue.pop(),
        saveSnapshot: vi.fn(),
      };
      Object.defineProperty(executor, "isRunning", { value: true, writable: true });
      executor.sendingNow = new Set();
      executor.steeringNext = new Set();
      executor.steeringChain = Promise.resolve();
      executor.getSessionRuntime = () => runtime;
      executor.daemon.markQueuedUserFollowUpRead = vi.fn(async () => {});
      executor.getAcpxRuntimeRunner();
      const add = vi.spyOn(ConnectedAgentRunner.prototype, "addMessage").mockReturnValue(true);
      return { executor, queue, add };
    };

    it("joins the turn of Codex, and leaves the queue once it was read", async () => {
      const { executor, queue, add } = setUp("codex");
      // Only a message the person sent in this window.
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      claudeCodeTurnPermits.permitMessage(executor.task.id, "Also this", "m1");
      executor.steerOutsideTurn("m1");
      await executor.steeringChain;
      expect(add).toHaveBeenCalledExactlyOnceWith("Also this", [], expect.any(Function));
      expect(queue).toHaveLength(1);
      add.mock.calls[0][2](true);
      expect(queue).toEqual([]);
      expect(claudeCodeTurnPermits.hasMessage(executor.task.id, "Also this", "m1")).toBe(false);
    });

    it("waits for the next turn of an agent that takes none", async () => {
      const { executor, queue, add } = setUp("opencode");
      claudeCodeTurnPermits.permitMessage(executor.task.id, "Also this", "m1");
      executor.steerOutsideTurn("m1");
      await executor.steeringChain;
      expect(add).not.toHaveBeenCalled();
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      await expect(executor.sendQueuedMessageNow("m1", "Also this")).rejects.toThrow(
        "Work agent can't take this message right now",
      );
      expect(queue).toHaveLength(1);
      expect(claudeCodeTurnPermits.hasMessage(executor.task.id, "Also this", "m1")).toBe(true);
    });
  });

  it("is named in the interface and never gets a CoWork model", () => {
    const executor = create();
    expect(executor.getExternalRuntimeLabel()).toBe("Work agent");
    expect(executor.isAcpxExternalRuntimeTask()).toBe(true);
    const createProvider = vi.spyOn(LLMProviderFactory, "createProvider");
    executor.modelSelectionConfig = () => undefined;
    executor.applyResolvedProviderSelection({ providerType: "openai", modelId: "gpt-test" });
    expect(createProvider).not.toHaveBeenCalled();
  });

  it("refuses another agent or folder in the same executor", () => {
    const executor = create();
    executor.getAcpxRuntimeRunner();
    executor.task.agentConfig.externalRuntime = { kind: "agent", agentId: "a2" };
    expect(() => executor.getAcpxRuntimeRunner()).toThrow("changed");
  });
});
