/**
 * The live session shortcut: an Electron accelerator the person picks in Settings > Voice.
 *
 * Checked the same way in Settings and in the main process before it is registered. A
 * shortcut is global, so it must never take keys an app or macOS needs:
 * - Control, Option or Command, plus a second modifier unless the key is F1–F24;
 * - exactly one key, never Escape (Escape stays the app's; Esc twice is read separately);
 * - not a shortcut CoWork already registers, and not ⌃⌥Space (macOS input sources).
 *
 * Kept free of DOM and Node types: src/shared is also compiled by the CLI and daemon configs.
 */

export type LiveAcceleratorModifier = "Control" | "Option" | "Shift" | "Command";

export type LiveAcceleratorCheck =
  | { ok: true; accelerator: string }
  | { ok: false; reason: string };

/** Longest accelerator string looked at. */
export const LIVE_ACCELERATOR_MAX_LENGTH = 64;

const MODIFIER_ORDER: readonly LiveAcceleratorModifier[] = [
  "Control",
  "Option",
  "Shift",
  "Command",
];

const MODIFIER_ALIASES: Readonly<Record<string, LiveAcceleratorModifier>> = {
  control: "Control",
  ctrl: "Control",
  alt: "Option",
  option: "Option",
  shift: "Shift",
  command: "Command",
  cmd: "Command",
  // macOS only: these all mean Command there.
  commandorcontrol: "Command",
  cmdorctrl: "Command",
  super: "Command",
  meta: "Command",
};

const NAMED_KEYS: Readonly<Record<string, string>> = {
  space: "Space",
  tab: "Tab",
  return: "Return",
  enter: "Return",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  plus: "Plus",
};

const PUNCTUATION_KEYS = new Set(["`", "-", "=", "[", "]", "\\", ";", "'", ",", ".", "/"]);

const MODIFIER_SYMBOLS: Readonly<Record<LiveAcceleratorModifier, string>> = {
  Control: "⌃",
  Option: "⌥",
  Shift: "⇧",
  Command: "⌘",
};

const KEY_SYMBOLS: Readonly<Record<string, string>> = {
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Backspace: "⌫",
  Delete: "⌦",
  Plus: "+",
};

/** Exact chords that are refused, with the reason shown. */
const RESERVED: ReadonlyArray<{ accelerator: string; reason: string }> = [
  {
    accelerator: "Control+Option+Space",
    reason: "macOS uses ⌃⌥Space to switch keyboard input sources. Pick another shortcut.",
  },
  { accelerator: "Control+Shift+Space", reason: "⌃⇧Space is the dictation shortcut." },
  { accelerator: "Control+Shift+Return", reason: "⌃⇧Return is the voice task shortcut." },
  { accelerator: "Shift+Command+Space", reason: "⇧⌘Space opens Quick task." },
  { accelerator: "Shift+Command+2", reason: "⇧⌘2 captures the window in front." },
  { accelerator: "Command+Space", reason: "macOS uses ⌘Space for Spotlight." },
  { accelerator: "Command+Tab", reason: "macOS uses ⌘Tab to switch apps." },
];

function normalizeKey(raw: string): string | null {
  if (/^[a-z]$/i.test(raw)) return raw.toUpperCase();
  if (/^[0-9]$/.test(raw)) return raw;
  const fKey = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(raw);
  if (fKey) return `F${fKey[1]}`;
  if (PUNCTUATION_KEYS.has(raw)) return raw;
  return NAMED_KEYS[raw.toLowerCase()] ?? null;
}

/**
 * The accelerator in one canonical spelling (modifiers in macOS order: Control, Option, Shift,
 * Command), or why it can't be used. Never throws.
 */
