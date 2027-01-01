import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShortcutGuard } from "../shortcut-guard";

const shortcuts = new Map<string, () => void>();
const desktop = {
  register: (accelerator: string, callback: () => void) => {
    shortcuts.set(accelerator, callback);
    return true;
  },
  unregister: (accelerator: string) => void shortcuts.delete(accelerator),
};
const makeGuard = () => new ShortcutGuard(() => desktop as never);

const originalPlatform = process.platform;
const setPlatform = (value: string) =>
  Object.defineProperty(process, "platform", { configurable: true, value });

describe("ShortcutGuard on Linux", () => {
  beforeEach(() => shortcuts.clear());
  afterEach(() => setPlatform(originalPlatform));

  it("reserves only Escape, so the agent's own shortcuts reach the app", () => {
    setPlatform("linux");
    const guard = makeGuard();
    guard.enable(vi.fn());
    expect([...shortcuts.keys()]).toEqual(["Escape"]);
    guard.disable();
    expect(shortcuts.size).toBe(0);
  });

  it("still reserves the others elsewhere", () => {
    setPlatform("darwin");
    const guard = makeGuard();
    guard.enable(vi.fn());
    expect(shortcuts.size).toBeGreaterThan(1);
    guard.disable();
  });

  it("lets the agent press Escape once, then listens for the person again", async () => {
    setPlatform("linux");
    const stop = vi.fn();
    const guard = makeGuard();
    guard.enable(stop);
    await guard.withoutEscape(async () => expect(shortcuts.has("Escape")).toBe(false));
    shortcuts.get("Escape")?.();
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(
      guard.withoutEscape(async () => {
        guard.disable();
        throw new Error("stopped");
      }),
    ).rejects.toThrow("stopped");
    // A session that ended meanwhile must not leave the key reserved.
    expect(shortcuts.has("Escape")).toBe(false);
  });
});
