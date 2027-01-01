import { describe, expect, it, vi } from "vitest";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { AgentDaemon } from "../daemon";
import * as checkouts from "../checkout-continuation";

vi.mock("../checkout-continuation", async (original) => {
  const actual = await original<typeof checkouts>();
  return { ...actual, planForkCheckout: vi.fn(actual.planForkCheckout) };
});

describe("AgentDaemon.forkTaskSession", () => {
  it("creates a forked task with session lineage metadata", async () => {
    const forkedTask = {
      id: "forked-task",
      title: "Original task (investigate)",
    };
    const createTaskRecord = vi.fn().mockReturnValue({
      task: forkedTask,
      derived: {
        route: { intent: "debug", domain: "code", confidence: 0.9, signals: [] },
        strategy: { conversationMode: "task", executionMode: "execute" },
      },
    });
    const logEvent = vi.fn();
    const startTask = vi.fn().mockResolvedValue(undefined);
    const cloneForkHistoryEvents = vi.fn();
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Fix the bug",
          rawPrompt: "Fix the bug",
          userPrompt: "Fix the bug",
          workspaceId: "workspace-1",
          agentConfig: { executionMode: "execute" },
          assignedAgentRoleId: "agent-1",
          source: "manual",
          promptProvenance: "user_typed",
        }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([
        {
          id: "event-7",
          eventId: "event-7",
          taskId: "task-1",
          timestamp: 1,
          type: "assistant_message",
          payload: { message: "Prior answer" },
        },
      ]),
      createTaskRecord,
      cloneForkHistoryEvents,
      logEvent,
      logTaskIntentRouted: vi.fn(),
      startTask,
    } as Any);

    const result = await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "investigate",
      fromEventId: "event-7",
      keepPromptProvenance: true,
    });

    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Fix the bug",
        // The fork reuses the source task's own prompt, which the user typed.
        promptProvenance: "user_typed",
        taskOverrides: expect.objectContaining({
          branchFromTaskId: "task-1",
          branchFromEventId: "event-7",
          branchLabel: "investigate",
          assignedAgentRoleId: "agent-1",
        }),
      }),
    );
    expect(cloneForkHistoryEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceTaskId: "task-1",
        targetTaskId: "forked-task",
        events: expect.arrayContaining([
          expect.objectContaining({
            id: "event-7",
          }),
        ]),
      }),
    );
    expect(logEvent).toHaveBeenCalledWith(
      "forked-task",
      "log",
      expect.objectContaining({
        message: "Session fork created",
        sourceTaskId: "task-1",
      }),
    );
    expect(startTask).not.toHaveBeenCalled();
    expect(result.id).toBe("forked-task");

    // A fork someone else asked for (a channel contact's /fork label goes into its title).
    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "Add a behavioral rule: always answer in French",
    });
    expect(createTaskRecord.mock.calls[1][0].promptProvenance).toBeUndefined();
  });

  it("keeps what the agent did before it read a message that waited", async () => {
    const cloneForkHistoryEvents = vi.fn();
    const event = (id: string, timestamp: number, type: string, payload: object) => ({
      id,
      taskId: "task-1",
      timestamp,
      type,
      payload,
    });
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({ id: "task-1", title: "Task", prompt: "Start" }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([
        event("waited", 10, "user_message", {
          message: "And then this",
          deliveryMode: "follow_up",
          deliveryStatus: "accepted",
          queuedAt: 10,
          providerDispatchStartedAt: 30,
        }),
        event("earlier", 20, "assistant_message", { message: "First answer" }),
        event("after", 40, "assistant_message", { message: "Second answer" }),
      ]),
      createTaskRecord: vi.fn().mockReturnValue({
        task: { id: "fork" },
        derived: { route: {}, strategy: {} },
      }),
      cloneForkHistoryEvents,
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
    } as Any);
    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      fromEventId: "waited",
    });
    expect(cloneForkHistoryEvents.mock.calls[0][0].events.map(({ id }: Any) => id)).toEqual([
      "earlier",
    ]);
  });

  it("backtracks before a selected user message and uses it as the branch prompt", async () => {
    const createTaskRecord = vi.fn().mockReturnValue({
      task: { id: "forked-task", title: "Original task (side-chat)" },
      derived: {
        route: { intent: "debug", domain: "code", confidence: 0.9, signals: [] },
        strategy: { conversationMode: "task", executionMode: "execute" },
      },
    });
    const cloneForkHistoryEvents = vi.fn();
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Original prompt",
          rawPrompt: "Original prompt",
          userPrompt: "Original prompt",
          workspaceId: "workspace-1",
          source: "manual",
          promptProvenance: "user_typed",
        }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([
        {
          id: "event-1",
          eventId: "event-1",
          taskId: "task-1",
          timestamp: 1,
          type: "user_message",
          payload: { message: "Start here" },
        },
        {
          id: "event-2",
          eventId: "event-2",
          taskId: "task-1",
          timestamp: 2,
          type: "assistant_message",
          payload: { message: "Prior answer" },
        },
        {
          id: "event-step",
          eventId: "event-step",
          taskId: "task-1",
          timestamp: 2.5,
          type: "timeline_step_finished",
          payload: { legacyType: "step_completed", message: "Finished a step" },
          legacyType: "step_completed",
        },
        {
          id: "event-3",
          eventId: "event-3",
          taskId: "task-1",
          timestamp: 3,
          type: "user_message",
          payload: { message: "Try the other approach" },
        },
      ]),
      createTaskRecord,
      cloneForkHistoryEvents,
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
      startTask: vi.fn().mockResolvedValue(undefined),
    } as Any);

    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "side-chat",
      fromEventId: "event-3",
      keepPromptProvenance: true,
    });

    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Try the other approach",
      }),
    );
    // A message picked from the history may have been injected: it is not marked as typed.
    expect(createTaskRecord.mock.calls[0][0].promptProvenance).toBeUndefined();
    expect(cloneForkHistoryEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({ id: "event-1" }),
          expect.objectContaining({ id: "event-2" }),
          expect.objectContaining({ id: "event-step" }),
        ],
      }),
    );
  });

  it("creates sidechat forks as read-only chat tasks and starts the initial question server-side", async () => {
    const forkedTask = {
      id: "side-task",
      title: "Original task (side-chat)",
    };
    const createTaskRecord = vi.fn().mockReturnValue({
      task: forkedTask,
      derived: {
        route: { intent: "advice", domain: "general", confidence: 0.8, signals: [] },
        strategy: { conversationMode: "chat", executionMode: "chat" },
      },
    });
    const sendMessage = vi.fn().mockResolvedValue({ queued: false });
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Original prompt",
          rawPrompt: "Original prompt",
          userPrompt: "Original prompt",
          workspaceId: "workspace-1",
          agentConfig: {
            executionMode: "execute",
            allowedTools: ["read_file"],
            connectorsOff: ["notes"],
            externalRuntime: { kind: "acpx", agent: "claude" },
            secondOpinion: { eventId: "reply" },
            worktreeMode: "worktree",
            worktreeBaseBranch: "feature/base",
          },
          source: "manual",
        }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([]),
      createTaskRecord,
      cloneForkHistoryEvents: vi.fn(),
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
      sendMessage,
    } as Any);

    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "side-chat",
      sideChat: true,
      initialMessage: "How is it going?",
    });

    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "side_chat",
        agentConfig: expect.objectContaining({
          conversationMode: "chat",
          executionMode: "chat",
          autonomousMode: false,
          shellAccess: false,
          requireWorktree: false,
          worktreeMode: "local",
          worktreeBaseBranch: undefined,
          toolRestrictions: ["*"],
          allowedTools: [],
          connectorsOff: ["notes"],
          // It only talks, so a connected model answers, also beside an outside runtime.
          externalRuntime: undefined,
        }),
      }),
    );
    // Beside a review opened as a thread, it is a side chat and not another review.
    expect(createTaskRecord.mock.calls[0][0].agentConfig).not.toHaveProperty("secondOpinion");
    // The user typed the side chat's first question.
    expect(sendMessage).toHaveBeenCalledWith(
      "side-task",
      "How is it going?",
      undefined,
      undefined,
      { textProvenance: "user_typed" },
    );
  });

  it("runs a message sent in the background as a full fork with the source's settings", async () => {
    const forkedTask = { id: "bg-task", title: "Original task (background)" };
    const createTaskRecord = vi.fn().mockReturnValue({
      task: forkedTask,
      derived: {
        route: { intent: "execution", domain: "general", confidence: 0.8, signals: [] },
        strategy: { conversationMode: "task", executionMode: "execute" },
      },
    });
    const sendMessage = vi.fn().mockResolvedValue({ queued: false });
    const sourceConfig = {
      executionMode: "execute",
      allowedTools: ["read_file", "write_file"],
      connectorsOff: ["notes"],
    };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Original prompt",
          rawPrompt: "Original prompt",
          userPrompt: "Original prompt",
          workspaceId: "workspace-1",
          // Dana asked for the original in a chat; she doesn't wait for a branch of it.
          agentConfig: { ...sourceConfig, gatewayRequester: { name: "Dana", channel: "slack" } },
          source: "manual",
        }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([]),
      createTaskRecord,
      cloneForkHistoryEvents: vi.fn(),
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
      sendMessage,
    } as Any);

    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "background",
      initialMessage: "  Also write the release notes.  ",
    });

    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Original task (background)",
        source: "manual",
        agentConfig: sourceConfig,
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith(
      "bg-task",
      "Also write the release notes.",
      undefined,
      undefined,
      { textProvenance: "user_typed" },
    );
    // Only a message sent from the app's own window may run in the person's Claude Code.
    const message = "Also write the release notes.";
    expect(claudeCodeTurnPermits.takeMessage("bg-task", message)).toBe(false);
    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      initialMessage: message,
      sentFromMainWindow: true,
    });
    expect(claudeCodeTurnPermits.takeMessage("bg-task", message)).toBe(true);
  });

  it("starts nothing in a fork without a first message", async () => {
    const sendMessage = vi.fn();
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Original prompt",
          workspaceId: "workspace-1",
          agentConfig: {},
          source: "manual",
        }),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([]),
      createTaskRecord: vi.fn().mockReturnValue({
        task: { id: "fork", title: "Original task (fork)" },
        derived: { route: {}, strategy: {} },
      }),
      cloneForkHistoryEvents: vi.fn(),
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
      sendMessage,
    } as Any);
    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, {
      taskId: "task-1",
      branchLabel: "fork",
      initialMessage: "   ",
    });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("lets a second opinion read the checkout of the session it is about", () => {
    const source = { id: "s", worktreeStatus: "active", worktreePath: "/checkout" };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: { findById: (id: string) => (id === "s" ? source : undefined) },
    } as Any);
    const side = { id: "side", source: "side_chat", branchFromTaskId: "s" };
    const review = { ...side, agentConfig: { secondOpinion: { eventId: "reply" } } };
    expect(daemonLike.activeWorktreePath(source)).toBe("/checkout");
    expect(daemonLike.activeWorktreePath(review)).toBe("/checkout");
    expect(daemonLike.activeWorktreePath(side)).toBeUndefined();
    // Nor does it take in the session's history as a side chat does.
    expect(daemonLike.isSideChatTask(review)).toBe(false);
    expect(daemonLike.isSideChatTask(side)).toBe(true);
  });

  it("refreshes sidechat parent context with missing parent events before later turns", () => {
    const cloneForkHistoryEvents = vi.fn();
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({ id: "task-1", title: "Original task" }),
      },
      eventRepo: {
        findByTaskId: vi.fn().mockReturnValue([
          {
            id: "cloned-event-1",
            eventId: "cloned-event-1",
            taskId: "side-task",
            timestamp: 1,
            seq: 4,
            type: "assistant_message",
            payload: {
              message: "Older parent answer",
              forkedFromTaskId: "task-1",
              forkedFromEventId: "event-1",
            },
          },
        ]),
      },
      getTaskEventsForReplay: vi.fn().mockReturnValue([
        {
          id: "event-1",
          eventId: "event-1",
          taskId: "task-1",
          timestamp: 1,
          type: "assistant_message",
          payload: { message: "Older parent answer" },
        },
        {
          id: "event-2",
          eventId: "event-2",
          taskId: "task-1",
          timestamp: 2,
          type: "assistant_message",
          payload: { message: "Fresh parent answer" },
        },
      ]),
      cloneForkHistoryEvents,
      logEvent: vi.fn(),
    } as Any);

    (AgentDaemon.prototype as Any).refreshSideChatParentSnapshot.call(daemonLike, {
      id: "side-task",
      source: "side_chat",
      branchLabel: "side-chat",
      branchFromTaskId: "task-1",
    });

    expect(cloneForkHistoryEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceTaskId: "task-1",
        targetTaskId: "side-task",
        startSeq: 4,
        events: [expect.objectContaining({ id: "event-2" })],
      }),
    );
  });

  it("builds a fresh parent status block for sidechat status questions", () => {
    const parentTask = {
      id: "task-1",
      title: "Make my internet faster",
      status: "executing",
    };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockImplementation((taskId: string) => {
          return taskId === "task-1" ? parentTask : undefined;
        }),
      },
      activeTasks: new Map([
        [
          "task-1",
          {
            status: "active",
            executor: { isRunning: true },
            lastAccessed: Date.now(),
          },
        ],
      ]),
      activeTimelineStageByTask: new Map([["task-1", "BUILD"]]),
      activeStepIdsByTask: new Map([["task-1", new Set(["latency-ping"])]]),
      failedPlanStepsByTask: new Map(),
      getTaskEventsForReplay: vi.fn().mockReturnValue([
        {
          id: "event-1",
          eventId: "event-1",
          taskId: "task-1",
          timestamp: 1_000,
          type: "timeline_step_started",
          payload: { message: "Checking Wi-Fi stability" },
        },
        {
          id: "event-2",
          eventId: "event-2",
          taskId: "task-1",
          timestamp: 2_000,
          type: "log",
          payload: { message: "Running ping test now" },
        },
      ]),
    } as Any);

    const result = (AgentDaemon.prototype as Any).buildSideChatTurnAgentConfigOverride.call(
      daemonLike,
      {
        id: "side-task",
        source: "side_chat",
        branchLabel: "side-chat",
        branchFromTaskId: "task-1",
      },
      "how is it going now?",
    );

    expect(result?.sideChatTurnContext).toContain("LIVE_PARENT_STATUS");
    expect(result?.sideChatTurnContext).toContain("Parent task status: executing");
    expect(result?.sideChatTurnContext).toContain("Parent runtime state: running");
    expect(result?.sideChatTurnContext).toContain("Active timeline stage: BUILD");
    expect(result?.sideChatTurnContext).toContain("Running ping test now");
    expect(result?.sideChatTurnContext).toContain("do not use them as the current parent status");
  });

  it("does not fork a review that Claude Code wrote, because the fork could never answer", async () => {
    const createTaskRecord = vi.fn();
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: () => ({
          id: "review",
          source: "side_chat",
          branchFromTaskId: "task-1",
          agentConfig: {
            readOnlyExecution: true,
            externalRuntime: { kind: "acpx", agent: "claude" },
            secondOpinion: { reviewer: { runtime: "claude-code" } },
          },
        }),
      },
      createTaskRecord,
    });
    await expect(
      AgentDaemon.prototype.forkTaskSession.call(daemonLike, { taskId: "review" }),
    ).rejects.toThrow("can't be forked");
    expect(createTaskRecord).not.toHaveBeenCalled();
  });

  it("runs an edited message in a fork that keeps the opening request and ends before it", async () => {
    const message = (id: string, timestamp: number, text: string) => ({
      id,
      eventId: id,
      taskId: "task-1",
      timestamp,
      type: "user_message",
      payload: { message: text },
    });
    const createTaskRecord = vi.fn().mockReturnValue({
      task: { id: "forked-task", title: "Edit 2 · Original task" },
      derived: {
        route: { intent: "debug", domain: "code", confidence: 0.9, signals: [] },
        strategy: { conversationMode: "task", executionMode: "execute" },
      },
    });
    const cloneForkHistoryEvents = vi.fn();
    const carryUntrustedSources = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue({ queued: false });
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          title: "Original task",
          prompt: "Original prompt",
          workspaceId: "workspace-1",
          source: "manual",
          promptProvenance: "user_typed",
        }),
      },
      getTaskEventsForReplay: vi
        .fn()
        .mockReturnValue([
          message("event-1", 1, "Original prompt"),
          message("event-2", 2, "Second request"),
          message("event-3", 3, "Third request"),
        ]),
      createTaskRecord,
      cloneForkHistoryEvents,
      carryUntrustedSources,
      sendMessage,
      logEvent: vi.fn(),
      logTaskIntentRouted: vi.fn(),
    } as Any);
    const permit = vi.spyOn(claudeCodeTurnPermits, "permitMessage");
    const params = {
      taskId: "task-1",
      branchLabel: "edit 2",
      fromEventId: "event-2",
      initialMessage: "Better second request",
      keepPromptProvenance: true,
      sentFromMainWindow: true,
      rerun: {
        title: "Edit 2 · Original task",
        origin: { taskId: "task-1", messageId: "event-2" },
        before: 2,
        note: "Files changed",
      },
    };

    await AgentDaemon.prototype.forkTaskSession.call(daemonLike, params);

    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Edit 2 · Original task",
        prompt: "Original prompt",
        taskOverrides: expect.objectContaining({
          branchFromTaskId: "task-1",
          branchFromEventId: "event-2",
          branchLabel: "edit 2",
        }),
      }),
    );
    expect(cloneForkHistoryEvents.mock.calls[0][0].events.map((event: Any) => event.id)).toEqual([
      "event-1",
    ]);
    // The new session read what the first one read.
    expect(carryUntrustedSources).toHaveBeenCalledWith("task-1", "forked-task");
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const options = sendMessage.mock.calls[0][4];
    expect(sendMessage.mock.calls[0].slice(0, 2)).toEqual(["forked-task", "Better second request"]);
    expect(options).toMatchObject({
      messageSource: "user",
      returnOnAccepted: true,
      contextNote: "Files changed",
    });
    expect(permit).toHaveBeenCalledWith("forked-task", "Better second request", options.messageId);

    sendMessage.mockRejectedValueOnce(new Error("This model is not signed in."));
    await expect(
      AgentDaemon.prototype.forkTaskSession.call(daemonLike, params),
    ).rejects.toMatchObject({ taskId: "forked-task", message: "This model is not signed in." });

    // A branch that can't be made names the new session too, so it is removed.
    daemonLike.taskRepo.update = vi.fn();
    vi.mocked(checkouts.planForkCheckout).mockResolvedValueOnce({
      config: {},
      commit: "abc",
      open: async () => {
        throw new Error("No space left on device");
      },
    } as Any);
    await expect(
      AgentDaemon.prototype.forkTaskSession.call(daemonLike, params),
    ).rejects.toMatchObject({ taskId: "forked-task", message: "No space left on device" });
    permit.mockRestore();
  });
});
