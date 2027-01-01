import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { LocalPreviewProcessInfo } from "../../shared/local-preview";
import type { Task, Workspace, WorktreeCandidate, WorktreeCheck } from "../../shared/types";
import type { VisualCheckSource } from "../../shared/visual-checks";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { repositoryCheckouts } from "../git/repository-checkouts";
import { redactSecrets } from "../memory/sensitive-content";
import { resolveTerminalCheckout } from "../terminal/terminal-checkout";
import { isPathInside } from "../utils/path-containment";

export interface PreviewCheckout {
  taskId: string;
  workspaceId: string;
  root: string;
  cwd: string;
  branch: string;
  head: string;
  revision: string;
  /** A test rerun alone can change the review revision without changing this checkout. */
  contentKey: string;
  candidate?: WorktreeCandidate;
  fingerprint?: string;
  changedFiles?: number;
}

export function previewContentKey(parts: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function worktreeContentKey(
  task: Task,
  root: string,
  branch: string,
  candidate: Pick<WorktreeCheck, "head" | "tree" | "startingCommit" | "baseBranch" | "target">,
  pendingFingerprint = "clean",
) {
  return previewContentKey([
    task.workspaceId,
    task.id,
    root,
    branch,
    candidate.head,
    candidate.tree,
    candidate.startingCommit,
    candidate.baseBranch,
    candidate.target,
    pendingFingerprint,
  ]);
}

/** A second opinion looks at the checkout of the session it reviews. */
const checkoutOwner = (task: Task) =>
  task.agentConfig?.secondOpinion && task.branchFromTaskId ? task.branchFromTaskId : task.id;

function describeCandidate(
  result: PreviewCheckout,
  task: Task,
  root: string,
  candidate: WorktreeCandidate,
  fingerprint: string,
  paths: string[] | undefined,
) {
  result.head = candidate.head;
  result.revision = candidate.revision;
  result.candidate = candidate;
  result.fingerprint = fingerprint;
  result.changedFiles = paths?.length;
  result.contentKey = worktreeContentKey(
    task,
    root,
    result.branch,
    candidate,
    candidate.pending.length ? fingerprint : "clean",
  );
}

/** Where an app runs. Unlike its source, the folder is known while work is being committed too. */
export async function resolvePreviewFolder(
  daemon: AgentDaemon,
  workspace: Workspace,
  task: Task,
  workingDirectory?: string,
): Promise<Pick<PreviewCheckout, "root" | "cwd" | "branch" | "contentKey">> {
  const { checkout, cwd } = await resolveTerminalCheckout(daemon, workspace, task, {
    cwd: workingDirectory,
    whileCommitting: true,
  });
  return { root: checkout.root, cwd, branch: checkout.branch ?? "", contentKey: "" };
}

export async function resolvePreviewCheckout(
  daemon: AgentDaemon,
  workspace: Workspace,
  task: Task,
  workingDirectory?: string,
): Promise<PreviewCheckout> {
  const { checkout, cwd } = await resolveTerminalCheckout(daemon, workspace, task, {
    cwd: workingDirectory,
  });
  const result: PreviewCheckout = {
    taskId: task.id,
    workspaceId: workspace.id,
    root: checkout.root,
    cwd,
    branch: checkout.branch ?? "",
    head: "",
    revision: "",
    contentKey: "",
  };
  if (!checkout.branch) return result;
  if (checkout.kind === "worktree") {
    const manager = daemon.getWorktreeManager();
    const session = await manager.getWorktreeInfo(checkoutOwner(task));
    if (session?.repositories) {
      // A server runs from one repository. From the session's own folder it could be showing any
      // of them, so its source stays unknown rather than guessed.
      for (const info of repositoryCheckouts(session)) {
        const folder = await realpath(info.worktreePath);
        if (!isPathInside(folder, cwd)) continue;
        const { candidate, fingerprint, paths } = await manager.inspectCandidate(info);
        describeCandidate(result, task, folder, candidate, fingerprint, paths);
      }
      return result;
    }
  }
  const [repo, source] = await Promise.all([
    GitService.getRepoRoot(checkout.root),
    GitService.getRepoRoot(cwd),
  ]);
  if (repo !== source) throw new Error("The preview directory is on a different checkout.");
  if (checkout.kind === "worktree") {
    const manager = daemon.getWorktreeManager();
    const info = await manager.getWorktreeInfo(checkoutOwner(task));
    if (!info || info.status !== "active") throw new Error("The task’s checkout is unavailable.");
    const { candidate, fingerprint, paths } = await manager.inspectCandidate(info);
    if (
      (await realpath(candidate.checkout)) !== checkout.root ||
      info.branchName !== checkout.branch
    ) {
      throw new Error("The preview folder changed. Reopen this task.");
    }
    describeCandidate(result, task, checkout.root, candidate, fingerprint, paths);
  } else {
    // Uncommitted files in a plain workspace have no inspected candidate. Do
    // not present its HEAD as proof of the contents of the running preview.
    result.head = await GitService.getHeadCommit(checkout.root);
    if (!(await GitService.getStatus(checkout.root)).trim()) {
      result.contentKey = previewContentKey([
        task.workspaceId,
        task.id,
        checkout.root,
        checkout.branch,
        result.head,
      ]);
      result.revision = result.contentKey;
    }
  }
  return result;
}

/** All provenance comes from a successfully launched process, never a URL supplied by the UI. */
export function describePreviewSource(
  checkout: PreviewCheckout,
  page: URL,
  previews: readonly LocalPreviewProcessInfo[],
): Omit<VisualCheckSource, "binding"> {
  const base = { branch: checkout.branch, head: checkout.head, revision: checkout.revision };
  const known = previews.find((p) => p.status === "ready" && new URL(p.url).origin === page.origin);
  const unknown: Omit<VisualCheckSource, "binding"> = {
    ...base,
    state: "unknown",
    route: page.origin,
    message: "Source unknown. Only an app started with Run can confirm this checkout.",
  };
  if (!known || page.protocol !== "http:" || page.hostname !== "127.0.0.1") return unknown;
  if (
    (known.branch && known.branch !== checkout.branch) ||
    known.workspaceId !== checkout.workspaceId ||
    known.taskId !== checkout.taskId ||
    known.workspacePath !== checkout.root ||
    !isPathInside(checkout.root, known.workingDirectory)
  ) {
    return {
      ...unknown,
      state: "mismatch",
      message: "Wrong checkout. Press Run in this session before recording a check.",
    };
  }
  if (!checkout.contentKey || !known.checkoutKey) {
    return {
      ...unknown,
      message:
        "Source unknown. Commit local changes, then restart the app with Run to bind this screen to a revision.",
    };
  }
  if (known.checkoutKey !== checkout.contentKey) {
    return {
      ...unknown,
      state: "stale",
      message:
        "The checkout changed after this server started. Restart the app with Run before checking.",
    };
  }
  // URL parameters, user information and fragments may carry credentials.
  // Omit private paths and paths which could be interpreted as another origin.
  const route = page.pathname;
  return {
    ...base,
    state: "confirmed",
    route:
      route.length <= 512 && !route.startsWith("//") && !redactSecrets(route).count ? route : "",
    message: "This preview started from the current checkout.",
  };
}
