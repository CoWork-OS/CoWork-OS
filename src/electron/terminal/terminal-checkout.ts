import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ShellSessionInfo, Task, TerminalCheckout, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { isRegisteredCheckout, repositoryCheckouts } from "../git/repository-checkouts";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import { isPathInside, isPathStrictlyInside } from "../utils/path-containment";

type CheckoutDaemon = Pick<AgentDaemon, "getTaskById" | "getEffectiveWorkspaceForTask"> & {
  getWorktreeManager(): Pick<ReturnType<AgentDaemon["getWorktreeManager"]>, "getWorktreeInfo">;
};

const unavailable =
  "This task’s worktree is unavailable or on a different branch. Restore its checkout or select another task.";

export function needsWorktree(task: Task): boolean {
  return Boolean(
    task.worktreeStatus ||
    task.worktreePath ||
    task.worktreeBranch ||
    task.agentConfig?.requireWorktree ||
    task.agentConfig?.worktreeMode === "worktree",
  );
}

/** Read identity from the task store. A second opinion borrows the reviewed task's checkout.
 * `whileCommitting` also accepts a checkout whose finished run is being committed. Only a
 * caller that reads a file passes it; a shell waits for the commit. */
export async function terminalOwner(
  daemon: CheckoutDaemon,
  workspace: Workspace,
  task?: Task,
  whileCommitting = false,
) {
  if (!task) return undefined;
  if (task.workspaceId !== workspace.id) {
    throw new Error("Terminal task does not belong to the selected workspace.");
  }
  const owner =
    task.agentConfig?.secondOpinion && task.branchFromTaskId
      ? await daemon.getTaskById(task.branchFromTaskId)
      : task;
  if (!owner || owner.workspaceId !== workspace.id) throw new Error(unavailable);
  if (!needsWorktree(owner)) return undefined;
  const open =
    owner.worktreeStatus === "active" || (whileCommitting && owner.worktreeStatus === "committing");
  if (!open || !owner.worktreePath || !owner.worktreeBranch) {
    throw new Error(unavailable);
  }
  return owner;
}

/** Never infer ownership from the shell's mutable cwd or its generated shell session id. */
export function matchesTerminalCheckout(
  tab: ShellSessionInfo,
  checkout: TerminalCheckout,
): boolean {
  const origin = tab.checkout;
  if (!origin) return checkout.kind === "workspace";
  return (
    origin.kind === checkout.kind &&
    origin.taskId === checkout.taskId &&
    origin.root === checkout.root &&
    (origin.kind === "workspace" || origin.startingBranch === checkout.branch)
  );
}

export function visibleTerminalTabs(
  tabs: ShellSessionInfo[],
  checkout: TerminalCheckout,
): ShellSessionInfo[] {
  return tabs
    .filter((tab) => matchesTerminalCheckout(tab, checkout))
    .map((tab) => ({
      ...tab,
      checkout: { ...checkout, startingBranch: tab.checkout?.startingBranch },
    }));
}

async function verifyWorktree(
  daemon: CheckoutDaemon,
  workspace: Workspace,
  owner: Task,
  root: string,
): Promise<void> {
  const info = await daemon.getWorktreeManager().getWorktreeInfo(owner.id);
  if (
    !info ||
    info.taskId !== owner.id ||
    info.workspaceId !== workspace.id ||
    info.status !== "active" ||
    info.branchName !== owner.worktreeBranch ||
    info.worktreePath !== owner.worktreePath
  ) {
    throw new Error(unavailable);
  }

  if (info.repositories) {
    const linked = await Promise.all(repositoryCheckouts(info).map(isRegisteredCheckout));
    if (
      !linked.length ||
      linked.includes(false) ||
      (await fs.realpath(info.worktreePath)) !== root ||
      !isPathStrictlyInside(await fs.realpath(workspace.path), root)
    )
      throw new Error(unavailable);
    return;
  }

  // A directory may still exist after the linked checkout was removed. Running Git
  // inside it would then walk up to the base repo and silently report its branch.
  const [repo, actualRoot, linked] = await Promise.all([
    GitService.getRepoRoot(workspace.path),
    GitService.getRepoRoot(root),
    GitService.listWorktrees(workspace.path),
  ]);
  if (
    !isPathStrictlyInside(repo, root) ||
    path.resolve(actualRoot) !== root ||
    (await fs.realpath(info.worktreePath)) !== root ||
    !linked.some((item) => path.resolve(item.path) === root && item.branch === info.branchName)
  ) {
    throw new Error(unavailable);
  }
}

/** Resolve from main-process records only. A missing task checkout never becomes a local shell. */
export async function resolveTerminalCheckout(
  daemon: CheckoutDaemon,
  workspace: Workspace,
  task?: Task,
  options: { cwd?: string; includeStatus?: boolean; whileCommitting?: boolean } = {},
): Promise<{ checkout: TerminalCheckout; cwd: string }> {
  const owner = await terminalOwner(daemon, workspace, task, options.whileCommitting);
  const effective = task ? daemon.getEffectiveWorkspaceForTask(task.id) : workspace;
  if (!effective || effective.id !== workspace.id) throw new Error(unavailable);
  const root = await fs.realpath(effective.path).catch(() => {
    throw new Error(
      owner ? unavailable : "The workspace folder is missing. Choose another workspace.",
    );
  });
  assertWorkspaceFilesystemAccess(effective, root, "read", "terminal folder");
  if (owner) {
    await verifyWorktree(daemon, workspace, owner, root).catch(() => {
      throw new Error(unavailable);
    });
  } else if (root !== (await fs.realpath(workspace.path))) {
    // The live executor may have switched roots before task metadata reached the store.
    throw new Error(unavailable);
  }
  const cwd = options.cwd ? await fs.realpath(path.resolve(root, options.cwd)) : root;
  if (!isPathInside(root, cwd)) throw new Error("Terminal cwd must stay within the checkout.");
  if (cwd !== root) assertWorkspaceFilesystemAccess(effective, cwd, "read", "terminal cwd");
  const branch =
    owner?.worktreeBranch ?? (await GitService.getCurrentBranch(root).catch(() => undefined));
  const status =
    options.includeStatus && branch
      ? await GitService.getStatus(root).catch(() => undefined)
      : undefined;
  return {
    checkout: {
      kind: owner ? "worktree" : "workspace",
      root,
      taskId: owner ? task?.id : undefined,
      startingBranch: branch,
      branch,
      changedFiles: status?.split(/\r?\n/).filter(Boolean).length,
    },
    cwd,
  };
}
