import type { AgentDaemon } from "../agent/daemon";
import { WorktreeReview } from "./worktree-review";
import { WorktreeInfoRepository } from "../database/repository-facades";
import { execFile } from "child_process";
import { createHash } from "crypto";
import { copyRecipeFiles, type RecipeCopyResult } from "./worktree-recipe-files";
import { normalizeRecipe, type WorktreeSetupRecipe } from "../../shared/worktree-recipe";
import * as path from "path";
import * as fs from "fs";
import type Database from "better-sqlite3";
import { GitService } from "./GitService";

import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import {
  WorktreeSettings,
  DEFAULT_WORKTREE_SETTINGS,
  WorktreeInfo,
  WorktreeReviewAction,
  WorktreeReviewResult,
  MergedPullRequest,
  MergeResult,
  PullRequestResult,
  WorktreeRepositoryStart,
} from "../../shared/types";
import type { MergedCheckout } from "../../shared/pull-request-follow-up";
import { leftoversState, nameFiles } from "./checkout-leftovers";
import { createLogger } from "../utils/logger";
import { relativePathEscapes } from "../utils/path-containment";
import { joinNames, splitRepositoryPath } from "../../shared/project-repositories";
import { findProjectRepositories, projectStarts, type ProjectStart } from "./project-repositories";
import {
  copyLooseFiles,
  createRepositoryCheckouts,
  findPullRequestCheckout,
  isRegisteredCheckout,
  looseLeftovers,
  besideNote,
  removeRepositoryCheckouts,
  repositoryCheckout,
  repositoryCheckouts,
  SEVERAL_REPOSITORIES,
} from "./repository-checkouts";

const WORKTREES_DIR = ".cowork-worktrees";
const SETTINGS_KEY = "worktree_settings";
const SECURE_SETTINGS_CATEGORY = "worktree";
const logger = createLogger("WorktreeManager");

/** What an automatic commit did in one checkout. */
export interface CheckoutCommit {
  /** Set when the session works in several repositories. */
  repository?: string;
  /** Null when there was nothing to commit, or it failed. */
  commit: { sha: string; filesChanged: number; paths: string[] } | null;
  error?: Error;
}

/**
 * High-level worktree lifecycle manager.
 * Handles creating, committing, merging, and cleaning up git worktrees per task.
 */
export class WorktreeManager {
  private static instance: WorktreeManager | null = null;
  private worktreeInfoRepo: WorktreeInfoRepository;
  /** Tracks workspaces where .gitignore has already been updated this session. */
  private gitignoreUpdated = new Set<string>();

  private readonly reviewing = new Set<string>();
  /** Checkouts being removed right now. No run may start in one. */
  private readonly closing = new Set<string>();

  constructor(
    private db: Database.Database,
    private readonly host?: AgentDaemon,
  ) {
    this.worktreeInfoRepo = new WorktreeInfoRepository(db);
    WorktreeManager.instance = this;
  }

  static getInstance(): WorktreeManager | null {
    return WorktreeManager.instance;
  }

  /**
   * Load worktree settings from database.
   */
  getSettings(): WorktreeSettings {
    const secureRepo = SecureSettingsRepository.isInitialized()
      ? SecureSettingsRepository.getInstance()
      : null;

    if (secureRepo) {
      const stored = secureRepo.loadWithStatus<WorktreeSettings>(SECURE_SETTINGS_CATEGORY);
      if (stored.status === "success" && stored.data) {
        return { ...DEFAULT_WORKTREE_SETTINGS, ...stored.data };
      }

      if (stored.status === "decryption_failed" || stored.status === "checksum_mismatch") {
        console.warn(
          `[WorktreeManager] Removing corrupted secure settings for ${SECURE_SETTINGS_CATEGORY} and falling back to legacy/default values.`,
        );
        secureRepo.delete(SECURE_SETTINGS_CATEGORY);
      }
    }

    const legacy = this.loadLegacySettings();
    if (legacy) {
      secureRepo?.save(SECURE_SETTINGS_CATEGORY, legacy);
      return legacy;
    }

    return { ...DEFAULT_WORKTREE_SETTINGS };
  }

