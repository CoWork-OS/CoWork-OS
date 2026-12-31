import * as fs from "fs";
import * as path from "path";
import { relativePathEscapes } from "../utils/path-containment";

export const COWORK_TASK_TMP_ROOT = ".cowork/tmp";
export const COWORK_AUTOMATED_OUTPUT_ROOT = ".cowork/automated-outputs";

const DEFAULT_LOCAL_EXCLUDE_PATHS = [COWORK_TASK_TMP_ROOT, COWORK_AUTOMATED_OUTPUT_ROOT];

const excludeUpdates = new Set<string>();

interface GitDirInfo {
  repoRoot: string;
  gitDir: string;
}

function toPosixPath(value: string): string {
  return value.replace(/\\/g, "/");
}

function resolveGitDir(repoRoot: string, gitPath: string): string | null {
  try {
    const stat = fs.statSync(gitPath);
    if (stat.isDirectory()) return gitPath;
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  try {
    const content = fs.readFileSync(gitPath, "utf-8");
    const match = content.match(/^gitdir:\s*(.+)\s*$/im);
    if (!match?.[1]) return null;
    const gitDir = match[1].trim();
    return path.resolve(repoRoot, gitDir);
  } catch {
    return null;
  }
}

function findGitDir(
  startPath: string,
  canRead?: (candidatePath: string) => boolean,
): GitDirInfo | null {
  let current = path.resolve(startPath);

  while (true) {
    const gitPath = path.join(current, ".git");
    if (canRead && !canRead(gitPath)) return null;
    const gitDir = resolveGitDir(current, gitPath);
    if (gitDir) {
      return { repoRoot: current, gitDir };
    }

    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function buildExcludeEntry(
  repoRoot: string,
  workspacePath: string,
  workspaceRelativePath: string,
): string | null {
  const absoluteTarget = path.resolve(workspacePath, workspaceRelativePath);
  const relativeToRepo = path.relative(repoRoot, absoluteTarget);
  if (!relativeToRepo || relativePathEscapes(relativeToRepo)) {
    return null;
  }

  const entry = toPosixPath(relativeToRepo).replace(/\/?$/, "/");
  return entry.startsWith("/") ? entry : entry;
}

export function ensureCoWorkPrivatePathsExcluded(
  workspacePath: string,
  relativePaths: string[] = DEFAULT_LOCAL_EXCLUDE_PATHS,
  options: {
    canRead?: (candidatePath: string) => boolean;
    canWrite?: (candidatePath: string) => boolean;
  } = {},
): void {
  const git = findGitDir(workspacePath, options.canRead);
  if (!git) return;

  const entries = relativePaths
    .map((relativePath) => buildExcludeEntry(git.repoRoot, workspacePath, relativePath))
    .filter((entry): entry is string => Boolean(entry));
  if (entries.length === 0) return;

  const cacheKey = `${git.gitDir}:${entries.join("|")}`;
  if (excludeUpdates.has(cacheKey)) return;

  const excludePath = path.join(git.gitDir, "info", "exclude");
  if (options.canRead && !options.canRead(excludePath)) return;
  if (options.canWrite && !options.canWrite(excludePath)) return;

  try {
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const content = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf-8") : "";
    const existing = new Set(
      content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    );
    const missing = entries.filter((entry) => !existing.has(entry) && !existing.has(`/${entry}`));
    if (missing.length === 0) {
      excludeUpdates.add(cacheKey);
      return;
    }

    const newline = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    const comment = content.includes("# CoWork OS local scratch and generated outputs")
      ? ""
      : "# CoWork OS local scratch and generated outputs\n";
    fs.writeFileSync(excludePath, `${content}${newline}${comment}${missing.join("\n")}\n`, "utf-8");
    excludeUpdates.add(cacheKey);
  } catch {
    // Best effort only. Failure here must not block normal workspace tools.
  }
}

export function isCoWorkPrivateGeneratedPath(relativePath: string): boolean {
  const normalized = toPosixPath(relativePath).replace(/^\.\//, "");
  return (
    normalized === COWORK_TASK_TMP_ROOT ||
    normalized.startsWith(`${COWORK_TASK_TMP_ROOT}/`) ||
    normalized === COWORK_AUTOMATED_OUTPUT_ROOT ||
    normalized.startsWith(`${COWORK_AUTOMATED_OUTPUT_ROOT}/`)
  );
}

/** Resume state belongs to the project folder even for an isolated agent.
 * The existing scratch-file exclusion writer runs in the task's checkout,
 * where Git's private info directory may not belong to this workspace.
 * Honor both profile checks and only use a local, ordinary Git directory.
 * If this is unavailable the files remain visible and merge stays blocked. */
export function excludeResumeCheckpoints(
  root: string,
  canRead: (candidate: string) => boolean,
  canWrite: (candidate: string) => boolean,
) {
  const git = path.join(root, ".git");
  if (!canRead(git)) return;
  try {
    if (!fs.lstatSync(git).isDirectory()) return;
    const info = path.join(git, "info");
    const exclude = path.join(info, "exclude");
    if (!canRead(info) || !canRead(exclude) || !canWrite(exclude)) return;
    if (!fs.lstatSync(info).isDirectory()) return;
    const file = fs.lstatSync(exclude, { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.nlink !== 1)) return;
    ensureCoWorkPrivatePathsExcluded(root, [".cowork/memory/transcripts/checkpoints"], {
      canRead,
      canWrite,
    });
  } catch {
    // Missing repository metadata must not prevent a resume checkpoint.
  }
}
