import { describe, expect, it, vi } from "vitest";
import type { WorkspaceProjectRepository } from "../../database/repository-facades";
import { WorkspaceProjectService } from "../WorkspaceProjectService";

const project = {
  id: "project-1",
  workspaceId: "ws-1",
  name: "Launch packet",
  goal: "Ship Friday",
  status: "active" as const,
  createdAt: 1,
  updatedAt: 1,
};
const plan = {
  id: "plan-1",
  projectId: "project-1",
  revision: 1,
  name: "Launch packet",
  goal: "Ship Friday",
  tasks: [
    {
      key: "brief",
      title: "Brief",
      instructions: "Write it.",
      output: "brief.md",
      delivery: { version: 1, kind: "file", path: "brief.md" } as const,
      check: "brief.md exists",
      dependsOn: [],
    },
  ],
  createdAt: 1,
};
const run = {
  id: "11111111-1111-4111-8111-111111111111",
  projectId: "project-1",
  planId: "plan-1",
  planRevision: 1,
  rootTaskId: "11111111-1111-4111-8111-111111111111",
  createdAt: 2,
};

function setup(overrides: Partial<Record<keyof WorkspaceProjectRepository, unknown>> = {}) {
  const repo = {
    findById: vi.fn(async () => project),
    findByWorkspace: vi.fn(async () => project),
    enable: vi.fn(),
    latestPlan: vi.fn(async () => plan),
    findPlan: vi.fn(async () => plan),
    savePlan: vi.fn(async (input) => ({ ...plan, id: input.id, tasks: input.tasks })),
    findRun: vi.fn(async () => undefined),
    latestRun: vi.fn(async () => run),
    startRun: vi.fn(async () => ({ created: true, run })),
    overviewRecords: vi.fn(async () => ({
      project,
      plan,
      run,
      runPlan: plan,
      graphRun: { id: run.id, status: "running" as const },
      nodes: [],
      tasks: [],
      approvals: [],
      inputRequests: [],
    })),
    ...overrides,
  } as unknown as WorkspaceProjectRepository;
  const runtime = {
    getEffectiveWorkspaceForTask: vi.fn(() => undefined),
    adoptWorkspaceProjectRun: vi.fn(async () => undefined),
    cancelTask: vi.fn(async () => undefined),
  };
  return { repo, runtime, service: new WorkspaceProjectService(repo, runtime, () => 10) };
}

describe("WorkspaceProjectService", () => {
  it("starts a run and hands it to the runtime", async () => {
    const { repo, runtime, service } = setup();
    await expect(
      service.start({ projectId: "project-1", planId: "plan-1", requestId: run.id }),
    ).resolves.toEqual({ run, created: true });
    expect(vi.mocked(repo.startRun).mock.calls[0][0]).toMatchObject({
      requestId: run.id,
      rootTask: { status: "pending", agentConfig: { workspaceProjectRun: { runId: run.id } } },
      graph: { run: { id: run.id, kind: "workspace_project" } },
    });
    expect(runtime.adoptWorkspaceProjectRun).toHaveBeenCalledWith(run.id, true);
  });

  it("returns the run a repeated request already started without writing again", async () => {
    const { repo, runtime, service } = setup({ findRun: vi.fn(async () => run) });
    await expect(
      service.start({ projectId: "project-1", planId: "plan-1", requestId: run.id }),
    ).resolves.toEqual({ run, created: false });
    expect(repo.startRun).not.toHaveBeenCalled();
    expect(runtime.adoptWorkspaceProjectRun).toHaveBeenCalledWith(run.id, false);
    await expect(
      service.start({ projectId: "project-1", planId: "plan-2", requestId: run.id }),
    ).rejects.toThrow("This request was already used for different work.");
  });

  it("checks a plan before saving it", async () => {
    const { repo, service } = setup();
    await expect(
      service.savePlan({
        projectId: "project-1",
        baseRevision: 1,
        tasks: [{ ...plan.tasks[0], dependsOn: ["brief"] }],
      }),
    ).rejects.toThrow('"Brief" cannot depend on itself.');
    expect(repo.savePlan).not.toHaveBeenCalled();
  });

  it("stops only a run that is still going", async () => {
    const { runtime, service } = setup();
    await service.stop("project-1");
    expect(runtime.cancelTask).toHaveBeenCalledWith(run.rootTaskId);

    const finished = setup({
      overviewRecords: vi.fn(async () => ({
        project,
        plan,
        run,
        runPlan: plan,
        graphRun: { id: run.id, status: "completed" as const },
        nodes: [],
        tasks: [],
        approvals: [],
        inputRequests: [],
      })),
    });
    await expect(finished.service.stop("project-1")).rejects.toThrow(
      "This project has no work running.",
    );
  });
});
