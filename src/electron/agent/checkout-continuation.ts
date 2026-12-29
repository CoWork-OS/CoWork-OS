import { realpath } from "node:fs/promises";
import path from "node:path";
import type { AgentConfig, Task, WorktreeInfo } from "../../shared/types";
import { checkoutHold } from "../../shared/checkout-continuation";
import { GitService } from "../git/GitService";
import { continuationConfig } from "./handoff/route";
import type { AgentDaemon } from "./daemon";
import { createLogger } from "../utils/logger";

const logger = createLogger("CheckoutContinuation");
const missing =
  "This task’s checkout is unavailable or has switched branches. Restore the original checkout before continuing.";
function matchesOwner(task: Task, info: WorktreeInfo | null | undefined): info is WorktreeInfo {
  return (
    !!info &&
    info.taskId === task.id &&
    info.workspaceId === task.workspaceId &&
    info.worktreePath === task.worktreePath &&
    info.branchName === task.worktreeBranch
  );
}

/** No cross-checkout fallback, including when a cached executor exists. */
export async function assertContinuationCheckout(
  host: AgentDaemon,
  task: Task,
  cachedPath?: string,
) {
  const hold = checkoutHold(task);
  if (hold) throw new Error(hold);
  if (!task.worktreePath && !task.worktreeBranch && !task.worktreeStatus) {
    if (
      (task.agentConfig?.requireWorktree || task.agentConfig?.worktreeMode === "worktree") &&
      !["queued", "planning"].includes(task.status)
    )
      throw new Error(missing);
    return;
  }
  if (task.worktreeStatus !== "active" || !task.worktreePath || !task.worktreeBranch)
    throw new Error(missing);
  const manager = host.getWorktreeManager();
  if (manager.isClosing(task.id)) throw new Error(checkoutHold({ worktreeStatus: "cleaned" })!);
  const info = await manager.getWorktreeInfo(task.id);
  if (!matchesOwner(task, info) || info.status !== "active") throw new Error(missing);
  const repo = info.repoPath || host.getBaseWorkspaceForTask(task.id).path;
  host.assertTaskBaseWorkspaceFilesystemAccess(task.id, repo, "read", "task project");
  host.assertTaskWorkspaceFilesystemAccess(task.id, task.worktreePath, "read", "task checkout");
  const [registered, branch, actual, live] = await Promise.all([
    GitService.listWorktrees(repo),
    GitService.getCurrentBranch(task.worktreePath).catch(() => undefined),
    realpath(task.worktreePath).catch(() => undefined),
    cachedPath ? realpath(cachedPath).catch(() => undefined) : undefined,
  ]);
  const expected = registered.find((item) => item.branch === info.branchName);
  if (
    !actual ||
    (cachedPath && live !== actual) ||
    !expected ||
    branch !== info.branchName ||
    (await realpath(expected.path).catch(() => undefined)) !== actual
  )
    throw new Error(missing);
}

async function authorizeStorage(host: AgentDaemon, task: Task, root: string) {
  const storage = await host.getWorktreeManager().getWorktreeStoragePath(root);
  host.assertTaskBaseWorkspaceFilesystemAccess(task.id, storage, "write", "fork checkout");
  host.assertTaskBaseWorkspaceFilesystemAccess(
    task.id,
    path.join(storage, ".gitignore"),
    "write",
    "local checkout metadata",
  );
}

/** Copy conversation context, not checkout ownership, previous approval state
 * or a comparison identity. The fork always starts on a new local branch: at the source's last
 * commit, or, with `before`, at its last commit by then, leaving later work where it is. */
export async function planForkCheckout(host: AgentDaemon, source: Task, before?: number) {
  if (!source.worktreePath && !source.worktreeBranch && !source.worktreeStatus) {
    if (source.agentConfig?.requireWorktree || source.agentConfig?.worktreeMode === "worktree")
      throw new Error(missing);
    return;
  }
  const manager = host.getWorktreeManager();
  const workspace = host.getBaseWorkspaceForTask(source.id);
  const info = await manager.getWorktreeInfo(source.id);
  if (!matchesOwner(source, info)) throw new Error(missing);
  const repo = info.repoPath || workspace.path;
  host.assertTaskBaseWorkspaceFilesystemAccess(source.id, repo, "read", "fork project");
  if (
    workspace.permissions.write !== true ||
    (await realpath(repo)) !== (await realpath(workspace.path))
  )
    throw new Error("A new branch needs write access to this project.");
  await authorizeStorage(host, source, repo);
  const closed = source.worktreeStatus === "merged" || source.worktreeStatus === "cleaned";
  if (closed && info.status !== "merged" && info.status !== "cleaned") throw new Error(missing);
  let commit: string;
  let baseBranch = info.baseBranch;
  if (closed) {
    const merged = info.mergeResult?.pullRequest;
    if (merged) {
      // The merge happened on GitHub, so the local target may not have this session's work yet.
      if ((await GitService.getLocalBranches(repo)).includes(merged.baseBranch))
        baseBranch = merged.baseBranch;
      commit = await GitService.mergedTargetCommit(repo, merged.baseBranch, merged.mergeSha).catch(
        (error: unknown) => {
          logger.warn("Could not read the merged target from GitHub.", error);
          throw new Error(
            `Couldn't get the merged work from GitHub. Pull ${merged.baseBranch} in the project folder, then try again.`,
          );
        },
      );
    } else commit = await GitService.getHeadCommit(repo, baseBranch);
  } else {
    await assertContinuationCheckout(host, source);
    if (before === undefined) {
      const { candidate } = await manager.inspectCandidate(info);
      if (candidate.pending.length)
        throw new Error(
          "This branch has pending changes. Prepare them in Branch review or use Continue with another agent to transfer selected edits.",
        );
      commit = candidate.head;
    } else {
      const committed = await host.readTaskReviewEvents(source.id, ["worktree_committed"], 200);
      const later = new Set(
        committed
          .filter((event) => event.timestamp >= before)
          .map((event) => String(event.payload?.sha)),
      );
      commit = await GitService.getCommitBefore(info.worktreePath, info.baseCommit, before, later);
    }
  }
  const original = source.agentConfig;
  const config: AgentConfig = {
    ...continuationConfig(source, workspace, true),
    worktreeBaseBranch: baseBranch,
    worktreeBaseCommit: commit,
    modelKey: original?.modelKey,
    providerType: original?.providerType,
    modelOptions: original?.modelOptions,
    modelPinned: original?.modelPinned,
    llmProfile: original?.llmProfile,
    externalRuntime: original?.externalRuntime,
    temporary: original?.temporary,
    personalityId: original?.personalityId,
  };
  return {
    config,
    open: async (child: Task): Promise<Partial<Task>> => {
      if (child.workspaceId !== source.workspaceId) throw new Error(missing);
      await authorizeStorage(host, child, repo);
      const next = await manager.createForTask(
        child.id,
        child.title,
        child.workspaceId,
        repo,
        baseBranch,
        commit,
        true,
      );
      if (
        (await GitService.getHeadCommit(next.worktreePath)) !== commit ||
        (await GitService.getCurrentBranch(next.worktreePath)) !== next.branchName ||
        (await GitService.hasUncommittedChanges(next.worktreePath))
      )
        throw new Error("The new checkout changed during setup.");
      return {
        worktreePath: next.worktreePath,
        worktreeBranch: next.branchName,
        worktreeStatus: "active",
      };
    },
    commit,
  };
}
