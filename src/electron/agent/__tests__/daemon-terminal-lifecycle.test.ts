import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";

describe("AgentDaemon terminal lifecycle helpers", () => {
  it.each([undefined, "refusal"] as const)(
    "releases a running queue slot and retains the stop reason when a task fails (%s)",
    (providerStop) => {
      const taskState = {
        id: "task-generic-failure",
        status: "executing",
        workspaceId: "workspace-1",
      };
      const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
        taskRepo: {
          findById: vi.fn().mockReturnValue(taskState),
          update: vi.fn(),
        },
        logEvent: vi.fn(),
        queueManager: {
          isRunning: vi.fn().mockReturnValue(true),
          isQueued: vi.fn().mockReturnValue(false),
          cancelQueuedTask: vi.fn(),
        },
        activeTasks: new Map(),
        finishQueueSlot: vi.fn(),
        cleanupPendingApprovalsForTask: vi.fn(),
        calculateLatestRunDurationMs: vi.fn(() => 123),
        clearTimelineTaskState: vi.fn(),
        clearRetryState: vi.fn(),
        teamOrchestrator: null,
      }) as Any;

      AgentDaemon.prototype.updateTask.call(daemonLike, taskState.id, {
        status: "failed",
        providerStop,
        error: "completion guard failed",
      });

      expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(taskState.id, {
        status: "failed",
        terminalStatus: "failed",
        ...(providerStop ? { providerStop } : {}),
        outcomeReason: providerStop ? "provider_refusal" : "failed",
        completedAt: expect.any(Number),
        lastRunDurationMs: 123,
        error: "completion guard failed",
      });
      expect(daemonLike.finishQueueSlot).toHaveBeenCalledWith(taskState.id);
      expect(daemonLike.finishQueueSlot).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["cancelled", "failed"] as const)(
    "removes a queued task before releasing its slot when it becomes %s",
    (status) => {
      const taskState = {
        id: "task-queued-failure",
        status: "queued",
        workspaceId: "workspace-1",
      };
      const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
        taskRepo: {
          findById: vi.fn().mockReturnValue(taskState),
          update: vi.fn(),
        },
        logEvent: vi.fn(),
        queueManager: {
          isRunning: vi.fn().mockReturnValue(false),
          isQueued: vi.fn().mockReturnValue(true),
          cancelQueuedTask: vi.fn(),
        },
        activeTasks: new Map(),
        finishQueueSlot: vi.fn(),
        cleanupPendingApprovalsForTask: vi.fn(),
        calculateLatestRunDurationMs: vi.fn(() => 123),
        clearTimelineTaskState: vi.fn(),
        clearRetryState: vi.fn(),
        teamOrchestrator: null,
      }) as Any;

      AgentDaemon.prototype.updateTask.call(daemonLike, taskState.id, {
        status,
      });

      expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
        taskState.id,
        expect.objectContaining({ status }),
      );
      expect(daemonLike.queueManager.cancelQueuedTask).toHaveBeenCalledWith(taskState.id);
      expect(daemonLike.finishQueueSlot).toHaveBeenCalledWith(taskState.id);
      expect(daemonLike.finishQueueSlot).toHaveBeenCalledTimes(1);
      expect(daemonLike.queueManager.cancelQueuedTask).toHaveBeenCalledBefore(
        daemonLike.finishQueueSlot,
      );
    },
  );

  it("times a follow-up run from its own start", () => {
    const duration = (end: number, events: unknown[]) =>
      (AgentDaemon.prototype as Any).calculateLatestRunDurationMs.call(
        Object.create(AgentDaemon.prototype),
        "task",
        end,
        1_000,
        events,
      );
    const event = (timestamp: number, type: string, payload = {}) => ({ timestamp, type, payload });
    const opened = event(500_000, "task_resumed", { newRunStarted: true });
    // The message that asked for the run is stored under the previous one, so it is not here.
    expect(duration(530_000, [opened])).toBe(30_000);
    // A message sent meanwhile does not start the run again.
    expect(duration(560_000, [opened, event(550_000, "user_message")])).toBe(60_000);
    // The first run has no such event.
    expect(duration(9_000, [event(2_000, "user_message")])).toBe(7_000);
    // Neither does an earlier run's start count for a later one.
    expect(
      duration(900_000, [opened, event(600_000, "task_completed"), event(880_000, "user_message")]),
    ).toBe(20_000);
  });

  it("reopens a terminal task when a follow-up starts a new run", () => {
    const reopenedTask = {
      id: "task-follow-up",
      status: "executing",
      completedAt: undefined,
      terminalStatus: undefined,
      lastRunDurationMs: undefined,
    };
    const previous = {
      id: "task-follow-up",
      status: "completed",
      completedAt: 10_000,
      terminalStatus: "ok",
      lastRunDurationMs: 9_000,
    };
    let current: unknown = previous;
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      attemptStore: { openForTask: () => [] },
      taskRepo: {
        findById: vi.fn(() => current),
        update: vi.fn(() => {
          current = reopenedTask;
        }),
      },
      clearRetryState: vi.fn(),
      clearTimelineTaskState: vi.fn(),
      logEvent: vi.fn(),
    }) as Any;

    const result = AgentDaemon.prototype.beginFollowUpRun.call(daemonLike, "task-follow-up");

    expect(result).toBe(reopenedTask);
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith("task-follow-up", {
      status: "executing",
      error: undefined,
      completedAt: undefined,
      lastRunDurationMs: undefined,
      terminalStatus: undefined,
      failureClass: undefined,
      awaitingUserInputReasonCode: undefined,
    });
    expect(daemonLike.clearRetryState).toHaveBeenCalledWith("task-follow-up");
    expect(daemonLike.clearTimelineTaskState).toHaveBeenCalledWith("task-follow-up");
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-follow-up",
      "task_resumed",
      expect.objectContaining({
        newRunStarted: true,
        previousStatus: "completed",
      }),
    );
  });

  it("uses activity span when latest user message would make duration collapse to zero", () => {
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      eventRepo: {
        findByTaskId: vi.fn().mockReturnValue([
          {
            id: "u1",
            taskId: "task-duration",
            timestamp: 1_000,
            type: "user_message",
            payload: {},
          },
          { id: "t1", taskId: "task-duration", timestamp: 2_000, type: "tool_call", payload: {} },
          {
            id: "t2",
            taskId: "task-duration",
            timestamp: 326_000,
            type: "tool_result",
            payload: {},
          },
          {
            id: "u2",
            taskId: "task-duration",
            timestamp: 327_000,
            type: "user_message",
            payload: {},
          },
        ]),
      },
    }) as Any;

    const durationMs = (AgentDaemon.prototype as Any).calculateLatestRunDurationMs.call(
      daemonLike,
      "task-duration",
      327_000,
      1_000,
    );

    expect(durationMs).toBe(324_000);
  });

  it("keeps a paused task partial when the user accepts current progress", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-paused",
          status: "paused",
          createdAt: 1_000,
          terminalStatus: "needs_user_action",
          resultSummary: "Draft and analysis are already usable.",
          bestKnownOutcome: {
            capturedAt: Date.now(),
            resultSummary: "Draft and analysis are already usable.",
            confidence: "medium",
          },
        }),
        update: vi.fn(),
      },
      eventRepo: {
        findByTaskId: vi.fn().mockReturnValue([]),
      },
      inputRequestRepo: {
        findPendingByTaskId: vi.fn().mockReturnValue([]),
      },
      pendingInputRequests: new Map(),
      pendingContinuationTaskIds: new Set(["task-paused"]),
      activeTasks: new Map([
        [
          "task-paused",
          {
            status: "active",
            lastAccessed: 0,
            executor: { cancel },
          },
        ],
      ]),
      cleanupPendingApprovalsForTask: vi.fn(),
      clearRetryState: vi.fn(),
      clearTimelineTaskState: vi.fn(),
      finishQueueSlot: vi.fn(),
      logEvent: vi.fn(),
      teamOrchestrator: null,
    }) as Any;

    await AgentDaemon.prototype.wrapUpTask.call(daemonLike, "task-paused");

    expect(cancel).toHaveBeenCalledWith("user");
    expect(daemonLike.pendingContinuationTaskIds.has("task-paused")).toBe(false);
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-paused",
      expect.objectContaining({
        status: "completed",
        error: null,
        terminalStatus: "partial_success",
        failureClass: "user_blocker",
        resultSummary: expect.stringContaining("Draft and analysis are already usable."),
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-paused",
      "task_completed",
      expect.objectContaining({
        message: "Task stopped by user; current progress accepted.",
        terminalStatus: "partial_success",
        terminalStatusReason: "user_accepted_current_progress",
      }),
    );
    expect(daemonLike.clearRetryState).toHaveBeenCalledWith("task-paused");
    expect(daemonLike.finishQueueSlot).toHaveBeenCalledWith("task-paused");
  });

  it("does not turn a verification-blocked pause into an unverified success", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-verification-paused",
          status: "paused",
          createdAt: 1_000,
          terminalStatus: "needs_user_action",
          bestKnownOutcome: {
            capturedAt: Date.now(),
            resultSummary: "Succeeded. Created the requested file.",
            outputSummary: {
              created: ["qa-output.txt"],
              outputCount: 1,
              folders: ["."],
            },
            confidence: "high",
          },
        }),
        update: vi.fn(),
      },
      eventRepo: {
        findByTaskId: vi.fn().mockReturnValue([
          {
            id: "prompt",
            taskId: "task-verification-paused",
            timestamp: 1_000,
            type: "user_message",
            payload: { message: "Create and verify qa-output.txt" },
          },
          {
            id: "pause",
            taskId: "task-verification-paused",
            timestamp: 2_000,
            type: "timeline_step_updated",
            legacyType: "task_paused",
            payload: {
              message: "Verification failed: the file contains incorrect content.",
              reason: "user_action_required_failure",
            },
          },
        ]),
      },
      inputRequestRepo: {
        findPendingByTaskId: vi.fn().mockReturnValue([]),
      },
      pendingInputRequests: new Map(),
      pendingContinuationTaskIds: new Set(),
      activeTasks: new Map([
        [
          "task-verification-paused",
          {
            status: "active",
            lastAccessed: 0,
            executor: { cancel },
          },
        ],
      ]),
      cleanupPendingApprovalsForTask: vi.fn(),
      clearRetryState: vi.fn(),
      clearTimelineTaskState: vi.fn(),
      finishQueueSlot: vi.fn(),
      logEvent: vi.fn(),
      teamOrchestrator: null,
    }) as Any;

    await AgentDaemon.prototype.wrapUpTask.call(daemonLike, "task-verification-paused");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-verification-paused",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
        failureClass: "required_verification",
        resultSummary: expect.stringContaining("did not reach a verified success"),
        bestKnownOutcome: expect.objectContaining({
          terminalStatus: "partial_success",
          failureClass: "required_verification",
        }),
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-verification-paused",
      expect.objectContaining({
        terminalStatus: "ok",
        resultSummary: expect.stringContaining("Succeeded."),
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-verification-paused",
      "task_completed",
      expect.objectContaining({
        terminalStatus: "partial_success",
        resultSummary: expect.stringContaining("Verification blocker"),
      }),
    );
  });

  it("cancelTaskRecord persists cancelled status and emits canonical terminal events", async () => {
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-cancelled",
          status: "executing",
          createdAt: 1_000,
        }),
        update: vi.fn(),
      },
      eventRepo: {
        findByTaskId: vi.fn().mockReturnValue([]),
      },
      approvalRepo: {
        update: vi.fn(),
      },
      clearRetryState: vi.fn(),
      clearTimelineTaskState: vi.fn(),
      activeTasks: new Map([
        [
          "task-cancelled",
          {
            status: "active",
            lastAccessed: 0,
          },
        ],
      ]),
      pendingApprovals: new Map(),
      logEvent: vi.fn(),
      teamOrchestrator: null,
    }) as Any;

    await AgentDaemon.prototype.cancelTaskRecord.call(
      daemonLike,
      "task-cancelled",
      "Task was stopped by user",
    );

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-cancelled",
      expect.objectContaining({
        status: "cancelled",
        completedAt: expect.any(Number),
        error: null,
        terminalStatus: undefined,
        failureClass: undefined,
      }),
    );
    expect(daemonLike.clearRetryState).toHaveBeenCalledWith("task-cancelled");
    expect(daemonLike.clearTimelineTaskState).toHaveBeenCalledWith("task-cancelled");
    expect(daemonLike.clearTimelineTaskState.mock.invocationCallOrder[0]).toBeGreaterThan(
      daemonLike.logEvent.mock.invocationCallOrder.at(-1),
    );
    expect(daemonLike.activeTasks.get("task-cancelled")).toEqual(
      expect.objectContaining({
        status: "completed",
        lastAccessed: expect.any(Number),
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenNthCalledWith(
      2,
      "task-cancelled",
      "task_status",
      expect.objectContaining({
        status: "cancelled",
        message: "Task was stopped by user",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenNthCalledWith(
      1,
      "task-cancelled",
      "task_cancelled",
      expect.objectContaining({
        message: "Task was stopped by user",
      }),
    );
  });
});
