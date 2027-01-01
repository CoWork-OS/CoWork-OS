import {
  type BrowserShortcutCommand,
  matchBrowserShortcut,
} from "../../../shared/browser-shortcuts";
import type { CommandMenuShortcutSpec } from "./command-menu-model";
import {
  buildKeyboardShortcuts,
  sessionHistoryStep,
  shortcutKeys,
  type KeyChord,
  type ShortcutKeys,
} from "./keyboard-shortcuts";
import {
  type ChangeableShortcutId,
  formatChord,
  isChangeableShortcut,
  isShownKey,
  matchesDefaultShortcut,
  matchesShortcut,
  readShortcutOverrides,
  shortcutKeyName,
} from "./shortcut-overrides";

/** Turns a key press into new keys for a shortcut, or says in one sentence why it can't. */

export type RecordedShortcut = { chord: KeyChord; keys: string } | { problem: string };

/**
 * Keys that never reach the app's own handlers, or that people expect to keep working: the app
 * menu (installNativeApplicationMenu in main.ts, and Electron's menu elsewhere), text editing and
 * macOS. Keys in the shortcut list, such as ⌘N and ⌘, are checked there instead.
 */
const RESERVED: ReadonlyArray<{ title: string; keys: ShortcutKeys }> = [
  { title: "Quit", keys: { mac: "⌘Q", other: "Ctrl+Q" } },
  { title: "Close window", keys: { mac: "⌘W", other: "Ctrl+W" } },
  { title: "Minimize", keys: { mac: "⌘M", other: "Ctrl+M" } },
  { title: "Hide CoWork OS", keys: { mac: "⌘H" } },
  { title: "Hide others", keys: { mac: "⌥⌘H" } },
  { title: "Cut", keys: { mac: "⌘X", other: "Ctrl+X" } },
  { title: "Copy", keys: { mac: "⌘C", other: "Ctrl+C" } },
  { title: "Paste", keys: { mac: "⌘V", other: "Ctrl+V" } },
  {
    title: "Paste and match style",
    keys: { mac: "⌘⇧V / ⌥⌘⇧V", other: "Ctrl+Shift+V" },
  },
  { title: "Select all", keys: { mac: "⌘A", other: "Ctrl+A" } },
  { title: "Undo", keys: { mac: "⌘Z", other: "Ctrl+Z" } },
  { title: "Redo", keys: { mac: "⌘⇧Z", other: "Ctrl+Shift+Z / Ctrl+Y" } },
  { title: "Reload", keys: { mac: "⌘R", other: "Ctrl+R" } },
  { title: "Force reload", keys: { mac: "⌘⇧R", other: "Ctrl+Shift+R" } },
  { title: "Developer tools", keys: { mac: "⌥⌘I", other: "Ctrl+Shift+I" } },
  { title: "Zoom in", keys: { mac: "⌘= / ⌘⇧=", other: "Ctrl+= / Ctrl+Shift+=" } },
  { title: "Zoom out", keys: { mac: "⌘-", other: "Ctrl+-" } },
  { title: "Actual size", keys: { mac: "⌘0", other: "Ctrl+0" } },
  { title: "Full screen", keys: { mac: "⌃⌘F" } },
  { title: "Search the Help menu", keys: { mac: "⌘⇧/" } },
  { title: "Switch windows", keys: { mac: "⌘` / ⌘⇧`" } },
  { title: "Take a screenshot", keys: { mac: "⌘⇧3 / ⌘⇧4 / ⌘⇧5 / ⌘⇧6" } },
  { title: "Lock the screen", keys: { mac: "⌃⌘Q" } },
  { title: "Log out", keys: { mac: "⌘⇧Q / ⌥⌘⇧Q" } },
  { title: "Show or hide the Dock", keys: { mac: "⌥⌘D" } },
  { title: "Look up a word", keys: { mac: "⌃⌘D" } },
  // The default. A person's own keys for it are kept in the main process, unknown here.
  { title: "Live session", keys: { mac: "⌃⇧L" } },
];

/** The listed shortcut behind each browser command; the browser also takes unlisted variants. */
const BROWSER_SHORTCUTS: Record<BrowserShortcutCommand, string> = {
  "new-tab": "browser-new-tab",
  "close-tab": "browser-close-tab",
  "reopen-tab": "browser-reopen-tab",
  "next-tab": "browser-next-tab",
  "previous-tab": "browser-next-tab",
  "select-tab-1": "browser-tab-number",
  "select-tab-2": "browser-tab-number",
  "select-tab-3": "browser-tab-number",
  "select-tab-4": "browser-tab-number",
  "select-tab-5": "browser-tab-number",
  "select-tab-6": "browser-tab-number",
  "select-tab-7": "browser-tab-number",
  "select-tab-8": "browser-tab-number",
  "select-last-tab": "browser-tab-number",
  "focus-address": "browser-address",
  reload: "browser-reload",
  "hard-reload": "browser-reload",
  back: "browser-history",
  forward: "browser-history",
  find: "browser-find",
  "find-next": "browser-find",
  "find-previous": "browser-find",
  "zoom-in": "browser-zoom",
  "zoom-out": "browser-zoom",
  "zoom-reset": "browser-zoom",
  "toggle-full-view": "toggle-browser",
};

