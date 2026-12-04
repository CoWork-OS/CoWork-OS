import type { PendingAttachment } from "../components/MainContent/attachments";

/**
 * A long paste goes into the message as a "Pasted text" file instead of filling the message
 * box. The model still reads it: text attachments are added to the prompt like any file.
 */
export const LONG_PASTE_MIN_CHARS = 5_000;
export const LONG_PASTE_MIN_LINES = 100;
/** Larger pastes are refused: encoding them would stall the window. Attach a file instead. */
export const LONG_PASTE_MAX_CHARS = 10_000_000;

export function isTooLargeToPaste(text: string): boolean {
  return text.length > LONG_PASTE_MAX_CHARS;
}

export function isLongPaste(text: string): boolean {
  if (text.length >= LONG_PASTE_MIN_CHARS) return true;
  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10 && ++lines >= LONG_PASTE_MIN_LINES) return true;
  }
  return false;
}

function utf8ToBase64(text: string): { base64: string; bytes: number } {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return { base64: btoa(binary), bytes: bytes.length };
}

/** "Pasted text.txt", then "Pasted text 2.txt" and so on next to the names already attached. */
export function nextPastedTextName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames);
  if (!taken.has("Pasted text.txt")) return "Pasted text.txt";
  for (let number = 2; ; number += 1) {
    const name = `Pasted text ${number}.txt`;
    if (!taken.has(name)) return name;
  }
}

export function pastedTextAttachment(
  text: string,
  existingNames: readonly string[],
  now: number = Date.now(),
): PendingAttachment {
  const { base64, bytes } = utf8ToBase64(text);
  return {
    id: `pasted-text-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name: nextPastedTextName(existingNames),
    size: bytes,
    mimeType: "text/plain",
    dataBase64: base64,
  };
}

/** The message with the pasted text put back at its end, on its own line. */
export function appendPastedText(message: string, text: string): string {
  if (!message) return text;
  return message.endsWith("\n") ? `${message}${text}` : `${message}\n${text}`;
}
