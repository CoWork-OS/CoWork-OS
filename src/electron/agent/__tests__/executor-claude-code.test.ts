import os from "os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import type { AgentConfig } from "../../../shared/types";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { ClaudeCodeRunner } from "../claude-code/runner";
import { ClaudeCodeSettingsManager } from "../claude-code/settings";
import { PLAN_MODE, type InteractionModeSelection } from "../../../shared/interaction-mode";
import { resolveInteractionMode } from "../strategy/interaction-mode";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

describe("a task that runs in the person's Claude Code", () => {
  let prompt: ReturnType<typeof vi.spyOn>;
  let nextId = 0;

  function create(more: AgentConfig = {}, sandbox = "danger-full-access") {
    nextId += 1;
    const task = {
      id: `claude-task-${nextId}`,
      prompt: "First",
      rawPrompt: "First",
      status: "completed",
      agentConfig: { externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG }, ...more },
    };
    const executor = Object.create(TaskExecutor.prototype) as Any;
    Object.assign(executor, {
      task,
      workspace: {
        id: "ws",
        path: os.tmpdir(),
        permissions: {
          read: true,
          write: true,
          delete: true,
          shell: true,
          network: true,
          accessSandboxMode: sandbox,
          accessNetworkMode: "enabled",
        },
      },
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
    vi.spyOn(ClaudeCodeSettingsManager, "isEnabled").mockReturnValue(true);
    prompt = vi
      .spyOn(ClaudeCodeRunner.prototype, "prompt")
      .mockResolvedValue({ assistantText: "Done", stopReason: "end_turn" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("continues its own conversation after a restart, only when the person resumes it", async () => {
    const executor = create();
    executor.daemon.takeMessagesAtRestart = vi.fn(async () => ({
      interrupted: { message: "Make it blue" },
      waiting: [],
    }));
    const saved = vi.spyOn(ClaudeCodeRunner.prototype, "hasConversation").mockReturnValue(true);
    await expect(executor.continueClaudeCodeTurn()).rejects.toThrow("press Resume");
    expect(prompt).not.toHaveBeenCalled();

    claudeCodeTurnPermits.permitResume(executor.task.id);
    await executor.continueClaudeCodeTurn();
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt.mock.calls[0][0]).toMatch(/Continue from where you left off[\s\S]*Make it blue$/);
    expect(executor.emitEvent.mock.calls.map(([type]: [string]) => type)).not.toContain(
      "user_message",
    );
    await expect(executor.continueClaudeCodeTurn()).rejects.toThrow("press Resume");

    // Closed before a conversation began: the request itself is sent.
    saved.mockReturnValue(false);
    claudeCodeTurnPermits.permitResume(executor.task.id);
    await executor.continueClaudeCodeTurn();
    expect(prompt.mock.calls[1][0]).toBe("Make it blue");
  });

  it("lets the messages that were still waiting follow under the same Resume", async () => {
    const executor = create();
    const { id } = executor.task;
    executor.daemon.takeMessagesAtRestart = vi.fn(async () => ({
      interrupted: { message: "Add a scene", messageId: "m1" },
      waiting: [{ message: "Add music", messageId: "m2" }],
    }));
    vi.spyOn(ClaudeCodeRunner.prototype, "hasConversation").mockReturnValue(true);
    await expect(executor.continueClaudeCodeTurn()).rejects.toThrow("press Resume");
    expect(claudeCodeTurnPermits.hasMessage(id, "Add music", "m2")).toBe(false);
    claudeCodeTurnPermits.permitResume(id);
    await executor.continueClaudeCodeTurn();
    expect(prompt.mock.calls[0][0]).toMatch(/Add a scene$/);
    expect(claudeCodeTurnPermits.hasMessage(id, "Add a scene", "m1")).toBe(false);
    expect(claudeCodeTurnPermits.takeMessage(id, "Add music", "m2")).toBe(true);
  });

  describe("sending a waiting message now", () => {
    const setUp = (more: object = {}) => {
      const executor = create();
      const item = { message: "How long?", messageId: "m1", deliveryMode: "follow_up", ...more };
      const queue = [item] as Any[];
      const consumed: string[] = [];
      const runtime = {
        state: { queues: { pendingFollowUps: queue } },
        changesInteractionMode: () => false,
        markFollowUpMessageConsumed: (id: string) => consumed.push(id),
        removeFollowUpAtTurnBoundary: (id: string) => {
          queue.splice(0, queue.length, ...queue.filter((entry) => entry.messageId !== id));
        },
        saveSnapshot: vi.fn(),
      };
      Object.defineProperty(executor, "isRunning", { value: true, writable: true });
      executor.sendingNow = new Set();
      executor.steeringNext = new Set();
      executor.steeringChain = Promise.resolve();
      executor.getSessionRuntime = () => runtime;
      executor.daemon.markQueuedUserFollowUpRead = vi.fn(async () => {});
      executor.getAcpxRuntimeRunner();
      const add = vi.spyOn(ClaudeCodeRunner.prototype, "addMessage").mockReturnValue(true);
      return { executor, queue, consumed, add, permits: claudeCodeTurnPermits };
    };

    it("offers a native step only for the same running mode with a local pending message", () => {
      const { executor, queue } = setUp({ waitForTurn: true });
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      executor.task.agentConfig = {};
      expect(executor.queuedMessageState("m1")).toBe("can_steer");
      executor.getSessionRuntime().changesInteractionMode = (pending: { anotherMode?: boolean }) =>
        !!pending.anotherMode;
      queue.unshift({ anotherMode: true });
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      queue.shift();
      queue[0].surfaceOrigin = { channel: "x" };
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      delete queue[0].surfaceOrigin;
      queue[0].waitForTurn = false;
      expect(executor.queuedMessageState("m1")).toBe("steering");
      executor.isRunning = false;
      expect(executor.queuedMessageState("m1")).toBe("waiting");
    });

    it("takes it out of the queue only once it was read", async () => {
      const { executor, queue, consumed, add, permits } = setUp();
      const { id } = executor.task;
      permits.permitMessage(id, "How long?", "m1");
      expect(executor.queuedMessageState("m1")).toBe("can_send");
      await executor.sendQueuedMessageNow("m1", "How long?");
      await executor.sendQueuedMessageNow("m1", "How long?");
      expect(add).toHaveBeenCalledOnce();
      expect(executor.queuedMessageState("m1")).toBe("sending");
      expect(queue).toHaveLength(1);

      // The turn ended first: it waits again, and may still start a turn.
      add.mock.calls[0][2](false);
      expect(executor.queuedMessageState("m1")).toBe("can_send");
      expect(consumed).toEqual([]);

      await executor.sendQueuedMessageNow("m1");
      add.mock.calls[1][2](true);
      expect(queue).toEqual([]);
      expect(consumed).toEqual(["m1"]);
      expect(executor.daemon.markQueuedUserFollowUpRead).toHaveBeenCalledWith(id, "m1");
      expect(permits.hasMessage(id, "How long?", "m1")).toBe(false);
    });

    it("refuses a replacement during dispatch without consuming its permit or the queue", async () => {
      const { executor, queue, consumed, add, permits } = setUp();
      const { id } = executor.task;
      permits.permitMessage(id, "How long?", "m1");
      const request = executor.sendQueuedMessageNow("m1", "How long?");
      queue[0].message = "A later edit";
      await expect(request).rejects.toThrow(/changed/);
      expect(add).not.toHaveBeenCalled();
      expect(consumed).toEqual([]);
      expect(queue[0].message).toBe("A later edit");
      expect(permits.hasMessage(id, "How long?", "m1")).toBe(true);
      expect(executor.queuedMessageState("m1")).not.toBe("sending");
    });

    it("tells a running turn something that starts nothing when nobody read it", async () => {
      const { executor, queue, add } = setUp();
      // It works, so a note for a turn that only waits is not for it.
      expect(executor.tellOutsideTurn("A message waits.", true)).toBeNull();
      expect(add).not.toHaveBeenCalled();
      const told = executor.tellOutsideTurn("Stop after this step.");
      expect(add).toHaveBeenCalledExactlyOnceWith(
        "Stop after this step.",
        [],
        expect.any(Function),
      );
      add.mock.calls[0][2](false);
      await expect(told).resolves.toBe(false);
      expect(queue.map(({ messageId }) => messageId)).toEqual(["m1"]);

      add.mockReturnValue(false);
      expect(executor.tellOutsideTurn("Too late")).toBeNull();
      add.mockClear();
      executor.isRunning = false;
      expect(executor.tellOutsideTurn("No turn")).toBeNull();
      expect(add).not.toHaveBeenCalled();
    });

    it("steers with it by itself, once the turn takes messages", async () => {
      const { executor, queue, add, permits } = setUp();
      queue.push({ message: "And why?", messageId: "m2", deliveryMode: "follow_up" });
      permits.permitMessage(executor.task.id, "How long?", "m1");
      permits.permitMessage(executor.task.id, "And why?", "m2");
      add.mockReturnValue(false);
      executor.steerOutsideTurn("m1");
      executor.steerOutsideTurn("m2");
      await executor.steeringChain;
      expect(executor.queuedMessageState("m1")).toBe("sending");

      // The program has started.
      add.mockReset().mockReturnValue(true);
      executor.sendSteeringMessages();
      await executor.steeringChain;
      expect(add.mock.calls.map(([text]) => text)).toEqual(["How long?", "And why?"]);
    });

    it("keeps it for the next turn when only the wording made this one plan", async () => {
      const { executor, queue, add, permits } = setUp();
      const { task } = executor;
      permits.permitMessage(task.id, "How long?", "m1");
      const inMode = (selection: InteractionModeSelection, text: string) => {
        task.agentConfig = resolveInteractionMode(task.agentConfig, selection, text);
      };
      inMode({ mode: "smart" }, "Just explain how this works.");
      expect(executor.queuedMessageState("m1")).toBe("waiting");
      executor.steerOutsideTurn("m1");
      await expect(executor.sendQueuedMessageNow("m1")).rejects.toThrow("stays in the queue");
      expect(add).not.toHaveBeenCalled();
      expect(queue).toHaveLength(1);
      // In Plan it changes the plan, and in a turn that works it joins the work.
      inMode(PLAN_MODE, "Plan it");
      expect(executor.queuedMessageState("m1")).toBe("can_send");
      inMode({ mode: "smart" }, "Fix it");
      expect(executor.queuedMessageState("m1")).toBe("can_send");
    });

    it("does not steer with a message from someone else", async () => {
      const { executor, add } = setUp();
      executor.steerOutsideTurn("m1");
      await executor.steeringChain;
      expect(add).not.toHaveBeenCalled();
      expect(executor.queuedMessageState("m1")).toBe("waiting");
    });

    it("refuses a message that the person did not send in this window", async () => {
      for (const more of [{}, { messageSource: "agent" }, { surfaceOrigin: { channel: "x" } }]) {
        const { executor, add, permits } = setUp(more);
        if (Object.keys(more).length > 0) permits.permitMessage(executor.task.id, "How long?");
        await expect(executor.sendQueuedMessageNow("m1")).rejects.toThrow("stays in the queue");
        expect(add).not.toHaveBeenCalled();
      }
    });

    it("leaves it waiting when the turn takes nothing more", async () => {
      const { executor, queue, add, permits } = setUp();
      permits.permitMessage(executor.task.id, "How long?", "m1");
      add.mockReturnValue(false);
      await expect(executor.sendQueuedMessageNow("m1")).rejects.toThrow("stays in the queue");
      expect(executor.queuedMessageState("m1")).toBe("can_send");
      expect(queue).toHaveLength(1);
    });
  });

  it("uses the direct runner, once for each start by the person", async () => {
    const executor = create();
    await expect(executor.executeWithAcpxRuntime("First")).rejects.toThrow("you send yourself");
    claudeCodeTurnPermits.permitTask(executor.task.id);
    await executor.executeWithAcpxRuntime("First");
    expect(prompt).toHaveBeenCalledExactlyOnceWith("First", []);
    expect(executor.acpxRuntimeRunner).toBeInstanceOf(ClaudeCodeRunner);
    expect(executor.emitEvent).toHaveBeenCalledWith("executing", {
      message: "Delegating task to Claude Code",
    });
    await expect(executor.executeWithAcpxRuntime("First")).rejects.toThrow("you send yourself");
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("needs no provider and never sends the conversation to one", async () => {
    const createProvider = vi.spyOn(LLMProviderFactory, "createProvider");
    const executor = create();
    executor.modelSelectionConfig = () => undefined;
    executor.applyResolvedProviderSelection({
      providerType: "openai",
      modelId: "m",
      modelKey: "m",
    });
    expect(createProvider).not.toHaveBeenCalled();
    await expect(executor.provider.createMessage({})).rejects.toThrow("runs in Claude Code");
    expect(executor.providerConnection.key).toBeUndefined();
  });

  it("refuses a profile it can't keep to, on every turn", async () => {
    const executor = create({}, "read-only");
    claudeCodeTurnPermits.permitTask(executor.task.id);
    await expect(executor.executeWithAcpxRuntime("First")).rejects.toThrow();
    claudeCodeTurnPermits.permitMessage(executor.task.id, "Next");
    await expect(executor.sendMessageUnlocked("Next")).rejects.toThrow();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("stays off, and on no other model, when the person turned it off", async () => {
    vi.mocked(ClaudeCodeSettingsManager.isEnabled).mockReturnValue(false);
    const executor = create();
    claudeCodeTurnPermits.permitMessage(executor.task.id, "Next");
    await expect(executor.sendMessageUnlocked("Next")).rejects.toThrow("turned off");
    expect(prompt).not.toHaveBeenCalled();
    expect(executor.sendMessageUnified).not.toHaveBeenCalled();
    expect(executor.sendMessageLegacy).not.toHaveBeenCalled();
  });

  it("accepts a queued message from the person and reports each step once, in order", async () => {
    const executor = create();
    claudeCodeTurnPermits.permitMessage(executor.task.id, "Next", "m1");
    const steps: string[] = [];
    prompt.mockImplementation(async () => {
      steps.push("prompt");
      return { assistantText: "Done", stopReason: "end_turn" };
    });
    await executor.sendMessageUnlocked("Next", undefined, undefined, {
      messageId: "m1",
      messageSource: "user",
      onAccepted: () => void steps.push("accepted"),
      onExecutionAccepted: () => void steps.push("running"),
      onProviderDispatchStarted: () => void steps.push("sent"),
      onProviderDispatchCompleted: () => void steps.push("answered"),
    });
    expect(steps).toEqual(["accepted", "running", "sent", "prompt", "answered"]);
  });

  it("takes a crew's message only while the project lets it start agents", async () => {
    const executor = create();
    const { id } = executor.task;
    const wake = (messageId: string, onAccepted = vi.fn()) =>
      executor.sendMessageUnlocked("From @light", undefined, undefined, {
        messageSource: "agent",
        notificationKind: "studio",
        messageId,
        onAccepted,
      });
    await expect(wake("w1")).rejects.toThrow("you send yourself");

    // As the daemon sends it: with a receipt, to a session that has worked before.
    claudeCodeTurnPermits.permitProjectMessage(id, "w1", "film");
    const onAccepted = vi.fn();
    await wake("w1", onAccepted);
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledExactlyOnceWith("From @light", []);

    // Switched off while the next one waited in the queue.
    claudeCodeTurnPermits.permitProjectMessage(id, "w2", "film");
    claudeCodeTurnPermits.revokeProject("film");
    await expect(wake("w2")).rejects.toThrow("you send yourself");
    expect(prompt).toHaveBeenCalledOnce();
  });

  it("refuses messages from other agents, surfaces and callers without a permit", async () => {
    const executor = create();
    const send = (options: Any) =>
      executor.sendMessageUnlocked("Next", undefined, undefined, options);
    claudeCodeTurnPermits.permitMessage(executor.task.id, "Next");
    await expect(send({ messageSource: "agent", onAccepted: vi.fn() })).rejects.toThrow();
    await expect(send({ messageSource: "agent" })).rejects.toThrow("you send yourself");
    await expect(send({ surfaceOrigin: { kind: "html" } })).rejects.toThrow("you send yourself");
    await claudeCodeTurnPermits.takeMessage(executor.task.id, "Next");
    await expect(send({ messageSource: "user" })).rejects.toThrow("you send yourself");
    expect(prompt).not.toHaveBeenCalled();
  });
});
