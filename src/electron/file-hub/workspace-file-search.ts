/**
 * File-name search across a whole workspace, for the command menu's Files scope.
 *
 * The workspace is walked once and its file list kept for a short while, so each keystroke
 * only filters a list in memory. Only names are read: no file is opened or followed.
 */

import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import {
  MAX_WORKSPACE_FILE_HITS,
  type WorkspaceFileSearchResult,
} from "../../shared/workspace-file-search";
import { isProtectedFilesystemPath } from "../security/access-profile-paths";

export interface WorkspaceFileScan {
  /** Paths from the root, with "/" separators. */
  files: string[];
  partial: boolean;
}

export interface WorkspaceFileScanLimits {
  maxFiles: number;
  /** Every name read counts, folders and skipped names too. */
  maxEntries: number;
  maxDurationMs: number;
  maxDepth: number;
}

export const DEFAULT_SCAN_LIMITS: WorkspaceFileScanLimits = {
  maxFiles: 50_000,
  maxEntries: 200_000,
  maxDurationMs: 2_000,
  maxDepth: 24,
};

/** How long a walk is reused before the next search walks the workspace again. */
export const WORKSPACE_INDEX_TTL_MS = 30_000;
/** Workspaces whose file lists are kept at once. */
const MAX_CACHED_WORKSPACES = 4;
/** The clock is read once per this many names inside a folder, so a huge folder still stops. */
const TIME_CHECK_EVERY = 256;

/**
 * Folders that hold dependencies, builds and caches. Names starting with "." are skipped as
 * well, which also keeps `.git` and `.cowork` out.
 */
const SKIPPED_FOLDERS = new Set([
  "node_modules",
  "bower_components",
  "dist",
  "build",
  "release",
  "out",
  "coverage",
  "target",
  "__pycache__",
  "venv",
  "env",
  "deriveddata",
  "pods",
]);

function isSkippedName(name: string, isFolder: boolean): boolean {
  if (name.startsWith(".")) return true;
  return isFolder && SKIPPED_FOLDERS.has(name.toLowerCase());
}

/**
 * Operating-system folders (the same list file tools refuse to change) and the home
 * folder's Library, which a workspace set to the home folder would otherwise list.
 */
export function isSkippedFolderPath(absolutePath: string): boolean {
  return (
    isProtectedFilesystemPath(absolutePath) ||
    path.resolve(absolutePath) === path.join(os.homedir(), "Library")
  );
}

export interface WorkspaceFileScanOptions {
  limits?: WorkspaceFileScanLimits;
  now?: () => number;
  /** Folders (absolute paths, the root included) to leave out with everything in them. */
  skipFolder?: (absolutePath: string) => boolean;
}

/**
 * Lists the files under `root`, folder by folder (nearest first), so a walk that stops early
 * still has the files closest to the root. Symbolic links are not followed or listed: one
 * can point outside the workspace or back into it.
 */
export async function scanWorkspaceFiles(
  root: string,
  {
    limits = DEFAULT_SCAN_LIMITS,
    now = Date.now,
    skipFolder = isSkippedFolderPath,
  }: WorkspaceFileScanOptions = {},
): Promise<WorkspaceFileScan> {
  const startedAt = now();
  const files: string[] = [];
  const queue: Array<{ relative: string; depth: number }> = [{ relative: "", depth: 0 }];
  let entries = 0;
  let partial = false;
  const outOfBudget = () =>
    files.length >= limits.maxFiles ||
    entries >= limits.maxEntries ||
    now() - startedAt > limits.maxDurationMs;

  for (let next = queue.shift(); next; next = queue.shift()) {
    if (outOfBudget()) {
      partial = true;
      break;
    }
    const absolute = path.join(root, next.relative);
    if (skipFolder(absolute)) continue;
    // A folder that can't be read is left out.
    const folder = await fs.opendir(absolute).catch(() => null);
    if (!folder) continue;
    // Iterating a Dir closes it when the loop ends, breaks or throws.
    try {
      for await (const entry of folder) {
        entries += 1;
        if (
          files.length >= limits.maxFiles ||
          entries >= limits.maxEntries ||
          (entries % TIME_CHECK_EVERY === 0 && outOfBudget())
        ) {
          partial = true;
          break;
        }
        const isFolder = entry.isDirectory();
        if (entry.isSymbolicLink() || isSkippedName(entry.name, isFolder)) continue;
        const relative = next.relative ? `${next.relative}/${entry.name}` : entry.name;
        if (isFolder) {
          if (next.depth + 1 < limits.maxDepth) queue.push({ relative, depth: next.depth + 1 });
          else partial = true;
        } else if (entry.isFile()) {
          files.push(relative);
        }
      }
    } catch {
      // The folder changed or vanished while being read: keep what was listed.
    }
    if (partial) break;
  }
  return { files, partial };
}

