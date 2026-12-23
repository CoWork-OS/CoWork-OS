import { randomUUID } from "crypto";
import type { Task, Workspace } from "../../shared/types";
import type {
  ProjectAcceptance,
  ProjectAcceptRequest,
  ProjectPreview,
  ProjectPreviewRequest,
  ProjectRevision,
} from "../../shared/project-delivery";
import { assertProjectFileContents, readProjectFile } from "./project-delivery";
import {
  buildProjectTaskPrompt,
  deriveWorkspaceProjectOverview,
  isValidProjectDueAt,
  normalizeProjectBrief,
  normalizeProjectPlanTasks,
  PROJECT_MAX_PARALLEL,
  type WorkspaceProject,
  type WorkspaceProjectEnableRequest,
  type WorkspaceProjectOverview,
  type WorkspaceProjectPlan,
  type WorkspaceProjectSavePlanRequest,
  type WorkspaceProjectStartRequest,
  type WorkspaceProjectStartResult,
} from "../../shared/workspace-project";
import { USER_TYPED_TASK_PROMPT } from "../agent/task-prompt-provenance";
import type { WorkspaceProjectRepository } from "../database/repository-facades";
import type { WorkspaceProjectStartInput } from "../database/workspace-project-sql";

export interface WorkspaceProjectRuntime {
  getEffectiveWorkspaceForTask(taskId: string): Workspace | undefined;
  /** Give a committed run's root its projections and start the graph. */
  adoptWorkspaceProjectRun(runId: string, created: boolean): Promise<void>;
  /** Cancel a task; for a run's root this cancels the graph and what it started. */
  cancelTask(taskId: string): Promise<void>;
}

/**
 * The graph a plan revision runs as. Node ids derive from the Start request, so the same request
 * always names the same nodes. Each node starts as a top-level task in the project's workspace
 * (a `local_role` node without a parent), which startup resumes after a restart.
 */
export function buildWorkspaceProjectGraph(
  project: WorkspaceProject,
  plan: WorkspaceProjectPlan,
  requestId: string,
): WorkspaceProjectStartInput["graph"] {
  const nodeId = (key: string) => `${requestId}:${key}`;
  return {
    run: {
      id: requestId,
      rootTaskId: requestId,
      workspaceId: project.workspaceId,
      kind: "workspace_project",
      status: "running",
      maxParallel: PROJECT_MAX_PARALLEL,
      metadata: { projectId: project.id, planId: plan.id, planRevision: plan.revision },
    },
    nodes: plan.tasks.map((task) => ({
      id: nodeId(task.key),
      key: task.key,
      title: task.title,
      prompt: buildProjectTaskPrompt(plan, task),
      kind: "child_task",
      status: "pending",
      dispatchTarget: "local_role",
      agentConfig: {
        executionMode: "execute",
        allowUserInput: true,
        humanInputPolicy: "structured_plan",
        workspaceProjectTask: {
          projectId: project.id,
          runId: requestId,
          key: task.key,
          ...(task.delivery?.kind === "file" ? { filePath: task.delivery.path } : {}),
        },
      },
      metadata: {
        projectId: project.id,
        planId: plan.id,
        output: task.output,
        check: task.check,
        delivery: task.delivery,
      },
    })),
    edges: plan.tasks.flatMap((task) =>
      task.dependsOn.map((dependency) => ({
        fromNodeId: nodeId(dependency),
        toNodeId: nodeId(task.key),
      })),
    ),
  };
}

/** The run's record in the workspace's task list. The graph does its work; it never runs. */
export function buildWorkspaceProjectRootTask(
  project: WorkspaceProject,
  plan: WorkspaceProjectPlan,
  requestId: string,
): WorkspaceProjectStartInput["rootTask"] {
  const root: WorkspaceProjectStartInput["rootTask"] = {
    title: project.name,
    prompt: plan.goal,
    workspaceId: project.workspaceId,
    sessionId: requestId,
    status: "pending",
    // The person typed the project's goal in the desktop.
    ...USER_TYPED_TASK_PROMPT,
    agentConfig: { workspaceProjectRun: { projectId: project.id, runId: requestId } },
  } satisfies Partial<Task>;
  return root;
}

function revisionKey(ref: ProjectRevision, digest: string) {
  return JSON.stringify([
    ref.projectId,
    ref.runId,
    ref.taskKey,
    ref.taskId,
    ref.artifactId,
    ref.path,
    ref.sha256,
    digest,
  ]);
}

export class WorkspaceProjectService {
  /** A local preview authorizes review of that one version, never a future path lookup. */
  private readonly openReviews = new Map<string, string>();

  constructor(
    private readonly repo: WorkspaceProjectRepository,
    private readonly runtime: WorkspaceProjectRuntime,
    private readonly now: () => number = Date.now,
  ) {}

  async getForWorkspace(workspaceId: string): Promise<WorkspaceProjectOverview | null> {
    const project = await this.repo.findByWorkspace(workspaceId);
    return project ? await this.overview(project.id) : null;
  }

