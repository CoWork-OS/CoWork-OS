/**
 * The tasks that back a running live session, kept in main-process memory only.
 *
 * The entry binds a task to the ONE window the session watches, and to the capability object
 * `register` returns. `native_app` reads it to decide whether an action may use the
 * live-session idle allowance (acting while the target app is in front, once the person's
 * keyboard and mouse have been still): only the controller's own tools, which hold that
 * object, acting on exactly this pid and window id get it. Any other tool registry for the
 * same task id, such as one the daemon builds for a follow-up, gets nothing. Nothing here is
 * persisted, sent over IPC or exposed to the renderer, so no renderer or model input can
 * register a task or obtain the capability.
 *
 * Each entry also carries the session's input tag, which marks the input CoWork posts with the
 * person's mouse and keyboard, and, once the person allows it for the session, the takeover
 * grant. Only `native_app`, after the person's own answer to its approval, grants takeover; it
 * ends with the session and is never stored.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { LIVE_SESSION_LIMITS } from "../../../shared/live-session";
import { takeoverRefusedBundleIds } from "../../computer-use/always-allowed-apps";

export interface LiveTaskTarget {
  taskId: string;
  bundleId: string;
  pid: number;
  windowId: number;
  /** How long the person's keyboard and mouse must be still before an action dispatches. */
  liveIdleMs: number;
}

/**
 * Proof that a tool registry belongs to the live session's controller. Its identity is the
 * proof: it is created here, handed only to the controller, and never serialized. It also
 * tells the controller when its own `native_app` call is waiting on an approval, so the pill
 * mirrors only those approvals.
 */
export class LiveSessionCapability {
  private waits = 0;
  private since: number | undefined;

  /** Use LiveTaskRegistry.register. */
  // oxlint-disable-next-line no-unused-private-class-members -- type brand: no other object has this shape
  constructor(private readonly brand: symbol) {
    if (brand !== CAPABILITY_BRAND) throw new Error("Use LiveTaskRegistry.register.");
  }

  /** Called by native_app around its approval request; returns the matching end call. */
  beginApprovalWait(now = Date.now()): () => void {
    if (this.waits === 0) this.since = now;
    this.waits += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.waits = Math.max(0, this.waits - 1);
      if (this.waits === 0) this.since = undefined;
    };
  }

  /** When the controller's own native_app call started waiting on an approval, if it is. */
  approvalWaitSince(): number | undefined {
    return this.since;
  }
}

const CAPABILITY_BRAND = Symbol("live-session-capability");

interface Entry extends LiveTaskTarget {
  readonly taskId: string;
  readonly liveIdleMs: number;
  readonly capability: LiveSessionCapability;
  readonly inputTag: number;
  takeoverGrantId?: string;
}

/** A random positive 48-bit integer, safe as a JS number and as the helper's Int64. */
function newInputTag(): number {
  return randomBytes(6).readUIntBE(0, 6) || 1;
}

const entries = new Map<string, Entry>();

