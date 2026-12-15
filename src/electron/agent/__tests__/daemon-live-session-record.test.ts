import { describe, expect, it, vi } from "vitest";
import { AgentDaemon, LIVE_SESSION_RECORD_MESSAGE } from "../daemon";

const liveTask = {
  id: "live-1",
  title: "Live · Notes",
  prompt: "Live session in Notes",
  status: "executing",
  source: "manual",
  workspaceId: "ws-1",
  promptProvenance: "user_spoken",
  agentConfig: { liveSession: true },
};

function daemonWith(task: Record<string, unknown>) {
  const startTask = vi.fn();
  const commitRunTransition = vi.fn(() => true);
  const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: { findById: vi.fn(() => task), update: vi.fn() },
    activeTasks: new Map(),
    queueManager: { isQueued: () => false },
    pendingRetries: new Map(),
    interruptedDiscards: new Set(),
    shutdownRequested: false,
    startTask,
    commitRunTransition,
    logEvent: vi.fn(),
    findUnverifiedToolAttempts: () => [],
    getTaskEventsForReplay: () => [],
  }) as AgentDaemon & Record<string, Any>;
  return { daemon, startTask, commitRunTransition };
}

describe("a live session's task record", () => {
  it("takes no follow-up message", async () => {
    const { daemon } = daemonWith(liveTask);
    await expect(daemon.sendMessage("live-1", "and also do this")).rejects.toThrow(
      LIVE_SESSION_RECORD_MESSAGE,
    );
  });

  it("is never resumed", async () => {
    const { daemon, commitRunTransition } = daemonWith({ ...liveTask, status: "paused" });
    await expect(daemon.resumeTask("live-1")).rejects.toThrow(LIVE_SESSION_RECORD_MESSAGE);
    expect(commitRunTransition).not.toHaveBeenCalled();
  });

  it("is never forked or retried as a copy", async () => {
    const { daemon, startTask } = daemonWith(liveTask);
    await expect(daemon.forkTaskSession({ taskId: "live-1" })).rejects.toThrow(
      LIVE_SESSION_RECORD_MESSAGE,
    );
    expect(startTask).not.toHaveBeenCalled();
  });

  it("is not resumed by an approval answered after its session ended", async () => {
    const { daemon, commitRunTransition } = daemonWith({ ...liveTask, status: "paused" });
    await (
      daemon as unknown as { resumeTaskAfterDurableWait(id: string, m?: string): Promise<void> }
    ).resumeTaskAfterDurableWait("live-1", "answer");
    expect(commitRunTransition).not.toHaveBeenCalled();
  });

  it("is left to its controller by the watchdog", async () => {
    const { daemon, commitRunTransition, startTask } = daemonWith(liveTask);
    expect(await daemon.recoverTaskForWatchdog("live-1", "stalled")).toBe(false);
    expect(await daemon.requeueTaskForWatchdog("live-1", "stalled")).toBe(false);
    expect(commitRunTransition).not.toHaveBeenCalled();
    expect(startTask).not.toHaveBeenCalled();
  });

  it("never gets an executor, whatever path tries to start it", async () => {
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      shutdownRequested: false,
    }) as AgentDaemon;
    await expect(daemon.startTask(liveTask as never)).rejects.toThrow(LIVE_SESSION_RECORD_MESSAGE);
  });
});
