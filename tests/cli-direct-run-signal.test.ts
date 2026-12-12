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

describe("cowork run wait loop after a signal", () => {
  it("stops without reading the task once a signal has been handled", async () => {
    const daemon = { getTaskById: vi.fn(async () => ({ id: "task-1", status: "executing" })) };

    await expect(wait(daemon, "task-1", {}, () => true)).resolves.toMatchObject({
      outcome: "client_interrupted",
      exitCode: 130,
    });
    expect(daemon.getTaskById).not.toHaveBeenCalled();
  });

  it("prints nothing for a read that finishes after the signal", async () => {
    const writeEvent = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const writeError = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    let interrupted = false;
    const daemon = {
      // The signal handler cancels the task while this read is in flight.
      getTaskById: vi.fn(async () => {
        interrupted = true;
        return { id: "task-1", status: "cancelled", error: "Task was cancelled" };
      }),
    };

    await expect(wait(daemon, "task-1", {}, () => interrupted)).resolves.toMatchObject({
      outcome: "client_interrupted",
      exitCode: 130,
    });
    expect(writeEvent).not.toHaveBeenCalled();
    expect(writeError).not.toHaveBeenCalled();
  });

  it("still returns the terminal status of a run nobody interrupted", async () => {
    const daemon = {
      getTaskById: vi.fn(async () => ({ id: "task-1", status: "completed", terminalStatus: "ok" })),
    };

    await expect(wait(daemon, "task-1", {})).resolves.toMatchObject({
      outcome: "verified",
      exitCode: 0,
    });
  });
});
