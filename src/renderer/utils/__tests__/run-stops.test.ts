import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { deriveRunStops, runStopLabel, stoppedMsBetween } from "../run-stops";
import { deriveCommandOutputSessions, deriveSharedTaskEventUiState } from "../task-event-derived";
import { getEffectiveTaskEventType } from "../task-event-compat";
import { resolveInitialTaskTurnTiming } from "../task-turn-timing";

const event = (type: string, timestamp: number, payload: Record<string, unknown> = {}): TaskEvent =>
  ({ id: `${type}-${timestamp}`, taskId: "task", type, timestamp, payload }) as TaskEvent;

const closed = (at: number) =>
  event("task_interrupted", at, {
    message: "Task interrupted by application shutdown. Will resume on restart.",
  });
const output = (at: number, type: string, extra: Record<string, unknown> = {}) =>
  event("command_output", at, { type, command: "sleep 100", commandId: "one", ...extra });

const interrupted = [
  event("user_message", 1_000, { message: "Go" }),
  output(5_000, "start"),
  closed(10_000),
  output(10_100, "end", { exitCode: 137, success: false }),
  event("task_resumed", 70_000, { message: "Resuming task after application restart" }),
  event("assistant_message", 80_000, { message: "Back at it." }),
];

describe("deriveRunStops", () => {
  it("pairs a stop with the run that goes on", () => {
    expect(deriveRunStops(interrupted)).toMatchObject([{ stoppedAt: 10_000, resumedAt: 70_000 }]);
  });

  it("counts a crash from the last sign of life, not from the next start", () => {
    const events = [
      event("tool_call", 5_000),
      event("task_interrupted", 60_000, {
        message: "Task interrupted by unexpected application exit. Will resume on restart.",
      }),
      event("task_resumed", 61_000),
    ];
    expect(deriveRunStops(events)).toMatchObject([{ stoppedAt: 5_000, resumedAt: 61_000 }]);
    expect(runStopLabel(events[1])).toBe("Stopped because CoWork OS quit unexpectedly");
  });

  it("ignores the step from a wait to a run, and a new message", () => {
    expect(
      deriveRunStops([
        event("task_interrupted", 1_000, { reason: "durable_wait_resolved" }),
        event("task_resumed", 1_001),
      ]),
    ).toEqual([]);
    const [stop] = deriveRunStops([
      closed(1_000),
      event("task_resumed", 9_000, { newRunStarted: true }),
    ]);
    expect(stop.resumedAt).toBeUndefined();
  });

  it("measures only the part inside the asked time", () => {
    const stops = deriveRunStops(interrupted);
    expect(stoppedMsBetween(stops, 1_000, Infinity)).toBe(60_000);
    expect(stoppedMsBetween(stops, 40_000, 50_000)).toBe(10_000);
    expect(stoppedMsBetween(stops, 80_000, Infinity)).toBe(0);
  });
});

describe("a stopped and resumed task", () => {
  it("marks the command that was cut off, and no other", () => {
    const [cutOff, later] = deriveCommandOutputSessions([
      ...interrupted,
      output(81_000, "start", { commandId: "two" }),
      output(82_000, "end", { commandId: "two", exitCode: 0, success: true }),
    ]);
    expect(cutOff).toMatchObject({ stopped: true, isRunning: false });
    expect(later.stopped).toBeUndefined();
  });

  it("does not leave a command running that never got an end", () => {
    const [session] = deriveCommandOutputSessions([output(5_000, "start"), closed(10_000)]);
    expect(session).toMatchObject({ stopped: true, isRunning: false });
  });

  it("does not count the time it stood still as work", () => {
    const task = { id: "task", createdAt: 1_000, updatedAt: 80_000, status: "executing" } as const;
    expect(
      resolveInitialTaskTurnTiming({ task, events: interrupted, isTaskWorking: true }).startedAt,
    ).toBe(61_000);
  });

  it("takes the stop out of the duration saved with the end", () => {
    const task = { id: "task", createdAt: 1_000, updatedAt: 81_000, status: "completed" } as const;
    const end = event("task_completed", 81_000, { lastRunDurationMs: 80_000 });
    const events = [...interrupted, end];
    expect(resolveInitialTaskTurnTiming({ task, events, isTaskWorking: false }).durationMs).toBe(
      20_000,
    );
  });

  it.each([
    ["live", false],
    ["inspect", false],
    ["live", true],
  ] as const)("shows both moments in the %s transcript (Verbose: %s)", (mode, verboseSteps) => {
    const { baseTimelineItems } = deriveSharedTaskEventUiState({
      rawEvents: interrupted,
      task: null,
      workspace: null,
      verboseSteps,
      projectionMode: mode,
    });
    const shown = baseTimelineItems.flatMap((item) => (item.kind === "event" ? [item.event] : []));
    expect(shown.map(getEffectiveTaskEventType)).toEqual([
      "user_message",
      "task_interrupted",
      "task_resumed",
      "assistant_message",
    ]);
    expect(shown[2].payload.stoppedForMs).toBe(60_000);
  });
});
