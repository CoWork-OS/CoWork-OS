import type { PhoneKey } from "../../../shared/phone-screen";

const KEYS: Record<string, PhoneKey> = {
  Enter: "enter",
  Backspace: "backspace",
  Delete: "delete",
  Escape: "escape",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};

/**
 * The key to press on the phone. Letters are none of these: they arrive as text, with accents and
 * input methods applied. Combinations stay with CoWork, and Tab leaves the screen.
 */
export function phoneKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing">,
): PhoneKey | undefined {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return undefined;
  return Object.hasOwn(KEYS, event.key) ? KEYS[event.key] : undefined;
}