export function checkLiveSessionAccelerator(value: unknown): LiveAcceleratorCheck {
  if (typeof value !== "string") return { ok: false, reason: "Choose a shortcut." };
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, reason: "Choose a shortcut." };
  if (trimmed.length > LIVE_ACCELERATOR_MAX_LENGTH) {
    return { ok: false, reason: "That shortcut is too long." };
  }
  // "Plus" is the key; a trailing "++" would be ambiguous, so it is spelled out.
  const parts = trimmed.split("+").map((part) => part.trim());
  if (parts.some((part) => !part)) {
    return { ok: false, reason: "Write the shortcut like Control+Shift+L." };
  }
  const modifiers = new Set<LiveAcceleratorModifier>();
  let key: string | null = null;
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (modifier) {
      if (modifiers.has(modifier)) {
        return { ok: false, reason: "Use each modifier key once." };
      }
      modifiers.add(modifier);
      continue;
    }
    if (/^(escape|esc)$/i.test(part)) {
      return {
        ok: false,
        reason: "Escape stays with the app you're in. Pick another key.",
      };
    }
    if (part.toLowerCase() === "altgr") {
      return { ok: false, reason: "AltGr isn't a Mac key. Use Option instead." };
    }
    if (key !== null) return { ok: false, reason: "Use one key with the modifiers." };
    key = normalizeKey(part);
    if (!key) return { ok: false, reason: `“${part}” isn't a key CoWork OS can use here.` };
  }
  if (!key) return { ok: false, reason: "Add a key after the modifiers, like Control+Shift+L." };
  const hasMain = modifiers.has("Control") || modifiers.has("Option") || modifiers.has("Command");
  if (!hasMain) {
    return { ok: false, reason: "Include Control, Option or Command." };
  }
  const isFunctionKey = /^F\d{1,2}$/.test(key);
  if (!isFunctionKey && modifiers.size < 2) {
    return {
      ok: false,
      reason: "Use two modifier keys, like Control+Shift, so apps keep their own shortcuts.",
    };
  }
  const accelerator = [...MODIFIER_ORDER.filter((name) => modifiers.has(name)), key].join("+");
  const reserved = RESERVED.find((entry) => entry.accelerator === accelerator);
  if (reserved) return { ok: false, reason: reserved.reason };
  return { ok: true, accelerator };
}

/** "Control+Shift+L" as "⌃⇧L"; the text itself when it isn't a usable accelerator. */
export function formatLiveSessionAccelerator(value: string): string {
  const parts = value.split("+").map((part) => part.trim());
  const key = parts.at(-1) ?? "";
  const symbols = parts
    .slice(0, -1)
    .map((part) => MODIFIER_ALIASES[part.toLowerCase()])
    .filter((modifier): modifier is LiveAcceleratorModifier => Boolean(modifier));
  if (symbols.length !== parts.length - 1 || !key) return value;
  const ordered = MODIFIER_ORDER.filter((name) => symbols.includes(name)).map(
    (name) => MODIFIER_SYMBOLS[name],
  );
  return `${ordered.join("")}${KEY_SYMBOLS[key] ?? key}`;
}

/** The parts of a keydown event the shortcut recorder reads. */
export interface LiveShortcutKeyEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const CODE_KEYS: Readonly<Record<string, string>> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Return",
  NumpadEnter: "Return",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Escape: "Escape",
};

/**
 * The accelerator a key press in the shortcut recorder stands for, read from the physical key
 * (so Option+L is "L", not "¬"). Null while only modifiers are held.
 */
export function acceleratorFromKeyEvent(event: LiveShortcutKeyEvent): string | null {
  let key: string | null = null;
  const letter = /^Key([A-Z])$/.exec(event.code);
  const digit = /^Digit([0-9])$/.exec(event.code);
  const fKey = /^F([1-9]|1[0-9]|2[0-4])$/.exec(event.code);
  if (letter) key = letter[1];
  else if (digit) key = digit[1];
  else if (fKey) key = `F${fKey[1]}`;
  else key = CODE_KEYS[event.code] ?? null;
  if (!key) return null;
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("Control");
  if (event.altKey) modifiers.push("Option");
  if (event.shiftKey) modifiers.push("Shift");
  if (event.metaKey) modifiers.push("Command");
  return [...modifiers, key].join("+");
}
