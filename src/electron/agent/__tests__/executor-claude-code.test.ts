import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import type { AgentConfig } from "../../../shared/types";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { ClaudeCodeRunner } from "../claude-code/runner";
import { ClaudeCodeSettingsManager } from "../claude-code/settings";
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
        path: "/repo",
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

  it("refuses less than Full access, on every turn", async () => {
    const executor = create({}, "workspace-write");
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
