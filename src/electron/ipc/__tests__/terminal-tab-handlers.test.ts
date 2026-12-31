import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as pty from "node-pty";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IPC_CHANNELS,
  type ShellSessionInfo,
  type Task,
  type Workspace,
} from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";
import { TerminalPtyManager } from "../../terminal/TerminalPtyManager";
import { setupTerminalTabHandlers } from "../terminal-tab-handlers";

const { handlers, shellPolicy, git } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  shellPolicy: vi.fn(),
  git: {
    listWorktrees: vi.fn(),
    getRepoRoot: vi.fn(),
    getCurrentBranch: vi.fn(),
    getStatus: vi.fn(),
  },
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, raw: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("node-pty", () => ({ spawn: vi.fn() }));
vi.mock("../../terminal/terminal-shell-policy", () => ({
  assertTerminalShellAllowed: shellPolicy,
}));
vi.mock("../../git/GitService", () => ({ GitService: git }));

describe("desktop PTY handlers", () => {
  const workspaceId = randomUUID();
  const ids = [randomUUID(), randomUUID()];
  const event = { sender: { id: 1, send: vi.fn(), isDestroyed: () => false } };
  const approveTerminalCommand = vi.fn(async () => {});
  const authorizeTask = vi.fn(async () => {});
  const emitters: ((input: string) => void)[] = [];
  let root: string;
  let workspace: Workspace;
  let tasks: Task[];
  let manager: TerminalPtyManager;
  const invoke = <T = unknown>(channel: string, data: object) =>
    handlers.get(channel)!(event, { workspaceId, ...data }) as Promise<T>;
  const create = (taskId?: string) =>
    invoke<ShellSessionInfo>(IPC_CHANNELS.TERMINAL_TAB_CREATE, { taskId });
  const list = (taskId?: string) =>
    invoke<ShellSessionInfo[]>(IPC_CHANNELS.TERMINAL_TAB_LIST, { taskId });

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "cowork-tabs-ipc-")));
    workspace = {
      id: workspaceId,
      path: root,
      permissions: { read: true, shell: true },
    } as Workspace;
    tasks = ids.map((id, i) => {
      const worktreePath = join(root, ".cowork-worktrees", id.slice(0, 8));
      mkdirSync(worktreePath, { recursive: true });
      return {
        id,
        workspaceId,
        worktreeStatus: "active",
        worktreePath,
        worktreeBranch: "review/" + i,
      } as Task;
    });
    git.listWorktrees.mockResolvedValue(
      tasks.map((t) => ({ path: t.worktreePath, branch: t.worktreeBranch })),
    );
    git.getRepoRoot.mockImplementation(async (dir: string) => dir);
    git.getCurrentBranch.mockResolvedValue("main");
    git.getStatus.mockResolvedValue("");
    manager = new TerminalPtyManager();
    vi.spyOn(TerminalPtyManager, "getInstance").mockReturnValue(manager);
    vi.mocked(pty.spawn).mockImplementation(
      () =>
        ({
          onData: (fn: (input: string) => void) => emitters.push(fn),
          onExit: vi.fn(),
          write: vi.fn(),
          resize: vi.fn(),
          kill: vi.fn(),
        }) as unknown as pty.IPty,
    );
    const getTask = (id: string) => tasks.find((t) => t.id === id);
    const agentDaemon = {
      getWorkspaceById: (id: string) => (id === workspaceId ? workspace : undefined),
      getTaskById: async (id: string) => getTask(id),
      getEffectiveWorkspaceForTask: (id: string) => ({
        ...workspace,
        path: getTask(id)?.worktreePath ?? root,
      }),
      getWorktreeManager: () => ({
        getWorktreeInfo: async (id: string) => ({
          taskId: id,
          workspaceId,
          worktreePath: getTask(id)?.worktreePath,
          status: "active",
          branchName: getTask(id)?.worktreeBranch,
        }),
      }),
      logEvent: vi.fn(),
    } as unknown as AgentDaemon;
    setupTerminalTabHandlers({ agentDaemon, authorizeTask, approveTerminalCommand });
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    emitters.length = 0;
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("creates and retains separate base and task shells, preserving older tabs", async () => {
    const legacy = manager.createTab({ workspaceId, workspacePath: root });
    const base = await create(),
      first = await create(ids[0]),
      second = await create(ids[1]);
    expect(pty.spawn).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ cwd: tasks[1].worktreePath }),
    );
    expect(first.cwd).toBe(tasks[0].worktreePath);
    expect((await list(ids[1])).map((t) => t.id)).toEqual([second.id]);
    expect((await list()).map((t) => t.id)).toEqual([legacy.id, base.id]);
    expect((await list(ids[0])).map((t) => t.id)).toEqual([first.id]);
    expect(authorizeTask).toHaveBeenCalledWith(event, ids[0], "manage");
    expect(shellPolicy).toHaveBeenCalledWith(workspace, tasks[0]);
    expect(pty.spawn).toHaveBeenCalledTimes(4);
  });

  it("rejects foreign tab input, resize, run, stop and close before acting on the shell", async () => {
    const first = await create(ids[0]);
    for (const channel of [
      IPC_CHANNELS.TERMINAL_TAB_WRITE,
      IPC_CHANNELS.TERMINAL_TAB_RESIZE,
      IPC_CHANNELS.TERMINAL_TAB_STOP,
      IPC_CHANNELS.TERMINAL_TAB_CLOSE,
      IPC_CHANNELS.TERMINAL_TAB_RUN,
    ]) {
      await expect(
        invoke(channel, {
          taskId: ids[1],
          tabId: first.id,
          input: "a",
          cols: 100,
          rows: 30,
          command: "pwd",
        }),
      ).rejects.toThrow("different checkout");
    }
    await expect(
      invoke(IPC_CHANNELS.TERMINAL_TAB_WRITE, { tabId: first.id, input: "" }),
    ).rejects.toThrow("different checkout");
    await expect(
      invoke(IPC_CHANNELS.TERMINAL_TAB_CREATE, { taskId: ids[0], cwd: root }),
    ).rejects.toThrow("within the checkout");
    await expect(list(randomUUID())).rejects.toThrow("does not belong");
    expect(approveTerminalCommand).not.toHaveBeenCalled();
    expect(manager.listTabs(workspaceId)).toHaveLength(1);
  });

  it("replays the original shell on reattach and keeps ordinary input off the Git path", async () => {
    const tab = await create(ids[0]);
    const attach = (input = "") =>
      invoke(IPC_CHANNELS.TERMINAL_TAB_WRITE, { taskId: ids[0], tabId: tab.id, input });
    await attach();
    emitters[0]("retained output");
    event.sender.send.mockClear();
    await attach();
    await Promise.resolve();
    expect(event.sender.send).toHaveBeenCalledWith(
      IPC_CHANNELS.TERMINAL_TAB_OUTPUT,
      expect.objectContaining({ output: "retained output" }),
    );
    git.listWorktrees.mockClear();
    await attach("a");
    expect(git.listWorktrees).not.toHaveBeenCalled();
    expect(pty.spawn).toHaveBeenCalledTimes(1);
  });

  it("rechecks the checkout after approval and allows closing a stale tab", async () => {
    const tab = await create(ids[0]);
    const data = { taskId: ids[0], tabId: tab.id };
    approveTerminalCommand.mockImplementationOnce(async () => {
      tasks[0].worktreeStatus = "cleaned";
    });
    await expect(
      invoke(IPC_CHANNELS.TERMINAL_TAB_RUN, { ...data, command: "pwd" }),
    ).rejects.toThrow("unavailable");
    expect(approveTerminalCommand).toHaveBeenCalledWith(expect.objectContaining({ cwd: tab.cwd }));
    await expect(invoke(IPC_CHANNELS.TERMINAL_TAB_WRITE, { ...data, input: "x" })).rejects.toThrow(
      "unavailable",
    );
    await invoke(IPC_CHANNELS.TERMINAL_TAB_CLOSE, data);
    expect(manager.listTabs(workspaceId)).toHaveLength(0);
  });

  it("does not create a shell on malformed input, denied access, permission revocation or a stale branch", async () => {
    await expect(invoke(IPC_CHANNELS.TERMINAL_TAB_CREATE, { taskId: "invalid" })).rejects.toThrow();
    authorizeTask.mockRejectedValueOnce(new Error("not a member"));
    await expect(create(ids[0])).rejects.toThrow("not a member");
    shellPolicy.mockImplementationOnce(() => {
      throw new Error("no shell");
    });
    await expect(create(ids[0])).rejects.toThrow("no shell");
    git.listWorktrees.mockResolvedValueOnce([]);
    await expect(create(ids[0])).rejects.toThrow("unavailable");
    expect(pty.spawn).not.toHaveBeenCalled();
  });
});
