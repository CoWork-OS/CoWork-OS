import type Database from "better-sqlite3";

/**
 * Durable queue of timeline events whose WorkSession projections have not run yet
 * (async SQLite migration plan, DB3). The host inserts a row in the same transaction
 * as the TaskEvent; whoever projects the event deletes the row in the same transaction
 * as the projection writes. A crash therefore leaves either both or neither, and the
 * next drain repairs derived state without replaying provider or tool effects.
 */
export class TimelineProjectionOutboxRepository {
  constructor(private readonly db: Database.Database) {}

  static ensureSchema(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS timeline_projection_outbox (
        event_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        enqueued_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_timeline_projection_outbox_task
        ON timeline_projection_outbox(task_id);
    `);
  }

  enqueue(eventId: string, taskId: string, now = Date.now()): void {
    // A repeat for this task keeps its position. A different owner or an ignored
    // insert must fail the surrounding task/event transaction.
    const result = this.db
      .prepare(
        `INSERT INTO timeline_projection_outbox (event_id, task_id, enqueued_at) VALUES (?, ?, ?)
         ON CONFLICT(event_id) DO UPDATE SET task_id=excluded.task_id
         WHERE timeline_projection_outbox.task_id=excluded.task_id`,
      )
      .run(eventId, taskId, now);
    if (result.changes !== 1) throw new Error("Could not record the pending timeline projection.");
  }

  /** Oldest entries first, so projections run in event order. */
  listBatch(limit: number): Array<{ eventId: string; taskId: string }> {
    return (
      this.db
        .prepare(
          "SELECT event_id, task_id FROM timeline_projection_outbox ORDER BY rowid ASC LIMIT ?",
        )
        .all(Math.max(1, Math.floor(limit))) as Array<{ event_id: string; task_id: string }>
    ).map((row) => ({ eventId: row.event_id, taskId: row.task_id }));
  }

  remove(eventId: string): boolean {
    return (
      this.db.prepare("DELETE FROM timeline_projection_outbox WHERE event_id = ?").run(eventId)
        .changes === 1
    );
  }

  /** Inline hosts use the same outbox as the worker for lifecycle transitions.
   * Roll back both the claim and projections if the transaction aborts. */
  projectCommitted<T>(eventId: string, apply: (db: Database.Database) => T): T | undefined {
    return this.db
      .transaction(() => (this.remove(eventId) ? apply(this.db) : undefined))
      .immediate();
  }

  count(): number {
    return (
      this.db.prepare("SELECT COUNT(*) AS total FROM timeline_projection_outbox").get() as {
        total: number;
      }
    ).total;
  }
}
