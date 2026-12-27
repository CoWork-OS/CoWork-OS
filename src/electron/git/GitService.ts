import { dispatchExternal } from "../agent/runtime/external-action";
import { execFile } from "child_process";
import os from "node:os";
import { MergeResult, PullRequestResult } from "../../shared/types";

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
  ): Promise<{ sha: string; filesChanged: number } | null> {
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

    // Get files changed count
    const { stdout: diffStat } = await GitService.execRead(
      ["diff", "--stat", "HEAD~1..HEAD", "--numstat"],
      worktreePath,
    );
    const filesChanged = diffStat
      .trim()
      .split("\n")
      .filter((l) => l.trim()).length;

    return { sha, filesChanged };
  }

  /**
   * Get diff stats (files changed, lines added/removed).
   */
  static async getDiffStats(
    worktreePath: string,
    baseBranch: string,
  ): Promise<{
    filesChanged: number;
    linesAdded: number;
    linesRemoved: number;
    diffOutput: string;
  }> {
    const { stdout } = await GitService.execRead(
      ["diff", "--stat", `${baseBranch}..HEAD`],
      worktreePath,
    );

    const { stdout: numstat } = await GitService.execRead(
      ["diff", "--numstat", `${baseBranch}..HEAD`],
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
  static async getChangedFiles(worktreePath: string, baseBranch: string): Promise<string[]> {
    const { stdout } = await GitService.execRead(
      ["diff", "--name-only", `${baseBranch}..HEAD`],
      worktreePath,
    );
    return stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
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
        `refs/heads/${branchA}`,
        `refs/heads/${branchB}`,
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

  /**
   * Merge branch into base branch. Returns merge result.
   * Operates in the main repo (not the worktree).
   */
  static async mergeToBase(
    repoPath: string,
    branchName: string,
    baseBranch: string,
    commitMessage: string,
  ): Promise<MergeResult> {
    try {
      // Save current branch to restore later
      const currentBranch = await GitService.getCurrentBranch(repoPath);

      // Do not mutate a dirty primary repository state.
      const repoDirty = await GitService.hasUncommittedChanges(repoPath);
      if (repoDirty) {
        return {
          success: false,
          error:
            `Cannot merge into "${baseBranch}" because the repository has uncommitted changes ` +
            `on "${currentBranch}". Commit or stash them first.`,
        };
      }

      // Checkout base branch
      await GitService.exec(["checkout", baseBranch], repoPath);

      try {
        // Merge with no-ff for a clean merge commit
        await GitService.exec(["merge", branchName, "--no-ff", "-m", commitMessage], repoPath);

        // Get merge commit SHA
        const mergeSha = await GitService.getHeadCommit(repoPath);

        // Restore original branch if different
        if (currentBranch !== baseBranch) {
          try {
            await GitService.exec(["checkout", currentBranch], repoPath);
          } catch {
            // Best effort to restore
          }
        }

        return { success: true, mergeSha };
      } catch (error: Any) {
        // Merge failed — likely a conflict
        // Abort the merge
        try {
          await GitService.exec(["merge", "--abort"], repoPath);
        } catch {
          // Merge abort might fail if there's nothing to abort
        }

        // Restore original branch
        try {
          await GitService.exec(["checkout", currentBranch], repoPath);
        } catch {
          // Best effort
        }

        // Try to get conflict file list
        let conflictFiles: string[] = [];
        try {
          const { stdout } = await GitService.execRead(
            ["diff", "--name-only", "--diff-filter=U"],
            repoPath,
          );
          conflictFiles = stdout
            .trim()
            .split("\n")
            .filter((f) => f.trim());
        } catch {
          // Couldn't get conflict files
        }

        return {
          success: false,
          conflictFiles: conflictFiles.length > 0 ? conflictFiles : undefined,
          error: error.message || "Merge conflict detected",
        };
      }
    } catch (error: Any) {
      return {
        success: false,
        error: error.message || "Failed to merge",
      };
    }
  }

  /**
   * Check for uncommitted changes.
   */
  static async hasUncommittedChanges(worktreePath: string): Promise<boolean> {
    const { stdout } = await GitService.execRead(["status", "--porcelain"], worktreePath);
    return stdout.trim().length > 0;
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
  static async pushBranch(worktreePath: string, branchName: string): Promise<void> {
    await GitService.exec(["push", "-u", "origin", branchName], worktreePath);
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
    );
    return stdout;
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
  private static exec(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
    return GitService.execExternal("git", args, cwd, `git ${args[0]} failed`);
  }

  /** Read-only inspections must not execute repository or environment helpers. */
  private static async execRead(
    args: string[],
    cwd: string,
  ): Promise<{ stdout: string; stderr: string }> {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")),
    );
    Object.assign(env, {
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
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      dispatchExternal(() =>
        execFile(
          command,
          args,
          { cwd, maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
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
