/** How many leading bytes are enough to tell binary data from text. */
export const BINARY_CHECK_BYTES = 8192;

/** NUL bytes in the first 8 KB mark binary data; UTF-16 text (with a byte order mark) is exempt. */
export function looksBinary(body: Uint8Array): boolean {
  const utf16Bom =
    body.length >= 2 &&
    ((body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff));
  return !utf16Bom && body.subarray(0, BINARY_CHECK_BYTES).includes(0);
}
