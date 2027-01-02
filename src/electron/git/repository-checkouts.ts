import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { WorktreeInfo } from "../../shared/types";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { createLogger } from "../utils/logger";
import { checkoutLeftovers, nameFiles } from "./checkout-leftovers";
import { GitService } from "./GitService";
import { sshHosts } from "./ssh-host-alias";

const logger = createLogger("RepositoryCheckouts");

/** For features that work on one branch of one repository. */
export const SEVERAL_REPOSITORIES =
  "This session works in several repositories, which this doesn't support yet.";

/**
 * The checkouts of a session: one per repository when its project folder holds several, else the
 * session's only one. Each reads like an ordinary checkout, so the review code needs no second path.
 */
export function repositoryCheckouts(info: WorktreeInfo): WorktreeInfo[] {
  if (!info.repositories) return [info];
  const { repositories, ...session } = info;
  return repositories.map((entry) => ({
    ...session,
    repository: entry.path,
    repoPath: path.join(session.repoPath ?? "", ...entry.path.split("/")),
    worktreePath: path.join(session.worktreePath, ...entry.path.split("/")),
    baseBranch: entry.baseBranch,
    baseCommit: entry.baseCommit,
    lastCommitSha: entry.lastCommitSha,
    lastCommitMessage: entry.lastCommitMessage,
    mergeResult: entry.mergeResult,
  }));
}

/** The one checkout a request is about. */
export function repositoryCheckout(info: WorktreeInfo, repository?: string): WorktreeInfo {
  if (!info.repositories && repository === undefined) return info;
  const found = repositoryCheckouts(info).find((item) => item.repository === repository);
  if (found && repository !== undefined) return found;
  throw new Error(
    repository === undefined
      ? "Choose one of this session's repositories."
      : `This session has no checkout of ${repository}.`,
  );
}

/** What lies in a project or session folder beside its repositories, as the topmost entries. */
async function looseEntries(folder: string, repositories: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  const look = async (parent: string): Promise<void> => {
    for (const name of await fs.readdir(path.join(folder, parent))) {
      const relative = parent ? `${parent}/${name}` : name;
      if (repositories.includes(relative)) continue;
      if (repositories.some((item) => item.startsWith(`${relative}/`))) await look(relative);
      else found.push(relative);
    }
  };
  await look("");
  return found.sort();
}

const MAX_LOOSE_FILES = 50;
const MAX_LOOSE_BYTES = 256 * 1024;

/**
 * Copies the project folder's own files (instructions, a compose file, a workspace manifest) next
 * to the checkouts, so a session finds them where the project has them. Nothing private or large,
 * and no folders: those stay in the project.
 */
export async function copyLooseFiles(
  project: string,
  session: string,
  repositories: readonly string[],
): Promise<string[]> {
  const copied: string[] = [];
  for (const name of await fs.readdir(project)) {
    if (copied.length === MAX_LOOSE_FILES) break;
    if (repositories.includes(name) || name === ".DS_Store" || isSecretLikePath(name)) continue;
    const source = path.join(project, name);
    try {
      const stat = await fs.lstat(source);
      if (!stat.isFile() || stat.size > MAX_LOOSE_BYTES) continue;
      const copy = path.join(session, name);
      await fs.copyFile(source, copy, constants.COPYFILE_EXCL);
      // With the original's time, a later one says the session edited its copy (`besideNote`).
      await fs.utimes(copy, stat.atime, stat.mtime);
      copied.push(name);
    } catch {
      // Unreadable, or gone since the listing. The session works without it.
    }
  }
  return copied.sort();
}

/**
 * Files in a session's folder that are in none of its repositories and not in the project either.
 * No branch has them, so they would be gone with the folder.
 */
export async function looseLeftovers(info: WorktreeInfo): Promise<string[]> {
  const repositories = (info.repositories ?? []).map((item) => item.path);
  const entries = await looseEntries(info.worktreePath, repositories);
  return checkoutLeftovers(info.repoPath ?? "", info.worktreePath, entries);
}

/**
 * What the session made or edited beside its repositories. No merge or pull request brings it to
 * the project, so the person has to hear about it. Undefined when there is nothing to say.
 */
export async function besideNote(info: WorktreeInfo): Promise<string | undefined> {
  if (!info.repositories) return undefined;
  const files: string[] = [];
  try {
    for (const file of await looseLeftovers(info)) {
      if (file === ".cowork/" || file.startsWith(".cowork/")) continue;
      const own = await fs.lstat(path.join(info.worktreePath, file));
      const inProject = await fs.lstat(path.join(info.repoPath ?? "", file)).catch(() => null);
      // An untouched copy differs too once the project's own file has moved on.
      if (inProject?.isFile() && own.mtimeMs <= info.createdAt) continue;
      files.push(file);
    }
  } catch (error) {
    logger.warn(`Could not look beside the repositories of ${info.taskId}.`, error);
  }
  if (!files.length) return undefined;
  const folder = path
    .relative(info.repoPath ?? "", info.worktreePath)
    .split(path.sep)
    .join("/");
  const [is, it] = files.length === 1 ? ["is", "it"] : ["are", "them"];
  return `${nameFiles(files)} ${is} in no repository, so merging leaves ${it} in ${folder}. Copy ${it} to the project if you need ${it}.`;
}

