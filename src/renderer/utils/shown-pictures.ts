import type { FileViewerResult } from "../../electron/preload";

type PictureFile = NonNullable<FileViewerResult["data"]>;

export interface ShownPicture {
  file: PictureFile;
  /** Known once the picture was drawn, so it can take its place before it is decoded again. */
  width?: number;
  height?: number;
}

/** Pictures travel as data URLs, so the characters kept are what they cost. */
const MAX_CHARS = 48_000_000;

/**
 * The pictures shown lately. The feed draws a row anew when its steps fold, a turn ends or the
 * reader scrolls back to it; without this a picture turned into a placeholder each time and
 * was read again. Files change, so whoever recalls one still reads it again behind it.
 */
const shown = new Map<string, ShownPicture>();
let shownChars = 0;

const keyOf = (filePath: string, workspacePath: string) => `${workspacePath}\n${filePath}`;
const charsOf = (picture: ShownPicture) => picture.file.content?.length ?? 0;

function drop(key: string): void {
  const picture = shown.get(key);
  if (!picture) return;
  shownChars -= charsOf(picture);
  shown.delete(key);
}

export function recallPicture(filePath: string, workspacePath: string): ShownPicture | undefined {
  return shown.get(keyOf(filePath, workspacePath));
}

/** Keeps the newest version of a picture and lets the ones shown longest ago go. */
export function rememberPicture(
  filePath: string,
  workspacePath: string,
  file: PictureFile,
): ShownPicture {
  const key = keyOf(filePath, workspacePath);
  const known = shown.get(key);
  const picture = known?.file.content === file.content ? { ...known, file } : { file };
  drop(key);
  if (charsOf(picture) > MAX_CHARS) return picture;
  shown.set(key, picture);
  shownChars += charsOf(picture);
  for (const oldest of shown.keys()) {
    if (shownChars <= MAX_CHARS) break;
    drop(oldest);
  }
  return picture;
}

/** For an image's `onLoad`. */
export function rememberPictureSize(
  filePath: string,
  workspacePath: string,
  image: { naturalWidth: number; naturalHeight: number },
): void {
  const picture = shown.get(keyOf(filePath, workspacePath));
  if (!picture || !image.naturalWidth || !image.naturalHeight) return;
  picture.width = image.naturalWidth;
  picture.height = image.naturalHeight;
}
