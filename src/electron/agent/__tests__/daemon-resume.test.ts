import { afterEach, describe, expect, it, vi } from "vitest";

import { QUEUED_MESSAGE_DELETED } from "../../../shared/queued-task-input";
import { TranscriptStore } from "../../memory/TranscriptStore";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { HELD_AFTER_RESTART_MESSAGE } from "../claude-code/resume";
import { AgentDaemon, orphanedTaskRecovery } from "../daemon";

function createDaemonLike(overrides?: Partial<Any>) {
  return Object.assign(Object.create(AgentDaemon.prototype), {
    attemptStore: { openForTask: () => [] },
    activeTasks: new Map([
      [
        "task-1",
        {
          lastAccessed: 0,
          status: "idle",
          executor: {
            resume: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    ]),
    taskRepo: {
      update: vi.fn(),
      findById: vi.fn().mockReturnValue({
        id: "task-1",
        status: "paused",
        completedAt: null,
        terminalStatus: null,
      }),
    },
    updateTaskStatus: vi.fn(),
    logEvent: vi.fn(),
    ...overrides,
  }) as Any;
}

describe("AgentDaemon bounded resume history", () => {
  afterEach(() => vi.restoreAllMocks());

  it("includes a deleted receipt even when the replay cursor is past it", () => {
    const deleted = {
      id: "receipt",
      timestamp: 1,
      type: "user_message",
      payload: {
        messageId: "remove",
        deliveryMode: "follow_up",
        failureCode: QUEUED_MESSAGE_DELETED,
      },
    };
    const snapshot = {
      id: "snapshot",
      timestamp: 2,
      type: "conversation_snapshot",
      payload: { queues: { pendingFollowUps: [{ messageId: "remove" }] } },
    };
    const daemon = createDaemonLike({
      eventRepo: {
        findLatestConversationSnapshot: () => snapshot,
        findByTaskIdAndTypes: (_id: string, types: string[]) =>
          types.includes("user_message") ? [deleted] : [],
        findReplayTailAfterCursor: () => [],
      },
    });
    expect(daemon.getTaskEventsForResume("task-1", "/workspace", undefined, null)).toEqual([
      deleted,
      snapshot,
    ]);
  });

  it("refuses deletion during Send now even before the receipt changes", async () => {
    const daemon = createDaemonLike({
      activeTasks: new Map([["task-1", { executor: { queuedMessageState: () => "sending" } }]]),
    });
    await expect(
      daemon.deleteQueuedTaskInput({
        taskId: "task-1",
        kind: "follow_up",
        id: "sending",
        expectedRevision: 0,
        expectedMessage: "hello",
      }),
    ).rejects.toThrow(/already sent/);
  });

  it("uses the supplied checkpoint result even when the guarded read returned null", () => {
    const read = vi.spyOn(TranscriptStore, "loadCheckpointSync").mockReturnValue(null);
    const daemon = createDaemonLike({
      eventRepo: {
        findLatestConversationSnapshot: () => undefined,
        findByTaskIdAndTypes: () => [],
      },
    });
    expect(daemon.getTaskEventsForResume("task-1", "/workspace", () => true, null)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("backfills inclusive completion boundaries once and reloads only after rewriting payloads", () => {
    const events = [
      {
        id: "end",
        seq: 4,
        timestamp: 2,
        type: "timeline_step_finished",
        legacyType: "task_completed",
        payload: {},
      },
      { id: "start", seq: 1, timestamp: 10, type: "timeline_step_started", stepId: "s" },
      {
        id: "first",
        seq: 2,
        timestamp: 11,
        type: "timeline_step_finished",
        payload: { legacyType: "task_completed" },
      },
      { id: "error", seq: 2, timestamp: 12, type: "timeline_error", payload: { rejectedSeq: 1 } },
      { id: "finish", seq: 3, timestamp: 13, type: "timeline_step_finished", stepId: "s" },
      {
        id: "extra",
        seq: 4,
        timestamp: 14,
        type: "timeline_step_updated",
        status: "blocked",
        payload: { gate: "key_claim_evidence_gate" },
      },
    ];
    const findByTaskId = vi.fn(() => events);
    const updatePayloadById = vi.fn((id, payload) => {
      events.find((event) => event.id === id)!.payload = payload;
    });
    const daemon = createDaemonLike({
      eventRepo: { findByTaskId, updatePayloadById },
      completionTelemetryBackfilledTaskIds: new Set(),
    });
    daemon.getTaskEventsForReplay("task-1");
    expect(findByTaskId).toHaveBeenCalledTimes(2);
    expect(updatePayloadById).toHaveBeenCalledTimes(2);
    expect(updatePayloadById).toHaveBeenCalledWith(
      "first",
      expect.objectContaining({
        telemetry: expect.objectContaining({
          timeline_event_drop_rate: 1 / 3,
          evidence_gate_fail_count: 0,
        }),
      }),
    );
    expect(updatePayloadById).toHaveBeenCalledWith(
      "end",
      expect.objectContaining({
        telemetry: expect.objectContaining({
          timeline_event_drop_rate: 1 / 6,
          step_state_mismatch_rate: 0,
          evidence_gate_fail_count: 1,
        }),
      }),
    );
    daemon.completionTelemetryBackfilledTaskIds.clear();
    expect(daemon.getTaskEventsForReplay("task-1")).toEqual(events);
    expect(findByTaskId).toHaveBeenCalledTimes(3);
    expect(updatePayloadById).toHaveBeenCalledTimes(2);
  });

  it("keeps the timestamp boundary for rows missing sequence numbers", () => {
    const updatePayloadById = vi.fn();
    const daemon = createDaemonLike({
      eventRepo: {
        updatePayloadById,
        findByTaskId: () => [
          {
            id: "a",
            seq: 2,
            timestamp: 10,
            type: "timeline_step_finished",
            legacyType: "task_completed",
          },
          { id: "missing", timestamp: 11, type: "timeline_error", payload: { rejectedSeq: 1 } },
          {
            id: "b",
            seq: 3,
            timestamp: 12,
            type: "timeline_step_finished",
            legacyType: "task_completed",
          },
        ],
      },
    });
    daemon.backfillTaskCompletionTelemetry("task-1");
    expect(
      updatePayloadById.mock.calls.map(([, p]) => p.telemetry.timeline_event_drop_rate),
    ).toEqual([0, 1 / 3]);
  });

  it.each([
    ["pruned", null, 18],
    [
      "retained before the DB snapshot",
      { order: 12, timestamp: 1_700_000_000_012, id: "anchor" },
      12,
    ],
    [
      "retained after the DB snapshot",
      { order: 20, timestamp: 1_700_000_000_020, id: "anchor" },
      20,
    ],
  ] as const)(
    "supplies the DB snapshot and pending turn when the checkpoint anchor is %s",
    (_case, anchor, expectedOrder) => {
      const snapshot = {
        id: "compacted",
        type: "conversation_snapshot",
        seq: 18,
        timestamp: 1_700_000_000_018,
      };
      const pending = {
        id: "pending",
        type: "user_message",
        seq: 21,
        timestamp: 1_700_000_000_021,
        payload: { messageId: "follow-up", deliveryStatus: "queued" },
      };
      const readGuard = () => true;
      const checkpointRead = vi.spyOn(TranscriptStore, "loadCheckpointSync").mockReturnValue({
        sourceEventId: "anchor",
        sourceTimestamp: anchor?.timestamp ?? 1_700_000_000_012,
      });
      const eventRepo = {
        findLatestConversationSnapshot: () => snapshot,
        findByTaskIdAndTypes: () => [],
        findEventCursorById: () => anchor,
        findReplayTailAfterCursor: vi.fn((_id, cursor) =>
          [snapshot, pending].filter((event) => event.seq > cursor.order),
        ),
      };
      const events = (AgentDaemon.prototype as Any).getTaskEventsForResume.call(
        { eventRepo },
        "task-1",
        "/workspace",
        readGuard,
      );
      expect(checkpointRead).toHaveBeenCalledWith("/workspace", "task-1", readGuard);
      expect(eventRepo.findReplayTailAfterCursor).toHaveBeenCalledWith(
        "task-1",
        expect.objectContaining({ order: expectedOrder }),
        expect.arrayContaining(["user_message"]),
        200,
      );
      expect(events).toEqual([snapshot, pending]);
    },
  );
});

describe("AgentDaemon.getTaskEventsForResume after another runtime", () => {
  it.each([
    ["before", 5, true],
    ["after", 1, false],
  ])("reads everything said when state was saved %s the return", (_case, returnSeq, whole) => {
    const event = (id: string, type: string, seq: number, payload = {}) =>
      ({ id, type, seq, timestamp: seq, payload }) as Any;
    const snapshot = event("saved", "conversation_snapshot", 3);
    const returned = event("back", "log", returnSeq, { leftExternalRuntime: true });
    const said = event("said", "assistant_message", 2, { message: "Said elsewhere" });
    const eventRepo = {
      findLatestConversationSnapshot: () => snapshot,
      findByTaskIdAndTypes: (_id: string, types: string[]) =>
        [returned, said].filter((item) => types.includes(item.type)),
      findReplayTailAfterCursor: () => [],
    };
    const events = (AgentDaemon.prototype as Any).getTaskEventsForResume.call(
      { eventRepo },
      "task-1",
      "/workspace",
      () => true,
      null,
    );
    expect(events.includes(said)).toBe(whole);
    expect(events).toContain(returned);
  });
});

describe("AgentDaemon.resumeTask", () => {
  it.each(["interrupted", "paused"])(
    "restores an executor-less %s task from durable state",
    async (status) => {
      const task = { id: "task-1", status, terminalStatus: "resume_available" };
      const daemon = createDaemonLike({
        activeTasks: new Map(),
        taskRepo: {
          findById: vi.fn(() => ({ ...task })),
          update: vi.fn((_id: string, updates: Any) => Object.assign(task, updates)),
        },
        resumeInterruptedTask: vi.fn().mockResolvedValue(undefined),
      });
      expect(await AgentDaemon.prototype.resumeTask.call(daemon, task.id)).toBe(true);
      expect(daemon.resumeInterruptedTask).toHaveBeenCalledWith({ ...task, status: "interrupted" });
    },
  );
  it("fails interrupted resume when the required worktree is missing", async () => {
    const task = {
      id: "task-missing-worktree",
      status: "interrupted",
      workspaceId: "workspace-1",
      agentConfig: { requireWorktree: true, worktreeMode: "worktree" },
    };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      shutdownRequested: false,
      attemptStore: { openForTask: () => [], hasUncheckpointedEffect: () => false },
      taskRepo: { findById: vi.fn().mockReturnValue(task), update: vi.fn() },
      workspaceRepo: {
        findById: vi
          .fn()
          .mockReturnValue({ id: "workspace-1", path: "/tmp/base", permissions: {} }),
      },
      applyTaskWorkspaceOverrides: vi.fn((_task: Any, workspace: Any) => workspace),
      getTaskEventsForResume: vi
        .fn()
        .mockReturnValue([
          { type: "plan_created", payload: { plan: { description: "p", steps: [] } } },
        ]),
      getTaskEventsForReplay: vi.fn().mockReturnValue([]),
      isLegacyEventType: vi.fn((event: Any, type: string) => event.type === type),
      resolveLegacyEventType: vi.fn((event: Any) => event.type),
      applyAgentRoleOverrides: vi.fn((value: Any) => ({ task: value })),
      withLegacyTeamWorkItemLane: vi.fn((value: Any) => value),
      logEvent: vi.fn(),
      queueManager: { enqueue: vi.fn() },
    });

    await expect(
      AgentDaemon.prototype["resumeInterruptedTask"].call(daemonLike, task),
    ).rejects.toThrow(/isolated worktree.*missing/i);
    expect(daemonLike.queueManager.enqueue).not.toHaveBeenCalled();
  });

  it("fails manual continuation when the required worktree is missing", () => {
    const task = {
      id: "task-missing-worktree-continuation",
      workspaceId: "workspace-1",
      agentConfig: { requireWorktree: true, worktreeMode: "worktree" },
    };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: { update: vi.fn() },
      workspaceRepo: {
        findById: vi
          .fn()
          .mockReturnValue({ id: "workspace-1", path: "/tmp/base", permissions: {} }),
      },
      applyAgentRoleOverrides: vi.fn((value: Any) => ({ task: value })),
      withLegacyTeamWorkItemLane: vi.fn((value: Any) => value),
      isLegacyEventType: vi.fn((event: Any, type: string) => event.type === type),
    });
    const events = [{ type: "plan_created", payload: { plan: { description: "p", steps: [] } } }];

    expect(() =>
      AgentDaemon.prototype["createContinuationExecutor"].call(daemonLike, task, events),
    ).toThrow(/isolated worktree.*missing/i);
  });

  it("does not reopen a task that is already terminal", async () => {
    const daemonLike = createDaemonLike({
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          status: "executing",
          completedAt: Date.now(),
          terminalStatus: "ok",
        }),
      },
    });

    const resumed = await AgentDaemon.prototype.resumeTask.call(daemonLike, "task-1");

    expect(resumed).toBe(false);
    expect(daemonLike.updateTaskStatus).not.toHaveBeenCalled();
    expect(daemonLike.logEvent).not.toHaveBeenCalled();
    expect(daemonLike.activeTasks.get("task-1")?.executor.resume).not.toHaveBeenCalled();
  });

  it("skips duplicate executing writes when the task is already executing", async () => {
    const daemonLike = createDaemonLike({
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "task-1",
          status: "executing",
          completedAt: null,
          terminalStatus: null,
        }),
      },
    });

    const resumed = await AgentDaemon.prototype.resumeTask.call(daemonLike, "task-1");

    expect(resumed).toBe(true);
    expect(daemonLike.updateTaskStatus).not.toHaveBeenCalled();
    expect(daemonLike.logEvent).not.toHaveBeenCalled();
    expect(daemonLike.activeTasks.get("task-1")?.executor.resume).toHaveBeenCalledTimes(1);
  });

  it("resumes a paused task and marks it executing once", async () => {
    const daemonLike = createDaemonLike();

    const resumed = await AgentDaemon.prototype.resumeTask.call(daemonLike, "task-1");

    expect(resumed).toBe(true);
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith("task-1", { status: "executing" });
    expect(daemonLike.logEvent).toHaveBeenCalledWith("task-1", "task_resumed", {
      message: "Task resumed",
    });
    expect(daemonLike.activeTasks.get("task-1")?.executor.resume).toHaveBeenCalledTimes(1);
  });

  it("reconstructs a paused task after its executor was lost on restart", async () => {
    const task = { id: "task-1", status: "paused", completedAt: null, terminalStatus: null };
    const daemonLike = createDaemonLike({
      activeTasks: new Map(),
      taskRepo: {
        findById: vi.fn(() => ({ ...task })),
        update: vi.fn((_id: string, updates: Any) => Object.assign(task, updates)),
      },
      resumeInterruptedTask: vi.fn().mockResolvedValue(undefined),
    });

    const resumed = await AgentDaemon.prototype.resumeTask.call(daemonLike, task.id);

    expect(resumed).toBe(true);
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(task.id, { status: "interrupted" });
    expect(daemonLike.resumeInterruptedTask).toHaveBeenCalledWith({
      ...task,
      status: "interrupted",
    });
  });

  it("keeps a paused task recoverable when checkpoint reconstruction fails", async () => {
    const task = { id: "task-1", status: "paused", completedAt: null, terminalStatus: null };
    const daemonLike = createDaemonLike({
      activeTasks: new Map(),
      taskRepo: {
        findById: vi.fn(() => ({ ...task })),
        update: vi.fn((_id: string, updates: Any) => Object.assign(task, updates)),
      },
      resumeInterruptedTask: vi.fn().mockRejectedValue(new Error("checkpoint unavailable")),
    });

    await expect(AgentDaemon.prototype.resumeTask.call(daemonLike, task.id)).rejects.toThrow(
      "checkpoint unavailable",
    );
    expect(daemonLike.taskRepo.update).toHaveBeenNthCalledWith(1, task.id, {
      status: "interrupted",
    });
    expect(daemonLike.taskRepo.update).toHaveBeenNthCalledWith(2, task.id, { status: "paused" });
  });
});

