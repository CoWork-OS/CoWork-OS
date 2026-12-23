import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn() },
}));

import { LiveSessionShortcut, type LiveSessionShortcutDeps } from "../live-session-shortcut";

function setup(overrides: Partial<LiveSessionShortcutDeps> = {}) {
  const callbacks = new Map<string, () => void>();
  const deps = {
    toggle: vi.fn(),
    otherBusy: vi.fn(() => false),
    isActive: vi.fn(() => false),
    register: vi.fn((accelerator: string, callback: () => void) => {
      callbacks.set(accelerator, callback);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => {
      callbacks.delete(accelerator);
    }),
    platform: "darwin" as NodeJS.Platform,
    ...overrides,
  };
  const shortcut = new LiveSessionShortcut(deps);
  return { shortcut, deps, callbacks };
}

const on = { enabled: true, shortcut: "Control+Shift+L" };

describe("LiveSessionShortcut", () => {
  it("registers only when turned on", () => {
    const { shortcut, deps } = setup();
    expect(shortcut.apply({ ...on, enabled: false }).state).toBe("off");
    expect(deps.register).not.toHaveBeenCalled();
    expect(shortcut.apply(on)).toEqual({ state: "registered", accelerator: "Control+Shift+L" });
    expect(deps.register).toHaveBeenCalledWith("Control+Shift+L", expect.any(Function));
    expect(shortcut.registered).toBe(true);
  });

  it("never registers Escape or anything else globally", () => {
    const { shortcut, deps } = setup();
    shortcut.apply(on);
    const registered = deps.register.mock.calls.map(([accelerator]) => accelerator);
    expect(registered).toEqual(["Control+Shift+L"]);
    expect(registered.some((accelerator) => /escape|esc/i.test(accelerator))).toBe(false);
  });

  it("does nothing off macOS", () => {
    const { shortcut, deps } = setup({ platform: "linux" });
    expect(shortcut.apply(on).state).toBe("unsupported");
    expect(deps.register).not.toHaveBeenCalled();
  });

  it("refuses a bad or reserved accelerator without registering", () => {
    const { shortcut, deps } = setup();
    const escape = shortcut.apply({ enabled: true, shortcut: "Control+Shift+Escape" });
    expect(escape.state).toBe("invalid");
    expect(escape.message).toMatch(/Escape/);
    expect(shortcut.apply({ enabled: true, shortcut: "Control+Option+Space" }).state).toBe(
      "invalid",
    );
    expect(deps.register).not.toHaveBeenCalled();
    expect(shortcut.registered).toBe(false);
  });

  it("reports a shortcut another app holds", () => {
    const { shortcut } = setup({ register: vi.fn(() => false) });
    const status = shortcut.apply(on);
    expect(status.state).toBe("in_use");
    expect(status.message).toBeTruthy();
    expect(shortcut.registered).toBe(false);
  });

  it("re-registers when the shortcut changes and releases it when turned off", () => {
    const { shortcut, deps } = setup();
    shortcut.apply(on);
    shortcut.apply(on);
    expect(deps.register).toHaveBeenCalledTimes(1);
    shortcut.apply({ enabled: true, shortcut: "Control+Option+K" });
    expect(deps.unregister).toHaveBeenCalledWith("Control+Shift+L");
    expect(deps.register).toHaveBeenLastCalledWith("Control+Option+K", expect.any(Function));
    shortcut.apply({ enabled: false, shortcut: "Control+Option+K" });
    expect(deps.unregister).toHaveBeenLastCalledWith("Control+Option+K");
    expect(shortcut.registered).toBe(false);
  });

  it("waits while dictation or a voice task is busy, but always lets a session end", () => {
    let otherBusy = true;
    let active = false;
    const { shortcut, deps, callbacks } = setup({
      otherBusy: vi.fn(() => otherBusy),
      isActive: vi.fn(() => active),
    });
    shortcut.apply(on);
    const press = callbacks.get("Control+Shift+L")!;
    press();
    expect(deps.toggle).not.toHaveBeenCalled();
    active = true;
    press();
    expect(deps.toggle).toHaveBeenCalledTimes(1);
    active = false;
    otherBusy = false;
    press();
    expect(deps.toggle).toHaveBeenCalledTimes(2);
  });

  it("releases the shortcut on dispose", () => {
    const { shortcut, deps } = setup();
    shortcut.apply(on);
    shortcut.dispose();
    expect(deps.unregister).toHaveBeenCalledWith("Control+Shift+L");
    expect(shortcut.status().state).toBe("off");
  });
});