/** Places that need an open session, so a new session's message box never sees their keys. */
// The terminal can stand below a draft, but takes its keys only while the cursor is in it.
const OPEN_SESSION_PLACES = new Set(["Git session", "Session", "Browser", "Terminal"]);

function canMeet(one: string, other: string): boolean {
  const places = [one, other];
  return !(
    places.includes("New Git session") && places.some((place) => OPEN_SESSION_PLACES.has(place))
  );
}

/** Each chord in shown keys: "⌘[ / ⌘]" is two and "⌘1 … ⌘9" is nine. */
export function shownChords(keys: string): string[] {
  return keys.split(" / ").flatMap((part) => {
    const range = /^(.*)([0-9]) … \1([0-9])$/.exec(part);
    if (!range) return [part];
    const [, held, first, last] = range;
    return Array.from(
      { length: Number(last) - Number(first) + 1 },
      (_, index) => `${held}${Number(first) + index}`,
    );
  });
}

/** True when a listed shortcut takes the press although it is shown with other keys. */
function takesPress(id: string, event: KeyChord, isMac: boolean): boolean {
  if (isChangeableShortcut(id)) return matchesShortcut(id, event, isMac);
  if (id === "session-history") return sessionHistoryStep(event, isMac) !== null;
  const command = matchBrowserShortcut(
    {
      key: event.key,
      code: event.code,
      ctrl: event.ctrlKey,
      meta: event.metaKey,
      shift: event.shiftKey,
      alt: event.altKey,
    },
    isMac ? "darwin" : "other",
  );
  return command !== null && BROWSER_SHORTCUTS[command] === id;
}

/** What the key is called on the person's own keyboard, or null if a shortcut can't use it. */
function keyLabel(event: KeyChord): string | null {
  const name = shortcutKeyName(event.code);
  if (!name || /^[0-9]$/.test(name)) return name;
  const upper = event.key.toUpperCase();
  if (/^[A-Z]$/.test(upper)) return upper;
  // Option and Shift change what a symbol key types, so only a plain press names it.
  const plain = !event.altKey && !event.shiftKey && isShownKey(upper);
  return plain && !/^[A-Z]$/.test(name) ? upper : name;
}

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "AltGraph", "Shift", "CapsLock", "Fn"]);

function usedFor(keys: string, title: string, where = "Anywhere"): string {
  return `${keys} is already used for “${title}”${where === "Anywhere" ? "" : ` (${where})`}.`;
}

function findShortcut(id: string, isMac: boolean): CommandMenuShortcutSpec | undefined {
  return buildKeyboardShortcuts(isMac).find((entry) => entry.id === id);
}

/** The press as new keys for this shortcut, or a problem. Null while only modifiers are held. */
export function recordShortcut(
  id: ChangeableShortcutId,
  event: KeyChord,
  isMac: boolean,
): RecordedShortcut | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const key = keyLabel(event);
  if (!key) return { problem: "Use a letter, number or symbol key." };
  const { code, metaKey, ctrlKey, altKey, shiftKey } = event;
  // Option alone types characters on macOS, and so does Ctrl+Alt (AltGr) on other keyboards.
  if (isMac && !metaKey && !ctrlKey) return { problem: "Hold ⌘ or ⌃ with the key." };
  if (!isMac && (metaKey || ctrlKey === altKey)) {
    return { problem: "Hold either Ctrl or Alt with the key." };
  }

  const chord: KeyChord = { key, code, metaKey, ctrlKey, altKey, shiftKey };
  const keys = formatChord(chord, isMac);
  const reserved = RESERVED.find((entry) =>
    shownChords((isMac ? entry.keys.mac : entry.keys.other) ?? "").includes(keys),
  );
  if (reserved) return { problem: usedFor(keys, reserved.title) };

  const place = findShortcut(id, isMac)?.where ?? "";
  const other = buildKeyboardShortcuts(isMac).find(
    (entry) =>
      entry.id !== id &&
      canMeet(place, entry.where) &&
      (shownChords(entry.keys).includes(keys) || takesPress(entry.id, event, isMac)),
  );
  return other ? { problem: usedFor(keys, other.title, other.where) } : { chord, keys };
}

/** Why this shortcut can't go back to its default keys: another one uses them now. */
export function resetProblem(id: ChangeableShortcutId, isMac: boolean): string | null {
  const overrides = readShortcutOverrides();
  const place = findShortcut(id, isMac)?.where ?? "";
  const other = buildKeyboardShortcuts(isMac).find((entry) => {
    const own = isChangeableShortcut(entry.id) ? overrides[entry.id] : undefined;
    return (
      own !== undefined &&
      entry.id !== id &&
      canMeet(place, entry.where) &&
      matchesDefaultShortcut(id, own, isMac)
    );
  });
  return other ? usedFor(shortcutKeys(id, isMac, {}), other.title, other.where) : null;
}
