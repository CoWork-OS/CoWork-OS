import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  settleSnoozeReturns,
  snoozedSessions,
  snoozeSession,
  subscribeToSnoozes,
  wakeSession,
} from "../session-snooze-store";

const KEY = "cowork.sessions.snoozed.v1";
const getTask = vi.fn();
const addNotification = vi.fn();
let stored: Map<string, string>;
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  stored = new Map();
  getTask.mockReset().mockImplementation(async (id: string) => ({ id, title: "Plan" }));
  addNotification.mockReset().mockResolvedValue(null);
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      electronAPI: { getTask, addNotification },
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
    }),
  );
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("brings a session back at its time, says so once, and forgets it when it is opened", async () => {
  const changed = vi.fn();
  stop = subscribeToSnoozes(changed);
  snoozeSession("a", Date.now() + 3 * 60 * 60_000);
  expect(snoozedSessions().asleep.has("a")).toBe(true);
  changed.mockClear();
  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000 + 1);
  expect(changed).toHaveBeenCalled();
  expect(snoozedSessions().asleep.size).toBe(0);
  expect(snoozedSessions().back.has("a")).toBe(true);
  settleSnoozeReturns(null);
  settleSnoozeReturns("another");
  await vi.advanceTimersByTimeAsync(0);
  expect(addNotification).toHaveBeenCalledTimes(1);
  expect(addNotification).toHaveBeenCalledWith(
    expect.objectContaining({ taskId: "a", message: "Plan" }),
  );
  settleSnoozeReturns("a");
  expect(snoozedSessions().back.size).toBe(0);
  expect(stored.get(KEY)).toBe("{}");
});

it("remembers after a restart, and drops a session that was deleted meanwhile", async () => {
  getTask.mockResolvedValue(null);
  stored.set(
    KEY,
    JSON.stringify({ gone: { until: 1 }, later: { until: Date.now() + 60_000 }, bad: "x" }),
  );
  stop = subscribeToSnoozes(() => {});
  settleSnoozeReturns(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(addNotification).not.toHaveBeenCalled();
  expect(snoozedSessions().back.size).toBe(0);
  expect([...snoozedSessions().asleep.keys()]).toEqual(["later"]);
  wakeSession("later");
  expect(snoozedSessions().asleep.size).toBe(0);
});
