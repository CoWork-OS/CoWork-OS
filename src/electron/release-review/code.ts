import type {
  CodeReviewAcceptance,
  ReleaseHunk,
  ReleasePatch,
  ReleaseReviewStamp,
} from "../../shared/release-review";
import type { Task, WorktreeInfo } from "../../shared/types";
import { hashText, summaryText } from "../agent/handoff/snapshot";
import type { AgentDaemon } from "../agent/daemon";
import { GitService } from "../git/GitService";
import { SEVERAL_REPOSITORIES } from "../git/repository-checkouts";
import { mergedReviewFingerprint } from "../git/worktree-review";
import { canonicalizeAccessPath } from "../security/access-profile-paths";
import { redactSecrets } from "../memory/sensitive-content";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { patchPath } from "../../shared/review-patch";

const MAX_PATCH = 256_000;
const MAX_HUNKS = 240;

/** The range and digest bind a human decision to text from a specific path and revision. */
export function patchHunks(diff: string, revision: string, paths: string[]) {
  const hunks: ReleaseHunk[] = [];
  let partial = diff.length > MAX_PATCH || paths.length > MAX_HUNKS;
  const included = new Set<string>();
  for (const entry of diff.slice(0, MAX_PATCH).split(/(?=^diff --git )/m)) {
    if (!entry.trim()) continue;
    const file = patchPath(entry);
    if (
      !file ||
      !paths.includes(file) ||
      isSecretLikePath(file) ||
      entry.includes("GIT binary patch") ||
      redactSecrets(entry).count ||
      /^.*mode (120000|160000)$/m.test(entry)
    ) {
      partial = true;
      continue;
    }
    const parts = entry.split(/(?=^@@ -)/m);
    if (parts.length < 2) {
      partial = true;
      continue;
    }
    included.add(file);
    for (const text of parts.slice(1)) {
      const range = /^@@ [^\n]*?@@/.exec(text)?.[0];
      if (!range || hunks.length >= MAX_HUNKS) {
        partial = true;
        continue;
      }
      hunks.push({
        path: file,
        id: hashText(JSON.stringify([revision, file, parts[0], text])),
        range,
        text,
      });
    }
  }
  return { hunks, partial: partial || !hunks.length || included.size !== paths.length };
}

export function checkedMerge(
  host: AgentDaemon,
  task: Task,
  info: WorktreeInfo,
  accepted?: CodeReviewAcceptance,
) {
  // The branch can be merged before this review ever opens. Keep the receipt on
  // the merge itself, separate from the human decision to accept the patch.
  const check = info.mergeResult?.checkedRevision ?? accepted?.check;
  if (
    !info.mergeResult?.success ||
    !["merged", "cleaned"].includes(info.status) ||
    info.taskId !== task.id ||
    info.workspaceId !== task.workspaceId ||
    info.branchName !== task.worktreeBranch ||
    !check ||
    check.head !== info.mergeResult?.mergeSha ||
    !check.passed ||
    check.taskId !== task.id ||
    check.workspaceId !== task.workspaceId ||
    check.branch !== info.branchName ||
    check.baseBranch !== info.baseBranch ||
    check.startingCommit !== info.baseCommit ||
    !check.target ||
    !check.tree ||
    !check.revision
  )
    throw new Error(
      "Missing the checked revision for this merge. Review a new isolated candidate.",
    );
  const repo = info.repoPath || host.getWorkspaceById(task.workspaceId)?.path;
  if (!repo) throw new Error("The project folder is missing.");
  host.assertTaskBaseWorkspaceFilesystemAccess(task.id, repo, "read", "merged code");
  // A rerun, a change to the required command or a different environment also
  // invalidates a merged receipt, even with no visual or multi-project checks.
  mergedReviewFingerprint(task, info, canonicalizeAccessPath(info.worktreePath), check);
  return { check, repo };
}

