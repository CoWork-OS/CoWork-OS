/** Home folders on macOS, Linux and Windows. The shared ones belong to nobody. */
const HOME_FOLDER =
  /^(?:\/Users\/(?!Shared(?:\/|$))[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\(?!Public(?:\\|$))[^\\]+)(?=[\\/]|$)/;

/** "/Users/sam/Projects/api" → "~/Projects/api". */
export function shortenHomePath(path: string): string {
  return path.replace(HOME_FOLDER, "~");
}

/**
 * What to show next to a folder's name: where the folder is. The name is left out when the path
 * ends with it, so a row reads "api  ~/Projects"; a renamed folder keeps its whole path.
 */
export function folderLocation(name: string, path: string): string {
  const trimmed = path.replace(/(?<=[^\\/])[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (cut < 0 || trimmed.slice(cut + 1) !== name) return shortenHomePath(trimmed);
  return shortenHomePath(trimmed.slice(0, cut)) || trimmed.slice(0, cut + 1);
}
