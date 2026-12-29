import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { MESSAGE_RERUN_CHANNELS as C } from "../../shared/message-rerun";
import type { Task } from "../../shared/types";
import { ForkSendError, type MessageRerunService } from "../agent/message-rerun";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { MAX_PROMPT_LENGTH, validateInput } from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const taskId = z.string().uuid();
const target = z.object({ taskId, messageId: z.string().trim().min(1).max(200) }).strict();
const rerun = target
  .extend({
    shownText: z.string().max(MAX_PROMPT_LENGTH),
    text: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
    undoFiles: z.boolean().optional(),
  })
  .strict();

/**
 * Edit and run again is the owner's: it stops their session, writes their files and starts a run
 * with their sign-ins, so it is answered only in the app's own window.
 */
export function setupMessageRerunHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  isOwner: (event: IpcMainInvokeEvent) => boolean;
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
  service: () => Pick<MessageRerunService, "preview" | "run" | "versions">;
  onCreated: (task: Task, sourceTaskId: string) => Promise<void>;
  /** Removes the new session when its message was refused; the first one is untouched. */
  discard: (taskId: string) => Promise<void>;
}): void {
  const authorize = async (event: IpcMainInvokeEvent, channel: string, id: string) => {
    if (!deps.isOwner(event) || !isMainWindowSender(event, deps.getMainWindow()))
      throw new Error("Edit messages in the owner's main window.");
    if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
    await deps.authorizeTask(event, id);
  };
  rateLimiter.configure(C.PREVIEW, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(C.RUN, RATE_LIMIT_CONFIGS.expensive);
  rateLimiter.configure(C.VERSIONS, RATE_LIMIT_CONFIGS.frequent);

  ipcMain.handle(C.PREVIEW, async (event, raw: unknown) => {
    const input = validateInput(target, raw, "message");
    await authorize(event, C.PREVIEW, input.taskId);
    return deps.service().preview(input);
  });
  ipcMain.handle(C.VERSIONS, async (event, raw: unknown) => {
    const id = validateInput(taskId, raw, "task ID");
    await authorize(event, C.VERSIONS, id);
    return deps.service().versions(id);
  });
  ipcMain.handle(C.RUN, async (event, raw: unknown) => {
    const input = validateInput(rerun, raw, "edited message");
    await authorize(event, C.RUN, input.taskId);
    try {
      const { task, sourceTaskId } = await deps.service().run(input, { fromMainWindow: true });
      await deps.onCreated(task, sourceTaskId);
      return task;
    } catch (error) {
      if (error instanceof ForkSendError) await deps.discard(error.taskId);
      throw error;
    }
  });
}
