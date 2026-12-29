import { setupIncidentRecovery } from "./incident-recovery";
import type Database from "better-sqlite3";
import { userInfo } from "node:os";
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { triggerLabels, type ConnectorPauseStatus } from "../../shared/connector-pause";
import { IPC_CHANNELS, type ToolAttempt } from "../../shared/types";
import { connectorPauseStore } from "../mcp/connector-pause";
import { MCPSettingsManager } from "../mcp/settings";
import { validateInput } from "../utils/validation";
import { sessionWindowOfSender } from "../windows/session-windows";

const id = z.string().trim().min(1).max(256);
const workspace = z.object({ workspaceId: id }).strict();
const scope = workspace.extend({ serverId: id.optional() });
const pause = scope.extend({ reason: z.enum(["incident", "maintenance", "unexpected_activity"]) });
const resume = scope.extend({ revision: z.number().int().positive().safe() });

export function setupConnectorPauseHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  db?: Database.Database;
  checkRateLimit?: (channel: string) => void;
  attempts?: (taskId: string) => Promise<ToolAttempt[]>;
  findWorkspace: (id: string) => Promise<{ id: string; name: string } | null | undefined>;
}) {
  const trusted = (event: IpcMainInvokeEvent) => {
    const own = sessionWindowOfSender(event);
    if (own) return own;
    const win = deps.getMainWindow();
    if (
      !win ||
      win.isDestroyed() ||
      win.webContents !== event.sender ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Connector pause controls require the main desktop window.");
    return win;
  };
  const lookup = async (event: IpcMainInvokeEvent, workspaceId: string) => {
    trusted(event);
    const target = await deps.findWorkspace(workspaceId);
    if (!target || target.id !== workspaceId) throw new Error("Unknown workspace.");
    trusted(event);
    return target;
  };
  if (deps.db)
    setupIncidentRecovery({ db: deps.db, trusted, lookup, checkRateLimit: deps.checkRateLimit });
  ipcMain.handle(IPC_CHANNELS.INCIDENT_COVERAGE, async (event, input) => {
    trusted(event);
    deps.checkRateLimit?.(IPC_CHANNELS.INCIDENT_COVERAGE);
    const { workspaceId } = validateInput(workspace, input);
    if (workspaceId === "__all__") throw new Error("Select a workspace.");
    await lookup(event, workspaceId);
    const { getIncidentCoverage } = await import("./incident-coverage");
    trusted(event);
    const report = await getIncidentCoverage(workspaceId);
    trusted(event);
    return report;
  });
  const status = async (target: { id: string; name: string }) => ({
    workspaceName: target.name,
    servers: MCPSettingsManager.loadSettings().servers.map(({ id, name }) => ({ id, name })),
    ...(await connectorPauseStore().statusAsync(target.id)),
  });
  ipcMain.handle(IPC_CHANNELS.MCP_CONNECTOR_PAUSE_STATUS, async (event, input) => {
    const { workspaceId } = validateInput(workspace, input);
    const snapshot: ConnectorPauseStatus = await status(await lookup(event, workspaceId));
    // The existing task recovery ledger owns operator decisions. Never infer one from a reply.
    const tasks = new Set(
      snapshot.calls.flatMap((c) =>
        c.state === "unknown" && c.attemptId && c.taskId ? [c.taskId] : [],
      ),
    );
    if (deps.attempts)
      for (const taskId of tasks) {
        const attempts = await deps.attempts(taskId).catch(() => []);
        for (const call of snapshot.calls) {
          if (call.taskId !== taskId || call.state !== "unknown") continue;
          const resolution = attempts.find((a) => a.id === call.attemptId)?.resolution;
          if (resolution === "operator_observed") call.state = "observed";
          if (resolution === "operator_not_applied") call.state = "not_applied";
        }
      }
    trusted(event);
    return snapshot;
  });
  ipcMain.handle(IPC_CHANNELS.MCP_PAUSE_CONNECTOR_WRITES, async (event, input) => {
    const request = validateInput(pause, input);
    const target = await lookup(event, request.workspaceId);
    const servers = MCPSettingsManager.loadSettings().servers;
    if (request.serverId && !servers.some((s) => s.id === request.serverId))
      throw new Error("Unknown connector.");
    await connectorPauseStore().pauseAsync(request, userInfo().username, servers);
    return status(target);
  });
  let confirming = false;
  ipcMain.handle(IPC_CHANNELS.MCP_RESUME_CONNECTOR_WRITES, async (event, input) => {
    const request = validateInput(resume, input);
    const target = await lookup(event, request.workspaceId);
    const current = await status(target);
    const active = current.pauses.find(
      (p) => p.serverId === request.serverId && p.revision === request.revision,
    );
    if (!active) throw new Error("Pause changed. Refresh before resuming.");
    if (confirming) throw new Error("A resume confirmation is already open.");
    const label = request.serverId
      ? (current.servers.find((s) => s.id === request.serverId)?.name ?? request.serverId)
      : "All external writes, including MCP, native integrations, APIs, shell and browser actions";
    confirming = true;
    try {
      const answer = await dialog.showMessageBox(trusted(event), {
        type: "warning",
        message: "Resume external writes?",
        detail: [
          target.name,
          label,
          `Pause #${active.revision} by ${active.actor} (${active.reason})`,
          ...(active.trigger
            ? [
                `Automatic pause · ${triggerLabels[active.trigger.kind]} ${active.trigger.tool} · Call #${active.trigger.member}`,
              ]
            : []),
          "Active agents can send new writes. Check outstanding calls first. Other pauses stay in effect.",
        ].join("\n"),
        buttons: ["Keep paused", "Resume writes"],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      });
      if (answer.response === 1) {
        await lookup(event, request.workspaceId);
        await connectorPauseStore().resumeAsync(request, userInfo().username);
      }
      return status(target);
    } finally {
      confirming = false;
    }
  });
}
