// Tab, line feed, form feed, carriage return and escape (terminal colors) are the control
// characters that text files do contain.
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0c, 0x0d, 0x1b]);

/** How many leading bytes `looksLikeText` needs. */
export const TEXT_CHECK_BYTES = 8192;

function utf16Encoding(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/** Whether a file of an unknown type can be shown as text, from its first bytes. */
export function looksLikeText(head: Uint8Array): boolean {
  if (utf16Encoding(head)) return true;
  return head
    .subarray(0, TEXT_CHECK_BYTES)
    .every((byte) => (byte >= 0x20 && byte !== 0x7f) || TEXT_CONTROLS.has(byte));
}

/** Text in UTF-8, UTF-16 with a byte order mark, or else the Western encoding of older files. */
export function decodeText(bytes: Uint8Array): string {
  const utf16 = utf16Encoding(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
