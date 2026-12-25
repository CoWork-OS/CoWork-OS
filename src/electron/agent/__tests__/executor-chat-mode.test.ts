import { describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { LLMRefusalError } from "../llm/provider-error-classifier";
import { flattenSystemBlocks, orderSystemBlocksForStablePrefix } from "../llm/prompt-cache";
import { ANSWER_SURFACE_PROMPT } from "../../../shared/answer-surfaces/prompt";
import { DurableContextService } from "../../memory/DurableContextService";
import type { Task } from "../../../shared/types";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp"),
  },
}));

vi.mock("../custom-skill-loader", () => ({
  getCustomSkillLoader: () => ({
    forWorkspace() {
      return this;
    },
    getEnabledGuidelinesPrompt: () => "",
    rankModelInvocableSkillsForQuery: () => [],
  }),
}));

vi.mock("../../settings/memory-features-manager", () => ({
  MemoryFeaturesManager: {
    loadSettings: vi.fn().mockReturnValue({ contextPackInjectionEnabled: false }),
  },
}));

vi.mock("../../memory/DurableContextService", () => ({
  DurableContextService: {
    recordHistory: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../settings/personality-manager", () => ({
  PersonalityManager: {
    getPersonalityPrompt: vi.fn().mockReturnValue(""),
    getPersonalityPromptById: vi.fn().mockReturnValue(""),
    getIdentityPrompt: vi.fn().mockReturnValue(""),
    getSharedHistoryPrompt: vi.fn().mockReturnValue(""),
  },
}));

describe("TaskExecutor chat mode", () => {
  const createChatResponseExecutor = (prompt: string, conversationMode = "chat") => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "chat-response",
      prompt,
      status: "executing",
      agentConfig: { executionMode: "chat", conversationMode, retainMemory: false },
    };
    executor.workspace = { id: "workspace-1", path: "/tmp/workspace" };
    executor.provider = { type: "openai" };
    executor.conversationHistory = [];
    executor.daemon = {
      updateTaskStatus: vi.fn(),
      updateTask: vi.fn(),
      failTask: vi.fn(),
    };
    executor.getRoleContextPrompt = () => "";
    executor.buildChatOrThinkSystemBlocks = () => [];
    executor.setPromptCacheContext = () => "system";
    executor.buildPromptCacheRequestExtras = () => ({});
    executor.resolveLLMMaxTokens = () => 4096;
    executor.buildUserContent = async (message: string) => message;
    executor.buildExplicitChatMessages = async (message: string) => [
      { role: "user", content: message },
    ];
    executor.callLLMWithRetry = vi.fn(async (fn: Any) => fn(0));
    executor.createMessageWithTimeout = vi.fn();
    executor.runTextTurnKernel = vi.fn();
    executor.emitEvent = vi.fn();
    executor.updateTracking = vi.fn();
    executor.updateConversationHistory = vi.fn();
    executor.saveConversationSnapshot = vi.fn(() => true);
    executor.buildResultSummary = () => executor.lastAssistantText || "";
    executor.repairAnswerSurfaceText = async (text: string) => text;
    executor.generateCompanionFallbackResponse = vi.fn(() => "Hello! Ready to help.");
    executor.finalizeTaskBestEffort = vi.fn();
    executor.finalizeSuccessfulFollowUp = vi.fn();
    executor.failExplicitChatCompaction = vi.fn();
    executor.applyRuntimeTaskProjectionToTask = () => ({});
    executor.getCompletionProjectionFields = () => ({});
    return executor;
  };

  const prepareChatLifecycle = (executor: Any, retryAvailable = false) => {
    executor.daemon.handleTransientTaskFailure = vi.fn(() => retryAvailable);
    executor.getSessionRuntime = () => ({ resetVerificationState: vi.fn() });
    executor.stepStopReasons = new Map();
    executor.taskFailureDomains = new Set();
    executor.maybeFinalizeAsNeedsUserAction = () => false;
    executor.maybeFinalizeAsPartialSuccess = () => false;
    executor.finalizeWithTimeoutRecovery = vi.fn().mockResolvedValue(true);
    executor.capturePlaybookOutcome = vi.fn();
    executor.trackLearning = vi.fn().mockResolvedValue(undefined);
    executor.buildBestKnownOutcomeSnapshot = vi.fn();
    executor.getContentFallback = () => "";
    executor.getBudgetUsage = () => ({});
    executor.emitRunSummary = vi.fn();
    executor.emitTerminalFailureOnce = vi.fn();
    executor.clearQueuedAgentConfigOverride = vi.fn();
    executor.toolRegistry = { cleanup: vi.fn().mockResolvedValue(undefined) };
  };

  const chatWithCompletion = (prompt: string, answer: string) => {
    const executor = createChatResponseExecutor(prompt);
    executor.task.runId = "current-chat-turn";
    executor.task.agentConfig.interactionMode = { mode: "chat" };
    executor.getEffectiveExecutionMode = () => "chat";
    executor.daemon.completeTask = vi.fn().mockResolvedValue(undefined);
    executor.closeAcpxRuntimeSession = vi.fn().mockResolvedValue(undefined);
    executor.stopProgressJournal = vi.fn();
    executor.completeExplicitChatCompaction = vi.fn();
    executor.prepareAnswerCitations = (text: string) => ({ text, sources: [] });
    executor.getContentFallback = () => "The earlier answer should never replace this one.";
    delete executor.finalizeTaskBestEffort;
    delete executor.finalizeSuccessfulFollowUp;
    executor.createMessageWithTimeout.mockResolvedValue({
      stopReason: "end_turn",
      content: [{ type: "text", text: answer }],
    });
    executor.runTextTurnKernel.mockResolvedValue({
      assistantText: answer,
      messages: [{ role: "assistant", content: answer }],
    });
    return executor;
  };

  describe.each(["initial", "follow-up"])("tool-free %s chat delivery", (turn) => {
    const run = async (prompt: string, answer: string) => {
      const executor = chatWithCompletion(
        turn === "initial" ? prompt : "Create previous.pdf",
        answer,
      );
      if (turn === "initial") await executor.handleCompanionPrompt();
      else await executor.respondInChatMode(prompt, "completed");
      expect(executor.daemon.completeTask).toHaveBeenCalledOnce();
      expect(executor.createMessageWithTimeout).toHaveBeenCalledTimes(turn === "initial" ? 1 : 0);
      expect(executor.runTextTurnKernel).toHaveBeenCalledTimes(turn === "follow-up" ? 1 : 0);
      return executor;
    };

    it.each([
      ["Which formats are supported?", "CSV."],
      ["Can this plan create a PDF?", "The plan only supports CSV. PDF is not supported."],
      ["How can I create a PDF?", "You can use Print and select Save as PDF."],
      ["Do not create a PDF. Which formats are available?", "CSV."],
      ["Explain the instruction “Create report.pdf.”", "It asks for a saved PDF."],
      ["Que formatos este plano suporta?", "O plano só permite CSV. PDF não está disponível."],
      ["Hangi biçimler destekleniyor?", "Plan yalnızca CSV'yi destekliyor. PDF desteklenmiyor."],
      ["Write a summary of existing.pdf", "The report covers the May launch."],
    ])("accepts a text response to %s", async (prompt, answer) => {
      const executor = await run(prompt, answer);
      const [, summary, outcome] = executor.daemon.completeTask.mock.calls[0];
      expect(summary).toBe(answer);
      expect(outcome.terminalStatus ?? "ok").toBe("ok");
      expect(outcome.failureClass).toBeUndefined();
    });

    it.each([
      ["Create report.pdf", "The plan only supports CSV. PDF is not supported.", "report.pdf"],
      ["Save that as report.pdf", "Saved.", "report.pdf"],
      ["Create a PDF", "# Export options\n" + "Only CSV is supported. ".repeat(24).trim(), ".pdf"],
      ["Crie um PDF.", "O plano só permite CSV. PDF não está disponível.", ".pdf"],
      ["Bir PDF oluştur.", "Plan yalnızca CSV'yi destekliyor. PDF desteklenmiyor.", ".pdf"],
    ])("keeps the answer and reports missing delivery for %s", async (prompt, answer, target) => {
      const executor = await run(prompt, answer);
      const [, summary, outcome] = executor.daemon.completeTask.mock.calls[0];
      expect(summary).toContain(answer);
      expect(summary).toContain("No file was saved for " + target);
      expect(outcome).toMatchObject({
        expectedRunId: "current-chat-turn",
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      });
      expect(executor.emitEvent).toHaveBeenCalledWith("assistant_message", { message: summary });
    });
  });

  it("uses only the typed follow-up for delivery even with an attached prior request", async () => {
    const executor = chatWithCompletion("Create earlier.pdf", "It requests an export.");
    await executor.respondInChatMode(
      "Create earlier.pdf\n\nExplain that.",
      "completed",
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      "Explain that.",
    );
    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      executor.task.id,
      "It requests an export.",
      expect.objectContaining({ terminalStatus: "ok" }),
    );
  });

  it.each(["blocked", "paused", "interrupted"])(
    "keeps a %s task waiting after a tool-free request for a file",
    async (status) => {
      const executor = chatWithCompletion("Discuss the plan", "I cannot save it here.");
      await executor.respondInChatMode("Create report.pdf", status);
      expect(executor.daemon.completeTask).not.toHaveBeenCalled();
      expect(executor.daemon.updateTaskStatus).toHaveBeenCalledWith(executor.task.id, status);
    },
  );

  it.each([
    ["synthesizer", true, false],
    ["implementer", true, true],
    ["synthesizer", false, true],
  ] as const)("checks delivery for %s with parent=%s", async (role, child, missing) => {
    const prompt = "Create report.pdf\n" + "Context. ".repeat(260);
    const executor = chatWithCompletion(prompt, "The team provided its findings.");
    if (child) executor.task.parentTaskId = "parent";
    executor.task.workerRole = role;
    await executor.handleCompanionPrompt();
    const [, summary, outcome] = executor.daemon.completeTask.mock.calls[0];
    expect(summary.includes("No file was saved")).toBe(missing);
    expect(outcome.terminalStatus ?? "ok").toBe(missing ? "partial_success" : "ok");
  });

  it.each(["chat", "think"])(
    "propagates exhausted initial %s provider failures without completing or inventing an answer",
    async (conversationMode) => {
      const executor = createChatResponseExecutor(
        "Help me plan a relaxed Saturday at home. I have 90 minutes to tidy the kitchen, prepare lunch, and read. Suggest a simple schedule with short breaks.",
        conversationMode,
      );
      const failure = new TypeError("fetch failed");
      executor.createMessageWithTimeout.mockRejectedValue(failure);

      await expect(executor.handleCompanionPrompt()).rejects.toBe(failure);

      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
      expect(executor.updateConversationHistory).not.toHaveBeenCalled();
      expect(executor.generateCompanionFallbackResponse).not.toHaveBeenCalled();
    },
  );

  it("does not mask a provider outage even when the user only greets the assistant", async () => {
    const executor = createChatResponseExecutor("hello");
    executor.createMessageWithTimeout.mockRejectedValue(new TypeError("fetch failed"));

    await expect(executor.handleCompanionPrompt()).rejects.toThrow("fetch failed");

    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
    expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
  });

  it.each(
    ["chat", "think", "synthesis"].flatMap((kind) =>
      ["network", "timeout", "abort"].flatMap((failureKind) =>
        [true, false].map((retryAvailable) => ({ kind, failureKind, retryAvailable })),
      ),
    ),
  )(
    "routes an initial $kind $failureKind through the task lifecycle (retry available=$retryAvailable)",
    async ({ kind, failureKind, retryAvailable }) => {
      const executor = createChatResponseExecutor(
        kind === "synthesis"
          ? "Synthesize the findings. ".repeat(100)
          : "Plan a relaxed Saturday at home",
        kind === "think" ? "think" : "chat",
      );
      if (kind === "synthesis") executor.task.parentTaskId = "parent-1";
      const failure =
        failureKind === "network"
          ? new TypeError("fetch failed")
          : failureKind === "timeout"
            ? new Error("Provider response timed out after 120000ms")
            : Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
      executor.createMessageWithTimeout.mockRejectedValue(failure);
      executor.runTextTurnKernel.mockRejectedValue(failure);
      prepareChatLifecycle(executor, retryAvailable);

      await executor.executeUnlocked();

      if (failureKind === "abort") {
        expect(executor.daemon.handleTransientTaskFailure).not.toHaveBeenCalled();
      } else {
        expect(executor.daemon.handleTransientTaskFailure).toHaveBeenCalledWith(
          "chat-response",
          failure.message,
          undefined,
          "chat-response",
        );
      }
      expect(executor.finalizeWithTimeoutRecovery).not.toHaveBeenCalled();
      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.emitEvent).not.toHaveBeenCalledWith("task_completed", expect.anything());
      expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
      expect(executor.daemon.updateTask).not.toHaveBeenCalled();
      if (retryAvailable && failureKind !== "abort") {
        expect(executor.daemon.failTask).not.toHaveBeenCalled();
        expect(executor.emitTerminalFailureOnce).not.toHaveBeenCalled();
      } else {
        expect(executor.daemon.failTask).toHaveBeenCalledWith(
          "chat-response",
          failure.message,
          expect.objectContaining({
            expectedRunId: "chat-response",
            failureClass: expect.any(String),
          }),
        );
        expect(executor.emitTerminalFailureOnce).toHaveBeenCalledWith(
          expect.objectContaining({ message: failure.message }),
        );
      }
    },
  );

  it.each(["user", "system", "shutdown", "timeout"])(
    "leaves %s cancellation of an initial chat turn to the daemon",
    async (cancelReason) => {
      const executor = createChatResponseExecutor("Plan my afternoon");
      prepareChatLifecycle(executor);
      executor.createMessageWithTimeout.mockImplementation(async () => {
        executor.cancelled = true;
        executor.cancelReason = cancelReason;
        throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
      });

      await executor.executeUnlocked();

      expect(executor.daemon.updateTask).not.toHaveBeenCalled();
      expect(executor.daemon.handleTransientTaskFailure).not.toHaveBeenCalled();
      expect(executor.finalizeWithTimeoutRecovery).not.toHaveBeenCalled();
      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.emitTerminalFailureOnce).not.toHaveBeenCalled();
    },
  );

  it("leaves a winning cancellation in charge when claiming the failure loses", async () => {
    const executor = createChatResponseExecutor("Summarize in a single sentence.");
    prepareChatLifecycle(executor);
    executor.daemon.failTask.mockReturnValue(false);
    executor.createMessageWithTimeout.mockRejectedValue(new Error("network error"));
    await executor.executeUnlocked();
    expect(executor.daemon.failTask).toHaveBeenCalledOnce();
    expect(executor.emitTerminalFailureOnce).not.toHaveBeenCalled();
    expect(executor.emitRunSummary).not.toHaveBeenCalled();
    expect(executor.capturePlaybookOutcome).not.toHaveBeenCalled();
  });

  it("fails a synthesis with missing member output through the actual task lifecycle", async () => {
    const executor = createChatResponseExecutor(
      `TEAM WORK ITEM STATUS:\n- [DONE] Prepare the results\n${"Instructions. ".repeat(200)}`,
    );
    executor.task.parentTaskId = "parent-1";
    prepareChatLifecycle(executor, true);

    await executor.executeUnlocked();

    expect(executor.runTextTurnKernel).not.toHaveBeenCalled();
    expect(executor.finalizeWithTimeoutRecovery).not.toHaveBeenCalled();
    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
    expect(executor.daemon.handleTransientTaskFailure).not.toHaveBeenCalled();
    expect(executor.daemon.failTask).toHaveBeenCalledWith(
      "chat-response",
      expect.stringContaining("did not produce any analyses"),
      expect.objectContaining({ expectedRunId: "chat-response", failureClass: expect.any(String) }),
    );
  });

  it.each(["chat", "think"])(
    "rejects an empty initial %s answer to a substantive request",
    async (conversationMode) => {
      const executor = createChatResponseExecutor(
        "Suggest a simple lunch recipe",
        conversationMode,
      );
      executor.createMessageWithTimeout.mockResolvedValue({ content: [], stopReason: "end_turn" });

      await expect(executor.handleCompanionPrompt()).rejects.toThrow("empty response");

      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
    },
  );

  it("retains a courtesy reply for an empty successful social turn", async () => {
    const executor = createChatResponseExecutor("hello");
    executor.createMessageWithTimeout.mockResolvedValue({ content: [], stopReason: "end_turn" });

    await executor.handleCompanionPrompt();

    expect(executor.emitEvent).toHaveBeenCalledWith("assistant_message", {
      message: "Hello! Ready to help.",
    });
    expect(executor.finalizeTaskBestEffort).toHaveBeenCalledWith("Hello! Ready to help.");
  });

  it.each(["chat", "think"])(
    "marks a failed %s follow-up as failed with retry guidance",
    async (conversationMode) => {
      const executor = createChatResponseExecutor("Plan my afternoon", conversationMode);
      executor.runTextTurnKernel.mockRejectedValue(new TypeError("fetch failed"));
      const dispatchCompleted = vi.fn();

      await executor.respondInChatMode(
        "Give me a 90-minute schedule",
        "completed",
        undefined,
        undefined,
        dispatchCompleted,
      );

      expect(executor.daemon.failTask).toHaveBeenCalledWith(
        "chat-response",
        "fetch failed",
        expect.anything(),
      );
      expect(executor.task.status).toBe("failed");
      expect(executor.emitEvent).toHaveBeenCalledWith(
        "follow_up_failed",
        expect.objectContaining({
          error: "fetch failed",
          userMessage: expect.stringContaining("Please retry"),
        }),
      );
      expect(executor.emitEvent).not.toHaveBeenCalledWith("follow_up_completed", expect.anything());
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
      expect(executor.generateCompanionFallbackResponse).not.toHaveBeenCalled();
      expect(dispatchCompleted).toHaveBeenCalledOnce();
    },
  );

  it("marks an empty substantive follow-up as failed instead of emitting a greeting", async () => {
    const executor = createChatResponseExecutor("Plan my afternoon");
    executor.runTextTurnKernel.mockImplementation(async ({ emptyFallback, messages }: Any) => ({
      assistantText: emptyFallback,
      messages,
    }));

    await executor.respondInChatMode("Give me a 90-minute schedule", "completed");

    expect(executor.task.status).toBe("failed");
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "follow_up_failed",
      expect.objectContaining({
        error: expect.stringContaining("empty response"),
      }),
    );
    expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
    expect(executor.generateCompanionFallbackResponse).not.toHaveBeenCalled();
  });

  it.each([
    ["initial", "reject"],
    ["initial", "resolve"],
    ["follow-up", "reject"],
    ["follow-up", "resolve"],
    ["synthesis", "reject"],
    ["synthesis", "resolve"],
  ])(
    "preserves cancellation when a pending %s provider call later settles with %s",
    async (kind, outcome) => {
      const executor = createChatResponseExecutor("Plan my afternoon");
      let providerStarted!: () => void;
      let resolveProvider!: (value: Any) => void;
      let rejectProvider!: (error: Error) => void;
      const started = new Promise<void>((resolve) => {
        providerStarted = resolve;
      });
      const pending = new Promise<Any>((resolve, reject) => {
        resolveProvider = resolve;
        rejectProvider = reject;
      });
      const providerCall = () => {
        providerStarted();
        return pending;
      };
      executor.createMessageWithTimeout.mockImplementation(providerCall);
      executor.runTextTurnKernel.mockImplementation(providerCall);
      const turn =
        kind === "initial"
          ? executor.handleCompanionPrompt()
          : kind === "synthesis"
            ? executor.handleSubAgentChatMode("Synthesize the findings")
            : executor.respondInChatMode("Give me a schedule", "completed");
      await started;
      executor.cancelled = true;
      executor.task.status = "cancelled";
      if (outcome === "reject") {
        rejectProvider(Object.assign(new Error("Request cancelled"), { name: "AbortError" }));
      } else {
        resolveProvider({
          content: [{ type: "text", text: "Late answer" }],
          assistantText: "Late answer",
          messages: [],
          stopReason: "end_turn",
        });
      }
      if (kind === "follow-up") await turn;
      else await expect(turn).rejects.toThrow("Request cancelled");

      expect(executor.task.status).toBe("cancelled");
      expect(executor.daemon.failTask).not.toHaveBeenCalled();
      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
      expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
      expect(executor.emitEvent).not.toHaveBeenCalledWith("follow_up_failed", expect.anything());
      expect(executor.emitEvent).not.toHaveBeenCalledWith("follow_up_completed", expect.anything());
    },
  );

  it("preserves a persisted approval blocker when a chat follow-up fails", async () => {
    const executor = createChatResponseExecutor("Plan my afternoon");
    const blockedTask = {
      ...executor.task,
      status: "blocked",
      terminalStatus: "awaiting_approval",
    };
    executor.daemon.getTask = vi.fn(() => blockedTask);
    executor.runTextTurnKernel.mockRejectedValue(new Error("Approval is required"));

    await executor.respondInChatMode("Give me a schedule", "completed");

    expect(executor.daemon.failTask).not.toHaveBeenCalled();
    expect(executor.finalizeSuccessfulFollowUp).not.toHaveBeenCalled();
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "follow_up_failed",
      expect.objectContaining({
        error: "Approval is required",
      }),
    );
  });

  it.each(["partial_success", "failed", "awaiting_approval"])(
    "does not leave a failed follow-up executing because of stale %s terminal metadata",
    async (terminalStatus) => {
      const executor = createChatResponseExecutor("Plan my afternoon");
      executor.daemon.getTask = vi.fn(() => ({
        ...executor.task,
        status: "executing",
        terminalStatus,
      }));
      executor.runTextTurnKernel.mockRejectedValue(new TypeError("fetch failed"));

      await executor.respondInChatMode("Give me a schedule", "completed");

      expect(executor.task.status).toBe("failed");
      expect(executor.daemon.failTask).toHaveBeenCalledWith(
        "chat-response",
        "fetch failed",
        expect.anything(),
      );
    },
  );

  it("keeps initial and follow-up reminders outside the stable chat policy", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { agentConfig: {} };
    executor.workspace = { path: "/tmp/chat-cache" };
    executor.shouldOfferAnswerSurfaces = () => false;
    const blocks = (reminder: string) =>
      executor.buildChatOrThinkSystemBlocks(false, {
        identityPrompt: "Identity",
        roleContext: "Role",
        profileContext: "Profile",
        personalityPrompt: "Personality",
        extraChatRules: [reminder],
      });
    const initial = blocks("Initial turn reminder");
    const followUp = blocks("Follow-up reminder");
    expect(initial.filter((block: Any) => block.scope === "session")).toEqual(
      followUp.filter((block: Any) => block.scope === "session"),
    );
    expect(initial.find((block: Any) => block.stableKey === "chat_turn_rules")).toMatchObject({
      scope: "turn",
      cacheable: false,
      text: "Initial turn reminder",
    });
    expect(followUp.find((block: Any) => block.stableKey === "chat_turn_rules").text).toBe(
      "Follow-up reminder",
    );
  });

  describe("Ask prompt order (#1205)", () => {
    const base = {
      identityPrompt: "Identity",
      roleContext: "Role",
      profileContext: "Profile",
      personalityPrompt: "Personality",
      sharedHistory: "SHARED HISTORY:\n- You have completed 25 tasks together",
      relevantMemory: "<cowork_relevant_memory>\nLikes tea\n</cowork_relevant_memory>",
      extraChatRules: ["Turn reminder"],
    };
    const render = (path: string, overrides: Partial<typeof base> = {}) => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = { agentConfig: {} };
      executor.workspace = { path };
      executor.shouldOfferAnswerSurfaces = () => true;
      const blocks = orderSystemBlocksForStablePrefix(
        executor.buildChatOrThinkSystemBlocks(false, { ...base, ...overrides }),
      );
      return {
        text: flattenSystemBlocks(blocks),
        stable: flattenSystemBlocks(blocks.filter((block) => block.scope === "session")),
      };
    };
    const original = render("/tmp/chat-one");

    it.each([
      ["workspace path", render("/tmp/chat-two"), "/tmp/chat-one", "/tmp/chat-two"],
      [
        "shared history",
        render("/tmp/chat-one", {
          sharedHistory: "SHARED HISTORY:\n- You have completed 26 tasks together",
        }),
        "25 tasks",
        "26 tasks",
      ],
      [
        "recalled memory",
        render("/tmp/chat-one", { relevantMemory: "Likes coffee" }),
        "Likes tea",
        "Likes coffee",
      ],
    ])("keeps every fixed instruction in the shared prefix when the %s changes", (...args) => {
      const [, changed, before, after] = args;
      expect(changed.stable).toBe(original.stable);
      expect(changed.text.startsWith(original.stable)).toBe(true);
      expect(original.text.split(before)).toHaveLength(2);
      expect(changed.text.split(after)).toHaveLength(2);
      expect(changed.text).not.toContain(before);
      for (const fixed of [ANSWER_SURFACE_PROMPT, "Personality", "Response rules:"]) {
        expect(original.stable).toContain(fixed);
      }
    });

    it("shares the answer instructions between chats with a different role or profile", () => {
      const other = render("/tmp/chat-one", { roleContext: "Other", profileContext: "New" });
      const end = original.text.indexOf(ANSWER_SURFACE_PROMPT) + ANSWER_SURFACE_PROMPT.length;
      expect(other.text.slice(0, end)).toBe(original.text.slice(0, end));
    });
  });

  it.each([false, true])(
    "incorporates queued chat before provider execution (snapshot fails=%s)",
    async (fails) => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = {
        id: "queued-chat",
        agentConfig: { executionMode: "chat", retainMemory: false },
      };
      executor.provider = { type: "openai" };
      executor.conversationHistory = [];
      executor.buildUserProfileBlock = () => "";
      executor.getRoleContextPrompt = () => "";
      executor.getEffectiveExecutionMode = () => "chat";
      executor.getEffectiveTaskDomain = () => "general";
      executor.isExplicitChatExecutionMode = () => true;
      executor.buildChatOrThinkSystemBlocks = () => [];
      executor.setPromptCacheContext = () => "system";
      executor.buildExplicitChatMessages = async () => [{ role: "user", content: "Queued chat" }];
      executor.buildUserContent = async (message: string) => [{ type: "text", text: message }];
      executor.appendConversationHistory = (message: Any) =>
        executor.conversationHistory.push(message);
      executor.updateConversationHistory = (messages: Any[]) => {
        executor.conversationHistory = messages;
      };
      executor.resolveLLMMaxTokens = () => 1024;
      executor.emitEvent = vi.fn();
      executor.saveConversationSnapshot = vi.fn(() => true);
      executor.finalizeFollowUpCompletion = vi.fn();
      executor.generateCompanionFallbackResponse = () => "fallback";
      executor.runTextTurnKernel = vi.fn(async () => ({
        assistantText: "Done",
        messages: [
          { role: "user", content: "Queued chat" },
          { role: "assistant", content: "Done" },
        ],
      }));
      const onIncorporated = vi.fn(async () => {
        expect(executor.conversationHistory).toEqual([
          { role: "user", content: [{ type: "text", text: "Queued chat" }] },
        ]);
        expect(executor.runTextTurnKernel).not.toHaveBeenCalled();
        if (fails) throw new Error("snapshot unavailable");
      });
      const onDispatchStarted = vi.fn(async () => {
        expect(onIncorporated).toHaveBeenCalledTimes(1);
        expect(executor.runTextTurnKernel).not.toHaveBeenCalled();
      });
      const turn = executor.respondInChatMode(
        "Queued chat",
        undefined,
        undefined,
        onIncorporated,
        undefined,
        false,
        onDispatchStarted,
      );
      if (fails) {
        await expect(turn).rejects.toThrow("snapshot unavailable");
        expect(executor.runTextTurnKernel).not.toHaveBeenCalled();
        expect(onDispatchStarted).not.toHaveBeenCalled();
        expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
      } else {
        await turn;
        expect(executor.runTextTurnKernel).toHaveBeenCalledTimes(1);
        expect(onDispatchStarted).toHaveBeenCalledTimes(1);
      }
      expect(onIncorporated).toHaveBeenCalledTimes(1);
    },
  );

  it("reuses the recovered chat transcript turn without appending a duplicate provider prompt", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const recoveredTurn = {
      role: "user",
      content: [
        { type: "text", text: "Compare these charts" },
        { type: "image", data: "aGVsbG8=", mimeType: "image/png", originalSizeBytes: 5 },
      ],
    };
    const history = [{ role: "user", content: "Earlier request" }, recoveredTurn];
    executor.task = {
      id: "recovered-chat",
      agentConfig: {
        interactionMode: { mode: "chat" },
        executionMode: "chat",
        conversationMode: "chat",
        retainMemory: false,
      },
    };
    executor.workspace = { id: "workspace-1", path: "/tmp/workspace" };
    executor.provider = { type: "openai" };
    executor.conversationHistory = history;
    executor.getRoleContextPrompt = () => "";
    executor.buildUserProfileBlock = () => "";
    executor.buildChatOrThinkSystemBlocks = () => [];
    executor.setPromptCacheContext = () => "system";
    executor.getEffectiveExecutionMode = () => "chat";
    executor.getEffectiveTaskDomain = () => "general";
    executor.isExplicitChatExecutionMode = () => true;
    executor.explicitChatSummaryBlock = null;
    executor.explicitChatSummaryInputSignature = "";
    executor.explicitChatSummaryCreatedAt = 0;
    executor.explicitChatSummarySourceMessageCount = 0;
    executor.resolveLLMMaxTokens = () => 1024;
    executor.completeExplicitChatCompaction = vi.fn();
    executor.emitEvent = vi.fn();
    executor.saveConversationSnapshot = vi.fn(() => true);
    executor.finalizeSuccessfulFollowUp = vi.fn();
    executor.generateCompanionFallbackResponse = () => "fallback";
    executor.responseLooksLikeUnexecutedToolCall = () => false;
    executor.updateConversationHistory = (messages: Any[]) => {
      executor.conversationHistory = messages;
    };
    const runTextTurnKernel = vi.fn(async ({ messages }: Any) => ({
      assistantText: "The second chart is higher.",
      messages: [...messages, { role: "assistant", content: "The second chart is higher." }],
    }));
    executor.runTextTurnKernel = runTextTurnKernel;
    const incorporated = vi.fn(async () => undefined);

    await (TaskExecutor as Any).prototype.respondInChatMode.call(
      executor,
      "Compare these charts",
      undefined,
      [{ data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 }],
      incorporated,
      undefined,
      true,
    );

    const providerHistory = runTextTurnKernel.mock.calls[0]?.[0].messages as Any[];
    expect(providerHistory.filter((message) => message.role === "user")).toEqual(history);
    expect(providerHistory.at(-1).content).toContainEqual(
      expect.objectContaining({ type: "image", data: "aGVsbG8=", mimeType: "image/png" }),
    );
    expect(incorporated).toHaveBeenCalledTimes(1);
    expect(executor.conversationHistory.filter((message: Any) => message.role === "user")).toEqual(
      history,
    );
  });

  it("shows the provider refusal instead of the canned companion fallback", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "chat-refusal",
      agentConfig: { conversationMode: "chat", retainMemory: false },
    };
    executor.workspace = { id: "workspace-1", path: "/tmp/workspace" };
    executor.provider = { type: "anthropic" };
    executor.conversationHistory = [];
    executor.getRoleContextPrompt = () => "";
    executor.buildUserProfileBlock = () => "";
    executor.buildChatOrThinkSystemBlocks = () => [];
    executor.setPromptCacheContext = () => "system";
    executor.getEffectiveExecutionMode = () => "execute";
    executor.getEffectiveTaskDomain = () => "general";
    executor.isExplicitChatExecutionMode = () => false;
    executor.emitEvent = vi.fn();
    executor.saveConversationSnapshot = vi.fn(() => false);
    executor.finalizeFollowUpFailure = vi.fn();
    executor.daemon = { getTask: vi.fn() };
    executor.generateCompanionFallbackResponse = () => "Hey! How can I help?";
    executor.updateConversationHistory = vi.fn();
    executor.buildUserContent = vi.fn(async (message: string) => message);
    executor.runTextTurnKernel = vi.fn().mockRejectedValue(new LLMRefusalError());

    await (TaskExecutor as Any).prototype.respondInChatMode.call(executor, "Explain this");

    const assistantMessages = executor.emitEvent.mock.calls
      .filter(([type]: [string]) => type === "assistant_message")
      .map(([, payload]: [string, Any]) => String(payload.message));
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]).toMatch(/declined/i);
    expect(assistantMessages[0]).not.toContain("How can I help");
  });

  it.each(["chat", "think"])(
    "gives %s-mode follow-ups an output budget that hidden reasoning cannot exhaust",
    async (conversationMode) => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = {
        id: `chat-budget-${conversationMode}`,
        agentConfig: { conversationMode, retainMemory: false },
      };
      executor.workspace = { id: "workspace-1", path: "/tmp/workspace" };
      executor.provider = { type: "openai" };
      executor.conversationHistory = [];
      executor.getRoleContextPrompt = () => "";
      executor.buildUserProfileBlock = () => "";
      executor.buildChatOrThinkSystemBlocks = () => [];
      executor.setPromptCacheContext = () => "system";
      executor.getEffectiveExecutionMode = () => "execute";
      executor.getEffectiveTaskDomain = () => "general";
      executor.isExplicitChatExecutionMode = () => false;
      executor.emitEvent = vi.fn();
      executor.saveConversationSnapshot = vi.fn(() => false);
      executor.finalizeSuccessfulFollowUp = vi.fn();
      executor.generateCompanionFallbackResponse = () => "fallback";
      executor.responseLooksLikeUnexecutedToolCall = () => false;
      executor.updateConversationHistory = vi.fn();
      executor.buildUserContent = vi.fn(async (message: string) => message);
      const runTextTurnKernel = vi.fn(async ({ messages }: Any) => ({
        assistantText: "reply",
        messages: [...messages, { role: "assistant", content: "reply" }],
      }));
      executor.runTextTurnKernel = runTextTurnKernel;

      await (TaskExecutor as Any).prototype.respondInChatMode.call(executor, "How are you?");

      const turn = runTextTurnKernel.mock.calls[0][0];
      expect(turn.initialMaxTokens).toBeGreaterThanOrEqual(4_096);
      expect(turn.continuationMaxTokens).toBeGreaterThanOrEqual(4_096);
    },
  );

  async function runFollowUpMaxTokensTurn(remainingTurns: number) {
    const outcome: { decision?: Any; messages: Any[]; executor?: Any } = { messages: [] };
    const task = {
      id: "follow-up-max-tokens",
      status: "executing",
      title: "Write the report",
      prompt: "Write the report",
      agentConfig: {
        executionMode: "plan",
        interactionMode: { mode: "smart" },
        retainMemory: false,
      },
    };
    const runtime = {
      setRecoveryRequestActive: vi.fn(),
      runFollowUpLoop: vi.fn(async ({ messages, policy }: Any) => {
        const state = {
          mode: "follow_up",
          iterationCount: 1,
          messages,
          emptyResponseCount: 0,
          continueLoop: true,
        };
        const prepared = await policy.requestResponse(state);
        outcome.decision = await policy.handleResponse(prepared, state);
        outcome.messages = state.messages;
        return { messages: state.messages, iterations: 1, emptyResponseCount: 0 };
      }),
    };
    const executor = Object.create(TaskExecutor.prototype) as Any;
    outcome.executor = executor;
    executor.task = task;
    executor.workspace = {
      id: "workspace-1",
      path: "/tmp/workspace",
      permissions: { read: false, write: false, delete: false, network: false, shell: false },
    };
    executor.provider = { type: "anthropic" };
    executor.conversationHistory = [{ role: "user", content: "Write the report" }];
    executor.daemon = { getTask: vi.fn(() => task), updateTaskStatus: vi.fn() };
    executor.getSessionRuntime = () => runtime;
    executor.refreshProviderIfSettingsChanged = vi.fn();
    executor.ensureProviderFailoverSelectionsContext = vi.fn();
    executor.getPendingSkillParameterCollection = () => null;
    executor.handleGoalSlashFollowUp = () => ({ handled: false });
    executor.isRecoveryIntent = () => false;
    executor.isCapabilityUpgradeIntent = () => false;
    executor.isRedirectIntent = () => false;
    executor.isDebugMode = () => false;
    executor.preflightShellExecutionCheck = () => false;
    executor.isExplicitChatExecutionMode = () => false;
    executor.isKnownContextInformationalFollowUp = () => false;
    executor.getEffectiveExecutionMode = () => "plan";
    executor.getEffectiveTaskDomain = () => "general";
    executor.getEffectiveTaskPathRootPolicy = () => "none";
    executor.getLoopGuardrailForMode = () => ({});
    executor.followUpRequiresCommandExecution = () => false;
    executor.followUpRequiresCanvasAction = () => false;
    executor.loadExecutionPromptMemoryFeatures = () => ({ contextPackInjectionEnabled: false });
    executor.getRoleContextPrompt = () => "";
    executor.getInfraContextPrompt = () => "";
    executor.buildAdaptiveRecoveryTurnGuidance = async () => "";
    executor.buildFollowUpTurnGuidancePrompt = () => "";
    executor.buildIntegrationMentionGuidancePrompt = () => "";
    executor.buildExecutionSystemPrompt = async () => ({
      systemBlocks: [],
      droppedSections: [],
      truncatedSections: [],
      totalTokens: 0,
    });
    executor.setPromptCacheContext = () => "system";
    executor.fileOperationTracker = { getKnowledgeSummary: () => "" };
    executor.toolRegistry = { setCanvasSessionCutoff: vi.fn(), beginTaskProposalTurn: vi.fn() };
    executor.toolCallDeduplicator = { reset: vi.fn() };
    executor.turnSuccessfulToolUsageCounts = new Map();
    executor.emitEvent = vi.fn();
    executor.updateConversationHistory = vi.fn();
    executor.saveConversationSnapshot = vi.fn(() => true);
    executor.finalizeSuccessfulFollowUp = vi.fn();
    executor.getRemainingTurnBudget = () => remainingTurns;
    executor.requestLLMResponseWithAdaptiveBudget = vi.fn(async () => ({
      response: {
        stopReason: "max_tokens",
        content: [
          { type: "text", text: "Writing the report." },
          {
            type: "tool_use",
            id: "t1",
            name: "write_file",
            input: { path: "report.md", content: "partial" },
          },
        ],
      },
      availableTools: [],
      outputBudget: { continuationAllowed: true, truncationClassification: null },
    }));

    await (TaskExecutor as Any).prototype.sendMessageUnified.call(
      executor,
      "Write the report",
      undefined,
      undefined,
      {
        messageContext: { messageSource: "web", messageId: "max-tokens-follow-up" },
        suppressUserMessageEvent: true,
        transcriptAlreadyContainsMessage: true,
      },
    );
    return outcome;
  }

  it("retries a follow-up whose tool call was cut off by max_tokens instead of ending the turn", async () => {
    const { decision, messages } = await runFollowUpMaxTokensTurn(20);

    expect(decision).toMatchObject({ continueLoop: true, repeatIteration: true });
    expect(messages.at(-1).role).toBe("user");
    expect(JSON.stringify(messages.at(-1).content)).toMatch(/discarded/);
  });

  it("shows the cut-off follow-up response when it cannot be retried", async () => {
    const { decision, executor } = await runFollowUpMaxTokensTurn(0);

    expect(decision).toMatchObject({ continueLoop: false });
    const assistantMessages = executor.emitEvent.mock.calls
      .filter(([type]: [string]) => type === "assistant_message")
      .map(([, payload]: [string, Any]) => String(payload.message));
    expect(assistantMessages).toEqual([
      expect.stringMatching(/^Writing the report\.\n\n.*output token limit/s),
    ]);
  });

  it.each([true, false])(
    "records direct follow-up dispatch around the real ordinary provider boundary (snapshot saved=%s)",
    async (snapshotSaved) => {
      const callOrder: string[] = [];
      let receiptStatus: "pending" | "started" | "completed" = "pending";
      const recoveredTurn = { role: "user", content: "Recovered ordinary follow-up" };
      const history: Any[] = [recoveredTurn];
      const task = {
        id: "ordinary-recovery",
        status: "executing",
        title: "Recovery",
        prompt: "Continue the task",
        agentConfig: {
          executionMode: "plan",
          interactionMode: { mode: "smart" },
          retainMemory: false,
        },
      };
      const runtime = {
        setRecoveryRequestActive: vi.fn(),
        runFollowUpLoop: vi.fn(async ({ messages, policy }: Any) => {
          const state = { iterationCount: 1, messages, emptyResponseCount: 0 };
          await policy.requestResponse(state);
          callOrder.push("response-captured");
          state.messages.push({ role: "assistant", content: "Provider answer" });
          return { messages: state.messages, iterations: 1, emptyResponseCount: 0 };
        }),
      };
      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = task;
      executor.workspace = {
        id: "workspace-1",
        path: "/tmp/workspace",
        permissions: { read: false, write: false, delete: false, network: false, shell: false },
      };
      executor.provider = { type: "openai" };
      executor.conversationHistory = history;
      executor.daemon = {
        getTask: vi.fn(() => task),
        updateTaskStatus: vi.fn(),
      };
      executor.getSessionRuntime = () => runtime;
      executor.refreshProviderIfSettingsChanged = vi.fn();
      executor.ensureProviderFailoverSelectionsContext = vi.fn();
      executor.getPendingSkillParameterCollection = () => null;
      executor.handleGoalSlashFollowUp = () => ({ handled: false });
      executor.isRecoveryIntent = () => false;
      executor.isCapabilityUpgradeIntent = () => false;
      executor.isRedirectIntent = () => false;
      executor.isDebugMode = () => false;
      executor.preflightShellExecutionCheck = () => false;
      executor.isExplicitChatExecutionMode = () => false;
      executor.isKnownContextInformationalFollowUp = () => false;
      executor.getEffectiveExecutionMode = () => "plan";
      executor.getEffectiveTaskDomain = () => "general";
      executor.getEffectiveTaskPathRootPolicy = () => "none";
      executor.getLoopGuardrailForMode = () => ({});
      executor.followUpRequiresCommandExecution = () => false;
      executor.followUpRequiresCanvasAction = () => false;
      executor.loadExecutionPromptMemoryFeatures = () => ({ contextPackInjectionEnabled: false });
      executor.getRoleContextPrompt = () => "";
      executor.getInfraContextPrompt = () => "";
      executor.buildAdaptiveRecoveryTurnGuidance = async () => "";
      executor.buildFollowUpTurnGuidancePrompt = () => "";
      executor.buildIntegrationMentionGuidancePrompt = () => "";
      executor.buildExecutionSystemPrompt = async () => ({
        systemBlocks: [],
        droppedSections: [],
        truncatedSections: [],
        totalTokens: 0,
      });
      executor.setPromptCacheContext = () => "system";
      executor.fileOperationTracker = { getKnowledgeSummary: () => "" };
      executor.toolRegistry = { setCanvasSessionCutoff: vi.fn(), beginTaskProposalTurn: vi.fn() };
      executor.toolCallDeduplicator = { reset: vi.fn() };
      executor.turnSuccessfulToolUsageCounts = new Map();
      executor.emitEvent = vi.fn();
      executor.updateConversationHistory = (messages: Any[]) => {
        executor.conversationHistory = messages;
      };
      executor.saveConversationSnapshot = vi.fn(() => {
        callOrder.push("snapshot");
        return snapshotSaved;
      });
      executor.finalizeSuccessfulFollowUp = vi.fn();
      executor.requestLLMResponseWithAdaptiveBudget = vi.fn(async ({ messages }: Any) => {
        expect(receiptStatus).toBe("started");
        expect(messages.filter((message: Any) => message.role === "user")).toEqual([recoveredTurn]);
        callOrder.push("provider-request");
        return { content: [], stopReason: "end_turn" };
      });

      await (TaskExecutor as Any).prototype.sendMessageUnified.call(
        executor,
        "Recovered ordinary follow-up",
        undefined,
        undefined,
        {
          messageContext: { messageSource: "web", messageId: "direct-ordinary" },
          suppressUserMessageEvent: true,
          transcriptAlreadyContainsMessage: true,
          onProviderDispatchStarted: async () => {
            callOrder.push("dispatch-started");
            receiptStatus = "started";
          },
          onProviderDispatchCompleted: async () => {
            callOrder.push("dispatch-completed");
            receiptStatus = "completed";
          },
        },
      );

      expect(executor.requestLLMResponseWithAdaptiveBudget).toHaveBeenCalledTimes(1);
      expect(
        executor.conversationHistory.filter((message: Any) => message.role === "user"),
      ).toEqual([recoveredTurn]);
      expect(callOrder.indexOf("dispatch-started")).toBeLessThan(
        callOrder.indexOf("provider-request"),
      );
      expect(callOrder.indexOf("provider-request")).toBeLessThan(
        callOrder.indexOf("response-captured"),
      );
      expect(callOrder.indexOf("response-captured")).toBeLessThan(callOrder.indexOf("snapshot"));
      if (snapshotSaved) {
        expect(callOrder.indexOf("snapshot")).toBeLessThan(callOrder.indexOf("dispatch-completed"));
        expect(receiptStatus).toBe("completed");
      } else {
        expect(callOrder).not.toContain("dispatch-completed");
        expect(receiptStatus).toBe("started");
      }
      expect(receiptStatus === "pending" || receiptStatus === "started").toBe(!snapshotSaved);
    },
  );

  it.each([false, true])(
    "does not persist temporary overrides when a turn fails=%s",
    async (fails) => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      const stored = {
        agentConfig: { interactionMode: { mode: "smart" }, accessProfileId: "read_only" },
      } as Any;
      const override = { autonomousMode: true, toolRestrictions: ["shell"] };
      executor.task = { id: "temporary", agentConfig: { ...stored.agentConfig, ...override } };
      executor.daemon = {
        getTask: () => stored,
        updateTask: (_id: string, patch: Any) => {
          stored.agentConfig = patch.agentConfig;
        },
      };
      executor.getLifecycleMutex = () => ({ runExclusive: (fn: Any) => fn() });
      executor.isAcpxExternalRuntimeTask = () => false;
      executor.updateTaskAgentConfig = (config: Any) => {
        executor.task.agentConfig = config;
      };
      executor.sendMessageUnified = async () => {
        expect(executor.task.agentConfig).toMatchObject(override);
        if (fails) throw new Error("turn failed");
      };
      const turn = executor.sendMessage("Discuss this", undefined, undefined, {
        interactionMode: { mode: "chat" },
        agentConfigOverride: override,
      });
      if (fails) await expect(turn).rejects.toThrow("turn failed");
      else await turn;
      expect(stored.agentConfig.autonomousMode).toBeUndefined();
      expect(stored.agentConfig.toolRestrictions).toBeUndefined();
      expect(stored.agentConfig.interactionMode).toEqual({ mode: "chat" });
      expect(stored.agentConfig.accessProfileId).toBe("read_only");
      expect(executor.task.agentConfig).toEqual(stored.agentConfig);
    },
  );

  it("skips hashing prior images when a short chat needs no summary", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const toJSON = vi.fn();
    const image = { type: "image", data: "aGVsbG8=", mimeType: "image/png", toJSON };
    executor.conversationHistory = [{ role: "user", content: [image] }];

    const messages = await executor.buildExplicitChatMessages("What color?", "system");
    expect(toJSON).not.toHaveBeenCalled();
    expect(messages[0].content[0]).toBe(image);
    expect(messages).toHaveLength(2);
  });

  it("includes follow-up images in the explicit Chat model messages", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.provider = { type: "openai" };
    executor.conversationHistory = [];
    const messages = await executor.buildExplicitChatMessages("Describe this", "system", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    expect(messages.at(-1).content).toEqual(
      expect.arrayContaining([
        { type: "text", text: "Describe this" },
        expect.objectContaining({ type: "image", data: "aGVsbG8=", mimeType: "image/png" }),
      ]),
    );
  });
  it("applies a follow-up selection before routing and persists it", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "mode-turn", agentConfig: { executionMode: "plan" } };
    executor.isAcpxExternalRuntimeTask = () => false;
    executor.updateTaskAgentConfig = vi.fn((config) => {
      executor.task.agentConfig = config;
    });
    executor.daemon = { updateTask: vi.fn() };
    executor.sendMessageUnified = vi.fn(async () => {
      expect(executor.task.agentConfig.executionMode).toBe("chat");
    });
    await executor.sendMessageUnlocked("Discuss this", undefined, undefined, {
      interactionMode: { mode: "chat" },
    });
    expect(executor.daemon.updateTask).toHaveBeenCalledWith("mode-turn", {
      agentConfig: expect.objectContaining({
        interactionMode: { mode: "chat" },
        executionMode: "chat",
      }),
    });
  });
  it("keeps interactive Chat in Chat even with execution requests and PDF paths", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      agentConfig: {
        interactionMode: { mode: "chat" },
        executionMode: "chat",
        executionModeSource: "user",
        conversationMode: "chat",
      },
    };
    executor.hasUploadedPdfAttachmentContext = () => true;
    expect(executor.shouldUseReadOnlyPdfAttachmentMode()).toBe(false);
    expect(executor.resolveConversationMode("Run npm install")).toBe("chat");
    expect(executor.getEffectiveExecutionMode()).toBe("chat");
  });
  const createInferredChatExecutor = (
    prompt: string,
    agentConfig: Record<string, unknown> = {},
  ) => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-inferred-chat",
      title: prompt,
      prompt,
      userPrompt: prompt,
      rawPrompt: prompt,
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "execute",
        executionModeSource: "strategy",
        conversationMode: "chat",
        taskIntent: "chat",
        ...agentConfig,
      },
    };
    return executor;
  };

  const createExecuteUnlockedRoutingExecutor = (
    prompt: string,
    agentConfig: Record<string, unknown> = {},
  ) => {
    const executor = createInferredChatExecutor(prompt, agentConfig);
    executor.workspace = {
      id: "ws-routing",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = {
      updateTaskStatus: vi.fn(),
      updateTask: vi.fn(),
      getTransientRetryCount: vi.fn().mockReturnValue(0),
    };
    executor.toolRegistry = {
      cleanup: vi.fn().mockResolvedValue(undefined),
    };
    executor.emitEvent = vi.fn();
    executor.handleCompanionPrompt = vi.fn().mockResolvedValue(undefined);
    executor.maybeHandleOnboardingSlashCommand = vi.fn().mockResolvedValue(false);
    executor.maybePrepareInitialGoalSlashCommand = vi.fn().mockResolvedValue(false);
    executor.maybeHandleScheduleSlashCommand = vi.fn().mockResolvedValue(false);
    executor.maybeHandleSkillSlashCommandOrInlineChain = vi.fn().mockResolvedValue(false);
    executor.maybeHandleNaturalLlmWikiPrompt = vi.fn().mockResolvedValue(undefined);
    executor.maybeAutoApplyExplicitSkillInvocation = vi.fn().mockResolvedValue(undefined);
    executor.maybeHandleHighConfidenceSkillRouting = vi.fn().mockResolvedValue(undefined);
    executor.analyzeTask = vi.fn().mockResolvedValue({ complexity: "simple" });
    executor.ensureVerificationOutcomeSets = vi.fn();
    executor.getBudgetConstrainedFailureStepIdSet = vi.fn().mockReturnValue(new Set());
    executor.nonBlockingVerificationFailedStepIds = new Set();
    executor.blockingVerificationFailedStepIds = new Set();
    executor.stepStopReasons = new Map();
    executor.taskFailureDomains = new Set();
    executor.completionVerificationMetadata = null;
    executor.terminalStatus = "ok";
    executor.failureClass = undefined;
    executor.cancelled = false;
    executor.lastUserMessage = prompt;
    executor.cancelReason = undefined;
    return executor;
  };

  it("records executor conversation history into durable context", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "task-durable-history" };
    executor.workspace = {
      id: "ws-durable-history",
      path: "/tmp",
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    vi.mocked(DurableContextService.recordHistory).mockClear();

    (TaskExecutor as Any).prototype.updateConversationHistory.call(executor, [
      { role: "user", content: "Project codename: Lantern Harbor" },
      { role: "assistant", content: [{ type: "text", text: "Rollback phrase: blue anchor" }] },
    ]);

    expect(DurableContextService.recordHistory).toHaveBeenCalledWith({
      workspaceId: "ws-durable-history",
      taskId: "task-durable-history",
      source: "executor_history",
      messages: [
        { role: "user", content: "Project codename: Lantern Harbor" },
        { role: "assistant", content: [{ type: "text", text: "Rollback phrase: blue anchor" }] },
      ],
    });
    expect(executor.conversationHistory).toHaveLength(2);
  });

  it("promotes explicit chat PDF attachment turns to read-only analysis mode", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-chat-pdf",
      title: "PDF chat",
      prompt: [
        "Summarize this PDF",
        "",
        "Attached files (relative to workspace):",
        "- report.pdf (.cowork/uploads/123/report.pdf)",
        "  Extracted content:",
        "    PDF attachment: report.pdf",
        "    Path: .cowork/uploads/123/report.pdf",
      ].join("\n"),
      userPrompt: "Summarize this PDF",
      rawPrompt: "Summarize this PDF",
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "chat",
        executionModeSource: "user",
        conversationMode: "hybrid",
      },
    };

    expect((TaskExecutor as Any).prototype.getEffectiveExecutionMode.call(executor)).toBe(
      "analyze",
    );
    expect((TaskExecutor as Any).prototype.getEffectiveExecutionModeSource.call(executor)).toBe(
      "auto_promote",
    );
    expect((TaskExecutor as Any).prototype.isExplicitChatExecutionMode.call(executor)).toBe(false);
  });

  it("injects live parent status as a turn-scoped sidechat system block", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "side-task",
      source: "side_chat",
      branchLabel: "side-chat",
      agentConfig: {
        conversationMode: "chat",
        executionMode: "chat",
        sideChatTurnContext: "LIVE_PARENT_STATUS\nParent task status: executing",
      },
    };
    executor.workspace = { path: "/tmp" };

    const blocks = (TaskExecutor as Any).prototype.buildChatOrThinkSystemBlocks.call(
      executor,
      false,
      {
        identityPrompt: "",
        roleContext: "",
        profileContext: "",
        personalityPrompt: "",
        extraChatRules: [],
      },
    );

    expect(blocks.some((block: Any) => block.text.includes("LIVE_PARENT_STATUS"))).toBe(true);
    expect(blocks.some((block: Any) => block.text.includes("authoritative for progress"))).toBe(
      true,
    );
  });

  it("returns a single chat response without entering the task pipeline", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const companionPrompt = vi.fn().mockResolvedValue(undefined);
    const schedule = vi.fn().mockResolvedValue(false);
    const skillRouting = vi.fn().mockResolvedValue(false);
    const highConfidenceRouting = vi.fn().mockResolvedValue(false);

    executor.task = {
      id: "task-chat",
      title: "Who are you?",
      prompt: "Who are you?",
      userPrompt: "Who are you?",
      rawPrompt: "Who are you?",
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "chat",
        conversationMode: "hybrid",
      },
    };
    executor.workspace = {
      id: "ws-chat",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = {
      updateTaskStatus: vi.fn(),
      updateTask: vi.fn(),
    };
    executor.toolRegistry = {
      cleanup: vi.fn().mockResolvedValue(undefined),
    };
    executor.emitEvent = vi.fn();
    executor.handleCompanionPrompt = companionPrompt;
    executor.maybeHandleScheduleSlashCommand = schedule;
    executor.maybeHandleSkillSlashCommandOrInlineChain = skillRouting;
    executor.maybeHandleHighConfidenceSkillRouting = highConfidenceRouting;
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("chat");
    executor.ensureVerificationOutcomeSets = vi.fn();
    executor.getBudgetConstrainedFailureStepIdSet = vi.fn().mockReturnValue(new Set());
    executor.nonBlockingVerificationFailedStepIds = new Set();
    executor.blockingVerificationFailedStepIds = new Set();
    executor.stepStopReasons = new Map();
    executor.taskFailureDomains = new Set();
    executor.completionVerificationMetadata = null;
    executor.terminalStatus = "ok";
    executor.failureClass = undefined;
    executor.cancelled = false;
    executor.lastUserMessage = "Who are you?";
    executor.cancelReason = undefined;
    executor.daemon.updateTaskStatus.mockClear();

    await (TaskExecutor as Any).prototype.executeUnlocked.call(executor);

    expect(companionPrompt).toHaveBeenCalledTimes(1);
    expect(schedule).not.toHaveBeenCalled();
    expect(skillRouting).not.toHaveBeenCalled();
    expect(highConfidenceRouting).not.toHaveBeenCalled();
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({
        reason: "initial_companion_prompt",
        explicitChat: true,
      }),
    );
  });

  it("does not treat inferred chat intent as explicit chat mode", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    executor.task = {
      id: "task-inferred-chat",
      title: "hello",
      prompt: "hello",
      userPrompt: "hello",
      rawPrompt: "hello",
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "execute",
        executionModeSource: "strategy",
        conversationMode: "chat",
        taskIntent: "chat",
      },
    };

    expect((TaskExecutor as Any).prototype.isExplicitChatExecutionMode.call(executor)).toBe(false);
    expect(
      (TaskExecutor as Any).prototype.shouldHandleInitialPromptAsCompanion.call(executor, "hello"),
    ).toBe(true);

    executor.shouldEmitAnswerFirst = vi.fn().mockReturnValue(true);
    executor.hasDirectAnswerReady = vi.fn().mockReturnValue(true);
    executor.promptRequestsArtifactOutput = vi.fn().mockReturnValue(false);
    executor.isLikelyTaskRequest = vi.fn().mockReturnValue(false);

    expect(
      (TaskExecutor as Any).prototype.shouldShortCircuitSimpleNonExecuteAnswer.call(executor),
    ).toBe(false);
  });

  it("does not route local walking errand prompts through companion mode", () => {
    const prompt =
      "My kid just fell into the duck pond and the wedding starts in 30 minutes. Where can I walk and buy her a new dress?";
    const executor = createInferredChatExecutor(prompt, {
      conversationMode: "chat",
      taskIntent: "chat",
    });

    expect(
      (TaskExecutor as Any).prototype.shouldHandleInitialPromptAsCompanion.call(executor, prompt),
    ).toBe(false);
  });

  it("prefers the latest follow-up assistant text over stale prior summaries", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    executor.task = {
      id: "task-follow-up-summary",
      title: "Research Analyst run",
      prompt: "Research prompt",
      resultSummary: "Research Analyst - Awaiting Input",
    };
    executor.bestKnownOutcome = {
      resultSummary: "Yo! What's up? How can I help you today?",
    };
    executor.lastNonVerificationOutput = "Research Analyst - Awaiting Input";
    executor.lastAssistantOutput = "Research Analyst - Awaiting Input";
    executor.lastAssistantText =
      "Premier League fixtures: Liverpool vs Chelsea; Brentford vs Manchester City.";
    executor.getContentFallback = vi.fn().mockReturnValue("");

    expect((TaskExecutor as Any).prototype.buildFollowUpResultSummary.call(executor)).toBe(
      "Premier League fixtures: Liverpool vs Chelsea; Brentford vs Manchester City.",
    );
  });

  it("prefers the latest persisted follow-up assistant message over stale assistant text", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    executor.task = {
      id: "task-follow-up-history-summary",
      title: "Persistent goal",
      prompt: "Track release blockers",
      resultSummary: "Release blocker analysis from the prior run.",
    };
    executor.bestKnownOutcome = {
      resultSummary: "Older best-known release blocker summary.",
    };
    executor.conversationHistory = [
      { role: "user", content: [{ type: "text", text: "/goal status" }] },
      {
        role: "assistant",
        content: [{ type: "text", text: "Goal active.\n\nObjective: Track release blockers" }],
      },
    ];
    executor.lastAssistantText = "A stale assistant reply from before the follow-up.";
    executor.lastNonVerificationOutput = "Goal active.\n\nObjective: Track release blockers";
    executor.lastAssistantOutput = "Goal active.\n\nObjective: Track release blockers";
    executor.getContentFallback = vi.fn().mockReturnValue("");

    expect((TaskExecutor as Any).prototype.buildFollowUpResultSummary.call(executor)).toBe(
      "Goal active.\n\nObjective: Track release blockers",
    );
  });

  it("keeps local goal follow-up messages aligned with last assistant text", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;

    executor.task = {
      id: "task-goal-follow-up",
      title: "Persistent goal",
      prompt: "Track release blockers",
    };
    executor.workspace = {
      id: "ws-goal-follow-up",
      path: "/tmp",
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.emitEvent = vi.fn();

    (TaskExecutor as Any).prototype.emitGoalAssistantMessage.call(
      executor,
      "/goal status",
      "Goal active.\n\nObjective: Track release blockers",
    );

    expect(executor.lastAssistantText).toBe("Goal active.\n\nObjective: Track release blockers");
    expect((TaskExecutor as Any).prototype.buildFollowUpResultSummary.call(executor)).toBe(
      "Goal active.\n\nObjective: Track release blockers",
    );
  });

  it("does not route inferred chat live-lookup prompts through companion mode", () => {
    const executor = createInferredChatExecutor(
      "please tell me which football clubs have games tomorrow in premier league",
    );

    expect(
      (TaskExecutor as Any).prototype.shouldHandleInitialPromptAsCompanion.call(
        executor,
        "please tell me which football clubs have games tomorrow in premier league",
      ),
    ).toBe(false);
  });

  it("keeps ambiguous inferred chat prompts in the normal executor path", () => {
    const prompts = [
      "are there premier league games tomorrow",
      "weather in paris today",
      "is apple stock up today",
      "/schedule tomorrow remind me to send the report",
      "/goal keep an eye on deploy health",
      "/skill pdf summarize report.pdf",
      "Use the Codex CLI Agent skill to review this change",
      "answer_first=true explain the tradeoffs before planning",
      "summarize report.pdf",
      "describe this image",
      "Attached files:\n- photo.png\nWhat is in this image?",
      "PDF attachment: report.pdf\nPath: .cowork/uploads/123/report.pdf\nSummarize it",
    ];

    for (const prompt of prompts) {
      const executor = createInferredChatExecutor(prompt);

      expect(
        (TaskExecutor as Any).prototype.shouldHandleInitialPromptAsCompanion.call(executor, prompt),
      ).toBe(false);
    }
  });

  it("keeps external runtime tasks out of inferred companion routing", () => {
    const executor = createInferredChatExecutor("hello", {
      externalRuntime: {
        kind: "acpx",
        agent: "claude",
        sessionMode: "persistent",
        outputMode: "json",
        permissionMode: "approve-reads",
      },
    });

    expect(
      (TaskExecutor as Any).prototype.shouldHandleInitialPromptAsCompanion.call(executor, "hello"),
    ).toBe(false);
  });

  it("keeps explicit chat ACP tasks on the external runtime path", async () => {
    const executor = createExecuteUnlockedRoutingExecutor("hello", {
      executionMode: "chat",
      executionModeSource: "user",
      conversationMode: "hybrid",
      externalRuntime: {
        kind: "acpx",
        agent: "claude",
        sessionMode: "persistent",
        outputMode: "json",
        permissionMode: "approve-reads",
      },
    });
    executor.executeWithAcpxRuntime = vi.fn().mockResolvedValue(undefined);

    await (TaskExecutor as Any).prototype.executeUnlocked.call(executor);

    expect(executor.executeWithAcpxRuntime).toHaveBeenCalledWith("hello");
    expect(executor.handleCompanionPrompt).not.toHaveBeenCalled();
    expect(executor.maybeHandleScheduleSlashCommand).not.toHaveBeenCalled();
  });

  it("keeps slash commands on the executor entrypoint path", async () => {
    const executor = createExecuteUnlockedRoutingExecutor(
      "/schedule tomorrow remind me to send the report",
    );
    executor.maybeHandleScheduleSlashCommand = vi.fn().mockResolvedValue(true);

    await (TaskExecutor as Any).prototype.executeUnlocked.call(executor);

    expect(executor.handleCompanionPrompt).not.toHaveBeenCalled();
    expect(executor.maybeHandleScheduleSlashCommand).toHaveBeenCalledTimes(1);
    expect(executor.analyzeTask).not.toHaveBeenCalled();
  });

  it("only exposes the last non-verification step as an assistant bubble", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.plan = {
      description: "Hello plan",
      steps: [
        { id: "1", description: "Interpret the task as a simple chat greeting.", kind: "primary" },
        { id: "2", description: "Draft a concise reply.", kind: "primary" },
        { id: "3", description: "Send the greeting response.", kind: "primary" },
        {
          id: "4",
          description: "Verify: confirm the reply includes a greeting and help offer.",
          kind: "verification",
        },
      ],
    };

    expect(
      (TaskExecutor as Any).prototype.isLastVisibleAssistantStep.call(
        executor,
        executor.plan.steps[0],
      ),
    ).toBe(false);
    expect(
      (TaskExecutor as Any).prototype.isLastVisibleAssistantStep.call(
        executor,
        executor.plan.steps[1],
      ),
    ).toBe(false);
    expect(
      (TaskExecutor as Any).prototype.isLastVisibleAssistantStep.call(
        executor,
        executor.plan.steps[2],
      ),
    ).toBe(true);
    expect(
      (TaskExecutor as Any).prototype.isLastVisibleAssistantStep.call(
        executor,
        executor.plan.steps[3],
      ),
    ).toBe(false);
  });

  it("uses the 48K cap for explicit chat sessions", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const createMessageWithTimeout = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "reply" }],
      stopReason: "end_turn",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    executor.task = {
      id: "task-chat-cap",
      title: "Chat session",
      prompt: "Say hello",
      userPrompt: "Say hello",
      rawPrompt: "Say hello",
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "chat",
        conversationMode: "hybrid",
      },
    };
    executor.workspace = {
      id: "ws-chat-cap",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = {
      updateTaskStatus: vi.fn(),
      updateTask: vi.fn(),
    };
    executor.emitEvent = vi.fn();
    executor.buildChatOrThinkSystemPrompt = vi.fn().mockReturnValue("system prompt");
    executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
    executor.buildUserProfileBlock = vi.fn().mockReturnValue("");
    executor.buildUserContent = vi.fn().mockResolvedValue("Say hello");
    executor.callLLMWithRetry = vi.fn(async (fn: Any) => fn());
    executor.createMessageWithTimeout = createMessageWithTimeout;
    executor.updateTracking = vi.fn();
    executor.extractTextFromLLMContent = vi.fn().mockReturnValue("reply");
    executor.updateConversationHistory = vi.fn();
    executor.saveConversationSnapshot = vi.fn();
    executor.finalizeTaskBestEffort = vi.fn();
    executor.capturePlaybookOutcome = vi.fn();
    executor.generateCompanionFallbackResponse = vi.fn().mockReturnValue("fallback");
    executor.getCumulativeInputTokens = vi.fn().mockReturnValue(0);
    executor.getCumulativeOutputTokens = vi.fn().mockReturnValue(0);
    executor.taskCompleted = false;
    executor.cancelled = false;

    await (TaskExecutor as Any).prototype.handleCompanionPrompt.call(executor);

    expect(createMessageWithTimeout).toHaveBeenCalled();
    expect(createMessageWithTimeout.mock.calls[0][0].maxTokens).toBe(48_000);
  });

  it("continues a truncated companion response without an assistant prefill turn", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const providerContext = {
      format: "anthropic-turn-context-v1",
      model: "claude-opus-5-5",
      provider: "anthropic",
      prefixHash: "prefix",
      contentHash: "visible",
      text: "Current context",
    };
    const reasoning = [
      {
        format: "anthropic",
        model: "claude-opus-5-5",
        data: { block: { type: "thinking", signature: "signature", thinking: "" } },
      },
    ];
    const createMessageWithTimeout = vi
      .fn()
      .mockResolvedValueOnce({
        content: [{ type: "text", text: "First half" }],
        providerContext,
        reasoning,
        stopReason: "max_tokens",
        usage: { inputTokens: 1, outputTokens: 1 },
      })
      .mockResolvedValueOnce({
        content: [{ type: "text", text: " second half." }],
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 1 },
      });

    executor.task = {
      id: "task-companion-continuation",
      title: "Chat session",
      prompt: "Tell me a story",
      userPrompt: "Tell me a story",
      rawPrompt: "Tell me a story",
      createdAt: Date.now(),
      agentConfig: { conversationMode: "chat" },
    };
    executor.workspace = {
      id: "ws-companion-continuation",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = { updateTaskStatus: vi.fn(), updateTask: vi.fn() };
    executor.emitEvent = vi.fn();
    executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
    executor.buildUserProfileBlock = vi.fn().mockReturnValue("");
    executor.buildUserContent = vi.fn().mockResolvedValue("Tell me a story");
    executor.callLLMWithRetry = vi.fn(async (fn: Any) => fn());
    executor.createMessageWithTimeout = createMessageWithTimeout;
    executor.updateTracking = vi.fn();
    executor.updateConversationHistory = vi.fn();
    executor.saveConversationSnapshot = vi.fn();
    executor.finalizeTaskBestEffort = vi.fn();
    executor.capturePlaybookOutcome = vi.fn();
    executor.generateCompanionFallbackResponse = vi.fn().mockReturnValue("fallback");
    executor.getCumulativeInputTokens = vi.fn().mockReturnValue(0);
    executor.getCumulativeOutputTokens = vi.fn().mockReturnValue(0);
    executor.taskCompleted = false;
    executor.cancelled = false;

    await (TaskExecutor as Any).prototype.handleCompanionPrompt.call(executor);

    expect(createMessageWithTimeout).toHaveBeenCalledTimes(2);
    const continuationMessages = createMessageWithTimeout.mock.calls[1][0].messages;
    expect(continuationMessages.at(-1).role).toBe("user");
    expect(continuationMessages.at(-2)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "First half" }],
      providerContext,
      reasoning,
    });
    const assistantMessages = executor.emitEvent.mock.calls
      .filter(([type]: [string]) => type === "assistant_message")
      .map(([, payload]: [string, Any]) => String(payload.message));
    expect(assistantMessages).toEqual(["First half second half."]);
    expect(executor.updateConversationHistory).toHaveBeenCalledWith([
      ...continuationMessages,
      { role: "assistant", content: [{ type: "text", text: " second half." }] },
    ]);
  });

  it("replaces unexecuted tool-call syntax in chat streaming events", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.cancelled = false;
    executor.taskCompleted = false;
    executor.emitEvent = vi.fn();
    executor.getCumulativeInputTokens = vi.fn().mockReturnValue(0);
    executor.getCumulativeOutputTokens = vi.fn().mockReturnValue(0);

    const onStreamProgress = (TaskExecutor as Any).prototype.createLlmStreamingProgressHandler.call(
      executor,
      {
        suppressUnexecutedToolCallText: true,
        fallbackText: "I could not complete that chat response.",
      },
    );
    const progress = (text: string, streaming = true) =>
      onStreamProgress({
        inputTokens: 1,
        outputTokens: 1,
        outputChars: text.length,
        elapsedMs: 10,
        streaming,
        text,
      });

    progress("I will check.");
    progress('I will check. search_web:0{"queries":[]}');
    progress('I will check. search_web:0{"queries":[]}', false);

    const streamingEvents = executor.emitEvent.mock.calls
      .filter(([type]: [string]) => type === "llm_streaming")
      .map(([, payload]: [string, Any]) => payload);
    expect(streamingEvents[0].text).toBe("I will check.");
    expect(
      streamingEvents
        .slice(1)
        .every((payload: Any) => payload.text === "I could not complete that chat response."),
    ).toBe(true);
    expect(
      streamingEvents.some((payload: Any) => String(payload.text).includes("search_web:0")),
    ).toBe(false);
  });

  it("does not emit or persist an unexecuted tool call from a companion response", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const fakeToolText = 'I will check. search_web:0{"queries":["fixtures"]}';
    const createMessageWithTimeout = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: fakeToolText }],
      stopReason: "end_turn",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    const updateConversationHistory = vi.fn();

    executor.task = {
      id: "task-companion-fake-tool",
      title: "Fixture lookup",
      prompt: "Which fixtures are scheduled tomorrow?",
      userPrompt: "Which fixtures are scheduled tomorrow?",
      rawPrompt: "Which fixtures are scheduled tomorrow?",
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "chat",
        executionModeSource: "user",
        conversationMode: "chat",
      },
    };
    executor.workspace = {
      id: "ws-companion-fake-tool",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = { updateTaskStatus: vi.fn(), updateTask: vi.fn() };
    executor.emitEvent = vi.fn();
    executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
    executor.buildUserProfileBlock = vi.fn().mockReturnValue("");
    executor.buildUserContent = vi.fn().mockResolvedValue(executor.task.prompt);
    executor.callLLMWithRetry = vi.fn(async (fn: Any) => fn());
    executor.createMessageWithTimeout = createMessageWithTimeout;
    executor.updateTracking = vi.fn();
    executor.extractTextFromLLMContent = vi.fn().mockReturnValue(fakeToolText);
    executor.updateConversationHistory = updateConversationHistory;
    executor.saveConversationSnapshot = vi.fn();
    executor.finalizeTaskBestEffort = vi.fn();
    executor.capturePlaybookOutcome = vi.fn();
    executor.generateCompanionFallbackResponse = vi.fn().mockReturnValue("fallback");
    executor.getCumulativeInputTokens = vi.fn().mockReturnValue(0);
    executor.getCumulativeOutputTokens = vi.fn().mockReturnValue(0);
    executor.taskCompleted = false;
    executor.cancelled = false;

    await (TaskExecutor as Any).prototype.handleCompanionPrompt.call(executor);

    const assistantMessages = executor.emitEvent.mock.calls
      .filter(([type]: [string]) => type === "assistant_message")
      .map(([, payload]: [string, Any]) => String(payload.message));
    expect(assistantMessages).toEqual([expect.stringContaining("did not execute a tool")]);
    expect(assistantMessages.some((message: string) => message.includes("search_web:0"))).toBe(
      false,
    );
    expect(JSON.stringify(updateConversationHistory.mock.calls)).not.toContain("search_web:0");
  });

  it("reuses a cached explicit chat summary instead of regenerating it every turn", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const buildCompactionSummaryBlock = vi
      .fn()
      .mockResolvedValue("<cowork_compaction_summary>\nsummary\n</cowork_compaction_summary>");

    executor.conversationHistory = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: [{ type: "text", text: `${index % 2 === 0 ? "User" : "Assistant"} turn ${index}` }],
    }));
    executor.buildCompactionSummaryBlock = buildCompactionSummaryBlock;
    executor.explicitChatSummaryBlock = null;
    executor.explicitChatSummaryCreatedAt = 0;
    executor.explicitChatSummarySourceMessageCount = 0;

    const first = await (TaskExecutor as Any).prototype.buildExplicitChatMessages.call(
      executor,
      "Follow up question",
      "system prompt",
    );
    const second = await (TaskExecutor as Any).prototype.buildExplicitChatMessages.call(
      executor,
      "Another follow up",
      "system prompt",
    );

    expect(buildCompactionSummaryBlock).toHaveBeenCalledTimes(1);
    expect(executor.explicitChatSummaryBlock).toContain("summary");
    expect(
      typeof first[0].content === "string" ? first[0].content : JSON.stringify(first[0].content),
    ).toContain("<cowork_compaction_summary>");
    expect(
      typeof second[0].content === "string" ? second[0].content : JSON.stringify(second[0].content),
    ).toContain("<cowork_compaction_summary>");
  });

  it("merges newly aged chat messages into the cached summary", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const buildCompactionSummaryBlock = vi
      .fn()
      .mockResolvedValueOnce("<cowork_compaction_summary>first summary</cowork_compaction_summary>")
      .mockResolvedValueOnce(
        "<cowork_compaction_summary>merged summary</cowork_compaction_summary>",
      );

    executor.conversationHistory = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: [{ type: "text", text: `${index % 2 === 0 ? "User" : "Assistant"} turn ${index}` }],
    }));
    executor.buildCompactionSummaryBlock = buildCompactionSummaryBlock;
    executor.explicitChatSummaryBlock = null;
    executor.explicitChatSummaryCreatedAt = 0;
    executor.explicitChatSummarySourceMessageCount = 0;

    const first = await (TaskExecutor as Any).prototype.buildExplicitChatMessages.call(
      executor,
      "First follow up",
      "system prompt",
    );
    executor.conversationHistory = [
      first[0],
      { role: "user", content: [{ type: "text", text: "newly dropped user fact" }] },
      { role: "assistant", content: [{ type: "text", text: "newly dropped answer" }] },
      { role: "user", content: [{ type: "text", text: "newly dropped correction" }] },
      ...first.slice(1, -1),
    ];

    await (TaskExecutor as Any).prototype.buildExplicitChatMessages.call(
      executor,
      "Second follow up",
      "system prompt",
    );

    expect(buildCompactionSummaryBlock).toHaveBeenCalledTimes(2);
    expect(buildCompactionSummaryBlock.mock.calls[1][0]).toMatchObject({
      contextLabel: "incremental chat session compaction",
    });
    expect(buildCompactionSummaryBlock.mock.calls[1][0].removedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: expect.stringContaining("first summary") }),
        expect.objectContaining({
          content: expect.arrayContaining([
            expect.objectContaining({ text: expect.stringContaining("newly dropped correction") }),
          ]),
        }),
      ]),
    );
  });

  it("correlates explicit chat lifecycle events with the history generation", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    let historyGeneration = 7;
    executor.task = { id: "chat-compaction" };
    executor.daemon = {};
    executor._runtime = { getHistoryGeneration: () => historyGeneration };
    executor.emitEvent = vi.fn();

    (TaskExecutor as Any).prototype.beginExplicitChatCompaction.call(executor, 9000, 18);
    historyGeneration = 8;
    (TaskExecutor as Any).prototype.completeExplicitChatCompaction.call(executor, [
      { role: "user", content: "replacement" },
    ]);

    const started = executor.emitEvent.mock.calls.find(
      ([type]: [string]) => type === "context_compaction_started",
    )?.[1];
    const completed = executor.emitEvent.mock.calls.find(
      ([type]: [string]) => type === "context_compaction_completed",
    )?.[1];
    expect(started.compactionId).toBe(completed.compactionId);
    expect(started.attemptId).toBe(completed.attemptId);
    expect(started.historyGenerationBefore).toBe(7);
    expect(completed.historyGenerationBefore).toBe(7);
    expect(completed.historyGenerationAfter).toBe(8);
  });

  it("delegates explicit chat lifecycle durability to SessionRuntime", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const handle = {
      compactionId: "runtime-compaction",
      attemptId: "runtime-attempt",
      trigger: "automatic",
      phase: "pre_turn",
    };
    executor._runtime = {
      getHistoryGeneration: () => 4,
      beginCompactionLifecycle: vi.fn().mockReturnValue(handle),
      completeCompactionLifecycle: vi.fn().mockReturnValue(true),
      failCompactionLifecycle: vi.fn(),
    };
    executor.task = { id: "runtime-chat" };

    (TaskExecutor as Any).prototype.beginExplicitChatCompaction.call(executor, 12_000, 24);
    const completed = (TaskExecutor as Any).prototype.completeExplicitChatCompaction.call(
      executor,
      [{ role: "user", content: "replacement" }],
    );

    expect(executor._runtime.beginCompactionLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: "automatic",
        phase: "pre_turn",
        reason: "chat_history_threshold",
      }),
    );
    expect(executor._runtime.completeCompactionLifecycle).toHaveBeenCalledWith(
      handle,
      expect.objectContaining({ reason: "context_replacement_installed" }),
    );
    expect(completed).toBe(true);
  });

  it("uses a deterministic handoff when the compaction provider returns an empty summary", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.contextManager = { getAvailableTokens: () => 20_000 };
    executor.modelId = "test-model";
    executor.callLLMWithRetry = vi.fn(async (request: Any) => request(0));
    executor.createMessageWithTimeout = vi.fn().mockResolvedValue({ content: [] });
    executor.updateTracking = vi.fn();

    const summary = await (TaskExecutor as Any).prototype.buildCompactionSummaryBlock.call(
      executor,
      {
        removedMessages: [
          { role: "user", content: "Remember this user decision." },
          { role: "assistant", content: "The decision was recorded." },
        ],
        maxOutputTokens: 512,
        contextLabel: "chat session",
      },
    );

    expect(summary).toContain("<cowork_compaction_summary>");
    expect(summary).toContain("Dropped context (raw, truncated):");
    expect(summary).toContain("Remember this user decision.");
  });

  it("uses the bounded deterministic handoff for oversized bot research transcripts", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { agentConfig: { botConversation: true } };
    executor.contextManager = { getAvailableTokens: () => 20_000 };
    executor.callLLMWithRetry = vi.fn();
    executor.updateTracking = vi.fn();

    const summary = await (TaskExecutor as Any).prototype.buildCompactionSummaryBlock.call(
      executor,
      {
        removedMessages: Array.from({ length: 10 }, (_, index) => ({
          role: "user",
          content: index === 0 ? "Research brief" : `Research result ${index} ` + "x".repeat(4000),
        })),
        maxOutputTokens: 512,
        contextLabel: "bot research",
      },
    );

    expect(executor.callLLMWithRetry).not.toHaveBeenCalled();
    expect(summary).toContain("<cowork_compaction_summary>");
    expect(summary).toContain("Dropped context (raw, truncated):");
    expect(summary).toContain("Research brief");
  });

  it("compacts a single oversized prior chat message instead of bypassing the token trigger", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const summary =
      "<cowork_compaction_summary>Oversized context retained.</cowork_compaction_summary>";
    executor.conversationHistory = [{ role: "user", content: "x".repeat(60_000) }];
    executor.buildCompactionSummaryBlock = vi.fn().mockResolvedValue(summary);
    executor.explicitChatSummaryBlock = null;
    executor.explicitChatSummaryInputSignature = "";
    executor.explicitChatSummaryCreatedAt = 0;
    executor.explicitChatSummarySourceMessageCount = 0;

    const messages = await (TaskExecutor as Any).prototype.buildExplicitChatMessages.call(
      executor,
      "Keep going",
      "system prompt",
    );

    expect(executor.buildCompactionSummaryBlock).toHaveBeenCalledTimes(1);
    expect(messages[0]).toMatchObject({ role: "user", content: summary });
    expect(messages.at(-1)).toMatchObject({ role: "user" });
  });

  it("routes long sub-agent chat synthesis through the shared text turn kernel flow", async () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const runTextTurnKernel = vi.fn().mockResolvedValue({
      assistantText: "Part one. Part two.",
      messages: [
        { role: "user", content: [{ type: "text", text: "Synthesis prompt" }] },
        { role: "assistant", content: [{ type: "text", text: "Part one. Part two." }] },
      ],
    });

    executor.task = {
      id: "task-sub-chat",
      title: "Synthesis child",
      prompt: "x".repeat(2200),
      userPrompt: "x".repeat(2200),
      rawPrompt: "x".repeat(2200),
      parentTaskId: "parent-1",
      createdAt: Date.now(),
      agentType: "sub",
      agentConfig: {
        executionMode: "chat",
        conversationMode: "chat",
        maxTokens: 16000,
      },
    };
    executor.workspace = {
      id: "ws-sub-chat",
      path: "/tmp",
      isTemp: true,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    };
    executor.daemon = {
      updateTaskStatus: vi.fn(),
      updateTask: vi.fn(),
    };
    executor.emitEvent = vi.fn();
    executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
    executor.buildUserContent = vi.fn().mockResolvedValue("Synthesis prompt");
    executor.runTextTurnKernel = runTextTurnKernel;
    executor.updateTracking = vi.fn();
    executor.updateConversationHistory = vi.fn();
    executor.buildResultSummary = vi.fn().mockReturnValue("summary");
    executor.finalizeTaskBestEffort = vi.fn();

    await (TaskExecutor as Any).prototype.handleSubAgentChatMode.call(executor, "x".repeat(2200));

    expect(runTextTurnKernel).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: "user", content: [{ type: "text", text: "Synthesis prompt" }] }],
        systemPrompt: expect.stringContaining("Respond thoroughly and completely"),
        initialMaxTokens: 16000,
        continuationMaxTokens: 1200,
        mode: "follow_up",
        operationLabel: "Sub-agent chat response",
        allowContinuation: true,
      }),
    );
    expect(executor.updateConversationHistory).toHaveBeenCalledWith([
      { role: "user", content: [{ type: "text", text: "Synthesis prompt" }] },
      { role: "assistant", content: [{ type: "text", text: "Part one. Part two." }] },
    ]);
    expect(executor.finalizeTaskBestEffort).toHaveBeenCalledWith("summary");
  });

  function makeSynthesisExecutor() {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = {
      id: "task-team-synthesis",
      title: "Synthesis",
      prompt: "",
      parentTaskId: "parent-1",
      createdAt: Date.now(),
      agentType: "sub",
      agentConfig: { executionMode: "chat", conversationMode: "chat", maxTokens: 16000 },
    };
    executor.daemon = { updateTaskStatus: vi.fn(), updateTask: vi.fn() };
    executor.emitEvent = vi.fn();
    executor.getRoleContextPrompt = vi.fn().mockReturnValue("");
    executor.buildUserContent = vi.fn().mockResolvedValue("Synthesis prompt");
    executor.runTextTurnKernel = vi.fn().mockResolvedValue({
      assistantText: "Final handoff.",
      messages: [],
    });
    executor.updateConversationHistory = vi.fn();
    executor.buildResultSummary = vi.fn().mockReturnValue("");
    executor.finalizeTaskBestEffort = vi.fn();
    return executor;
  }

  const synthesisTask = [
    "Your task:",
    'You are the LEADER of team "Delivery".',
    "TEAM WORK ITEM STATUS:",
    "- [DONE] Build the requested deliverable",
    "- [DONE] Review the completed deliverable",
    "- [DONE] Integrate review findings",
  ].join("\n");

  it("synthesizes execution-team dependency outputs instead of reporting no analyses", async () => {
    const executor = makeSynthesisExecutor();
    const prompt = [
      "You are executing a dependency-aware orchestration node.",
      "",
      "Dependency 1 (Build the requested deliverable) output:\n---\nCreated kickoff-planner/index.html.\n---",
      "Dependency 2 (Review the completed deliverable) output:\n---\nVERDICT: PARTIAL\n---",
      "",
      synthesisTask,
      "x".repeat(2000),
    ].join("\n");

    await (TaskExecutor as Any).prototype.handleSubAgentChatMode.call(executor, prompt);

    expect(executor.runTextTurnKernel).toHaveBeenCalledTimes(1);
    expect(executor.emitEvent).toHaveBeenCalledWith("assistant_message", {
      message: "Final handoff.",
    });
  });

  it.each([
    ["hands a child synthesis answer to the parent", "parent-1", "Final handoff."],
    ["sends the real interactive answer for verification", undefined, "Final handoff."],
  ])("%s when a chat task finishes", (_label, parentTaskId, expected) => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "chat-task", parentTaskId, agentConfig: { executionMode: "chat" } };
    executor.getEffectiveExecutionMode = () => "chat";
    executor.stopProgressJournal = vi.fn();
    executor.saveConversationSnapshot = vi.fn();
    executor.applyRuntimeTaskProjectionToTask = () => ({});
    executor.closeAcpxRuntimeSession = vi.fn().mockResolvedValue(undefined);
    executor.daemon = { completeTask: vi.fn().mockResolvedValue(undefined) };

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(executor, "Final handoff.");

    expect(executor.daemon.completeTask).toHaveBeenCalledWith("chat-task", expected, {
      expectedRunId: "chat-task",
    });
    expect(executor.task.status).not.toBe("completed");
  });

  it("skips the model only when a team synthesis has no member output", async () => {
    const executor = makeSynthesisExecutor();

    await expect(executor.handleSubAgentChatMode(synthesisTask)).rejects.toThrow(
      "did not produce any analyses",
    );

    expect(executor.runTextTurnKernel).not.toHaveBeenCalled();
    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
  });

  it("does not hand an empty synthesis response to the parent as a completed result", async () => {
    const executor = makeSynthesisExecutor();
    executor.runTextTurnKernel.mockImplementation(async ({ emptyFallback }: Any) => ({
      assistantText: emptyFallback,
      messages: [],
    }));

    await expect(executor.handleSubAgentChatMode("Synthesize the findings")).rejects.toThrow(
      "empty synthesis response",
    );

    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
    expect(executor.emitEvent).not.toHaveBeenCalledWith("assistant_message", expect.anything());
  });
});

