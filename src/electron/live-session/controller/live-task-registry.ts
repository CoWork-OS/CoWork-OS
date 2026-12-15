/**
 * The tasks that back a running live session, kept in main-process memory only.
 *
 * The entry binds a task to the ONE window the session watches. `native_app` reads it to
 * decide whether an action may use the live-session idle allowance (acting while the
 * target app is in front, once the person's keyboard and mouse have been still): only an
 * action on exactly this pid and window id gets it. Nothing here is persisted, sent over
 * IPC or exposed to the renderer, so no renderer or model input can register a task.
 */
import { LIVE_SESSION_LIMITS } from "../../../shared/live-session";

export interface LiveTaskTarget {
  taskId: string;
  bundleId: string;
  pid: number;
  windowId: number;
  /** How long the person's keyboard and mouse must be still before an action dispatches. */
  liveIdleMs: number;
}

const entries = new Map<string, Readonly<LiveTaskTarget>>();

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function validate(target: LiveTaskTarget): Readonly<LiveTaskTarget> {
  const { min, max } = LIVE_SESSION_LIMITS.liveIdleMs;
  if (typeof target.taskId !== "string" || !target.taskId)
    throw new RangeError("A live task needs a task id.");
  if (typeof target.bundleId !== "string" || !target.bundleId)
    throw new RangeError("A live task needs the target's bundle id.");
  if (!isPositiveInteger(target.pid) || !isPositiveInteger(target.windowId))
    throw new RangeError("A live task needs the target's pid and window id.");
  if (!Number.isInteger(target.liveIdleMs) || target.liveIdleMs < min || target.liveIdleMs > max)
    throw new RangeError(`liveIdleMs must be an integer from ${min} to ${max}.`);
  return Object.freeze({ ...target });
}

export const LiveTaskRegistry = {
  register(target: LiveTaskTarget): void {
    const entry = validate(target);
    if (entries.has(entry.taskId)) throw new Error("This task already backs a live session.");
    entries.set(entry.taskId, entry);
  },

  /**
   * Moves the binding to another window. Only for a target the person already approved and
   * whose new window watch is running; until then the old binding (or none) applies.
   */
  rebind(target: LiveTaskTarget): void {
    const entry = validate(target);
    if (!entries.has(entry.taskId)) throw new Error("This task does not back a live session.");
    entries.set(entry.taskId, entry);
  },

  unregister(taskId: string): void {
    entries.delete(taskId);
  },

  get(taskId: string): Readonly<LiveTaskTarget> | undefined {
    return entries.get(taskId);
  },

  has(taskId: string): boolean {
    return entries.has(taskId);
  },

  /**
   * The idle allowance for one action, or undefined. Only the registered task acting on the
   * exact watched pid and window gets it; any other window, even of the same app, does not.
   */
  liveIdleMsFor(taskId: string, pid: unknown, windowId: unknown): number | undefined {
    const entry = entries.get(taskId);
    if (!entry || pid !== entry.pid || windowId !== entry.windowId) return undefined;
    return entry.liveIdleMs;
  },

  /** Tests only. */
  clearForTesting(): void {
    entries.clear();
  },
};
