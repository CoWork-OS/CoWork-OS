import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { classifyRunOutcome } from "../../shared/run-outcome";
import type {
  Task,
  WorktreeInfo,
  WorktreeCandidate,
  WorktreeCheck,
  WorktreeReviewAction,
  WorktreeReviewResult,
  ReviewCheckpoint,
} from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { redactSecrets } from "../memory/sensitive-content";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { isPathStrictlyInside } from "../utils/path-containment";
import { GitService } from "./GitService";
import { linkedReviewRun } from "./related-branch-records";

const MAX_PATCH = 256_000;
const MAX_PENDING_BYTES = 8 * 1024 * 1024;
const digest = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
const changed =
  "Changed after check. Refresh the comparison, inspect the new revision and check again.";

function ruleFor(task: Task) {
  const criteria = task.successCriteria;
  const command =
    task.agentConfig?.compareCheckCommand?.trim() || task.agentConfig?.worktreeCheckCommand?.trim();
  const required = criteria?.type === "shell_command" ? criteria.command?.trim() : undefined;
  if (criteria?.type === "shell_command" && !required)
    throw new Error("Missing check command. Restore the task’s success criteria.");
  if (command && criteria && command !== required)
    throw new Error(
      "The branch and task checks differ. Reconcile the required checks before merging.",
    );
  if (command || required) return { kind: "command" as const, command: command || required! };
  if (criteria?.type === "file_exists") {
    if (!criteria.filePaths?.length) throw new Error("The required file list is empty.");
    return { kind: "files" as const, command: `Files exist · ${criteria.filePaths.join(", ")}` };
  }
  return { kind: "patch" as const, command: "git diff --check" };
}

type ReviewContext = {
  fingerprint: string;
  task: Task;
  repo: string;
  candidate: WorktreeCandidate;
  paths: string[];
  stats: { filesChanged: number; linesAdded: number; linesRemoved: number };
  pendingDiff: string;
  partialIndex: boolean;
};

function safeText(value: string) {
  return redactSecrets(value).text;
}

/** Plain `git stash` leaves untracked files behind, so the advice depends on what is pending. */
function pendingTargetMessage(entries: Array<{ status: string }>) {
  const one = entries.length === 1;
  const it = one ? "it" : "them";
  const advice = entries.some((entry) => entry.status === "??")
    ? `Commit ${it}, move ${it} or use git stash -u before merging.`
    : `Commit or stash ${it} before merging.`;
  return `Project folder has ${entries.length} pending edit${one ? "" : "s"}. ${advice}`;
}

const reviewEnvironment = () =>
  `${process.platform} ${process.arch} · Node ${process.versions.node}`;

function reviewFingerprint(
  task: Task,
  info: WorktreeInfo,
  real: string,
  { head, tree, target }: Pick<WorktreeCheck, "head" | "tree" | "target">,
  rule: ReturnType<typeof ruleFor>,
  environment: string,
  pending: readonly unknown[],
  files: string[],
  working: string,
  staged: string,
  requiredFiles: Array<[string, boolean]>,
) {
  return digest(
    JSON.stringify([
      task.id,
      task.workspaceId,
      task.currentAttempt || 1,
      real,
      info.branchName,
      info.baseBranch,
      info.baseCommit,
      head,
      tree,
      target,
      rule,
      environment,
      pending,
      files,
      digest(working),
      digest(staged),
      requiredFiles,
    ]),
  );
}

/** Reconstruct only the identity of a clean, passing check. The caller must independently
 * verify the recorded fast-forward and the current base branch before relying on it. */
export function mergedReviewFingerprint(
  task: Task,
  info: WorktreeInfo,
  real: string,
  check: WorktreeCheck,
) {
  const rule = ruleFor(task);
  const environment = reviewEnvironment();
  const required: Array<[string, boolean]> =
    rule.kind === "files"
      ? task.successCriteria!.filePaths!.map((name) => [
          path
            .relative(info.worktreePath, path.resolve(info.worktreePath, name))
            .split(path.sep)
            .join("/"),
          true,
        ])
      : [];
  const fingerprint = reviewFingerprint(
    task,
    info,
    real,
    check,
    rule,
    environment,
    [],
    [],
    "",
    "",
    required,
  );
  if (
    !check.passed ||
    check.taskId !== task.id ||
    check.workspaceId !== task.workspaceId ||
    check.attempt !== (task.currentAttempt || 1) ||
    check.branch !== info.branchName ||
    check.startingCommit !== info.baseCommit ||
    check.baseBranch !== info.baseBranch ||
    check.kind !== rule.kind ||
    check.command !== safeText(rule.command) ||
    check.environment !== environment ||
    (check.kind !== "files" && check.exitCode !== 0) ||
    !Number.isFinite(check.checkedAt) ||
    check.runId !== linkedReviewRun(task, fingerprint, check) ||
    check.revision !== digest(fingerprint + check.runId)
  )
    throw new Error(changed);
  return fingerprint;
}

