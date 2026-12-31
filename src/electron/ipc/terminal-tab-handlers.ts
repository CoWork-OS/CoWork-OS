import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { IPC_CHANNELS, type ShellSessionInfo, type TerminalTabRunResult } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { canonicalizeAccessPath } from "../security/access-profile-paths";
import {
  matchesTerminalCheckout,
  resolveTerminalCheckout,
  terminalOwner,
  visibleTerminalTabs,
} from "../terminal/terminal-checkout";
import { normalizeTerminalAttachInput } from "../terminal/terminal-input-policy";
import { assertTerminalShellAllowed } from "../terminal/terminal-shell-policy";
import { TerminalPtyManager } from "../terminal/TerminalPtyManager";
import { UUIDSchema, validateInput, WorkspaceIdSchema } from "../utils/validation";

const scopeSchema = z.object({ workspaceId: WorkspaceIdSchema, taskId: UUIDSchema.optional() });
const tabSchema = scopeSchema.extend({ tabId: z.string().min(1).max(256) });
const cwdSchema = z.string().max(4096).optional();
const createSchema = scopeSchema.extend({ cwd: cwdSchema, title: z.string().max(512).optional() });
const runSchema = tabSchema.extend({
  taskId: UUIDSchema,
  command: z
    .string()
    .min(1)
    .refine((value) => Boolean(value.trim())),
  cwd: cwdSchema,
  timeoutMs: z.number().int().positive().optional(),
});
const writeSchema = tabSchema.extend({ input: z.string() });
const resizeSchema = tabSchema.extend({
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
});

type Deps = {
  agentDaemon: AgentDaemon;
  authorizeTask: (
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ) => Promise<unknown>;
  approveTerminalCommand: (params: {
    agentDaemon: AgentDaemon;
    taskId: string;
    command: string;
    cwd: string;
    timeoutMs: number;
  }) => Promise<void>;
};

const wrongCheckout =
  "This terminal belongs to a different checkout. Select its task or open a new tab.";

