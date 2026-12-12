import type Database from "better-sqlite3";

/**
 * SQL for the orchestration records of a task that is being deleted. A run is tied to its
 * root task only by `root_task_id`, with no foreign key, so nothing removes it unless the
 * task's own delete does. TaskStore calls these from its own methods; they run where its
 * other statements run.
 */

/**
 * True when an orchestration run rooted at one of the tasks is still running: work those
 * tasks started that has not finished, even when the tasks themselves have.
 */
export function hasRunningOrchestrationRunRootedAt(
  db: Database.Database,
  taskIds: readonly string[],
): boolean {
  if (taskIds.length === 0) return false;
  const row = db
    .prepare(
      `SELECT 1 AS found FROM orchestration_graph_runs
       WHERE status = 'running' AND root_task_id IN (SELECT value FROM json_each(?))
       LIMIT 1`,
    )
    .get(JSON.stringify(taskIds)) as { found?: number } | undefined;
  return row?.found === 1;
}

/**
 * Delete the orchestration runs rooted at a task, with their nodes, edges and node events.
 * The nodes hold the prompts and results of the work the task delegated, which is part of
 * its conversation, so they go with it on every delete. Runs inside TaskStore.delete's
 * transaction.
 *
 * The tasks those runs started are not deleted here. One of them reads a single thing from
 * the run afterwards: a researcher task created before `teamWorkItemLane` existed is
 * recognized as a team work item lane from its node (OrchestrationGraphStore
 * .isTeamWorkItemTask). That answer is written to the task before the node goes, from the
 * same rows and with the same test, so the task keeps the boundary it had.
 */
export function deleteOrchestrationRecordsRootedAt(
  db: Database.Database,
  taskId: string,
  invalidateTaskRowReads: (db: Database.Database) => void,
): void {
  const rootedRuns = "SELECT id FROM orchestration_graph_runs WHERE root_task_id = ?";
  db.prepare(
    `UPDATE tasks
     SET agent_config = json_set(COALESCE(agent_config, '{}'), '$.teamWorkItemLane', json('true'))
     WHERE id != ?
       AND lower(trim(COALESCE(worker_role, ''))) = 'researcher'
       AND (agent_config IS NULL
            OR (json_valid(agent_config) AND json_type(agent_config) = 'object'))
       AND COALESCE(json_extract(agent_config, '$.teamWorkItemLane'), 0) != 1
       AND id IN (
         SELECT task_id FROM orchestration_graph_nodes
         WHERE run_id IN (${rootedRuns})
           AND kind = 'team_work_item' AND team_item_id IS NOT NULL AND task_id IS NOT NULL
       )`,
  ).run(taskId, taskId);
  invalidateTaskRowReads(db);

  // Node events and edges first: the cascade from runs is not relied on here.
  for (const table of [
    "orchestration_graph_node_events",
    "orchestration_graph_edges",
    "orchestration_graph_nodes",
  ]) {
    db.prepare(`DELETE FROM ${table} WHERE run_id IN (${rootedRuns})`).run(taskId);
  }
  db.prepare("DELETE FROM orchestration_graph_runs WHERE root_task_id = ?").run(taskId);
  db.prepare(
    `DELETE FROM workspace_project_reviews WHERE task_id = ? OR
       run_id IN (SELECT id FROM workspace_project_runs WHERE root_task_id = ?)`,
  ).run(taskId, taskId);
  // A workspace project run is its graph; without it the project shows its earlier run.
  db.prepare("DELETE FROM workspace_project_runs WHERE root_task_id = ?").run(taskId);
  // The table the graph replaced; old installs still have rows in it.
  db.prepare("DELETE FROM orchestration_runs WHERE root_task_id = ?").run(taskId);
}
