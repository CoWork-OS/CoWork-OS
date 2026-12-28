import { realpath } from "node:fs/promises";
import type { Task, Workspace, WorktreeCheck } from "../../shared/types";
import type { WorktreeSetupRecipe } from "../../shared/worktree-recipe";
import type { AgentDaemon } from "../agent/daemon";
import {
  previewContentKey,
  type PreviewCheckout,
  worktreeContentKey,
} from "../preview/preview-checkout";
import { canonicalizeAccessPath } from "../security/access-profile-paths";
import { GitService } from "./GitService";
import { mergedReviewFingerprint, WorktreeReview } from "./worktree-review";

export function branchTestKey(
  contentKey: string,
  fingerprint: string,
  recipe: WorktreeSetupRecipe | null,
  latest?: WorktreeCheck,
) {
  return previewContentKey([
    contentKey,
    fingerprint,
    JSON.stringify(recipe),
    latest?.revision || "",
    String(latest?.checkedAt || 0),
    latest?.passed ? "passed" : "unchecked",
  ]);
}

/** Rebuild the original proof identity without opening, testing or recreating a removed
 * checkout. Only a recorded fast-forward to the checked commit can retain that evidence. */
export async function mergedBranchEvidence(host: AgentDaemon, task: Task, workspace: Workspace) {
  const manager = host.getWorktreeManager();
  const info = await manager.getWorktreeInfo(task.id);
  const stale = "The merged checkout or its checks changed. Review the current release.";
  if (
    !info ||
    info.taskId !== task.id ||
    info.workspaceId !== workspace.id ||
    task.workspaceId !== workspace.id ||
    task.worktreePath !== info.worktreePath ||
    task.worktreeBranch !== info.branchName ||
    !["merged", "cleaned"].includes(info.status) ||
    !info.mergeResult?.success ||
    !info.mergeResult.mergeSha
  )
    throw new Error(stale);
  const directory = info.repoPath || workspace.path;
  host.assertTaskBaseWorkspaceFilesystemAccess(task.id, directory, "read", "merged project");
  const check =
    info.mergeResult.checkedRevision ?? (await new WorktreeReview(host).history(task.id))[0];
  if (
    !check ||
    check.head !== info.mergeResult.mergeSha ||
    (await GitService.getHeadCommit(directory, info.baseBranch)) !== check.head
  )
    throw new Error(stale);
  const root = canonicalizeAccessPath(info.worktreePath);
  const fingerprint = mergedReviewFingerprint(task, info, root, check);
  const contentKey = worktreeContentKey(task, root, info.branchName, check);
  const checkout: PreviewCheckout = {
    taskId: task.id,
    workspaceId: workspace.id,
    root,
    cwd: root,
    branch: info.branchName,
    head: check.head,
    revision: check.revision,
    contentKey,
    fingerprint,
  };
  return {
    task,
    workspace,
    checkout,
    repo: await realpath(directory),
    testKey: branchTestKey(contentKey, fingerprint, manager.getSetupRecipe(workspace.id), check),
  };
}
