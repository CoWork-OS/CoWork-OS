import { isProcessAlive } from "./profile-lifecycle";
import type Database from "better-sqlite3";
import type { ToolAttempt, ToolAttemptEffect, ToolAttemptStatus } from "../../shared/types";
import {
  projectApplicationOperation,
  type ApplicationOperation,
} from "../../shared/application-execution";

/**
 * Durable tool attempts (agent-first roadmap WP4): one row per dispatched call of a tool that
 * writes or whose effect is unknown, written before dispatch and finished after it. A row left
 * `started` by a crash, a timeout or a stop becomes `unknown`: the call may or may not have had
 * its effect. Runs only as storage-domain units behind `ToolAttemptRepository`.
 */
export interface ToolAttemptBeginInput {
  id: string;
  taskId: string;
  stepId?: string;
  operationId?: string;
  runId?: string;
  ownerPid?: number;
  /** Only handlers with a durable post-approval dispatch barrier may set this. */
  awaitingDispatch?: boolean;
  applicationCommand?: { action: "execute" | "cancel"; operationId: string };
  expectedHash?: string;
  toolName: string;
  argsHash: string;
  idempotencyKey: string;
  effect: Exclude<ToolAttemptEffect, "read">;
  target?: string;
  startedAt: number;
}

/** A whole-plan retry has no per-effect idempotency guarantee. */
export class RunReplayBlockedError extends Error {
  constructor() {
    super("A previous change may have taken effect. Review the existing work before retrying.");
  }
}

export class UnresolvedEffectsError extends Error {
  constructor(readonly attempts: ToolAttempt[] | null) {
    super(
      attempts ? "A tool change needs reconciliation." : "The tool outcome ledger is unavailable.",
    );
  }
}

/** Resolution of a sub-agent call that CoWork's own record of the started agents decided. */
export const AGENT_RECORD = "agent_record";

/** Tools whose only effect is a run that CoWork itself saves before any agent starts. */
const STARTS_RECORDED_AGENTS = "('spawn_agent','orchestrate_agents')";

/** Reason of a completed `run_command` whose process may still be running in the background. */
export const BACKGROUND_STARTED = "background_started";

const MAX_LIST = 500;
const MAX_TEXT = 1_000;

type Row = Record<string, unknown>;

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function mapRow(row: Row): ToolAttempt {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    ...(optionalText(row.operation_id) ? { operationId: String(row.operation_id) } : {}),
    ...(optionalText(row.run_id) ? { runId: String(row.run_id) } : {}),
    ...(optionalText(row.expected_hash) ? { expectedHash: String(row.expected_hash) } : {}),
    ...(optionalText(row.resolution) ? { resolution: String(row.resolution) } : {}),
    ...(optionalText(row.step_id) ? { stepId: String(row.step_id) } : {}),
    toolName: String(row.tool_name),
    argsHash: String(row.args_hash),
    idempotencyKey: String(row.idempotency_key),
    effect: String(row.effect) as ToolAttempt["effect"],
    ...(optionalText(row.target) ? { target: String(row.target) } : {}),
    status: String(row.status) as ToolAttemptStatus,
    ...(optionalText(row.reason) ? { reason: String(row.reason) } : {}),
    startedAt: Number(row.started_at),
    ...(typeof row.finished_at === "number" ? { finishedAt: row.finished_at } : {}),
  };
}

export class ToolAttemptStore {
  constructor(private readonly db: Database.Database) {}