async function sharedState(repo: string) {
  return Promise.all([
    GitService.listWorktrees(repo),
    GitService.pendingEntries(repo),
    GitService.getCurrentBranch(repo),
  ]);
}

/** Reuse the primary folder reads only while drawing one comparison. No mutable action
 * can use these values and no result is retained between requests. */
export class ReviewListBatch {
  private readonly reads = new Map<string, ReturnType<typeof sharedState>>();
  primary(repo: string) {
    const current = this.reads.get(repo) ?? sharedState(repo);
    this.reads.set(repo, current);
    return current;
  }
}

/** All references come from the task store. The renderer can only echo a revision and
 * request one operation. Prior task completion events are never proof of a Git revision. */
export class WorktreeReview {
  constructor(private readonly host: AgentDaemon) {}

  authorize(info: WorktreeInfo, operation: "read" | "write") {
    const task = this.host.getTask(info.taskId);
    if (
      !task ||
      task.workspaceId !== info.workspaceId ||
      task.worktreeBranch !== info.branchName ||
      task.worktreePath !== info.worktreePath
    )
      throw new Error("This task no longer owns the selected checkout. Refresh the review.");
    const repo = info.repoPath || this.host.getWorkspaceById(info.workspaceId)?.path;
    if (!repo) throw new Error("Cannot locate the base repository.");
    this.host.assertTaskWorkspaceFilesystemAccess(
      task.id,
      info.worktreePath,
      operation,
      "review checkout",
    );
    this.host.assertTaskBaseWorkspaceFilesystemAccess(task.id, repo, operation, "review project");
    return { task, repo };
  }

  private permittedFile(info: WorktreeInfo, name: string, operation: "read" | "write") {
    const file = path.resolve(info.worktreePath, name);
    if (!isPathStrictlyInside(info.worktreePath, file))
      throw new Error("A review file is outside this checkout.");
    this.host.assertTaskWorkspaceFilesystemAccess(info.taskId, file, operation, "review file");
    return file;
  }

  /** Automatic snapshots belong to the run, never to the project checkout.
   * Decline the entire snapshot if manual attention is needed, preserving
   * partial staging and leaving private or internal files out of history. */
  async commitRun(info: WorktreeInfo, message: string) {
    const { task } = this.authorize(info, "write");
    const folder = info.worktreePath;
    if (
      task.worktreeStatus !== "committing" ||
      info.status !== "active" ||
      (await GitService.getCurrentBranch(folder)) !== info.branchName
    ) {
      throw new Error("The checkout changed. Review these files before committing.");
    }
    const entries = await GitService.pendingEntries(folder);
    if (!entries.length) return null;
    const names = [...new Set(entries.flatMap(({ path, from }) => (from ? [from, path] : [path])))];
    if (
      entries.some(({ status }) => status !== "??" && status[0] !== " " && status[1] !== " ") ||
      names.some(
        (name) =>
          isSecretLikePath(name) || /(^|\/)\.cowork(\/|$)/i.test(name) || redactSecrets(name).count,
      )
    ) {
      throw new Error(
        "Partial, internal or sensitive changes need manual review. The branch was left unchanged.",
      );
    }
    for (const name of names) this.permittedFile(info, name, "write");
    const { task: current } = this.authorize(info, "write");
    if (
      current.runId !== task.runId ||
      current.worktreeStatus !== "committing" ||
      (await GitService.getCurrentBranch(folder)) !== info.branchName
    )
      throw new Error("The checkout changed before commit.");
    const untracked = entries.filter((item) => item.status === "??").map((item) => item.path);
    const sha = await GitService.commitReviewedPaths(folder, names, untracked, message);
    return GitService.commitDetails(folder, sha);
  }

