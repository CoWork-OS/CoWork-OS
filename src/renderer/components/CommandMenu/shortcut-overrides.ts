import { useSyncExternalStore } from "react";
import type { KeyChord } from "./keyboard-shortcuts";

/**
 * The keys a person chose for the shortcuts that can be changed, kept on this device. Handlers
 * ask matchesShortcut on each key press, so a change applies at once and in every window.
 */

const KEY = "shortcut-overrides";
const CHANGED = "shortcut-overrides-changed";

/**
 * One chord each, handled only in the renderer. A shortcut the app menu, a global hotkey or a
 * browser page also handles stays fixed, because a change here would reach only half of it.
 */
export const CHANGEABLE_SHORTCUT_IDS = [
  "command-menu",
  "shortcut-list",
  "next-attention",
  "session-tab-close",
  "open-in-editor",
  "repository-diff",
  "repository-checkout",
  "repository-model",
] as const;

export type ChangeableShortcutId = (typeof CHANGEABLE_SHORTCUT_IDS)[number];
export type ShortcutOverrides = Partial<Record<ChangeableShortcutId, KeyChord>>;

/** What a key press must say to be matched. */
export type ShortcutPress = Omit<KeyChord, "code"> & { code?: string };

export function isChangeableShortcut(id: string): id is ChangeableShortcutId {
  return (CHANGEABLE_SHORTCUT_IDS as readonly string[]).includes(id);
}

/** Cmd on macOS, Ctrl elsewhere, without the other one. */
function primaryHeld(event: ShortcutPress, isMac: boolean): boolean {
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function eitherHeld(event: ShortcutPress): boolean {
  return event.metaKey || event.ctrlKey;
}

const DEFAULT_CHECKS: Record<
  ChangeableShortcutId,
  (event: ShortcutPress, isMac: boolean) => boolean
> = {
  "command-menu": (event) =>
    eitherHeld(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k",
  // Shift may be held, since some layouts need it to type "/"; the key itself must be "/".
  "shortcut-list": (event) => eitherHeld(event) && !event.altKey && event.key === "/",
  "next-attention": (event, isMac) =>
    primaryHeld(event, isMac) && event.shiftKey && !event.altKey && event.code === "KeyU",
  // Option+Cmd+W on macOS, Ctrl+Shift+W elsewhere.
  "session-tab-close": (event, isMac) =>
    primaryHeld(event, isMac) &&
    event.altKey === isMac &&
    event.shiftKey !== isMac &&
    event.code === "KeyW",
  "open-in-editor": (event, isMac) =>
    primaryHeld(event, isMac) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "e",
  "repository-diff": (event) =>
    eitherHeld(event) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "d",
  "repository-checkout": (event, isMac) =>
    primaryHeld(event, isMac) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "o",
  "repository-model": (event, isMac) =>
    primaryHeld(event, isMac) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "m",
};

function onMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
}

/** True when the press is this shortcut's own default, whatever the person changed. */
export function matchesDefaultShortcut(
  id: ChangeableShortcutId,
  event: ShortcutPress,
  isMac = onMac(),
): boolean {
  return DEFAULT_CHECKS[id](event, isMac);
}

/**
 * True when the press is the person's keys for this shortcut, or its default keys if they
 * changed nothing. Their own keys match by physical key, with exactly the same modifiers.
 */
export function matchesShortcut(
  id: ChangeableShortcutId,
  event: ShortcutPress,
  isMac = onMac(),
): boolean {
  const own = readShortcutOverrides()[id];
  if (!own) return matchesDefaultShortcut(id, event, isMac);
  return (
    event.code === own.code &&
    event.metaKey === own.metaKey &&
    event.ctrlKey === own.ctrlKey &&
    event.altKey === own.altKey &&
    event.shiftKey === own.shiftKey
  );
}

const SYMBOL_KEYS = new Map([
  ["Backquote", "`"],
  ["Minus", "-"],
  ["Equal", "="],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Backslash", "\\"],
  ["Semicolon", ";"],
  ["Quote", "'"],
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
  ["IntlBackslash", "<"],
]);

/** A letter, number or symbol key as a US keyboard names it; null for every other key. */
export function shortcutKeyName(code: string): string | null {
  return /^(?:Key[A-Z]|Digit[0-9])$/.test(code) ? code.slice(-1) : (SYMBOL_KEYS.get(code) ?? null);
}

/** True for one visible character. */
export function isShownKey(key: string): boolean {
  return /^[^\s\p{C}]$/u.test(key);
}

/** "⌘⇧K" or "Ctrl+Shift+K", with the modifiers in the order the shortcut list uses. */
export function formatChord(chord: KeyChord, isMac: boolean): string {
  const held = isMac
    ? [
        chord.ctrlKey ? "⌃" : "",
        chord.altKey ? "⌥" : "",
        chord.metaKey ? "⌘" : "",
        chord.shiftKey ? "⇧" : "",
      ]
    : [
        chord.ctrlKey ? "Ctrl+" : "",
        chord.altKey ? "Alt+" : "",
        chord.shiftKey ? "Shift+" : "",
        chord.metaKey ? "Meta+" : "",
      ];
  return `${held.join("")}${chord.key}`;
}

function parseChord(value: unknown): KeyChord | null {
  if (!value || typeof value !== "object") return null;
  const { key, code, metaKey, ctrlKey, altKey, shiftKey } = value as Partial<
    Record<keyof KeyChord, unknown>
  >;
  if (typeof key !== "string" || !isShownKey(key)) return null;
  if (typeof code !== "string" || !shortcutKeyName(code)) return null;
  const chord = {
    key,
    code,
    metaKey: metaKey === true,
    ctrlKey: ctrlKey === true,
    altKey: altKey === true,
    shiftKey: shiftKey === true,
  };
  // Without one of these it would take a key the person types with.
  return chord.metaKey || chord.ctrlKey || chord.altKey ? chord : null;
}

function parseOverrides(raw: string | null): ShortcutOverrides {
  const overrides: ShortcutOverrides = {};
  if (!raw) return overrides;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return overrides;
  }
  if (!data || typeof data !== "object") return overrides;
  for (const id of CHANGEABLE_SHORTCUT_IDS) {
    const chord = parseChord((data as Record<string, unknown>)[id]);
    if (chord) overrides[id] = chord;
  }
  return overrides;
}

let lastRead: { raw: string | null; overrides: ShortcutOverrides } = { raw: null, overrides: {} };

/** The person's own keys. The same object until something changes; bad data means defaults. */
export function readShortcutOverrides(): ShortcutOverrides {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Storage is unavailable: every shortcut keeps its default.
  }
  if (raw !== lastRead.raw) lastRead = { raw, overrides: parseOverrides(raw) };
  return lastRead.overrides;
}

/** False when the change could not be stored; the shortcuts then stay as they were. */
function saveOverrides(overrides: ShortcutOverrides): boolean {
  try {
    if (Object.keys(overrides).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(overrides));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGED));
  return true;
}

export function setShortcutOverride(id: ChangeableShortcutId, chord: KeyChord): boolean {
  return saveOverrides({ ...readShortcutOverrides(), [id]: chord });
}

export function clearShortcutOverride(id: ChangeableShortcutId): boolean {
  const rest = { ...readShortcutOverrides() };
  delete rest[id];
  return saveOverrides(rest);
}

export function clearAllShortcutOverrides(): boolean {
  return saveOverrides({});
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useShortcutOverrides(): ShortcutOverrides {
  return useSyncExternalStore(subscribe, readShortcutOverrides, readShortcutOverrides);
}