/** Whether Git still knows this folder as the checkout of the session's branch. */
export async function isRegisteredCheckout(info: WorktreeInfo): Promise<boolean> {
  const folder = await fs.realpath(info.worktreePath).catch(() => null);
  if (!folder) return false;
  const registered = await GitService.listWorktrees(info.repoPath || folder);
  return registered.some(
    (item) => item.branch === info.branchName && path.resolve(item.path) === folder,
  );
}

/** Makes every checkout of a new session, or none: a half-made one would look like lost work. */
export async function createRepositoryCheckouts(info: WorktreeInfo): Promise<void> {
  const made: WorktreeInfo[] = [];
  await fs.mkdir(info.worktreePath);
  try {
    // One at a time, so a failure names its repository and leaves nothing half done elsewhere.
    for (const checkout of repositoryCheckouts(info)) {
      try {
        await fs.mkdir(path.dirname(checkout.worktreePath), { recursive: true });
        await GitService.createWorktree(
          checkout.repoPath!,
          checkout.worktreePath,
          checkout.branchName,
          checkout.baseCommit,
        );
        made.push(checkout);
      } catch (error) {
        throw new Error(
          `${checkout.repository}: ${error instanceof Error ? error.message : "Git failed"}`,
        );
      }
    }
  } catch (error) {
    for (const checkout of made) {
      try {
        await GitService.removeWorktree(checkout.repoPath!, checkout.worktreePath);
        await GitService.deleteBranch(checkout.repoPath!, checkout.branchName);
      } catch (cleanup) {
        logger.warn(`Left a new checkout of ${checkout.repository} in place.`, cleanup);
      }
    }
    await removeEmptyFolders(info.worktreePath);
    throw error;
  }
}

/** Only folders with nothing in them. Any file stops it. */
async function removeEmptyFolders(folder: string): Promise<void> {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries)
    if (entry.isDirectory()) await removeEmptyFolders(path.join(folder, entry.name));
  await fs.rmdir(folder).catch(() => {});
}

/** What a checkout has that is saved nowhere else, for "… before removing it". */
async function unsaved(info: WorktreeInfo): Promise<string | undefined> {
  const pending = await GitService.pendingPaths(info.worktreePath);
  if (pending.length) return `${nameFiles(pending)} in ${info.repository}`;
  const left = await GitService.checkoutLeftovers(info.repoPath!, info.worktreePath);
  return left.length ? `${nameFiles(left)} in ${info.repository}` : undefined;
}

/**
 * Removes all checkouts of a session and its folder. Everything is looked at before anything goes,
 * so it either keeps the whole session or removes it. `accepted` are files the person gave up.
 */
export async function removeRepositoryCheckouts(
  info: WorktreeInfo,
  accepted: Readonly<Record<string, readonly string[]>> = {},
): Promise<void> {
  const checkouts = repositoryCheckouts(info);
  if (!info.repositories || !checkouts.length)
    throw new Error("This session's checkouts can't be identified.");
  for (const checkout of checkouts) {
    if (!(await isRegisteredCheckout(checkout)))
      throw new Error(`The checkout of ${checkout.repository} is missing or on another branch.`);
    const kept = accepted[checkout.repository!] ? undefined : await unsaved(checkout);
    if (kept) throw new Error(`${kept} exists only there. Commit, move or delete it first.`);
  }
  const looseFiles = async () =>
    (await looseLeftovers(info)).filter((file) => !accepted[""]?.includes(file));
  const loose = await looseFiles();
  if (loose.length)
    throw new Error(
      `${nameFiles(loose)} in the session's folder is in no repository. Move or delete it first.`,
    );
  for (const checkout of checkouts)
    await GitService.removeCleanCheckout(
      checkout.repoPath!,
      checkout.worktreePath,
      accepted[checkout.repository!],
    );
  // Left are copies the project folder has too, and what the person gave up. Asked again, because
  // removing installed packages can take minutes.
  if ((await looseFiles()).length) logger.warn(`Left new files in ${info.worktreePath}.`);
  else await fs.rm(info.worktreePath, { recursive: true, force: true });
}

/** The checkout whose repository on GitHub a pull request belongs to. */
export async function findPullRequestCheckout(
  info: WorktreeInfo,
  url: string,
): Promise<WorktreeInfo | undefined> {
  const wanted = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+/i.exec(url)?.[1].toLowerCase();
  if (!wanted) return undefined;
  for (const checkout of repositoryCheckouts(info)) {
    const remotes = await GitService.getRemotes(checkout.repoPath!);
    for (const remote of remotes)
      if ((await sshHosts.gitHubName(remote.url))?.toLowerCase() === wanted) return checkout;
  }
  return undefined;
}
