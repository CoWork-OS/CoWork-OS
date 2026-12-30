import type { PhoneKey } from "../../shared/phone-screen";

/** A key by its number in the USB keyboard standard, with 1 for command and 2 for shift. */
export type SimulatorKey = [usage: number, modifiers: number];

export const COMMAND_V: SimulatorKey = [25, 1];

const SHIFT = 2;
const PLAIN = "-=[]\\#;'`,./";
const SHIFTED = '_+{}|~:"~<>?';
const DIGITS = "1234567890";
const ABOVE_DIGITS = "!@#$%^&*()";

function character(typed: string): SimulatorKey | undefined {
  if (/^[a-z]$/.test(typed)) return [typed.charCodeAt(0) - 97 + 4, 0];
  if (/^[A-Z]$/.test(typed)) return [typed.charCodeAt(0) - 65 + 4, SHIFT];
  if (typed === "\n") return [40, 0];
  if (typed === "\t") return [43, 0];
  if (typed === " ") return [44, 0];
  if (DIGITS.includes(typed)) return [30 + DIGITS.indexOf(typed), 0];
  if (ABOVE_DIGITS.includes(typed)) return [30 + ABOVE_DIGITS.indexOf(typed), SHIFT];
  // 50 is a key that American keyboards don't have, so its place in the lists is never used.
  const plain = [...PLAIN].findIndex((key, index) => key === typed && index !== 5);
  if (plain >= 0) return [45 + plain, 0];
  const shifted = [...SHIFTED].findIndex((key, index) => key === typed && index !== 5);
  if (shifted >= 0) return [45 + shifted, SHIFT];
  return undefined;
}

/** The keys that type a text on an American keyboard; undefined when it has no key for a part. */
export function keysFor(text: string): SimulatorKey[] | undefined {
  const keys: SimulatorKey[] = [];
  for (const typed of text) {
    const key = character(typed);
    if (!key) return undefined;
    keys.push(key);
  }
  return keys;
}

export const SIMULATOR_KEYS: Record<PhoneKey, SimulatorKey> = {
  enter: [40, 0],
  escape: [41, 0],
  backspace: [42, 0],
  delete: [76, 0],
  home: [74, 0],
  pageup: [75, 0],
  end: [77, 0],
  pagedown: [78, 0],
  right: [79, 0],
  left: [80, 0],
  down: [81, 0],
  up: [82, 0],
};
