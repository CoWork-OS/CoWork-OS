import { EventEmitter } from "node:events";
import { sanitizeTimelineEventForStorage } from "../../electron/agent/timeline-payload-sanitizer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stoppedRunCases } from "../../shared/__tests__/run-outcome-cases";
import {
  attachCliTask,
  cancelCliTask,
  observeTaskAnswers,
  waitForTerminalTask,
} from "../direct-run";

type DirectArgs = Parameters<typeof waitForTerminalTask>[2];
type Daemon = Parameters<typeof waitForTerminalTask>[0];
type Repo = Parameters<typeof attachCliTask>[0];
type Events = Parameters<typeof attachCliTask>[1];
const args = { command: "run", taskId: "task-1", json: true } as DirectArgs;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function capture() {
  const output: Record<string, unknown>[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    output.push(JSON.parse(String(chunk)));
    return true;
  });
  return output;
}

describe("direct runner and local attachment", () => {
  it("includes the current result in JSON when limited history only contains an earlier run", async () => {
    const rows = capture();
    const task = {
      id: "task-1",
      runId: "current",
      status: "completed",
      terminalStatus: "ok",
      resultSummary: "Saved.",
    };
    const repo = { findById: async () => task } as unknown as Repo;
    const events = {
      findRecentByTaskId: () => [
        {
          id: "old-event",
          taskId: task.id,
          type: "assistant_message",
          payload: { taskRunId: "old", message: "Saved." },
        },
      ],
    } as unknown as Events;
    expect(await attachCliTask(repo, events, { ...args, limit: 1 })).toBe(0);
    expect(rows.map((row) => row.type)).toEqual(["task_event", "result_summary", "task_outcome"]);
    expect(rows[1]).toMatchObject({ taskId: "task-1", runId: "current", message: "Saved." });
  });
  const long = "A".repeat(65_000) + " İzmir ✓";
  const history = () => [
    sanitizeTimelineEventForStorage({
      id: "a",
      schemaVersion: 2,
      timestamp: 1,
      taskId: "task-1",
      type: "assistant_message",
      payload: { message: long, taskRunId: "r" },
    }),
    sanitizeTimelineEventForStorage({
      id: "b",
      schemaVersion: 2,
      timestamp: 2,
      taskId: "task-1",
      type: "task_completed",
      payload: { resultSummary: long, taskRunId: "r" },
    }),
  ];

  it.each([
    ["matching receipt", "r", long, true],
    ["same prefix and length, different ending", "r", long.slice(0, -1) + "X", false],
    ["another run", "new", long, false],
    ["no summary", "r", undefined, false],
  ] as const)(
    "resolves a bounded answer preview only for a %s",
    async (_, runId, resultSummary, match) => {
      const output = capture();
      const task = {
        id: "task-1",
        status: "completed",
        terminalStatus: "ok",
        runId,
        resultSummary,
      };
      const daemon = Object.assign(new EventEmitter(), { getTaskById: async () => task });
      const answers = observeTaskAnswers(daemon, task.id, args, () => false);
      const preview = history()[0].payload as Record<string, unknown>;
      daemon.emit("assistant_message", { taskId: task.id, ...preview });
      await waitForTerminalTask(daemon as unknown as Daemon, task.id, args, undefined, answers);
      expect(output.map((row) => row.type)).toEqual(
        resultSummary ? ["assistant_message", "result_summary"] : ["assistant_message"],
      );
      expect(output[0].message === (match ? long : preview.message)).toBe(true);
      if (resultSummary) expect(output[1].message === resultSummary).toBe(true);
    },
  );

  it.each([false, true])(
    "recovers a long attached answer without losing the original JSON history (json=%s)",
    async (json) => {
      const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      const task = {
        id: "task-1",
        runId: "r",
        status: "completed",
        terminalStatus: "ok",
        resultSummary: long,
      };
      const repo = { findById: async () => task } as unknown as Repo;
      const events = { findRecentByTaskId: history } as unknown as Events;
      expect(await attachCliTask(repo, events, { ...args, json })).toBe(0);
      const lines = output.mock.calls.map(([chunk]) => String(chunk).trim());
      if (json) {
        const rows = lines.map((line) => JSON.parse(line));
        expect(rows.map((row) => row.type)).toEqual([
          "task_event",
          "task_event",
          "result_summary",
          "task_outcome",
        ]);
        expect(rows[2].message === long).toBe(true);
      } else {
        expect(lines).toHaveLength(2);
        expect(lines[0] === long).toBe(true);
        expect(lines[1]).toBe("Completed");
      }
    },
  );
  it.each([
    ["same answer", "run-1", "Yes.\n", ["Yes."]],
    ["distinct summary", "run-1", "Yes. See report.md", ["Yes.", "Yes. See report.md"]],
    ["new run", "run-2", "Yes.", ["Yes.", "Yes."]],
  ] as const)(
    "prints the direct answer once per run and text (%s)",
    async (_, runId, resultSummary, expected) => {
      const output: string[] = [];
      vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
        output.push(String(chunk).trim());
        return true;
      });
      const options = { ...args, json: false };
      const task = {
        id: "task-1",
        status: "completed",
        terminalStatus: "ok",
        runId,
        resultSummary,
      };
      const daemon = Object.assign(new EventEmitter(), { getTaskById: async () => task });
      let done = false;
      const answers = observeTaskAnswers(daemon, task.id, options, () => done);
      daemon.emit("assistant_message", { taskId: task.id, taskRunId: "run-1", message: "Yes." });
      daemon.emit("assistant_message", { taskId: "other", message: "Unrelated" });
      const final = await waitForTerminalTask(
        daemon as unknown as Daemon,
        task.id,
        options,
        undefined,
        answers,
      );
      done = true;
      daemon.emit("assistant_message", { taskId: task.id, message: "Too late" });
      expect(output).toEqual(expected);
      expect(final).toMatchObject({ label: "Completed", exitCode: 0 });
    },
  );

  it("keeps assistant_message and result_summary separate in JSON even when their text is identical", async () => {
    const output = capture();
    const task = { id: "task-1", status: "completed", terminalStatus: "ok", resultSummary: "Yes." };
    const daemon = Object.assign(new EventEmitter(), { getTaskById: async () => task });
    let done = false;
    const answers = observeTaskAnswers(daemon, task.id, args, () => done);
    daemon.emit("assistant_message", { taskId: task.id, message: "Yes." });
    const final = await waitForTerminalTask(
      daemon as unknown as Daemon,
      task.id,
      args,
      undefined,
      answers,
    );
    done = true;
    daemon.emit("assistant_message", { taskId: task.id, message: "Too late" });
    expect(output).toEqual([
      { type: "assistant_message", taskId: task.id, message: "Yes." },
      { type: "result_summary", taskId: task.id, message: "Yes." },
    ]);
    expect(final).toMatchObject({ type: "task_outcome", outcome: "verified", exitCode: 0 });
  });

  it("prints a full local attached answer without repeating it in the terminal event or snapshot", async () => {
    const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const resultSummary = "Answer " + "x".repeat(275);
    const task = { id: "task-1", status: "completed", terminalStatus: "ok", resultSummary };
    const repo = { findById: async () => task } as unknown as Repo;
    const events = {
      findRecentByTaskId: () => [
        {
          id: "a",
          type: "timeline_step_updated",
          payload: { legacyType: "assistant_message", message: resultSummary },
        },
        { id: "b", type: "task_completed", payload: { resultSummary } },
      ],
    } as unknown as Events;
    expect(await attachCliTask(repo, events, { ...args, json: false })).toBe(0);
    const text = output.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(text.split("Answer ")).toHaveLength(2);
    expect(text).toContain(resultSummary);
    expect(text).toMatch(/\nCompleted\n$/);
  });

  it.each(stoppedRunCases)(
    "return the same exit and final record on reload for $label",
    async ({ snapshot, kind, label, exitCode }) => {
      const output = capture();
      const row = {
        ...snapshot,
        id: "task-1",
        runId: "run-2",
        runRevision: 7,
        resultSummary: "Saved draft",
      };
      const getTaskById = vi.fn().mockResolvedValue(row);
      const actual = await waitForTerminalTask({ getTaskById } as unknown as Daemon, row.id, args);
      expect(actual).toMatchObject({
        type: "task_outcome",
        outcome: kind,
        label,
        exitCode,
        successful: kind === "verified",
        runId: "run-2",
        runRevision: 7,
      });
      expect(output.at(-1)).toMatchObject({ type: "result_summary", message: "Saved draft" });
      const repo = { findById: getTaskById } as unknown as Repo;
      const events = { findRecentByTaskId: () => [] } as unknown as Events;
      const signalListeners = process.listenerCount("SIGINT");
      expect(await attachCliTask(repo, events, args)).toBe(exitCode);
      expect(process.listenerCount("SIGINT")).toBe(signalListeners);
      expect(output.at(-1)).toEqual(actual);
    },
  );

  it("waits for automatic verification even with --exit-on-input", async () => {
    vi.useFakeTimers();
    const output = capture();
    const getTaskById = vi
      .fn()
      .mockResolvedValueOnce({
        id: "task-1",
        status: "completed",
        terminalStatus: "awaiting_verification",
      })
      .mockResolvedValueOnce({ id: "task-1", status: "completed", terminalStatus: "ok" });
    const result = waitForTerminalTask({ getTaskById } as unknown as Daemon, "task-1", {
      ...args,
      exitOnInput: true,
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toMatchObject({ outcome: "verified", exitCode: 0 });
    expect(output).toHaveLength(1);
    expect(getTaskById).toHaveBeenCalledTimes(2);
  });

  it("separates a timeout, client interruption and a human pause from a stored result", async () => {
    vi.useFakeTimers();
    capture();
    const daemon = {
      getTaskById: async () => ({
        id: "task-1",
        status: "paused",
        terminalStatus: "needs_user_action",
        awaitingUserInputReasonCode: "skill_parameters",
      }),
    } as unknown as Daemon;
    const timedOut = waitForTerminalTask(daemon, "task-1", { ...args, timeoutMs: 42 });
    await vi.advanceTimersByTimeAsync(42);
    expect(await timedOut).toMatchObject({ outcome: "timed_out", exitCode: 1 });
    expect(await waitForTerminalTask(daemon, "task-1", args, () => true)).toMatchObject({
      outcome: "client_interrupted",
      exitCode: 130,
    });
    expect(
      await waitForTerminalTask(daemon, "task-1", { ...args, exitOnInput: true }),
    ).toMatchObject({ outcome: "needs_action", exitCode: 3, reason: "skill_parameters" });
  });

  it.each([true, false])("only reports cancellation if the transition won (%s)", async (won) => {
    const output = capture();
    const task = {
      id: "task-1",
      status: "executing",
      runRevision: 4,
      runId: "run-2",
      agentConfig: { cli: { owner: "cowork-run", runId: "cli-2", pid: process.pid } },
    };
    const transition = vi.fn().mockResolvedValue(won);
    const repo = { findById: async () => task, transition } as unknown as Repo;
    expect(await cancelCliTask(repo, args)).toBe(won ? 0 : 1);
    expect(transition).toHaveBeenCalledExactlyOnceWith(
      task,
      expect.objectContaining({ status: "cancelled" }),
      expect.objectContaining({ type: "task_cancelled", taskId: task.id }),
    );
    expect(output[0]?.type).toBe(won ? "task_cancelled" : "error");
  });
});
