import { afterEach, describe, expect, it, vi } from "vitest";
import { TimelineProjectionQueue } from "../TimelineProjectionQueue";

// Backpressure of the timeline projection queue, with a fake worker client whose drains
// are released explicitly.
describe("TimelineProjectionQueue backpressure", () => {
  const queues: TimelineProjectionQueue[] = [];

  afterEach(async () => {
    await Promise.all(queues.splice(0).map((queue) => queue.stop(10)));
    vi.restoreAllMocks();
  });

  const createQueue = () => {
    const pending: Array<{ eventId: string; taskId: string }> = [];
    let release: (() => void) | null = null;
    const gate = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    let blocked = gate();
    const client = {
      execute: vi.fn(async (command: string) => {
        if (command !== "timeline.drainProjectionOutbox") return { ok: true };
        await blocked;
        const processed = pending.splice(0);
        return { processed, failures: [], exhausted: true };
      }),
    };
    const queue = new TimelineProjectionQueue(client as never, {
      leaseMaintenanceIntervalMs: 60_000,
    });
    queues.push(queue);
    const enqueue = (count: number) => {
      for (let index = 0; index < count; index += 1) {
        const entry = { eventId: `event-${pending.length}-${index}`, taskId: "task-1" };
        pending.push(entry);
        queue.notifyEnqueued(entry.taskId, entry.eventId);
      }
    };
    return {
      queue,
      enqueue,
      releaseDrain: () => {
        release?.();
        blocked = gate();
      },
    };
  };

  it("does not wait while the backlog is under the high-water mark", async () => {
    const { queue, enqueue } = createQueue();
    enqueue(10);
    await expect(queue.waitForCapacity({ highWater: 100 })).resolves.toBeUndefined();
  });

  it("waits over the high-water mark and resumes once projections catch up", async () => {
    const { queue, enqueue, releaseDrain } = createQueue();
    enqueue(20);
    let resumed = false;
    const waiting = queue.waitForCapacity({ highWater: 10, lowWater: 5 }).then(() => {
      resumed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resumed).toBe(false);

    releaseDrain();
    await waiting;
    expect(resumed).toBe(true);
    expect(queue.pendingCount()).toBe(0);
  });

  it("stops waiting after the maximum wait when the worker makes no progress", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { queue, enqueue } = createQueue();
    enqueue(20);
    const startedAt = Date.now();
    await queue.waitForCapacity({ highWater: 10, lowWater: 5, maxWaitMs: 50 });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(45);
    expect(queue.pendingCount()).toBe(20);
  });
});

describe("TimelineProjectionQueue collecting", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    vi.useFakeTimers();
    const outbox: Array<{ eventId: string; taskId: string }> = [];
    const batches: number[] = [];
    const client = {
      execute: vi.fn(async (command: string) => {
        if (command !== "timeline.drainProjectionOutbox") return { ok: true };
        const processed = outbox.splice(0);
        batches.push(processed.length);
        return { processed, failures: [], exhausted: true };
      }),
    };
    const queue = new TimelineProjectionQueue(client as never, {
      leaseMaintenanceIntervalMs: 60_000,
      collectMs: 100,
    });
    const add = (eventId: string) => {
      outbox.push({ eventId, taskId: "task-1" });
      queue.notifyEnqueued("task-1", eventId);
    };
    return { queue, add, batches };
  };

  it("projects events that arrive close together in one drain", async () => {
    const { queue, add, batches } = setup();
    await vi.advanceTimersByTimeAsync(100);
    batches.length = 0;
    for (let index = 0; index < 5; index += 1) {
      add(`event-${index}`);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(60);
    expect(batches).toEqual([5]);
    expect(queue.pendingCount()).toBe(0);
    await queue.stop(10);
  });

  it("drains at once when a reader waits, also when the wait to collect has begun", async () => {
    const { queue, add, batches } = setup();
    await vi.advanceTimersByTimeAsync(100);
    batches.length = 0;
    add("event-1");
    const flushed = queue.flush("task-1");
    await vi.advanceTimersByTimeAsync(1);
    await flushed;
    expect(batches).toEqual([1]);
    await queue.stop(10);
  });
});