/**
 * 0 when a word of the query is missing from the path. Otherwise higher is better: the file
 * name is the query, then starts with it, then holds every word, then only the path does.
 */
export function workspaceFileMatchScore(relativePath: string, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const lowerPath = relativePath.toLowerCase();
  if (!words.every((word) => lowerPath.includes(word))) return 0;
  const name = lowerPath.slice(lowerPath.lastIndexOf("/") + 1);
  const joined = words.join(" ");
  if (name === joined || name.replace(/\.[^.]*$/, "") === joined) return 5;
  if (name.startsWith(joined)) return 4;
  if (words.every((word) => name.includes(word))) {
    return words.some((word) => name.startsWith(word)) ? 3 : 2;
  }
  return 1;
}

/** The best `limit` matches; ties go to the shorter path, then alphabetical order. */
export function matchWorkspaceFiles(
  files: readonly string[],
  query: string,
  limit: number,
): string[] {
  const scored: Array<{ file: string; score: number }> = [];
  for (const file of files) {
    const score = workspaceFileMatchScore(file, query);
    if (score > 0) scored.push({ file, score });
  }
  return scored
    .sort(
      (a, b) => b.score - a.score || a.file.length - b.file.length || (a.file < b.file ? -1 : 1),
    )
    .slice(0, limit)
    .map((entry) => entry.file);
}

/**
 * Keeps each workspace's file list for {@link WORKSPACE_INDEX_TTL_MS}. Searches that arrive
 * while a walk runs share that walk, and walks of different workspaces run one at a time.
 */
export class WorkspaceFileIndex {
  private readonly scans = new Map<
    string,
    { startedAt: number; scan: Promise<WorkspaceFileScan> }
  >();
  /** The walk running now, if any; the next one starts after it. */
  private walking: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly scan: (root: string) => Promise<WorkspaceFileScan> = (root) =>
      scanWorkspaceFiles(root),
    private readonly now: () => number = Date.now,
  ) {}

  async search(root: string, query: string, limit: number): Promise<WorkspaceFileSearchResult> {
    const resolvedRoot = path.resolve(root);
    const { files, partial } = await this.filesFor(resolvedRoot);
    const hits = matchWorkspaceFiles(files, query, Math.min(limit, MAX_WORKSPACE_FILE_HITS)).map(
      (relativePath) => ({
        path: path.join(resolvedRoot, ...relativePath.split("/")),
        relativePath,
        name: relativePath.slice(relativePath.lastIndexOf("/") + 1),
      }),
    );
    return { root: resolvedRoot, hits, partial };
  }

  private filesFor(root: string): Promise<WorkspaceFileScan> {
    const cached = this.scans.get(root);
    if (cached && this.now() - cached.startedAt < WORKSPACE_INDEX_TTL_MS) return cached.scan;
    const entry = {
      startedAt: this.now(),
      scan: this.walking
        .then(() => this.scan(root))
        .catch((error: unknown) => {
          // Don't keep a failed walk: the next search tries again.
          if (this.scans.get(root) === entry) this.scans.delete(root);
          throw error;
        }),
    };
    this.walking = entry.scan.catch(() => undefined);
    this.scans.delete(root);
    this.scans.set(root, entry);
    while (this.scans.size > MAX_CACHED_WORKSPACES) {
      const oldest = this.scans.keys().next().value;
      if (oldest === undefined) break;
      this.scans.delete(oldest);
    }
    return entry.scan;
  }
}
