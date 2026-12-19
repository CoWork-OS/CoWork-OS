/**
 * Git repository sources of linked memory (docs/linked-memory-design.md §2.2, step 2).
 *
 * The user enters a remote; CoWork clones it shallowly into its own folder under the profile
 * (`<userData>/linked-memory/<sourceId>`, next to `<userData>/memory-repo`) and keeps that
 * checkout equal to the remote branch with fetch + reset. Nothing is ever committed or pushed,
 * and no credential is stored: the user's own git setup (credential helper, ssh agent) is used,
 * never prompting.
 *
 * Git runs through `runMemoryRepoGit` (hooks off, scrubbed `GIT_*` environment, no shell,
 * timeouts). The clone also limits transports to https and ssh (`protocol.allow`, kept in the
 * checkout's config for later fetches), turns symlinks into plain files and never fetches
 * submodules or tags.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { LINKED_MEMORY_GIT_BRANCH_MAX } from "../../../shared/linked-memory-types";
import { getUserDataDir } from "../../utils/user-data-dir";
import { isPathStrictlyInside } from "../../utils/path-containment";
import type { GitRunner } from "../repo/memory-repo-git";
import { memoryRepoRemoteUrlProblem } from "../repo/memory-repo-sync";

/** A checkout is pulled again when used and older than this (and on Refresh). */
export const LINKED_GIT_PULL_INTERVAL_MS = 30 * 60 * 1000;

const SOURCE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** The folder that holds every linked Git checkout of this profile. */
export function linkedMemoryCheckoutRoot(): string {
  return path.join(getUserDataDir(), "linked-memory");
}

/** The checkout folder of a source. Throws for an id that is not a plain id. */
export function linkedGitCheckoutDir(root: string, sourceId: string): string {
  if (!SOURCE_ID.test(sourceId)) throw new Error("Invalid source id.");
  const dir = path.join(path.resolve(root), sourceId);
  if (!isPathStrictlyInside(path.resolve(root), dir)) throw new Error("Invalid source id.");
  return dir;
}

/**
 * Why a remote URL cannot be linked, or null. The memory folder's sync-remote rules
 * (`memoryRepoRemoteUrlProblem`: https or ssh only, no `file://`, `ext::`, local paths,
 * option-like values or credentials in https URLs), plus: a URL is required, and an
 * `ssh://` URL may not carry a password either.
 */
export function linkedGitRemoteProblem(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "Enter the repository URL.";
  const url = value.trim();
  const problem = memoryRepoRemoteUrlProblem(url);
  if (problem) return problem;
  if (/^ssh:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.password) {
        return "Don't put credentials in the URL; use your git credential helper.";
      }
      if (!parsed.hostname || parsed.hostname.startsWith("-")) return "Not a repository URL.";
    } catch {
      return "Not a repository URL.";
    }
  }
  // scp-style `user@host:path`: a host that looks like an option is refused.
  if (/^[^/]*@-/.test(url)) return "Not a repository URL.";
  return null;
}

/** Why a branch name is refused (git's ref-name rules, kept narrow), or null. Empty is fine. */
export function linkedGitBranchProblem(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return "Not a branch name.";
  const branch = value.trim();
  if (!branch) return null;
  if (branch.length > LINKED_MEMORY_GIT_BRANCH_MAX) return "The branch name is too long.";
  if (
    !/^[A-Za-z0-9._/-]+$/.test(branch) ||
    branch.startsWith("-") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.endsWith(".") ||
    branch.endsWith(".lock") ||
    branch.includes("..") ||
    branch.includes("//") ||
    branch.split("/").some((part) => part.startsWith("."))
  ) {
    return "Not a branch name.";
  }
  return null;
}

/** A display name from a remote URL: its last path segment without `.git`. */
export function linkedGitRepoName(url: string): string {
  const tail = url
    .trim()
    .replace(/[/\\]+$/, "")
    .split(/[/:]/)
    .pop();
  return (tail ?? "").replace(/\.git$/i, "");
}