  async history(taskId: string): Promise<WorktreeCheck[]> {
    const rows = await this.host.readTaskReviewEvents(taskId, ["worktree_checked"], 12);
    return rows
      .flatMap((row) => {
        const proof = row.payload?.worktreeCheck as WorktreeCheck | undefined;
        return proof?.taskId === taskId && typeof proof.revision === "string" ? [proof] : [];
      })
      .reverse();
  }

  /** Events can name the kind of checkpoint, never grant access to an object.
   * Confirm every commit from the task's current Git graph on each request. */
  private async checkpoints(c: WorktreeCandidate, taskId: string) {
    const records = await GitService.reviewCheckpoints(c.checkout, c.ancestor, c.head);
    const sources = new Map<string, ReviewCheckpoint["source"]>();
    if (records.length) {
      const rows = await this.host.readTaskReviewEvents(taskId, ["worktree_committed"], 50);
      for (const { payload } of rows) {
        if (typeof payload?.sha !== "string") continue;
        if (payload.commitSource === "run" || Array.isArray(payload.committedPaths))
          sources.set(payload.sha, "run");
        else if (payload.commitSource === "prepared") sources.set(payload.sha, "prepared");
      }
    }
    const checkpoints: ReviewCheckpoint[] = records
      .slice(0, 50)
      .map(({ commit, parent, at, integrated }) => ({
        commit,
        parent,
        at,
        source: integrated ? "integration" : (sources.get(commit) ?? "commit"),
      }));
    return { checkpoints, olderCheckpoints: records.length > checkpoints.length };
  }

