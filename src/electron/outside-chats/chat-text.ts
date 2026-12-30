/** Small helpers for text and folders that another program wrote down. */
import * as fs from "node:fs/promises";
import * as path from "node:path";

/** At most `max` characters, without half of an emoji at the end. */
export function cutText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** Without line breaks, control characters and marks that turn the direction of the text. */
export const oneLine = (value: string, max: number): string =>
  cutText(
    value
      .slice(0, max * 8)
      .replace(/[\p{Cc}\p{Bidi_C}\s]+/gu, " ")
      .trim(),
    max,
  );

export async function isFolder(folder: string): Promise<boolean> {
  if (!path.isAbsolute(folder)) return false;
  return fs.stat(folder).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
}