describe("TaskExecutor answer-first workspace grounding", () => {
  const quickAnswer =
    "Most likely Safari drops the session cookie because it is set as a third-party cookie; set SameSite=None; Secure and serve the auth endpoint from the same site.";

  const createAnswerFirstExecutor = (
    prompt: string,
    options: {
      isTemp?: boolean;
      looksLikeProject?: boolean;
      taskDomain?: string;
      task?: Partial<Task>;
    } = {},
  ) => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    const taskDomain = options.taskDomain ?? "general";
    executor.task = {
      ...options.task,
      id: "answer-first",
      title: prompt,
      prompt,
      rawPrompt: prompt,
      createdAt: Date.now(),
      agentConfig: {
        executionMode: "plan",
        executionModeSource: "strategy",
        conversationMode: "hybrid",
        taskIntent: "advice",
        taskDomain,
        taskStrategySnapshot: {
          taskIntent: "advice",
          conversationMode: "hybrid",
          executionMode: "plan",
          taskDomain,
          directResponseMode: "terminal_quick_answer",
          preflightGates: [],
          workflowMode: "none",
          confidence: 0.7,
          overrides: [],
        },
      },
    };
    executor.workspace = {
      id: options.isTemp ? "temp-workspace" : "ws-project",
      path: "/workspace/project",
      isTemp: options.isTemp === true,
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    };
    const looksLikeProject = options.looksLikeProject ?? true;
    executor.getWorkspaceSignals = vi.fn(() => ({
      hasEntries: true,
      hasProjectMarkers: looksLikeProject,
      hasCodeFiles: looksLikeProject,
      hasAppDirs: looksLikeProject,
    }));
    executor.hasDirectAnswerReady = vi.fn().mockReturnValue(true);
    executor.getBestFinalResponseCandidate = vi.fn().mockReturnValue(quickAnswer);
    executor.buildCompletionContract = vi.fn().mockReturnValue({
      requiresExecutionEvidence: false,
      requiresArtifactEvidence: false,
      requiresVerificationEvidence: false,
    });
    executor.lastAssistantOutput = quickAnswer;
    executor.lastNonVerificationOutput = quickAnswer;
    return executor;
  };

  const answerFirstDecisions = (executor: Any) => ({
    emit: (TaskExecutor as Any).prototype.shouldEmitAnswerFirst.call(executor),
    afterAnswerFirst: (TaskExecutor as Any).prototype.shouldShortCircuitAfterAnswerFirst.call(
      executor,
    ),
    simpleNonExecute: (TaskExecutor as Any).prototype.shouldShortCircuitSimpleNonExecuteAnswer.call(
      executor,
    ),
  });

  it.each([
    ["Where is the rate limiter configured?", "general"],
    ["Which of our API endpoints lack auth checks?", "code"],
    ["Does this project support Node 22?", "code"],
    ["Is our password hashing secure enough?", "general"],
    ["Why does login fail on Safari?", "general"],
    ["Why is the dashboard so slow to load?", "general"],
    ["What does `parseConfig` return when the file is missing?", "code"],
    ["Bu projede rate limiter nerede yapılandırılıyor?", "general"],
  ])(
    "does not quick-answer a question about the real project workspace: %s",
    (prompt, taskDomain) => {
      const executor = createAnswerFirstExecutor(prompt, { taskDomain });

      expect(answerFirstDecisions(executor)).toEqual({
        emit: false,
        afterAnswerFirst: false,
        simpleNonExecute: false,
      });
    },
  );

  it.each([
    ["What is the capital of France?", { isTemp: false }],
    ["How should I structure my week?", { isTemp: false }],
    ["What is the capital of France?", { isTemp: true }],
    ["Where is the rate limiter configured?", { isTemp: true }],
    ["Why does login fail on Safari?", { isTemp: false, looksLikeProject: false }],
  ])("keeps the quick-answer fast path for %s (%o)", (prompt, options) => {
    const executor = createAnswerFirstExecutor(prompt, options);

    expect(answerFirstDecisions(executor)).toEqual({
      emit: true,
      afterAnswerFirst: true,
      simpleNonExecute: true,
    });
  });

  it.each([
    ["researcher", { parentTaskId: "parent", agentType: "sub", workerRole: "researcher" }],
    ["verifier", { parentTaskId: "parent", agentType: "sub", workerRole: "verifier" }],
    ["web researcher", { parentTaskId: "parent", agentType: "sub", workerRole: "web_researcher" }],
    ["parallel agent", { parentTaskId: "parent", agentType: "parallel" }],
  ] satisfies Array<[string, Partial<Task>]>)(
    "does not let a %s sub-agent answer before it has tools",
    (_role, task) => {
      // Both questions take the fast path when a person asks them, as the test above shows.
      for (const prompt of ["What is the capital of France?", "How should I structure my week?"]) {
        expect(answerFirstDecisions(createAnswerFirstExecutor(prompt, { task }))).toEqual({
          emit: false,
          afterAnswerFirst: false,
          simpleNonExecute: false,
        });
      }
    },
  );

  it("ignores the answer-first marker in a sub-agent's prompt", () => {
    const executor = createAnswerFirstExecutor("What is the capital of France?", {
      task: { parentTaskId: "parent", agentType: "sub" },
    });
    executor.task.prompt += "\nanswer_first=true";
    delete executor.task.agentConfig.taskStrategySnapshot;

    expect(answerFirstDecisions(executor).emit).toBe(false);
    executor.task = { ...executor.task, parentTaskId: undefined, agentType: "main" };
    expect(answerFirstDecisions(executor).emit).toBe(true);
  });
});
