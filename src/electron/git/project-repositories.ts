import nodeFs, { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isRepositoryPath,
  MAX_PROJECT_REPOSITORIES,
  PROJECT_REPOSITORY_DEPTH,
} from "../../shared/project-repositories";
import type { WorktreeRepositoryStart } from "../../shared/types";
import { isPathInside, isPathStrictlyInside } from "../utils/path-containment";
import { GitService } from "./GitService";

/** Folders opened while looking. A project has a handful; a disk full of folders isn't one. */
const MAX_FOLDERS = 80;
/** Installed and generated files, never a repository someone works in. */
const SKIPPED = new Set(["node_modules", "vendor", "dist", "build", "target", "venv"]);

export interface ProjectRepository {
  /** Its folder in the project, with "/". */
  path: string;
  /** The real, absolute path. */
  root: string;
  branch: string;
  head: string;
}

export interface ProjectRepositories {
  repositories: ProjectRepository[];
  /** Found, but a session can't work in them. */
  leftOut: Array<{ path: string; reason: string }>;
  /** How many there are when that is too many for one project. The lists are then empty. */
  tooMany?: number;
}

function isRepositoryFolder(folder: string): boolean {
  // A folder, or the small file that a linked checkout has in its place.
  const stat = nodeFs.lstatSync(path.join(folder, ".git"), { throwIfNoEntry: false });
  return !!stat && (stat.isDirectory() || stat.isFile());
}

function subfolders(folder: string): string[] {
  let entries: nodeFs.Dirent[];
  try {
    entries = nodeFs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  // `isDirectory` is false for a link, so nothing outside the project is ever opened.
  return entries
    .filter((entry) => entry.isDirectory() && !SKIPPED.has(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * The folders of the repositories below a folder that is none itself, from its listing alone: it
 * never runs Git. What a repository contains is its own business.
 */
export function listRepositoryFolders(folder: string): string[] {
  const root = nodeFs.realpathSync.native(folder);
  // The home folder and what contains it hold someone's whole life, not a project. Looking into
  // its folders would also make macOS ask about each of them.
  if (isPathInside(root, nodeFs.realpathSync.native(os.homedir()))) return [];
  const found: string[] = [];
  let opened = 0;
  let level = [""];
  for (let depth = 1; depth <= PROJECT_REPOSITORY_DEPTH && level.length; depth++) {
    const next: string[] = [];
    for (const parent of level) {
      if (++opened > MAX_FOLDERS) return found;
      for (const name of subfolders(path.join(root, parent))) {
        const relative = parent ? `${parent}/${name}` : name;
        if (!isRepositoryPath(relative)) continue;
        if (isRepositoryFolder(path.join(root, relative))) found.push(relative);
        else next.push(relative);
      }
    }
    level = next;
  }
  return found;
}

/**
 * The Git repositories in a project folder that is no repository itself. Callers have asked
 * `GitService.isGitRepo` first: inside a repository, nested ones are submodules or its own files.
 */
export async function findProjectRepositories(
  folder: string,
  /** Whether the access settings let a session work in this folder. */
  allowed: (folder: string) => boolean = () => true,
): Promise<ProjectRepositories> {
  const root = await fs.realpath(folder).catch(() => null);
  if (!root) return { repositories: [], leftOut: [] };
  const folders = listRepositoryFolders(root);
  if (folders.length > MAX_PROJECT_REPOSITORIES)
    return { repositories: [], leftOut: [], tooMany: folders.length };
  type LeftOut = ProjectRepositories["leftOut"][number];
  const looked = await Promise.all(
    folders.map(async (relative): Promise<LeftOut | (ProjectRepository & { shared: string })> => {
      const repository = path.join(root, relative);
      if (!allowed(repository)) return { path: relative, reason: "not open to sessions" };
      try {
        const [top, shared] = await Promise.all([
          GitService.getRepoRoot(repository).then((value) => fs.realpath(value)),
          GitService.sharedFolder(repository),
        ]);
        if (top !== repository) return { path: relative, reason: "Git can't open it" };
        const head = await GitService.getHeadCommit(repository).catch(() => undefined);
        if (!head) return { path: relative, reason: "no commit yet" };
        const branch = await GitService.getCurrentBranch(repository);
        if (branch === "HEAD") return { path: relative, reason: "not on a branch" };
        return { path: relative, root: repository, branch, head, shared };
      } catch {
        return { path: relative, reason: "Git can't open it" };
      }
    }),
  );
  const result: ProjectRepositories = { repositories: [], leftOut: [] };
  const owners = new Map<string, string>();
  for (const item of looked) {
    if (!("root" in item)) {
      result.leftOut.push(item);
      continue;
    }
    const { shared, ...repository } = item;
    // Two checkouts of one repository can't both have the session's branch.
    const owner = owners.get(shared);
    if (owner) {
      result.leftOut.push({ path: repository.path, reason: `the same repository as ${owner}` });
      continue;
    }
    owners.set(shared, repository.path);
    result.repositories.push(repository);
  }
  return result;
}

export interface ProjectStart extends WorktreeRepositoryStart {
  /** The repository's real, absolute path. */
  root: string;
}

/**
 * Where a session's branch starts in each repository of a project: exactly the pinned ones, checked
 * against the folder, or every repository at its current branch.
 */
export async function projectStarts(
  folder: string,
  pins?: readonly WorktreeRepositoryStart[],
  allowed?: (folder: string) => boolean,
): Promise<ProjectStart[]> {
  if (!pins?.length) {
    const found = await findProjectRepositories(folder, allowed);
    return found.repositories.map(({ path, root, branch, head }) => ({
      path,
      root,
      branch,
      commit: head,
    }));
  }
  const root = await fs.realpath(folder);
  if (new Set(pins.map((pin) => pin.path)).size !== pins.length)
    throw new Error("A repository is named twice.");
  return Promise.all(
    pins.map(async (pin) => {
      const repository = isRepositoryPath(pin.path) ? path.join(root, pin.path) : root;
      const usable =
        isPathStrictlyInside(root, repository) &&
        (await fs.realpath(repository).catch(() => null)) === repository &&
        isRepositoryFolder(repository) &&
        (allowed?.(repository) ?? true);
      if (!usable)
        throw new Error(`The repository ${pin.path} is unavailable in this project folder.`);
      if (!(await GitService.getLocalBranches(repository)).includes(pin.branch))
        throw new Error(`Starting branch "${pin.branch}" is unavailable in ${pin.path}.`);
      const commit = await GitService.resolveCommit(repository, { commit: pin.commit });
      return { path: pin.path, root: repository, branch: pin.branch, commit };
    }),
  );
}
