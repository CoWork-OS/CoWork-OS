import type { RecordSet } from "../mcp/affected-records";
import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import type { IncidentEvidence, IncidentCall } from "../../shared/incident-recovery";
import { pilotTools, type PilotTool } from "../../shared/pilot-report";
import { classifyPilotOutcome, pilotIdentity, type PilotAttempt } from "./pilot-report";

export type EvidenceRequest = {
  workspaceId: string;
  pausedAt: number;
  calls: (Pick<IncidentCall, "tool" | "taskId" | "attemptId"> & { affected?: RecordSet })[];
};

// The journal intentionally contains no tool arguments. Match both ledger keys
// and the workspace before making a task navigable or attributing a record.
export function readIncidentEvidence(
  db: Database.Database,
  request: EvidenceRequest,
): IncidentEvidence[] {
  const { workspaceId, calls } = request;
  if (
    !Number.isSafeInteger(request.pausedAt) ||
    !workspaceId ||
    workspaceId === "__all__" ||
    !Array.isArray(calls) ||
    calls.length > 200
  )
    throw new Error("Invalid incident scope.");
  return db.transaction(() => {
    const { identity, aliases } = pilotIdentity(db, workspaceId);
    const lookup = db.prepare(`SELECT t.id AS owner,a.finished_at AS finished,
       coalesce(nullif(r.display_name,''),nullif(t.worker_role,''),t.agent_type,'main') AS agent,
       a.id,a.task_id,a.tool_name,a.idempotency_key,a.run_id,a.operation_id,a.started_at,
       a.status,a.resolution,a.reason,a.pilot_case_key,a.pilot_issue_key
       FROM tasks t LEFT JOIN agent_roles r ON r.id=t.assigned_agent_role_id
       LEFT JOIN tool_attempts a ON a.task_id=t.id AND a.id=?
       WHERE t.workspace_id=? AND t.id=?`);
    const receipt = db.prepare(`SELECT payload FROM task_events WHERE task_id=?
      AND (legacy_type='tool_receipt_recorded' OR type='tool_receipt_recorded')
      AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$.attemptId') END=?
      ORDER BY seq DESC,timestamp DESC,rowid DESC LIMIT 1`);
    const now = Date.now();
    const evidence = (a: PilotAttempt) => {
      const event = receipt.get(a.task_id, a.id) as { payload: string } | undefined;
      return event ? JSON.parse(event.payload) : undefined;
    };
    // Later work is context only. It stays outside the captured set and never
    // implies that a correction was appropriate or resolved the original issue.
    const later =
      db.prepare(`SELECT a.id,a.task_id,a.tool_name,a.idempotency_key,a.run_id,a.operation_id,a.started_at,
       a.status,a.resolution,a.reason,a.pilot_case_key,a.pilot_issue_key
       FROM tool_attempts a JOIN tasks t ON t.id=a.task_id
       WHERE t.workspace_id=? AND a.started_at>? AND a.tool_name IN (?,?)
       AND (a.pilot_case_key IN (SELECT value FROM json_each(?)) OR a.pilot_issue_key=?)
       ORDER BY (a.status IN ('started','unknown')) DESC, a.started_at DESC,a.rowid DESC`);
    const related = new Map<string, string[]>();
    for (const [alias, id] of aliases)
      if (id) {
        if (!related.has(id)) related.set(id, []);
        related.get(id)!.push(alias);
      }
    const cache = new Map<string, IncidentEvidence["subsequent"]>();
    const latest = (key: string, tool: PilotTool) => {
      if (cache.has(tool + key)) return cache.get(tool + key);
      const keys = JSON.stringify([key, ...(related.get(key) ?? [])]);
      const rows = later.iterate(
        workspaceId,
        request.pausedAt,
        tool,
        "mcp_" + tool,
        keys,
        key,
      ) as Iterable<PilotAttempt>;
      for (const row of rows) {
        if (identity(row, tool) !== key) continue;
        const result = {
          taskId: row.task_id,
          at: row.started_at,
          outcome: classifyPilotOutcome(row, tool, evidence(row), now),
          unresolved: row.status === "started" || row.status === "unknown",
        };
        cache.set(tool + key, result);
        return result;
      }
      cache.set(tool + key, undefined);
    };
    const reference = (key: string, tool?: PilotTool) =>
      createHash("sha256")
        .update("incident.v1/" + (tool ?? "external") + "/" + key)
        .digest("hex")
        .slice(0, 24);
    return calls.map((call): IncidentEvidence => {
      const a = lookup.get(call.attemptId, workspaceId, call.taskId) as
        | (PilotAttempt & { owner: string; agent: string; finished: number | null })
        | undefined;
      const base: IncidentEvidence = {
        taskId: a?.owner ?? null,
        agent: a?.agent.slice(0, 100),
        outcome: "unverified",
      };
      if (call.affected) {
        const { status, keys, tool, committedAt, positions, findings } = call.affected;
        base.audit = status;
        if (status === "confirmed") {
          base.committedAt = committedAt;
          base.receiptId = call.affected.actionId;
          base.affected = keys.map((key, index) => ({
            position: positions?.[index],
            contradiction: findings?.find((f) => f.position === positions?.[index])?.kind,
            record: reference(key, tool),
            subsequent: tool ? latest(key, tool) : undefined,
          }));
        }
      }
      if (!a) return { taskId: null, outcome: "unverified", ...(call.affected ? base : {}) };
      if (!a.id || a.tool_name.replace(/^mcp_/, "") !== call.tool.replace(/^mcp_/, "")) return base;
      if (a.finished) base.finishedAt = a.finished;
      base.unresolved = a.status === "started" || a.status === "unknown";
      if (a.resolution === "operator_observed" && a.status === "checked")
        base.outcome = "manualObserved";
      if (a.resolution === "operator_not_applied" && a.status === "failed")
        base.outcome = "manualNotApplied";
      const tool = a.tool_name.replace(/^mcp_/, "") as PilotTool;
      if (!Object.hasOwn(pilotTools, tool)) return base;
      const key = identity(a, tool);
      // A local case reference helps correlate tasks without exposing the ledger
      // hash or transferring customer fields, tool arguments or receipt text.
      if (key) base.record = reference(key, tool);
      if (key) base.subsequent = latest(key, tool);
      const event = evidence(a);
      const outcome = classifyPilotOutcome(a, tool, event, now);
      if (
        (outcome === "manualObserved" || outcome === "manualNotApplied") &&
        classifyPilotOutcome({ ...a, resolution: null }, tool, event, now) === "mismatched"
      )
        base.contradictedBeforeReview = true;
      if (key || !(outcome === "confirmed" || outcome === "closures")) base.outcome = outcome;
      return base;
    });
  })();
}
