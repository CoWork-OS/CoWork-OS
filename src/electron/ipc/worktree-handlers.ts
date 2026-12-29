import { classifyRunOutcome } from "../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../shared/run-outcome-presentation";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { normalizeRecipe, type WorktreeSetupRecipe } from "../../shared/worktree-recipe";
import {
  IPC_CHANNELS,
  type MergeReview,
  type WorktreeStart,
  type WorktreeWorkspaceInfo,
} from "../../shared/types";
import { GitService } from "../git/GitService";
import { buildMergeReview, ReviewPairSession } from "../git/merge-review";
import { repositoryCheckout } from "../git/repository-checkouts";
import { ReviewListBatch } from "../git/worktree-review";
import { z } from "zod";
import { redactSecrets } from "../memory/sensitive-content";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import type { AgentDaemon } from "../agent/daemon";
import { workspaceRepositories } from "./workspace-repositories";
import {
  RepositoryPathSchema,
  validateInput,
  UUIDSchema,
  WorkspaceIdSchema,
  WorktreeSettingsSchema,
} from "../utils/validation";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../utils/rate-limiter";
import { createLogger } from "../utils/logger";

const logger = createLogger("Worktree");
const RevisionSchema = z.string().regex(/^[0-9a-f]{64}$/);
const ActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      taskId: UUIDSchema,
      repository: RepositoryPathSchema.optional(),
      revision: RevisionSchema.optional(),
      action: z.literal("status"),
    })
    .strict(),
  z
    .object({
      taskId: UUIDSchema,
      repository: RepositoryPathSchema.optional(),
      revision: RevisionSchema,
      action: z.literal("checkpoint"),
      commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
    })
    .strict(),
  z
    .object({
      taskId: UUIDSchema,
      repository: RepositoryPathSchema.optional(),
      revision: RevisionSchema,
      action: z.enum(["inspect", "check", "prepare", "update", "remove"]),
    })
    .strict(),
]);

function checkRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetMs = rateLimiter.getResetTime(channel);
    const resetSec = Math.ceil(resetMs / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

/**
 * Register IPC handlers for Git Worktree features.
 */
export function setupWorktreeHandlers(
  agentDaemon: AgentDaemon,
  access: {
    isOwner(event: IpcMainInvokeEvent): boolean;
    authorizeTask(event: IpcMainInvokeEvent, taskId: string): Promise<unknown>;
  },
): void {
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_WORKSPACE_INFO, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_MERGE, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_CLEANUP, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_RESOLVE_BASE_COMMIT, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_REVIEW_ACTION, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_MERGE_REVIEW, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_GET_SETTINGS, RATE_LIMIT_CONFIGS.frequent);
  rateLimiter.configure(IPC_CHANNELS.WORKTREE_SAVE_SETTINGS, RATE_LIMIT_CONFIGS.limited);

  const pairSession = new ReviewPairSession();
  const owner = (event: IpcMainInvokeEvent) => {
    if (!access.isOwner(event))
      throw new Error("Branch review is available only to the project owner.");
  };

  // ============ Worktree Handlers ============

  ipcMain.handle(
    IPC_CHANNELS.WORKTREE_WORKSPACE_INFO,
    async (event, workspaceId: unknown): Promise<WorktreeWorkspaceInfo> => {
      owner(event);
      checkRateLimit(IPC_CHANNELS.WORKTREE_WORKSPACE_INFO);
      const id = validateInput(WorkspaceIdSchema, workspaceId, "workspace ID");
      const workspace = agentDaemon.getWorkspaceById(id);
      if (!workspace) throw new Error("Workspace not found");
      const unavailable = (reason: string): WorktreeWorkspaceInfo => ({
        workspaceId: id,
        available: false,
        reason,
        branches: [],
      });
      if (workspace.isTemp) return unavailable("Choose a Git project folder to use a worktree.");
      if (!workspace.permissions.write) return unavailable("This workspace is read-only.");
      assertWorkspaceFilesystemAccess(workspace, workspace.path, "read", "worktree repository");
      if (!(await GitService.isGitRepo(workspace.path)))
        return { ...(await workspaceRepositories(workspace)), workspaceId: id };
      let headCommit: string;
      try {
        headCommit = await GitService.getHeadCommit(workspace.path);
      } catch {
        return unavailable("Create the repository's first commit before using a worktree.");
      }
      const [currentBranch, branches, dirtyFiles, isSubfolder] = await Promise.all([
        GitService.getCurrentBranch(workspace.path),
        GitService.getLocalBranches(workspace.path),
        GitService.pendingPaths(workspace.path, { localFolderOnly: true })
          .then((paths) => paths.length)
          .catch(() => undefined),
        GitService.isSubfolder(workspace.path).catch(() => undefined),
      ]);
      return {
        workspaceId: id,
        available: true,
        currentBranch,
        branches,
        headCommit,
        dirtyFiles,
        isSubfolder,
      };
    },
  );

  ipcMain.handle(IPC_CHANNELS.WORKTREE_REVIEW_ACTION, async (event, data: unknown) => {
    owner(event);
    checkRateLimit(IPC_CHANNELS.WORKTREE_REVIEW_ACTION);
    const input = validateInput(ActionSchema, data, "worktree review");
    try {
      await access.authorizeTask(event, input.taskId);
      return await agentDaemon.getWorktreeManager().reviewAction(input);
    } catch (error) {
      return {
        success: false,
        message: redactSecrets(error instanceof Error ? error.message : "Review action failed")
          .text,
      };
    }
  });

  type MergeArguments = [taskId: unknown, revision: unknown, repository?: unknown];
  ipcMain.handle(IPC_CHANNELS.WORKTREE_MERGE, async (event, ...args: MergeArguments) => {
    owner(event);
    checkRateLimit(IPC_CHANNELS.WORKTREE_MERGE);
    const [taskId, revision, name] = args;
    const validatedTaskId = validateInput(UUIDSchema, taskId, "task ID");
    const repository = validateInput(RepositoryPathSchema.optional(), name, "repository");
    try {
      await access.authorizeTask(event, validatedTaskId);
      const worktreeManager = agentDaemon.getWorktreeManager();
      const session = await worktreeManager.getWorktreeInfo(validatedTaskId);
      if (session) {
        const info = repositoryCheckout(session, repository);
        const baseRepoPath = info.repoPath || agentDaemon.getWorkspaceById(info.workspaceId)?.path;
        if (!baseRepoPath) {
          throw new Error("Cannot verify the base repository path for this worktree.");
        }
        agentDaemon.assertTaskWorkspaceFilesystemAccess(
          validatedTaskId,
          info.worktreePath,
          "write",
          "worktree merge",
        );
        agentDaemon.assertTaskBaseWorkspaceFilesystemAccess(
          validatedTaskId,
          baseRepoPath,
          "write",
          "git base repository",
        );
      }
      const current = agentDaemon.getTask(validatedTaskId);
      if (!current) return { success: false, error: "Task unavailable. Reopen the build review." };
      const outcome = classifyRunOutcome(current);
      if (!outcome.canAdvance)
        return {
          success: false,
          error: [
            outcome.label,
            describeOutcomeFollowUp(current, outcome),
            "A verified build is required before merging.",
          ]
            .filter(Boolean)
            .join(" · "),
        };
      const expected = validateInput(RevisionSchema, revision, "checked revision");
      return await worktreeManager.mergeToBase(validatedTaskId, expected, repository);
    } catch (error: Any) {
      logger.error(`Merge failed for task ${validatedTaskId}:`, error);
      return { success: false, error: error.message || "Merge failed" };
    }
  });

  // Legacy clients have no reviewed revision. Never delete an unchecked branch from one.
  ipcMain.handle(IPC_CHANNELS.WORKTREE_CLEANUP, async (_, taskId: unknown) => {
    checkRateLimit(IPC_CHANNELS.WORKTREE_CLEANUP);
    validateInput(UUIDSchema, taskId, "task ID");
    return { success: false, error: "Inspect this branch in review before removing its checkout." };
  });

  // Build Compare: resolve the starting branch to one commit, so every variant starts from it.
  ipcMain.handle(
    IPC_CHANNELS.WORKTREE_RESOLVE_BASE_COMMIT,
    async (event, data: unknown): Promise<WorktreeStart> => {
      owner(event);
      checkRateLimit(IPC_CHANNELS.WORKTREE_RESOLVE_BASE_COMMIT);
      const input = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
      const id = validateInput(WorkspaceIdSchema, input.workspaceId, "workspace ID");
      const branch =
        typeof input.branch === "string" && input.branch.trim() && input.branch.length <= 250
          ? input.branch.trim()
          : undefined;
      const workspace = agentDaemon.getWorkspaceById(id);
      if (!workspace) throw new Error("Workspace not found");
      assertWorkspaceFilesystemAccess(workspace, workspace.path, "read", "worktree repository");
      if (!(await GitService.isGitRepo(workspace.path))) {
        const { repositories, reason } = await workspaceRepositories(workspace);
        if (!repositories) throw new Error(reason);
        return { repositories: repositories.map(({ dirtyFiles: _edits, ...start }) => start) };
      }
      const repoPath = await GitService.getRepoRoot(workspace.path);
      if (branch && !(await GitService.getLocalBranches(repoPath)).includes(branch)) {
        throw new Error(`Starting branch "${branch}" is unavailable.`);
      }
      return { commit: await GitService.resolveCommit(repoPath, { branch }) };
    },
  );

  // Worktree changes waiting to merge, grouped by intent, with combined-state checks.
  ipcMain.handle(
    IPC_CHANNELS.WORKTREE_MERGE_REVIEW,
    async (event, workspaceId: unknown, first?: unknown): Promise<MergeReview> => {
      owner(event);
      const initial =
        first === undefined
          ? undefined
          : validateInput(
              z
                .object({ initialTaskId: UUIDSchema.optional(), more: z.boolean().optional() })
                .strict(),
              first,
              "branch overview",
            );
      const batch = new ReviewListBatch();
      const worktreeManager = agentDaemon.getWorktreeManager();
      checkRateLimit(IPC_CHANNELS.WORKTREE_MERGE_REVIEW);
      const id = validateInput(WorkspaceIdSchema, workspaceId, "workspace ID");
      const workspace = agentDaemon.getWorkspaceById(id);
      if (!workspace) throw new Error("Workspace not found");
      assertWorkspaceFilesystemAccess(workspace, workspace.path, "read", "worktree repository");
      return buildMergeReview(
        id,
        {
          listWorktrees: async (workspace) => {
            const rows = await worktreeManager.listForWorkspace(workspace);
            const visible = [];
            for (const row of rows) {
              if (
                row.workspaceId !== workspace ||
                !["creating", "active", "committing", "merging", "conflict"].includes(row.status)
              )
                continue;
              try {
                await access.authorizeTask(event, row.taskId);
                visible.push(row);
              } catch {
                continue;
              }
            }
            return visible;
          },
          getTask: (taskId) => agentDaemon.getTaskById(taskId),
          inspect: (info) => worktreeManager.inspectCandidate(info, batch),
          diffStats: (info, ancestor, head) =>
            GitService.getDiffStats(info.worktreePath, ancestor ?? info.baseBranch, head),
          changedFiles: (info) => GitService.getChangedFiles(info.worktreePath, info.baseBranch),
          mergeConflicts: (repoPath, a, b) => GitService.mergeConflicts(repoPath, a, b),
        },
        initial,
        pairSession,
      );
    },
  );

  ipcMain.handle(IPC_CHANNELS.WORKTREE_GET_SETTINGS, async (event) => {
    owner(event);
    checkRateLimit(IPC_CHANNELS.WORKTREE_GET_SETTINGS);
    return agentDaemon.getWorktreeManager().getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.WORKTREE_SAVE_SETTINGS, async (event, settings: unknown) => {
    owner(event);
    checkRateLimit(IPC_CHANNELS.WORKTREE_SAVE_SETTINGS);
    const validatedSettings = validateInput(WorktreeSettingsSchema, settings, "worktree settings");
    // Setup recipes are kept cleaned: safe relative paths and a one-line command, or dropped.
    const setupRecipes: Record<string, WorktreeSetupRecipe> = {};
    for (const [workspaceId, recipe] of Object.entries(validatedSettings.setupRecipes ?? {})) {
      const cleaned = normalizeRecipe(recipe);
      if (cleaned) setupRecipes[workspaceId] = cleaned;
    }
    agentDaemon.getWorktreeManager().saveSettings({ ...validatedSettings, setupRecipes });
    return { success: true };
  });
}
