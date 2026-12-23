/**
 * IPC for Settings > Voice > Live session: read and save its settings, set or clear the
 * TypeSafe key (write-only), read what a session needs, list the model choices, and start,
 * stop or read a session.
 *
 * Only the main app window's top frame may call these. Every input is validated with zod;
 * start, stop, save and the key are rate limited. Starting a session lets a model act in an
 * app, so nothing here accepts a target, a task id or free text for the session: the session
 * takes the app in front, and the pill's buttons answer its prompts.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type { LiveSessionSettingsView, LiveSessionStatus } from "../../shared/live-session";
import { LIVE_ACCELERATOR_MAX_LENGTH } from "../../shared/live-session-accelerator";
import type {
  LiveReadinessResult,
  LiveSessionActionResult,
  LiveSessionOptions,
  LiveSessionSettingsPatch,
  LiveSessionSettingsResult,
  LiveShortcutStatus,
} from "../../shared/live-session-ipc";
import { IPC_CHANNELS } from "../../shared/types";
import type { LiveSessionHost } from "../live-session/host";
import {
  LIVE_DECIDER_IDS,
  LIVE_MODEL_ID_PATTERN,
  LIVE_REALTIME_PROVIDER_IDS,
  LIVE_VOICE_PATTERN,
  TYPESAFE_KEY_MAX,
} from "../live-session/settings/live-session-settings-manager";
import { createLogger } from "../utils/logger";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const logger = createLogger("LiveSessionIPC");

export const LIVE_SESSION_UNAVAILABLE = "Live session isn't available in this build.";

const ModelIdSchema = z.union([z.literal(""), z.string().trim().regex(LIVE_MODEL_ID_PATTERN)]);
const VoiceSchema = z.union([z.literal(""), z.string().trim().regex(LIVE_VOICE_PATTERN)]);
const ModelRefSchema = z
  .object({
    providerType: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/),
    modelKey: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
  })
  .strict();

const SettingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    shortcut: z.string().max(LIVE_ACCELERATOR_MAX_LENGTH).optional(),
    realtime: z
      .object({
        provider: z.enum(LIVE_REALTIME_PROVIDER_IDS),
        model: ModelIdSchema.optional(),
        voice: VoiceSchema.optional(),
        pipelineModel: ModelRefSchema.optional(),
      })
      .strict()
      .optional(),
    decider: z
      .object({
        id: z.enum(LIVE_DECIDER_IDS),
        model: ModelIdSchema.optional(),
        jevRoute: z.enum(["typesafe", "openrouter"]).optional(),
        structuredModel: ModelRefSchema.optional(),
      })
      .strict()
      .optional(),
    ignoreSpeechNotForCoWork: z.boolean().optional(),
    spokenReplies: z.boolean().optional(),
    askToUseMouse: z.boolean().optional(),
    // Any finite number: the settings manager clamps each to LIVE_SESSION_LIMITS.
    idleTimeoutSec: z.number().finite().optional(),
    sessionCapUsd: z.number().finite().optional(),
    sessionMinutesCap: z.number().finite().optional(),
    lifetimeCapUsd: z.number().finite().optional(),
    liveIdleMs: z.number().finite().optional(),
  })
  .strict();

const TypesafeKeySchema = z
  .object({
    apiKey: z
      .string()
      .min(1)
      .max(TYPESAFE_KEY_MAX + 16),
  })
  .strict();

export interface LiveSessionSettingsStore {
  getView(): LiveSessionSettingsView;
  saveSettings(patch: LiveSessionSettingsPatch): LiveSessionSettingsView;
  setTypesafeApiKey(value: string): LiveSessionSettingsView;
  clearTypesafeApiKey(): LiveSessionSettingsView;
}

export interface LiveSessionIpcDeps {
  settings: LiveSessionSettingsStore;
  /** The live session host, made on first use; null when this build can't run sessions. */
  getHost(): Promise<LiveSessionHost | null>;
  /** Applies saved settings (shortcut registration, ending a session turned off) and reports the shortcut. */
  applySettings(): Promise<LiveShortcutStatus>;
  shortcutStatus(): Promise<LiveShortcutStatus>;
  options(): Promise<LiveSessionOptions>;
  checkRateLimit?: (channel: string) => void;
  /** Throws unless the call comes from the main app window. */
  assertTrustedSender?: (event: IpcMainInvokeEvent) => void;
}

const RATE_LIMITS: Record<string, (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS]> = {
  [IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS]: RATE_LIMIT_CONFIGS.frequent,
  [IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS]: RATE_LIMIT_CONFIGS.standard,
  [IPC_CHANNELS.LIVE_SESSION_SET_TYPESAFE_KEY]: RATE_LIMIT_CONFIGS.limited,
  [IPC_CHANNELS.LIVE_SESSION_CLEAR_TYPESAFE_KEY]: RATE_LIMIT_CONFIGS.limited,
  [IPC_CHANNELS.LIVE_SESSION_GET_READINESS]: RATE_LIMIT_CONFIGS.frequent,
  [IPC_CHANNELS.LIVE_SESSION_GET_OPTIONS]: RATE_LIMIT_CONFIGS.frequent,
  [IPC_CHANNELS.LIVE_SESSION_START]: RATE_LIMIT_CONFIGS.expensive,
  [IPC_CHANNELS.LIVE_SESSION_STOP]: RATE_LIMIT_CONFIGS.standard,
  [IPC_CHANNELS.LIVE_SESSION_STATUS]: RATE_LIMIT_CONFIGS.frequent,
};

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