/** Apps CoWork never moves a session to: those it never clicks or types into. */
function isRefusedBundle(bundleId: string): boolean {
  const id = bundleId.toLowerCase();
  return takeoverRefusedBundleIds().some((refused) => {
    const entry = refused.toLowerCase();
    return entry.endsWith(".") ? id.startsWith(entry) : id === entry;
  });
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function validate(target: LiveTaskTarget): LiveTaskTarget {
  const { min, max } = LIVE_SESSION_LIMITS.liveIdleMs;
  if (typeof target.taskId !== "string" || !target.taskId)
    throw new RangeError("A live task needs a task id.");
  if (typeof target.bundleId !== "string" || !target.bundleId)
    throw new RangeError("A live task needs the target's bundle id.");
  if (!isPositiveInteger(target.pid) || !isPositiveInteger(target.windowId))
    throw new RangeError("A live task needs the target's pid and window id.");
  if (!Number.isInteger(target.liveIdleMs) || target.liveIdleMs < min || target.liveIdleMs > max)
    throw new RangeError(`liveIdleMs must be an integer from ${min} to ${max}.`);
  const { taskId, bundleId, pid, windowId, liveIdleMs } = target;
  return { taskId, bundleId, pid, windowId, liveIdleMs };
}

function entryFor(
  taskId: string,
  capability: LiveSessionCapability | undefined,
): Entry | undefined {
  const entry = entries.get(taskId);
  return entry && capability !== undefined && entry.capability === capability ? entry : undefined;
}

export const LiveTaskRegistry = {
  /** Binds the task to one window; the returned capability goes only to the controller. */
  register(target: LiveTaskTarget): LiveSessionCapability {
    const checked = validate(target);
    if (entries.has(checked.taskId)) throw new Error("This task already backs a live session.");
    const capability = new LiveSessionCapability(CAPABILITY_BRAND);
    entries.set(checked.taskId, { ...checked, capability, inputTag: newInputTag() });
    return capability;
  },

  /** The session's input tag, for its window watch; undefined without the capability. */
  inputTagFor(taskId: string, capability: LiveSessionCapability | undefined): number | undefined {
    return entryFor(taskId, capability)?.inputTag;
  },

  /**
   * Records that the person allowed CoWork to use their mouse and keyboard for this session.
   * Called by native_app only after the person's own answer to its approval.
   */
  grantTakeover(taskId: string, capability: LiveSessionCapability | undefined): boolean {
    const entry = entryFor(taskId, capability);
    if (!entry) return false;
    entry.takeoverGrantId ??= randomUUID();
    return true;
  },

  /**
   * Moves the session to another app's window, after `native_app` brought that app to the
   * front for it. Only with the takeover grant (the person allowed their mouse and keyboard,
   * which covers changing the app in front), and never to an app CoWork doesn't work in.
   */
  retarget(
    taskId: string,
    capability: LiveSessionCapability | undefined,
    next: { bundleId: unknown; pid: unknown; windowId: unknown },
  ): boolean {
    const entry = entryFor(taskId, capability);
    if (!entry?.takeoverGrantId) return false;
    const { bundleId, pid, windowId } = next;
    if (typeof bundleId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/.test(bundleId))
      return false;
    if (!isPositiveInteger(pid) || !isPositiveInteger(windowId)) return false;
    if (isRefusedBundle(bundleId)) return false;
    entry.bundleId = bundleId;
    entry.pid = pid;
    entry.windowId = windowId;
    return true;
  },

  /** The app and window the session works in now. */
  targetFor(
    taskId: string,
    capability: LiveSessionCapability | undefined,
  ): { bundleId: string; pid: number; windowId: number } | undefined {
    const entry = entryFor(taskId, capability);
    return entry
      ? { bundleId: entry.bundleId, pid: entry.pid, windowId: entry.windowId }
      : undefined;
  },

  /** The session's takeover (grant, tag, idle allowance), or undefined when not granted. */
  takeoverFor(
    taskId: string,
    capability: LiveSessionCapability | undefined,
  ): { grantId: string; inputTag: number; liveIdleMs: number; pid: number } | undefined {
    const entry = entryFor(taskId, capability);
    if (!entry?.takeoverGrantId) return undefined;
    return {
      grantId: entry.takeoverGrantId,
      inputTag: entry.inputTag,
      liveIdleMs: entry.liveIdleMs,
      pid: entry.pid,
    };
  },

  /** Whether the task is a live session's, through its own capability (for the approval). */
  isLiveSession(taskId: string, capability: LiveSessionCapability | undefined): boolean {
    return entryFor(taskId, capability) !== undefined;
  },

  unregister(taskId: string): void {
    entries.delete(taskId);
  },

  has(taskId: string): boolean {
    return entries.has(taskId);
  },

  /** Whether native_app should ask the live-session consent for this app. */
  isLiveTarget(
    taskId: string,
    bundleId: string,
    capability: LiveSessionCapability | undefined,
  ): boolean {
    return entryFor(taskId, capability)?.bundleId === bundleId;
  },

  /**
   * The idle allowance for one action, or undefined. Only the holder of the task's capability
   * acting on the exact watched pid and window gets it; any other window, even of the same
   * app, and any other registry for the task do not.
   */
  liveIdleMsFor(
    taskId: string,
    pid: unknown,
    windowId: unknown,
    capability: LiveSessionCapability | undefined,
  ): number | undefined {
    const entry = entryFor(taskId, capability);
    if (!entry || pid !== entry.pid || windowId !== entry.windowId) return undefined;
    return entry.liveIdleMs;
  },

  /** Tests only. */
  clearForTesting(): void {
    entries.clear();
  },
};
