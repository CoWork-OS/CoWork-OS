import type Database from "better-sqlite3";

/**
 * How long work-session content lives. A work session is a second copy of a task's timeline,
 * so it goes with the task (delete), with the task's events (90-day retention) and, for
 * databases written before this, in the daily maintenance. Every function runs inside
 * the caller's write transaction, in the database worker or on the host.
 */

/**
 * What a work-session item holds instead of a conversation snapshot. The snapshot itself is
 * the `task_events` row the item names in `sourceEventId`; restoring reads only that row.
 * The item is kept, because the turn window counts events by their position in the stream.
 */
export const SNAPSHOT_REFERENCE_PAYLOAD = Object.freeze({ snapshotStoredIn: "task_events" });

export const CONVERSATION_SNAPSHOT_EVENT = "conversation_snapshot";

/**
 * A detached session that a live task was recovered from is kept for audit on purpose
 * (`WorkSessionProtocolRepository.recoverForTask`); its record goes with that task.
 */
const NOT_KEPT_FOR_RECOVERY = `NOT EXISTS (
  SELECT 1 FROM work_session_recovery_records r WHERE r.previous_session_id = s.id
)`;

/** No task owns the session or is bound to it, and no live task was recovered from it. */
const ORPHAN_SESSION = `s.task_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM work_session_task_bindings b WHERE b.session_id = s.id)
  AND ${NOT_KEPT_FOR_RECOVERY}`;

/**
 * Delete the work sessions of a task that is being deleted, with their items, turns and
 * contracts. Run it before the task's events go: in a session another task is also bound
 * to, only what came from this task is removed, and its events say what that is.
 */
export function deleteWorkSessionsOfTask(db: Database.Database, taskId: string): void {
  const sessions = db
    .prepare(
      `SELECT id FROM work_sessions WHERE task_id = @taskId
       UNION SELECT session_id FROM work_session_task_bindings WHERE task_id = @taskId
       UNION SELECT previous_session_id FROM work_session_recovery_records
         WHERE task_id = @taskId AND previous_session_id IS NOT NULL`,
    )
    .all({ taskId }) as Array<{ id: string }>;
  if (sessions.length === 0) return;

  db.prepare("DELETE FROM work_session_recovery_records WHERE task_id = ?").run(taskId);
  db.prepare("DELETE FROM work_session_task_bindings WHERE task_id = ?").run(taskId);
  db.prepare("UPDATE work_sessions SET task_id = NULL WHERE task_id = ?").run(taskId);
  const deleteOrphan = db.prepare(
    `DELETE FROM work_sessions WHERE id IN (
       SELECT s.id FROM work_sessions s WHERE s.id = ? AND ${ORPHAN_SESSION}
     )`,
  );
  const deleteOwnItems = db.prepare(
    `DELETE FROM work_session_items
     WHERE session_id = @sessionId AND (
       source_event_id IN (
         SELECT id FROM task_events WHERE task_id = @taskId
         UNION SELECT event_id FROM task_events WHERE task_id = @taskId AND event_id IS NOT NULL
       )
       OR (source_event_id IS NULL AND turn_id IN (
         SELECT id FROM work_session_turns WHERE session_id = @sessionId AND task_id = @taskId
       ))
     )`,
  );
  for (const { id: sessionId } of sessions) {
    if (deleteOrphan.run(sessionId).changes === 0) deleteOwnItems.run({ sessionId, taskId });
  }
}

/**
 * Remove work sessions left behind by deleted tasks: at most `limit` items per call, newest
 * first, then the emptied session. The caller repeats until `done`.
 */
export function deleteOrphanWorkSessionsChunk(
  db: Database.Database,
  limit: number,
): { items: number; sessions: number; done: boolean } {
  const orphan = db
    .prepare(`SELECT s.id FROM work_sessions s WHERE ${ORPHAN_SESSION} LIMIT 1`)
    .get() as { id: string } | undefined;
  if (!orphan) return { items: 0, sessions: 0, done: true };
  const items = db
    .prepare(
      `DELETE FROM work_session_items WHERE rowid IN (
         SELECT rowid FROM work_session_items
         WHERE session_id = ? ORDER BY sequence DESC LIMIT ?
       )`,
    )
    .run(orphan.id, limit).changes;
  if (items === limit) return { items, sessions: 0, done: false };
  const sessions = db.prepare("DELETE FROM work_sessions WHERE id = ?").run(orphan.id).changes;
  return { items, sessions, done: false };
}

/** Where the snapshot walk stands. By key, not rowid: a VACUUM between chunks renumbers rowids. */
export interface WorkSessionItemCursor {
  sessionId: string;
  sequence: number;
}

/** Items at or below this size are never read: a reference is far smaller than a snapshot. */
const SNAPSHOT_MIN_BYTES = 1_024;

/**
 * Replace the conversation snapshots among the next `span` items after `after` with the
 * reference written today. The caller walks chunks until `done`.
 */
export function slimWorkSessionSnapshotsRange(
  db: Database.Database,
  after: WorkSessionItemCursor,
  span: number,
): { updated: number; next: WorkSessionItemCursor; done: boolean } {
  const scanned = db
    .prepare(
      `SELECT session_id AS sessionId, sequence, id,
              kind = 'legacy_event' AND octet_length(payload_json) > ? AS candidate
       FROM work_session_items
       WHERE (session_id, sequence) > (?, ?)
       ORDER BY session_id, sequence
       LIMIT ?`,
    )
    .all(SNAPSHOT_MIN_BYTES, after.sessionId, after.sequence, span) as Array<
    WorkSessionItemCursor & { id: string; candidate: number }
  >;
  const slim = db.prepare(
    `UPDATE work_session_items
     SET payload_json = json_set(payload_json, '$.payload', json(?))
     WHERE id = ? AND source_event_id IS NOT NULL
       AND CASE WHEN json_valid(payload_json)
                THEN json_extract(payload_json, '$.eventType') = ? ELSE 0 END`,
  );
  const reference = JSON.stringify(SNAPSHOT_REFERENCE_PAYLOAD);
  let updated = 0;
  for (const row of scanned) {
    if (row.candidate) updated += slim.run(reference, row.id, CONVERSATION_SNAPSHOT_EVENT).changes;
  }
  const last = scanned.at(-1);
  return {
    updated,
    next: last ? { sessionId: last.sessionId, sequence: last.sequence } : after,
    done: scanned.length < span,
  };
}

/**
 * Delete up to `limit` items of sessions whose every task is terminal and older than
 * `cutoff`: the tasks whose events `PRUNE_TASK_EVENTS_BATCH_SQL` deletes. Run it after that,
 * or reading such a session would copy its remaining events back.
 */
export function pruneWorkSessionItemsBatch(
  db: Database.Database,
  cutoff: number,
  limit: number,
): number {
  return db
    .prepare(
      `WITH attached(session_id, expired) AS (
         SELECT b.session_id,
                t.status IN ('completed', 'failed', 'cancelled') AND t.created_at < @cutoff
         FROM work_session_task_bindings b JOIN tasks t ON t.id = b.task_id
         UNION ALL
         SELECT s.id, t.status IN ('completed', 'failed', 'cancelled') AND t.created_at < @cutoff
         FROM work_sessions s JOIN tasks t ON t.id = s.task_id
       )
       DELETE FROM work_session_items
       WHERE rowid IN (
         SELECT rowid FROM work_session_items
         WHERE session_id IN (
           SELECT session_id FROM attached GROUP BY session_id HAVING MIN(expired) = 1
         )
         LIMIT @limit
       )`,
    )
    .run({ cutoff, limit }).changes;
}
