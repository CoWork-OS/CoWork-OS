import * as fs from "node:fs/promises";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { AGENT_USAGE_CHANNELS as C } from "../../shared/agent-usage";
import { parseUsageInsightsDateRange } from "../../shared/usageInsightsDates";
import type { AgentUsage } from "../agent-usage/AgentUsage";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";

const ALL_WORKSPACES = "__all__";
const DAY_MS = 24 * 60 * 60 * 1000;

const enableSchema = z.object({ enabled: z.boolean() }).strict();
const readSchema = z
  .object({
    workspaceId: z.union([z.literal(ALL_WORKSPACES), UUIDSchema]),
    periodDays: z.number().int().min(1).max(365),
    range: z.unknown().optional(),
  })
  .strict();

export interface AgentUsageHandlerDeps {
  usage: Pick<AgentUsage, "state" | "enable" | "read">;
  isOwner(event: IpcMainInvokeEvent): boolean;
  workspaceFolder(workspaceId: string): Promise<string | undefined>;
}

/** What someone did in other programs on this computer: only the owner's window may ask. */
export function setupAgentUsageHandlers(deps: AgentUsageHandlerDeps): void {
  function handle(channel: string, perform: (raw: unknown) => unknown) {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(raw);
    });
  }
  handle(C.STATE, () => deps.usage.state());
  handle(C.ENABLE, (raw) =>
    deps.usage.enable(validateInput(enableSchema, raw, "usage outside CoWork OS").enabled),
  );
  handle(C.READ, async (raw) => {
    const input = validateInput(readSchema, raw, "usage period");
    const range = parseUsageInsightsDateRange(input.range);
    const endMs = range?.endMs ?? Date.now();
    const startMs = range?.startMs ?? endMs - input.periodDays * DAY_MS;
    if (input.workspaceId === ALL_WORKSPACES) return deps.usage.read({ startMs, endMs });
    const folder = await deps.workspaceFolder(input.workspaceId);
    if (!folder) throw new Error("Unknown workspace.");
    // The agents write down the real path; the workspace may have been added through a link.
    const real = await fs.realpath(folder).catch(() => folder);
    return deps.usage.read({ startMs, endMs, folders: [...new Set([folder, real])] });
  });
}