export function setupTerminalTabHandlers({
  agentDaemon,
  authorizeTask,
  approveTerminalCommand,
}: Deps) {
  async function context(
    event: IpcMainInvokeEvent,
    data: z.infer<typeof scopeSchema>,
    action: "list" | "shell" | "close",
  ) {
    const workspace = agentDaemon.getWorkspaceById(data.workspaceId);
    if (!workspace) throw new Error("Workspace not found.");
    const task = data.taskId ? await agentDaemon.getTaskById(data.taskId) : undefined;
    if (data.taskId) {
      if (!task || task.workspaceId !== workspace.id) {
        throw new Error("Terminal task does not belong to the selected workspace.");
      }
      await authorizeTask(event, task.id, action === "list" ? "view" : "manage");
    }
    if (action === "shell") assertTerminalShellAllowed(workspace, task);
    return { workspace, task, manager: TerminalPtyManager.getInstance() };
  }

  async function existing(
    event: IpcMainInvokeEvent,
    data: z.infer<typeof tabSchema>,
    closing = false,
  ) {
    const ctx = await context(event, data, closing ? "close" : "shell");
    const { workspace, task, manager } = ctx;
    const tab = manager.listTabs(workspace.id).find((candidate) => candidate.id === data.tabId);
    if (!tab) throw new Error("Terminal tab not found for workspace.");
    // Do not run git for every keystroke. Recheck task ownership and policy on each
    // request, then verify the checkout on attach, spawn and command execution.
    if (closing && tab.checkout?.kind === "worktree") {
      // Let the owner close a retained process even after a worktree was removed.
      if (tab.checkout.taskId !== task?.id) throw new Error(wrongCheckout);
    } else {
      const owner = await terminalOwner(agentDaemon, workspace, task);
      const expectedPath = owner?.worktreePath ?? workspace.path;
      const origin = tab.checkout;
      if (
        origin &&
        origin.root !== expectedPath &&
        origin.root !== canonicalizeAccessPath(expectedPath)
      ) {
        throw new Error(wrongCheckout);
      }
      if (
        owner
          ? origin?.kind !== "worktree" ||
            origin.taskId !== task?.id ||
            origin.startingBranch !== owner.worktreeBranch
          : origin?.kind === "worktree"
      ) {
        throw new Error(wrongCheckout);
      }
    }
    return { ...ctx, tab };
  }

  ipcMain.handle(IPC_CHANNELS.TERMINAL_TAB_LIST, async (event, raw: unknown) => {
    const data = validateInput(scopeSchema, raw, "terminal tabs");
    const { workspace, task, manager } = await context(event, data, "list");
    const { checkout } = await resolveTerminalCheckout(agentDaemon, workspace, task, {
      includeStatus: true,
    });
    return visibleTerminalTabs(manager.listTabs(workspace.id), checkout);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_TAB_CREATE, async (event, raw: unknown) => {
    const data = validateInput(createSchema, raw, "new terminal tab");
    const { workspace, task, manager } = await context(event, data, "shell");
    const { checkout, cwd } = await resolveTerminalCheckout(agentDaemon, workspace, task, {
      cwd: data.cwd,
      includeStatus: true,
    });
    return manager.createTab({
      workspaceId: workspace.id,
      workspacePath: checkout.root,
      checkout,
      cwd,
      title: data.title,
    });
  });

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_TAB_RUN,
    async (event, raw: unknown): Promise<TerminalTabRunResult> => {
      const data = validateInput(runSchema, raw, "terminal command");
      const { taskId, command, timeoutMs = 60 * 60 * 1000 } = data;
      const check = async () => {
        const { workspace, task, manager, tab } = await existing(event, data);
        const { checkout, cwd } = await resolveTerminalCheckout(agentDaemon, workspace, task, {
          cwd: data.cwd || tab.cwd,
        });
        // PTY commands execute in the shell's directory. Never approve a different one.
        if (!matchesTerminalCheckout(tab, checkout) || tab.cwd !== cwd)
          throw new Error(wrongCheckout);
        return { cwd, manager, branch: checkout.branch };
      };
      const before = await check();
      await approveTerminalCommand({ agentDaemon, taskId, command, cwd: before.cwd, timeoutMs });
      const { manager, cwd, branch } = await check();
      if (before.cwd !== cwd || before.branch !== branch) throw new Error(wrongCheckout);
      agentDaemon.logEvent(taskId, "tool_call", {
        tool: "run_command",
        command,
        cwd,
        source: "terminal_tab",
      });
      const tab = manager.runCommandInTab(data.tabId, command);
      agentDaemon.logEvent(taskId, "tool_result", {
        tool: "run_command",
        success: true,
        exitCode: null,
        source: "terminal_tab",
      });
      return { tab, success: true, stdout: "", stderr: "", exitCode: null };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_TAB_WRITE,
    async (event, raw: unknown): Promise<ShellSessionInfo> => {
      const data = validateInput(writeSchema, raw, "terminal input");
      const { workspace, task, manager, tab } = await existing(event, data);
      const input = normalizeTerminalAttachInput(data.input);
      const key = `webContents:${event.sender.id}`;
      const respawning = !manager.hasLiveProcess(tab.id);
      if (!input || respawning) {
        const { checkout } = await resolveTerminalCheckout(agentDaemon, workspace, task, {
          cwd: respawning ? tab.cwd : undefined,
        });
        if (!matchesTerminalCheckout(tab, checkout)) throw new Error(wrongCheckout);
      }
      // A remounted xterm needs the bounded output replay, even in the same window.
      if (!input) manager.detachTerminalTabOutput(tab.id, key);
      manager.attachTerminalTabOutput(tab.id, key, (outputEvent) => {
        if (event.sender.isDestroyed()) {
          manager.detachTerminalTabOutput(tab.id, key);
          return;
        }
        event.sender.send(IPC_CHANNELS.TERMINAL_TAB_OUTPUT, {
          tabId: tab.id,
          workspaceId: workspace.id,
          stream: outputEvent.stream,
          output: outputEvent.output,
          cwd: outputEvent.cwd,
          status: outputEvent.status,
          timestamp: Date.now(),
        });
      });
      return input ? manager.writeToTab(tab.id, input) : tab;
    },
  );

  ipcMain.handle(IPC_CHANNELS.TERMINAL_TAB_RESIZE, async (event, raw: unknown) => {
    const data = validateInput(resizeSchema, raw, "terminal size");
    const { manager, tab } = await existing(event, data);
    return manager.resizeTab(tab.id, data.cols, data.rows);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_TAB_STOP, async (event, raw: unknown) => {
    const data = validateInput(tabSchema, raw, "stop terminal");
    const { manager, tab } = await existing(event, data, true);
    return manager.stopTab(tab.id);
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_TAB_CLOSE, async (event, raw: unknown) => {
    const data = validateInput(tabSchema, raw, "close terminal");
    const { manager, tab } = await existing(event, data, true);
    return manager.closeTab(tab.id);
  });
}
