import * as nodePath from "node:path";

/**
 * The one place that decides whether a path stays inside a directory.
 *
 * A hand-written check that `path.relative()` begins with the two characters
 * `..` treats a child named `..env` or `..cache` as if it left the parent. In
 * an allow check that only refuses a legitimate file, but in a deny rule or a
 * protected location it lets the write through. `npm run lint` rejects that
 * idiom (scripts/qa/check-path-containment-idiom.mjs), so use these helpers.
 */

export type PathContainmentApi = Pick<
  typeof nodePath,
  "isAbsolute" | "normalize" | "relative" | "sep"
>;

/**
 * True when `relativePath` (usually a `path.relative()` result, or a relative
 * path a caller received) points outside its base: it is `..`, begins with a
 * `..` segment once normalized, or is absolute (on Windows, another drive).
 * `""` and `.` mean the base itself and do not escape.
 */
export function relativePathEscapes(
  relativePath: string,
  pathApi: PathContainmentApi = nodePath,
): boolean {
  if (relativePath === "") return false;
  if (pathApi.isAbsolute(relativePath)) return true;
  const normalized = pathApi.normalize(relativePath);
  return (
    normalized === ".." ||
    normalized.startsWith(`..${pathApi.sep}`) ||
    // Windows accepts both separators in input.
    (pathApi.sep === "\\" && normalized.startsWith("../"))
  );
}

/**
 * True when `candidatePath` is `parentPath` or lies inside it. The check is
 * lexical: resolve symlinks first (for example with `realpath`) when the paths
 * come from user or model input.
 */
export function isPathInside(
  parentPath: string,
  candidatePath: string,
  pathApi: PathContainmentApi = nodePath,
): boolean {
  return !relativePathEscapes(pathApi.relative(parentPath, candidatePath), pathApi);
}

/** True when `candidatePath` lies inside `parentPath` and is not `parentPath` itself. */
export function isPathStrictlyInside(
  parentPath: string,
  candidatePath: string,
  pathApi: PathContainmentApi = nodePath,
): boolean {
  const relative = pathApi.relative(parentPath, candidatePath);
  return relative !== "" && !relativePathEscapes(relative, pathApi);
}

/**
 * Fold a path the way the platform's default filesystem compares names, so two
 * spellings of the same location compare equal. APFS and HFS+ (macOS) ignore
 * letter case and Unicode normalization (`café` typed precomposed or with a
 * combining accent); NTFS (Windows) ignores letter case. Linux filesystems are
 * compared exactly.
 */
export function filesystemComparisonKey(
  inputPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "darwin") return inputPath.normalize("NFC").toLowerCase();
  if (platform === "win32") return inputPath.toLowerCase();
  return inputPath;
}

/**
 * `isPathInside` after folding both paths with `filesystemComparisonKey`. Use it
 * for policy decisions (deny rules, protected locations) where a different
 * spelling of a denied folder must still match it.
 */
export function isFilesystemPathInside(
  parentPath: string,
  candidatePath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isPathInside(
    filesystemComparisonKey(parentPath, platform),
    filesystemComparisonKey(candidatePath, platform),
  );
}
