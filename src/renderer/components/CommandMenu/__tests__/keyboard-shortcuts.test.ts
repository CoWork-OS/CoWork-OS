import { describe, expect, it } from "vitest";
import {
  buildKeyboardShortcuts,
  isNextAttentionShortcut,
  isShortcutListShortcut,
  sessionPositionFromShortcut,
  sessionHistoryStep,
  sessionTabShortcutFromEvent,
  type KeyChord,
} from "../keyboard-shortcuts";
import { matchBrowserShortcut } from "../../../../shared/browser-shortcuts";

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

describe("shortcut list", () => {
  it("recognizes desktop history chords without consuming selection and tab shortcuts", () => {
    expect(sessionHistoryStep(chord({ metaKey: true, code: "BracketLeft" }), true)).toBe(-1);
    expect(sessionHistoryStep(chord({ metaKey: true, key: "]" }), true)).toBe(1);
    expect(sessionHistoryStep(chord({ altKey: true, key: "ArrowLeft" }), false)).toBe(-1);
    expect(sessionHistoryStep(chord({ altKey: true, key: "ArrowRight" }), false)).toBe(1);
    expect(
      sessionHistoryStep(chord({ metaKey: true, shiftKey: true, code: "BracketLeft" }), true),
    ).toBeNull();
    expect(sessionHistoryStep(chord({ altKey: true, key: "ArrowLeft" }), true)).toBeNull();
    expect(
      sessionHistoryStep(chord({ altKey: true, shiftKey: true, key: "ArrowRight" }), false),
    ).toBeNull();
  });
  it("shows Mac keys on Mac and Ctrl/Alt keys elsewhere", () => {
    const mac = buildKeyboardShortcuts(true);
    const other = buildKeyboardShortcuts(false);
    expect(mac.find((s) => s.id === "command-menu")?.keys).toBe("⌘K");
    expect(other.find((s) => s.id === "command-menu")?.keys).toBe("Ctrl+K");
    expect(mac.find((s) => s.id === "session-position")?.keys).toContain("⌃1");
    expect(other.find((s) => s.id === "session-position")?.keys).toContain("Alt+1");
  });

  it("leaves Mac-only menu shortcuts out on Windows and Linux", () => {
    const mac = buildKeyboardShortcuts(true).map((s) => s.id);
    const other = buildKeyboardShortcuts(false).map((s) => s.id);
    expect(mac).toContain("new-session");
    expect(mac).toContain("settings");
    expect(other).not.toContain("new-session");
    expect(other).not.toContain("settings");
  });

  it("has unique ids and says where each shortcut works", () => {
    const list = buildKeyboardShortcuts(true);
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
    for (const shortcut of list) {
      expect(shortcut.title).not.toBe("");
      expect(shortcut.where).not.toBe("");
      expect(shortcut.keys).not.toBe("");
    }
  });
});

