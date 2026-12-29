import type Database from "better-sqlite3";
import { SAVED_SESSION_FIELDS as FIELDS } from "../agent/saved-session-fields";

/** A conversation in another program that a CoWork session holds. */
export interface OwnAgentSession {
  id: string;
  /** The session that went on with it, or else started it. */
  taskId: string;
  /**
   * What was said from then on is CoWork's. 0 when CoWork started the conversation, else the
   * time when the person went on here with one from outside.
   */
  since: number;
}

export class OwnAgentSessionsStore {
  constructor(private readonly db: Database.Database) {}

  list(): OwnAgentSession[] {
    const either = (key: string) =>
      `COALESCE(${FIELDS.map((field) => `json_extract(payload, '$.${field}.${key}')`).join(", ")})`;
    const rows = this.db
      .prepare(
        `SELECT ${either("id")} AS id, task_id AS taskId, timestamp, ${either("outside")} AS outside
           FROM task_events
          WHERE (type = ? OR legacy_type = ?)
            AND (${FIELDS.map(() => "instr(payload, ?) > 0").join(" OR ")})
            AND json_valid(payload)
          ORDER BY timestamp`,
      )
      .all("log", "log", ...FIELDS.map((field) => `"${field}"`)) as Array<{
      id: unknown;
      taskId: string;
      timestamp: number;
      outside: unknown;
    }>;
    const sessions = new Map<string, OwnAgentSession>();
    for (const { id, taskId, timestamp, outside } of rows) {
      if (typeof id !== "string" || !id) continue;
      const known = sessions.get(id);
      if (!known) sessions.set(id, { id, taskId, since: outside ? timestamp : 0 });
      else if (outside) known.taskId = taskId; // Gone on with once more, in a newer session.
    }
    return [...sessions.values()];
  }
}
