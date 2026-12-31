import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { REMOTE_SESSION_CHANNELS as C } from "../../shared/remote-sessions";
import type { RemoteSessions } from "../control-plane/remote-sessions";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { InputRequestResponseSchema, UUIDSchema, validateInput } from "../utils/validation";

const refSchema = z.object({ deviceId: z.string().min(1).max(500), taskId: UUIDSchema }).strict();
const answerSchema = z
  .object({
    session: refSchema,
    answer: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("approval"),
          approvalId: UUIDSchema,
          revisionHash: z.string().regex(/^[0-9a-f]{64}$/),
          approved: z.boolean(),
        })
        .strict(),
      InputRequestResponseSchema.extend({ kind: z.literal("question") }).strict(),
    ]),
  })
  .strict();

/** Sessions of paired computers belong to the owner, in the app's main window. */
export function setupRemoteSessionHandlers(
  sessions: Pick<RemoteSessions, "computers" | "requests" | "answer">,
  getMainWindow: () => BrowserWindow | null,
): void {
  function handle(channel: string, perform: (raw: unknown) => unknown) {
    rateLimiter.configure(
      channel,
      channel === C.ANSWER ? RATE_LIMIT_CONFIGS.standard : RATE_LIMIT_CONFIGS.frequent,
    );
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      const mainWindow = getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents)
        throw new Error("Open this in the app's main window.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(raw);
    });
  }
  handle(C.COMPUTERS, () => sessions.computers());
  handle(C.REQUESTS, (raw) => sessions.requests(validateInput(refSchema, raw, "remote session")));
  handle(C.ANSWER, (raw) => {
    const { session, answer } = validateInput(answerSchema, raw, "answer to a remote session");
    return sessions.answer(session, answer);
  });
}
