/**
 * Shared "needs you" queue IPC. `attention:list` returns the snapshot; it takes no arguments
 * and rejects any it is given. `attention:changed` is a payload-free signal sent to the
 * renderer after task, approval and question events, so surfaces reload the snapshot
 * instead of trusting pushed data.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import { createDebouncedSignal, type AttentionService } from "../attention/AttentionService";
import { sendToSessionViews } from "../windows/session-windows";

/** Daemon events after which the queue may have changed. */
export const ATTENTION_DAEMON_EVENTS = [
  "approval_requested",
  "approval_granted",
  "approval_denied",
  "approval_wait_cleared",
  "input_request_created",
  "input_request_dismissed",
  "input_request_submitted",
  "task_status",
  "task_paused",
  "task_resumed",
  // A reply to a paused session restarts it with "executing" alone (no task_resumed); without
  // it the queue kept that running session as "Response needed".
  "executing",
  "task_completed",
  "task_cancelled",
] as const;

export interface AttentionIpcDeps {
  service: Pick<AttentionService, "snapshot">;
}

type Handler = (raw: unknown) => Promise<unknown>;

/** The handlers by channel, independent of Electron (tests call them directly). */
export function createAttentionIpcHandlers(deps: AttentionIpcDeps): Record<string, Handler> {
  // Mount, window focus and change events can ask at the same moment; they share
  // one snapshot instead of each fanning out across every workspace.
  let inFlight: ReturnType<AttentionIpcDeps["service"]["snapshot"]> | null = null;
  return {
    [IPC_CHANNELS.ATTENTION_LIST]: async (raw) => {
      if (raw !== undefined && raw !== null) {
        throw new Error("attention:list takes no arguments");
      }
      inFlight ??= deps.service.snapshot().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

interface EventSource {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface AttentionSetupDeps extends AttentionIpcDeps {
  /** The daemon, whose task, approval and question events can change the queue. */
  events: EventSource;
  getMainWindow: () => BrowserWindow | null;
  /**
   * Throws unless the call comes from the main app window. The queue carries drafted
   * replies and calendar details, so other windows don't get it.
   */
  assertTrustedSender?: (event: IpcMainInvokeEvent) => void;
}

let sharedService: Pick<AttentionService, "snapshot"> | null = null;
let sharedSignal: (() => void) | null = null;

/** Something outside the daemon's events changed the queue, as on a paired computer. */
export function notifyAttentionChanged(): void {
  sharedSignal?.();
}

/** The queue the desktop app serves, so the browser host on the same profile can read it. */
export function getAttentionService(): Pick<AttentionService, "snapshot"> | null {
  return sharedService;
}

/** Registers the handlers and starts signalling changes. Returns the change trigger. */
export function setupAttentionHandlers(deps: AttentionSetupDeps): { notifyChanged: () => void } {
  sharedService = deps.service;
  const handlers = createAttentionIpcHandlers(deps);
  for (const [channel, handle] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, raw: unknown) => {
      deps.assertTrustedSender?.(event);
      return handle(raw);
    });
  }
  const signal = createDebouncedSignal(() => {
    sendToSessionViews(deps.getMainWindow(), IPC_CHANNELS.ATTENTION_CHANGED);
  });
  for (const event of ATTENTION_DAEMON_EVENTS) deps.events.on(event, signal.trigger);
  sharedSignal = signal.trigger;
  return { notifyChanged: signal.trigger };
}
