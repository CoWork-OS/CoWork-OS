import type Database from "better-sqlite3";
import { insertLlmCallRow, type LlmCallRow } from "../../database/llm-call-events";

/** A prepared Jev decision usage row (`jev_call_events`). */
export interface JevCallRow {
  id: string;
  timestamp: number;
  workspaceId: string | null;
  taskId: string | null;
  sourceKind: string;
  sourceId: string | null;
  providerType: string | null;
  modelId: string | null;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  status: string;
  fromCache: number;
  success: number;
  requestId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * Usage telemetry rows (async SQLite migration plan, DB6): LLM calls, Jev decision calls,
 * and the local task-cost history read from them. Rows are prepared on the host; as
 * services-domain units the inserts and reads run in the database worker when the domain
 * is routed there.
 */
export class UsageTelemetryStore {
  constructor(private readonly db: Database.Database) {}

  insertLlmCall(row: LlmCallRow): void {
    insertLlmCallRow(this.db, row);
  }

  insertJevCall(row: JevCallRow): void {
    this.db
      .prepare(
        `INSERT INTO jev_call_events (
          id, timestamp, workspace_id, task_id, source_kind, source_id, provider_type,
          model_id, purpose, input_tokens, output_tokens, cost, latency_ms, status,
          from_cache, success, request_id, error_code, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.timestamp,
        row.workspaceId,
        row.taskId,
        row.sourceKind,
        row.sourceId,
        row.providerType,
        row.modelId,
        row.purpose,
        row.inputTokens,
        row.outputTokens,
        row.cost,
        row.latencyMs,
        row.status,
        row.fromCache,
        row.success,
        row.requestId,
        row.errorCode,
        row.errorMessage,
      );
  }

  taskUsage(taskId: string): { tokens: number; cost: number } {
    return this.db
      .prepare(
        "SELECT coalesce(sum(input_tokens+output_tokens),0) tokens,coalesce(sum(cost),0) cost FROM llm_call_events WHERE task_id=?",
      )
      .get(taskId) as { tokens: number; cost: number };
  }

  // Look up candidate tasks using the timestamp index, including every tie at the
  // boundary. Once 30 qualify, no older task can displace them. Use the complete
  // history for sparse models or short histories. Sum ALL calls of each candidate.
  private recentSamples(
    model: string,
    query: (where: string) => string,
    provider?: string,
  ): number[] {
    const matches =
      "(model_id = @model OR model_key = @model) AND task_id IS NOT NULL AND success = 1" +
      (provider ? " AND provider_type = @provider" : "");
    const params = provider ? { model, provider } : { model };
    const read = (where: string) =>
      this.db.prepare(query(where)).pluck().all(params) as Array<number | null>;
    const candidates = read(`${matches} AND task_id IN (
      SELECT task_id FROM llm_call_events
       WHERE timestamp >= (
         SELECT timestamp FROM llm_call_events ORDER BY timestamp DESC LIMIT 1 OFFSET 1023
       ) AND ${matches}
    )`);
    const rows = candidates.length === 30 ? candidates : read(matches);
    return rows.filter((value) => value !== null).map(Number);
  }

  /** Total cost of each of the last 30 successful tasks on a model. */
  taskCostTotals(model: string, provider?: string): number[] {
    return this.recentSamples(
      model,
      (where) =>
        `SELECT SUM(cost)
         FROM llm_call_events
        WHERE ${where}
        GROUP BY task_id
       HAVING SUM(cost) > 0
        ORDER BY MAX(timestamp) DESC
        LIMIT 30`,
      provider,
    );
  }

  /** Keep the last 30 tasks on a model, then exclude incomplete durations. */
  taskDurations(model: string): number[] {
    // The left join preserves one row per candidate until we know whether 30 qualified.
    return this.recentSamples(
      model,
      (where) =>
        `SELECT t.completed_at - t.created_at
         FROM (SELECT task_id, MAX(timestamp) AS last_call
                 FROM llm_call_events
                WHERE ${where}
                GROUP BY task_id
                ORDER BY last_call DESC
                LIMIT 30) recent
         LEFT JOIN tasks t ON recent.task_id = t.id
          AND t.status = 'completed'
          AND t.completed_at IS NOT NULL
          AND t.completed_at > t.created_at`,
    );
  }
}