describe("a Claude Code session after a restart", () => {
  const task = {
    id: "claude-held",
    status: "interrupted",
    workspaceId: "ws",
    agentConfig: { externalRuntime: { ...CLAUDE_CODE_RUNTIME_CONFIG } },
  };
  const create = () =>
    createDaemonLike({
      activeTasks: new Map(),
      taskRepo: { findById: vi.fn(() => ({ ...task })), update: vi.fn() },
      workspaceRepo: { findById: vi.fn(() => undefined) },
      updateTask: vi.fn(),
      finishQueueSlotIfTracked: vi.fn(),
    });

  it("waits for the person instead of starting or failing", async () => {
    const daemon = create();
    await (AgentDaemon.prototype as Any).resumeInterruptedTask.call(daemon, { ...task });
    expect(daemon.updateTask).toHaveBeenCalledWith(task.id, { error: HELD_AFTER_RESTART_MESSAGE });
    expect(daemon.finishQueueSlotIfTracked).toHaveBeenCalledWith(task.id);
    expect(daemon.workspaceRepo.findById).not.toHaveBeenCalled();
  });

  it("goes on only for a Resume by the person, and drops an unused one", async () => {
    const daemon = create();
    daemon.resumeInterruptedTask = (AgentDaemon.prototype as Any).resumeInterruptedTask;
    await AgentDaemon.prototype.resumeTask.call(daemon, task.id);
    expect(daemon.workspaceRepo.findById).not.toHaveBeenCalled();
    await expect(
      AgentDaemon.prototype.resumeTask.call(daemon, task.id, { byPerson: true }),
    ).rejects.toThrow("Workspace ws not found");
    expect(claudeCodeTurnPermits.hasResume(task.id)).toBe(false);
  });

  it("closes the interrupted message and names those that were still waiting", async () => {
    const row = (id: string, message: string, deliveryStatus: string, more = {}) => ({
      id,
      payload: { message, messageId: id, deliveryMode: "follow_up", deliveryStatus, ...more },
    });
    const rows = [
      { id: "first", payload: { message: "Make a video" } },
      row("m1", "Add a scene", "accepted", { providerDispatchStatus: "pending" }),
      row("m2", "Add music", "started", { sentInWindow: true }),
      row("m3", "From a phone", "queued"),
    ];
    const daemon = createDaemonLike({
      eventRepo: {
        findByTaskIdAndTypes: () => rows,
        updatePayloadById: (id: string, payload: Any) => {
          rows.find((entry) => entry.id === id)!.payload = payload;
        },
      },
      emitTaskEvent: vi.fn(),
      timelineRowsCommitted: vi.fn(async () => {}),
    });
    // Only what was sent from the window follows; Resume must not start a remote message.
    expect(await daemon.takeMessagesAtRestart(task.id)).toEqual({
      interrupted: { message: "Add a scene", messageId: "m1" },
      waiting: [{ message: "Add music", messageId: "m2" }],
    });
    expect(rows[1].payload).toMatchObject({ providerDispatchStatus: "completed" });
    expect(daemon.isQueuedUserFollowUpProviderDispatchRecoverable(task.id, "m1")).toBe(false);
  });
});

