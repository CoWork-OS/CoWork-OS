/**
 * Settings > AI & Models > Model Access > Trace Engine: the Connect Trace button. The window
 * sends no input. The key is saved in main through the encrypted settings store.
 */
import { ipcMain, shell } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import { applyTraceEngineConnection, TraceEngineAuth } from "../agent/llm/trace-engine-auth";
import { createLogger } from "../utils/logger";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";

const logger = createLogger("Trace Engine");

export function setupTraceEngineHandlers(): void {
  const auth = new TraceEngineAuth((url) => shell.openExternal(url));

  const handle = <T extends object>(channel: string, action: () => Promise<T>) => {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.expensive);
    ipcMain.handle(channel, async () => {
      try {
        if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
        return { success: true, ...(await action()) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("Connecting to Trace Engine failed:", message);
        return { success: false, error: message };
      }
    });
  };

  handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_START, async () => ({
    userCode: await auth.begin(),
  }));

  handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_FINISH, async () => {
    const connection = await auth.waitForApproval();
    if (!connection) return { connected: false };
    LLMProviderFactory.saveSettings(
      applyTraceEngineConnection(LLMProviderFactory.loadSettings(), connection),
    );
    LLMProviderFactory.clearCache();
    return { connected: true };
  });

  ipcMain.handle(IPC_CHANNELS.LLM_TRACE_ENGINE_CONNECT_CANCEL, () => auth.cancel());
}
