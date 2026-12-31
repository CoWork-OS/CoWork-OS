/**
 * Puts a value on one line so it can be written into a raw email header.
 *
 * Headers are separated by line breaks, so a CR or LF inside a value would start a new header.
 * Each run of line breaks, with the indent that follows it in a folded header, becomes one space:
 * removing it instead could join two addresses into a different one.
 */
export function toHeaderValue(value: string): string {
  return value.replace(/[\r\n]+[ \t]*/g, " ");
}
