/**
 * "Run a model on this computer", for the first screen and Settings > AI & Models. The window
 * names a model by its catalogue id and never sends an address, a path or a command.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  LOCAL_MODEL_ID_PATTERN,
  LOCAL_MODELS_IPC_CHANNELS as CHANNELS,
  type LocalModelsState,
} from "../../shared/local-models";
import { localModels, setLocalModelSelection } from "../local-models";
import { findLocalModel } from "../local-models/catalogue";
import { localModelSelection } from "../local-models/selection";
import type { LocalModels } from "../local-models/service";
import { createLogger } from "../utils/logger";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const logger = createLogger("LocalModelHandlers");
const modelSchema = z.object({ id: z.string().regex(LOCAL_MODEL_ID_PATTERN) }).strict();

export interface LocalModelIpcDeps {
  getMainWindow: () => BrowserWindow | null;
  service?: Pick<
    LocalModels,
    "state" | "setUp" | "pause" | "cancel" | "remove" | "removeOld" | "unload" | "onChange"
  >;
}

export function setupLocalModelHandlers(deps: LocalModelIpcDeps): void {
  const service = deps.service ?? localModels();
  setLocalModelSelection(localModelSelection);

  const handle = (
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    action: (raw: unknown) => Promise<unknown>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      const window = deps.getMainWindow();
      if (
        !window ||
        window.isDestroyed() ||
        window.webContents !== event.sender ||
        event.senderFrame !== window.webContents.mainFrame
      ) {
        throw new Error("Models on this computer can only be set up in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return action(raw);
    });
  };
  /** Each change answers with the state after it. */
  const change = (channel: string, action: (id: string) => Promise<void>) =>
    handle(channel, RATE_LIMIT_CONFIGS.standard, async (raw): Promise<LocalModelsState> => {
      const { id } = validateInput(modelSchema, raw, "model");
      if (!findLocalModel(id)) throw new Error("CoWork OS does not know this model.");
      await action(id);
      return service.state();
    });

  handle(CHANNELS.GET_STATE, RATE_LIMIT_CONFIGS.frequent, () => service.state());
  change(CHANNELS.SET_UP, (id) => service.setUp(id));
  change(CHANNELS.PAUSE, (id) => service.pause(id));
  change(CHANNELS.CANCEL, (id) => service.cancel(id));
  change(CHANNELS.REMOVE, (id) => service.remove(id));
  handle(CHANNELS.REMOVE_OLD, RATE_LIMIT_CONFIGS.standard, async () => {
    await service.removeOld();
    return service.state();
  });
  handle(CHANNELS.UNLOAD, RATE_LIMIT_CONFIGS.standard, async () => {
    await service.unload();
    return service.state();
  });

  // One at a time, so that an older state never arrives after a newer one.
  let isSending = false;
  let hasChanged = false;
  const send = async () => {
    hasChanged = true;
    if (isSending) return;
    isSending = true;
    try {
      while (hasChanged) {
        hasChanged = false;
        const state = await service.state();
        const window = deps.getMainWindow();
        if (window && !window.isDestroyed()) {
          window.webContents.send(CHANNELS.STATE_CHANGED, state);
        }
      }
    } catch (error) {
      logger.warn("Could not send the state of local models:", error);
    } finally {
      isSending = false;
    }
  };
  service.onChange(() => void send());
}
