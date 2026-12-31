/**
 * Which files and folders may be linked as memory (docs/linked-memory-design.md §4). A path
 * always comes from a native picker in main; it is still checked here before it is saved and
 * again whenever a source is opened, because the location can change after it was linked.
 *
 * Refused: relative paths, the disk root, the home folder itself, protected OS locations
 * (`PROTECTED_FILESYSTEM_ROOTS`), anything inside a workspace's protected segments
 * (`.git/`, `.cowork/policy/`, `.cowork/memory/transcripts/`), symbolic links, and the
 * memory folder (it is already read as memory). Inside a workspace is allowed: linked notes
 * are only read.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LinkedMemorySourceKind } from "../../../shared/linked-memory-types";
import { isProtectedFilesystemPath } from "../../security/access-profile-paths";
import { isPathInside } from "../../utils/path-containment";

/** Extensions read as notes. */
export const LINKED_NOTE_EXTENSIONS = [".md", ".markdown"] as const;
/** Extensions a single linked file may have (plain text is read as one note). */
export const LINKED_FILE_EXTENSIONS = [...LINKED_NOTE_EXTENSIONS, ".txt"] as const;
/** Largest single file read (bytes). */
export const LINKED_FILE_MAX_BYTES = 1_000_000;

/**
 * Path segments never linked or indexed (VCS, CoWork policy, transcripts): the same list as
 * `PROTECTED_WORKSPACE_SEGMENTS` in access-profile-paths.ts, matched case-insensitively where
 * the file system usually is (macOS, Windows).
 */
const PROTECTED_SEGMENTS: readonly string[][] = [
  [".git"],
  [".cowork", "policy"],
  [".cowork", "memory", "transcripts"],
];

const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

function segmentKey(part: string): string {
  const normalized = part.normalize("NFC");
  return CASE_INSENSITIVE_FS ? normalized.toLowerCase() : normalized;
}

function hasProtectedSegment(resolved: string): boolean {
  const parts = resolved.split(path.sep).filter(Boolean).map(segmentKey);
  return PROTECTED_SEGMENTS.some((segment) =>
    parts.some((_, index) => segment.every((part, offset) => parts[index + offset] === part)),
  );
}

export interface LinkedPathContext {
  /** The memory folder's root, when known. */
  memoryRepoRoot?: string | null;
}

/**
 * Why `candidate` cannot be linked as `kind`, or null. Resolves symlinks in the parent
 * folders (the checked location is the real one) and refuses a path that is itself a link.
 */
export async function linkedSourcePathProblem(
  candidate: string,
  kind: LinkedMemorySourceKind,
  context: LinkedPathContext = {},
): Promise<string | null> {
  // A Git repository is cloned by CoWork into its own folder, never picked on disk.
  if (kind === "git") return "A Git repository is linked by its URL, not a folder.";
  const raw = String(candidate || "").trim();
  if (!raw) return "Choose a file or folder.";
  if (!path.isAbsolute(raw)) return "Use an absolute path.";
  const resolved = path.resolve(raw);
  if (resolved === path.parse(resolved).root) return "Choose a folder, not the disk root.";
  const home = path.resolve(os.homedir());
  if (resolved === home) return "Choose a folder inside your home folder, not the whole folder.";

  let stat;
  try {
    stat = await fs.lstat(resolved);
  } catch {
    return kind === "markdown_file" ? "The file does not exist." : "The folder does not exist.";
  }
  if (stat.isSymbolicLink()) return "Choose the real location, not a symbolic link.";

  let real: string;
  try {
    real = await fs.realpath(resolved);
  } catch {
    return "The location cannot be read.";
  }
  for (const location of new Set([resolved, real])) {
    if (isProtectedFilesystemPath(location)) return "That location is protected by the system.";
    if (hasProtectedSegment(location))
      return "That location holds version control or CoWork OS policy files.";
  }

  if (kind === "markdown_file") {
    if (!stat.isFile()) return "Choose a file.";
    const ext = path.extname(real).toLowerCase();
    if (!(LINKED_FILE_EXTENSIONS as readonly string[]).includes(ext)) {
      return "Choose a Markdown (.md) or text (.txt) file.";
    }
    if (stat.size > LINKED_FILE_MAX_BYTES) return "The file is larger than 1 MB.";
  } else if (!stat.isDirectory()) {
    return "Choose a folder.";
  }

  // Compared as real paths: a memory folder reached through a symlink must still be refused.
  const memoryRoots = new Set<string>();
  if (context.memoryRepoRoot) {
    const configured = path.resolve(context.memoryRepoRoot);
    memoryRoots.add(configured);
    memoryRoots.add(await fs.realpath(configured).catch(() => configured));
  }
  for (const memoryRoot of memoryRoots) {
    if (isPathInside(memoryRoot, real) || isPathInside(real, memoryRoot)) {
      return "The memory folder is already part of memory.";
    }
  }
  if (kind === "obsidian") {
    try {
      const vaultConfig = await fs.stat(path.join(real, ".obsidian"));
      if (!vaultConfig.isDirectory()) return "That folder is not an Obsidian vault.";
    } catch {
      return "That folder is not an Obsidian vault (it has no .obsidian folder).";
    }
  }
  return null;
}
