import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { SESSION_WINDOW_CHANNELS as C } from "../../shared/session-windows";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";
import {
  answerSessionWindowClose,
  openSessionWindow,
  returnSessionToMain,
  sessionOfWindowSender,
  sessionWindowIds,
  showInMainWindow,
  takeMainWindowTarget,
} from "../windows/session-windows";

const taskId = z.string().uuid();
const target = z
  .object({
    taskId: taskId.optional(),
    view: z.string().trim().min(1).max(40).optional(),
    settings: z.string().min(1).max(400).optional(),
  })
  .strict();

/** A session in its own window. Only the owner, from one of the app's own windows, moves it. */
export function setupSessionWindowHandlers(deps: {
  /** The owner's main window or one of their session windows. */
  isOwner: (event: IpcMainInvokeEvent) => boolean;
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
}): void {
  const handle = (
    channel: string,
    perform: (event: IpcMainInvokeEvent, raw: unknown) => unknown,
  ) => {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.frequent);
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Only the owner's own window can do this.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(event, raw);
    });
  };

  handle(C.OPEN, async (event, raw) => {
    const id = validateInput(taskId, raw, "task ID");
    await deps.authorizeTask(event, id);
    openSessionWindow(id);
  });
  handle(C.LIST, () => sessionWindowIds());
  handle(C.RETURN, (_event, raw) => returnSessionToMain(validateInput(taskId, raw, "task ID")));
  handle(C.SHOW_IN_MAIN, async (event, raw) => {
    const input = validateInput(target, raw, "window target");
    if (input.taskId) await deps.authorizeTask(event, input.taskId);
    await showInMainWindow(input);
  });
  handle(C.TAKE_TARGET, (event) => (sessionOfWindowSender(event) ? null : takeMainWindowTarget()));
  handle(C.CLOSE_ANSWER, (event, raw) => {
    const own = sessionOfWindowSender(event);
    if (own) answerSessionWindowClose(own, validateInput(z.boolean(), raw, "answer"));
  });
}
