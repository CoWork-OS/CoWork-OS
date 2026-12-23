import type Database from "better-sqlite3";
import type { TaskTimelinePageCursor } from "../../shared/types";

/** Titles of the given tasks in one workspace, for message search results. */
export function findTaskTitlesByIds(
  db: Database.Database,
  workspaceId: string,
  ids: string[],
): Array<{ id: string; title: string }> {
  if (!ids.length) return [];
  return db
    .prepare(
      "SELECT id, title FROM tasks WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))",
    )
    .all(workspaceId, JSON.stringify(ids)) as Array<{ id: string; title: string }>;
}

/**
 * The cursor `offset` events after `anchor` in timeline order, so a page read before it
 * centres on the anchor. Seeks using the timeline's index order, which bounds the read
 * even for a match thousands of turns before the newest page.
 */
export function findTimelineCursorAfter(
  db: Database.Database,
  taskId: string,
  anchor: TaskTimelinePageCursor,
  offset: number,
): TaskTimelinePageCursor | undefined {
  return db
    .prepare(`
      SELECT id, COALESCE(seq, timestamp) AS "order", timestamp FROM task_events
      WHERE task_id = ? AND COALESCE(seq, timestamp) >= ?
        AND (COALESCE(seq, timestamp), timestamp, id) > (?, ?, ?)
      ORDER BY COALESCE(seq, timestamp), timestamp, id LIMIT 1 OFFSET ?
    `)
    .get(taskId, anchor.order, anchor.order, anchor.timestamp, anchor.id ?? null, offset) as
    | TaskTimelinePageCursor
    | undefined;
}
