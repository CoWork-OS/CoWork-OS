import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentDaemon } from "../daemon";
import type { Task } from "../../../shared/types";
import { InFlightWork } from "../../utils/in-flight-work";
import { enforceResponsibilityTaskStart } from "../../automation/responsibility-task-policy";

// This suite isolates shutdown ownership; persisted policy has its own native tests.
vi.mock("../../automation/responsibility-task-policy", () => ({
  enforceResponsibilityTaskStart: vi.fn(async () => {}),
}));

vi.mock("electron", () => ({ app: { getPath: vi.fn().mockReturnValue("/tmp") } }));

describe("daemon shutdown persistence", () => {
  it("owns an outstanding responsibility policy lookup until shutdown drains the starter", async () => {
    let releasePolicy!: () => void;
    const policy = new Promise<void>((resolve) => {
      releasePolicy = resolve;
    });
    vi.mocked(enforceResponsibilityTaskStart).mockImplementationOnce(() => policy);
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      getDatabase: vi.fn(() => ({})),
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      pendingRetries: new Map(),
      pendingTaskImages: new Map(),
      activeTasks: new Map(),
      taskRepo: { findById: vi.fn(), update: vi.fn() },
      finishQueueSlot: vi.fn(),
      logEvent: vi.fn(),
      removeAllListeners: vi.fn(),
    });
    const starter = AgentDaemon.prototype.startTaskImmediate.call(daemon, {
      id: "policy-wait",
      title: "Policy wait",
      prompt: "Wait for policy.",
      status: "pending",
      createdAt: 0,
      updatedAt: 0,
      workspaceId: "fixture",
    } satisfies Task);
    expect(daemon.admittedStartOperations?.size).toBe(1);
    const shutdown = daemon.shutdown();
    releasePolicy();
    await starter;
    await shutdown;
    expect(daemon.admittedStartOperations.size).toBe(0);
    expect(daemon.finishQueueSlot).toHaveBeenCalledWith("policy-wait");
    expect(daemon.activeTasks.size).toBe(0);
  });
  it.each(["completed", "failed", "cancelled", "pending"])(
    "does not interrupt a durable %s task left active in the executor cache",
    async (status) => {
      const executor = {
        isRunning: false,
        hasPendingFollowUps: false,
        saveConversationSnapshot: vi.fn(),
        cancel: vi.fn(async () => undefined),
      };
      const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
        orchestrationGraphEngine: { stop: vi.fn() },
        workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
        pendingApprovals: new Map(),
        pendingDurableApprovalGrants: new Map(),
        pendingInputRequests: new Map(),
        pendingRetries: new Map(),
        pendingTaskImages: new Map(),
        activeTasks: new Map([["task", { status: "active", executor }]]),
        taskRepo: {
          findById: () => ({ id: "task", status, agentConfig: { botConversation: true } }),
          update: vi.fn(),
        },
        logEvent: vi.fn(),
        removeAllListeners: vi.fn(),
      });
      await daemon.shutdown();
      expect(daemon.taskRepo.update).not.toHaveBeenCalled();
      expect(daemon.logEvent).not.toHaveBeenCalledWith(
        "task",
        "task_interrupted",
        expect.anything(),
      );
      expect(executor.saveConversationSnapshot).not.toHaveBeenCalled();
      expect(executor.cancel).toHaveBeenCalledOnce();
    },
  );

  // Live 2026-11-09: a session paused for a reply after a refused command was marked
  // interrupted on quit, resumed on the next launch and re-ran the step without the answer.
  it.each([
    { isRunning: false, interrupted: false },
    { isRunning: true, interrupted: true },
  ])("keeps a paused session paused unless its run is still going: %j", async (state) => {
    const executor = {
      isRunning: state.isRunning,
      hasPendingFollowUps: false,
      saveConversationSnapshot: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      pendingRetries: new Map(),
      pendingTaskImages: new Map(),
      activeTasks: new Map([["task", { status: "active", executor }]]),
      taskRepo: {
        findById: () => ({ id: "task", status: "paused", terminalStatus: "needs_user_action" }),
        update: vi.fn(),
      },
      logEvent: vi.fn(),
      removeAllListeners: vi.fn(),
    });
    await daemon.shutdown();
    expect(executor.saveConversationSnapshot).toHaveBeenCalledOnce();
    expect(
      daemon.logEvent.mock.calls.some((call: unknown[]) => call[1] === "task_interrupted"),
    ).toBe(state.interrupted);
    expect(daemon.taskRepo.update.mock.calls.length > 0).toBe(state.interrupted);
  });

  it.each(["updateTask", "updateTaskStatus"])(
    "%s retires a completed follow-up in the cache",
    (method) => {
      const cached = { status: "active", lastAccessed: 0 };
      const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
        logEvent: vi.fn(),
        activeTasks: new Map([["task", cached]]),
        taskRepo: { findById: () => ({ id: "task", status: "executing" }), update: vi.fn() },
        clearRetryState: vi.fn(),
        clearTimelineTaskState: vi.fn(),
        finishQueueSlotIfTracked: vi.fn(),
      });
      if (method === "updateTask") daemon.updateTask("task", { status: "completed" });
      else daemon.updateTaskStatus("task", "completed");
      expect(cached.status).toBe("completed");
      expect(cached.lastAccessed).toBeGreaterThan(0);
    },
  );

  it.each([
    { isRunning: true, hasPendingFollowUps: false },
    { isRunning: false, hasPendingFollowUps: true },
  ])("still interrupts a pending bot with admitted work: %j", async (state) => {
    const executor = {
      ...state,
      saveConversationSnapshot: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      pendingRetries: new Map(),
      pendingTaskImages: new Map(),
      activeTasks: new Map([["bot", { status: "active", executor }]]),
      taskRepo: {
        findById: () => ({ id: "bot", status: "pending", agentConfig: { botConversation: true } }),
        update: vi.fn(),
      },
      logEvent: vi.fn(),
      removeAllListeners: vi.fn(),
    });
    await daemon.shutdown();
    expect(executor.saveConversationSnapshot).toHaveBeenCalledOnce();
    expect(daemon.taskRepo.update).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({ status: "interrupted" }),
    );
  });

  it.each(["orchestration", "reliability"])(
    "persists interruption even if %s stop throws",
    async (failure) => {
      const events: string[] = [];
      const failIf = (name: string) => () => {
        if (failure === name) throw new Error("fixture stop failure");
      };
      const executor = {
        saveConversationSnapshot: vi.fn(() => events.push("snapshot")),
        cancel: vi.fn(async () => {
          events.push("cancel");
        }),
      };
      const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
        orchestrationGraphEngine: { stop: failIf("orchestration") },
        workSessionProtocolService: {
          getReliabilityService: () => ({ stop: failIf("reliability") }),
        },
        pendingApprovals: new Map(),
        pendingDurableApprovalGrants: new Map(),
        pendingInputRequests: new Map(),
        pendingRetries: new Map(),
        activeTasks: new Map([["task", { status: "active", executor }]]),
        pendingTaskImages: new Map(),
        taskRepo: {
          findById: () => ({
            id: "task",
            status: "executing",
            resultSummary: "Saved task progress. ".repeat(12),
          }),
          update: vi.fn(() => events.push("interrupted")),
        },
        logEvent: vi.fn(),
        removeAllListeners: vi.fn(),
      });
      await expect(daemon.shutdown()).rejects.toThrow("did not reach quiescence");
      expect(events).toEqual(["snapshot", "interrupted", "cancel"]);
      expect(daemon.taskRepo.update).toHaveBeenCalledWith(
        "task",
        expect.objectContaining({ status: "interrupted", terminalStatus: "resume_available" }),
      );
      expect(daemon.activeTasks.size).toBe(1);
    },
  );

  it("shares one shutdown promise and cancels each active executor once", async () => {
    const executor = {
      saveConversationSnapshot: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      pendingRetries: new Map(),
      activeTasks: new Map([["task", { status: "active", executor }]]),
      pendingTaskImages: new Map(),
      taskRepo: {
        findById: () => ({ id: "task", status: "executing" }),
        update: vi.fn(),
      },
      logEvent: vi.fn(),
      removeAllListeners: vi.fn(),
    });

    const first = daemon.shutdown();
    const second = daemon.shutdown();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(executor.cancel).toHaveBeenCalledTimes(1);
    expect(daemon.removeAllListeners).toHaveBeenCalledTimes(1);
  });

  it("drains a delayed queue starter before shutdown releases dependencies", async () => {
    let releaseCollaboration!: (launched: boolean) => void;
    const collaboration = new Promise<boolean>((resolve) => {
      releaseCollaboration = resolve;
    });
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      shutdownRequested: false,
      attemptStore: { hasUncheckpointedEffect: vi.fn(() => false) },
      shouldStartAsQueuedContinuation: vi.fn().mockReturnValue(false),
      applyAgentRoleOverrides: vi.fn((task: Any) => ({ task, changed: false })),
      maybeCaptureMentionedAgentRoleIds: vi.fn(),
      applyRuntimeTaskStrategy: vi.fn((task: Any) => ({
        task,
        route: {
          intent: "execution",
          confidence: 1,
          conversationMode: "execute",
          answerFirst: false,
          signals: [],
          complexity: "low",
          domain: "general",
        },
        agentConfigChanged: false,
        promptChanged: false,
      })),
      applyJevTaskStrategy: vi.fn(async (task: Any) => ({
        task,
        changed: false,
        profileSelected: true,
        status: "skipped",
      })),
      getDatabase: vi.fn(() => ({})),
      maybeLaunchCollaborativeTask: vi.fn(() => collaboration),
      finishQueueSlot: vi.fn(),
      activeTasks: new Map(),
      pendingContinuationTaskIds: new Set(),
      pendingTaskImages: new Map(),
      pendingRetries: new Map(),
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      removeAllListeners: vi.fn(),
    });
    const task = { id: "delayed", title: "Delayed", status: "queued" } as Any;
    daemon.taskRepo = { findById: vi.fn(() => task) };

    const starter = AgentDaemon.prototype.startTaskImmediate.call(daemon, task);
    await vi.waitFor(() => expect(daemon.admittedStartOperations?.size).toBe(1));
    const shutdown = daemon.shutdown();
    releaseCollaboration(false);

    await starter;
    await shutdown;
    expect(daemon.attemptStore.hasUncheckpointedEffect).toHaveBeenCalledWith("delayed", "delayed");
    expect(daemon.activeTasks.size).toBe(0);
    expect(daemon.finishQueueSlot).toHaveBeenCalledWith("delayed");
  });
});

