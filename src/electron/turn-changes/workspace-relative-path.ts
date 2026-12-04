import * as fs from "fs";
import * as path from "path";

/**
 * A changed file's path relative to the workspace, as the turn_changes_undone event reports it.
 * The change journal stores real paths, so a workspace reached through a symlink (macOS /var is
 * /private/var) is matched by its real path too. A file outside the workspace keeps its path.
 */
export function toWorkspaceRelativePath(
  workspacePath: string | undefined,
  filePath: string,
): string {
  if (!workspacePath) return filePath;
  const inside = (base: string): string | null => {
    const relative = path.relative(base, filePath);
    if (!relative || path.isAbsolute(relative)) return null;
    return relative === ".." || relative.startsWith(`..${path.sep}`) ? null : relative;
  };
  let realWorkspace = workspacePath;
  try {
    realWorkspace = fs.realpathSync(workspacePath);
  } catch {
    // A workspace that is gone has no real path; the plain one is all there is.
  }
  return inside(workspacePath) ?? inside(realWorkspace) ?? filePath;
}
