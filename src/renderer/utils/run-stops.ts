import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

/** A time in which a task did not run because CoWork stopped it: the app closed, or it hung. */
export interface RunStop {
  stopEventId: string;
  /** The last moment the task is known to have run. */
  stoppedAt: number;
  /** When the stop was recorded. After a crash that is the next start of the app. */
  recordedAt: number;
  resumeEventId?: string;
  resumedAt?: number;
}

/**
 * The daemon also passes through "interrupted" on its way from a wait to a run, for example when
 * an approval is answered after a restart. Those give a reason; nothing was running then.
 */
function isRealStop(event: TaskEvent): boolean {
  if (getEffectiveTaskEventType(event) !== "task_interrupted") return false;
  const reason = event.payload?.reason;
  return reason === undefined || reason === null || reason === "watchdog";
}

const isCrash = (event: TaskEvent): boolean =>
  /\bunexpected\b/i.test(String(event.payload?.message ?? ""));

/** The stops of one task, oldest first. The events must be in order of time. */
export function deriveRunStops(events: readonly TaskEvent[]): RunStop[] {
  const stops: RunStop[] = [];
  let open: RunStop | undefined;
  let lastRunningAt = 0;
  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    if (isRealStop(event)) {
      // A second record of the same stop: the app closed, then found the task on its next start.
      if (open) continue;
      open = {
        stopEventId: event.id,
        stoppedAt: isCrash(event) && lastRunningAt > 0 ? lastRunningAt : event.timestamp,
        recordedAt: event.timestamp,
      };
      stops.push(open);
    } else if (open && type === "task_resumed") {
      // A new message starts a new run: that is an answer to the stop, not its end.
      if (event.payload?.newRunStarted !== true) {
        open.resumeEventId = event.id;
        open.resumedAt = event.timestamp;
      }
      open = undefined;
    } else if (type === "user_message") {
      open = undefined;
    }
    lastRunningAt = Math.max(lastRunningAt, event.timestamp);
  }
  return stops;
}

/** How long the task stood still between two moments. */
export function stoppedMsBetween(stops: readonly RunStop[], from: number, to: number): number {
  let total = 0;
  for (const { stoppedAt, resumedAt } of stops) {
    if (resumedAt === undefined) continue;
    total += Math.max(0, Math.min(to, resumedAt) - Math.max(from, stoppedAt));
  }
  return total;
}

/** Whether a command that started at `startedAt` was cut off by a stop. */
export function wasCutOff(
  stops: readonly RunStop[],
  command: { startedAt: number; endedAt?: number },
): boolean {
  return stops.some(
    (stop) =>
      command.startedAt <= stop.recordedAt &&
      // The end of a command that the stop killed is recorded just after the stop itself.
      (command.endedAt === undefined || command.endedAt >= stop.recordedAt) &&
      (command.endedAt === undefined ||
        stop.resumedAt === undefined ||
        command.endedAt <= stop.resumedAt),
  );
}

/** The transcript line for a stop. */
export function runStopLabel(event: TaskEvent): string {
  if (event.payload?.reason === "watchdog") return "Stopped because it was not responding";
  const message = String(event.payload?.message ?? "");
  if (isCrash(event)) return "Stopped because CoWork OS quit unexpectedly";
  return /\bshutdown\b/i.test(message) ? "Stopped because CoWork OS was closed" : "Stopped";
}