describe("interrupted turn discard fencing", () => {
  it.each([
    { status: "executing", updatedAt: 1 },
    { status: "interrupted", updatedAt: 2 },
  ])("rejects a stale discard before cleanup ($status, revision $updatedAt)", async (task) => {
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: { findById: () => ({ id: "task-1", ...task }), update: vi.fn() },
      applicationExecutionService: { cancelForTask: vi.fn() },
      logEvent: vi.fn(),
    });
    await expect(daemon.discardInterruptedTask("task-1", 1)).rejects.toThrow(/changed or resumed/);
    expect(daemon.taskRepo.update).not.toHaveBeenCalled();
    expect(daemon.applicationExecutionService.cancelForTask).not.toHaveBeenCalled();
  });
  it("claims the interrupted generation before asynchronous cleanup and refuses resume", async () => {
    let task = { id: "task-1", status: "interrupted", updatedAt: 1 };
    let release!: () => void;
    const cleanup = new Promise<void>((resolve) => {
      release = resolve;
    });
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: () => task,
        update: (_id: string, updates: Any) => {
          task = { ...task, ...updates };
        },
      },
      activeTasks: new Map(),
      pendingContinuationTaskIds: new Set(),
      applicationExecutionService: { cancelForTask: vi.fn(() => cleanup) },
      orchestrationGraphEngine: { cancelRunForRootTask: vi.fn(async () => undefined) },
      queueManager: { cancelQueuedTask: () => false },
      settleRunningTaskCancellation: vi.fn(async () => undefined),
      logEvent: vi.fn(),
    });
    const discard = daemon.discardInterruptedTask("task-1", 1);
    expect(daemon.interruptedDiscards.has("task-1")).toBe(true);
    expect(await daemon.resumeTask("task-1")).toBe(false);
    release();
    await discard;
    expect(daemon.settleRunningTaskCancellation).toHaveBeenCalledTimes(1);
    expect(daemon.interruptedDiscards.size).toBe(0);
  });
});

