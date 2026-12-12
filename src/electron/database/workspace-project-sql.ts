import type Database from "better-sqlite3";
import { isDeepStrictEqual } from "node:util";
import { normalizeProjectPlanTasks } from "../../shared/workspace-project";
import {
  projectDeliverySchema,
  SHA256_PATTERN,
  type ProjectAcceptance,
  type ProjectEvidence,
  type ProjectRevision,
} from "../../shared/project-delivery";
import {
  isTempWorkspaceId,
  type OrchestrationGraphNode,
  type OrchestrationGraphRun,
  type Task,
} from "../../shared/types";
import type {
  WorkspaceProject,
  WorkspaceProjectOverviewRecords,
  WorkspaceProjectPlan,
  WorkspaceProjectPlanTask,
  WorkspaceProjectRun,
} from "../../shared/workspace-project";
import { OrchestrationGraphStore } from "../agent/orchestration/OrchestrationGraphRepository";
import { ApprovalStore, InputRequestStore, TaskStore, WorkspaceStore } from "./repositories";

/**
 * Workspace projects (see shared/workspace-project.ts): the project record, its immutable plan
 * revisions, and the runs started from them. Runs only as storage-domain units behind the
 * async `WorkspaceProjectRepository` facade in repository-facades.ts.
 *
 * Starting a run writes the run's root task, its orchestration graph and the run record in one
 * transaction, so a repeated Start or a crash part way never leaves a second run or an orphan.
 */

type Row = Record<string, unknown>;
type GraphInsert = Parameters<OrchestrationGraphStore["createRun"]>[0];

export interface WorkspaceProjectStartInput {
  projectId: string;
  planId: string;
  /** The Start action's id: the run id, the root task id and the prefix of the node ids. */
  requestId: string;
  rootTask: Omit<Task, "id" | "createdAt" | "updatedAt">;
  graph: GraphInsert;
  at: number;
}

export type WorkspaceProjectStartOutcome =
  | { created: true; run: WorkspaceProjectRun }
  | { created: false; run: WorkspaceProjectRun };

function projectFromRow(row: Row): WorkspaceProject {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    goal: String(row.goal),
    ...(typeof row.due_at === "number" ? { dueAt: row.due_at } : {}),
    status: row.status === "archived" ? "archived" : "active",
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function planFromRow(row: Row): WorkspaceProjectPlan {
  const brief = JSON.parse(String(row.brief_json)) as {
    name: string;
    goal: string;
    constraints?: string;
    dueAt?: number;
  };
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    revision: Number(row.revision),
    name: brief.name,
    goal: brief.goal,
    ...(brief.constraints ? { constraints: brief.constraints } : {}),
    ...(typeof brief.dueAt === "number" ? { dueAt: brief.dueAt } : {}),
    tasks: JSON.parse(String(row.tasks_json)) as WorkspaceProjectPlanTask[],
    createdAt: Number(row.created_at),
  };
}

function runFromRow(row: Row): WorkspaceProjectRun {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    planId: String(row.plan_id),
    planRevision: Number(row.revision),
    rootTaskId: String(row.root_task_id),
    createdAt: Number(row.created_at),
  };
}

const RUN_SELECT = `SELECT r.*, p.revision FROM workspace_project_runs r
  JOIN workspace_project_plans p ON p.id = r.plan_id`;

export class WorkspaceProjectStore {
  constructor(private readonly db: Database.Database) {}

  findById(id: string): WorkspaceProject | undefined {
    const row = this.db.prepare("SELECT * FROM workspace_projects WHERE id = ?").get(id) as
      | Row
      | undefined;
    return row ? projectFromRow(row) : undefined;
  }

  findByWorkspace(workspaceId: string): WorkspaceProject | undefined {
    const row = this.db
      .prepare("SELECT * FROM workspace_projects WHERE workspace_id = ?")
      .get(workspaceId) as Row | undefined;
    return row ? projectFromRow(row) : undefined;
  }

