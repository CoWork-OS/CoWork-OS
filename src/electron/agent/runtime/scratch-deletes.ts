/**
 * A session without a folder of its own works in a temporary folder that CoWork made for it.
 * Clearing its own previews or test output there is not worth a question each time.
 *
 * Security: this lifts the consent for `rm` in that one case, and only for a command that is run
 * with the check of guardOwnScratchDeletes. It never applies to a folder the person chose. The
 * paths must be plain, relative and without hidden parts (attached files are kept in `.cowork`),
 * may not lead through a link, and may not hold files older than the folder: those were moved in
 * from elsewhere. All other rules still read the rest of the command.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  literalDeletes,
  maskShellDataArguments,
  plainRelativeDeletes,
} from "../../../shared/shell-network";
import type { Workspace } from "../../../shared/types";
import { isPathStrictlyInside } from "../../utils/path-containment";

const MAX_ENTRIES = 20_000;

type SessionFolder = Pick<Workspace, "path" | "isTemp">;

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
 * check only. Where in the folder the command starts is not known, so a path stands for every
 * entry it could mean.
 */
export function withoutOwnScratchDeletes(command: string, workspace: SessionFolder): string {
  if (workspace.isTemp !== true || !workspace.path) return command;
  const found = plainRelativeDeletes(command);
  if (!found) return command;
  const root = workspace.path;
  const folder = readFolder(root);
  if (!folder) return command;
  const throughLink = (parts: string[]) => parts.some((part) => folder.links.has(part));
  if (found.folders.some((target) => throughLink(target.split("/")))) return command;
  const madeHere = (entry: string, since: number) => {
    try {
      // `mv` from another disk makes a new file, which keeps only the time of the last change.
      const { birthtimeMs, mtimeMs } = fs.lstatSync(path.join(root, entry));
      return Math.min(birthtimeMs, mtimeMs) >= since;
    } catch {
      return false;
    }
  };
  const isOwn = (target: string) => {
    const parts = target.split("/").filter(Boolean);
    const passed = target.endsWith("/") ? parts : parts.slice(0, -1);
    if (passed.some((part) => part.includes("*")) || throughLink(passed)) return false;
    // A pattern stands for anything in its folder.
    const fixed = `/${(target.includes("*") ? parts.slice(0, -1) : parts).join("/")}`;
    const meant = folder.paths.filter((entry) => `${entry}/`.includes(`${fixed}/`));
    if (meant.some((entry) => entry.slice(0, entry.indexOf(fixed)).includes("/."))) return false;
    const since = fs.statSync(root).birthtimeMs;
    return meant.every((entry) => madeHere(entry, since));
  };
  let result = command;
  for (const { start, end, targets } of found.deletes) {
    if (!targets.every(isOwn)) continue;
    result = `${result.slice(0, start)}${"x".repeat(end - start)}${result.slice(end)}`;
  }
  return result;
}

/**
 * The command as it has to be run for withoutOwnScratchDeletes to hold: it stops at once when the
 * shell is not inside the session's folder, for example after an earlier `cd`. Null when the
 * command deletes nothing of the session's own.
 */
export function guardOwnScratchDeletes(command: string, workspace: SessionFolder): string | null {
  const read = maskShellDataArguments(command);
  if (withoutOwnScratchDeletes(read, workspace) === read) return null;
  let root: string;
  try {
    root = fs.realpathSync(workspace.path);
  } catch {
    return null;
  }
  const quoted = `'${root.replace(/'/g, `'\\''`)}/'`;
  return `unset CDPATH; case "$(pwd -P)/" in ${quoted}*) ;; *) echo "Not run: this deletes files by a relative path, but the shell is outside this session's folder. Use absolute paths." >&2; exit 1 ;; esac\n${command}`;
}

/** Whether everything at a path was made since then, in a temporary folder of this computer. */
function isOwnTempFile(target: string, since: number): boolean {
  const parts = target.split("/").slice(1);
  // CoWork keeps the folders of all sessions in its own one. A repository may hold unsaved work.
  if (parts.some((part) => !part || part.startsWith(".") || part === "cowork-os-temp")) {
    return false;
  }
  try {
    const roots = ["/tmp", os.tmpdir()].map((root) => fs.realpathSync(root));
    // The nearest folder that exists: a link in the path may lead out of the temporary folder.
    let folder = path.dirname(target);
    while (!fs.existsSync(folder)) folder = path.dirname(folder);
    const rest = path.relative(folder, target);
    const real = path.join(fs.realpathSync(folder), rest);
    if (!roots.some((root) => isPathStrictlyInside(root, real))) return false;
    const madeHere = (entry: string) => {
      const { birthtimeMs, mtimeMs } = fs.lstatSync(entry);
      return Math.min(birthtimeMs, mtimeMs) >= since;
    };
    const found = fs.lstatSync(real, { throwIfNoEntry: false });
    if (!found) return true;
    if (!madeHere(real)) return false;
    if (!found.isDirectory()) return true;
    const entries = readFolder(real)?.paths;
    return Boolean(
      entries?.every((entry) => !/\/\.git(?:\/|$)/.test(entry) && madeHere(path.join(real, entry))),
    );
  } catch {
    return false;
  }
}

/**
 * The command with each `rm` blanked out that needs no consent in Full access, for the consent
 * check only: files in a temporary folder that were made since the session began, and Python's
 * cache folders. The paths have to be written out, so they mean the same wherever the command
 * runs. Everything else in the person's folders still asks.
 */
export function withoutHarmlessDeletes(command: string, since: number): string {
  if (process.platform === "win32") return command;
  const found = literalDeletes(command);
  let result = command;
  for (const { start, end, caches, targets } of found?.deletes ?? []) {
    const harmless =
      caches || (!found?.movesFiles && targets.every((target) => isOwnTempFile(target, since)));
    if (harmless)
      result = `${result.slice(0, start)}${"x".repeat(end - start)}${result.slice(end)}`;
  }
  return result;
}
