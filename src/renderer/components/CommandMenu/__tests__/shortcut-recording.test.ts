import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortcutKeys, type KeyChord } from "../keyboard-shortcuts";
import { type ChangeableShortcutId, setShortcutOverride } from "../shortcut-overrides";
import { recordShortcut, resetProblem, shownChords } from "../shortcut-recording";

function press(key: string, code: string, ...held: Array<"meta" | "ctrl" | "alt" | "shift">) {
  return {
    key,
    code,
    metaKey: held.includes("meta"),
    ctrlKey: held.includes("ctrl"),
    altKey: held.includes("alt"),
    shiftKey: held.includes("shift"),
  } satisfies KeyChord;
}

/** The shown keys when accepted, or the sentence that refuses them. */
function record(id: ChangeableShortcutId, event: KeyChord, isMac = true): string | null {
  const result = recordShortcut(id, event, isMac);
  if (!result) return null;
  return "problem" in result ? result.problem : result.keys;
}

function change(id: ChangeableShortcutId, event: KeyChord) {
  const result = recordShortcut(id, event, true);
  if (!result || "problem" in result) throw new Error(`Refused: ${result?.problem}`);
  setShortcutOverride(id, result.chord);
}

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("recording keys", () => {
  it("waits while only modifiers are held", () => {
    expect(record("command-menu", press("Meta", "MetaLeft", "meta"))).toBeNull();
    expect(record("command-menu", press("Shift", "ShiftLeft", "meta", "shift"))).toBeNull();
  });

  it("takes a letter, number or symbol with a modifier", () => {
    expect(record("command-menu", press("j", "KeyJ", "meta"))).toBe("⌘J");
    expect(record("command-menu", press("¡", "Digit1", "meta", "ctrl", "alt"))).toBe("⌃⌥⌘1");
    expect(record("command-menu", press(";", "Semicolon", "ctrl"), false)).toBe("Ctrl+;");
    expect(record("command-menu", press("j", "KeyJ", "alt"), false)).toBe("Alt+J");
  });

  it("asks for a modifier that doesn't type characters", () => {
    const mac = "Hold ⌘ or ⌃ with the key.";
    expect(record("command-menu", press("j", "KeyJ"))).toBe(mac);
    expect(record("command-menu", press("J", "KeyJ", "shift"))).toBe(mac);
    expect(record("command-menu", press("∆", "KeyJ", "alt"))).toBe(mac);
    const other = "Hold either Ctrl or Alt with the key.";
    expect(record("command-menu", press("j", "KeyJ"), false)).toBe(other);
    expect(record("command-menu", press("@", "KeyQ", "ctrl", "alt"), false)).toBe(other);
  });

  it("refuses keys that move the cursor or edit text", () => {
    for (const code of ["ArrowLeft", "Enter", "Space", "Backspace", "F5"]) {
      expect(record("command-menu", press(code, code, "meta"))).toBe(
        "Use a letter, number or symbol key.",
      );
    }
  });

  it("names a key as the person's own keyboard does", () => {
    // AZERTY: the key a US keyboard calls Q types "a".
    expect(record("command-menu", press("a", "KeyQ", "meta"))).toBe(
      "⌘A is already used for “Select all”.",
    );
    expect(record("command-menu", press("ö", "Comma", "meta"))).toBe("⌘Ö");
    // A Russian layout: the letter printed beside it on a US keyboard.
    expect(record("command-menu", press("щ", "KeyO", "ctrl"), false)).toBe("Ctrl+O");
  });
});

