/**
 * Bot reference examples IPC: read a bot's examples, replace them, and import one from a file.
 * Files are chosen in a dialog the main process shows, so no path comes from the renderer.
 * Only the app's own window may call these.
 */
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  BOT_EXAMPLES_MAX,
  BOT_EXAMPLE_IMPORT_EXTENSIONS,
  BOT_EXAMPLE_MAX_NOTE_LENGTH,
  BOT_EXAMPLE_MAX_TEXT_LENGTH,
  BOT_EXAMPLE_MAX_TITLE_LENGTH,
  type BotExample,
  type BotExampleDraft,
  type BotExampleImportResult,
} from "../../shared/bot-examples";
import { IPC_CHANNELS } from "../../shared/types";
import type { BotExamplesStore } from "../agents/bot-examples-store";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";

const DraftSchema = z
  .object({
    id: z.string().min(1).max(64).optional(),
    title: z.string().max(BOT_EXAMPLE_MAX_TITLE_LENGTH),
    text: z.string().max(BOT_EXAMPLE_MAX_TEXT_LENGTH),
    note: z.string().max(BOT_EXAMPLE_MAX_NOTE_LENGTH).optional(),
    sourceName: z.string().max(200).optional(),
  })
  .strict();

export const BotExamplesSaveSchema = z
  .object({
    roleId: UUIDSchema,
    examples: z.array(DraftSchema).max(BOT_EXAMPLES_MAX),
  })
  .strict();

export interface BotExamplesIpcDeps {
  store: Pick<BotExamplesStore, "list" | "replace">;
  /** True when the id names an existing, editable bot. */
  roleExists: (roleId: string) => Promise<boolean>;
  /** Shows the file picker for the asking window; returns the chosen path or null. */
  pickFile: (event: IpcMainInvokeEvent) => Promise<string | null>;
  importFile: (filePath: string) => Promise<BotExampleImportResult>;
  checkRateLimit?: (channel: string) => void;
  /** Throws unless the call comes from the main app window. */
  assertTrustedSender?: (event: IpcMainInvokeEvent) => void;
}

const CHANNELS = [
  IPC_CHANNELS.BOT_EXAMPLES_GET,
  IPC_CHANNELS.BOT_EXAMPLES_SAVE,
  IPC_CHANNELS.BOT_EXAMPLES_IMPORT,
] as const;

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

type Handler = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>;

/** The handlers by channel, independent of Electron's ipcMain (tests call them directly). */
export function createBotExamplesIpcHandlers(deps: BotExamplesIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;
  const requireRole = async (raw: unknown): Promise<string> => {
    const roleId = validateInput(UUIDSchema, raw, "bot ID");
    if (!(await deps.roleExists(roleId))) throw new Error("Bot not found.");
    return roleId;
  };
  return {
    [IPC_CHANNELS.BOT_EXAMPLES_GET]: async (_event, raw): Promise<BotExample[]> => {
      return deps.store.list(await requireRole(raw));
    },
    [IPC_CHANNELS.BOT_EXAMPLES_SAVE]: async (_event, raw): Promise<BotExample[]> => {
      limit(IPC_CHANNELS.BOT_EXAMPLES_SAVE);
      const request = validateInput(BotExamplesSaveSchema, raw, "bot examples");
      const roleId = await requireRole(request.roleId);
      return deps.store.replace(roleId, request.examples as BotExampleDraft[]);
    },
    [IPC_CHANNELS.BOT_EXAMPLES_IMPORT]: async (event, raw): Promise<BotExampleImportResult> => {
      limit(IPC_CHANNELS.BOT_EXAMPLES_IMPORT);
      if (raw !== undefined) throw new Error("Importing an example takes no arguments");
      const filePath = await deps.pickFile(event);
      if (!filePath) return { draft: null };
      return deps.importFile(filePath);
    },
  };
}

export async function pickBotExampleFile(event: IpcMainInvokeEvent): Promise<string | null> {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const options: Electron.OpenDialogOptions = {
    title: "Import an example",
    buttonLabel: "Import",
    properties: ["openFile"],
    filters: [{ name: "Documents", extensions: [...BOT_EXAMPLE_IMPORT_EXTENSIONS] }],
  };
  const result = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export function setupBotExamplesHandlers(deps: BotExamplesIpcDeps): void {
  rateLimiter.configure(IPC_CHANNELS.BOT_EXAMPLES_SAVE, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.BOT_EXAMPLES_IMPORT, RATE_LIMIT_CONFIGS.standard);
  const handlers = createBotExamplesIpcHandlers(deps);
  for (const channel of CHANNELS) {
    const handle = handlers[channel]!;
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!event.senderFrame || event.senderFrame.parent !== null) {
        throw new Error("Bot examples are only available to the app window");
      }
      deps.assertTrustedSender?.(event);
      return handle(event, raw);
    });
  }
}
