import type Database from "better-sqlite3";
import {
  ACPX_SESSION_FIELD,
  CLAUDE_CODE_SESSION_FIELD,
  CONNECTED_AGENT_SESSION_FIELD,
} from "../agent/saved-session-fields";

const FIELDS = [CLAUDE_CODE_SESSION_FIELD, CONNECTED_AGENT_SESSION_FIELD, ACPX_SESSION_FIELD];

/** The conversation ids that agents reported for sessions CoWork started. */
export class OwnAgentSessionsStore {
  constructor(private readonly db: Database.Database) {}

  ids(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT COALESCE(${FIELDS.map(() => "json_extract(payload, ?)").join(", ")}) AS id
           FROM task_events
          WHERE (type = ? OR legacy_type = ?)
            AND (${FIELDS.map(() => "instr(payload, ?) > 0").join(" OR ")})
            AND json_valid(payload)`,
      )
      .all(
        ...FIELDS.map((field) => `$.${field}.id`),
        "log",
        "log",
        ...FIELDS.map((field) => `"${field}"`),
      ) as Array<{ id: unknown }>;
    return rows.flatMap(({ id }) => (typeof id === "string" && id ? [id] : []));
  }
}
