import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionStoppedError,
  RECONNECT_MAX_DELAY_MS,
  Reconnector,
  reconnectDelayMs,
} from "../reconnector";

const HOUR = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("reconnectDelayMs", () => {
  it("doubles up to five minutes and never waits longer", () => {
    const longest = (attempt: number) => reconnectDelayMs(attempt, 5000, () => 0);
    expect([1, 2, 3, 6].map(longest)).toEqual([5000, 10_000, 20_000, 160_000]);
    expect(longest(7)).toBe(RECONNECT_MAX_DELAY_MS);
    expect(longest(100_000)).toBe(RECONNECT_MAX_DELAY_MS);
  });

  it("spreads the tries of several computers by up to a fifth", () => {
    expect(reconnectDelayMs(1, 5000, () => 1)).toBe(4000);
    expect(reconnectDelayMs(50, 5000, () => 1)).toBe(RECONNECT_MAX_DELAY_MS * 0.8);
  });
});

describe("Reconnector", () => {
  it("keeps trying for days and connects when the computer is back", async () => {
    let isOn = false;
    const connect = vi.fn(async () => {
      if (!isOn) throw new Error("connect ECONNREFUSED");
    });
    const reconnector = new Reconnector({ connect });
    await expect(reconnector.start()).rejects.toThrow("ECONNREFUSED");

    // The old limit was ten tries, about 25 minutes.
    await vi.advanceTimersByTimeAsync(72 * HOUR);
    expect(connect.mock.calls.length).toBeGreaterThan(72 * 12);
    expect(connect.mock.calls.length).toBeLessThan(72 * 16);
    expect(reconnector.isRetrying).toBe(true);

    isOn = true;
    await vi.advanceTimersByTimeAsync(RECONNECT_MAX_DELAY_MS);
    expect(reconnector.isRetrying).toBe(false);
    const calls = connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(connect).toHaveBeenCalledTimes(calls);
  });

  it("stops at a failure that trying again cannot fix", async () => {
    const connect = vi.fn(async () => {
      throw new ConnectionStoppedError("token", "Copy the token again");
    });
    const onStopped = vi.fn();
    const onWaiting = vi.fn();
    const reconnector = new Reconnector({ connect, onStopped, onWaiting });
    await expect(reconnector.start()).rejects.toThrow("Copy the token again");
    reconnector.retryNow();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onWaiting).not.toHaveBeenCalled();
    expect(reconnector.isWanted).toBe(false);
  });

  it("tries at once when asked to, and starts again from the short waits", async () => {
    const connect = vi.fn(async () => {
      throw new Error("offline");
    });
    const waits: number[] = [];
    const reconnector = new Reconnector({ connect, onWaiting: (delay) => waits.push(delay) });
    await reconnector.start().catch(() => undefined);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    connect.mockClear();
    waits.length = 0;

    reconnector.retryNow();
    reconnector.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(waits[0]).toBeLessThanOrEqual(10_000);
    expect(reconnector.isRetrying).toBe(true);
  });

  it("does not try after stop, not even when a try was running", async () => {
    let fail: (error: Error) => void = () => undefined;
    const connect = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    const onWaiting = vi.fn();
    const reconnector = new Reconnector({ connect, onWaiting });
    const started = reconnector.start().catch(() => undefined);
    reconnector.stop();
    fail(new Error("offline"));
    await started;
    reconnector.lost();
    reconnector.retryNow();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it("waits longer when a computer accepts and drops the connection again and again", async () => {
    const waits: number[] = [];
    const reconnector: Reconnector = new Reconnector({
      connect: async () => {
        setTimeout(() => reconnector.lost(), 1000);
      },
      onWaiting: (delay) => waits.push(delay),
    });
    await reconnector.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(waits.length).toBeLessThan(25);
    expect(waits.at(-1)).toBeGreaterThanOrEqual(RECONNECT_MAX_DELAY_MS * 0.8);
  });

  it("starts from the short waits after a connection that held", async () => {
    const waits: number[] = [];
    let failures = 6;
    const reconnector = new Reconnector({
      connect: async () => {
        if (failures-- > 0) throw new Error("offline");
      },
      onWaiting: (delay) => waits.push(delay),
    });
    await reconnector.start().catch(() => undefined);
    await vi.advanceTimersByTimeAsync(HOUR);
    reconnector.lost();
    expect(waits.at(-1)).toBeLessThanOrEqual(5000);
  });
});
