import {
  MISSION_BOARD_WORKER_KEY,
  missionBoardDependencyState,
} from "../../../shared/mission-board-workflow";
import { classifyRunOutcome, type RunSnapshot } from "../../../shared/run-outcome";
import { hasProjectEvidence, projectDeliverySchema } from "../../../shared/project-delivery";
import type { Task } from "../../../shared/types";
import type Database from "better-sqlite3";
import { assertTaskNotStopped } from "../../automation/BotWorkControlStore";
import { blocksAutomaticResume } from "../runtime/run-recovery";
export interface GraphTaskAdmission {
  runId: string;
  nodeId: string;
  claimId: string;
}
export class GraphTaskAdmissionClosedError extends Error {}

/** Check the persisted owner at both insertion (unlinked item) and dequeue (exact child). */
export function assertTeamTaskAdmission(
  db: Database.Database,
  params: {
    parentTaskId: string;
    workspaceId: string;
    teamRunId?: string;
    teamItemId?: string;
    childTaskId?: string;
    assignedAgentRoleId?: string;
  },
): void {
  const root = db
    .prepare(`
      SELECT t.id, t.status, t.outcome_reason AS outcomeReason, owner.id AS assignedAgentRoleId,
             t.provider_stop AS providerStop, t.terminal_status AS terminalStatus,
             CASE WHEN json_valid(t.agent_config)
               THEN json_extract(t.agent_config, '$.collaborativeMode') END AS collaborative
        FROM agent_team_runs r
        JOIN agent_teams a ON a.id = r.team_id
        JOIN agent_team_items i ON i.team_run_id = r.id
        JOIN tasks t ON t.id = r.root_task_id
        JOIN agent_roles lead ON lead.id = a.lead_agent_role_id AND lead.is_active = 1
        JOIN agent_roles owner ON owner.id = COALESCE(i.owner_agent_role_id, lead.id) AND owner.is_active = 1
        LEFT JOIN tasks c ON c.id = i.source_task_id
       WHERE r.id = ? AND i.id = ? AND t.id = ? AND t.workspace_id = ?
         AND a.is_active = 1 AND a.workspace_id = t.workspace_id
         AND r.status = 'running' AND COALESCE(r.root_run_id, r.root_task_id) = COALESCE(t.run_id, t.id)
         AND i.source_task_id IS ? AND i.status IN ('todo','in_progress')
         AND (i.source_task_id IS NULL OR (c.parent_task_id = t.id AND c.workspace_id = t.workspace_id
              AND c.assigned_agent_role_id = owner.id))
    `)
    .get(
      params.teamRunId ?? null,
      params.teamItemId ?? null,
      params.parentTaskId,
      params.workspaceId,
      params.childTaskId ?? null,
    ) as (Task & { collaborative?: number }) | undefined;
  if (
    !root ||
    (params.assignedAgentRoleId !== undefined &&
      params.assignedAgentRoleId !== root.assignedAgentRoleId) ||
    blocksAutomaticResume(root) ||
    (root.status !== "executing" &&
      (root.collaborative || (root.status !== "pending" && root.status !== "planning")))
  ) {
    throw new GraphTaskAdmissionClosedError("The team no longer owns this task or work item.");
  }
}

