import type { ActivityType } from "../../shared/types";

/**
 * File changes of a workspace, gathered until the folder is quiet for a moment.
 *
 * Switching a branch or unpacking an archive changes thousands of files at once. Handled one by
 * one, each costs several database requests, which fills the database queue and makes other
 * features lose theirs. Gathered, a burst costs a few requests however many files it has.
 */

export type FileChangeType = Extract<
  ActivityType,
  "file_created" | "file_modified" | "file_deleted"
>;

export interface FileChange {
  type: FileChangeType;
  /** Relative to the workspace. */
  path: string;
}

export interface FileChangeBatch {
  /** What happened, in order; the same change of the same file counts once. */
  seen: Array<FileChange & { at: number }>;
  /** What it came to: one entry per file, none for a file that came and went. */
  net: FileChange[];
}

/** The folder counts as quiet after this long without a change. */
export const QUIET_MS = 1_000;
/** A folder that never gets quiet, such as one a render writes to, still reports this often. */
export const MAX_WAIT_MS = 10_000;

interface Gathering {
  seen: Map<string, FileChange & { at: number }>;
  net: Map<string, FileChangeType>;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

/** What two changes of one file come to. Null: the file is as if it never existed. */
function combine(before: FileChangeType | undefined, now: FileChangeType): FileChangeType | null {
  if (before === "file_created") return now === "file_deleted" ? null : "file_created";
  // Many programs save by deleting a file and writing it again.
  if (before === "file_deleted" && now !== "file_deleted") return "file_modified";
  return now;
}

export class FileChangeGatherer {
  private readonly gathering = new Map<string, Gathering>();

  constructor(private readonly onBatch: (workspaceId: string, batch: FileChangeBatch) => void) {}

  add(workspaceId: string, { type, path }: FileChange): void {
    const now = Date.now();
    let entry = this.gathering.get(workspaceId);
    if (entry) clearTimeout(entry.timer);
    const since = entry?.since ?? now;
    const wait = Math.max(0, Math.min(QUIET_MS, since + MAX_WAIT_MS - now));
    const timer = setTimeout(() => this.report(workspaceId), wait);
    if (entry) entry.timer = timer;
    else {
      entry = { seen: new Map(), net: new Map(), since, timer };
      this.gathering.set(workspaceId, entry);
    }
    const key = `${type}\n${path}`;
    if (!entry.seen.has(key)) entry.seen.set(key, { type, path, at: now });
    const combined = combine(entry.net.get(path), type);
    if (combined) entry.net.set(path, combined);
    else entry.net.delete(path);
  }

  /** Report everything gathered so far, without waiting. */
  flush(): void {
    for (const workspaceId of [...this.gathering.keys()]) this.report(workspaceId);
  }

  private report(workspaceId: string): void {
    const entry = this.gathering.get(workspaceId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.gathering.delete(workspaceId);
    this.onBatch(workspaceId, {
      seen: [...entry.seen.values()],
      net: [...entry.net].map(([path, type]) => ({ type, path })),
    });
  }
}

export interface FileChangeSummary {
  activityType: FileChangeType;
  /** "2,934 workspace files changed" */
  title: string;
  /** "2,932 modified, 2 created in src (2,713), docs (120), scripts (101)" */
  description: string;
  counts: { created: number; modified: number; deleted: number };
}

const FOLDERS_NAMED = 3;
const verbOf = (type: FileChangeType) => type.replace("file_", "");
const formatCount = (count: number) => count.toLocaleString("en-US");

/** Many changes in one line: how many of each kind, and the folders with the most of them. */
export function summarizeFileChanges(changes: readonly FileChange[]): FileChangeSummary {
  const kinds = new Map<FileChangeType, number>();
  const folders = new Map<string, number>();
  for (const { type, path } of changes) {
    kinds.set(type, (kinds.get(type) ?? 0) + 1);
    const [folder, ...rest] = path.split(/[\\/]/);
    const name = rest.length > 0 ? folder : "the top folder";
    folders.set(name, (folders.get(name) ?? 0) + 1);
  }
  const most = <K>(counts: Map<K, number>) => [...counts].sort((a, b) => b[1] - a[1]);
  const byKind = most(kinds);
  const byFolder = most(folders);
  const named = byFolder
    .slice(0, FOLDERS_NAMED)
    .map(([folder, count]) => (byFolder.length > 1 ? `${folder} (${formatCount(count)})` : folder));
  const unnamed = byFolder.length - named.length;
  if (unnamed > 0) named.push(`${unnamed} more folder${unnamed === 1 ? "" : "s"}`);
  const [main] = byKind[0] ?? (["file_modified"] as const);
  return {
    activityType: main,
    title: `${formatCount(changes.length)} workspace files ${byKind.length > 1 ? "changed" : verbOf(main)}`,
    description: `${byKind.map(([type, count]) => `${formatCount(count)} ${verbOf(type)}`).join(", ")} in ${named.join(", ")}`,
    counts: {
      created: kinds.get("file_created") ?? 0,
      modified: kinds.get("file_modified") ?? 0,
      deleted: kinds.get("file_deleted") ?? 0,
    },
  };
}
