/** Key names and the combinations computer use never sends on Linux. */

export interface LinuxKeyCombo {
  key: string;
  modifiers: string[];
}

const MODIFIERS: Record<string, string> = {
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift",
  super: "super",
  meta: "super",
  win: "super",
  windows: "super",
  cmd: "super",
  command: "super",
};

const KEYS: Record<string, string> = {
  return: "enter",
  esc: "escape",
  del: "delete",
  ins: "insert",
  pgup: "page_up",
  pageup: "page_up",
  page_up: "page_up",
  pgdn: "page_down",
  pagedown: "page_down",
  page_down: "page_down",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  " ": "space",
};

const NAMED_KEYS = new Set([
  "enter",
  "tab",
  "escape",
  "space",
  "backspace",
  "delete",
  "insert",
  "home",
  "end",
  "page_up",
  "page_down",
  "up",
  "down",
  "left",
  "right",
  ...Array.from({ length: 12 }, (_, index) => `f${index + 1}`),
]);

/**
 * Combinations that leave the app or reach the desktop itself, such as closing and switching
 * windows. All of ctrl+alt and alt with a function key belong here too: desktops use them to
 * lock, sign out, turn off, open a terminal or the run prompt, and move between workspaces.
 */
const BLOCKED = new Set([
  "alt+tab",
  "alt+`",
  "alt+~",
  "alt+escape",
  "alt+space",
  "ctrl+q",
  "ctrl+escape",
  // KDE switches desktops and shows all windows with these.
  ...["f1", "f2", "f3", "f4", "f7", "f8", "f9", "f10"].map((key) => `ctrl+${key}`),
]);

/** "ctrl+s" in one string means the same as ["ctrl", "s"]; a lone "+" is the plus key. */
function splitKeys(keys: readonly string[]): string[] {
  return keys.flatMap((entry) => {
    const text = String(entry);
    if (text.trim().length <= 1) return [text === " " ? " " : text.trim()];
    const parts = text.split("+").map((part) => part.trim());
    // "ctrl++" is ctrl and plus.
    if (text.trimEnd().endsWith("+")) return [...parts.filter(Boolean), "+"];
    return parts;
  });
}

export function parseLinuxKeys(keys: readonly string[]): LinuxKeyCombo {
  const shown = keys.join("+");
  const modifiers = new Set<string>();
  let key: string | undefined;
  for (const part of splitKeys(keys)) {
    if (!part) continue;
    const lower = part.toLowerCase();
    const modifier = Object.hasOwn(MODIFIERS, lower) ? MODIFIERS[lower] : undefined;
    if (modifier) {
      modifiers.add(modifier);
      continue;
    }
    if (key !== undefined) throw new Error(`Press one key at a time, with modifiers: ${shown}.`);
    const name = Object.hasOwn(KEYS, lower) ? KEYS[lower] : lower;
    if (NAMED_KEYS.has(name)) key = name;
    else if (/^[\x21-\x7e]$/.test(part)) {
      key = lower;
      if (/^[A-Z]$/.test(part)) modifiers.add("shift");
    } else throw new Error(`Unknown key: ${part}.`);
  }
  if (key === undefined) throw new Error(`No key to press in ${shown || "an empty list"}.`);
  return { key, modifiers: [...modifiers].sort() };
}

/** Why a combination is never sent, or undefined when it may be. */
export function blockedLinuxCombo(combo: LinuxKeyCombo): string | undefined {
  const shown = [...combo.modifiers, combo.key].join("+");
  if (combo.modifiers.includes("super")) {
    return `Blocked key combination: ${shown}. The Super key controls the desktop. Apps on Linux use ctrl for shortcuts such as copy and paste.`;
  }
  const alt = combo.modifiers.includes("alt");
  if (alt && (combo.modifiers.includes("ctrl") || /^f\d+$/.test(combo.key))) {
    return `Blocked key combination: ${shown}. The desktop uses it for its own shortcuts. Use the app's menu instead.`;
  }
  // Shift changes only the direction of these, such as alt+shift+tab.
  const plain = [...combo.modifiers.filter((name) => name !== "shift"), combo.key].join("+");
  return BLOCKED.has(plain) ? `Blocked key combination: ${shown}.` : undefined;
}
