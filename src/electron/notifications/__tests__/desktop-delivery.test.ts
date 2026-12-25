import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppNotification } from "../../../shared/types";
import { showDesktopNotification, withdrawSettledNotifications } from "../desktop-delivery";

const mocks = vi.hoisted(() => ({ native: vi.fn(), withdraw: vi.fn() }));
vi.mock("../NativeNotificationCenter", () => ({
  NativeNotificationCenter: {
    getInstance: () => ({ show: mocks.native, withdraw: mocks.withdraw }),
  },
}));
const notification = { id: "test", title: "TEST DATA", message: "Preview" };

afterEach(() => {
  vi.clearAllMocks();
});

describe("desktop notification delivery", () => {
  it("delivers through the system notification center only", () => {
    mocks.native.mockReturnValue(true);
    expect(showDesktopNotification(notification)).toBe(true);
    expect(mocks.native).toHaveBeenCalledExactlyOnceWith(notification);
  });

  it("reports a declined native delivery instead of drawing its own banner", () => {
    mocks.native.mockReturnValue(false);
    expect(showDesktopNotification(notification)).toBe(false);
    expect(mocks.native).toHaveBeenCalledOnce();
  });
});

describe("withdrawing desktop notifications", () => {
  const entry = (id: string, read = false) => ({ id, read }) as AppNotification;

  it.each([
    ["one was read", { type: "updated", notification: entry("a", true) }, ["a"]],
    [
      "all were read",
      { type: "updated", notifications: [entry("a", true), entry("b", true)] },
      ["a", "b"],
    ],
    ["one was deleted unread", { type: "removed", notification: entry("a") }, ["a"]],
    [
      "the inbox was cleared",
      { type: "cleared", notifications: [entry("a"), entry("b")] },
      ["a", "b"],
    ],
  ] as const)("withdraws when %s", (_case, event, ids) => {
    withdrawSettledNotifications(event as Parameters<typeof withdrawSettledNotifications>[0]);
    expect(mocks.withdraw).toHaveBeenCalledExactlyOnceWith(ids);
  });

  it.each([
    ["a new entry", { type: "added", notification: entry("a") }],
    ["an update that left it unread", { type: "updated", notification: entry("a") }],
    ["clearing an empty inbox", { type: "cleared", notifications: [] }],
  ] as const)("keeps the alert for %s", (_case, event) => {
    withdrawSettledNotifications(event as Parameters<typeof withdrawSettledNotifications>[0]);
    expect(mocks.withdraw).not.toHaveBeenCalled();
  });
});
