import { taskRunSummaryFields } from "../../shared/run-outcome-presentation";
import { repositoryCheckouts } from "./repository-checkouts";
import { reviewAgentLabel } from "./review-agent-label";
import type {
  MergeReview,
  MergeReviewGroup,
  MergeReviewTask,
  Task,
  WorktreeCandidate,
  WorktreeInfo,
} from "../../shared/types";

const OPEN_WORKTREE_STATUSES = new Set(["creating", "active", "committing", "merging", "conflict"]);
const MAX_PAIRS = 40;
const MAX_SAVED_PAIRS = 5_000;

/** Only for the overview. Check, merge and PR actions always inspect the repository again. */
export class ReviewPairSession {
  private readonly snapshots = new Map<
    string,
    {
      signature: string;
      lastRead: number;
      results: Map<number, string[] | null>;
    }
  >();

  forSnapshot(workspaceId: string, signature: string) {
    const now = Date.now();
    for (const [id, snapshot] of this.snapshots) {
      if (now - snapshot.lastRead > 10 * 60_000) this.snapshots.delete(id);
    }
    const current = this.snapshots.get(workspaceId);
    this.snapshots.delete(workspaceId);
    const results =
      current?.signature === signature ? current.results : new Map<number, string[] | null>();
    this.snapshots.set(workspaceId, { signature, results, lastRead: now });
    if (this.snapshots.size > 4) this.snapshots.delete(this.snapshots.keys().next().value!);
    return results;
  }
}

type Stats = { filesChanged: number; linesAdded: number; linesRemoved: number };
export interface MergeReviewSources {
  listWorktrees(workspaceId: string): Promise<WorktreeInfo[]>;
  getTask(taskId: string): Promise<Task | undefined>;
  inspect?(
    info: WorktreeInfo,
  ): Promise<{ candidate: WorktreeCandidate; paths: string[]; stats?: Stats }>;
  diffStats(info: WorktreeInfo, ancestor?: string, head?: string): Promise<Stats | null>;
  changedFiles(info: WorktreeInfo): Promise<string[]>;
  latestCheck?(taskId: string): Promise<MergeReviewTask["check"]>;
  /** A comparison uses immutable commits when available, never pending edits. */
  mergeConflicts(repoPath: string, a: string, b: string): Promise<string[] | null>;
}

async function bounded<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const values: R[] = [];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      values[index] = await read(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
  return values;
}

interface ReviewEntry {
  groupKey: string;
  compareGroupId?: string;
  info: WorktreeInfo;
  task: MergeReviewTask;
}

/**
 * Most sessions change one or two of a project's repositories, and the others have nothing to
 * review. While none has anything, or the session wasn't read yet, one row stands for it.
 */
function withoutUntouchedRepositories(entries: ReviewEntry[]): ReviewEntry[] {
  const quiet = ({ info, task }: ReviewEntry) =>
    !!info.repository &&
    (task.inspecting ||
      (!task.unavailable && !task.changedFiles.length && task.candidate?.state === "empty"));
  const shown = new Set(entries.filter((entry) => !quiet(entry)).map((entry) => entry.info.taskId));
  return entries.filter((entry) => {
    if (!quiet(entry)) return true;
    if (shown.has(entry.info.taskId)) return false;
    shown.add(entry.info.taskId);
    return true;
  });
}

function conflictOf(a: ReviewEntry, b: ReviewEntry, files: string[]) {
  const { repository } = a.info;
  return {
    taskIds: [a.task.taskId, b.task.taskId] as [string, string],
    files: repository ? files.map((file) => `${repository}/${file}`) : files,
    ...(repository ? { repository } : {}),
  };
}

/** The same path in two repositories is two files. */
const fileKey = (info: WorktreeInfo, file: string) => `${info.repository ?? ""}\0${file}`;

/** A matching title is not a relationship. Only an explicit comparison denotes alternatives.
 * Every open branch contributes to the file map. Bound Git subprocesses, not visible tasks. */
