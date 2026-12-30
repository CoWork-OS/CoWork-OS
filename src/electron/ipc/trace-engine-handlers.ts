/**
 * Settings > AI & Models > Model Access > Trace Engine: the Connect Trace button. The window
 * sends no input. The key is saved in main through the encrypted settings store.
 */
import { ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import { applyTraceEngineConnection, TraceEngineAuth } from "../agent/llm/trace-engine-auth";
import { createLogger } from "../utils/logger";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";

const logger = createLogger("Trace Engine");

export function setupTraceEngineHandlers(): void {
  const auth = new TraceEngineAuth((url) => shell.openExternal(url));

  // Closing or reloading the window skips the settings page's own cleanup, so the request is also
  // tied to that window here.
  let release = () => {};
  const cancel = () => {
    release();
    auth.cancel();
  };
  const cancelWith = (owner: WebContents) => {
    release();
    const onNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (details.isMainFrame && !details.isSameDocument) cancel();
    };
    owner.once("destroyed", cancel);
    owner.on("did-start-navigation", onNavigation);
    release = () => {
      owner.removeListener("destroyed", cancel);
      owner.removeListener("did-start-navigation", onNavigation);
    };
  };

  const handle = <T extends object>(
    channel: string,
    action: (event: IpcMainInvokeEvent) => Promise<T>,
  ) => {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.expensive);
    ipcMain.handle(channel, async (event) => {
      try {
        if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
        return { success: true, ...(await action(event)) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("Connecting to Trace Engine failed:", message);
        return { success: false, error: message };
      }
    });
  };

  handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START, async (event) => {
    cancelWith(event.sender);
    return { userCode: await auth.begin() };
  });

  handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_FINISH, async () => {
    // Kept from before the wait: a newer request may have replaced it by the end.
    const done = release;
    const connection = await auth.waitForApproval().finally(() => done());
    if (!connection) return { connected: false };
    LLMProviderFactory.saveSettings(
      applyTraceEngineConnection(LLMProviderFactory.loadSettings(), connection),
    );
    LLMProviderFactory.clearCache();
    return { connected: true };
  });

  ipcMain.handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_CANCEL, () => cancel());
}