describe("keys that are already used", () => {
  it.each([
    [press("q", "KeyQ", "meta"), "⌘Q is already used for “Quit”."],
    [press("h", "KeyH", "meta", "alt"), "⌥⌘H is already used for “Hide others”."],
    [press("%", "Digit5", "meta", "shift"), "⌘⇧5 is already used for “Take a screenshot”."],
    [press("n", "KeyN", "meta"), "⌘N is already used for “New session”."],
    [press("3", "Digit3", "meta"), "⌘3 is already used for “Open sidebar destination 1–9”."],
    [press("f", "KeyF", "meta"), "⌘F is already used for “Find in session” (Session)."],
    [press("t", "KeyT", "meta"), "⌘T is already used for “New tab” (Browser)."],
    // Not in the list: the browser also switches tabs with ⌘⇧[ and ⌘⇧].
    [
      press("{", "BracketLeft", "meta", "shift"),
      "⌘⇧[ is already used for “Next or previous tab” (Browser).",
    ],
    // The command menu's default also answers to Control on macOS.
    [press("k", "KeyK", "ctrl"), "⌃K is already used for “Open the command menu”."],
  ])("names the action that has them (%#)", (event, sentence) => {
    expect(record("next-attention", event)).toBe(sentence);
  });

  it("knows the Windows and Linux keys", () => {
    expect(record("command-menu", press("y", "KeyY", "ctrl"), false)).toBe(
      "Ctrl+Y is already used for “Redo”.",
    );
    expect(record("command-menu", press("3", "Digit3", "alt"), false)).toBe(
      "Alt+3 is already used for “Open session 1–9 in the sidebar list”.",
    );
  });

  it("catches keys another layout reaches a shortcut with", () => {
    // Turkish Q types "/" with Shift+7, and has "ğ" where a US keyboard has "[".
    expect(record("command-menu", press("/", "Digit7", "meta", "shift"))).toBe(
      "⌘⇧7 is already used for “Show keyboard shortcuts”.",
    );
    expect(record("command-menu", press("ğ", "BracketLeft", "meta"))).toContain(
      "“Back or forward in the current session tab”",
    );
  });

  it("allows keys of a place that is never open at the same time", () => {
    const find = press("f", "KeyF", "meta");
    expect(record("repository-model", find)).toBe("⌘F");
    expect(record("repository-diff", find)).toContain("“Find in session”");
    expect(record("repository-model", press("k", "KeyK", "meta"))).toContain("command menu");
  });

  it("goes by the person's keys, not the defaults they left", () => {
    change("command-menu", press("j", "KeyJ", "meta"));
    expect(record("shortcut-list", press("j", "KeyJ", "meta"))).toBe(
      "⌘J is already used for “Open the command menu”.",
    );
    expect(record("shortcut-list", press("k", "KeyK", "meta"))).toBe("⌘K");
  });

  it("accepts every shortcut's own default again", () => {
    const defaults: Array<[ChangeableShortcutId, KeyChord, KeyChord]> = [
      ["command-menu", press("k", "KeyK", "meta"), press("k", "KeyK", "ctrl")],
      ["shortcut-list", press("/", "Slash", "meta"), press("/", "Slash", "ctrl")],
      ["next-attention", press("u", "KeyU", "meta", "shift"), press("U", "KeyU", "ctrl", "shift")],
      ["session-tab-close", press("∑", "KeyW", "meta", "alt"), press("W", "KeyW", "ctrl", "shift")],
      ["repository-diff", press("d", "KeyD", "meta", "shift"), press("D", "KeyD", "ctrl", "shift")],
      [
        "repository-checkout",
        press("o", "KeyO", "meta", "shift"),
        press("O", "KeyO", "ctrl", "shift"),
      ],
      [
        "repository-model",
        press("m", "KeyM", "meta", "shift"),
        press("M", "KeyM", "ctrl", "shift"),
      ],
    ];
    for (const [id, mac, other] of defaults) {
      expect(record(id, mac, true)).toBe(shortcutKeys(id, true));
      expect(record(id, other, false)).toBe(shortcutKeys(id, false));
    }
  });
});

describe("going back to the default", () => {
  it("is refused while another shortcut has those keys", () => {
    change("command-menu", press("j", "KeyJ", "meta"));
    expect(resetProblem("command-menu", true)).toBeNull();
    change("shortcut-list", press("k", "KeyK", "meta"));
    expect(resetProblem("command-menu", true)).toBe(
      "⌘K is already used for “Show keyboard shortcuts”.",
    );
    expect(resetProblem("shortcut-list", true)).toBeNull();
  });
});

describe("shown keys as chords", () => {
  it("splits alternatives and counts through ranges", () => {
    expect(shownChords("⌘/")).toEqual(["⌘/"]);
    expect(shownChords("⌘F / ⌘G / ⌘⇧G")).toEqual(["⌘F", "⌘G", "⌘⇧G"]);
    expect(shownChords("Ctrl+Shift+1 … Ctrl+Shift+3")).toEqual([
      "Ctrl+Shift+1",
      "Ctrl+Shift+2",
      "Ctrl+Shift+3",
    ]);
  });
});
