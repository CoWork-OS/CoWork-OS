import { describe, expect, it } from "vitest";
import {
  acceleratorFromKeyEvent,
  checkLiveSessionAccelerator,
  formatLiveSessionAccelerator,
} from "../live-session-accelerator";

const ok = (value: unknown) => {
  const check = checkLiveSessionAccelerator(value);
  return check.ok ? check.accelerator : null;
};

describe("checkLiveSessionAccelerator", () => {
  it("accepts the default and spells aliases one way, in macOS modifier order", () => {
    expect(ok("Control+Shift+L")).toBe("Control+Shift+L");
    expect(ok("shift+ctrl+l")).toBe("Control+Shift+L");
    expect(ok("Cmd+Alt+K")).toBe("Option+Command+K");
    expect(ok("CommandOrControl+Shift+9")).toBe("Shift+Command+9");
    expect(ok(" Control + Option + Return ")).toBe("Control+Option+Return");
    expect(ok("Control+Option+enter")).toBe("Control+Option+Return");
    expect(ok("Control+Shift+/")).toBe("Control+Shift+/");
  });

  it("lets a function key go with one modifier", () => {
    expect(ok("Control+F5")).toBe("Control+F5");
    expect(ok("Control+L")).toBeNull();
  });

  it("refuses Escape, AltGr, bare keys, repeated modifiers and two keys", () => {
    for (const value of [
      "Escape",
      "Control+Shift+Escape",
      "Control+Esc",
      "AltGr+L",
      "L",
      "Shift+L",
      "Control+Control+L",
      "Control+Shift+L+K",
      "Control+Shift",
      "Control+Shift+",
      "Control+Shift+Nope",
      "",
      42,
      null,
      "Control+Shift+".padEnd(80, "L"),
    ]) {
      expect(ok(value)).toBeNull();
    }
  });

  it("refuses the input-source switch and CoWork's other shortcuts", () => {
    const reason = (value: string) => {
      const check = checkLiveSessionAccelerator(value);
      return check.ok ? null : check.reason;
    };
    expect(reason("Control+Option+Space")).toMatch(/input sources/);
    expect(reason("Option+Control+Space")).toMatch(/input sources/);
    expect(reason("Control+Shift+Space")).toMatch(/dictation/);
    expect(reason("Control+Shift+Return")).toMatch(/voice task/);
    expect(reason("Shift+Command+Space")).toMatch(/Quick task/);
  });
});

describe("formatLiveSessionAccelerator", () => {
  it("shows symbols", () => {
    expect(formatLiveSessionAccelerator("Control+Shift+L")).toBe("⌃⇧L");
    expect(formatLiveSessionAccelerator("Option+Command+Up")).toBe("⌥⌘↑");
    expect(formatLiveSessionAccelerator("nonsense")).toBe("nonsense");
  });
});

describe("acceleratorFromKeyEvent", () => {
  const press = (code: string, mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>>) =>
    acceleratorFromKeyEvent({
      key: "",
      code,
      ctrlKey: Boolean(mods.ctrl),
      altKey: Boolean(mods.alt),
      shiftKey: Boolean(mods.shift),
      metaKey: Boolean(mods.meta),
    });

  it("reads the physical key, not the typed character", () => {
    expect(press("KeyL", { ctrl: true, shift: true })).toBe("Control+Shift+L");
    expect(press("KeyL", { alt: true, meta: true })).toBe("Option+Command+L");
    expect(press("Digit3", { ctrl: true, alt: true })).toBe("Control+Option+3");
    expect(press("F7", { ctrl: true })).toBe("Control+F7");
    expect(press("Slash", { ctrl: true, shift: true })).toBe("Control+Shift+/");
  });

  it("waits while only modifiers are held", () => {
    expect(press("ShiftLeft", { shift: true })).toBeNull();
    expect(press("ControlLeft", { ctrl: true })).toBeNull();
  });

  it("produces Escape, which the checker then refuses", () => {
    const accelerator = press("Escape", { ctrl: true, shift: true });
    expect(accelerator).toBe("Control+Shift+Escape");
    expect(checkLiveSessionAccelerator(accelerator).ok).toBe(false);
  });
});