export async function inspectPatch(
  host: AgentDaemon,
  task: Task,
  accepted?: CodeReviewAcceptance,
): Promise<ReleasePatch> {
  const manager = host.getWorktreeManager();
  const info = await manager.getWorktreeInfo(task.id);
  if (
    !info ||
    info.taskId !== task.id ||
    info.workspaceId !== task.workspaceId ||
    info.branchName !== task.worktreeBranch
  )
    throw new Error("Open an isolated branch to review its changes.");
  if (info.repositories) throw new Error(SEVERAL_REPOSITORIES);
  if (info.mergeResult?.pullRequest)
    throw new Error(
      `Pull request #${info.mergeResult.pullRequest.number} was merged on GitHub. Release review covers branches merged on this computer.`,
    );
  if (info.mergeResult?.success && ["merged", "cleaned"].includes(info.status)) {
    const { check, repo } = checkedMerge(host, task, info, accepted);
    const present = (await GitService.getHeadCommit(repo, info.baseBranch)) === check.head;
    const delta = await GitService.reviewDiff(repo, check.target, check.head);
    const patch = patchHunks(delta, check.revision, check.paths);
    const tested = check.kind === "command" && check.exitCode === 0;
    return {
      revision: check.revision,
      head: check.head,
      target: check.target,
      baseBranch: info.baseBranch,
      branch: info.branchName,
      state: "merged",
      pending: [],
      check,
      ready: present && !patch.partial && tested,
      reason: !present
        ? "The local target has advanced. Review the current release."
        : patch.partial
          ? "Incomplete merged diff. Inspect the remaining files before releasing."
          : !tested
            ? "No passing test command was recorded for the merged commit. Check a new candidate."
            : "Exact checked commit merged locally.",
      mergedLocally: true,
      ...patch,
    };
  }
  const { candidate: c, paths } = await manager.inspectCandidate(info);
  const proof = c.history[0];
  const check =
    proof?.revision === c.revision &&
    proof.head === c.head &&
    proof.target === c.target &&
    proof.tree === c.tree
      ? proof
      : undefined;
  const patch = patchHunks(
    await GitService.reviewDiff(c.checkout, c.ancestor, c.head),
    c.revision,
    paths,
  );
  const ready =
    !!check?.passed &&
    c.state === "passed" &&
    check.kind === "command" &&
    check.exitCode === 0 &&
    !c.pending.length &&
    !patch.partial &&
    !c.behind;
  const reason = patch.partial
    ? "Incomplete diff. Inspect excluded, binary, very large or empty changes before releasing."
    : c.kind !== "command"
      ? "A passing test command is required. File presence and formatting alone cannot verify a release."
      : c.reason;
  return {
    revision: c.revision,
    head: c.head,
    target: c.target,
    branch: info.branchName,
    baseBranch: c.baseBranch,
    check,
    pending: c.pending,
    state: c.state,
    ready,
    reason,
    mergedLocally: false,
    ...patch,
  };
}

export async function releaseReviews(
  host: AgentDaemon,
  task: Task,
  revision?: string,
): Promise<ReleaseReviewStamp[]> {
  const reviews = await host.getSecondOpinions().list(task.id, revision);
  return reviews.flatMap((r) => {
    if (!r.patch) return [];
    return [
      {
        id: r.id,
        by:
          summaryText(r.reviewer.label) +
          (r.reviewer.runtime ? " · Claude Code" : " · " + r.reviewer.providerType),
        at: r.createdAt,
        paths: r.patch.paths,
        revision: r.patch.revision,
        omitted: r.patch.omitted,
        returned: r.sent,
        summary: summaryText(r.result?.summary || r.error),
        findings:
          r.result?.points.map((p) => ({
            number: p.number,
            text: summaryText(p.text),
            unsure: p.unsure,
          })) ?? [],
        verdict: r.result?.verdict || "cant_tell",
        status: r.status,
        includedCheck: r.patch.includedCheck,
      },
    ];
  });
}