describe("orphaned task recovery after a crash", () => {
  const typed = { promptProvenance: "user_typed" as const, agentConfig: {} };

  it("resumes saved work, or skips it for background and system tasks", () => {
    expect(orphanedTaskRecovery({ hasSavedState: true, resumesOnStartup: true, task: typed })).toBe(
      "resume",
    );
    expect(
      orphanedTaskRecovery({ hasSavedState: true, resumesOnStartup: false, task: typed }),
    ).toBe("skip");
  });

  it("pauses a request typed in the app that saved nothing, for the person to resume", () => {
    expect(
      orphanedTaskRecovery({ hasSavedState: false, resumesOnStartup: true, task: typed }),
    ).toBe("await_user");
    expect(
      orphanedTaskRecovery({
        hasSavedState: false,
        resumesOnStartup: true,
        task: { ...typed, promptProvenance: "user_spoken" },
      }),
    ).toBe("await_user");
  });

  it.each([
    { promptProvenance: undefined, agentConfig: {} },
    { promptProvenance: "user_typed" as const, agentConfig: { originChannel: "whatsapp" } },
    { promptProvenance: "user_typed" as const, agentConfig: { gatewayContext: "private" } },
  ])("fails work that nobody typed in the app when nothing was saved: %j", (task) => {
    expect(
      orphanedTaskRecovery({ hasSavedState: false, resumesOnStartup: true, task: task as Any }),
    ).toBe("fail");
  });

  it("fails background work that saved nothing", () => {
    expect(
      orphanedTaskRecovery({ hasSavedState: false, resumesOnStartup: false, task: typed }),
    ).toBe("fail");
  });

  it("never resumes the task of a live session", () => {
    const daemon = Object.create(AgentDaemon.prototype) as Any;
    const live = {
      id: "live-1",
      status: "interrupted",
      source: "manual",
      title: "Live · Notes",
      promptProvenance: "user_spoken",
      agentConfig: { liveSession: true },
    };
    expect(daemon.shouldResumeTaskOnStartup(live)).toBe(false);
  });
});
