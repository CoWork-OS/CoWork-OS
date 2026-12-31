import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellSessionInfo, Task, Workspace, WorktreeInfo } from "../../../shared/types";
import { resolveTerminalCheckout, visibleTerminalTabs } from "../terminal-checkout";

describe("terminal checkout identity", () => {
  let workspace: Workspace;
  let task: Task;
  let info: WorktreeInfo;
  let root: string;
  let checkoutPath: string;
  const daemon = {
    getTaskById: vi.fn(async (_id: string) => task),
    getEffectiveWorkspaceForTask: vi.fn((_id: string) => ({ ...workspace, path: checkoutPath })),
    getWorktreeManager: () => ({ getWorktreeInfo: async () => info }),
  };
  function git(...args: string[]) {
    execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
  }
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "cowork-tabs-")));
    checkoutPath = join(root, ".cowork-worktrees", "task-a");
    workspace = { id: "ws", path: root, permissions: { read: true, shell: true } } as Workspace;
    task = {
      id: "task-a",
      workspaceId: workspace.id,
      worktreeStatus: "active",
      worktreeBranch: "review/a",
      worktreePath: checkoutPath,
    } as Task;
    info = {
      taskId: task.id,
      workspaceId: workspace.id,
      worktreePath: checkoutPath,
      branchName: "review/a",
      repoPath: root,
      status: "active",
    } as WorktreeInfo;
  });
  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
    vi.clearAllMocks();
  });

  function setupRepo() {
    git("init", "-b", "main");
    git("config", "user.name", "Terminal test");
    git("config", "user.email", "test@example.invalid");
    writeFileSync(join(root, ".gitignore"), ".cowork-worktrees/\n");
    git("add", ".gitignore");
    git("-c", "commit.gpgsign=false", "commit", "-m", "root");
    git("worktree", "add", "-b", "review/a", checkoutPath);
  }

  it("uses the registered worktree for an isolated task, and the base branch for workspace shells", async () => {
    setupRepo();
    mkdirSync(join(checkoutPath, "src"));
    writeFileSync(join(checkoutPath, "src", "test.txt"), "review");
    const scoped = await resolveTerminalCheckout(daemon, workspace, task, {
      includeStatus: true,
      cwd: "src",
    });
    expect(scoped.cwd).toBe(join(checkoutPath, "src"));
    expect(scoped.checkout).toMatchObject({
      kind: "worktree",
      root: checkoutPath,
      taskId: task.id,
      branch: "review/a",
      startingBranch: "review/a",
      changedFiles: 1,
    });
    const base = await resolveTerminalCheckout(daemon, workspace, undefined, {
      includeStatus: true,
    });
    expect(base.cwd).toBe(root);
    expect(base.checkout).toMatchObject({ kind: "workspace", branch: "main", changedFiles: 0 });
    const legacy = { id: "old", cwd: checkoutPath } as ShellSessionInfo;
    const workspaceTab = {
      id: "local",
      checkout: { ...base.checkout, startingBranch: "prior" },
    } as ShellSessionInfo;
    const tabA = { id: "a", cwd: root, checkout: scoped.checkout } as ShellSessionInfo;
    const tabB = {
      id: "b",
      checkout: { ...scoped.checkout, taskId: "task-b" },
    } as ShellSessionInfo;
    const tabs = [legacy, workspaceTab, tabA, tabB];
    expect(visibleTerminalTabs(tabs, scoped.checkout).map((tab) => tab.id)).toEqual(["a"]);
    const baseTabs = visibleTerminalTabs(tabs, base.checkout);
    expect(baseTabs.map((tab) => tab.id)).toEqual(["old", "local"]);
    expect(baseTabs[0].checkout?.startingBranch).toBeUndefined();
    expect(baseTabs[1].checkout).toMatchObject({ branch: "main", startingBranch: "prior" });
    expect(tabA.cwd).toBe(root);
  });

  it("keeps local non-Git directories usable", async () => {
    checkoutPath = root;
    const local = { id: "local", workspaceId: workspace.id } as Task;
    const result = await resolveTerminalCheckout(daemon, workspace, local, { includeStatus: true });
    expect(result.cwd).toBe(root);
    expect(result.checkout).toMatchObject({
      kind: "workspace",
      branch: undefined,
      changedFiles: undefined,
    });
  });

  it("refuses a required, cleaned, unregistered or missing checkout, including a live fallback to main", async () => {
    const required = {
      id: task.id,
      workspaceId: workspace.id,
      agentConfig: { requireWorktree: true },
    } as Task;
    await expect(resolveTerminalCheckout(daemon, workspace, required)).rejects.toThrow(
      "unavailable",
    );
    await expect(
      resolveTerminalCheckout(daemon, workspace, { ...task, worktreeStatus: "cleaned" }),
    ).rejects.toThrow("unavailable");
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow("unavailable");
    setupRepo();
    daemon.getEffectiveWorkspaceForTask.mockReturnValueOnce(workspace);
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow("unavailable");
    git("worktree", "remove", checkoutPath);
    mkdirSync(checkoutPath, { recursive: true });
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow("unavailable");
  });

  it("lets a file be read while the finished run is committed, but opens no shell", async () => {
    setupRepo();
    task.worktreeStatus = "committing";
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow("unavailable");
    const read = await resolveTerminalCheckout(daemon, workspace, task, { whileCommitting: true });
    expect(read.checkout).toMatchObject({ kind: "worktree", root: checkoutPath });
    for (const worktreeStatus of ["cleaned", "merged", "failed"] as const) {
      await expect(
        resolveTerminalCheckout(
          daemon,
          workspace,
          { ...task, worktreeStatus },
          { whileCommitting: true },
        ),
      ).rejects.toThrow("unavailable");
    }
  });

  it("rejects switched branches, cross-workspace tasks and cwd escapes, including symlinks", async () => {
    setupRepo();
    await expect(
      resolveTerminalCheckout(daemon, workspace, { ...task, workspaceId: "wrong" }),
    ).rejects.toThrow("does not belong");
    symlinkSync(root, join(checkoutPath, "base"), "dir");
    for (const cwd of ["../..", root, "base"]) {
      await expect(resolveTerminalCheckout(daemon, workspace, task, { cwd })).rejects.toThrow(
        "within the checkout",
      );
    }
    git("-C", checkoutPath, "switch", "-c", "other");
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow(
      "different branch",
    );
  });

  it("resolves a second opinion from its reviewed task without sharing terminal ownership", async () => {
    setupRepo();
    const opinion = {
      id: "review",
      workspaceId: workspace.id,
      branchFromTaskId: task.id,
      agentConfig: {
        secondOpinion: {
          eventId: "e",
          replyId: "r",
          files: [],
          reviewer: { label: "Reviewer", providerType: "openai", modelKey: "test" },
        },
      },
    } as Task;
    const result = await resolveTerminalCheckout(daemon, workspace, opinion);
    expect(result.checkout).toMatchObject({
      taskId: opinion.id,
      root: checkoutPath,
      branch: "review/a",
    });
  });
});
