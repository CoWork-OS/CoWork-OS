import * as fs from "node:fs";
import type {
  MergedCheckout,
  PullRequestRef,
  PullRequestStatus,
} from "../../shared/pull-request-follow-up";
import type { WorktreeInfo } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { isPathInside } from "../utils/path-containment";
import { createLogger } from "../utils/logger";
import type { PullRequestStatusReader } from "./pull-request-status";
import type { TaskPullRequestIndex } from "./task-pull-requests";
import type { WorktreeManager } from "./WorktreeManager";

const logger = createLogger("MergedCheckouts");

/** The app has settled by then. Later rounds catch what was merged while nobody looked. */
const FIRST_SWEEP_MS = 3 * 60_000;
const SWEEP_EVERY_MS = 6 * 60 * 60_000;
/** Sessions looked at in one round, the longest unseen first. */
export const SESSIONS_PER_SWEEP = 40;
/** A person waits this long for an answer. Removing many installed files can take longer. */
const ANSWER_WITHIN_MS = 3_000;

export interface MergedCheckoutsDeps {
  manager: Pick<
    WorktreeManager,
    | "getSettings"
    | "getWorktreeInfo"
    | "listForWorkspace"
    | "closeMergedCheckout"
    | "closedCheckout"
  >;
  reader: Pick<PullRequestStatusReader, "read" | "hasCommit">;
  pullRequests: Pick<TaskPullRequestIndex, "list">;
  usedBy(info: WorktreeInfo): Promise<string | undefined>;
  workspaceIds(): Promise<string[]>;
}

/** Removes the checkouts of sessions whose pull request was merged on GitHub. */
export class MergedCheckouts {
  private readonly settling = new Map<string, Promise<MergedCheckout | null>>();
  private readonly seen = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private round = 0;

  constructor(private readonly deps: MergedCheckoutsDeps) {}

  start(): void {
    this.schedule(FIRST_SWEEP_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(wait: number): void {
    this.stop();
    this.timer = setTimeout(() => {
      void this.sweep()
        .catch((error) => logger.warn("Merged checkouts could not be looked for:", error))
        .finally(() => this.timer && this.schedule(SWEEP_EVERY_MS));
    }, wait);
    this.timer.unref?.();
  }

  /**
   * What became of a session's checkout after `status` said merged. `removal` is the person's
   * word for what an earlier answer described. Null when the session has no checkout of its own.
   */
  async settle(
    taskId: string,
    status: PullRequestStatus,
    removal?: string,
  ): Promise<MergedCheckout | null> {
    if (status.state !== "merged") return null;
    const running = this.settling.get(taskId);
    // A look already under way doesn't know what the person has just confirmed.
    if (running)
      return removal ? running.then(() => this.settle(taskId, status, removal)) : running;
    const work = this.close(taskId, status, removal)
      .catch((error): MergedCheckout => {
        logger.warn(`The checkout of session ${taskId} could not be removed:`, error);
        return { state: "kept", text: "Checkout kept: Git couldn't remove it." };
      })
      .finally(() => this.settling.delete(taskId));
    this.settling.set(taskId, work);
    return work;
  }

  /** As {@link settle}, without keeping the person waiting for a long removal. */
  async answer(taskId: string, status: PullRequestStatus, removal?: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<MergedCheckout>((resolve) => {
      timer = setTimeout(
        () => resolve({ state: "kept", text: "Removing this session's checkout…", busy: true }),
        ANSWER_WITHIN_MS,
      );
    });
    try {
      return await Promise.race([this.settle(taskId, status, removal), slow]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async close(taskId: string, status: PullRequestStatus, removal?: string) {
    const { manager, reader, usedBy } = this.deps;
    const info = await manager.getWorktreeInfo(taskId);
    if (!info) return null;
    if (info.status === "cleaned") return manager.closedCheckout(info, status.url);
    const { url, number, baseBranch, mergeSha } = status;
    return manager.closeMergedCheckout(
      taskId,
      { url, number, baseBranch, mergeSha },
      {
        merged: async (commit) =>
          commit === status.headSha || (await reader.hasCommit(status, commit)),
        usedBy,
        removal,
      },
    );
  }

  /** One round over the open checkouts, one request at a time. */
  async sweep(): Promise<void> {
    const { manager, reader, pullRequests } = this.deps;
    if (!manager.getSettings().autoCleanOnMerge) return;
    const open: WorktreeInfo[] = [];
    for (const id of await this.deps.workspaceIds())
      open.push(...(await manager.listForWorkspace(id)).filter((info) => info.status === "active"));
    const order = (info: WorktreeInfo) => this.seen.get(info.taskId) ?? 0;
    open.sort((a, b) => order(a) - order(b));
    this.round++;
    /** Hosts that gave no answer: without `gh` or a sign-in the next request gets none either. */
    const silent = new Set<string | undefined>();
    for (const { taskId } of open.slice(0, SESSIONS_PER_SWEEP)) {
      this.seen.set(taskId, this.round);
      let refs: PullRequestRef[];
      try {
        refs = await pullRequests.list(taskId);
      } catch (error) {
        logger.warn(`The pull requests of session ${taskId} could not be read:`, error);
        continue;
      }
      for (const ref of refs) {
        if (silent.has(ref.host)) continue;
        const result = await reader.read(ref);
        if (!result.ok && result.reason !== "not_found") silent.add(ref.host);
        if (result.ok && result.status.state === "merged") {
          const closed = await this.settle(taskId, result.status);
          if (closed?.state === "removed") break;
        }
      }
    }
  }
}

function realPath(folder: string): string {
  try {
    return fs.realpathSync(folder);
  } catch {
    return folder;
  }
}

type UsingDaemon = Pick<
  AgentDaemon,
  | "getTask"
  | "getWatchdogTaskRuntime"
  | "listRunningTaskIdsForWatchdog"
  | "getEffectiveWorkspaceForTask"
>;

/** Who needs a checkout now, for the sentence "Checkout kept: …". */
export function checkoutUser(
  daemon: UsingDaemon,
  info: Pick<WorktreeInfo, "taskId" | "worktreePath">,
  places: {
    /** Folders of open terminals. */
    terminals: string[];
    /** Folders that local previews run from. */
    previews: string[];
    /** Folders that agents' background processes run in, a sub-agent's included. */
    processes: string[];
    /** Whether a release review reads the checkout. */
    release: boolean;
  },
): string | undefined {
  const { taskId, worktreePath } = info;
  // A terminal reports the real path, which can differ from the stored one.
  const roots = [worktreePath, realPath(worktreePath)];
  const inside = (folder: string | undefined) =>
    !!folder && roots.some((root) => isPathInside(root, folder));
  const task = daemon.getTask(taskId);
  const runtime = daemon.getWatchdogTaskRuntime(taskId);
  if (runtime.waitingForUser || task?.status === "paused" || task?.status === "blocked")
    return "the session is waiting for your answer";
  if (
    runtime.executorRunning ||
    runtime.queued ||
    runtime.retryPending ||
    (task?.status === "interrupted" && runtime.autoResumable) ||
    (task && !["completed", "failed", "cancelled", "interrupted"].includes(task.status))
  )
    return "the session is still working in it";
  if (
    daemon
      .listRunningTaskIdsForWatchdog()
      .some((id) => inside(daemon.getEffectiveWorkspaceForTask(id)?.path))
  )
    return "another session is working in it";
  if (places.processes.some(inside)) return "a process still runs in it";
  if (places.previews.some(inside)) return "a preview runs from it";
  if (places.terminals.some(inside)) return "a terminal is open in it";
  if (places.release) return "its release review needs it";
  return undefined;
}