function noArguments(raw: unknown, what: string): void {
  if (raw !== undefined) throw new Error(`${what} takes no arguments`);
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

const INACTIVE: LiveSessionStatus = { active: false };

type Handler = (raw: unknown) => Promise<unknown>;

/** The handlers by channel, independent of Electron (tests call them directly). */
export function createLiveSessionIpcHandlers(deps: LiveSessionIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;
  const withShortcut = async (
    view: LiveSessionSettingsView,
  ): Promise<LiveSessionSettingsResult> => ({
    view,
    shortcut: await deps.shortcutStatus(),
  });

  return {
    [IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS]: async (raw) => {
      limit(IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS);
      noArguments(raw, "Reading live session settings");
      return withShortcut(deps.settings.getView());
    },
    [IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS]: async (raw): Promise<LiveSessionSettingsResult> => {
      limit(IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS);
      const patch = validateInput(SettingsPatchSchema, raw, "live session settings");
      const view = deps.settings.saveSettings(patch as LiveSessionSettingsPatch);
      return { view, shortcut: await deps.applySettings() };
    },
    [IPC_CHANNELS.LIVE_SESSION_SET_TYPESAFE_KEY]: async (raw) => {
      limit(IPC_CHANNELS.LIVE_SESSION_SET_TYPESAFE_KEY);
      const { apiKey } = validateInput(TypesafeKeySchema, raw, "TypeSafe key");
      return withShortcut(deps.settings.setTypesafeApiKey(apiKey));
    },
    [IPC_CHANNELS.LIVE_SESSION_CLEAR_TYPESAFE_KEY]: async (raw) => {
      limit(IPC_CHANNELS.LIVE_SESSION_CLEAR_TYPESAFE_KEY);
      noArguments(raw, "Removing the TypeSafe key");
      return withShortcut(deps.settings.clearTypesafeApiKey());
    },
    [IPC_CHANNELS.LIVE_SESSION_GET_READINESS]: async (raw): Promise<LiveReadinessResult> => {
      limit(IPC_CHANNELS.LIVE_SESSION_GET_READINESS);
      noArguments(raw, "Checking live session readiness");
      const host = await deps.getHost();
      if (!host) return { available: false, reason: LIVE_SESSION_UNAVAILABLE };
      try {
        return { available: true, readiness: await host.readiness() };
      } catch (error) {
        logger.warn("Live session readiness failed:", error);
        return { available: false, reason: messageOf(error) };
      }
    },
    [IPC_CHANNELS.LIVE_SESSION_GET_OPTIONS]: async (raw) => {
      limit(IPC_CHANNELS.LIVE_SESSION_GET_OPTIONS);
      noArguments(raw, "Listing live session choices");
      return deps.options();
    },
    [IPC_CHANNELS.LIVE_SESSION_START]: async (raw): Promise<LiveSessionActionResult> => {
      limit(IPC_CHANNELS.LIVE_SESSION_START);
      noArguments(raw, "Starting a live session");
      const host = await deps.getHost();
      if (!host) return { ok: false, status: INACTIVE, error: LIVE_SESSION_UNAVAILABLE };
      try {
        await host.start();
        return { ok: true, status: host.status() };
      } catch (error) {
        return { ok: false, status: host.status(), error: messageOf(error) };
      }
    },
    [IPC_CHANNELS.LIVE_SESSION_STOP]: async (raw): Promise<LiveSessionActionResult> => {
      limit(IPC_CHANNELS.LIVE_SESSION_STOP);
      noArguments(raw, "Stopping a live session");
      const host = await deps.getHost();
      if (!host) return { ok: true, status: INACTIVE };
      try {
        await host.stop("user_stop");
        return { ok: true, status: host.status() };
      } catch (error) {
        return { ok: false, status: host.status(), error: messageOf(error) };
      }
    },
    [IPC_CHANNELS.LIVE_SESSION_STATUS]: async (raw): Promise<LiveSessionStatus> => {
      limit(IPC_CHANNELS.LIVE_SESSION_STATUS);
      noArguments(raw, "Reading the live session");
      const host = await deps.getHost();
      return host ? host.status() : INACTIVE;
    },
  };
}

export function setupLiveSessionHandlers(deps: LiveSessionIpcDeps): void {
  for (const [channel, config] of Object.entries(RATE_LIMITS)) {
    rateLimiter.configure(channel, config);
  }
  const handlers = createLiveSessionIpcHandlers(deps);
  for (const [channel, handle] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame.parent !== null) {
        throw new Error("Live session is only available to the app window");
      }
      deps.assertTrustedSender?.(event);
      return handle(raw);
    });
  }
}
