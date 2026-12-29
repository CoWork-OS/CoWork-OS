import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { CLAUDE_CODE_CHATS, OUTSIDE_CHAT_IPC_CHANNELS } from "../../shared/outside-chats";
import type { OutsideChats } from "../outside-chats/OutsideChats";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const sourceSchema = z.union([z.literal(CLAUDE_CODE_CHATS), z.string().uuid()]);
const listSchema = z.object({ source: sourceSchema }).strict();
const openSchema = z
  .object({
    source: sourceSchema,
    id: z.string().min(1).max(500),
    fullAccess: z.boolean().optional(),
  })
  .strict();

/** What the person said in other programs: only the app's own window may ask for it. */
export function setupOutsideChatHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  isOwner: (event: IpcMainInvokeEvent) => boolean;
  chats: Pick<OutsideChats, "sources" | "list" | "open">;
}): void {
  const handle = <T>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    run: (raw: unknown) => Promise<T>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!isMainWindowSender(event, deps.getMainWindow()) || !deps.isOwner(event)) {
        throw new Error("Chats from other programs can only be opened in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return run(raw);
    });
  };
  // It takes no arguments, so there is nothing from the window to validate.
  handle(OUTSIDE_CHAT_IPC_CHANNELS.SOURCES, RATE_LIMIT_CONFIGS.frequent, () =>
    deps.chats.sources(),
  );
  handle(OUTSIDE_CHAT_IPC_CHANNELS.LIST, RATE_LIMIT_CONFIGS.standard, (raw) =>
    deps.chats.list(validateInput(listSchema, raw, "program").source),
  );
  handle(OUTSIDE_CHAT_IPC_CHANNELS.OPEN, RATE_LIMIT_CONFIGS.standard, (raw) =>
    deps.chats.open(validateInput(openSchema, raw, "chat")),
  );
}
