import { Methods } from "../electron/control-plane/protocol";
import {
  ControlPlaneRequestError,
  type ControlPlaneClient,
  type ControlPlaneFrame,
} from "./control-plane-client";
import { onFirstStopSignal } from "./direct-runtime";
import {
  CliAnswerDisplay,
  extractArrayPayload,
  formatTaskEventFrame,
  isTaskStatusFrame,
  matchesTask,
} from "./format";
import {
  clientStopOutcome,
  describeUserActionStop,
  followedTaskOutcome,
  formatCliTaskOutcome,
  type FollowedTask,
} from "./run-wait";

const POLL_INTERVAL_MS = 1_000;
const MAX_RECONNECTS = 3;

function eventKey(frame: ControlPlaneFrame): string | undefined {
  const payload = frame.payload as Record<string, unknown> | undefined;
  const event =
    payload?.event && typeof payload.event === "object"
      ? (payload.event as Record<string, unknown>)
      : payload;
  if (!event) return undefined;
  const id = event.eventId || event.id;
  if (typeof id === "string" && id) return id;
  return typeof event.seq === "number" ? `seq:${event.seq}` : undefined;
}

/**
 * Events are a live display and a wake-up hint. Only the durable task snapshot can end
 * follow mode. A previous turn's terminal row can still appear in the history of a live run.
 * On disconnect only the read requests are retried, never the command that created the task.
 */
export async function followRemoteTask(
  client: ControlPlaneClient,
  taskId: string,
  options: { limit: number; json: boolean; exitOnInput: boolean },
): Promise<number> {
  if (!taskId) throw new Error("Cannot follow a task without its id.");
  const write = (value: unknown, line: string | null) => {
    if (options.json) process.stdout.write(`${JSON.stringify(value)}\n`);
    else if (line) process.stdout.write(`${line}\n`);
  };
  const seen = new Set<string>();
  const answers = CliAnswerDisplay.forAttachment(taskId, options.json, write);
  const show = (frame: ControlPlaneFrame, historical = false) => {
    const key = eventKey(frame);
    if (key) {
      if (seen.has(key)) return;
      seen.add(key);
      // Bound the de-duplication window to more than a full reconnect history.
      if (seen.size > options.limit * 2 + 256) seen.delete(seen.values().next().value!);
    }
    write(historical ? frame.payload : frame, formatTaskEventFrame(frame, answers));
  };

  let interrupted = false;
  let wake: (() => void) | undefined;
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(finish, ms);
      function finish() {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      }
      wake = finish;
    });
  let buffering = true;
  let checkAgain = false;
  const buffered: ControlPlaneFrame[] = [];
  const off = client.onEvent((frame) => {
    if (interrupted || !matchesTask(frame, taskId)) return;
    if (buffering) {
      buffered.push(frame);
      if (buffered.length > options.limit + 256) show(buffered.shift()!);
      return;
    }
    show(frame);
    if (isTaskStatusFrame(frame, taskId)) {
      checkAgain = true;
      wake?.();
    }
  });
  const removeSignals = onFirstStopSignal(() => {
    interrupted = true;
    wake?.();
    client.close();
  });

  let reconnects = 0;
  try {
    while (!interrupted) {
      try {
        if (buffering) {
          if (reconnects) await client.connect();
          const history = await client.request(Methods.TASK_EVENTS, {
            taskId,
            limit: options.limit,
          });
          if (interrupted) break;
          for (const event of extractArrayPayload<unknown>(history, "events")) {
            const frame: ControlPlaneFrame = { type: "event", event: "task.event", payload: event };
            if (matchesTask(frame, taskId)) show(frame, true);
          }
          for (const frame of buffered.splice(0)) show(frame);
          buffering = false;
        }
        checkAgain = false;
        const { task } = await client.request<{ task: FollowedTask }>(Methods.TASK_GET, { taskId });
        if (interrupted) break;
        if (
          task?.id !== taskId ||
          ![
            "pending",
            "queued",
            "planning",
            "executing",
            "paused",
            "blocked",
            "completed",
            "failed",
            "cancelled",
            "interrupted",
          ].includes(task.status)
        ) {
          throw new Error(`Invalid snapshot for task ${taskId}.`);
        }
        reconnects = 0;
        if (checkAgain) continue;
        const action = describeUserActionStop(task, options);
        const outcome = followedTaskOutcome(
          task,
          action ? String(action.payload.reason) : undefined,
        );
        if (outcome) {
          answers.finishAttachment(action ? undefined : task.resultSummary, task.runId);
          if (action) write(action.payload, action.text);
          write(outcome, formatCliTaskOutcome(outcome));
          return outcome.exitCode;
        }
        // Silent state changes (including a stop on another client) need no final event.
        await wait(POLL_INTERVAL_MS);
      } catch (error) {
        if (interrupted) break;
        if (
          !(error instanceof ControlPlaneRequestError) ||
          error.code !== "DISCONNECTED" ||
          reconnects >= MAX_RECONNECTS
        )
          throw error;
        buffering = true;
        reconnects += 1;
        await wait(250 * 2 ** (reconnects - 1));
      }
    }
    const stop = clientStopOutcome(taskId, "client_interrupted");
    write(stop, formatCliTaskOutcome(stop));
    return stop.exitCode;
  } finally {
    removeSignals();
    off();
  }
}