describe("shortcut list chord", () => {
  it("is Cmd or Ctrl with /, even when the layout needs Shift for /", () => {
    expect(isShortcutListShortcut(chord({ key: "/", metaKey: true }))).toBe(true);
    expect(isShortcutListShortcut(chord({ key: "/", ctrlKey: true }))).toBe(true);
    expect(isShortcutListShortcut(chord({ key: "/", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isShortcutListShortcut(chord({ key: "?", metaKey: true, shiftKey: true }))).toBe(false);
    expect(isShortcutListShortcut(chord({ key: "/", metaKey: true, altKey: true }))).toBe(false);
    expect(isShortcutListShortcut(chord({ key: "/" }))).toBe(false);
  });
});

describe("next session that needs you chord", () => {
  it("is Cmd+Shift+U on Mac and Ctrl+Shift+U elsewhere", () => {
    expect(
      isNextAttentionShortcut(chord({ code: "KeyU", metaKey: true, shiftKey: true }), true),
    ).toBe(true);
    expect(
      isNextAttentionShortcut(chord({ code: "KeyU", ctrlKey: true, shiftKey: true }), true),
    ).toBe(false);
    expect(
      isNextAttentionShortcut(chord({ code: "KeyU", ctrlKey: true, shiftKey: true }), false),
    ).toBe(true);
    expect(isNextAttentionShortcut(chord({ code: "KeyU", ctrlKey: true }), false)).toBe(false);
  });
});

describe("session position chord", () => {
  it("is Ctrl+digit on Mac, leaving Cmd+digit to the rail and Option+digit to typing", () => {
    expect(sessionPositionFromShortcut(chord({ code: "Digit3", ctrlKey: true }), true)).toBe(3);
    expect(sessionPositionFromShortcut(chord({ code: "Digit3", metaKey: true }), true)).toBeNull();
    expect(sessionPositionFromShortcut(chord({ code: "Digit3", altKey: true }), true)).toBeNull();
  });

  it("is Alt+digit on Windows and Linux, leaving Ctrl+digit to the rail", () => {
    expect(sessionPositionFromShortcut(chord({ code: "Digit9", altKey: true }), false)).toBe(9);
    expect(sessionPositionFromShortcut(chord({ code: "Digit1", ctrlKey: true }), false)).toBeNull();
  });

  it("ignores 0, Shift, and keys that are not top-row digits", () => {
    expect(sessionPositionFromShortcut(chord({ code: "Digit0", ctrlKey: true }), true)).toBeNull();
    expect(
      sessionPositionFromShortcut(chord({ code: "Digit2", ctrlKey: true, shiftKey: true }), true),
    ).toBeNull();
    expect(sessionPositionFromShortcut(chord({ code: "Numpad2", ctrlKey: true }), true)).toBeNull();
  });
});

describe("tab strip chords", () => {
  const mac = (overrides: Partial<KeyChord>) =>
    sessionTabShortcutFromEvent(chord({ metaKey: true, altKey: true, ...overrides }), true);
  const other = (overrides: Partial<KeyChord>) =>
    sessionTabShortcutFromEvent(chord({ ctrlKey: true, ...overrides }), false);

  it("uses Option+Cmd on Mac", () => {
    expect(mac({ code: "ArrowRight", key: "ArrowRight" })).toEqual({ type: "next" });
    expect(mac({ code: "ArrowLeft", key: "ArrowLeft" })).toEqual({ type: "previous" });
    expect(mac({ code: "KeyW", key: "∑" })).toEqual({ type: "close" });
    expect(mac({ code: "Digit3", key: "£" })).toEqual({ type: "position", position: 3 });
    expect(mac({ code: "Digit3", shiftKey: true })).toBeNull();
    expect(
      sessionTabShortcutFromEvent(chord({ code: "KeyW", key: "w", metaKey: true }), true),
    ).toBeNull();
  });

  it("uses Ctrl+PageDown/PageUp and Ctrl+Shift elsewhere", () => {
    expect(other({ key: "PageDown", code: "PageDown" })).toEqual({ type: "next" });
    expect(other({ key: "PageUp", code: "PageUp" })).toEqual({ type: "previous" });
    expect(other({ code: "KeyW", key: "W", shiftKey: true })).toEqual({ type: "close" });
    expect(other({ code: "Digit9", key: "(", shiftKey: true })).toEqual({
      type: "position",
      position: 9,
    });
    expect(other({ code: "KeyW", key: "w" })).toBeNull();
    expect(other({ code: "Digit2", key: "2" })).toBeNull();
    expect(other({ code: "Digit2", key: "2", altKey: true, shiftKey: true })).toBeNull();
  });

  it("does not take the rail, sidebar-session or browser keys", () => {
    const railMac = chord({ code: "Digit1", key: "1", metaKey: true });
    const sessionMac = chord({ code: "Digit1", key: "1", ctrlKey: true });
    const railOther = chord({ code: "Digit1", key: "1", ctrlKey: true });
    const sessionOther = chord({ code: "Digit1", key: "1", altKey: true });
    expect(sessionTabShortcutFromEvent(railMac, true)).toBeNull();
    expect(sessionTabShortcutFromEvent(sessionMac, true)).toBeNull();
    expect(sessionTabShortcutFromEvent(railOther, false)).toBeNull();
    expect(sessionTabShortcutFromEvent(sessionOther, false)).toBeNull();
    expect(
      sessionPositionFromShortcut(chord({ code: "Digit1", metaKey: true, altKey: true }), true),
    ).toBeNull();
    const tabChords: Array<[KeyChord, string]> = [
      [chord({ code: "ArrowRight", key: "ArrowRight", metaKey: true, altKey: true }), "darwin"],
      [chord({ code: "KeyW", key: "∑", metaKey: true, altKey: true }), "darwin"],
      [chord({ code: "Digit2", key: "™", metaKey: true, altKey: true }), "darwin"],
      [chord({ code: "PageDown", key: "PageDown", ctrlKey: true }), "win32"],
      [chord({ code: "KeyW", key: "W", ctrlKey: true, shiftKey: true }), "win32"],
      [chord({ code: "Digit2", key: "@", ctrlKey: true, shiftKey: true }), "win32"],
    ];
    for (const [keys, platform] of tabChords) {
      expect(
        matchBrowserShortcut(
          {
            key: keys.key,
            code: keys.code,
            ctrl: keys.ctrlKey,
            meta: keys.metaKey,
            shift: keys.shiftKey,
            alt: keys.altKey,
          },
          platform,
        ),
      ).toBeNull();
    }
  });

  it("is listed with the other shortcuts", () => {
    const ids = buildKeyboardShortcuts(false).map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining(["session-tab-next", "session-tab-number", "session-tab-close"]),
    );
  });
});
