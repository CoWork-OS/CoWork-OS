import fs from "fs";
import path from "path";
import { MAX_RECIPE_COPY_BYTES, normalizeRecipePath } from "../../shared/worktree-recipe";

export interface RecipeCopyResult {
  copied: string[];
  /** Path and why it wasn't copied. */
  skipped: Array<{
    path: string;
    reason:
      | "missing"
      | "not_a_file"
      | "too_large"
      | "exists"
      | "outside"
      | "not_ignored"
      | "failed";
  }>;
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Copies a recipe's untracked files (such as `.env`) from the main checkout into a new worktree.
 * Only regular files inside the repository, up to 1 MB each, that the worktree doesn't already
 * have. A path through a symlink that leads outside either folder is skipped.
 */
export function copyRecipeFiles(
  repoRoot: string,
  worktreeRoot: string,
  files: readonly string[],
  /**
   * Whether git ignores the path in the worktree. A file git would track is skipped, so a copied
   * secret is never committed by the worktree's automatic commits.
   */
  isIgnored: (relativePath: string) => boolean = () => true,
): RecipeCopyResult {
  const result: RecipeCopyResult = { copied: [], skipped: [] };
  let realRepo: string;
  let realWorktree: string;
  try {
    realRepo = fs.realpathSync(repoRoot);
    realWorktree = fs.realpathSync(worktreeRoot);
  } catch {
    return result;
  }
  for (const entry of files) {
    const relative = normalizeRecipePath(entry);
    if (!relative) continue;
    const source = path.join(realRepo, ...relative.split("/"));
    const target = path.join(realWorktree, ...relative.split("/"));
    try {
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(source);
      } catch {
        result.skipped.push({ path: relative, reason: "missing" });
        continue;
      }
      if (!stat.isFile()) {
        result.skipped.push({ path: relative, reason: "not_a_file" });
        continue;
      }
      const realSource = fs.realpathSync(source);
      if (
        !within(realRepo, realSource) ||
        within(realWorktree, realSource) ||
        PRIVATE_FOLDERS.some((folder) => within(path.join(realRepo, folder), realSource))
      ) {
        result.skipped.push({ path: relative, reason: "outside" });
        continue;
      }
      if (!isIgnored(relative)) {
        result.skipped.push({ path: relative, reason: "not_ignored" });
        continue;
      }
      if (stat.size > MAX_RECIPE_COPY_BYTES) {
        result.skipped.push({ path: relative, reason: "too_large" });
        continue;
      }
      if (fs.existsSync(target) || isSymlink(target)) {
        result.skipped.push({ path: relative, reason: "exists" });
        continue;
      }
      // The folders on the way must stay inside the worktree, checked before any is made.
      const parent = path.dirname(target);
      const existing = deepestExisting(parent);
      const realExisting = fs.realpathSync(existing);
      if (realExisting !== realWorktree && !within(realWorktree, realExisting)) {
        result.skipped.push({ path: relative, reason: "outside" });
        continue;
      }
      fs.mkdirSync(parent, { recursive: true });
      const realParent = fs.realpathSync(parent);
      if (realParent !== realWorktree && !within(realWorktree, realParent)) {
        result.skipped.push({ path: relative, reason: "outside" });
        continue;
      }
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      result.copied.push(relative);
    } catch {
      result.skipped.push({ path: relative, reason: "failed" });
    }
  }
  return result;
}

/** Folders of the main checkout that are never copied from, even through a symlink. */
const PRIVATE_FOLDERS = [".git", ".cowork", ".cowork-worktrees"];

function deepestExisting(folder: string): string {
  let current = folder;
  while (!fs.existsSync(current)) {
    const up = path.dirname(current);
    if (up === current) break;
    current = up;
  }
  return current;
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}
