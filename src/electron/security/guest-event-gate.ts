import type { App, WebContents } from "electron";
import { createLogger } from "../utils/logger";
import { GUEST_EVENT_ALLOWLIST } from "./guest-event-allowlist";
import { isGuestWindow } from "./guest-ipc-gate";

const logger = createLogger("GuestEventGate");

/** Resolves when the window's guest may view the task, and rejects when not. */
type GuestEventAuthorizer = (clientId: number, taskId: string) => Promise<unknown>;

/** Set with the guest lookup, so no window can be a guest while this still refuses everything. */
let authorize: GuestEventAuthorizer = () => Promise.reject(new Error("No membership check yet."));

export function setGuestEventAuthorizer(next: GuestEventAuthorizer): void {
  authorize = next;
}

interface PendingEvent {
  taskId: string;
  channel: string;
  args: unknown[];
}

/** Past this the oldest events go: a stalled membership check must not hold memory for good. */
const MAX_PENDING_EVENTS = 2_000;

/** Delivers a guest window's session events in order, each after a check that began later. */
class GuestTaskEventQueue {
  private pending: PendingEvent[] = [];
  private running = false;
  private overflowed = false;

  constructor(
    private readonly contents: WebContents,
    private readonly clientId: number,
    private readonly send: WebContents["send"],
  ) {}

  push(event: PendingEvent): void {
    if (this.pending.length >= MAX_PENDING_EVENTS) {
      this.pending.shift();
      if (!this.overflowed) logger.warn("A guest window's membership check stalled; events lost.");
      this.overflowed = true;
    }
    this.pending.push(event);
    if (!this.running) void this.run();
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      while (this.pending.length > 0) {
        // Lets a burst raised in one go share one check per session.
        await Promise.resolve();
        const batch = this.pending;
        this.pending = [];
        this.overflowed = false;
        const allowed = await this.viewableTasks(new Set(batch.map(({ taskId }) => taskId)));
        for (const { taskId, channel, args } of batch) {
          if (this.contents.isDestroyed()) return;
          if (allowed.has(taskId)) this.send(channel, ...args);
        }
      }
    } catch (error) {
      logger.error("Could not deliver a session event to a guest window:", error);
    } finally {
      this.running = false;
    }
  }

  private async viewableTasks(taskIds: Set<string>): Promise<Set<string>> {
    const allowed = new Set<string>();
    await Promise.all(
      [...taskIds].map((taskId) =>
        authorize(this.clientId, taskId).then(
          () => allowed.add(taskId),
          // Not a member, or no longer one: the event is not theirs to see.
          () => undefined,
        ),
      ),
    );
    return allowed;
  }
}

function guardContents(contents: WebContents): void {
  const clientId = contents.id;
  const send = contents.send.bind(contents);
  const queue = new GuestTaskEventQueue(contents, clientId, send);

  contents.send = (channel: string, ...args: unknown[]): void => {
    if (!isGuestWindow(clientId)) {
      send(channel, ...args);
      return;
    }
    const rule = GUEST_EVENT_ALLOWLIST.get(channel);
    if (!rule) return;
    if (rule.kind !== "task") {
      send(channel, ...args);
      return;
    }
    const taskId = rule.taskId?.(args);
    if (typeof taskId !== "string" || !taskId.trim()) return;
    // Electron copies the arguments when it sends; the check delays that, so copy them now.
    queue.push({ taskId, channel, args: structuredClone(args) });
  };
}

/**
 * Drops events pushed to guest windows by default.
 *
 * Most of the app sends an event to every window, or to the main one, without asking whose it
 * is. A window that accepted a session invite acts as the invited person, so the check sits in
 * `webContents.send` itself: a guest receives only what `GUEST_EVENT_ALLOWLIST` names, and
 * session events only while they may view that session. The owner's windows are sent every event
 * directly, as before.
 *
 * Call it before the first window is created.
 */
export function installGuestEventGate(app: Pick<App, "on">): void {
  app.on("web-contents-created", (_event, contents) => guardContents(contents));
}
