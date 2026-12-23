/**
 * Taste profile IPC: read it, save picks and website references, add images, and ask the
 * model to describe it. Images are chosen in a dialog the main process shows, so no file
 * path ever comes from the renderer. Describing starts a model call, so only the app's own
 * window may ask, and it is rate limited.
 */
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  TASTE_INTEREST_IDS,
  TASTE_MAX_LABEL_LENGTH,
  TASTE_MAX_NOTE_LENGTH,
  TASTE_MAX_REFERENCES,
  TASTE_MAX_SUMMARY_LENGTH,
  TASTE_MAX_URL_LENGTH,
  TASTE_VIBE_IDS,
  type TasteDescribeResult,
  type TasteProfileUpdate,
  type TasteProfileView,
} from "../../shared/taste";
import { IPC_CHANNELS } from "../../shared/types";
import type { AddImagesResult, TasteManager } from "../settings/taste-manager";
import { TASTE_IMAGE_EXTENSIONS } from "../settings/taste-manager";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const ReferenceSchema = z
  .object({
    id: z.string().min(1).max(64).optional(),
    kind: z.enum(["image", "url"]),
    label: z.string().max(TASTE_MAX_LABEL_LENGTH).optional(),
    url: z.string().max(TASTE_MAX_URL_LENGTH).optional(),
    note: z.string().max(TASTE_MAX_NOTE_LENGTH).optional(),
  })
  .strict();

export const TasteProfileUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    interests: z
      .array(z.enum(TASTE_INTEREST_IDS as [string, ...string[]]))
      .max(TASTE_INTEREST_IDS.length)
      .optional(),
    vibes: z
      .array(z.enum(TASTE_VIBE_IDS as [string, ...string[]]))
      .max(TASTE_VIBE_IDS.length)
      .optional(),
    references: z.array(ReferenceSchema).max(TASTE_MAX_REFERENCES).optional(),
    summary: z.string().max(TASTE_MAX_SUMMARY_LENGTH).optional(),
  })
  .strict();

export interface TasteIpcDeps {
  taste: Pick<TasteManager, "getView" | "update" | "addImageFiles">;
  /** Shows the image picker for the asking window; returns chosen paths. */
  pickImages: (event: IpcMainInvokeEvent) => Promise<string[]>;
  describe: () => Promise<TasteDescribeResult>;
  /** Tells open windows the profile changed. */
  notifyChanged?: () => void;
  checkRateLimit?: (channel: string) => void;
  /** Throws unless the call comes from the main app window. */
  assertTrustedSender?: (event: IpcMainInvokeEvent) => void;
}

const CHANNELS = [
  IPC_CHANNELS.TASTE_GET,
  IPC_CHANNELS.TASTE_SAVE,
  IPC_CHANNELS.TASTE_ADD_IMAGES,
  IPC_CHANNELS.TASTE_DESCRIBE,
] as const;

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

type Handler = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>;

/** The handlers by channel, independent of Electron's ipcMain (tests call them directly). */
export function createTasteIpcHandlers(deps: TasteIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;
  return {
    [IPC_CHANNELS.TASTE_GET]: async (_event, raw): Promise<TasteProfileView> => {
      if (raw !== undefined) throw new Error("Reading the taste profile takes no arguments");
      return deps.taste.getView();
    },
    [IPC_CHANNELS.TASTE_SAVE]: async (_event, raw): Promise<TasteProfileView> => {
      limit(IPC_CHANNELS.TASTE_SAVE);
      const update = validateInput(
        TasteProfileUpdateSchema,
        raw,
        "taste profile",
      ) as TasteProfileUpdate;
      const view = deps.taste.update(update);
      deps.notifyChanged?.();
      return view;
    },
    [IPC_CHANNELS.TASTE_ADD_IMAGES]: async (event, raw): Promise<AddImagesResult> => {
      limit(IPC_CHANNELS.TASTE_ADD_IMAGES);
      if (raw !== undefined) throw new Error("Adding images takes no arguments");
      const paths = await deps.pickImages(event);
      if (paths.length === 0) return { view: deps.taste.getView(), added: 0, skipped: [] };
      const result = deps.taste.addImageFiles(paths);
      if (result.added > 0) deps.notifyChanged?.();
      return result;
    },
    [IPC_CHANNELS.TASTE_DESCRIBE]: async (_event, raw): Promise<TasteDescribeResult> => {
      limit(IPC_CHANNELS.TASTE_DESCRIBE);
      if (raw !== undefined) throw new Error("Describing takes no arguments");
      const result = await deps.describe();
      if (result.success) deps.notifyChanged?.();
      return result;
    },
  };
}

export async function pickTasteImages(event: IpcMainInvokeEvent): Promise<string[]> {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const options: Electron.OpenDialogOptions = {
    title: "Add references",
    buttonLabel: "Add",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Images", extensions: TASTE_IMAGE_EXTENSIONS.map((ext) => ext.slice(1)) }],
  };
  const result = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths.slice(0, TASTE_MAX_REFERENCES);
}

export function setupTasteHandlers(deps: TasteIpcDeps): void {
  rateLimiter.configure(IPC_CHANNELS.TASTE_SAVE, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.TASTE_ADD_IMAGES, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.TASTE_DESCRIBE, RATE_LIMIT_CONFIGS.limited);
  const handlers = createTasteIpcHandlers(deps);
  for (const channel of CHANNELS) {
    const handle = handlers[channel]!;
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame.parent !== null) {
        throw new Error("The taste profile is only available to the app window");
      }
      deps.assertTrustedSender?.(event);
      return handle(event, raw);
    });
  }
}
