import type Database from "better-sqlite3";
import { ipcMain, type BrowserWindow } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import { parseUsageInsightsDateRange } from "../../shared/usageInsightsDates";
import { UUIDSchema, validateInput } from "../utils/validation";
import { getReportingReader } from "../database/async/runtime";
import { USAGE_COMMANDS } from "../database/async/usage-commands";

const request = z
  .object({
    workspaceId: UUIDSchema,
    periodDays: z.number().int().min(1).max(365),
    range: z.unknown().optional(),
  })
  .strict();

export function setupPilotReportHandlers(deps: {
  db: Database.Database;
  getMainWindow: () => BrowserWindow | null;
  findWorkspace: (id: string) => Promise<{ id: string } | undefined | null>;
  checkRateLimit: (channel: string) => void;
}) {
  ipcMain.handle(IPC_CHANNELS.USAGE_PILOT_REPORT, async (event, raw: unknown) => {
    const win = deps.getMainWindow();
    if (
      !win ||
      win.isDestroyed() ||
      win.webContents !== event.sender ||
      win.webContents.mainFrame !== event.senderFrame
    )
      throw new Error("Open the pilot report in the main desktop window.");
    deps.checkRateLimit(IPC_CHANNELS.USAGE_PILOT_REPORT);
    const input = validateInput(request, raw);
    const args = {
      workspaceId: input.workspaceId,
      periodDays: input.periodDays,
      range: parseUsageInsightsDateRange(input.range),
    };
    const target = await deps.findWorkspace(args.workspaceId);
    if (!target || target.id !== args.workspaceId) throw new Error("Unknown workspace.");
    const reader = await getReportingReader();
    return reader
      ? reader.execute("usage.pilotReport", args)
      : USAGE_COMMANDS["usage.pilotReport"].run(deps.db, args);
  });
}