describe("daemon shutdown and background memory work (LOOP-14)", () => {
  function idleDaemon(extra: Record<string, unknown> = {}) {
    return Object.assign(Object.create(AgentDaemon.prototype), {
      orchestrationGraphEngine: { stop: vi.fn() },
      workSessionProtocolService: { getReliabilityService: () => ({ stop: vi.fn() }) },
      pendingApprovals: new Map(),
      pendingDurableApprovalGrants: new Map(),
      pendingInputRequests: new Map(),
      pendingRetries: new Map(),
      pendingTaskImages: new Map(),
      activeTasks: new Map(),
      backgroundMemoryWork: new InFlightWork(),
      taskRepo: { findById: () => null, update: vi.fn() },
      logEvent: vi.fn(),
      removeAllListeners: vi.fn(),
      ...extra,
    });
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits for in-flight learning before shutdown completes", async () => {
    vi.useFakeTimers();
    const daemon = idleDaemon();
    let finishLearning!: () => void;
    const learning = new Promise<void>((resolve) => (finishLearning = resolve));
    void daemon.trackBackgroundWork(learning);

    let done = false;
    const shutdown = daemon.shutdown().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toBe(false);
    expect(daemon.removeAllListeners).not.toHaveBeenCalled();

    finishLearning();
    await vi.advanceTimersByTimeAsync(0);
    await shutdown;
    expect(done).toBe(true);
  });

  it("bounds the wait so stuck background work cannot hold shutdown", async () => {
    vi.useFakeTimers();
    const daemon = idleDaemon();
    void daemon.trackBackgroundWork(new Promise<void>(() => undefined));
    let done = false;
    const shutdown = daemon.shutdown().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(AgentDaemon.BACKGROUND_WORK_DRAIN_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await shutdown;
    expect(done).toBe(true);
  });
});
