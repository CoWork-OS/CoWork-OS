import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
import type { OrchestrationGraphRunStatus, Task } from "../../../shared/types";

const daemon = AgentDaemon.prototype as unknown as {
  projectWorkspaceProjectRun(snapshot: unknown): void;
  shouldResumeTaskOnStartup(task: Task): boolean;
  isTaskOfStoppedWorkspaceProjectRun(task: Task): boolean;
  forkTaskSession(params: { taskId: string }): Promise<Task>;
  wrapUpTask(taskId: string): Promise<void>;
  updateTaskWorkspace(taskId: string, workspaceId: string): Task;
};

const RUN = "run-1";
const root = (extra: Partial<Task> = {}): Task =>
  ({
    id: RUN,
    title: "Launch packet",
    prompt: "Launch packet",
    workspaceId: "ws-1",
    status: "pending",
    createdAt: 1,
    updatedAt: 1,
    agentConfig: { workspaceProjectRun: { projectId: "project-1", runId: RUN } },
    ...extra,
  }) as Task;
const step = (extra: Partial<Task> = {}): Task =>
  ({
    id: "step-1",
    title: "Brief",
    prompt: "Brief",
    workspaceId: "ws-1",
    status: "interrupted",
    createdAt: 1,
    updatedAt: 1,
    agentConfig: { workspaceProjectTask: { projectId: "project-1", runId: RUN, key: "brief" } },
    ...extra,
  }) as Task;

function host(task: Task, runStatus: OrchestrationGraphRunStatus = "running") {
  const update = vi.fn();
  const fake = {
    taskRepo: { findById: (id: string) => (id === task.id ? task : undefined), update },
    logEvent: vi.fn(),
    orchestrationGraphStore: {
      findSnapshotByRunId: (id: string) =>
        id === RUN ? { run: { id: RUN, status: runStatus } } : undefined,
    },
  } as Record<string, unknown>;
  fake.isTaskOfStoppedWorkspaceProjectRun = daemon.isTaskOfStoppedWorkspaceProjectRun.bind(fake);
  return { fake, update };
}

function snapshot(status: OrchestrationGraphRunStatus, nodeStatuses: string[]) {
  return {
    run: { id: RUN, rootTaskId: RUN, workspaceId: "ws-1", status, completedAt: 50 },
    nodes: nodeStatuses.map((nodeStatus, index) => ({ id: `n${index}`, status: nodeStatus })),
  };
}

describe("AgentDaemon workspace project runs", () => {
  it("keeps the run's record pending while it works, even when a task failed", () => {
    const { fake, update } = host(root({ status: "completed" as Task["status"] }));
    daemon.projectWorkspaceProjectRun.call(fake, snapshot("running", ["failed", "running"]));
    expect(update).not.toHaveBeenCalled();

    const pending = host(root({ status: "executing" }));
    daemon.projectWorkspaceProjectRun.call(
      pending.fake,
      snapshot("running", ["failed", "running"]),
    );
    expect(pending.update).toHaveBeenCalledWith(RUN, { status: "pending", error: null });
  });

  it("finishes the record as failed when the run ends with a stopped or failed task", () => {
    const { fake, update } = host(root());
    daemon.projectWorkspaceProjectRun.call(fake, snapshot("failed", ["completed", "cancelled"]));
    expect(update).toHaveBeenCalledWith(
      RUN,
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        completedAt: 50,
        resultSummary: "1 of 2 tasks finished; the others failed, were stopped or were blocked.",
      }),
    );
  });

  it("completes or cancels the record with the run", () => {
    const completed = host(root());
    daemon.projectWorkspaceProjectRun.call(completed.fake, snapshot("completed", ["completed"]));
    expect(completed.update).toHaveBeenCalledWith(
      RUN,
      expect.objectContaining({ status: "completed", terminalStatus: "ok", completedAt: 50 }),
    );
    const cancelled = host(root());
    daemon.projectWorkspaceProjectRun.call(cancelled.fake, snapshot("cancelled", ["cancelled"]));
    expect(cancelled.update).toHaveBeenCalledWith(
      RUN,
      expect.objectContaining({ status: "cancelled", completedAt: 50 }),
    );
    expect(cancelled.update.mock.calls[0][1]).not.toHaveProperty("terminalStatus");
  });

  it("does not resume a task of a stopped run after a restart, but does for a finished run", () => {
    expect(daemon.shouldResumeTaskOnStartup.call(host(step(), "cancelled").fake, step())).toBe(
      false,
    );
    expect(daemon.shouldResumeTaskOnStartup.call(host(step(), "completed").fake, step())).toBe(
      true,
    );
    expect(daemon.shouldResumeTaskOnStartup.call(host(step(), "running").fake, step())).toBe(true);
  });

  it("refuses to branch from, wrap up or move what belongs to a running project", async () => {
    await expect(daemon.forkTaskSession.call(host(root()).fake, { taskId: RUN })).rejects.toThrow(
      "Open one of the project's tasks to branch from it.",
    );
    await expect(daemon.wrapUpTask.call(host(root()).fake, RUN)).rejects.toThrow(
      "Stop the project to end its work.",
    );
    const running = step({ status: "executing" });
    expect(() => daemon.updateTaskWorkspace.call(host(running).fake, running.id, "ws-2")).toThrow(
      "A project's task stays in the project's workspace while the project runs.",
    );
  });
});
