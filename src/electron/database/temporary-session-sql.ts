import type Database from "better-sqlite3";

/**
 * SQL for deleting a temporary session with the tasks it started. The sub-agent tasks of a
 * temporary session do not carry its `temporary` flag, so the delete finds them by lineage.
 * TaskStore calls these from its own methods; they run where its other statements run.
 */

/**
 * True when the task is a temporary session or was started by one: the task itself or a
 * parent up the chain has `temporary: true`.
 */
export function isTaskInTemporarySession(db: Database.Database, taskId: string): boolean {
  const row = db
    .prepare(
      `WITH RECURSIVE lineage(id, parent_task_id, agent_config, depth) AS (
         SELECT id, parent_task_id, agent_config, 0 FROM tasks WHERE id = ?
         UNION ALL
         SELECT parent.id, parent.parent_task_id, parent.agent_config, lineage.depth + 1
         FROM tasks parent JOIN lineage ON parent.id = lineage.parent_task_id
         WHERE lineage.depth < 32
       )
       SELECT 1 AS found FROM lineage
       WHERE agent_config IS NOT NULL AND json_valid(agent_config)
         AND json_extract(agent_config, '$.temporary') = 1
       LIMIT 1`,
    )
    .get(taskId) as { found?: number } | undefined;
  return row?.found === 1;
}

/**
 * Ids of the tasks a task started itself, oldest first, at most 1000: its child tasks, and
 * the tasks orchestration runs rooted at it dispatched (a node may start a task that has no
 * parent link).
 */
export function findTaskIdsStartedBy(db: Database.Database, taskId: string): string[] {
  const rows = db
    .prepare(
      `SELECT id, created_at FROM tasks WHERE parent_task_id = ?
       UNION
       SELECT started.id, started.created_at
       FROM orchestration_graph_runs runs
       JOIN orchestration_graph_nodes nodes ON nodes.run_id = runs.id
       JOIN tasks started ON started.id = nodes.task_id
       WHERE runs.root_task_id = ? AND started.id != ?
       ORDER BY created_at ASC, id ASC
       LIMIT 1000`,
    )
    .all(taskId, taskId, taskId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}
