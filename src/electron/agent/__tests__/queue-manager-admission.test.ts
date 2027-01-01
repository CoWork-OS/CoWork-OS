import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { TaskQueueManager } from "../queue-manager";
import { queuedEditHolds } from "../queued-edit-holds";

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: () => true,
    getInstance: () => ({ save: () => true, exists: () => true, load: () => null }),
  },
}));
vi.mock("../../utils/user-data-dir", () => ({
  getUserDataDir: () => "/tmp/cowork-queue-admission-test",
}));

const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  runId: id,
  workspaceId: "workspace",
  title: id,
  prompt: id,
  createdAt: 1,
  updatedAt: 1,
  status: "queued",
  ...patch,
});

describe("queue admission and restart ownership", () => {
  const rows = new Map<string, Task>();
  const start = vi.fn(async (_task: Task): Promise<boolean | void> => {});
  const timeout = vi.fn(async (_id: string) => {});
  const update = vi.fn();
  let queue: TaskQueueManager;
  beforeEach(() => {
    rows.clear();
    start.mockReset();
    timeout.mockReset();
    update.mockReset();
    queue = new TaskQueueManager({
      getTaskById: (id) => rows.get(id),
      startTaskImmediate: start,
      emitQueueUpdate: vi.fn(),
      updateTaskStatus: update,
      onTaskTimeout: timeout,
    });
    queue.saveSettings({ maxConcurrentTasks: 1 });
  });
  afterEach(() => {
    queue.destroy();
    vi.useRealTimers();
  });

  it("passes over a first message that is being edited until its editor closes", async () => {
    const edited = task("edited");
    const other = task("other", { createdAt: 2 });
    for (const item of [edited, other]) rows.set(item.id, item);
    queuedEditHolds.hold(edited.id, edited.id, "editor", () => {});
    await queue.initialize([edited, other], []);
    expect(start.mock.calls.map(([item]) => item.id)).toEqual(["other"]);
    await queue.onTaskFinished("other");
    expect(start).toHaveBeenCalledOnce();
    expect(queue.isQueued(edited.id)).toBe(true);

    queuedEditHolds.release(edited.id, edited.id, "editor");
    queue.startWaitingTasks();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(start.mock.calls[1][0].id).toBe("edited");
  });

  it.each(["live", "recovered"])(
    "starts just once when %s admission reaches the queue first",
    async (first) => {
      const item = task("first");
      rows.set(item.id, item);
      const wait = Promise.withResolvers<void>();
      start.mockReturnValueOnce(wait.promise);
      const live = () => queue.enqueue(item);
      const recover = () => queue.initialize([item, item], []);
      const admission = first === "live" ? live() : recover();
      const duplicate = first === "live" ? recover() : live();
      wait.resolve();
      await Promise.all([admission, duplicate, live()]);
      expect(start).toHaveBeenCalledExactlyOnceWith(item);
      expect(queue.getStatus()).toMatchObject({ runningTaskIds: [item.id], queuedTaskIds: [] });
      expect(update).not.toHaveBeenCalled();
      rows.set(item.id, { ...item, status: "completed" });
      await queue.onTaskFinished(item.id);
      await live();
      expect(start).toHaveBeenCalledOnce();
    },
  );

  it("keeps live queued requests across initialization and removes duplicate snapshots", async () => {
    const running = task("running");
    const live = task("live", { createdAt: 2 });
    const older = task("older");
    for (const item of [running, live, older]) rows.set(item.id, item);
    await queue.enqueue(running);
    await Promise.all([queue.enqueue(live), queue.enqueue(live)]);
    await queue.initialize([running, older, older], []);
    expect(queue.getStatus().queuedTaskIds).toEqual(["older", "live"]);
    await queue.onTaskFinished("running");
    await queue.onTaskFinished("older");
    expect(start.mock.calls.map(([item]) => item.id)).toEqual(["running", "older", "live"]);
  });

  it.each([
    { runId: "replacement" },
    { runRevision: 2 },
    { workspaceId: "moved" },
    { status: "cancelled" as const },
  ])("drops an obsolete queue owner when the row changes to %j", async (patch) => {
    const old = task("queued");
    rows.set(old.id, old);
    await queue.initialize([old], [task("running")]);
    const next = { ...old, ...patch };
    rows.set(old.id, next);
    await queue.onTaskFinished("running");
    await queue.enqueue(old);
    expect(start).not.toHaveBeenCalled();
    if (next.status === "queued") {
      await queue.enqueue(next);
      expect(start).toHaveBeenCalledExactlyOnceWith(next);
    }
  });

  it("keeps a failed durable transition out of the live queue", async () => {
    const pending = task("pending", { status: "pending" });
    rows.set(pending.id, pending);
    await queue.initialize([], [task("running")]);
    update.mockImplementationOnce(() => {
      rows.set(pending.id, { ...pending, status: "cancelled" });
      return false;
    });
    await queue.enqueue(pending);
    expect(update).toHaveBeenCalledWith(pending.id, "queued", pending);
    expect(queue.getStatus().queuedTaskIds).toEqual([]);
    await queue.onTaskFinished("running");
    expect(start).not.toHaveBeenCalled();
  });

  it("drops a stale asynchronous start and immediately frees the slot for the next task", async () => {
    const first = task("first");
    const next = task("next");
    rows.set(first.id, first);
    rows.set(next.id, next);
    const wait = Promise.withResolvers<void>();
    start.mockReturnValueOnce(wait.promise);
    const pending = queue.enqueue(first);
    await queue.enqueue(next);
    rows.set(first.id, { ...first, status: "cancelled" });
    wait.resolve();
    await pending;
    expect(queue.getStatus()).toMatchObject({ runningTaskIds: [next.id], queuedTaskIds: [] });
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("does not free a new slot when an older start fails late", async () => {
    const old = task("request");
    const next = { ...old, runId: "new" };
    rows.set(old.id, old);
    const wait = Promise.withResolvers<void>();
    start.mockReturnValueOnce(wait.promise);
    const pending = queue.enqueue(old);
    await queue.onTaskFinished(old.id);
    rows.set(old.id, next);
    await queue.enqueue(next);
    wait.reject(new Error("Late failure"));
    await pending;
    expect(queue.isRunning(next.id)).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it.each(["queued", "paused", "blocked"] as const)(
    "releases explicitly refused %s work and starts the next queued request",
    async (status) => {
      const first = task("first");
      const second = task("second");
      rows.set(first.id, first);
      rows.set(second.id, second);
      start.mockImplementationOnce(async () => {
        rows.set(first.id, { ...first, status });
        return false;
      });
      await queue.initialize([first, second], []);
      expect(start.mock.calls.map(([item]) => item.id)).toEqual([first.id, second.id]);
      expect(queue.getStatus()).toMatchObject({ runningTaskIds: [second.id], queuedTaskIds: [] });
    },
  );

  it("keeps a successor's slot when an old admission returns false", async () => {
    const old = task("request");
    const next = { ...old, runId: "new" };
    rows.set(old.id, old);
    const wait = Promise.withResolvers<boolean>();
    start.mockReturnValueOnce(wait.promise);
    const pending = queue.enqueue(old);
    await queue.onTaskFinished(old.id);
    rows.set(old.id, next);
    await queue.enqueue(next);
    wait.resolve(false);
    await pending;
    expect(queue.isRunning(next.id)).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("times out one owner once, leaving a newer run intact after delayed cleanup", async () => {
    queue.destroy();
    vi.useFakeTimers();
    queue = new TaskQueueManager({
      getTaskById: (id) => rows.get(id),
      startTaskImmediate: start,
      emitQueueUpdate: vi.fn(),
      updateTaskStatus: update,
      onTaskTimeout: timeout,
    });
    queue.saveSettings({ taskTimeoutMinutes: 5 });
    const old = task("request");
    const next = { ...old, runId: "new" };
    rows.set(old.id, old);
    const wait = Promise.withResolvers<void>();
    timeout.mockReturnValueOnce(wait.promise);
    await queue.enqueue(old);
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(timeout).toHaveBeenCalledOnce();
    await queue.onTaskFinished(old.id);
    rows.set(old.id, next);
    await queue.enqueue(next);
    wait.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(queue.isRunning(next.id)).toBe(true);
  });
});