  async enable(request: WorkspaceProjectEnableRequest): Promise<WorkspaceProjectOverview> {
    const brief = normalizeProjectBrief(request);
    if (request.dueAt != null && !isValidProjectDueAt(request.dueAt)) {
      throw new Error("Choose a real due date.");
    }
    const { project } = await this.repo.enable({
      id: randomUUID(),
      workspaceId: request.workspaceId,
      name: brief.name,
      goal: brief.goal,
      ...(isValidProjectDueAt(request.dueAt) ? { dueAt: request.dueAt } : {}),
      at: this.now(),
    });
    return await this.overview(project.id);
  }

  async savePlan(request: WorkspaceProjectSavePlanRequest): Promise<WorkspaceProjectPlan> {
    const project = await this.requireProject(request.projectId);
    const brief = normalizeProjectBrief({
      name: project.name,
      goal: request.goal ?? project.goal,
      constraints: request.constraints,
    });
    return await this.repo.savePlan({
      id: randomUUID(),
      projectId: project.id,
      baseRevision: request.baseRevision,
      goal: brief.goal,
      ...(brief.constraints ? { constraints: brief.constraints } : {}),
      tasks: normalizeProjectPlanTasks(request.tasks),
      at: this.now(),
    });
  }

  /**
   * Start the reviewed plan revision. The same request id always returns the run it started,
   * including after a restart; the graph's reconciliation loop dispatches each task once.
   */
  async start(request: WorkspaceProjectStartRequest): Promise<WorkspaceProjectStartResult> {
    const existing = await this.repo.findRun(request.requestId);
    if (existing) {
      if (existing.projectId !== request.projectId || existing.planId !== request.planId) {
        throw new Error("This request was already used for different work.");
      }
      await this.runtime.adoptWorkspaceProjectRun(existing.id, false);
      return { run: existing, created: false };
    }
    const project = await this.requireProject(request.projectId);
    const plan = await this.repo.findPlan(request.planId);
    if (!plan || plan.projectId !== project.id) {
      throw new Error("The plan changed since you reviewed it. Review the latest plan.");
    }
    // The stored plan was checked when saved; check again so an older row cannot start a loop.
    const tasks = normalizeProjectPlanTasks(plan.tasks);
    const outcome = await this.repo.startRun({
      projectId: project.id,
      planId: plan.id,
      requestId: request.requestId,
      rootTask: buildWorkspaceProjectRootTask(project, plan, request.requestId),
      graph: buildWorkspaceProjectGraph(project, { ...plan, tasks }, request.requestId),
      at: this.now(),
    });
    await this.runtime.adoptWorkspaceProjectRun(outcome.run.id, outcome.created);
    return { run: outcome.run, created: outcome.created };
  }

  private async readRevision(request: ProjectRevision) {
    const { workspaceId, delivery, check, history } = await this.repo.revisionContext(request);
    const workspace = this.runtime.getEffectiveWorkspaceForTask(request.taskId);
    if (!workspace || workspace.id !== workspaceId)
      throw new Error("The project workspace changed.");
    return { ...readProjectFile(workspace, delivery), delivery, check, history };
  }

  async preview(request: ProjectPreviewRequest): Promise<ProjectPreview> {
    const { bytes, sha256, delivery, check, history } = await this.readRevision(request);
    const result = { reviewedSha256: sha256, changed: sha256 !== request.sha256, check, history };
    try {
      assertProjectFileContents(bytes, delivery);
    } catch (error) {
      return {
        ...result,
        issue: error instanceof Error ? error.message : "The file failed its output check.",
      };
    }
    if ((request.reviewSha256 ?? request.sha256) !== sha256) return result;
    const reviewId = randomUUID();
    // Bound lifetime to the host session and cap abandoned previews. No contents are retained.
    if (this.openReviews.size >= 64) this.openReviews.delete(this.openReviews.keys().next().value!);
    this.openReviews.set(reviewId, revisionKey(request, sha256));
    return { ...result, content: { bytes: new Uint8Array(bytes), reviewId } };
  }

  async accept(request: ProjectAcceptRequest): Promise<ProjectAcceptance> {
    const key = this.openReviews.get(request.reviewId);
    if (!key || key !== revisionKey(request, request.reviewedSha256)) {
      throw new Error("Open this revision and review it before accepting.");
    }
    this.openReviews.delete(request.reviewId);
    const { bytes, sha256, delivery } = await this.readRevision(request);
    if (sha256 !== request.reviewedSha256) {
      throw new Error(
        "The file changed after preview. Review the current revision before accepting.",
      );
    }
    assertProjectFileContents(bytes, delivery);
    return await this.repo.acceptRevision(request, sha256, this.now());
  }

  /** Stop the project's running work. Finished tasks and their files stay as they are. */
  async stop(projectId: string): Promise<WorkspaceProjectOverview> {
    const before = await this.overview(projectId);
    if (!before.run || before.runStatus !== "running") {
      throw new Error("This project has no work running.");
    }
    await this.runtime.cancelTask(before.run.rootTaskId);
    return await this.overview(projectId);
  }

  async overview(projectId: string): Promise<WorkspaceProjectOverview> {
    const records = await this.repo.overviewRecords(projectId);
    if (!records) throw new Error("This project no longer exists.");
    return deriveWorkspaceProjectOverview(records);
  }

  private async requireProject(projectId: string): Promise<WorkspaceProject> {
    const project = await this.repo.findById(projectId);
    if (!project) throw new Error("This project no longer exists.");
    if (project.status !== "active") throw new Error("This project is archived.");
    return project;
  }
}
