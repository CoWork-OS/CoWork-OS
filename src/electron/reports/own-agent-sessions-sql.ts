import type Database from "better-sqlite3";
import {
  CONNECTED_AGENT_SESSION_FIELD as AGENT_FIELD,
  SAVED_SESSION_FIELDS as FIELDS,
} from "../agent/saved-session-fields";

/** A conversation in another program that a CoWork session holds. */
export interface OwnAgentSession {
  id: string;
  /** The added agent that has it: ids are unique only within one program. */
  agentId?: string;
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
        `SELECT ${either("id")} AS id, task_id AS taskId, timestamp, ${either("outside")} AS outside,
                json_extract(payload, '$.${AGENT_FIELD}.agentId') AS agentId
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
      agentId: unknown;
    }>;
    const sessions = new Map<string, OwnAgentSession>();
    for (const { id, taskId, timestamp, outside, agentId: agent } of rows) {
      if (typeof id !== "string" || !id) continue;
      const agentId = typeof agent === "string" ? agent : undefined;
      const key = JSON.stringify([id, agentId]);
      const known = sessions.get(key);
      const since = outside ? timestamp : 0;
      if (!known) sessions.set(key, { id, ...(agentId ? { agentId } : {}), taskId, since });
      else if (outside) known.taskId = taskId; // Gone on with once more, in a newer session.
    }
    return [...sessions.values()];
  }
}
