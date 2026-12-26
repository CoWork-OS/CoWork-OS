import { IPC_CHANNELS } from "../../shared/types";

export interface GuestEventRule {
  /**
   * `task`: delivered only while the guest may view the session `taskId` names.
   * `checked`: the sender checks the guest's membership itself before each delivery.
   * `harmless`: it carries nothing of the owner's.
   */
  kind: "task" | "checked" | "harmless";
  /** Why a guest may receive it. Required, and checked by a test. */
  reason: string;
  /** Finds the session's task ID in the event's arguments. Set for `task` rules only. */
  taskId?: (args: readonly unknown[]) => unknown;
}

/** Events of a paired device name that device's sessions, which nobody can share from here. */
const localTaskId = ([event]: readonly unknown[]): unknown => {
  if (!event || typeof event !== "object") return undefined;
  const { taskId, deviceId } = event as { taskId?: unknown; deviceId?: unknown };
  return deviceId === undefined ? taskId : undefined;
};

/**
 * The only events a guest window receives; see `installGuestEventGate`. Everything else is
 * dropped, so a new event is owner-only until someone adds it here.
 */
export const GUEST_EVENT_ALLOWLIST: ReadonlyMap<string, GuestEventRule> = new Map<
  string,
  GuestEventRule
>([
  [
    IPC_CHANNELS.TASK_EVENT,
    {
      kind: "task",
      reason: "Live updates of a shared session; the guest can read the same events on request.",
      taskId: localTaskId,
    },
  ],
  [
    IPC_CHANNELS.TASK_LEARNING_EVENT,
    {
      kind: "task",
      reason: "What a shared session learned; the guest can read the same list on request.",
      taskId: localTaskId,
    },
  ],
  [
    IPC_CHANNELS.NAVIGATE_TO_TASK,
    {
      kind: "task",
      reason: "Opens a shared session, for example from its system notification.",
      taskId: ([taskId]) => taskId,
    },
  ],
  [
    IPC_CHANNELS.AGENT_TERMINAL_EVENT,
    {
      kind: "checked",
      reason: "The terminal handlers check view access again before every delivery.",
    },
  ],
  [
    IPC_CHANNELS.TRAY_NEW_TASK,
    { kind: "harmless", reason: "A menu command the person just chose; carries no data." },
  ],
  [
    IPC_CHANNELS.TRAY_OPEN_SETTINGS,
    { kind: "harmless", reason: "A menu command the person just chose; carries no data." },
  ],
  [
    IPC_CHANNELS.TRAY_OPEN_ABOUT,
    { kind: "harmless", reason: "A menu command the person just chose; carries no data." },
  ],
]);
