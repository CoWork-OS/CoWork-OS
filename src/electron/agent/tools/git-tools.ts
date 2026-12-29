import path from "node:path";
import { joinNames, splitRepositoryPath } from "../../../shared/project-repositories";
import { dispatchExternal } from "../runtime/external-action";
import { Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { GitService } from "../../git/GitService";
import { commitOutputs } from "../../git/commit-outputs";
import { listRepositoryFolders } from "../../git/project-repositories";
import { repositoryCheckout } from "../../git/repository-checkouts";
import { LLMTool } from "../llm/types";

const MAX_DIFF = 50_000;
const NOT_A_REPOSITORY = "This workspace is not a git repository.";
const REPOSITORY_PARAMETER = {
  type: "string",
  description:
    'Only when the workspace folder holds several repositories: the repository\'s folder, such as "shop-api".',
};

interface Repository {
  /** Empty when the workspace itself is the repository. */
  name: string;
  folder: string;
}

/**
 * Git tools that agents can use for version control operations.
 * git_status and git_diff are always available in git repos.
 * git_commit and git_merge_to_base require an active worktree.
 */
export class GitTools {
  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {}

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  /**
   * The workspace's own repository, or the ones its folder holds. Empty when there are none.
   * Throws for a name that isn't one of them.
   */
  private async repositories(name: unknown, operation: "read" | "write"): Promise<Repository[]> {
    this.daemon.assertTaskWorkspaceFilesystemAccess(
      this.taskId,
      this.workspace.path,
      operation,
      operation === "write" ? "git worktree" : "git workspace",
    );
    if (await GitService.isGitRepo(this.workspace.path))
      return [{ name: "", folder: this.workspace.path }];
    const wanted = typeof name === "string" ? name.trim().replace(/\/+$/, "") : "";
    const found = listRepositoryFolders(this.workspace.path);
    if (wanted && !found.includes(wanted))
      throw new Error(
        found.length
          ? `No repository "${wanted}" in this workspace. Choose ${joinNames(found)}.`
          : NOT_A_REPOSITORY,
      );
    const open: Repository[] = [];
    for (const item of wanted ? [wanted] : found) {
      const folder = path.join(this.workspace.path, item);
      try {
        this.daemon.assertTaskWorkspaceFilesystemAccess(
          this.taskId,
          folder,
          operation,
          "git repository",
        );
        open.push({ name: item, folder });
      } catch (error) {
        // Asked for by name it's an error; among all of them it's simply not this session's.
        if (wanted) throw error;
      }
    }
    return open;
  }

  /**
   * Get git status of the working directory.
   */
  async gitStatus(input: { repository?: string } = {}): Promise<string> {
    const repositories = await this.repositories(input?.repository, "read");
    if (!repositories.length) return NOT_A_REPOSITORY;
    const parts: string[] = [];
    for (const { name, folder } of repositories) {
      const status = await GitService.getStatus(folder);
      const clean = !status.trim();
      if (!name && clean) return "Working tree clean — no changes.";
      const branch = await GitService.getCurrentBranch(folder);
      const text = clean
        ? `On branch: ${branch}\nWorking tree clean — no changes.`
        : `On branch: ${branch}\n\n${status}`;
      parts.push(name ? `## ${name}\n${text}` : text);
    }
    return parts.join("\n\n");
  }

  /**
   * Get diff of changes.
   */
  async gitDiff(input: { staged?: boolean; file?: string; repository?: string }): Promise<string> {
    let repositories = await this.repositories(input.repository, "read");
    if (!repositories.length) return NOT_A_REPOSITORY;
    let { file } = input;
    if (file && repositories[0].name) {
      // The file tools name files from the workspace folder; Git needs the path in the repository.
      const names = repositories.map((item) => item.name);
      const relative = path.isAbsolute(file) ? path.relative(this.workspace.path, file) : file;
      const found = splitRepositoryPath(relative.split(path.sep).join("/"), names);
      if (found) {
        repositories = repositories.filter((item) => item.name === found.repository);
        file = found.path || ".";
      } else if (!input.repository) {
        return `This file is in none of the workspace's repositories: ${joinNames(names)}.`;
      }
    }
    if (file) {
      this.daemon.assertTaskWorkspaceFilesystemAccess(
        this.taskId,
        repositories[0].name ? path.resolve(repositories[0].folder, file) : file,
        "read",
        "git diff path",
      );
    }
    const parts: string[] = [];
    for (const { name, folder } of repositories) {
      const diff = await GitService.getDiff(folder, { staged: input.staged, file });
      if (diff.trim()) parts.push(name ? `## ${name}\n${diff}` : diff);
    }
    if (!parts.length) {
      return input.staged ? "No staged changes." : "No unstaged changes.";
    }
    // Truncate very large diffs
    const diff = parts.join("\n");
    if (diff.length > MAX_DIFF) {
      return diff.slice(0, MAX_DIFF) + "\n\n... (diff truncated, too large to display)";
    }
    return diff;
  }

  /**
   * Commit current changes. Only available in worktree-isolated tasks.
   */
  async gitCommit(input: {
    message: string;
    add_all?: boolean;
    repository?: string;
  }): Promise<string> {
    const task = await this.daemon.getTaskById(this.taskId);
    if (!task?.worktreeBranch) {
      return "git_commit requires an active worktree. Enable worktree isolation in Settings > Git to use this tool.";
    }

    const repositories = await this.repositories(input.repository, "write");
    if (!repositories.length) return NOT_A_REPOSITORY;

    const addAll = input.add_all !== false; // default true
    const lines: string[] = [];
    let failed: unknown;
    for (const { name, folder } of repositories) {
      let result: Awaited<ReturnType<typeof GitService.commitAll>>;
      try {
        result = await dispatchExternal(() =>
          GitService.commitAll(folder, input.message, { addAll }),
        );
      } catch (error) {
        // One repository's hook can refuse. The others are still worth committing.
        if (!name) throw error;
        failed ??= error;
        lines.push(`${name}: not committed. ${error instanceof Error ? error.message : error}`);
        continue;
      }
      if (!result) continue;
      const paths = name ? result.paths.map((file) => `${name}/${file}`) : result.paths;
      this.daemon.logEvent(this.taskId, "worktree_committed", {
        ...(name ? { repository: name } : {}),
        sha: result.sha,
        filesChanged: result.filesChanged,
        committedPaths: commitOutputs(this.daemon, this.taskId, this.workspace.path, paths),
        message: `Committed ${result.filesChanged} file(s)${name ? ` in ${name}` : ""}: ${input.message} (${result.sha.slice(0, 7)})`,
      });
      const sha = result.sha.slice(0, 7);
      lines.push(
        name
          ? `${name}: committed ${sha}, files changed: ${result.filesChanged}`
          : `Committed successfully.\nSHA: ${sha}\nFiles changed: ${result.filesChanged}\nMessage: ${input.message}`,
      );
    }
    if (failed && lines.every((line) => line.includes(": not committed."))) throw failed;
    if (!lines.length) {
      return addAll
        ? "Nothing to commit — working tree clean."
        : "Nothing to commit — no staged changes.";
    }
    return lines.join("\n");
  }

  /**
   * Request merge of worktree branch back to base branch.
   */
  async gitMergeToBase(input: { repository?: string } = {}): Promise<string> {
    const task = await this.daemon.getTaskById(this.taskId);
    if (!task?.worktreeBranch) {
      return "git_merge_to_base requires an active worktree. This tool is only available for tasks running in worktree isolation mode.";
    }

    const worktreeManager = this.daemon.getWorktreeManager();
    const session = await worktreeManager.getWorktreeInfo(this.taskId);
    if (!session) {
      return "No worktree info found for this task.";
    }
    const repository = input?.repository?.trim().replace(/\/+$/, "") || undefined;
    if (session.repositories && !repository) {
      return `Name the repository to merge: ${joinNames(session.repositories.map((item) => item.path))}.`;
    }
    const info = repositoryCheckout(session, session.repositories ? repository : undefined);
    const baseRepoPath = info.repoPath || this.daemon.getWorkspaceById(info.workspaceId)?.path;
    if (!baseRepoPath) {
      throw new Error("Cannot verify the base repository path for this worktree.");
    }

    this.daemon.assertTaskWorkspaceFilesystemAccess(
      this.taskId,
      info.worktreePath,
      "write",
      "git worktree",
    );
    this.daemon.assertTaskBaseWorkspaceFilesystemAccess(
      this.taskId,
      baseRepoPath,
      "write",
      "git base repository",
    );

    const { candidate } = await worktreeManager.inspectCandidate(info);
    if (candidate.state !== "passed" || candidate.targetBlock)
      return (
        "Merge paused. " +
        (candidate.targetBlock ?? candidate.reason) +
        " Open Branch review to inspect the commit and check it."
      );
    this.daemon.logEvent(this.taskId, "worktree_merge_start", {
      branch: info.branchName,
      baseBranch: info.baseBranch,
      message: `Merging "${info.branchName}" into "${info.baseBranch}"...`,
    });

    const result = await dispatchExternal(() =>
      worktreeManager.mergeToBase(this.taskId, candidate.revision, info.repository),
    );

    if (result.success) {
      return `Merge successful!\nMerge commit: ${result.mergeSha?.slice(0, 7)}\nBranch "${info.branchName}" merged into "${info.baseBranch}".${result.besideNote ? `\n${result.besideNote}` : ""}`;
    } else {
      this.daemon.logEvent(this.taskId, "worktree_conflict", {
        conflictFiles: result.conflictFiles,
        error: result.error,
        message: `Merge conflict: ${result.error}`,
      });
      let msg = `Merge failed: ${result.error}`;
      if (result.conflictFiles && result.conflictFiles.length > 0) {
        msg += `\nConflicting files:\n${result.conflictFiles.map((f) => `  - ${f}`).join("\n")}`;
      }
      return msg;
    }
  }

  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "git_status",
        description:
          "Show the current git status of the workspace (changed files, staged files, branch info). Use this to understand what files have been modified before committing. In a folder that holds several repositories it shows all of them.",
        input_schema: {
          type: "object" as const,
          properties: { repository: REPOSITORY_PARAMETER },
        },
      },
      {
        name: "git_diff",
        description:
          "Show the diff of changes in the workspace. Can show unstaged changes, staged changes, or changes to a specific file. Useful for reviewing what has changed.",
        input_schema: {
          type: "object" as const,
          properties: {
            staged: {
              type: "boolean",
              description: "Show only staged changes. Default: false (shows unstaged changes).",
            },
            file: {
              type: "string",
              description: "Path to a specific file to diff. If omitted, shows all changes.",
            },
            repository: REPOSITORY_PARAMETER,
          },
        },
      },
      {
        name: "git_commit",
        description:
          "Commit changes in the workspace. Only available when working in an isolated worktree branch. Stages all changes and commits with the given message. In a folder that holds several repositories it commits in every one with changes, unless you name one.",
        input_schema: {
          type: "object" as const,
          properties: {
            message: {
              type: "string",
              description: "Commit message describing the changes.",
            },
            add_all: {
              type: "boolean",
              description: "Stage all changes before committing. Default: true.",
            },
            repository: REPOSITORY_PARAMETER,
          },
          required: ["message"],
        },
      },
      {
        name: "git_merge_to_base",
        description:
          "Fast-forward the local base to the exact commit verified in Branch review. Requires an isolated worktree with a current passing check. If review is pending, leave the branch ready for the user.",
        input_schema: {
          type: "object" as const,
          properties: { repository: REPOSITORY_PARAMETER },
        },
      },
    ];
  }
}