  /**
   * Save worktree settings to database.
   */
  saveSettings(settings: WorktreeSettings): void {
    if (SecureSettingsRepository.isInitialized()) {
      SecureSettingsRepository.getInstance().save(SECURE_SETTINGS_CATEGORY, settings);
      return;
    }

    try {
      const stmt = this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
      stmt.run(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Best-effort legacy fallback only.
    }
  }

  private loadLegacySettings(): WorktreeSettings | null {
    try {
      const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(SETTINGS_KEY) as
        | { value: string }
        | undefined;
      if (!row?.value) {
        return null;
      }

      return { ...DEFAULT_WORKTREE_SETTINGS, ...JSON.parse(row.value) };
    } catch {
      // Legacy settings table may not exist.
      return null;
    }
  }

  /**
   * Check if worktrees should be used for a given workspace.
   * Returns false if: settings disabled, not a git repo, or workspace is temp.
   */
  async shouldUseWorktree(
    workspacePath: string,
    isTemp?: boolean,
    requireIsolation = false,
    mode?: "local" | "worktree",
  ): Promise<boolean> {
    const settings = this.getSettings();
    const required = requireIsolation || mode === "worktree";
    if (!required && (mode === "local" || !settings.enabled)) return false;
    if (isTemp) return false;

    try {
      if (await GitService.isGitRepo(workspacePath)) return true;
      // A project of several repositories: only when chosen for this session, because its other
      // folders are not in the checkout.
      if (mode !== "worktree") return false;
      return (await findProjectRepositories(workspacePath)).repositories.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Return the infrastructure directory that would be mutated when creating
   * a task worktree. Callers can authorize this path before invoking
   * createForTask, which keeps profile deny rules ahead of .gitignore and
   * worktree-directory writes.
   */
  async getWorktreeStoragePath(workspacePath: string): Promise<string> {
    const repoPath = (await GitService.isGitRepo(workspacePath))
      ? await GitService.getRepoRoot(workspacePath)
      : await fs.promises.realpath(workspacePath);
    return path.join(repoPath, WORKTREES_DIR);
  }

  /** The checkouts a session already has in several repositories. */
  async getRepositoryCheckouts(taskId: string): Promise<WorktreeInfo[] | undefined> {
    const info = await this.worktreeInfoRepo.findByTaskId(taskId);
    return info?.repositories ? repositoryCheckouts(info) : undefined;
  }

  /**
   * Where a new session starts in each repository of a project folder that holds several, for the
   * caller to authorize before `createForTask`. Undefined for an ordinary repository.
   */
  async getProjectStarts(
    workspacePath: string,
    pins?: readonly WorktreeRepositoryStart[],
    allowed?: (folder: string) => boolean,
  ): Promise<ProjectStart[] | undefined> {
    if (await GitService.isGitRepo(workspacePath)) {
      if (pins?.length) throw new Error("This project folder is one repository now. Start again.");
      return undefined;
    }
    const starts = await projectStarts(workspacePath, pins, allowed);
    if (!starts.length) throw new Error("No repository in this folder is ready for a session.");
    return starts;
  }

  /**
   * Create a worktree for a task.
   * The worktree is placed at: <repo-root>/.cowork-worktrees/<taskId-short>/
   * In a project folder with several repositories, that folder holds one worktree for each.
   */
  async createForTask(
    taskId: string,
    taskTitle: string,
    workspaceId: string,
    workspacePath: string,
    startingBranch?: string,
    /** Exact commit to start from (Build Compare pins every variant to one commit). */
    pinnedBaseCommit?: string,
    /** A transfer creates an isolated snapshot, never a copy of local settings or secrets. */
    skipSetupFiles = false,
    /** From `getProjectStarts`, for a project folder with several repositories. */
    starts?: readonly ProjectStart[],
  ): Promise<WorktreeInfo & { recipeCopy?: RecipeCopyResult }> {
    const existing = await this.worktreeInfoRepo.findByTaskId(taskId);
    if (existing?.status === "merged" || existing?.status === "cleaned")
      throw new Error("This checkout is closed. Start a new branch to continue.");
    if (existing) {
      if (existing.workspaceId !== workspaceId) {
        throw new Error("The task's worktree belongs to another workspace.");
      }
      const checkouts = repositoryCheckouts({
        ...existing,
        repoPath: existing.repoPath || workspacePath,
      });
      const registered = await Promise.all(checkouts.map(isRegisteredCheckout));
      if (!registered.length || registered.includes(false)) {
        throw new Error(
          "The task's worktree is unavailable. Restore it before retrying this task.",
        );
      }
      return existing;
    }
    const settings = this.getSettings();
    if (starts)
      return this.createForProject(
        { taskId, workspaceId, workspacePath, skipSetupFiles },
        GitService.generateBranchName(taskTitle, settings.branchPrefix, taskId),
        starts,
      );
    const repoPath = await GitService.getRepoRoot(workspacePath);
    const baseBranch = startingBranch || (await GitService.getCurrentBranch(repoPath));
    if (startingBranch && !(await GitService.getLocalBranches(repoPath)).includes(startingBranch)) {
      throw new Error(
        `Starting branch "${startingBranch}" is unavailable. Select an existing local branch.`,
      );
    }
    const baseCommit = pinnedBaseCommit
      ? await GitService.resolveCommit(repoPath, { commit: pinnedBaseCommit })
      : await GitService.getHeadCommit(repoPath, startingBranch);
    const branchName = GitService.generateBranchName(taskTitle, settings.branchPrefix, taskId);

    // Place worktrees in a subdirectory that's gitignored
    const shortId = taskId.slice(0, 8);
    const worktreeDir = path.join(repoPath, WORKTREES_DIR);
    const worktreePath = path.join(worktreeDir, shortId);

    // Ensure the worktrees directory exists
    if (!fs.existsSync(worktreeDir)) {
      fs.mkdirSync(worktreeDir, { recursive: true });
    }

    // Never delete an existing checkout during task admission: it may hold user work.
    if (fs.existsSync(worktreePath)) {
      throw new Error(
        "The worktree destination already exists. Resolve it before retrying this task.",
      );
    }

    // Ensure .cowork-worktrees is in .gitignore
    await this.ensureGitignore(repoPath, workspacePath);

    // Create the worktree
    await GitService.createWorktree(repoPath, worktreePath, branchName, baseCommit);

    const info: WorktreeInfo = {
      taskId,
      workspaceId,
      repoPath,
      worktreePath,
      branchName,
      baseBranch,
      baseCommit,
      status: "active",
      createdAt: Date.now(),
    };

    await this.worktreeInfoRepo.create(info);

    // The workspace's setup recipe: copy its untracked files (such as `.env`) from the main
    // checkout. Only for a worktree made just now, never one a follow-up reuses.
    const recipe = this.getSetupRecipe(workspaceId);
    let recipeCopy: RecipeCopyResult | undefined;
    if (!skipSetupFiles && recipe?.copyFiles?.length) {
      const ignored = await ignoredPaths(worktreePath, recipe.copyFiles);
      recipeCopy = copyRecipeFiles(repoPath, worktreePath, recipe.copyFiles, (relative) =>
        ignored.has(relative),
      );
    }
    return recipeCopy ? { ...info, recipeCopy } : info;
  }

  /** One worktree per repository of the project folder, all on the session's branch. */
  private async createForProject(
    input: {
      taskId: string;
      workspaceId: string;
      workspacePath: string;
      skipSetupFiles: boolean;
    },
    branchName: string,
    starts: readonly ProjectStart[],
  ): Promise<WorktreeInfo & { recipeCopy?: RecipeCopyResult }> {
    const { taskId, workspaceId, workspacePath } = input;
    const project = await fs.promises.realpath(workspacePath);
    const storage = path.join(project, WORKTREES_DIR);
    const info: WorktreeInfo = {
      taskId,
      workspaceId,
      repoPath: project,
      worktreePath: path.join(storage, taskId.slice(0, 8)),
      branchName,
      baseBranch: "",
      baseCommit: "",
      status: "active",
      createdAt: Date.now(),
      repositories: starts.map(({ path: folder, branch, commit }) => ({
        path: folder,
        baseBranch: branch,
        baseCommit: commit,
      })),
    };
    fs.mkdirSync(storage, { recursive: true });
    // Never delete an existing checkout during task admission: it may hold user work.
    if (fs.existsSync(info.worktreePath))
      throw new Error(
        "The worktree destination already exists. Resolve it before retrying this task.",
      );
    await this.ensureGitignore(project, workspacePath);
    await createRepositoryCheckouts(info);
    await this.worktreeInfoRepo.create(info);
    if (input.skipSetupFiles) return info;

    const repositories = starts.map((start) => start.path);
    await copyLooseFiles(project, info.worktreePath, repositories);
    const recipe = this.getSetupRecipe(workspaceId);
    if (!recipe?.copyFiles?.length) return info;
    // Git in each repository says which of the files it would never commit. Files in none of them
    // can't be committed at all.
    const safe = new Set<string>();
    for (const checkout of repositoryCheckouts(info)) {
      const inside = recipe.copyFiles.flatMap((file) => {
        const found = splitRepositoryPath(file, repositories);
        return found && found.repository === checkout.repository ? [found.path] : [];
      });
      if (!inside.length) continue;
      for (const file of await ignoredPaths(checkout.worktreePath, inside))
        safe.add(`${checkout.repository}/${file}`);
    }
    const recipeCopy = copyRecipeFiles(
      project,
      info.worktreePath,
      recipe.copyFiles,
      (relative) => safe.has(relative) || !splitRepositoryPath(relative, repositories),
    );
    return { ...info, recipeCopy };
  }

  /** The workspace's setup for new task worktrees, cleaned, or null when it has none. */
  getSetupRecipe(workspaceId: string): WorktreeSetupRecipe | null {
    return normalizeRecipe(this.getSettings().setupRecipes?.[workspaceId]);
  }

  /**
   * Auto-commit all changes in a task's worktree.
   * Returns null if no changes to commit.
   */
  async commitTaskChanges(
    taskId: string,
    message?: string,
  ): Promise<{ sha: string; filesChanged: number; paths: string[] } | null> {
    const [saved] = await this.commitCheckouts(taskId, message);
    if (saved?.error) throw saved.error;
    return saved?.commit ?? null;
  }

  /**
   * As `commitTaskChanges`, for every repository the session works in. One that can't be committed
   * keeps its edits and doesn't stop the others.
   */
  async commitCheckouts(taskId: string, message?: string): Promise<CheckoutCommit[]> {
    const info = await this.worktreeInfoRepo.findByTaskId(taskId);
    if (!info) throw new Error(`No worktree found for task ${taskId}`);

    const settings = this.getSettings();
    const commitMessage = message || `${settings.commitMessagePrefix}Task ${taskId.slice(0, 8)}`;
    const results: CheckoutCommit[] = [];
    for (const checkout of repositoryCheckouts(info)) {
      const { repository } = checkout;
      try {
        const commit = await this.reviewer.commitRun(checkout, commitMessage);
        if (commit) await this.recordCommit(taskId, repository, commit.sha, commitMessage);
        results.push({ repository, commit });
      } catch (error) {
        results.push({
          repository,
          commit: null,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      }
    }
    return results;
  }

  private async recordCommit(
    taskId: string,
    repository: string | undefined,
    lastCommitSha: string,
    lastCommitMessage: string,
  ): Promise<void> {
    const saved = { lastCommitSha, lastCommitMessage };
    if (repository) await this.worktreeInfoRepo.updateRepository(taskId, repository, saved);
    else await this.worktreeInfoRepo.update(taskId, saved);
  }

  private get reviewer() {
    if (!this.host) throw new Error("Open this checkout in CoWork OS to verify its revision.");
    return new WorktreeReview(this.host);
  }

  inspectCandidate(info: WorktreeInfo, batch?: import("./worktree-review").ReviewListBatch) {
    return this.reviewer.inspect(info, batch);
  }

  private async exclusive<T>(
    taskId: string,
    operation: (info: WorktreeInfo) => Promise<T>,
  ): Promise<T> {
    if (this.reviewing.has(taskId))
      throw new Error("A review action is already running on this checkout.");
    this.reviewing.add(taskId);
    try {
      const info = await this.getWorktreeInfo(taskId);
      if (!info || !["active", "conflict"].includes(info.status))
        throw new Error("The checkout is no longer available for review. Refresh the comparison.");
      return await operation(info);
    } finally {
      this.reviewing.delete(taskId);
    }
  }

  async reviewAction(input: WorktreeReviewAction): Promise<WorktreeReviewResult> {
    // Inspection is read-only. It must not acquire the writer lock and cause a
    // real user action to be rejected while the panel checks its own freshness.
    if (input.action === "status" || input.action === "inspect" || input.action === "checkpoint") {
      const info = await this.getWorktreeInfo(input.taskId);
      if (!info || !["active", "conflict"].includes(info.status))
        throw new Error("The checkout is no longer available for review. Refresh the comparison.");
      if (input.action === "status" && info.repositories && !input.repository)
        return this.reviewer.overview(info);
      return this.reviewer.act(repositoryCheckout(info, input.repository), input);
    }
    return this.exclusive(input.taskId, async (info) => {
      const checkout = repositoryCheckout(info, input.repository);
      if (info.repositories && input.action === "remove") {
        // The agent needs every repository, so the session's checkouts go together or stay.
        await this.reviewer.requireCurrent(checkout, input.revision);
        await removeRepositoryCheckouts(info);
        await this.worktreeInfoRepo.update(info.taskId, { status: "cleaned" });
        this.host?.markWorktreeClosed(info.taskId, "cleaned");
        return {
          success: true,
          message: `Removed the session's checkouts. Recover the work with git switch ${info.branchName} in each repository.`,
        };
      }
      const result = await this.reviewer.act(checkout, input);
      if (result.success && input.action === "remove") {
        await this.worktreeInfoRepo.update(info.taskId, { status: "cleaned" });
        this.host?.markWorktreeClosed(info.taskId, "cleaned");
      }
      return result;
    });
  }

  /** Promotion only consumes the exact checked commit. The user can prepare dirty paths
   * explicitly in review. Neither this path nor the PR path ever stages a file. */
  async mergeToBase(taskId: string, revision: string, repository?: string): Promise<MergeResult> {
    try {
      if (!revision)
        throw new Error("Open Branch review and verify the current revision before merging.");
      return await this.exclusive(taskId, async (info) => {
        if (info.repositories)
          return this.mergeRepository(info, repositoryCheckout(info, repository), revision);
        const { candidate, repo } = await this.reviewer.requirePassed(info, revision);
        if (candidate.targetBlock) throw new Error(candidate.targetBlock);
        const result = await GitService.mergeToBase(
          repo,
          info.baseBranch,
          candidate.target,
          candidate.head,
        );
        if (!result.success) return result;
        await this.worktreeInfoRepo.update(taskId, {
          status: "merged",
          mergeResult: { ...result, checkedRevision: candidate.history[0] },
        });
        this.host?.markWorktreeClosed(taskId, "merged", result.mergeSha);
        // A post-click edit must survive. Git also checks the checkout at removal time.
        if (this.getSettings().autoCleanOnMerge) {
          try {
            if (
              (await GitService.getCurrentBranch(info.worktreePath)) === info.branchName &&
              (await GitService.getHeadCommit(info.worktreePath)) === candidate.head &&
              !(await GitService.hasUncommittedChanges(info.worktreePath))
            ) {
              await GitService.removeCleanCheckout(repo, info.worktreePath);
              await this.worktreeInfoRepo.update(taskId, { status: "cleaned" });
              this.host?.markWorktreeClosed(taskId, "cleaned");
              await GitService.deleteMergedBranch(repo, info.branchName, candidate.head);
            }
          } catch (error) {
            logger.warn("Left the merged branch or checkout in place.", error);
          }
        }
        return result;
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Could not verify this revision.",
      };
    }
  }

  /** Merges one repository's branch. The session closes once no repository has more to merge. */
  private async mergeRepository(
    session: WorktreeInfo,
    checkout: WorktreeInfo,
    revision: string,
  ): Promise<MergeResult> {
    const { taskId } = session;
    const repository = checkout.repository!;
    const { candidate, repo } = await this.reviewer.requirePassed(checkout, revision);
    if (candidate.targetBlock) throw new Error(candidate.targetBlock);
    const result = await GitService.mergeToBase(
      repo,
      checkout.baseBranch,
      candidate.target,
      candidate.head,
    );
    if (!result.success) return result;
    await this.worktreeInfoRepo.updateRepository(taskId, repository, {
      mergeResult: { ...result, checkedRevision: candidate.history[0] },
      mergedHead: candidate.head,
    });
    const message = `Merged ${repository} ${candidate.head.slice(0, 7)} into its ${checkout.baseBranch} branch.`;
    const updated = (await this.getWorktreeInfo(taskId)) ?? session;
    const [waiting, note] = await Promise.all([
      this.unmergedRepositories(updated),
      besideNote(updated),
    ]);
    const answer = { ...result, ...(note ? { besideNote: note } : {}) };
    if (waiting.length) {
      this.host?.logEvent(taskId, "worktree_repository_merged", {
        repository,
        sha: result.mergeSha,
        message,
      });
      return { ...answer, remaining: waiting };
    }
    await this.worktreeInfoRepo.update(taskId, { status: "merged", mergeResult: result });
    this.host?.markWorktreeClosed(
      taskId,
      "merged",
      result.mergeSha,
      undefined,
      note ? `${message} ${note}` : message,
    );
    if (this.getSettings().autoCleanOnMerge) {
      try {
        const heads = await this.checkoutHeads(updated);
        await removeRepositoryCheckouts(updated);
        await this.worktreeInfoRepo.update(taskId, { status: "cleaned" });
        this.host?.markWorktreeClosed(taskId, "cleaned");
        await this.deleteMergedBranches(updated, heads);
      } catch (error) {
        logger.warn("Left the merged branches or checkouts in place.", error);
      }
    }
    return answer;
  }

  private async checkoutHeads(info: WorktreeInfo): Promise<Map<string, string>> {
    const heads = await Promise.all(
      repositoryCheckouts(info).map(
        async (item) =>
          [item.repository ?? "", await GitService.getHeadCommit(item.worktreePath)] as const,
      ),
    );
    return new Map(heads);
  }

  /** Only branches CoWork made, and only at the commit that was looked at. */
  private async deleteMergedBranches(
    info: WorktreeInfo,
    heads: ReadonlyMap<string, string>,
  ): Promise<void> {
    for (const item of repositoryCheckouts(info)) {
      try {
        await GitService.deleteMergedBranch(
          item.repoPath!,
          item.branchName,
          heads.get(item.repository ?? "")!,
        );
      } catch (error) {
        logger.warn(`Left the merged branch ${item.branchName} in ${item.repository}.`, error);
      }
    }
  }

  /** The repositories with commits or edits that no merge has yet. */
  private async unmergedRepositories(info: WorktreeInfo): Promise<string[]> {
    const states = await Promise.all(
      repositoryCheckouts(info).map(async (item, index) => {
        const head = await GitService.getHeadCommit(item.worktreePath);
        const done =
          !(await GitService.hasUncommittedChanges(item.worktreePath)) &&
          (head === info.repositories![index].mergedHead ||
            (await GitService.containsCommit(
              item.repoPath!,
              `refs/heads/${item.baseBranch}`,
              head,
            )));
        return done ? [] : [item.repository!];
      }),
    );
    return states.flat();
  }

  isClosing(taskId: string): boolean {
    return this.closing.has(taskId);
  }

  /**
   * Removes a session's checkout and its local branch after its pull request was merged on
   * GitHub. Only what the pull request has may go. Anything else keeps the checkout, with the
   * reason, until the person removes exactly what `removal` stands for.
   * Null when there is no open checkout to look at.
   */
  async closeMergedCheckout(
    taskId: string,
    pullRequest: MergedPullRequest,
    options: {
      /** Whether a commit is in the merged pull request. */
      merged(commit: string): Promise<boolean>;
      /** Who needs the checkout now, such as "a terminal is open in it". */
      usedBy(info: WorktreeInfo): Promise<string | undefined>;
      removal?: string;
    },
  ): Promise<MergedCheckout | null> {
    const kept = (reason: string, more: Partial<MergedCheckout> = {}): MergedCheckout => ({
      state: "kept",
      text: `Checkout kept: ${reason}.`,
      ...more,
    });
    const found = await this.getWorktreeInfo(taskId);
    if (!found || !["active", "conflict"].includes(found.status)) return null;
    if (this.reviewing.has(taskId)) return kept("Branch review is using it", { busy: true });
    this.closing.add(taskId);
    try {
      return await this.exclusive(taskId, async (info) => {
        if (info.repositories) return this.closeMergedRepository(info, pullRequest, options, kept);
        const repo = await this.resolveRepoPath(info);
        // Inside a folder that is no longer a checkout, Git would answer for the project instead.
        const root = await fs.promises.realpath(info.worktreePath).catch(() => null);
        const linked = root
          ? (await GitService.listWorktrees(repo)).find((item) => path.resolve(item.path) === root)
          : undefined;
        if (!root || !linked) return null;
        const user = await options.usedBy(info);
        if (user) return kept(user, { busy: true });
        // Another branch here may mean that this one is checked out in the project folder.
        if (linked.branch !== info.branchName)
          return kept(`it isn't on its own branch ${info.branchName}`);
        const { head } = linked;
        if (!(await options.merged(head)))
          return kept("its last commit isn't in the merged pull request");
        const pending = await GitService.pendingPaths(root);
        if (pending.length)
          return kept(
            `${nameFiles(pending)} ${pending.length === 1 ? "isn't" : "aren't"} committed`,
          );
        const left = await GitService.checkoutLeftovers(repo, root);
        if (left.length || !this.getSettings().autoCleanOnMerge) {
          const names = `${nameFiles(left)} ${left.length === 1 ? "exists" : "exist"} only there`;
          const state = await leftoversState(root, left);
          if (!state) return kept(`${names}, with too many files to check`);
          const removal = createHash("sha256")
            .update(JSON.stringify([root, head, left, state]))
            .digest("hex");
          if (options.removal !== removal)
            return left.length
              ? kept(names, { removal })
              : { state: "kept", text: "The checkout is no longer needed.", removal };
        }
        // Asked again: the checks above take a moment, and the person may have come back to it.
        const cameBack = await options.usedBy(info);
        if (cameBack) return kept(cameBack, { busy: true });
        await GitService.removeCleanCheckout(repo, info.worktreePath, left);
        const mergeResult: MergeResult = { success: false, pullRequest };
        await this.worktreeInfoRepo.update(taskId, { status: "cleaned", mergeResult });
        this.host?.markWorktreeClosed(taskId, "cleaned", undefined, pullRequest.number);
        try {
          // Only the branch CoWork made, and only without commits the pull request lacks.
          const tip = await GitService.getHeadCommit(repo, info.branchName);
          if (tip === head || (await GitService.containsCommit(repo, head, tip)))
            await GitService.deleteMergedBranch(repo, info.branchName, tip);
        } catch (error) {
          logger.warn(`Left the merged branch ${info.branchName} in place.`, error);
        }
        return this.closedCheckout({ ...info, status: "cleaned", mergeResult }, pullRequest.url);
      });
    } finally {
      this.closing.delete(taskId);
    }
  }

  /** `closeMergedCheckout` for one repository of several: all checkouts go once all are merged. */
  private async closeMergedRepository(
    info: WorktreeInfo,
    pullRequest: MergedPullRequest,
    options: {
      merged(commit: string): Promise<boolean>;
      usedBy(info: WorktreeInfo): Promise<string | undefined>;
      removal?: string;
    },
    kept: (reason: string, more?: Partial<MergedCheckout>) => MergedCheckout,
  ): Promise<MergedCheckout | null> {
    const checkout = await findPullRequestCheckout(info, pullRequest.url);
    if (!checkout) return null;
    const repository = checkout.repository!;
    if (!(await isRegisteredCheckout(checkout)))
      return kept(`${repository} isn't on its own branch ${info.branchName}`);
    const head = await GitService.getHeadCommit(checkout.worktreePath);
    if (!(await options.merged(head)))
      return kept(`the last commit in ${repository} isn't in the merged pull request`);
    await this.worktreeInfoRepo.updateRepository(info.taskId, repository, {
      mergeResult: { success: false, pullRequest },
      mergedHead: head,
    });
    const current = (await this.getWorktreeInfo(info.taskId)) ?? info;
    const waiting = await this.unmergedRepositories(current);
    if (waiting.length)
      return kept(`${joinNames(waiting)} still ${waiting.length === 1 ? "has" : "have"} changes`);
    const user = await options.usedBy(current);
    if (user) return kept(user, { busy: true });

    const heads = await this.checkoutHeads(current);
    const accepted: Record<string, string[]> = { "": await looseLeftovers(current) };
    const state: unknown[] = [await leftoversState(current.worktreePath, accepted[""])];
    for (const item of repositoryCheckouts(current)) {
      const left = await GitService.checkoutLeftovers(item.repoPath!, item.worktreePath);
      accepted[item.repository!] = left;
      state.push(await leftoversState(item.worktreePath, left));
    }
    const left = Object.entries(accepted).flatMap(([name, files]) =>
      files.map((file) => (name ? `${name}/${file}` : file)),
    );
    if (left.length || !this.getSettings().autoCleanOnMerge) {
      const names = `${nameFiles(left)} ${left.length === 1 ? "exists" : "exist"} only there`;
      if (state.includes(null)) return kept(`${names}, with too many files to check`);
      const removal = createHash("sha256")
        .update(JSON.stringify([current.worktreePath, [...heads], left, state]))
        .digest("hex");
      if (options.removal !== removal)
        return left.length
          ? kept(names, { removal })
          : { state: "kept", text: "The checkouts are no longer needed.", removal };
    }
    const cameBack = await options.usedBy(current);
    if (cameBack) return kept(cameBack, { busy: true });
    await removeRepositoryCheckouts(current, accepted);
    const mergeResult: MergeResult = { success: false, pullRequest };
    await this.worktreeInfoRepo.update(info.taskId, { status: "cleaned", mergeResult });
    this.host?.markWorktreeClosed(info.taskId, "cleaned", undefined, pullRequest.number);
    await this.deleteMergedBranches(current, heads);
    return this.closedRepositories({ ...current, status: "cleaned", mergeResult });
  }

  private async closedRepositories(info: WorktreeInfo): Promise<MergedCheckout> {
    const behind: string[] = [];
    let last: MergedPullRequest | undefined;
    for (const item of repositoryCheckouts(info)) {
      const merged = item.mergeResult?.pullRequest;
      if (!merged) continue;
      last = merged;
      if (
        !merged.mergeSha ||
        !(await GitService.containsCommit(item.repoPath!, "HEAD", merged.mergeSha))
      )
        behind.push(`${merged.baseBranch} in ${item.repository}`);
    }
    // From here on the session's files are the project's.
    if (!behind.length && this.host?.getTask(info.taskId)?.worktreeStatus === "cleaned")
      this.host.markWorktreeClosed(info.taskId, "merged", last?.mergeSha, last?.number);
    return {
      state: "removed",
      text: behind.length
        ? `This session's checkouts were removed. Pull ${joinNames(behind)} to get the merged files in your project folder.`
        : "This session's checkouts were removed. The merged files are in your project folder.",
    };
  }

  /** What to say about a checkout removed after this pull request was merged on GitHub. */
  async closedCheckout(info: WorktreeInfo, url: string): Promise<MergedCheckout | null> {
    if (info.repositories) {
      const known = info.repositories.some(
        (item) => item.mergeResult?.pullRequest?.url.toLowerCase() === url.toLowerCase(),
      );
      return info.status === "cleaned" && known ? this.closedRepositories(info) : null;
    }
    const merged = info.mergeResult?.pullRequest;
    if (info.status !== "cleaned" || merged?.url.toLowerCase() !== url.toLowerCase()) return null;
    const repo = await this.resolveRepoPath(info);
    const pulled =
      !!merged.mergeSha && (await GitService.containsCommit(repo, "HEAD", merged.mergeSha));
    // From here on the session's files are the project's.
    if (pulled && this.host?.getTask(info.taskId)?.worktreeStatus === "cleaned")
      this.host.markWorktreeClosed(info.taskId, "merged", merged.mergeSha, merged.number);
    return {
      state: "removed",
      text: pulled
        ? "This session's checkout was removed. The merged files are in your project folder."
        : `This session's checkout was removed. Pull ${merged.baseBranch} to get the merged files in your project folder.`,
    };
  }

  async openPullRequest(
    taskId: string,
    options: { title: string; body: string; revision?: string },
  ): Promise<PullRequestResult> {
    try {
      return await this.exclusive(taskId, async (info) => {
        if (info.repositories) throw new Error(SEVERAL_REPOSITORIES);
        if (!options.revision)
          throw new Error("Recheck this candidate before opening the pull request.");
        const { candidate } = await this.reviewer.requirePassed(info, options.revision);
        await GitService.pushBranch(info.worktreePath, info.branchName, candidate.head);
        await this.reviewer.requirePassed(info, options.revision);
        return GitService.createPullRequest(info.worktreePath, {
          branchName: info.branchName,
          baseBranch: info.baseBranch,
          title: options.title,
          body: options.body,
        });
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to open pull request",
      };
    }
  }

  /**
   * Clean up a worktree (remove directory and optionally delete branch).
   */
  async cleanup(taskId: string, deleteBranch?: boolean): Promise<void> {
    const info = await this.worktreeInfoRepo.findByTaskId(taskId);
    if (!info) return;

    await this.cleanupWorktreeResources(info, deleteBranch);
    await this.worktreeInfoRepo.update(taskId, { status: "cleaned" });
  }

  /** Cleanup a committed task deletion using metadata captured before its row was removed. */
  async cleanupDeletedWorktree(info: WorktreeInfo, deleteBranch?: boolean): Promise<void> {
    await this.cleanupWorktreeResources(info, deleteBranch);
  }

  private async cleanupWorktreeResources(
    info: WorktreeInfo,
    deleteBranch?: boolean,
  ): Promise<void> {
    const taskId = info.taskId;
    if (info.repositories) {
      for (const checkout of repositoryCheckouts(info))
        await this.cleanupWorktreeResources(checkout, deleteBranch);
      await fs.promises.rm(info.worktreePath, { recursive: true, force: true }).catch((error) => {
        logger.error(`Failed to remove the session folder of ${taskId}:`, error);
      });
      return;
    }

    const repoPath = await this.resolveRepoPath(info);

    // Remove the worktree
    try {
      await GitService.removeWorktree(repoPath, info.worktreePath);
    } catch (error) {
      console.error(`[WorktreeManager] Failed to remove worktree for ${taskId}:`, error);
    }

    // Remove the directory if it still exists
    try {
      if (fs.existsSync(info.worktreePath)) {
        fs.rmSync(info.worktreePath, { recursive: true, force: true });
      }
    } catch (error) {
      console.error(`[WorktreeManager] Failed to remove worktree dir for ${taskId}:`, error);
    }

    // Optionally delete the branch
    if (deleteBranch) {
      try {
        await GitService.deleteBranch(repoPath, info.branchName);
      } catch (error) {
        console.error(`[WorktreeManager] Failed to delete branch ${info.branchName}:`, error);
      }
    }
  }

  /**
   * Get worktree info for a task.
   */
  async getWorktreeInfo(taskId: string): Promise<WorktreeInfo | undefined> {
    return this.worktreeInfoRepo.findByTaskId(taskId);
  }

  /**
   * List all worktrees for a workspace.
   */
  async listForWorkspace(workspaceId: string): Promise<WorktreeInfo[]> {
    return this.worktreeInfoRepo.findByWorkspaceId(workspaceId);
  }

  /**
   * Get diff stats between worktree branch and base.
   */
  async getDiffStats(taskId: string) {
    const info = await this.worktreeInfoRepo.findByTaskId(taskId);
    if (!info || info.repositories) return null;

    try {
      return await GitService.getDiffStats(info.worktreePath, info.baseBranch);
    } catch {
      return null;
    }
  }

  /**
   * Get full diff output for a task's worktree.
   */
  async getFullDiff(taskId: string): Promise<string | null> {
    const info = await this.worktreeInfoRepo.findByTaskId(taskId);
    if (!info || info.repositories) return null;

    try {
      return await GitService.getFullDiff(info.worktreePath, info.baseBranch);
    } catch {
      return null;
    }
  }

  /**
   * Exclude local worktrees without changing the project's files.
   * Uses a session-level cache to avoid redundant file I/O, and writes the
   * full file content atomically to prevent partial writes from concurrent calls.
   */
  private async ensureGitignore(repoPath: string, workspacePath: string): Promise<void> {
    if (this.gitignoreUpdated.has(repoPath)) return;

    const relativeToWorkspace = path.relative(
      fs.realpathSync.native(workspacePath),
      fs.realpathSync.native(repoPath),
    );
    if (relativePathEscapes(relativeToWorkspace)) {
      logger.warn(
        `Skipping .gitignore update outside workspace boundary: repo=${repoPath} workspace=${workspacePath}`,
      );
      return;
    }

    // Keep CoWork infrastructure out of Git without editing a user's tracked .gitignore.
    const storage = path.join(repoPath, WORKTREES_DIR);
    if (fs.lstatSync(storage).isSymbolicLink())
      throw new Error("The checkout storage folder must be a directory in this project.");
    const gitignorePath = path.join(storage, ".gitignore");
    try {
      if (!fs.existsSync(gitignorePath)) {
        fs.writeFileSync(gitignorePath, "# Local CoWork OS checkout storage\n*\n", {
          encoding: "utf-8",
          flag: "wx",
        });
      }
      this.gitignoreUpdated.add(repoPath);
    } catch (error) {
      logger.error("Failed to update .gitignore:", error);
    }
  }

  /**
   * Resolve the repository root for a worktree.
   * Prefers persisted repo metadata, then falls back to git discovery.
   */
  private async resolveRepoPath(info: WorktreeInfo): Promise<string> {
    if (info.repoPath?.trim()) {
      return info.repoPath;
    }

    try {
      const repoPath = await GitService.getRepoRoot(info.worktreePath);
      await this.worktreeInfoRepo.update(info.taskId, { repoPath });
      return repoPath;
    } catch {
      // Backward-compatible fallback for older records.
      return path.resolve(info.worktreePath, "..", "..");
    }
  }
}

/**
 * The paths git ignores in a checkout (`git check-ignore`), so copied files such as `.env` are
 * never picked up by an automatic commit. None when git can't say.
 */
function ignoredPaths(checkout: string, paths: readonly string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["check-ignore", "--", ...paths],
      { cwd: checkout, timeout: 10_000, maxBuffer: 1024 * 1024 },
      (_error, stdout) => {
        resolve(
          new Set(
            String(stdout || "")
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
          ),
        );
      },
    );
  });
}