export async function buildMergeReview(
  workspaceId: string,
  sources: MergeReviewSources,
  first?: { initialTaskId?: string; more?: boolean },
  session?: ReviewPairSession,
): Promise<MergeReview> {
  const worktrees = (await sources.listWorktrees(workspaceId))
    .filter((info) => info.workspaceId === workspaceId && OPEN_WORKTREE_STATUSES.has(info.status))
    .sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId))
    // A session in several repositories has a branch, a check and a merge in each.
    .flatMap(repositoryCheckouts);
  const groups = new Map<string, MergeReviewGroup>();
  const partial = !!first && !first.more && worktrees.length > 8;
  const inspectedRows = await bounded(worktrees, async (info) => {
    const task = await sources.getTask(info.taskId);
    const valid =
      task && (!task.workspaceId || task.workspaceId === workspaceId) ? task : undefined;
    const compareGroupId = valid?.agentConfig?.compareGroupId;
    const groupKey = compareGroupId ? `compare:${compareGroupId}` : `task:${info.taskId}`;
    const inspecting = partial && info.taskId !== first?.initialTaskId;
    let candidate: WorktreeCandidate | undefined;
    let check: MergeReviewTask["check"];
    let stats: Stats | null = null;
    let files: string[] = [];
    let unavailable: string | undefined;
    try {
      if (!valid) throw new Error("Task unavailable. Restore the original checkout.");
      if (inspecting) {
        files = [];
      } else if (sources.inspect) {
        const inspected = await sources.inspect(info);
        candidate = inspected.candidate;
        stats = inspected.stats ?? null;
        files = [...new Set([...inspected.paths, ...candidate.pending])];
        const proof = candidate.history[0];
        if (
          proof?.revision === candidate.revision &&
          ["passed", "failed"].includes(candidate.state)
        )
          check = { passed: proof.passed, message: proof.message };
      } else {
        files = await sources.changedFiles(info);
        check = await sources.latestCheck?.(info.taskId);
      }
      if (!inspecting) {
        stats ??= await sources.diffStats(info, candidate?.ancestor, candidate?.head);
        if (!stats) throw new Error("Diff statistics are unavailable. Refresh the comparison.");
      }
    } catch (error) {
      unavailable =
        error instanceof Error &&
        !error.message.includes("failed:") &&
        !error.message.includes("ENOENT")
          ? error.message.slice(0, 240)
          : "Checkout unavailable. Restore the folder and task branch, then refresh.";
    }
    const row: MergeReviewTask = {
      taskId: info.taskId,
      ...(info.repository ? { repository: info.repository } : {}),
      title: valid?.title || info.branchName,
      branch: info.branchName,
      status: valid?.status || "missing",
      ...(valid && taskRunSummaryFields(valid)),
      worktreeStatus: valid?.worktreeStatus === "committing" ? "committing" : info.status,
      variant: valid?.agentConfig?.compareVariant,
      agentLabel: valid && reviewAgentLabel(valid),
      candidate,
      unavailable,
      check,
      changedFiles: files,
      ...(inspecting ? { inspecting: true } : {}),
      diff: {
        files: stats?.filesChanged ?? files.length,
        additions: stats?.linesAdded ?? 0,
        deletions: stats?.linesRemoved ?? 0,
      },
    };
    return { groupKey, compareGroupId, info, task: row };
  });
  const entries = withoutUntouchedRepositories(inspectedRows);
  const touched = new Map<
    string,
    { path: string; repository?: string; groups: Map<string, string[]> }
  >();
  for (const { groupKey, compareGroupId, info, task } of entries) {
    const group: MergeReviewGroup = groups.get(groupKey) ?? {
      // Each alternative's title starts with its own letter. The group is about the shared goal.
      intent: compareGroupId ? task.title.replace(/^Approach [A-Z] · /, "") : task.title,
      compareGroupId,
      tasks: [],
    };
    group.tasks.push(task);
    groups.set(groupKey, group);
    for (const file of task.changedFiles) {
      const key = fileKey(info, file);
      const { repository } = info;
      const shared = touched.get(key) ?? {
        path: repository ? `${repository}/${file}` : file,
        ...(repository ? { repository } : {}),
        groups: new Map<string, string[]>(),
      };
      shared.groups.set(groupKey, [...(shared.groups.get(groupKey) ?? []), task.taskId]);
      touched.set(key, shared);
    }
  }
  for (const group of groups.values()) {
    if (group.compareGroupId)
      group.tasks.sort((a, b) => (a.variant ?? Infinity) - (b.variant ?? Infinity));
  }
  const sharedFiles = [...touched].filter(([, file]) => file.groups.size > 1);
  const overlaps = sharedFiles
    .map(([, { groups, ...file }]) => ({ ...file, taskIds: [...groups.values()].flat() }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const sharedPaths = new Set(sharedFiles.map(([key]) => key));
  // Never reuse a result computed from a moving ref. A change to the set, order, grouping
  // or observed revisions of the branches starts a new coverage pass.
  const saved =
    !partial && session && entries.every((e) => e.task.unavailable || e.task.candidate?.head)
      ? session.forSnapshot(
          workspaceId,
          JSON.stringify(
            entries.map(({ groupKey, info, task }) => [
              groupKey,
              info.taskId,
              info.repoPath,
              task.candidate?.head,
              task.candidate?.revision,
              task.unavailable,
            ]),
          ),
        )
      : undefined;
  type Pair = [number, (typeof entries)[number], (typeof entries)[number]];
  const shared: Pair[] = [];
  const other: Pair[] = [];
  const conflicts: MergeReview["checks"]["conflicts"] = [];
  let compared = 0;
  let remaining = 0;
  let pairs = 0;
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];
      if (a.groupKey === b.groupKey) continue;
      // Branches of different repositories never meet, so there is nothing to compare or to miss.
      if (a.info.repository !== b.info.repository) continue;
      pairs++;
      if (partial) continue;
      if (
        a.task.unavailable ||
        b.task.unavailable ||
        a.task.candidate?.pending.length ||
        b.task.candidate?.pending.length
      )
        continue;
      if (
        (!a.info.repoPath && !b.info.repoPath) ||
        (a.info.repoPath && b.info.repoPath && a.info.repoPath !== b.info.repoPath)
      )
        continue;
      if (saved?.has(pairs)) {
        const files = saved.get(pairs);
        if (files) {
          compared++;
          if (files.length) conflicts.push(conflictOf(a, b, files));
        }
        continue;
      }
      remaining++;
      if (shared.length >= MAX_PAIRS) continue;
      const overlaps = a.task.changedFiles.some(
        (file) => sharedPaths.has(fileKey(a.info, file)) && b.task.changedFiles.includes(file),
      );
      if (overlaps) shared.push([pairs, a, b]);
      else if (other.length < MAX_PAIRS) other.push([pairs, a, b]);
    }
  }
  const alreadyChecked = saved?.size ?? 0;
  const limit = Math.min(
    MAX_SAVED_PAIRS - alreadyChecked,
    first?.more ? MAX_PAIRS : Math.max(0, MAX_PAIRS - alreadyChecked),
  );
  const results = await bounded([...shared, ...other].slice(0, limit), async ([index, a, b]) => {
    const repoPath = (a.info.repoPath || b.info.repoPath)!;
    const files = await sources
      .mergeConflicts(
        repoPath,
        a.task.candidate?.head ?? a.info.branchName,
        b.task.candidate?.head ?? b.info.branchName,
      )
      .catch(() => null);
    saved?.set(index, files);
    if (!files) return null;
    return conflictOf(a, b, files);
  });
  for (const result of results)
    if (result) {
      compared++;
      if (result.files.length) conflicts.push(result);
    }
  const nextBatch = saved
    ? Math.min(
        MAX_PAIRS,
        remaining - results.length,
        MAX_SAVED_PAIRS - alreadyChecked - results.length,
      )
    : 0;
  const inspected = entries.filter(
    (entry) => !entry.task.unavailable && !entry.task.inspecting,
  ).length;
  return {
    workspaceId,
    groups: [...groups.values()],
    ...(partial ? { inspecting: true } : {}),
    checks: {
      overlaps,
      conflicts,
      conflictCheckAvailable: compared === pairs && inspected === entries.length,
      coverage: {
        total: entries.length,
        inspected,
        pairs,
        compared,
        skipped: pairs - compared,
        ...(nextBatch > 0 ? { nextBatch } : {}),
      },
    },
  };
}
