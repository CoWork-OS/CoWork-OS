import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForTerminalTask } from "../src/cli/direct-run";

type Daemon = Parameters<typeof waitForTerminalTask>[0];
type Args = Parameters<typeof waitForTerminalTask>[2];

// Exercise the exported loop with a fake daemon. No CLI runtime or user profile is started.
const wait = (daemon: object, taskId: string, args: Partial<Args>, stopped?: () => boolean) =>
  waitForTerminalTask(
    daemon as Daemon,
    taskId,
    { command: "run", prompt: "", cwd: ".", json: true, ...args },
    stopped,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

function daemonWith(task: Record<string, unknown>) {
  return { getTaskById: vi.fn(async () => ({ id: "task-1", ...task })) };
}

describe("cowork run wait loop", () => {
  it("stops at an unavailable access profile instead of waiting forever", async () => {
    const writeEvent = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const daemon = daemonWith({
      status: "paused",
      terminalStatus: "needs_user_action",
      awaitingUserInputReasonCode: "access_profile_unavailable",
      error: "The selected access profile is unavailable.",
    });

    const runArgs = {};

    await expect(wait(daemon, "task-1", runArgs)).resolves.toMatchObject({
      outcome: "needs_action",
      exitCode: 3,
    });
    expect(JSON.parse(String(writeEvent.mock.calls.at(-1)?.[0]))).toEqual({
      type: "needs_user_action",
      reason: "access_profile_unavailable",
      taskId: "task-1",
      message: "The selected access profile is unavailable.",
    });
  });

  it("stops at a question only with --exit-on-input", async () => {
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const question = {
      status: "paused",
      terminalStatus: "needs_user_action",
      awaitingUserInputReasonCode: "skill_parameters",
    };

    await expect(
      wait(daemonWith(question), "task-1", { exitOnInput: true }),
    ).resolves.toMatchObject({ outcome: "needs_action", exitCode: 3 });
    await expect(wait(daemonWith(question), "task-1", { timeoutMs: 30 })).resolves.toMatchObject({
      outcome: "timed_out",
      exitCode: 1,
    });
  });

  it("ends a task that never finishes at --timeout-ms", async () => {
    const started = Date.now();

    await expect(
      wait(daemonWith({ status: "executing" }), "task-1", { timeoutMs: 40 }),
    ).resolves.toMatchObject({ outcome: "timed_out", exitCode: 1 });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("returns the terminal status of a finished task", async () => {
    await expect(
      wait(daemonWith({ status: "completed", terminalStatus: "ok" }), "task-1", {
        timeoutMs: 1000,
      }),
    ).resolves.toMatchObject({ outcome: "verified", exitCode: 0 });
  });
});
