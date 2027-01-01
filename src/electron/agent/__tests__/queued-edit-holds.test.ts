import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentDaemon } from "../daemon";
import {
  QUEUED_EDIT_LEASE_MS,
  QueuedEditHolds,
  nextUnheldFollowUp,
  queuedEditHolds,
  waitsBehindEdit,
} from "../queued-edit-holds";
import { QUEUED_EDIT_RENEW_MS } from "../../../shared/queued-task-input";

const TASK = "task-1";

describe("holds of edited messages", () => {
  afterEach(() => vi.useRealTimers());

  it("lasts while it is renewed and ends on its own when the window is gone", () => {
    vi.useFakeTimers();
    const holds = new QueuedEditHolds();
    const expired = vi.fn();
    holds.hold(TASK, "m", "editor", expired);
    for (let n = 0; n < 10; n++) {
      vi.advanceTimersByTime(QUEUED_EDIT_RENEW_MS);
      holds.hold(TASK, "m", "editor", expired);
    }
    expect(holds.isHeld(TASK, "m")).toBe(true);
    expect(expired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(QUEUED_EDIT_LEASE_MS);
    expect(holds.hasHolds(TASK)).toBe(false);
    expect(expired).toHaveBeenCalledOnce();
  });

  it("survives a sleep, which makes the running timer late", () => {
    const timers: Array<() => void> = [];
    const timeout = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((run: () => void) => timers.push(run)) as Any);
    try {
      const holds = new QueuedEditHolds();
      holds.hold(TASK, "m", "editor", () => {});
      timers.pop()?.();
      expect(holds.isHeld(TASK, "m")).toBe(true);
    } finally {
      timeout.mockRestore();
    }
  });

  it("waits for the last of two editors", () => {
    const holds = new QueuedEditHolds();
    holds.hold(TASK, "m", "a", () => {});
    holds.hold(TASK, "m", "b", () => {});
    expect(holds.release(TASK, "m", "a")).toBe(false);
    expect(holds.isHeld(TASK, "m")).toBe(true);
    expect(holds.release(TASK, "m", "b")).toBe(true);
    expect(holds.release(TASK, "m", "b")).toBe(false);
  });

  it("does not hold back a steering message behind one that waits for the run", () => {
    queuedEditHolds.hold(TASK, "m", "a", () => {});
    try {
      const after = { messageId: "n" };
      expect(waitsBehindEdit(TASK, "n", [{ messageId: "m" }, after])).toBe(true);
      expect(waitsBehindEdit(TASK, "n", [{ messageId: "m", waitForTurn: true }, after])).toBe(
        false,
      );
      const feedback: { messageId?: string } = {};
      expect(nextUnheldFollowUp(() => TASK, [{ messageId: "m" }, after, feedback])).toBe(feedback);
    } finally {
      queuedEditHolds.release(TASK, "m", "a");
    }
  });
});

describe("AgentDaemon.holdQueuedTaskInput", () => {
  function setup(status: string) {
    const task = { id: TASK, status, prompt: "First", updatedAt: 1 };
    const receipt = {
      id: "event-1",
      taskId: TASK,
      type: "user_message",
      timestamp: 1,
      payload: {
        messageId: "m",
        message: "old",
        deliveryMode: "follow_up",
        deliveryStatus: "queued",
        messageSource: "user",
      },
    };
    const pending = [{ ...receipt.payload }];
    const executor = {
      isRunning: false,
      runtime: {
        state: { queues: { pendingFollowUps: pending } },
        isFollowUpMessageConsumed: () => false,
        saveSnapshot: () => true,
      },
      get hasDeliverableFollowUp() {
        return nextUnheldFollowUp(() => TASK, pending) !== undefined;
      },
      takeNextFollowUpAtTurnBoundary: vi.fn(() => nextUnheldFollowUp(() => TASK, pending)),
      suppressNextUserMessageEvent: vi.fn(),
    };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      drainingFollowUps: new Set<string>(),
      activeTasks: new Map([[TASK, { executor }]]),
      taskRepo: { findById: () => task },
      queueManager: { isQueued: () => status === "queued", startWaitingTasks: vi.fn() },
      eventRepo: {
        findByTaskIdAndTypes: () => [receipt],
        updatePayloadById: (_id: string, payload: Any) => (receipt.payload = payload),
      },
      emitTaskEvent: vi.fn(),
      logEvent: vi.fn(),
      timelineRowsCommitted: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn(async () => {
        pending.length = 0;
        return { queued: false };
      }),
    }) as Any;
    const hold = (on: boolean, kind = "follow_up", id = "m") =>
      daemon.holdQueuedTaskInput({ taskId: TASK, id, kind, editId: "editor", hold: on });
    return { task, daemon, executor, hold };
  }
  afterEach(() => {
    queuedEditHolds.release(TASK, "m", "editor");
    queuedEditHolds.release(TASK, TASK, "editor");
  });

  it("sends only the edited text when the run fails while the editor is open", async () => {
    const { task, daemon, executor, hold } = setup("executing");
    hold(true);
    // A failed run drops its executor before it hands over what still waits.
    task.status = "failed";
    daemon.activeTasks.clear();
    daemon.processOrphanedFollowUps(TASK, executor);
    await vi.waitFor(() => expect(daemon.drainingFollowUps.size).toBe(0));
    expect(daemon.sendMessage).not.toHaveBeenCalled();
    expect(executor.takeNextFollowUpAtTurnBoundary).toHaveBeenCalledOnce();

    expect(daemon.getQueuedTaskInputs(TASK)).toHaveLength(1);
    await daemon.editQueuedTaskInput({
      taskId: TASK,
      id: "m",
      kind: "follow_up",
      expectedMessage: "old",
      expectedRevision: 0,
      message: "new",
      editId: "editor",
    });
    expect(queuedEditHolds.hasHolds(TASK)).toBe(false);
    await vi.waitFor(() => expect(daemon.sendMessage).toHaveBeenCalledOnce());
    expect(daemon.sendMessage.mock.calls[0][1]).toBe("new");
  });

  it("does not start a cancelled task, and refuses a message that is gone", async () => {
    const { task, daemon, executor, hold } = setup("executing");
    expect(() => hold(true, "follow_up", "other")).toThrow(/already started or was removed/);
    hold(true);
    task.status = "cancelled";
    hold(false);
    expect(executor.takeNextFollowUpAtTurnBoundary).not.toHaveBeenCalled();
    expect(daemon.sendMessage).not.toHaveBeenCalled();
  });

  it("lets a first message start once its editor closes", () => {
    const { daemon, hold } = setup("queued");
    hold(true, "initial", TASK);
    expect(queuedEditHolds.isHeld(TASK, TASK)).toBe(true);
    expect(daemon.queueManager.startWaitingTasks).not.toHaveBeenCalled();
    hold(false, "initial", TASK);
    expect(daemon.queueManager.startWaitingTasks).toHaveBeenCalledOnce();
  });
});
