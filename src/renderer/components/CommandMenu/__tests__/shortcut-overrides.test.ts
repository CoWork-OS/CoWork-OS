import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDiffShortcut } from "../../BranchReview/dock-controls";
import { repositoryShortcut } from "../../MainContent/repository-launch";
import { isCommandMenuShortcut } from "../command-menu-model";
import {
  ariaShortcutKeys,
  buildKeyboardShortcuts,
  isNextAttentionShortcut,
  isShortcutListShortcut,
  sessionTabShortcutFromEvent,
  shortcutKeys,
  type KeyChord,
} from "../keyboard-shortcuts";
import {
  CHANGEABLE_SHORTCUT_IDS,
  type ChangeableShortcutId,
  clearAllShortcutOverrides,
  clearShortcutOverride,
  matchesShortcut,
  readShortcutOverrides,
  setShortcutOverride,
} from "../shortcut-overrides";

const KEY = "shortcut-overrides";

function chord(overrides: Partial<KeyChord>): KeyChord {
  return {
    key: "",
    code: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

const OWN = chord({ key: "J", code: "KeyJ", metaKey: true });

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("stored shortcut changes", () => {
  it.each([
    ["text that is not JSON", "{oops"],
    ["null", "null"],
    ["a list", "[1]"],
    ["an unknown shortcut", JSON.stringify({ "toggle-browser": OWN })],
    ["keys written as text", JSON.stringify({ "command-menu": "⌘J" })],
    ["no modifier", JSON.stringify({ "command-menu": { ...OWN, metaKey: false } })],
    ["only Shift", JSON.stringify({ "command-menu": { ...OWN, metaKey: false, shiftKey: true } })],
    ["a key that moves the cursor", JSON.stringify({ "command-menu": { ...OWN, code: "Home" } })],
    ["a label that is not one character", JSON.stringify({ "command-menu": { ...OWN, key: "" } })],
  ])("reads %s as the defaults", (_name, raw) => {
    stored.set(KEY, raw);
    expect(readShortcutOverrides()).toEqual({});
    expect(isCommandMenuShortcut(chord({ key: "k", code: "KeyK", metaKey: true }))).toBe(true);
  });

  it("keeps a good entry beside a bad one", () => {
    stored.set(KEY, JSON.stringify({ "command-menu": OWN, "shortcut-list": 7 }));
    expect(readShortcutOverrides()).toEqual({ "command-menu": OWN });
  });

  it("stores, clears one and clears all, and says so each time", () => {
    const changed = vi.fn();
    window.addEventListener("shortcut-overrides-changed", changed);
    const list = chord({ key: "'", code: "Quote", metaKey: true });

    expect(setShortcutOverride("command-menu", OWN)).toBe(true);
    expect(setShortcutOverride("shortcut-list", list)).toBe(true);
    expect(readShortcutOverrides()).toEqual({ "command-menu": OWN, "shortcut-list": list });
    // The same object until something changes, so the page doesn't render in a loop.
    expect(readShortcutOverrides()).toBe(readShortcutOverrides());

    clearShortcutOverride("command-menu");
    expect(readShortcutOverrides()).toEqual({ "shortcut-list": list });
    clearAllShortcutOverrides();
    expect(readShortcutOverrides()).toEqual({});
    expect(stored.has(KEY)).toBe(false);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it("keeps the defaults when storage is unavailable", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(setShortcutOverride("command-menu", OWN)).toBe(false);
    expect(readShortcutOverrides()).toEqual({});
  });
});

describe("matching", () => {
  // Through the checks the handlers call, with the keys as macOS and as Windows and Linux send them.
  const cases: Record<
    ChangeableShortcutId,
    {
      press: Partial<KeyChord>;
      /** Set when the modifier next to Cmd or Ctrl differs by platform. */
      other?: Partial<KeyChord>;
      matches: (event: KeyChord, isMac: boolean) => boolean;
    }
  > = {
    "command-menu": { press: { key: "k", code: "KeyK" }, matches: isCommandMenuShortcut },
    "shortcut-list": { press: { key: "/", code: "Slash" }, matches: isShortcutListShortcut },
    "next-attention": {
      press: { key: "u", code: "KeyU", shiftKey: true },
      matches: isNextAttentionShortcut,
    },
    "open-in-editor": {
      press: { key: "E", code: "KeyE", shiftKey: true },
      matches: (event, isMac) => matchesShortcut("open-in-editor", event, isMac),
    },
    "session-tab-close": {
      press: { key: "∑", code: "KeyW", altKey: true },
      other: { key: "W", code: "KeyW", shiftKey: true },
      matches: (event, isMac) => sessionTabShortcutFromEvent(event, isMac)?.type === "close",
    },
    "repository-diff": {
      press: { key: "d", code: "KeyD", shiftKey: true },
      matches: (event) => isDiffShortcut({ ...event, repeat: false }),
    },
    "repository-checkout": {
      press: { key: "o", code: "KeyO", shiftKey: true },
      matches: (event, isMac) =>
        repositoryShortcut({ ...event, repeat: false, isComposing: false }, isMac) === "checkout",
    },
    "repository-model": {
      press: { key: "m", code: "KeyM", shiftKey: true },
      matches: (event, isMac) =>
        repositoryShortcut({ ...event, repeat: false, isComposing: false }, isMac) === "models",
    },
  };

  const runs = CHANGEABLE_SHORTCUT_IDS.flatMap((id) => [
    { id, platform: "macOS", isMac: true },
    { id, platform: "Windows and Linux", isMac: false },
  ]);

  it.each(runs)("moves $id to the person's keys on $platform", ({ id, isMac }) => {
    const { press, other, matches } = cases[id];
    const main = isMac ? { metaKey: true } : { ctrlKey: true };
    const byDefault = chord({ ...((!isMac && other) || press), ...main });
    const own = chord({ key: "J", code: "KeyJ", shiftKey: true, ...main });

    expect(matches(byDefault, isMac)).toBe(true);
    expect(matches(own, isMac)).toBe(false);

    setShortcutOverride(id, own);
    expect(matches(own, isMac)).toBe(true);
    // The physical key counts, not the character the layout or a modifier makes of it.
    expect(matches({ ...own, key: "∆" }, isMac)).toBe(true);
    expect(matches({ ...own, shiftKey: false }, isMac)).toBe(false);
    expect(matches({ ...own, altKey: true }, isMac)).toBe(false);
    expect(matches(byDefault, isMac)).toBe(false);

    clearShortcutOverride(id);
    expect(matches(byDefault, isMac)).toBe(true);
    expect(matches(own, isMac)).toBe(false);
  });

  it("leaves the other tab keys alone when Close tab moves", () => {
    setShortcutOverride("session-tab-close", OWN);
    const tab = (code: string) =>
      sessionTabShortcutFromEvent(chord({ code, metaKey: true, altKey: true }), true);
    expect(tab("ArrowRight")).toEqual({ type: "next" });
    expect(tab("Digit3")).toEqual({ type: "position", position: 3 });
    expect(tab("KeyW")).toBeNull();
  });
});

describe("shown keys", () => {
  it("lists the person's keys in place of the default, and only there", () => {
    const before = buildKeyboardShortcuts(true);
    setShortcutOverride("session-tab-close", chord({ ...OWN, ctrlKey: true, shiftKey: true }));
    const after = buildKeyboardShortcuts(true);

    expect(shortcutKeys("session-tab-close", true)).toBe("⌃⌘⇧J");
    expect(after.filter((entry, index) => entry.keys !== before[index]?.keys)).toEqual([
      expect.objectContaining({ id: "session-tab-close", keys: "⌃⌘⇧J" }),
    ]);
    expect(shortcutKeys("session-tab-close", true, {})).toBe("⌥⌘W");
  });

  it("writes them with names on Windows and Linux", () => {
    setShortcutOverride("command-menu", chord({ key: "J", code: "KeyJ", altKey: true }));
    expect(shortcutKeys("command-menu", false)).toBe("Alt+J");
  });

  it("gives screen readers the same keys", () => {
    expect(ariaShortcutKeys("⌘⇧U")).toBe("Meta+Shift+U");
    expect(ariaShortcutKeys("⌃⌥⌘K")).toBe("Control+Alt+Meta+K");
    expect(ariaShortcutKeys("Ctrl+Shift+U")).toBe("Control+Shift+U");
  });
});
