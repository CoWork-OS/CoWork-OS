/**
 * Morning prep on Today: read its settings, and turn it on or off or move its time. Turning
 * it on starts background model runs, so only the app's own window may ask.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import type { TodayPrepService } from "../today/TodayPrepService";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const SettingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
      .optional(),
  })
  .strict();

export interface TodayPrepIpcDeps {
  prep: Pick<TodayPrepService, "getSettings" | "setSettings">;
  checkRateLimit?: (channel: string) => void;
  /** Throws unless the call comes from the main app window. */
  assertTrustedSender?: (event: IpcMainInvokeEvent) => void;
}

const CHANNELS = [
  IPC_CHANNELS.TODAY_PREP_GET_SETTINGS,
  IPC_CHANNELS.TODAY_PREP_SET_SETTINGS,
] as const;

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

type Handler = (...args: unknown[]) => Promise<unknown>;

/** The handlers by channel, independent of Electron (tests call them directly). */
export function createTodayPrepIpcHandlers(deps: TodayPrepIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;
  return {
    [IPC_CHANNELS.TODAY_PREP_GET_SETTINGS]: async (raw) => {
      limit(IPC_CHANNELS.TODAY_PREP_GET_SETTINGS);
      if (raw !== undefined) throw new Error("Reading prep settings takes no arguments");
      return deps.prep.getSettings();
    },
    [IPC_CHANNELS.TODAY_PREP_SET_SETTINGS]: async (raw) => {
      limit(IPC_CHANNELS.TODAY_PREP_SET_SETTINGS);
      const patch = validateInput(SettingsPatchSchema, raw, "prep settings");
      const saved = deps.prep.setSettings(patch);
      return saved ? { ok: true, settings: saved } : { ok: false };
    },
  };
}

export function setupTodayPrepHandlers(deps: TodayPrepIpcDeps): void {
  for (const channel of CHANNELS) {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.limited);
  }
  const handlers = createTodayPrepIpcHandlers(deps);
  for (const [channel, handle] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame.parent !== null) {
        throw new Error("Morning prep settings are only available to the app window");
      }
      deps.assertTrustedSender?.(event);
      return handle(raw);
    });
  }
}
