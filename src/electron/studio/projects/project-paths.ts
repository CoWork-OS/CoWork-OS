/**
 * Paths of a project. Whatever the window, an agent or the store says, a path is only used after
 * links are resolved and it still lies in the folder it belongs to.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { STUDIO_LIMITS } from "../../../shared/studio";
import { createLogger } from "../../utils/logger";
import { isPathInside, relativePathEscapes } from "../../utils/path-containment";
import { getLegacyTempWorkspaceRoot, getTempWorkspaceRoot } from "../../utils/temp-workspace";
import type { StudioWorkspace } from "../contracts";
export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

const logger = createLogger("StudioProjects");

const OUTSIDE_WORKSPACE = "The project folder must be inside its workspace.";

/** A relative path in the form it is stored and shown: `kareler2/s1`, `.` for the folder itself. */
export function toStoredPath(relative: string): string {
  const parts = path.normalize(relative).split(path.sep).filter(Boolean);
  return parts.join("/") || ".";
}

function assertRelative(relative: string, outside: string): void {
  if (relative.length > STUDIO_LIMITS.path) throw new Error("This path is too long.");
  if (relative.includes("\0") || relativePathEscapes(relative)) throw new Error(outside);
}

/** Codes of a drive that is gone, asleep or out of reach. */
const NO_ANSWER = new Set([
  "EIO",
  "ETIMEDOUT",
  "ENXIO",
  "ENODEV",
  "ESTALE",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTCONN",
]);

/** What went wrong, for the person. Messages of the system carry codes and full paths. */
export function describePathProblem(error: unknown): string {
  const code: unknown = (error as { code?: unknown } | null)?.code;
  if (typeof code !== "string") {
    return error instanceof Error ? error.message : "This folder could not be read.";
  }
  logger.debug("A path of a film could not be read:", error);
  if (code === "EACCES" || code === "EPERM") {
    return "CoWork OS may not open this folder. Allow it in the settings of your system.";
  }
  if (code === "ELOOP") return "This path is a link that leads back to itself.";
  if (code === "ENAMETOOLONG") return "This path is too long.";
  if (NO_ANSWER.has(code)) return "The drive with this folder does not answer.";
  return isMissing(error) ? "This is not there anymore." : "This folder could not be read.";
}

const readable = (error: unknown) => new Error(describePathProblem(error), { cause: error });

/** Links resolved; an error says in words what is wrong. */
export async function realPath(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch (error) {
    throw readable(error);
  }
}

/**
 * Refuses the folders of sessions without a folder of their own. CoWork empties them, and the
 * film would go with them.
 */
export async function assertLastingFolder(folder: string): Promise<void> {
  const real = await fs.realpath(folder).catch(() => path.resolve(folder));
  for (const root of [getTempWorkspaceRoot(), getLegacyTempWorkspaceRoot()]) {
    const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
    if (isPathInside(realRoot, real)) {
      throw new Error(
        "This is a temporary folder that CoWork OS empties. Move the project to a folder of your own first.",
      );
    }
  }
}

/** Absolute path of an existing folder below a workspace, with links resolved. */
export async function resolveProjectFolder(
  workspace: StudioWorkspace,
  folder: string,
): Promise<string> {
  assertRelative(folder, OUTSIDE_WORKSPACE);
  const root = await realFolder(workspace.path, "The folder of the workspace is not there.");
  const film = await realFolder(path.resolve(root, folder), "The project folder is not there.");
  if (!isPathInside(root, film)) throw new Error(OUTSIDE_WORKSPACE);
  return film;
}

async function realFolder(folder: string, missing: string): Promise<string> {
  let real: string;
  try {
    real = await fs.realpath(folder);
  } catch (error) {
    throw isMissing(error) ? new Error(missing) : readable(error);
  }
  const stats = await fs.stat(real).catch((error: unknown) => {
    throw readable(error);
  });
  if (!stats.isDirectory()) throw new Error("Choose a folder for the project.");
  return real;
}

/**
 * Absolute path of something inside `root` (already resolved), which may not exist yet. For a
 * new path the nearest folder that exists decides, so a link cannot lead out of the film.
 */
export async function resolveInside(
  root: string,
  relative: string,
  outside = "This path must be inside the project folder.",
): Promise<string> {
  assertRelative(relative, outside);
  let existing = path.resolve(root, relative);
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await fs.realpath(existing);
      const full = path.join(real, ...rest);
      if (!isPathInside(root, full)) throw new Error(outside);
      return full;
    } catch (error) {
      if (!isMissing(error)) throw readable(error);
    }
    const link = await fs.lstat(existing).catch(() => null);
    if (link?.isSymbolicLink()) throw new Error("This path is a link that leads nowhere.");
    if (existing === root) throw new Error("The project folder is not there.");
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
}

/** Where an absolute file or folder the person chose lies in a workspace, or null outside it. */
export async function relativeToWorkspace(
  workspace: StudioWorkspace,
  absolute: string,
): Promise<string | null> {
  const [root, real] = await Promise.all([fs.realpath(workspace.path), fs.realpath(absolute)]);
  return isPathInside(root, real) ? toStoredPath(path.relative(root, real)) : null;
}
