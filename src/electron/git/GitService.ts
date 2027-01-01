import { dispatchExternal } from "../agent/runtime/external-action";
import { execFile } from "child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MergeResult, PullRequestResult } from "../../shared/types";
import { checkoutLeftovers, nameFiles } from "./checkout-leftovers";
import { inspectHandoffGit } from "./handoff-read";

const REMOVE_TIMEOUT_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 2 * 60_000;

/**
 * Low-level git command wrapper. All git operations in the app go through this service.
 * Uses child_process.execFile for safety (no shell injection).
 */
export class GitService {
  /**
   * List configured git remotes for a repository.
   */
  static async getRemotes(repoPath: string): Promise<Array<{ name: string; url: string }>> {
    try {
      const { stdout } = await GitService.exec(
        ["config", "--get-regexp", "^remote\\..*\\.url$"],
        repoPath,
      );
      return stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const firstSpace = line.indexOf(" ");
          if (firstSpace <= 0) return null;
          const key = line.slice(0, firstSpace).trim();
          const url = line.slice(firstSpace + 1).trim();
          const match = key.match(/^remote\.(.+)\.url$/);
          if (!match || !url) return null;
          return { name: match[1], url };
        })
        .filter((entry): entry is { name: string; url: string } => Boolean(entry));
    } catch {
      return [];
    }
  }

  /**
   * Normalize a GitHub remote URL into owner/repo form.
   */
  static normalizeGithubRepoIdentity(remoteUrl: string): string | null {
    const value = remoteUrl.trim().replace(/\.git$/i, "");
    const patterns = [
      /^git@github\.com:(?<repo>[^/]+\/[^/]+)$/i,
      /^ssh:\/\/git@github\.com\/(?<repo>[^/]+\/[^/]+)$/i,
      /^https:\/\/github\.com\/(?<repo>[^/]+\/[^/]+)$/i,
      /^http:\/\/github\.com\/(?<repo>[^/]+\/[^/]+)$/i,
    ];
    for (const pattern of patterns) {
      const match = value.match(pattern);
      const repo = match?.groups?.repo?.trim();
      if (repo) return repo;
    }
    return null;
  }

  /**
   * Check if a directory is inside a git repository.
   */
  static async isGitRepo(dirPath: string): Promise<boolean> {
    try {
      await GitService.exec(["rev-parse", "--is-inside-work-tree"], dirPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the current branch name.
   */
  static async getCurrentBranch(repoPath: string): Promise<string> {
    const { stdout } = await GitService.exec(["rev-parse", "--abbrev-ref", "HEAD"], repoPath);
    return stdout.trim();
  }

  /**
   * Resolve the git repository root for any path inside the repo.
   */
  static async getRepoRoot(anyRepoPath: string): Promise<string> {
    const { stdout } = await GitService.exec(["rev-parse", "--show-toplevel"], anyRepoPath);
    return stdout.trim();
  }

  /** The folder all checkouts of one repository share. Two paths with the same one are the same. */
  static async sharedFolder(repoPath: string): Promise<string> {
    const { stdout } = await GitService.exec(["rev-parse", "--git-common-dir"], repoPath);
    return fs.realpath(path.resolve(repoPath, stdout.trim()));
  }

  /**
   * Get the current HEAD commit SHA.
   */
  static async getHeadCommit(repoPath: string, branch?: string): Promise<string> {
    // The fully qualified ref can never start with "-", so it needs no
    // --end-of-options (unsupported by rev-parse in older Apple git builds).
    const ref = branch ? `refs/heads/${branch}` : "HEAD";
    const { stdout } = await GitService.exec(
      ["rev-parse", "--verify", `${ref}^{commit}`],
      repoPath,
    );
    return stdout.trim();
  }

  /**
   * The branch's last commit made by `before`, or `base` when it had none of its own yet. Git
   * keeps whole seconds: `later` names commits known to have come after it in the same second.
   */
  static async getCommitBefore(
    repoPath: string,
    base: string,
    before: number,
    later: ReadonlySet<string>,
  ): Promise<string> {
    const { stdout } = await GitService.exec(
      ["rev-list", "--first-parent", `--before=${new Date(before).toISOString()}`, `${base}..HEAD`],
      repoPath,
    );
    return stdout.split("\n").find((commit) => commit && !later.has(commit)) ?? base;
  }

  static async getLocalBranches(repoPath: string): Promise<string[]> {
    const { stdout } = await GitService.exec(
      ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads/"],
      repoPath,
    );
    return stdout
      .split("\n")
      .map((branch) => branch.trim())
      .filter(Boolean);
  }

  /**
   * Create a new worktree at the specified path on a new branch.
   * Runs: git worktree add -b <branch> <path>
   */
  static async createWorktree(
    repoPath: string,
    worktreePath: string,
    branchName: string,
    baseCommit?: string,
  ): Promise<void> {
    await GitService.exec(
      ["worktree", "add", "-b", branchName, worktreePath, ...(baseCommit ? [baseCommit] : [])],
      repoPath,
    );
  }

  /**
   * Remove a worktree.
   * Runs: git worktree remove <path> --force
   */
  static async removeWorktree(repoPath: string, worktreePath: string): Promise<void> {
    try {
      await GitService.exec(["worktree", "remove", worktreePath, "--force"], repoPath);
    } catch {
      // If worktree was already removed or doesn't exist, prune instead
      await GitService.exec(["worktree", "prune"], repoPath);
    }
  }

  /**
   * List all worktrees for a repository.
   * Runs: git worktree list --porcelain
   */
  static async listWorktrees(
    repoPath: string,
  ): Promise<Array<{ path: string; branch: string; head: string }>> {
    const { stdout } = await GitService.exec(["worktree", "list", "--porcelain"], repoPath);
    const worktrees: Array<{ path: string; branch: string; head: string }> = [];
    let current: { path: string; branch: string; head: string } = {
      path: "",
      branch: "",
      head: "",
    };

    for (const line of stdout.split("\n")) {
      if (line.startsWith("worktree ")) {
        if (current.path) worktrees.push(current);
        current = { path: line.slice(9), branch: "", head: "" };
      } else if (line.startsWith("HEAD ")) {
        current.head = line.slice(5);
      } else if (line.startsWith("branch ")) {
        current.branch = line.slice(7).replace("refs/heads/", "");
      }
    }
    if (current.path) worktrees.push(current);

    return worktrees;
  }

  /**
   * Commit changes.
   * Returns null if there are no changes to commit.
   */
  static async commitAll(
    worktreePath: string,
    message: string,
    options?: { addAll?: boolean },
  ): Promise<{ sha: string; filesChanged: number; paths: string[] } | null> {
    const addAll = options?.addAll !== false;

    if (addAll) {
      // Stage-all mode: commit any tracked/untracked changes.
      const hasChanges = await GitService.hasUncommittedChanges(worktreePath);
      if (!hasChanges) return null;
      await GitService.exec(["add", "-A"], worktreePath);
    } else {
      // Staged-only mode: commit only what is already staged.
      const { stdout: status } = await GitService.execRead(["status", "--porcelain"], worktreePath);
      const hasStagedChanges = status
        .split("\n")
        .some((line) => line.length >= 2 && line[0] !== " " && line[0] !== "?");
      if (!hasStagedChanges) return null;
    }

    // Commit
    await GitService.exec(["commit", "-m", message], worktreePath);

    // Get the commit SHA
    const sha = await GitService.getHeadCommit(worktreePath);
    return GitService.commitDetails(worktreePath, sha);
  }

  static async commitDetails(worktreePath: string, sha: string) {
    // One NUL-delimited entry per changed file, even for paths containing newlines.
    // Pin the just-created commit and handle a repository's first commit too.
    const { stdout: names } = await GitService.execRead(
      ["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", "-z", "-M", sha],
      worktreePath,
    );
    const paths = names.split("\0").filter(Boolean);
    return { sha, filesChanged: paths.length, paths };
  }

  /**
   * Get diff stats (files changed, lines added/removed).
   */
  static async getDiffStats(
    worktreePath: string,
    baseBranch: string,
    head = "HEAD",
  ): Promise<{
    filesChanged: number;
    linesAdded: number;
    linesRemoved: number;
    diffOutput: string;
  }> {
    const { stdout } = await GitService.execRead(
      ["diff", "--stat", `${baseBranch}..${head}`],
      worktreePath,
    );

    const { stdout: numstat } = await GitService.execRead(
      ["diff", "--numstat", `${baseBranch}..${head}`],
      worktreePath,
    );

    let linesAdded = 0;
    let linesRemoved = 0;
    let filesChanged = 0;

    for (const line of numstat.trim().split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length >= 3) {
        const added = parseInt(parts[0], 10);
        const removed = parseInt(parts[1], 10);
        if (!isNaN(added)) linesAdded += added;
        if (!isNaN(removed)) linesRemoved += removed;
        filesChanged++;
      }
    }

    return { filesChanged, linesAdded, linesRemoved, diffOutput: stdout };
  }

  /** Files a worktree's commits changed since it left its base (`git diff --name-only`). */
  static async getChangedFiles(
    worktreePath: string,
    baseBranch: string,
    head = "HEAD",
  ): Promise<string[]> {
    const { stdout } = await GitService.execRead(
      ["diff", "--name-only", "--no-renames", "-z", `${baseBranch}..${head}`],
      worktreePath,
    );
    return stdout.split("\0").filter(Boolean);
  }

  /** One read for both counts and filenames. NUL separation preserves paths with tabs,
   * whitespace and newlines. Show a rename as deletion plus addition, as in the patch. */
  static async reviewSummary(folder: string, ancestor: string, head: string) {
    const { stdout } = await GitService.execRead(
      ["diff", "--numstat", "--no-renames", "-z", ancestor, head, "--"],
      folder,
      true,
    );
    const paths: string[] = [];
    let linesAdded = 0;
    let linesRemoved = 0;
    for (const entry of stdout.split("\0")) {
      if (!entry) continue;
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry);
      if (!match) throw new Error("Cannot read a complete change list.");
      paths.push(match[3]);
      if (match[1] !== "-") linesAdded += Number(match[1]);
      if (match[2] !== "-") linesRemoved += Number(match[2]);
    }
    return { paths, stats: { filesChanged: paths.length, linesAdded, linesRemoved } };
  }

  /** The commit a local branch points to, or a given commit verified to exist. */
  static async resolveCommit(
    repoPath: string,
    commitOrBranch: { commit?: string; branch?: string },
  ): Promise<string> {
    if (commitOrBranch.commit) {
      if (!/^[0-9a-f]{40}$/i.test(commitOrBranch.commit)) {
        throw new Error("A base commit must be a full 40-character commit id.");
      }
      const { stdout } = await GitService.exec(
        ["rev-parse", "--verify", `${commitOrBranch.commit}^{commit}`],
        repoPath,
      );
      return stdout.trim();
    }
    return GitService.getHeadCommit(repoPath, commitOrBranch.branch);
  }

  /**
   * Files that would conflict if both branches were merged, from `git merge-tree --write-tree`
   * (git 2.38+), which merges in memory and touches no checkout. Empty when they merge cleanly;
   * null when this git cannot tell.
   */
  static async mergeConflicts(
    repoPath: string,
    branchA: string,
    branchB: string,
  ): Promise<string[] | null> {
    const result = await GitService.execWithExitCode(
      [
        "merge-tree",
        "--write-tree",
        "--name-only",
        "--no-messages",
        /^[a-f0-9]{40,64}$/.test(branchA) ? branchA : `refs/heads/${branchA}`,
        /^[a-f0-9]{40,64}$/.test(branchB) ? branchB : `refs/heads/${branchB}`,
      ],
      repoPath,
    );
    if (result.code === 0) return [];
    if (result.code !== 1) return null;
    // First line: the merged tree; then one conflicted file per line until a blank line.
    const lines = result.stdout.split("\n").slice(1);
    const files: string[] = [];
    for (const line of lines) {
      if (!line.trim()) break;
      files.push(line.trim());
    }
    return [...new Set(files)];
  }

  /**
   * Get full diff output for review.
   */
  static async getFullDiff(worktreePath: string, baseBranch: string): Promise<string> {
    const { stdout } = await GitService.execRead(["diff", `${baseBranch}..HEAD`], worktreePath);
    return stdout;
  }

  /** Make a fast-forward to the exact commit the user inspected. Never switch their checkout,
   * stage files, or synthesize an untested merge result if the target has diverged. */
  static async mergeToBase(
    repoPath: string,
    baseBranch: string,
    target: string,
    head: string,
  ): Promise<MergeResult> {
    try {
      if ((await GitService.getCurrentBranch(repoPath)) !== baseBranch) {
        return {
          success: false,
          error: `Switch the project folder to ${baseBranch} before merging.`,
        };
      }
      if (await GitService.hasUncommittedChanges(repoPath)) {
        return {
          success: false,
          error: `The project folder has pending edits. Commit, move or stash them before merging into ${baseBranch}. Only git stash -u includes untracked files.`,
        };
      }
      if (target === head || (await GitService.getHeadCommit(repoPath)) !== target) {
        return {
          success: false,
          error: "The target changed. Refresh the comparison and check again.",
        };
      }
      await GitService.exec(["merge", "--ff-only", "--no-overwrite-ignore", head], repoPath);
      const mergeSha = await GitService.getHeadCommit(repoPath);
      if (mergeSha !== head)
        return {
          success: false,
          error: "The project changed during merge. Inspect its history before continuing.",
        };
      return { success: true, mergeSha };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "Merge failed." };
    }
  }

  static async checkoutState(folder: string, branch: string) {
    const [head, target, pending, branchName] = await Promise.all([
      GitService.getHeadCommit(folder),
      GitService.getHeadCommit(folder, branch),
      GitService.pendingEntries(folder),
      GitService.getCurrentBranch(folder),
    ]);
    const [{ stdout: ancestor }, { stdout }] = await Promise.all([
      GitService.execRead(["merge-base", head, target], folder),
      GitService.execRead(["rev-parse", "--verify", head + "^{tree}"], folder),
    ]);
    return { head, target, pending, branchName, tree: stdout.trim(), ancestor: ancestor.trim() };
  }

  /** First-parent commits on this branch. Only pass trusted object IDs from checkoutState.
   * Never read commit messages, author names or unrelated refs into the decision UI. */
  static async reviewCheckpoints(folder: string, ancestor: string, head: string) {
    const { stdout } = await GitService.execRead(
      [
        "rev-list",
        "--max-count=51",
        "--first-parent",
        "--timestamp",
        "--parents",
        ancestor + ".." + head,
        "--",
      ],
      folder,
    );
    return stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [time, commit, parent, ...others] = line.trim().split(" ");
        if (
          ![commit, parent].every((id) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) ||
          !Number.isSafeInteger(Number(time) * 1000)
        )
          throw new Error("Cannot identify a branch checkpoint.");
        return { at: Number(time) * 1000, commit, parent, integrated: others.length > 0 };
      });
  }

  static async reviewDiff(
    folder: string,
    from: string,
    to?: string,
    staged = false,
  ): Promise<string> {
    const { stdout } = await GitService.execRead(
      [
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--full-index",
        "--binary",
        ...(staged ? ["--cached"] : []),
        from,
        ...(to ? [to] : []),
        "--",
      ],
      folder,
    );
    return stdout;
  }

  static async checkPatch(folder: string, base: string, head: string): Promise<void> {
    await GitService.execRead(["diff", "--check", base, head, "--"], folder);
  }

  /** File criteria for a merge must be satisfied by the commit, not by an ignored local output. */
  static async reviewRegularFile(folder: string, head: string, name: string): Promise<boolean> {
    const { stdout } = await GitService.execRead(
      ["ls-tree", "-z", "--full-tree", head, "--", `:(top,literal)${name}`],
      folder,
    );
    return (
      /^100(?:644|755) blob /.test(stdout) && stdout.slice(stdout.indexOf("\t") + 1) === name + "\0"
    );
  }

  /** Integration checks require the reviewed package file, never an ignored local script. */
  static async hasTrackedManifest(folder: string): Promise<boolean> {
    try {
      const { stdout } = await GitService.execRead(
        ["ls-files", "--error-unmatch", "--", "package.json"],
        folder,
      );
      return stdout.trim() === "package.json";
    } catch {
      return false;
    }
  }

  static async handoffSnapshot(
    folder: string,
    base: string,
    files: string[],
    destination: boolean,
  ) {
    return inspectHandoffGit(
      async (args) => (await GitService.execRead(args, folder, true)).stdout,
      folder,
      base,
      files,
      destination,
    );
  }

  static async reviewFile(folder: string, from: string, to: string, file: string): Promise<string> {
    const { stdout } = await GitService.execRead(
      [
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        from,
        to,
        "--",
        `:(top,literal)${file}`,
      ],
      folder,
    );
    return stdout;
  }

  /** Do not stage a file that arrived after this set of paths was selected. */
  static async commitReviewedPaths(
    folder: string,
    paths: string[],
    untracked: string[],
    message: string,
  ): Promise<string> {
    if (!paths.length) throw new Error("No pending files to prepare.");
    const specs = paths.map((file) => `:(top,literal)${file}`);
    // A staged deletion or rename no longer has the old name in the index. Only
    // untracked paths need announcing to git before a path-limited commit.
    if (untracked.length)
      await GitService.exec(
        ["add", "--intent-to-add", "--", ...untracked.map((file) => `:(top,literal)${file}`)],
        folder,
      );
    await GitService.exec(["commit", "--only", "-m", message, "--", ...specs], folder);
    return GitService.getHeadCommit(folder);
  }

  static async integrateTarget(folder: string, target: string): Promise<void> {
    await GitService.exec(["merge", "--no-edit", "--no-overwrite-ignore", target], folder);
  }

  /** Ignored files that exist only in this checkout. Git doesn't count them as changes. */
  static async checkoutLeftovers(repo: string, folder: string): Promise<string[]> {
    const { stdout } = await GitService.execRead(
      ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
      folder,
    );
    return checkoutLeftovers(repo, folder, stdout.split("\0").filter(Boolean));
  }

  /**
   * Git refuses to remove a checkout with edits. Never fall back to a recursive delete.
   * Removal also discards ignored files: any that exist only here must be in `accepted`.
   */
  static async removeCleanCheckout(
    repo: string,
    folder: string,
    accepted: readonly string[] = [],
  ): Promise<void> {
    const left = (await GitService.checkoutLeftovers(repo, folder)).filter(
      (file) => !accepted.includes(file),
    );
    if (left.length)
      throw new Error(
        `This checkout has ignored files that exist only there: ${nameFiles(left)}. Move or delete them before removing it.`,
      );
    // Installed packages can be a hundred thousand files. Stopped halfway, the checkout is broken.
    await GitService.exec(["worktree", "remove", folder], repo, REMOVE_TIMEOUT_MS);
  }

  /** Whether a commit is part of a ref's history. False when this repository doesn't have it. */
  static async containsCommit(repo: string, ref: string, commit: string): Promise<boolean> {
    try {
      await GitService.execRead(["merge-base", "--is-ancestor", commit, ref], repo);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The target branch's commit with a pull request merged on GitHub in it: the local branch once
   * it was pulled, else what GitHub has now. The local branch itself is never moved.
   */
  static async mergedTargetCommit(
    repo: string,
    branch: string,
    mergeCommit?: string,
  ): Promise<string> {
    if (!/^[\p{L}\p{N}_][\p{L}\p{N}_./+#@-]*$/u.test(branch))
      throw new Error("Cannot read the pull request's target branch.");
    const local = `refs/heads/${branch}`;
    const remote = `refs/remotes/origin/${branch}`;
    const read = async (ref: string) =>
      (await GitService.exec(["rev-parse", "--verify", `${ref}^{commit}`], repo)).stdout.trim();
    if (mergeCommit && (await GitService.containsCommit(repo, local, mergeCommit)))
      return read(local);
    if (!mergeCommit || !(await GitService.containsCommit(repo, remote, mergeCommit)))
      await GitService.exec(
        ["fetch", "--no-tags", "origin", `+${local}:${remote}`],
        repo,
        FETCH_TIMEOUT_MS,
      );
    if (mergeCommit && !(await GitService.containsCommit(repo, remote, mergeCommit)))
      throw new Error(`origin/${branch} doesn't have the merged pull request.`);
    return read(remote);
  }

  static async deleteMergedBranch(repo: string, name: string, expected: string): Promise<void> {
    // Deletion must fail if anyone advanced the branch after the last inspection.
    await GitService.exec(["update-ref", "-d", `refs/heads/${name}`, expected], repo);
  }

  /** NUL delimiters keep unusual filenames intact. A rename counts as one change. */
  static async pendingEntries(worktreePath: string, options?: { localFolderOnly: boolean }) {
    const { stdout } = await GitService.execRead(
      [
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
        "--ignore-submodules=none",
        "-z",
        ...(options?.localFolderOnly ? ["--", "."] : []),
      ],
      worktreePath,
      options?.localFolderOnly,
    );
    const entries = stdout.split("\0");
    const paths: Array<{ path: string; status: string; from?: string }> = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      const status = entry.slice(0, 2);
      const from = /[RC]/.test(status) ? entries[++i] : undefined;
      paths.push({ path: entry.slice(3), status, from });
    }
    return paths;
  }

  static async pendingPaths(
    worktreePath: string,
    options?: { localFolderOnly: boolean },
  ): Promise<string[]> {
    return (await GitService.pendingEntries(worktreePath, options)).map((item) => item.path);
  }

  static async isSubfolder(folder: string): Promise<boolean> {
    const { stdout } = await GitService.execRead(["rev-parse", "--show-prefix"], folder, true);
    return Boolean(stdout.trim());
  }

  /**
   * Check for uncommitted changes.
   */
  static async hasUncommittedChanges(worktreePath: string): Promise<boolean> {
    return (await GitService.pendingPaths(worktreePath)).length > 0;
  }

  /**
   * Delete a local branch.
   */
  static async deleteBranch(repoPath: string, branchName: string): Promise<void> {
    await GitService.exec(["branch", "-D", branchName], repoPath);
  }

  /**
   * Push a branch to origin and set upstream tracking.
   */
  static async pushBranch(worktreePath: string, branchName: string, head: string): Promise<void> {
    await GitService.exec(["push", "origin", `${head}:refs/heads/${branchName}`], worktreePath);
  }

  /**
   * Create or reuse a GitHub pull request for a branch.
   */
  static async createPullRequest(
    repoPath: string,
    params: {
      branchName: string;
      baseBranch: string;
      title: string;
      body: string;
    },
  ): Promise<PullRequestResult> {
    const existing = await GitService.findPullRequest(
      repoPath,
      params.branchName,
      params.baseBranch,
    );
    if (existing.success) {
      return existing;
    }

    try {
      const { stdout } = await GitService.execExternal(
        "gh",
        [
          "pr",
          "create",
          "--base",
          params.baseBranch,
          "--head",
          params.branchName,
          "--title",
          params.title,
          "--body",
          params.body,
        ],
        repoPath,
      );
      const createdUrl = stdout
        .trim()
        .split("\n")
        .find((line) => /^https?:\/\//.test(line.trim()))
        ?.trim();
      const created = await GitService.findPullRequest(
        repoPath,
        params.branchName,
        params.baseBranch,
      );
      if (created.success) {
        return created;
      }
      if (createdUrl) {
        return {
          success: true,
          url: createdUrl,
        };
      }
      return {
        success: false,
        error: "Pull request created but could not be resolved afterward",
      };
    } catch (error: Any) {
      return {
        success: false,
        error: error.message || "Failed to create pull request",
      };
    }
  }

  /**
   * Get short status output for display.
   */
  static async getStatus(worktreePath: string): Promise<string> {
    const { stdout } = await GitService.execRead(["status", "--short"], worktreePath);
    return stdout;
  }

  /**
   * Get diff output (staged or unstaged).
   */
  static async getDiff(
    worktreePath: string,
    options?: { staged?: boolean; file?: string },
  ): Promise<string> {
    const args = ["diff", "--no-ext-diff", "--no-textconv"];
    if (options?.staged) args.push("--cached");
    if (options?.file) args.push("--", options.file);
    const { stdout } = await GitService.execRead(args, worktreePath);
    return stdout;
  }

  /** What one file, staged or not, differs from the last commit. */
  static async getDiffFromLastCommit(folder: string, file: string): Promise<string> {
    const { stdout } = await GitService.execRead(
      ["diff", "--relative", "HEAD", "--", `:(literal)${file}`],
      folder,
      true,
    );
    return stdout;
  }

  /**
   * How many lines each of these files, staged or not, gained and lost since the last commit.
   * A binary file has no count. `bases` has the id of each file in that commit.
   */
  static async lineCountsFromLastCommit(folder: string, files: string[]) {
    const counts = new Map<string, { added: number; removed: number }>();
    const bases = new Map<string, string>();
    if (!files.length) return { counts, bases };
    const { stdout } = await GitService.execRead(
      [
        "diff",
        "--relative",
        "--raw",
        "--no-abbrev",
        "--numstat",
        "--no-renames",
        "-z",
        "HEAD",
        "--",
        ...files.map((file) => `:(literal)${file}`),
      ],
      folder,
      true,
    );
    const entries = stdout.split("\0");
    for (let i = 0; i < entries.length; i++) {
      // The raw lines come first, each followed by its path as an entry of its own.
      const raw = /^:\d+ \d+ ([0-9a-f]+) [0-9a-f]+ [A-Z]\d*$/.exec(entries[i]);
      if (raw) {
        const file = entries[++i];
        // A file that is new in the index has no version there, only zeros.
        if (/[^0]/.test(raw[1])) bases.set(file, raw[1]);
        continue;
      }
      const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(entries[i]);
      if (match) counts.set(match[3], { added: Number(match[1]), removed: Number(match[2]) });
    }
    return { counts, bases };
  }

  /** Resolve both values in one local read, without any implicit partial-clone fetches. */
  static async localCheckoutBase(folder: string) {
    const { stdout } = await GitService.execRead(
      ["rev-parse", "--show-toplevel", "--verify", "HEAD^{commit}"],
      folder,
      true,
    );
    const result = /^([\s\S]+)\r?\n([a-f0-9]{40}|[a-f0-9]{64})\s*$/i.exec(stdout);
    if (!result) throw new Error("Missing Git checkout");
    return { repo: result[1].replace(/\r$/, ""), headCommit: result[2] };
  }

  /**
   * Generate a branch name from a task title.
   * e.g., "Fix login bug" -> "cowork/fix-login-bug-a1b2c3"
   */
  static generateBranchName(title: string, prefix: string, taskId: string): string {
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "task";
    const suffix = taskId.slice(0, 6);
    return `${prefix}${slug}-${suffix}`;
  }

  /**
   * Internal helper: execute a git command.
   */
  private static exec(
    args: string[],
    cwd: string,
    timeout?: number,
  ): Promise<{ stdout: string; stderr: string }> {
    return GitService.execExternal("git", args, cwd, `git ${args[0]} failed`, timeout);
  }

  /** Read-only inspections must not execute repository or environment helpers. */
  private static async execRead(
    args: string[],
    cwd: string,
    localOnly = false,
  ): Promise<{ stdout: string; stderr: string }> {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")),
    );
    Object.assign(env, {
      ...(localOnly
        ? { GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1" }
        : {}),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_SYSTEM: os.devNull,
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_PAGER: "cat",
      GIT_TERMINAL_PROMPT: "0",
    });
    if (args[0] === "diff") args = ["diff", "--no-ext-diff", "--no-textconv", ...args.slice(1)];
    const base = [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      `core.hooksPath=${os.devNull}`,
      "-c",
      "core.pager=cat",
    ];
    const run = (command: string[], allowNoMatch = false) =>
      new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        dispatchExternal(() =>
          execFile(
            "git",
            [...base, ...command],
            { cwd, env, maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
            (error, stdout, stderr) => {
              if (error && !(allowNoMatch && error.code === 1 && !stderr))
                reject(new Error(`Read-only git failed: ${stderr || error.message}`));
              else resolve({ stdout, stderr });
            },
          ),
        );
      });
    // Status may hash worktree content through clean/process filters. Disable
    // every configured filter as well as external diff/textconv and fsmonitor.
    const { stdout: keys } = await run(
      [
        "config",
        "--null",
        "--name-only",
        "--get-regexp",
        "^filter\\..*\\.(clean|smudge|process|required)$",
      ],
      true,
    );
    const filters = new Set(
      keys
        .split("\0")
        .filter(Boolean)
        .map((key) => key.replace(/\.(clean|smudge|process|required)$/i, "")),
    );
    const overrides: string[] = [];
    for (const filter of filters)
      // `git -c` splits at the first '='. Such a subsection cannot be
      // overridden with this syntax; do not run a read with its helper active.
      if (filter.includes("=") || /[\r\n]/.test(filter)) {
        throw new Error("Cannot safely disable repository filter configuration");
      }
    for (const filter of filters)
      for (const field of ["clean", "smudge", "process", "required"]) {
        overrides.push("-c", `${filter}.${field}=${field === "required" ? "false" : ""}`);
      }
    return run([...overrides, ...args]);
  }

  private static async findPullRequest(
    repoPath: string,
    branchName: string,
    baseBranch: string,
  ): Promise<PullRequestResult> {
    try {
      const { stdout } = await GitService.execExternal(
        "gh",
        [
          "pr",
          "list",
          "--head",
          branchName,
          "--base",
          baseBranch,
          "--json",
          "number,url",
          "--limit",
          "1",
        ],
        repoPath,
        "gh pr list failed",
      );
      const entries = JSON.parse(stdout) as Array<{ number?: number; url?: string }>;
      const first = entries[0];
      if (first?.url) {
        return {
          success: true,
          url: first.url,
          number: typeof first.number === "number" ? first.number : undefined,
        };
      }
    } catch {
      // Best effort probe only.
    }
    return { success: false, error: "Pull request not found" };
  }

  /** Run git and return its exit code instead of failing on a non-zero one. */
  private static execWithExitCode(
    args: string[],
    cwd: string,
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      dispatchExternal(() =>
        execFile(
          "git",
          args,
          { cwd, maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
          (error, stdout, stderr) => {
            const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
            resolve({ code, stdout: stdout || "", stderr: stderr || "" });
          },
        ),
      );
    });
  }

  private static execExternal(
    command: string,
    args: string[],
    cwd: string,
    errorPrefix?: string,
    timeout = 30_000,
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      dispatchExternal(() =>
        execFile(
          command,
          args,
          { cwd, maxBuffer: 10 * 1024 * 1024, timeout },
          (error, stdout, stderr) => {
            if (error) {
              reject(
                new Error(`${errorPrefix || `${command} failed`}: ${stderr || error.message}`),
              );
            } else {
              resolve({ stdout: stdout || "", stderr: stderr || "" });
            }
          },
        ),
      );
    });
  }
}