  /** Make the workspace a project, or return the project it already is. */
  enable(input: {
    id: string;
    workspaceId: string;
    name: string;
    goal: string;
    dueAt?: number;
    at: number;
  }): { project: WorkspaceProject; created: boolean } {
    return this.db
      .transaction(() => {
        const existing = this.findByWorkspace(input.workspaceId);
        if (existing) return { project: existing, created: false };
        const workspace = new WorkspaceStore(this.db).findById(input.workspaceId);
        if (!workspace || workspace.isTemp || isTempWorkspaceId(workspace.id)) {
          throw new Error("Choose a saved local workspace.");
        }
        this.db
          .prepare(
            `INSERT INTO workspace_projects
               (id, workspace_id, name, goal, due_at, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
          )
          .run(
            input.id,
            input.workspaceId,
            input.name,
            input.goal,
            input.dueAt ?? null,
            input.at,
            input.at,
          );
        return { project: this.findById(input.id)!, created: true };
      })
      .immediate();
  }

  latestPlan(projectId: string): WorkspaceProjectPlan | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM workspace_project_plans WHERE project_id = ? ORDER BY revision DESC LIMIT 1",
      )
      .get(projectId) as Row | undefined;
    return row ? planFromRow(row) : undefined;
  }

  findPlan(planId: string): WorkspaceProjectPlan | undefined {
    const row = this.db
      .prepare("SELECT * FROM workspace_project_plans WHERE id = ?")
      .get(planId) as Row | undefined;
    return row ? planFromRow(row) : undefined;
  }

  /**
   * Save a new plan revision. Refused when someone saved another revision after `baseRevision`,
   * so an edit never silently replaces a plan the person has not seen.
   */
  savePlan(input: {
    id: string;
    projectId: string;
    baseRevision: number;
    goal?: string;
    constraints?: string;
    tasks: WorkspaceProjectPlanTask[];
    at: number;
  }): WorkspaceProjectPlan {
    return this.db
      .transaction(() => {
        const project = this.findById(input.projectId);
        if (!project) throw new Error("This project no longer exists.");
        if (project.status !== "active") throw new Error("This project is archived.");
        const current = this.latestPlan(project.id)?.revision ?? 0;
        if (current !== input.baseRevision) {
          throw new Error("The plan changed since you opened it. Review the latest plan.");
        }
        const goal = input.goal ?? project.goal;
        if (goal !== project.goal) {
          this.db
            .prepare("UPDATE workspace_projects SET goal = ?, updated_at = ? WHERE id = ?")
            .run(goal, input.at, project.id);
        }
        const brief = {
          name: project.name,
          goal,
          ...(input.constraints ? { constraints: input.constraints } : {}),
          ...(project.dueAt !== undefined ? { dueAt: project.dueAt } : {}),
        };
        this.db
          .prepare(
            `INSERT INTO workspace_project_plans
               (id, project_id, revision, brief_json, tasks_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.id,
            project.id,
            current + 1,
            JSON.stringify(brief),
            JSON.stringify(normalizeProjectPlanTasks(input.tasks)),
            input.at,
          );
        return this.findPlan(input.id)!;
      })
      .immediate();
  }

  findRun(runId: string): WorkspaceProjectRun | undefined {
    const row = this.db.prepare(`${RUN_SELECT} WHERE r.id = ?`).get(runId) as Row | undefined;
    return row ? runFromRow(row) : undefined;
  }

  latestRun(projectId: string): WorkspaceProjectRun | undefined {
    const row = this.db
      .prepare(
        `${RUN_SELECT} WHERE r.project_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1`,
      )
      .get(projectId) as Row | undefined;
    return row ? runFromRow(row) : undefined;
  }

  /**
   * Start a plan revision: the root task, the orchestration graph and the run record together.
   * Repeating a request returns the run it started. A different request is refused while the
   * project already has a run going, or when the plan is not the latest revision.
   */
  startRun(input: WorkspaceProjectStartInput): WorkspaceProjectStartOutcome {
    return this.db
      .transaction((): WorkspaceProjectStartOutcome => {
        const repeated = this.findRun(input.requestId);
        if (repeated) {
          if (repeated.projectId !== input.projectId || repeated.planId !== input.planId) {
            throw new Error("This request was already used for different work.");
          }
          return { created: false, run: repeated };
        }
        if (new TaskStore(this.db).findById(input.requestId)) {
          throw new Error("This request was already used for different work.");
        }
        const project = this.findById(input.projectId);
        if (!project) throw new Error("This project no longer exists.");
        if (project.status !== "active") throw new Error("This project is archived.");
        const workspace = new WorkspaceStore(this.db).findById(project.workspaceId);
        if (!workspace || workspace.isTemp || isTempWorkspaceId(workspace.id)) {
          throw new Error("This project's workspace is no longer available.");
        }
        const plan = this.latestPlan(project.id);
        if (!plan || plan.id !== input.planId) {
          throw new Error("The plan changed since you reviewed it. Review the latest plan.");
        }
        const checked = normalizeProjectPlanTasks(plan.tasks);
        if (
          input.graph.nodes.length !== checked.length ||
          checked.some((step) => {
            const node = input.graph.nodes.find((entry) => entry.key === step.key);
            return !node || !isDeepStrictEqual(node.metadata?.delivery, step.delivery);
          })
        )
          throw new Error("The run's output checks do not match the reviewed plan.");
        const previous = this.latestRun(project.id);
        if (previous) {
          const graph = this.db
            .prepare("SELECT status FROM orchestration_graph_runs WHERE id = ?")
            .get(previous.id) as { status?: string } | undefined;
          if (graph?.status === "running") {
            throw new Error(
              "This project already has work running. Stop it before starting again.",
            );
          }
        }
        if (
          input.graph.run.id !== input.requestId ||
          input.graph.run.rootTaskId !== input.requestId ||
          input.graph.run.workspaceId !== project.workspaceId ||
          input.graph.run.kind !== "workspace_project" ||
          input.rootTask.workspaceId !== project.workspaceId
        ) {
          throw new Error("The run does not match its project.");
        }
        new TaskStore(this.db).create({ ...input.rootTask, id: input.requestId });
        new OrchestrationGraphStore(this.db).createRun(input.graph);
        this.db
          .prepare(
            `INSERT INTO workspace_project_runs (id, project_id, plan_id, root_task_id, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(input.requestId, project.id, plan.id, input.requestId, input.at);
        return { created: true, run: this.findRun(input.requestId)! };
      })
      .immediate();
  }

  /**
   * The nodes of every run but the latest that list files, newest run first. A run's graph rows
   * go when its record in the task list is deleted, and its files go from the list with them.
   */
  private earlierRunNodes(
    projectId: string,
    latestRunId: string,
  ): NonNullable<WorkspaceProjectOverviewRecords["earlierNodes"]> {
    const rows = this.db
      .prepare(
        `SELECT n.run_id, n.node_key, n.title, n.task_id, n.metadata,
                EXISTS(SELECT 1 FROM workspace_project_reviews review
                       WHERE review.run_id=r.id AND review.task_id=n.task_id) AS reviewed
           FROM workspace_project_runs r
           JOIN orchestration_graph_nodes n ON n.run_id = r.id
          WHERE r.project_id = ? AND r.id <> ? AND n.metadata LIKE '%"deliverables"%'
          ORDER BY r.created_at DESC, r.rowid DESC, n.created_at ASC, n.rowid ASC`,
      )
      .all(projectId, latestRunId) as Row[];
    return rows.flatMap((row) => {
      let metadata: unknown;
      try {
        metadata = JSON.parse(String(row.metadata));
      } catch {
        return [];
      }
      if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [];
      return [
        {
          runId: String(row.run_id),
          ...(row.reviewed ? { reviewed: true } : {}),
          key: String(row.node_key),
          title: String(row.title),
          ...(typeof row.task_id === "string" && row.task_id ? { taskId: row.task_id } : {}),
          metadata: metadata as Record<string, unknown>,
        },
      ];
    });
  }

  /** Resolve the original from the run, never from a renderer-supplied path alone. */
  revisionContext(input: ProjectRevision) {
    const run = this.findRun(input.runId);
    const project = run && this.findById(run.projectId);
    const node = new OrchestrationGraphStore(this.db).findNodeById(
      `${input.runId}:${input.taskKey}`,
    );
    const evidence = node?.metadata?.projectEvidence as ProjectEvidence | undefined;
    const task = new TaskStore(this.db).findById(input.taskId);
    const binding = task?.agentConfig?.workspaceProjectTask;
    const step = run && this.findPlan(run.planId)?.tasks.find((step) => step.key === input.taskKey);
    const spec = projectDeliverySchema.safeParse(step?.delivery);
    if (
      !project ||
      !run ||
      project.id !== input.projectId ||
      !task ||
      task.workspaceId !== project.workspaceId ||
      binding?.runId !== run.id ||
      binding.key !== input.taskKey ||
      binding.projectId !== project.id ||
      !node ||
      node.runId !== run.id ||
      node.key !== input.taskKey ||
      node.taskId !== task.id ||
      evidence?.kind !== "file" ||
      evidence.version !== 1 ||
      evidence.taskKey !== input.taskKey ||
      evidence.taskId !== task.id ||
      evidence.runId !== run.id ||
      evidence.artifactId !== input.artifactId ||
      evidence.path !== input.path ||
      evidence.sha256 !== input.sha256 ||
      !SHA256_PATTERN.test(input.sha256) ||
      !spec.success ||
      spec.data.kind !== "file" ||
      spec.data.path !== evidence.path
    ) {
      throw new Error(
        "This project revision is unavailable. Reopen the project to review its files.",
      );
    }
    const history = this.db
      .prepare(`SELECT reviewed_sha256 AS reviewedSha256, accepted_at AS acceptedAt
      FROM workspace_project_reviews WHERE run_id = ? AND task_id = ? AND artifact_id = ? AND original_sha256 = ?
      ORDER BY accepted_at DESC, rowid DESC`)
      .all(run.id, task.id, input.artifactId, input.sha256) as ProjectAcceptance[];
    return { workspaceId: project.workspaceId, delivery: spec.data, check: step!.check, history };
  }

  acceptRevision(
    input: ProjectRevision,
    reviewedSha256: string,
    acceptedAt: number,
  ): ProjectAcceptance {
    return this.db
      .transaction(() => {
        const { history } = this.revisionContext(input);
        const existing = history.find((entry) => entry.reviewedSha256 === reviewedSha256);
        if (existing) return existing;
        if (!SHA256_PATTERN.test(reviewedSha256)) throw new Error("Invalid revision digest.");
        this.db
          .prepare(`INSERT INTO workspace_project_reviews
        (run_id, task_id, artifact_id, original_sha256, reviewed_sha256, accepted_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
          .run(
            input.runId,
            input.taskId,
            input.artifactId,
            input.sha256,
            reviewedSha256,
            acceptedAt,
          );
        return { reviewedSha256, acceptedAt };
      })
      .immediate();
  }

  /** Everything the project screen needs, read in one go so its counts agree with each other. */
  overviewRecords(projectId: string): WorkspaceProjectOverviewRecords | undefined {
    return this.db.transaction(() => {
      const project = this.findById(projectId);
      if (!project) return undefined;
      const plan = this.latestPlan(project.id);
      const run = this.latestRun(project.id);
      if (!run) return { project, plan, nodes: [], tasks: [], approvals: [], inputRequests: [] };
      const runPlan = run.planId === plan?.id ? plan : this.findPlan(run.planId);
      const snapshot = new OrchestrationGraphStore(this.db).findSnapshotByRunId(run.id);
      const nodes = (snapshot?.nodes ?? []).map((node: OrchestrationGraphNode) => ({
        id: node.id,
        key: node.key,
        status: node.status,
        taskId: node.taskId,
        output: node.output,
        error: node.error,
        metadata: node.metadata,
      }));
      const taskIds = nodes.flatMap((node) => (node.taskId ? [node.taskId] : []));
      const tasks = new TaskStore(this.db);
      const approvals = new ApprovalStore(this.db);
      const inputs = new InputRequestStore(this.db);
      const graphRun: Pick<OrchestrationGraphRun, "id" | "status"> | undefined = snapshot
        ? { id: snapshot.run.id, status: snapshot.run.status }
        : undefined;
      return {
        project,
        plan,
        run,
        runPlan,
        graphRun,
        nodes,
        tasks: taskIds.flatMap((id) => {
          const task = tasks.findById(id);
          return task ? [task] : [];
        }),
        approvals: taskIds.flatMap((id) => approvals.findPendingByTaskId(id)),
        inputRequests: taskIds.flatMap((id) => inputs.findPendingByTaskId(id)),
        earlierNodes: this.earlierRunNodes(project.id, run.id),
      };
    })();
  }
}
