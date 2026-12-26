/**
 * A session without a folder of its own works in a temporary folder that CoWork made for it.
 * Everything there was made by the session, so clearing its own previews or test output is not
 * worth a question each time.
 *
 * Security: this lifts the consent for `rm` in that one case. It never applies to a folder the
 * person chose. The paths must be plain, relative and without hidden parts (uploads are kept in
 * `.cowork`), they must be found in the temporary folder, and no link may lead out of it. All
 * other rules still read the rest of the command.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { plainRelativeDeletes } from "../../../shared/shell-network";
import type { Workspace } from "../../../shared/types";
import { isPathInside } from "../../utils/path-containment";

const MAX_ENTRIES = 20_000;

interface FolderContents {
  /** Every entry, as `/a/b/c`, so the end of a path can be looked up from any folder. */
  paths: string[];
  /** Names of links to somewhere else. */
  links: Set<string>;
}

/** Null when the folder is too large to look through, or can't be read. */
function readFolder(root: string): FolderContents | null {
  const found: FolderContents = { paths: [], links: new Set() };
  const folders = [""];
  try {
    for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
      for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
        const name = `${folder}/${entry.name}`;
        if (found.paths.push(name) > MAX_ENTRIES) return null;
        if (entry.isSymbolicLink()) found.links.add(entry.name);
        else if (entry.isDirectory()) folders.push(name);
      }
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * The command with each `rm` of the session's own temporary files blanked out, for the consent
 * check only. The program keeps the folder of an earlier `cd`, so the place a path starts from is
 * not known: it has to fit somewhere in the temporary folder.
 */
export function withoutOwnScratchDeletes(
  command: string,
  workspace: Pick<Workspace, "path" | "isTemp">,
  toolInput: unknown,
): string {
  if (workspace.isTemp !== true || !workspace.path) return command;
  const deletes = plainRelativeDeletes(command);
  if (deletes.length === 0) return command;
  const cwd = (toolInput as { cwd?: unknown } | undefined)?.cwd;
  if (cwd !== undefined) {
    if (typeof cwd !== "string") return command;
    if (!isPathInside(workspace.path, path.resolve(workspace.path, cwd))) return command;
  }
  const folder = readFolder(workspace.path);
  if (!folder) return command;
  const isOwn = (target: string) => {
    const parts = target.split("/").filter(Boolean);
    const passed = target.endsWith("/") ? parts : parts.slice(0, -1);
    if (passed.some((part) => part.includes("*") || folder.links.has(part))) return false;
    // One that was not made yet is fine when the folder around it is there.
    const known = parts.length > 1 ? parts.slice(0, -1) : parts;
    return folder.paths.some((entry) => entry.endsWith(`/${known.join("/")}`));
  };
  let result = command;
  for (const { start, end, targets } of deletes) {
    if (!targets.every(isOwn)) continue;
    result = `${result.slice(0, start)}${"x".repeat(end - start)}${result.slice(end)}`;
  }
  return result;
}