/** Remove user info from any URL in a git message (status lines and logs). */
export function redactGitMessage(text: string): string {
  return String(text || "").replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, "$1");
}

/** A git failure as one short line without credentials. */
export function linkedGitErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactGitMessage(raw).replace(/\s+/g, " ").trim().slice(0, 300) || "Git failed.";
}

/**
 * Why `dir` is not a usable checkout folder, or null: it must be strictly inside the checkout
 * root (compared as real paths), a real folder (not a symbolic link) holding a `.git` folder.
 * This replaces `linkedSourcePathProblem` for CoWork's own checkouts only.
 */
export async function linkedCheckoutPathProblem(dir: string, root: string): Promise<string | null> {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(dir);
  if (!isPathStrictlyInside(resolvedRoot, resolved)) return "The checkout is outside its folder.";
  let stat;
  try {
    stat = await fs.lstat(resolved);
  } catch {
    return "The repository has not been cloned yet.";
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return "The checkout folder was replaced.";
  try {
    const [realRoot, real] = await Promise.all([fs.realpath(resolvedRoot), fs.realpath(resolved)]);
    if (!isPathStrictlyInside(realRoot, real)) return "The checkout is outside its folder.";
    const gitDir = await fs.lstat(path.join(real, ".git"));
    if (gitDir.isSymbolicLink() || !gitDir.isDirectory()) return "The checkout is not a clone.";
  } catch {
    return "The checkout is not a clone.";
  }
  return null;
}

/**
 * Delete a source's checkout: only `<root>/<sourceId>`, checked to be strictly inside the root
 * as given and as real paths. A symbolic link there is removed, never followed. The remote is
 * never touched. Missing is fine.
 */
export async function removeLinkedGitCheckout(root: string, sourceId: string): Promise<void> {
  const dir = linkedGitCheckoutDir(root, sourceId);
  let stat;
  try {
    stat = await fs.lstat(dir);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) {
    await fs.unlink(dir);
    return;
  }
  const realRoot = await fs.realpath(path.resolve(root));
  const real = await fs.realpath(dir);
  if (!isPathStrictlyInside(realRoot, real)) {
    throw new Error("The checkout is outside its folder; it was not deleted.");
  }
  await fs.rm(real, { recursive: true, force: true });
}

export interface LinkedGitCloneOptions {
  url: string;
  branch?: string;
  /** The checkout folder; must not exist yet. */
  dir: string;
  /** Tests only: also allow local (`file`) transports for a fixture remote. */
  allowLocalRemotesForTests?: boolean;
}

/** Shallow, single-branch clone with transports limited to https and ssh. */
export async function cloneLinkedGitRepo(
  git: GitRunner,
  options: LinkedGitCloneOptions,
): Promise<void> {
  const parent = path.dirname(options.dir);
  await fs.mkdir(parent, { recursive: true });
  const branch = options.branch?.trim();
  await git(parent, [
    "clone",
    "--quiet",
    "--depth",
    "1",
    "--single-branch",
    "--no-tags",
    "--no-recurse-submodules",
    ...(branch ? ["--branch", branch] : []),
    // Kept in the checkout's config, so later fetches are limited too.
    "-c",
    "protocol.allow=never",
    "-c",
    "protocol.https.allow=always",
    "-c",
    "protocol.ssh.allow=always",
    ...(options.allowLocalRemotesForTests ? ["-c", "protocol.file.allow=always"] : []),
    "-c",
    "core.symlinks=false",
    "--",
    options.url,
    options.dir,
  ]);
}

/**
 * Make the checkout equal to its remote branch: shallow fetch, then a hard reset to the
 * upstream. Nothing is committed or pushed.
 */
export async function pullLinkedGitRepo(git: GitRunner, dir: string): Promise<void> {
  await git(dir, ["fetch", "--quiet", "--depth", "1", "--no-tags", "origin"]);
  await git(dir, ["reset", "--quiet", "--hard", "@{upstream}"]);
}
