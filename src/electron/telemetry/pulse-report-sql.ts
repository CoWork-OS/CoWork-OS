import { classifyRunOutcome, type RunSnapshot } from "../../shared/run-outcome";
import type Database from "better-sqlite3";
import { localTasksSql } from "../database/local-tasks-sql";

/** One UTC day's raw Pulse aggregates; the service turns them into the daily package. */
export interface PulseDayAggregates {
  created: Record<string, number>;
  terminal: Record<string, number>;
  eventRows: Array<{ type: string; legacy_type?: string; payload: string }>;
  llm: { errors: number };
}

/**
 * Pulse's reads (async SQLite migration plan, DB6): the outbox head, send receipts, consent
 * windows, and the daily aggregates a package is built from. As services-domain units
 * these run in the database worker when the domain is routed there; decisions and
 * delivery commit through the settings-domain Pulse commands as before.
 */
export class PulseReportStore {
  constructor(private readonly db: Database.Database) {}

  queueHead(
    installationId: string,
  ): { package_id: string; period_start: string; payload_json: string } | undefined {
    // One selector for sending and for the preview: oldest eligible queued day first.
    return this.db
      .prepare(
        `SELECT package_id, period_start, payload_json FROM pulse_outbox
         WHERE installation_id = ?
         AND package_id NOT IN (SELECT package_id FROM pulse_sent_days)
         ORDER BY period_start, created_at LIMIT 1`,
      )
      .get(installationId) as
      | { package_id: string; period_start: string; payload_json: string }
      | undefined;
  }

  receiptFor(packageId: string): { acknowledged_at: number } | undefined {
    return this.db
      .prepare("SELECT acknowledged_at FROM pulse_sent_days WHERE package_id = ?")
      .get(packageId) as { acknowledged_at: number } | undefined;
  }

  /** Whether one consent window covers the whole day. */
  hasConsentWindow(start: number, end: number): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM pulse_consent_windows WHERE started_at <= ? AND (ended_at IS NULL OR ended_at >= ?) LIMIT 1",
        )
        .get(start, end),
    );
  }

  /** Start of the latest open consent window, if any. */
  openConsentStart(): number | null {
    const open = this.db
      .prepare(
        "SELECT MAX(started_at) AS started_at FROM pulse_consent_windows WHERE ended_at IS NULL",
      )
      .get() as { started_at: number | null } | undefined;
    return open?.started_at ?? null;
  }

  dayAggregates(start: number, end: number): PulseDayAggregates {
    const taskColumns = new Set(
      (this.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    const rootClause = taskColumns.has("parent_task_id") ? "AND parent_task_id IS NULL" : "";
    const evalClause = taskColumns.has("eval_case_id") ? "AND eval_case_id IS NULL" : "";
    const sampleClause = taskColumns.has("source")
      ? "AND COALESCE(source, 'manual') <> 'sample'"
      : "";
    // A paired computer reports its own sessions.
    const localClause = taskColumns.has("target_node_id") ? `AND ${localTasksSql()}` : "";
    const sessionExpr = taskColumns.has("session_id") ? "COALESCE(session_id, id)" : "id";
    const created = this.db
      .prepare(
        `SELECT COUNT(*) AS tasks_started, COUNT(DISTINCT ${sessionExpr}) AS sessions_started
       FROM tasks WHERE created_at >= ? AND created_at < ? ${rootClause} ${evalClause} ${sampleClause} ${localClause}`,
      )
      .get(start, end) as Record<string, number>;
    // Older databases may predate any subset of the result fields. Group locally and
    // classify with the same rule as the task view. Only the aggregate counters leave here.
    const optionalColumn = (name: string) => (taskColumns.has(name) ? name : "NULL");
    const groups = this.db
      .prepare(
        `SELECT status, ${optionalColumn("terminal_status")} AS terminalStatus,
          ${optionalColumn("failure_class")} AS failureClass,
          ${optionalColumn("verification_verdict")} AS verificationVerdict,
          ${optionalColumn("outcome_reason")} AS outcomeReason,
          ${optionalColumn("provider_stop")} AS providerStop,
          COUNT(*) AS count, SUM(COALESCE(${optionalColumn("last_run_duration_ms")}, 0)) AS duration
         FROM tasks WHERE completed_at >= ? AND completed_at < ? ${rootClause} ${evalClause} ${sampleClause} ${localClause}
         GROUP BY status, terminalStatus, failureClass, verificationVerdict, outcomeReason, providerStop`,
      )
      .all(start, end) as Array<RunSnapshot & { count: number; duration: number }>;
    const terminal = {
      tasks_completed: 0,
      useful_tasks: 0,
      failed_tasks: 0,
      cancelled_tasks: 0,
      active_ms: 0,
    };
    for (const group of groups) {
      const outcome = classifyRunOutcome(group);
      if (group.status === "completed" && outcome.exitCode !== null)
        terminal.active_ms += group.duration;
      if (outcome.successful) {
        terminal.tasks_completed += group.count;
        terminal.useful_tasks += group.count;
      } else if (outcome.kind === "failed" || outcome.kind === "verification_failed") {
        terminal.failed_tasks += group.count;
      } else if (outcome.kind === "cancelled") {
        terminal.cancelled_tasks += group.count;
      }
    }
    const eventRows = this.db
      .prepare(
        `SELECT e.type, e.legacy_type, e.payload FROM task_events e
       LEFT JOIN tasks t ON t.id = e.task_id
       WHERE e.timestamp >= ? AND e.timestamp < ?
       ${taskColumns.has("parent_task_id") ? "AND (t.parent_task_id IS NULL OR t.id IS NULL)" : ""}
       ${taskColumns.has("eval_case_id") ? "AND (t.eval_case_id IS NULL OR t.id IS NULL)" : ""}
       ${taskColumns.has("source") ? "AND (t.source IS NULL OR t.source <> 'sample')" : ""}
       AND COALESCE(e.type, e.legacy_type) IN ('tool_call','tool_error','approval_requested','approval_denied')`,
      )
      .all(start, end) as Array<{ type: string; legacy_type?: string; payload: string }>;
    const llm = this.db
      .prepare(
        `SELECT COUNT(*) AS errors FROM llm_call_events l
         LEFT JOIN tasks t ON t.id = l.task_id
         WHERE l.timestamp >= ? AND l.timestamp < ? AND l.success = 0
         ${taskColumns.has("source") ? "AND (t.source IS NULL OR t.source <> 'sample')" : ""}`,
      )
      .get(start, end) as { errors: number };
    return { created, terminal, eventRows, llm };
  }
}
