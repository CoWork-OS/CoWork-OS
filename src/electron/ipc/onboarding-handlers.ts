/** What the first screen may ask the main process about programs on this computer. */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { ONBOARDING_IPC_CHANNELS, type CodexSignIn } from "../../shared/onboarding";
import { checkCodexSignIn } from "../onboarding/codex-sign-in";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { isMainWindowSender } from "./claude-code-handlers";

export function setupOnboardingHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  checkCodex?: () => Promise<CodexSignIn>;
}): void {
  const channel = ONBOARDING_IPC_CHANNELS.CHECK_CODEX_SIGN_IN;
  rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
  // It takes no arguments, so there is nothing from the window to validate.
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent) => {
    if (!isMainWindowSender(event, deps.getMainWindow())) {
      throw new Error("This check is only available in the main window.");
    }
    if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
    return (deps.checkCodex ?? checkCodexSignIn)();
  });
}