/** Called only inside the task writer's IMMEDIATE transaction. */
export function assertGraphTaskAdmission(
  db: Database.Database,
  input: GraphTaskAdmission,
  workspaceId: string,
): void {
  const row = db
    .prepare(`SELECT r.root_task_id,r.workspace_id,r.status AS run_status,r.kind,r.metadata AS run_metadata,n.node_key,n.status,n.task_id,n.remote_task_id,n.metadata,t.workspace_id AS root_workspace,
    n.team_run_id,n.team_item_id,n.parent_task_id,n.assigned_agent_role_id
    FROM orchestration_graph_nodes n JOIN orchestration_graph_runs r ON r.id=n.run_id JOIN tasks t ON t.id=r.root_task_id
    WHERE n.id=? AND r.id=?`)
    .get(input.nodeId, input.runId) as
    | {
        root_task_id: string;
        workspace_id: string;
        root_workspace: string;
        kind: string;
        team_run_id: string | null;
        team_item_id: string | null;
        parent_task_id: string | null;
        assigned_agent_role_id: string | null;
        node_key: string;
        run_metadata: string | null;
        run_status: string;
        status: string;
        task_id: string | null;
        remote_task_id: string | null;
        metadata: string | null;
      }
    | undefined;
  if (
    !row ||
    row.workspace_id !== workspaceId ||
    row.root_workspace !== workspaceId ||
    row.run_status !== "running" ||
    row.status !== "running" ||
    row.task_id ||
    row.remote_task_id
  )
    throw new GraphTaskAdmissionClosedError("Graph task admission is closed or already linked");
  let metadata:
    | { dispatchClaim?: { id?: string }; cancellation?: unknown; delivery?: unknown }
    | undefined;
  try {
    metadata = JSON.parse(row.metadata ?? "{}");
  } catch {
    /* Invalid claim cannot grant admission. */
  }
  if (!metadata || !input.claimId || metadata.dispatchClaim?.id !== input.claimId)
    throw new GraphTaskAdmissionClosedError("Graph dispatch claim changed");
  if (metadata.cancellation)
    throw new GraphTaskAdmissionClosedError("Graph task admission is closed by cancellation.");
  if (row.kind === "team" || row.team_run_id || row.team_item_id) {
    if (row.kind !== "team" || row.parent_task_id !== row.root_task_id)
      throw new GraphTaskAdmissionClosedError("The team graph belongs to a different root task.");
    assertTeamTaskAdmission(db, {
      parentTaskId: row.root_task_id,
      workspaceId,
      teamRunId: row.team_run_id ?? undefined,
      teamItemId: row.team_item_id ?? undefined,
      assignedAgentRoleId: row.assigned_agent_role_id ?? "",
    });
  }
  if (
    row.kind === "workspace_project" &&
    !projectDeliverySchema.safeParse(metadata.delivery).success
  ) {
    throw new GraphTaskAdmissionClosedError(
      "Review the project output checks before starting work.",
    );
  }
  // The graph may have waited in another process since its pre-dispatch checks.
  const inputs = db
    .prepare(`WITH RECURSIVE ancestors(id) AS (
      SELECT from_node_id FROM orchestration_graph_edges WHERE run_id = ? AND to_node_id = ?
      UNION
      SELECT e.from_node_id FROM orchestration_graph_edges e
        JOIN ancestors a ON a.id = e.to_node_id WHERE e.run_id = ?
    )
    SELECT n.status AS nodeStatus, n.dispatch_target AS target, n.node_key AS nodeKey,
       n.metadata, n.output AS nodeOutput, t.id, t.run_id AS runId, t.result_summary AS resultSummary,
       CASE WHEN json_valid(t.agent_config) THEN json_extract(t.agent_config,'$.workspaceProjectTask') END AS projectTask,
       t.status, t.terminal_status AS terminalStatus, t.failure_class AS failureClass,
       t.outcome_reason AS outcomeReason, t.verification_verdict AS verificationVerdict,
       t.provider_stop AS providerStop, t.workspace_id AS workspaceId
    FROM ancestors a
    LEFT JOIN orchestration_graph_nodes n ON n.id=a.id AND n.run_id=?
    LEFT JOIN tasks t ON t.id=n.task_id
    `)
    .all(input.runId, input.nodeId, input.runId, input.runId) as Array<
    Task & {
      nodeStatus: string;
      nodeKey: string;
      nodeOutput?: string;
      projectTask?: string;
      metadata: string | null;
      target: string;
    }
  >;
  for (const predecessor of inputs) {
    if (
      predecessor.nodeStatus !== "completed" ||
      (row.kind === "workspace_project" &&
        !hasProjectEvidence(
          {
            key: predecessor.nodeKey,
            status: "completed",
            taskId: predecessor.id,
            output: predecessor.nodeOutput,
            metadata: JSON.parse(predecessor.metadata ?? "{}"),
          },
          input.runId,
          {
            ...predecessor,
            agentConfig: { workspaceProjectTask: JSON.parse(predecessor.projectTask ?? "null") },
          },
        )) ||
      (predecessor.target !== "remote_acp" &&
        (predecessor.workspaceId !== workspaceId || !classifyRunOutcome(predecessor).canAdvance))
    ) {
      throw new GraphTaskAdmissionClosedError("A required result changed before dispatch.");
    }
  }
  if (row.kind === "mission_board" && row.node_key === MISSION_BOARD_WORKER_KEY) {
    const { dependencyTaskId } = JSON.parse(row.run_metadata ?? "{}");
    if (typeof dependencyTaskId === "string") {
      const dependency = db
        .prepare(
          `SELECT workspace_id AS workspaceId,status,terminal_status AS terminalStatus,
          failure_class AS failureClass,outcome_reason AS outcomeReason,provider_stop AS providerStop,
          verification_verdict AS verificationVerdict FROM tasks WHERE id=?`,
        )
        .get(dependencyTaskId) as (RunSnapshot & { workspaceId: string }) | undefined;
      if (missionBoardDependencyState(dependency, workspaceId) !== "ready")
        throw new GraphTaskAdmissionClosedError("The prerequisite changed before dispatch.");
    }
  }
  try {
    assertTaskNotStopped(db, row.root_task_id);
  } catch {
    throw new GraphTaskAdmissionClosedError("Graph root has a persisted stop request");
  }
}
export function linkGraphTaskAdmission(
  db: Database.Database,
  input: GraphTaskAdmission,
  taskId: string,
): void {
  const node = db
    .prepare(
      "UPDATE orchestration_graph_nodes SET task_id=?,updated_at=? WHERE id=? AND run_id=? AND task_id IS NULL AND remote_task_id IS NULL RETURNING team_run_id, team_item_id",
    )
    .get(taskId, Date.now(), input.nodeId, input.runId) as
    | { team_run_id?: string; team_item_id?: string }
    | undefined;
  if (!node) throw new GraphTaskAdmissionClosedError("Graph task link changed");
  if (node.team_run_id && node.team_item_id) {
    linkTeamTaskAdmission(db, node.team_run_id, node.team_item_id, taskId);
  }
}

/** Direct workers and graph workers compete for the same durable team item. */
export function linkTeamTaskAdmission(
  db: Database.Database,
  teamRunId: string,
  teamItemId: string,
  taskId: string,
): void {
  const linked = db
    .prepare(`
      UPDATE agent_team_items SET source_task_id=?, status='in_progress', updated_at=?
      WHERE id=? AND team_run_id=? AND source_task_id IS NULL AND status IN ('todo','in_progress')
    `)
    .run(taskId, Date.now(), teamItemId, teamRunId);
  if (linked.changes !== 1) throw new GraphTaskAdmissionClosedError("Team item link changed");
}