  async inspect(info: WorktreeInfo, batch?: ReviewListBatch): Promise<ReviewContext> {
    const { task, repo } = this.authorize(info, "read");
    const folder = info.worktreePath;
    const [state, [worktrees, primary, primaryBranch], history, real] = await Promise.all([
      GitService.checkoutState(folder, info.baseBranch),
      batch ? batch.primary(repo) : sharedState(repo),
      this.history(task.id),
      fs.realpath(folder),
    ]);
    const registered = worktrees.find(
      (entry) => entry.branch === info.branchName && entry.head === state.head,
    );
    if (
      !registered ||
      state.branchName !== info.branchName ||
      (await fs.realpath(registered.path)) !== real
    )
      throw new Error(
        "The checkout is missing or on a different branch. Restore the task branch before reviewing.",
      );
    const { head, tree, target, pending, ancestor } = state;
    // Diff against the common ancestor to avoid counting another person's target edits as ours.
    const [{ paths, stats }, working, staged] = await Promise.all([
      GitService.reviewSummary(folder, ancestor, head),
      pending.length ? GitService.reviewDiff(folder, head) : "",
      pending.length ? GitService.reviewDiff(folder, head, undefined, true) : "",
    ]);
    const dirtyPaths = [
      ...new Set(pending.flatMap((item) => (item.from ? [item.from, item.path] : [item.path]))),
    ];
    for (const file of new Set([...paths, ...dirtyPaths])) this.permittedFile(info, file, "read");
    const untracked = pending.filter((item) => item.status === "??").map((item) => item.path);
    let remaining = MAX_PENDING_BYTES;
    const files: string[] = [];
    let newFiles = "";
    for (const name of untracked) {
      const file = this.permittedFile(info, name, "read");
      const stat = await fs.lstat(file);
      if (
        !stat.isFile() ||
        !isPathStrictlyInside(real, await fs.realpath(file)) ||
        stat.size > remaining
      )
        throw new Error(
          "An untracked file is too large or is a link. Inspect and commit it manually before checking.",
        );
      const data = await fs.readFile(file);
      remaining -= data.length;
      files.push(digest(data));
      // Prefix each untracked line so its contents cannot introduce a second diff header.
      // Keep hashing all files for freshness, but only build the viewable portion.
      const budget = MAX_PATCH + 1 - working.length - newFiles.length;
      if (budget <= 0) continue;
      const source = data.toString("utf8", 0, Math.min(data.length, budget * 4)).replace(/\n$/, "");
      let count = data.length ? 1 : 0;
      for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) count++;
      const body = data.includes(0)
        ? "Binary file"
        : count
          ? `@@ -0,0 +1,${count} @@\n+${source.slice(0, budget).replaceAll("\n", "\n+")}`
          : "Empty file";
      newFiles +=
        `\nNew file · ${name.replace(/[\n\r]/g, " ")}\n--- /dev/null\n+++ ${JSON.stringify("b/" + name)}\n${body}\n`.slice(
          0,
          budget,
        );
    }
    const rule = ruleFor(task);
    const requiredFiles: Array<[string, boolean]> = [];
    if (rule.kind === "files") {
      for (const name of task.successCriteria!.filePaths!) {
        const file = this.permittedFile(info, name, "read");
        const relative = path.relative(folder, file).split(path.sep).join("/");
        const ok =
          (await fs.lstat(file).then(
            (stat) => stat.isFile(),
            () => false,
          )) && (await GitService.reviewRegularFile(folder, head, relative));
        requiredFiles.push([relative, ok]);
      }
    }
    const environment = reviewEnvironment();
    const fingerprint = reviewFingerprint(
      task,
      info,
      real,
      state,
      rule,
      environment,
      pending,
      files,
      working,
      staged,
      requiredFiles,
    );
    const last = history[0];
    const checkedRunId = linkedReviewRun(task, fingerprint, last);
    const revision = digest(fingerprint + checkedRunId);
    const matches =
      last?.revision === revision &&
      last.taskId === task.id &&
      last.workspaceId === task.workspaceId &&
      last.runId === checkedRunId &&
      last.attempt === (task.currentAttempt || 1) &&
      last.head === head &&
      last.tree === tree &&
      last.branch === info.branchName &&
      last.startingCommit === info.baseCommit &&
      last.baseBranch === info.baseBranch &&
      last.target === target &&
      last.command === safeText(rule.command) &&
      last.kind === rule.kind &&
      last.environment === environment &&
      Number.isFinite(last.checkedAt) &&
      Array.isArray(last.paths) &&
      last.paths.length === paths.length &&
      last.paths.every((name, index) => name === paths[index]) &&
      (!last.passed || (last.passed === true && (last.kind === "files" || last.exitCode === 0)));
    const behind = ancestor !== target;
    const outcome = classifyRunOutcome(task);
    let status: WorktreeCandidate["state"] = "unchecked";
    let reason = "Not checked. Inspect this revision and run its check.";
    if (task.worktreeStatus === "committing" || info.status === "committing") {
      status = "blocked";
      reason = "Saving this run’s changes. Review will refresh when the commit is ready.";
    } else if (pending.length) {
      status = last || info.lastCommitSha ? "changed" : "dirty";
      reason = "Pending edits are outside the commit. Inspect them and prepare a new candidate.";
    } else if (head === target || ancestor === head || !paths.length) {
      status = "empty";
      reason = "No new changes to merge.";
    } else if (behind) {
      status = "behind";
      reason = `${info.baseBranch} advanced. Update this checkout and check the combined result.`;
    } else if (requiredFiles.some(([, ok]) => !ok)) {
      status = "blocked";
      reason =
        "Required files must exist in the checkout and in the reviewed commit. Add or restore " +
        requiredFiles
          .filter(([, ok]) => !ok)
          .map(([name]) => name)
          .join(", ") +
        ".";
    } else if (
      !outcome.canAdvance ||
      task.worktreeStatus !== "active" ||
      !["active", "conflict"].includes(info.status)
    ) {
      status = "blocked";
      reason = `${outcome.label}. Finish and verify this task before merging.`;
    } else if (matches) {
      status = last.passed ? "passed" : "failed";
      reason = last.message;
    } else if (last || (info.lastCommitSha && head !== info.lastCommitSha)) {
      status = "changed";
      reason = changed;
    }
    const targetBlock = primary.length
      ? pendingTargetMessage(primary)
      : primaryBranch !== info.baseBranch
        ? `Switch the project folder to ${info.baseBranch} before merging.`
        : undefined;
    const candidate: WorktreeCandidate = {
      revision,
      head,
      tree,
      target,
      baseBranch: info.baseBranch,
      startingCommit: info.baseCommit,
      checkout: folder,
      pending: dirtyPaths,
      untracked,
      targetDirty: primary.length,
      targetPending: primary.slice(0, 5).map((entry) => ({
        path: safeText(entry.path.replace(/[\n\r]/g, " ")),
        untracked: entry.status === "??",
      })),
      behind,
      command: safeText(rule.command),
      kind: rule.kind,
      state: status,
      reason,
      history,
      targetBlock,
      ancestor,
      environment,
    };
    return {
      task,
      repo,
      candidate,
      paths,
      stats,
      fingerprint,
      pendingDiff: working + newFiles,
      partialIndex: pending.some(
        ({ status }) => status !== "??" && status[0] !== " " && status[1] !== " ",
      ),
    };
  }

  async requireCurrent(info: WorktreeInfo, revision?: string) {
    const context = await this.inspect(info);
    if (revision !== undefined && context.candidate.revision !== revision) throw new Error(changed);
    return context;
  }

  async requirePassed(info: WorktreeInfo, revision: string) {
    if (!revision)
      throw new Error("Missing checked revision. Inspect the branch and run its check.");
    const context = await this.requireCurrent(info, revision);
    const { candidate } = context;
    if (candidate.state !== "passed" || !candidate.history[0]?.passed)
      throw new Error(candidate.reason);
    if (
      (await GitService.getHeadCommit(context.repo, info.baseBranch)) !== candidate.target ||
      (await GitService.getHeadCommit(info.worktreePath)) !== candidate.head ||
      (await GitService.hasUncommittedChanges(info.worktreePath))
    )
      throw new Error(changed);
    this.authorize(info, "write");
    return context;
  }

  async act(info: WorktreeInfo, input: WorktreeReviewAction): Promise<WorktreeReviewResult> {
    if (input.action !== "status" && !input.revision) throw new Error("Missing checkout revision.");
    const context = await this.requireCurrent(info, input.revision);
    const { task, candidate: c, pendingDiff } = context;
    const folder = info.worktreePath;
    if (input.action === "status") {
      return {
        success: true,
        message: c.reason,
        snapshot: {
          state: c.state,
          revision: c.revision,
          head: c.head,
          kind: c.kind,
          pending: c.pending.length,
          targetBlock: c.targetBlock,
          checkedAt: c.history[0]?.checkedAt,
        },
      };
    }
    if (input.action === "inspect") {
      const [diff, timeline] = await Promise.all([
        GitService.reviewDiff(folder, c.ancestor, c.head),
        this.checkpoints(c, task.id),
      ]);
      return {
        success: true,
        message: "Compared with the common ancestor. Ignored files excluded.",
        inspected: {
          branch: info.branchName,
          baseBranch: c.baseBranch,
          head: c.head,
          ancestor: c.ancestor,
          revision: c.revision,
          pending: c.pending.length,
          stats: context.stats,
        },
        ...timeline,
        diff: safeText(diff.slice(0, MAX_PATCH)),
        pendingDiff: safeText(pendingDiff.slice(0, MAX_PATCH)),
        truncated: diff.length > MAX_PATCH || pendingDiff.length > MAX_PATCH,
      };
    }
    if (input.action === "checkpoint") {
      const { checkpoints } = await this.checkpoints(c, task.id);
      const record = checkpoints.find((item) => item.commit === input.commit);
      if (!record) throw new Error("The checkpoint is outside the current branch history.");
      const { paths } = await GitService.reviewSummary(folder, record.parent, record.commit);
      for (const file of paths) {
        this.permittedFile(info, file, "read");
        if (isSecretLikePath(file) || redactSecrets(file).count)
          throw new Error("This checkpoint contains a private file. Review it in your editor.");
      }
      const diff = await GitService.reviewDiff(folder, record.parent, record.commit);
      return {
        success: true,
        message: "This commit only, compared with its first parent.",
        diff: safeText(diff.slice(0, MAX_PATCH)),
        truncated: diff.length > MAX_PATCH,
      };
    }
    this.authorize(info, "write");
    if (
      task.worktreeStatus !== "active" ||
      !["active", "conflict"].includes(info.status) ||
      !classifyRunOutcome(task).canAdvance
    )
      throw new Error("Finish and verify the task before changing its checkout.");
    if (input.action === "prepare") {
      if (
        !c.pending.length ||
        c.pending.some((name) => isSecretLikePath(name) || redactSecrets(name).count) ||
        context.partialIndex ||
        pendingDiff.length > MAX_PATCH ||
        pendingDiff.includes("GIT binary patch") ||
        pendingDiff.includes("Binary file") ||
        redactSecrets(pendingDiff).count
      )
        throw new Error(
          "Review and commit partial, sensitive, binary or large changes manually in this checkout.",
        );
      for (const file of c.pending) this.permittedFile(info, file, "write");
      await this.requireCurrent(info, input.revision);
      const sha = await GitService.commitReviewedPaths(
        folder,
        c.pending,
        c.untracked,
        "[cowork] Prepare reviewed changes",
      );
      this.host.logEvent(task.id, "worktree_committed", {
        sha,
        commitSource: "prepared",
        message: `Prepared ${sha.slice(0, 8)}. Check the new commit before merging.`,
      });
      return { success: true, message: `Prepared ${sha.slice(0, 8)}. Run checks again.` };
    }
    if (c.pending.length)
      throw new Error("There are pending changes. Prepare them before continuing.");
    if (input.action === "remove") {
      await GitService.removeCleanCheckout(context.repo, folder);
      return {
        success: true,
        message: `Removed the checkout. Recover the work with git switch ${info.branchName}.`,
      };
    }
    if (input.action === "update") {
      if (!c.behind) throw new Error("The checkout is already up to date.");
      const conflicts = await GitService.mergeConflicts(
        context.repo,
        info.branchName,
        info.baseBranch,
      );
      if (!conflicts || conflicts.length)
        throw new Error("Resolve the target changes manually in this checkout before checking.");
      await this.requireCurrent(info, input.revision);
      await GitService.integrateTarget(folder, c.target);
      return {
        success: true,
        message: "Target integrated into the task branch. Check the combined changes.",
      };
    }
    if (c.behind || c.state === "empty" || c.state === "blocked") throw new Error(c.reason);
    return this.check(info, context);
  }

  private async check(info: WorktreeInfo, context: ReviewContext): Promise<WorktreeReviewResult> {
    const { task, candidate: c, paths } = context;
    let runId = task.runId || task.id;
    const rule = ruleFor(task);
    let passed = false;
    let exitCode: number | undefined;
    let message = "";
    try {
      if (rule.kind === "command") {
        const { runReviewCommand } = await import("./worktree-review-command");
        const result = await this.host.withWorktreeCheck(task, async (checking) => {
          runId = checking.runId || checking.id;
          const verifyRevision = async () => {
            await this.requireCurrent(info, digest(context.fingerprint + runId));
          };
          await verifyRevision();
          return runReviewCommand(
            this.host,
            checking,
            info.worktreePath,
            rule.command,
            verifyRevision,
          );
        });
        exitCode = result.exitCode;
        passed = result.success && exitCode === 0;
        message = passed ? "Check passed · exit 0" : result.message;
      } else if (rule.kind === "files") {
        for (const name of task.successCriteria!.filePaths!) {
          const stat = await fs.stat(this.permittedFile(info, name, "read"));
          if (!stat.isFile()) throw new Error(`Required file missing · ${name}`);
        }
        passed = true;
        message = "Required files present · contents untested";
      } else {
        await GitService.checkPatch(info.worktreePath, c.target, c.head);
        passed = true;
        exitCode = 0;
        message = "Patch formatting passed · no test command configured";
      }
      await this.requireCurrent(info, digest(context.fingerprint + runId));
    } catch (error) {
      passed = false;
      message = error instanceof Error ? error.message : "The check could not finish.";
    }
    const proof: WorktreeCheck = {
      taskId: task.id,
      workspaceId: task.workspaceId,
      runId,
      attempt: task.currentAttempt || 1,
      revision: digest(context.fingerprint + runId),
      head: c.head,
      tree: c.tree,
      startingCommit: info.baseCommit,
      branch: info.branchName,
      baseBranch: c.baseBranch,
      target: c.target,
      command: c.command,
      kind: c.kind,
      environment: c.environment,
      passed,
      message: safeText(message).slice(0, 600),
      exitCode,
      paths,
      checkedAt: Date.now(),
    };
    this.host.logEvent(task.id, "worktree_checked", {
      worktreeCheck: proof,
      message: `${c.head.slice(0, 8)} · ${proof.message}`,
    });
    return { success: passed, message: proof.message, check: proof };
  }
}
