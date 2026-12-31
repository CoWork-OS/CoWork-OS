import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS, type Workspace } from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";

type Handler = (...args: unknown[]) => unknown;
const { handlers, git, access } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  git: {
    isGitRepo: vi.fn(),
    getHeadCommit: vi.fn(),
    getCurrentBranch: vi.fn(),
    getLocalBranches: vi.fn(),
    pendingPaths: vi.fn(),
    isSubfolder: vi.fn(),
  },
  access: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
}));
vi.mock("../../git/GitService", () => ({ GitService: git }));
vi.mock("../../security/access-profile-paths", () => ({ assertWorkspaceFilesystemAccess: access }));
vi.mock("../../utils/rate-limiter", () => ({
  rateLimiter: { configure: vi.fn(), check: () => true },
  RATE_LIMIT_CONFIGS: { standard: {}, limited: {}, frequent: {}, expensive: {} },
}));
import { setupWorktreeHandlers } from "../worktree-handlers";

describe("Build worktree workspace inspection", () => {
  const owner = { isOwner: () => true, authorizeTask: async () => undefined };
  let workspace: Workspace;
  const readInfo = () => handlers.get(IPC_CHANNELS.WORKTREE_WORKSPACE_INFO)!(null, workspace.id);
  beforeEach(() => {
    handlers.clear();
    vi.resetAllMocks();
    workspace = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Project",
      path: "/project",
      createdAt: 1,
      permissions: { read: true, write: true, execute: true },
    };
    git.isGitRepo.mockResolvedValue(true);
    git.getHeadCommit.mockResolvedValue("abc123");
    git.getCurrentBranch.mockResolvedValue("main");
    git.getLocalBranches.mockResolvedValue(["main", "feature/base"]);
    git.pendingPaths.mockResolvedValue(["notes.md"]);
    git.isSubfolder.mockResolvedValue(true);
    setupWorktreeHandlers(
      {
        getWorktreeManager: () => ({}),
        getWorkspaceById: (id: string) => (id === workspace.id ? workspace : undefined),
      } as unknown as AgentDaemon,
      owner,
    );
  });
  it.each(stoppedRunCases)(
    "rechecks $label on the host before a merge",
    async ({ snapshot, kind, label }) => {
      const mergeToBase = vi.fn().mockResolvedValue({ success: true });
      const taskId = workspace.id;
      setupWorktreeHandlers(
        {
          getWorktreeManager: () => ({
            getWorktreeInfo: async () => ({
              workspaceId: workspace.id,
              repoPath: workspace.path,
              worktreePath: "/fixture",
            }),
            mergeToBase,
          }),
          getTask: (id: string) => ({ id, ...snapshot }),
          assertTaskWorkspaceFilesystemAccess: vi.fn(),
          assertTaskBaseWorkspaceFilesystemAccess: vi.fn(),
        } as unknown as AgentDaemon,
        owner,
      );
      const result = await handlers.get(IPC_CHANNELS.WORKTREE_MERGE)!(null, taskId, "f".repeat(64));
      expect(mergeToBase).toHaveBeenCalledTimes(kind === "verified" ? 1 : 0);
      if (kind !== "verified")
        expect(result).toMatchObject({ success: false, error: expect.stringContaining(label) });
    },
  );

  it("merges only the named repository of a session in several, after checking its folder", async () => {
    const mergeToBase = vi.fn().mockResolvedValue({ success: true, remaining: ["shop-web"] });
    const session = vi.fn();
    const base = vi.fn();
    setupWorktreeHandlers(
      {
        getWorktreeManager: () => ({
          getWorktreeInfo: async () => ({
            workspaceId: workspace.id,
            repoPath: "/project",
            worktreePath: "/project/.cowork-worktrees/s",
            repositories: ["shop-api", "shop-web"].map((path) => ({ path, baseBranch: "main" })),
          }),
          mergeToBase,
        }),
        getTask: (id: string) => ({ id, status: "completed", terminalStatus: "ok" }),
        assertTaskWorkspaceFilesystemAccess: session,
        assertTaskBaseWorkspaceFilesystemAccess: base,
      } as unknown as AgentDaemon,
      owner,
    );
    const merge = (...args: unknown[]) =>
      handlers.get(IPC_CHANNELS.WORKTREE_MERGE)!(null, workspace.id, "f".repeat(64), ...args);
    await expect(merge("shop-api")).resolves.toMatchObject({ remaining: ["shop-web"] });
    expect(mergeToBase).toHaveBeenCalledWith(workspace.id, "f".repeat(64), "shop-api");
    expect(session.mock.calls.flat()).toContain("/project/.cowork-worktrees/s/shop-api");
    expect(base.mock.calls.flat()).toContain("/project/shop-api");
    mergeToBase.mockClear();
    await expect(merge()).resolves.toMatchObject({ success: false });
    await expect(merge("elsewhere")).resolves.toMatchObject({ success: false });
    for (const name of ["../shop-api", "/shop-api", ".git", "a/b/c", 7])
      await expect(merge(name)).rejects.toThrow();
    expect(mergeToBase).not.toHaveBeenCalled();
  });

  it("keeps other sessions out of a workspace comparison", async () => {
    setupWorktreeHandlers({} as AgentDaemon, { ...owner, isOwner: () => false });
    await expect(
      handlers.get(IPC_CHANNELS.WORKTREE_MERGE_REVIEW)!(null, workspace.id),
    ).rejects.toThrow("project owner");
    await expect(
      handlers.get(IPC_CHANNELS.WORKTREE_REVIEW_ACTION)!(null, { taskId: workspace.id }),
    ).rejects.toThrow("project owner");
  });
  it("returns starting branches only after authorizing workspace reads", async () => {
    await expect(readInfo()).resolves.toEqual({
      workspaceId: workspace.id,
      available: true,
      currentBranch: "main",
      dirtyFiles: 1,
      isSubfolder: true,
      headCommit: "abc123",
      branches: ["main", "feature/base"],
    });
    expect(access).toHaveBeenCalledWith(workspace, workspace.path, "read", "worktree repository");
    expect(git.pendingPaths).toHaveBeenCalledWith(workspace.path, { localFolderOnly: true });
  });
  it("explains temporary and read-only folders without inspecting Git", async () => {
    workspace.isTemp = true;
    await expect(readInfo()).resolves.toMatchObject({
      available: false,
      branches: [],
      reason: expect.stringContaining("Git project"),
    });
    workspace.isTemp = false;
    workspace.permissions.write = false;
    await expect(readInfo()).resolves.toMatchObject({
      available: false,
      reason: expect.stringContaining("read-only"),
    });
    expect(git.isGitRepo).not.toHaveBeenCalled();
  });
  it("explains non-repositories and repositories without commits", async () => {
    git.isGitRepo.mockResolvedValue(false);
    await expect(readInfo()).resolves.toMatchObject({
      available: false,
      reason: "Worktrees require a Git repository.",
    });
    git.isGitRepo.mockResolvedValue(true);
    git.getHeadCommit.mockRejectedValue(new Error("No HEAD"));
    await expect(readInfo()).resolves.toMatchObject({
      available: false,
      reason: expect.stringContaining("first commit"),
    });
    expect(git.getLocalBranches).not.toHaveBeenCalled();
  });
  it("does not inspect Git when filesystem access is denied", async () => {
    access.mockImplementation(() => {
      throw new Error("Access denied");
    });
    await expect(readInfo()).rejects.toThrow("Access denied");
    expect(git.isGitRepo).not.toHaveBeenCalled();
  });
});
