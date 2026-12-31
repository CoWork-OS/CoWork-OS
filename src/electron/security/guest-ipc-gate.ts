import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import { createLogger } from "../utils/logger";
import { GUEST_IPC_ALLOWLIST, type GuestIpcRule } from "./guest-ipc-allowlist";

const logger = createLogger("GuestIpcGate");

type GuestLookup = (clientId: number) => boolean;

/** Set once the membership service exists; until then no window can have accepted an invite. */
let lookup: GuestLookup = () => false;

/** Tells the gate which windows act as an invited guest (webContents id to guest or not). */
export function setGuestClientLookup(next: GuestLookup): void {
  lookup = next;
}

/** True for a window that accepted a session invite, so it acts as someone else. */
export function isGuestWindow(clientId: number): boolean {
  return lookup(clientId);
}

export class GuestIpcRefusedError extends Error {
  constructor(channel: string, rule?: GuestIpcRule) {
    super(
      rule?.only
        ? `A guest of a shared session can use this only ${rule.only.describe}.`
        : "This window joined a shared session as a guest, so it can't do this. Only the owner can. To work as the owner again, quit and reopen CoWork OS.",
    );
    this.name = "GuestIpcRefusedError";
    logger.warn(`Refused ${channel} from a guest window.`);
  }
}

/** Throws unless a guest window may call the channel with these arguments. */
export function assertGuestMayCall(channel: string, args: readonly unknown[]): void {
  const rule = GUEST_IPC_ALLOWLIST.get(channel);
  if (!rule || (rule.only && !rule.only.test(args))) {
    throw new GuestIpcRefusedError(channel, rule);
  }
}

/**
 * Refuses renderer calls from guest windows by default.
 *
 * A window that accepted a session invite is bound to the invited principal. Most handlers act
 * on the whole app and never look at the caller, so the check sits in front of all of them: a
 * guest reaches only the channels in `GUEST_IPC_ALLOWLIST`. Every other window is the local
 * owner's and passes through unchanged.
 *
 * Call it before the first handler is registered. It covers every later `ipcMain.handle` and
 * `handleOnce`, in any file, and all `ipcMain.on` messages.
 */
export function installGuestIpcGate(ipcMain: IpcMain): void {
  const guard =
    (channel: string, listener: Parameters<IpcMain["handle"]>[1]) =>
    (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (lookup(event.sender.id)) assertGuestMayCall(channel, args);
      return listener(event, ...args);
    };

  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, guard(channel, listener));
  const handleOnce = ipcMain.handleOnce.bind(ipcMain);
  ipcMain.handleOnce = (channel, listener) => handleOnce(channel, guard(channel, listener));

  // Electron delivers ipcRenderer.send and sendSync by emitting on ipcMain, so one check here
  // covers every listener, however it was added, and leaves removeListener working.
  const emit = ipcMain.emit.bind(ipcMain);
  ipcMain.emit = (channel: string | symbol, ...payload: unknown[]) => {
    const [event, ...args] = payload as [IpcMainEvent | undefined, ...unknown[]];
    const clientId = event?.sender?.id;
    if (typeof channel === "string" && typeof clientId === "number" && lookup(clientId)) {
      try {
        assertGuestMayCall(channel, args);
      } catch {
        // Answers sendSync, which would otherwise wait; ignored for a plain send.
        if (event) event.returnValue = null;
        return false;
      }
    }
    return emit(channel, ...payload);
  };
}