  begin(input: ToolAttemptBeginInput): ToolAttempt {
    return this.db
      .transaction(() => {
        const current = this.db
          .prepare(
            "SELECT coalesce(run_id,id) AS run_id, status, terminal_status, outcome_reason FROM tasks WHERE id=?",
          )
          .get(input.taskId) as
          | {
              run_id: string;
              status: string;
              terminal_status: string | null;
              outcome_reason: string | null;
            }
          | undefined;
        if (
          (input.runId && current?.run_id !== input.runId) ||
          (current &&
            (["completed", "failed", "cancelled", "interrupted"].includes(current.status) ||
              current.outcome_reason === "cancelling" ||
              current.terminal_status === "awaiting_verification"))
        ) {
          throw new Error("This run is no longer active. The tool was not dispatched.");
        }
        // Rewording a request or switching the tool on the same target does not resolve an
        // unknown effect. Only the original receipt, read-back or review can clear it.
        const command =
          input.toolName === "application_operation" ? input.applicationCommand : undefined;
        const unsettled = this.db
          .prepare(`SELECT id FROM tool_attempts
        WHERE task_id = ? AND status IN ('started','unknown')
          AND NOT (? IS NOT NULL AND tool_name = 'application_operation'
            AND application_id IS ? AND run_id IS ?) AND
          (operation_id = ? OR (tool_name = ? AND (args_hash = ? OR status='unknown'))
           OR (status='unknown' AND (target = ? OR run_id IS NOT ?))) LIMIT 1`)
          .get(
            input.taskId,
            command?.action === "cancel" ? command.operationId : null,
            command?.operationId ?? null,
            current?.run_id ?? null,
            input.operationId ?? input.id,
            input.toolName.slice(0, 200),
            input.argsHash,
            input.target?.slice(0, MAX_TEXT) ?? null,
            current?.run_id ?? null,
          );
        if (unsettled)
          throw new Error("Check the outstanding change before repeating this operation.");
        const inserted = this.db
          .prepare(`INSERT INTO tool_attempts
        (id, task_id, step_id, tool_name, args_hash, idempotency_key, effect, target, status,
          started_at, operation_id, run_id, expected_hash, owner_pid, awaiting_dispatch, application_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            input.id,
            input.taskId,
            input.stepId ?? null,
            input.toolName.slice(0, 200),
            input.argsHash,
            input.idempotencyKey,
            input.effect,
            input.target?.slice(0, MAX_TEXT) ?? null,
            input.startedAt,
            input.operationId ?? input.id,
            current?.run_id ?? null,
            input.expectedHash ?? null,
            input.ownerPid ?? null,
            input.awaitingDispatch ? 1 : 0,
            command?.action === "execute" ? command.operationId : null,
          );
        if (inserted.changes !== 1) throw new Error("Could not record the tool intent.");
        return mapRow(
          this.db.prepare("SELECT * FROM tool_attempts WHERE id = ?").get(input.id) as Row,
        );
      })
      .immediate();
  }

  /** A reviewed file write asks for approval from inside its handler, before any effect. Until
   * that approval is given the call has not started, so a restart must not read it as a possible
   * change. `markDispatched` takes the call across the boundary again. */
  holdForApproval(id: string, taskId: string, runId: string): boolean {
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET awaiting_dispatch=1
      WHERE id=? AND task_id=? AND run_id=? AND tool_name='write_file'
        AND awaiting_dispatch=0 AND status='started'`)
        .run(id, taskId, runId).changes === 1
    );
  }

  /** Move an admitted call across the last local approval boundary once.
   * Shutdown and cancellation race this write under the same SQLite lock. */
  markDispatched(id: string, taskId: string, runId: string): boolean {
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET awaiting_dispatch=0
      WHERE id=? AND task_id=? AND run_id=? AND awaiting_dispatch=1 AND status='started'
        AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=tool_attempts.task_id
          AND COALESCE(t.run_id,t.id)=tool_attempts.run_id
          AND t.status NOT IN ('completed','cancelled','failed','interrupted')
          AND t.outcome_reason IS NOT 'cancelling' AND t.terminal_status IS NOT 'awaiting_verification')`)
        .run(id, taskId, runId).changes === 1
    );
  }

  /** Bind before handoff. A retry may repeat the exact binding, never replace it. */
  bindPilotCase(
    id: string,
    taskId: string,
    runId: string,
    toolName: string,
    key: string,
    issueKey?: string,
  ): boolean {
    if (!/^[a-f0-9]{64}$/.test(key) || (issueKey !== undefined && !/^[a-f0-9]{64}$/.test(issueKey)))
      return false;
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET pilot_case_key=?,pilot_issue_key=coalesce(pilot_issue_key,?)
      WHERE id=? AND task_id=? AND run_id=? AND tool_name=? AND status='started'
      AND (pilot_case_key IS NULL OR pilot_case_key=?)
      AND (pilot_issue_key IS NULL OR pilot_issue_key=?)`)
        .run(key, issueKey ?? null, id, taskId, runId, toolName, key, issueKey ?? null).changes ===
      1
    );
  }

  /** The remote job key is opaque and stored only as a tool/provider-scoped digest.
   * Never reassign it to a new attempt, even if an old job completed. */
  bindJob(id: string, taskId: string, runId: string, toolName: string, jobHash: string): boolean {
    if (!/^[a-f0-9]{64}$/.test(jobHash)) return false;
    return (
      this.db
        .prepare(`UPDATE OR IGNORE tool_attempts SET job_hash=?
      WHERE id=? AND task_id=? AND run_id=? AND tool_name=? AND job_hash IS NULL
      AND awaiting_dispatch=0 AND status IN ('started','unknown')`)
        .run(jobHash, id, taskId, runId, toolName).changes === 1
    );
  }

  /** Check ownership again immediately before publishing a job result. */
  hasPendingJob(taskId: string, runId: string, toolName: string, jobHash: string): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM tool_attempts a JOIN tasks t ON t.id=a.task_id
      WHERE a.task_id=? AND a.run_id=? AND a.tool_name=? AND a.job_hash=?
        AND a.status IN ('started','unknown') AND COALESCE(t.run_id,t.id)=a.run_id
        AND t.status NOT IN ('completed','cancelled','failed','interrupted')
        AND t.outcome_reason IS NOT 'cancelling' AND t.terminal_status IS NOT 'awaiting_verification'`)
      .get(taskId, runId, toolName, jobHash);
  }

  /** A definitive receipt can arrive after Stop. It never mutates the run itself. */
  settleJob(
    taskId: string,
    runId: string,
    toolName: string,
    jobHash: string,
    status: "completed" | "failed" | "cancelled",
  ): boolean {
    if (!["completed", "failed", "cancelled"].includes(status)) return false;
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET status=?, finished_at=?, resolution='job_receipt'
      WHERE task_id=? AND run_id=? AND tool_name=? AND job_hash=? AND status IN ('started','unknown')`)
        .run(status, Date.now(), taskId, runId, toolName, jobHash).changes === 1
    );
  }

  /** The host calls this after a durable application update. Only the matching execute
   * can be resolved, and only from the latest stored projection. A submitted operation,
   * missing data, unmet criteria or an expired check never supplies a success receipt. */
  settleApplication(taskId: string, operationId: string): boolean {
    return this.db
      .transaction(() => {
        const row = this.db
          .prepare(`SELECT a.id, a.run_id, o.workspace_id, o.data FROM tool_attempts a
        JOIN application_operations o ON o.id=a.application_id AND o.task_id=a.task_id
        JOIN tasks t ON t.id=a.task_id AND t.workspace_id=o.workspace_id AND coalesce(t.run_id,t.id)=a.run_id
        WHERE a.task_id=? AND a.application_id=? AND a.tool_name='application_operation'
          AND a.status='unknown' ORDER BY a.rowid DESC LIMIT 1`)
          .get(taskId, operationId) as
          | { id: string; run_id: string; workspace_id: string; data: string }
          | undefined;
        if (!row) return false;
        let status;
        try {
          const operation = JSON.parse(row.data) as ApplicationOperation;
          if (
            operation.id !== operationId ||
            operation.request.taskId !== taskId ||
            operation.request.workspaceId !== row.workspace_id ||
            (operation.taskRunId ?? operation.request.taskId) !== row.run_id
          )
            return false;
          status = projectApplicationOperation(operation).status;
        } catch {
          return false;
        }
        if (status !== "complete" && status !== "failed" && status !== "cancelled") return false;
        return (
          this.db
            .prepare(`UPDATE tool_attempts SET status=?, finished_at=?, resolution='application_receipt'
        WHERE id=? AND status='unknown'`)
            .run(status === "complete" ? "completed" : status, Date.now(), row.id).changes === 1
        );
      })
      .immediate();
  }

  /**
   * Starting a sub-agent changes only CoWork's own database, so that decides an unclear call and
   * nobody has to check it. `onlyStarted` is for a handler that may still be saving its run: a
   * missing run proves nothing then. A remote agent that may or may not have received the work
   * stays unknown.
   */
  private settleAgentStart(id: string, onlyStarted = false): void {
    const call = this.db
      .prepare(`SELECT id, task_id, tool_name, started_at, finished_at FROM tool_attempts
        WHERE id=? AND status='unknown' AND tool_name IN ${STARTS_RECORDED_AGENTS}`)
      .get(id) as
      | {
          id: string;
          task_id: string;
          tool_name: string;
          started_at: number;
          finished_at: number | null;
        }
      | undefined;
    if (!call) return;
    // Runs saved before the call was noted on them are matched by the time of the call.
    const runs = this.db
      .prepare(`SELECT EXISTS(SELECT 1 FROM orchestration_graph_nodes n WHERE n.run_id=r.id
          AND n.dispatch_target='remote_acp' AND n.remote_task_id IS NULL
          AND n.status NOT IN ('pending','ready','completed','failed')) AS unclear
        FROM orchestration_graph_runs r
        WHERE r.root_task_id=? AND json_extract(r.metadata,'$.createdBy')=?
          AND CASE WHEN json_extract(r.metadata,'$.toolAttemptId') IS NULL
            THEN r.created_at BETWEEN ? AND ?
            ELSE json_extract(r.metadata,'$.toolAttemptId')=? END`)
      .all(
        call.task_id,
        call.tool_name,
        call.started_at,
        call.finished_at ?? Date.now(),
        call.id,
      ) as { unclear: number }[];
    if (runs.some((run) => run.unclear) || (onlyStarted && !runs.length)) return;
    this.db
      .prepare(`UPDATE tool_attempts SET status=?, reason=?, resolution='${AGENT_RECORD}'
        WHERE id=? AND status='unknown'`)
      .run(
        runs.length ? "completed" : "cancelled",
        runs.length ? "agent_started" : "not_dispatched",
        call.id,
      );
  }

  /** At startup, for calls that an earlier process or version left unclear. Returns their tasks. */
  reconcileAgentStarts(): string[] {
    const calls = this.db
      .prepare(`SELECT id, task_id FROM tool_attempts
        WHERE status='unknown' AND tool_name IN ${STARTS_RECORDED_AGENTS}`)
      .all() as { id: string; task_id: string }[];
    for (const call of calls) this.settleAgentStart(call.id);
    return [...new Set(calls.map((call) => call.task_id))];
  }

  /** Recover if the process died after operation persistence but before notification. */
  reconcileApplications(): void {
    const pending = this.db
      .prepare(`SELECT task_id,application_id FROM tool_attempts
      WHERE application_id IS NOT NULL AND status='unknown'`)
      .all() as { task_id: string; application_id: string }[];
    for (const row of pending) this.settleApplication(row.task_id, row.application_id);
  }

  /** A repeat of the whole plan cannot safely skip or deduplicate an earlier
   * send. Only an explicit new request may repeat a confirmed effect. */
  assertReplayable(taskId: string, runId: string): void {
    const row = this.db
      .prepare(`SELECT 1 FROM tool_attempts WHERE task_id=? AND
      (status IN ('started','unknown') OR
        (COALESCE(run_id,task_id)=? AND status IN ('completed','checked'))) LIMIT 1`)
      .get(taskId, runId);
    if (row) throw new RunReplayBlockedError();
  }

  /** A receipt can commit before its step checkpoint. Never replay that step
   * based on a snapshot that predates the effect, even if the outcome is known.
   * Calls without a step cannot be skipped by the restored plan. */
  hasUncheckpointedEffect(
    taskId: string,
    runId: string,
    completedSteps?: ReadonlyMap<string, number>,
  ): boolean {
    const confirmed = this.db
      .prepare(`SELECT step_id, finished_at FROM tool_attempts
      WHERE task_id=? AND COALESCE(run_id,task_id)=?
        AND status IN ('completed','checked')`)
      .iterate(taskId, runId) as Iterable<{ step_id: string | null; finished_at: number | null }>;
    for (const receipt of confirmed) {
      const completedAt = receipt.step_id ? completedSteps?.get(receipt.step_id) : undefined;
      if (completedAt === undefined || !receipt.finished_at || completedAt < receipt.finished_at)
        return true;
    }
    return false;
  }

  /** Startup includes historical terminal rows whose calls were never reconciled. */
  unresolvedTaskIds(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT task_id FROM tool_attempts WHERE status IN ('started','unknown')")
      .all() as { task_id: string }[];
    return rows.map((row) => row.task_id);
  }

  /** Filter first. The presentation limit must never hide uncertainty behind recent successes. */
  openForTask(taskId: string, limit = MAX_LIST): ToolAttempt[] {
    const rows = this.db
      .prepare(`SELECT * FROM tool_attempts
      WHERE task_id=? AND status IN ('started','unknown') ORDER BY started_at, rowid LIMIT ?`)
      .all(taskId, Math.min(MAX_LIST, Math.max(1, Math.floor(limit)))) as Row[];
    return rows.map(mapRow);
  }

  /** A complete read can confirm the desired bytes of only the latest replacement of this file. */
  confirmFile(
    taskId: string,
    target: string,
    digest: string,
    checkedAt: number,
    runId?: string,
  ): boolean {
    if (!/^[a-f0-9]{64}$/.test(digest) || !target || target.length >= MAX_TEXT) return false;
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET status='checked', resolution='content_sha256', finished_at=?
      WHERE rowid=(SELECT rowid FROM tool_attempts WHERE task_id=? AND target=? ORDER BY rowid DESC LIMIT 1)
        AND tool_name='write_file' AND status='unknown' AND expected_hash=?
        AND run_id IS coalesce(?, (SELECT coalesce(run_id,id) FROM tasks WHERE id=?))`)
        .run(checkedAt, taskId, target, digest, runId ?? null, taskId).changes === 1
    );
  }

  /** Host-only operator attestation, conditional on the exact unresolved attempt. No action is replayed. */
  resolveAttempt(
    taskId: string,
    attemptId: string,
    operationId: string,
    decision: "observed" | "not_applied",
    at: number,
  ): boolean {
    if (decision !== "observed" && decision !== "not_applied")
      throw new Error("Choose a supported resolution.");
    return (
      this.db
        .prepare(`UPDATE tool_attempts SET status=?, resolution=?, finished_at=?
      WHERE task_id=? AND id=? AND coalesce(operation_id,id)=? AND status='unknown'`)
        .run(
          decision === "observed" ? "checked" : "failed",
          "operator_" + decision,
          at,
          taskId,
          attemptId,
          operationId,
        ).changes === 1
    );
  }

  /**
   * Record how a call ended. A later definite result replaces `unknown` (a late completion is
   * more accurate than the guess made at a timeout or stop), and a background command's exit
   * replaces its confirmed start (keeping the start's time, which step checkpoints compare
   * with); any other finished row is not reopened.
   */
  finish(
    id: string,
    status: Exclude<ToolAttemptStatus, "started" | "checked">,
    finishedAt: number,
    reason?: string,
  ): ToolAttempt | undefined {
    this.db
      .prepare(
        `UPDATE tool_attempts
            SET status = CASE WHEN awaiting_dispatch=1 AND ? IN ('unknown','completed') THEN 'cancelled' ELSE ? END,
                reason = CASE WHEN awaiting_dispatch=1 THEN 'not_dispatched' ELSE ? END,
                finished_at = CASE WHEN status = 'completed' THEN finished_at ELSE ? END
          WHERE id = ? AND (status IN ('started', 'unknown')
            OR (status = 'completed' AND reason = '${BACKGROUND_STARTED}'))`,
      )
      .run(status, status, reason ? reason.slice(0, MAX_TEXT) : null, finishedAt, id);
    let row = this.db.prepare("SELECT * FROM tool_attempts WHERE id = ?").get(id) as
      | Row
      | undefined;
    if (
      row?.status === "unknown" &&
      typeof row.application_id === "string" &&
      this.settleApplication(String(row.task_id), row.application_id)
    ) {
      row = this.db.prepare("SELECT * FROM tool_attempts WHERE id=?").get(id) as Row;
    }
    if (row?.status === "unknown") {
      this.settleAgentStart(id, true);
      row = this.db.prepare("SELECT * FROM tool_attempts WHERE id=?").get(id) as Row;
    }
    return row ? mapRow(row) : undefined;
  }

  /** Filter by the instant of the stop before applying the UI cap. */
  inFlightAt(taskId: string, at: number): ToolAttempt[] {
    const rows = this.db
      .prepare(`SELECT * FROM tool_attempts WHERE task_id=?
      AND awaiting_dispatch=0 AND started_at<=? AND (finished_at IS NULL OR finished_at>=?)
      ORDER BY started_at DESC, rowid DESC LIMIT 20`)
      .all(taskId, at, at) as Row[];
    return rows.map(mapRow).reverse();
  }

  /** The task's most recent attempts, oldest first. */
  listForTask(taskId: string, limit = MAX_LIST): ToolAttempt[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tool_attempts WHERE task_id = ?
          ORDER BY started_at DESC, id DESC LIMIT ?`,
      )
      .all(taskId, Math.min(MAX_LIST, Math.max(1, Math.floor(limit)))) as Row[];
    return rows.map(mapRow).reverse();
  }

  /** A stopped task's calls that never finished: their outcome is now unknown. */
  markStartedUnknown(taskId: string, reason: string, finishedAt: number): ToolAttempt[] {
    const rows = this.db
      .prepare(`UPDATE tool_attempts SET status=CASE WHEN awaiting_dispatch=1 THEN 'cancelled' ELSE 'unknown' END,
        reason=CASE WHEN awaiting_dispatch=1 THEN 'not_dispatched' ELSE ? END, finished_at=?
      WHERE task_id=? AND status='started' RETURNING *`)
      .all(reason.slice(0, MAX_TEXT), finishedAt, taskId) as Row[];
    for (const row of rows) this.settleAgentStart(String(row.id));
    return rows.map(mapRow);
  }

  /**
   * Startup recovery: calls left `started` by a previous process for tasks that are not
   * running now become `unknown`. Bounded per call; returns the affected task ids, and the
   * caller repeats until it returns none.
   */
  recoverStartedAttempts(runningTaskIds: string[], finishedAt: number): string[] {
    return this.db
      .transaction(() => {
        const owners = this.db
          .prepare(
            "SELECT DISTINCT owner_pid FROM tool_attempts WHERE status='started' AND owner_pid IS NOT NULL",
          )
          .all() as { owner_pid: number }[];
        const live = owners.map((row) => row.owner_pid).filter(isProcessAlive);
        const rows = this.db
          .prepare(`UPDATE tool_attempts SET status=CASE WHEN awaiting_dispatch=1 THEN 'cancelled' ELSE 'unknown' END,
        reason=CASE WHEN awaiting_dispatch=1 THEN 'not_dispatched' ELSE 'process_restarted' END, finished_at=?
      WHERE rowid IN (SELECT rowid FROM tool_attempts WHERE status='started'
        AND task_id NOT IN (SELECT value FROM json_each(?))
        AND (owner_pid IS NULL OR owner_pid NOT IN (SELECT value FROM json_each(?))) LIMIT ?)
        AND status='started' RETURNING task_id`)
          .all(finishedAt, JSON.stringify(runningTaskIds), JSON.stringify(live), MAX_LIST) as Row[];
        return [...new Set(rows.map((row) => String(row.task_id)))];
      })
      .immediate();
  }
}
