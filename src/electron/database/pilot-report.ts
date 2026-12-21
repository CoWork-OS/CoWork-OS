import type Database from "better-sqlite3";
import {
  pilotTools,
  type PilotCounts,
  type PilotSnapshot,
  type PilotTool,
} from "../../shared/pilot-report";
import { normalizeLlmProviderType } from "../../shared/llmProviderDisplay";
import { calculateCost, getCacheTokenAccounting, isModelPriced } from "../agent/llm/pricing";
import { awuCompletedCondition, awuOutcomeExpression } from "../reports/awu-outcomes";

const tools = Object.keys(pilotTools) as PilotTool[];
const names = tools.flatMap((tool) => [tool, "mcp_" + tool]);
const placeholders = names.map(() => "?").join(",");
const cohort = `FROM tasks t JOIN tool_attempts a ON a.task_id=t.id
 WHERE t.workspace_id=? AND a.started_at BETWEEN ? AND ? AND a.tool_name IN (${placeholders})`;

function empty(): PilotCounts {
  return {
    cases: 0,
    returning: 0,
    repeatVerified: 0,
    unlinked: 0,
    intents: 0,
    attempts: 0,
    confirmed: 0,
    closures: 0,
    blocked: 0,
    mismatched: 0,
    unknown: 0,
    manualObserved: 0,
    manualNotApplied: 0,
    failed: 0,
  };
}

export type PilotAttempt = {
  id: string;
  pilot_case_key: string | null;
  pilot_issue_key: string | null;
  task_id: string;
  tool_name: string;
  idempotency_key: string;
  run_id: string | null;
  operation_id: string | null;
  started_at: number;
  status: string;
  resolution: string | null;
  reason: string | null;
};
type Outcome = Exclude<
  keyof PilotCounts,
  "attempts" | "intents" | "cases" | "returning" | "repeatVerified" | "unlinked"
>;
type Receipt = Record<string, unknown>;

export function classifyPilotOutcome(
  a: PilotAttempt,
  tool: PilotTool,
  r: Receipt | undefined,
  now: number,
): Outcome {
  if (a.status === "checked" && a.resolution === "operator_observed") return "manualObserved";
  if (a.status === "failed" && a.resolution === "operator_not_applied") return "manualNotApplied";
  if (a.reason === "not_dispatched" || a.status === "cancelled") return "failed";
  if (!r) return a.status === "failed" ? "failed" : "unknown";
  // A receipt for another operation, run, task or connector cannot substantiate this update.
  if (
    !a.idempotency_key ||
    r.tool !== tool ||
    r.idempotencyKey !== a.idempotency_key ||
    (a.run_id && r.taskRunId !== a.run_id) ||
    (a.operation_id && r.operationId !== a.operation_id) ||
    typeof r.checkedAt !== "number" ||
    !Number.isSafeInteger(r.checkedAt) ||
    r.checkedAt < a.started_at ||
    r.checkedAt > now
  )
    return "unknown";
  if (r.contract === "case-closure.v1" && r.technicalStatus === "not_sent" && a.status === "failed")
    return "blocked";
  if (
    r.status === "contradicted" ||
    r.technicalStatus === "contradicted" ||
    r.businessStatus === "contradicted"
  )
    return "mismatched";
  if (a.status !== "completed" || r.status !== "verified" || r.observed !== true) return "unknown";
  if (r.expiresAt !== undefined && (typeof r.expiresAt !== "number" || r.expiresAt <= r.checkedAt))
    return "unknown";
  if (r.contract === undefined && r.businessStatus === undefined && r.technicalStatus === undefined)
    return "confirmed";
  // Historical yield measures the decision when it was checked, never current authorization.
  return r.contract === "case-closure.v1" &&
    r.technicalStatus === "verified" &&
    r.businessStatus === "verified" &&
    Array.isArray(r.unmetCriteria) &&
    r.unmetCriteria.length === 0 &&
    typeof r.expiresAt === "number" &&
    typeof r.referenceDigest === "string" &&
    /^[a-f0-9]{64}$/.test(r.referenceDigest)
    ? "closures"
    : "unknown";
}

export function pilotIdentity(db: Database.Database, workspaceId: string) {
  // A Jira read-back can link a mutable issue key to its stable numeric id.
  // Never guess which issue an unresolved write targeted after key reassignment.
  const aliases = new Map<string, string | null>();
  const valid = (value: string | null): value is string => !!value && /^[a-f0-9]{64}$/.test(value);
  const pairs = db
    .prepare(`SELECT DISTINCT a.pilot_case_key,a.pilot_issue_key
      FROM tool_attempts a JOIN tasks t ON t.id=a.task_id
      WHERE t.workspace_id=? AND a.tool_name IN ('jira.update_issue','mcp_jira.update_issue')
      AND a.pilot_issue_key IS NOT NULL`)
    .iterate(workspaceId) as Iterable<Pick<PilotAttempt, "pilot_case_key" | "pilot_issue_key">>;
  for (const { pilot_case_key: key, pilot_issue_key: issue } of pairs) {
    if (valid(key) && valid(issue))
      aliases.set(key, aliases.has(key) && aliases.get(key) !== issue ? null : issue);
  }
  const identity = (a: PilotAttempt, tool: PilotTool) => {
    const key = a.pilot_case_key;
    if (!valid(key)) return;
    if (tool !== "jira.update_issue") return key;
    if (a.pilot_issue_key !== null) return valid(a.pilot_issue_key) ? a.pilot_issue_key : undefined;
    if (aliases.has(key)) return aliases.get(key);
    // Without a numeric read-back, a successful key-only update might already
    // have been counted under a different issue key. Withhold that credit.
    return a.status === "completed" ? undefined : key;
  };
  return { identity, aliases };
}

type Call = {
  task_id: string;
  model_key: string | null;
  model_id: string | null;
  provider_type: string | null;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost: number;
  success: number;
};
function callCost(c: Call): number | null {
  if (c.cost > 0 && Number.isFinite(c.cost)) return c.cost;
  // Error telemetry writes zero placeholders when usage was never reported.
  if (!c.success && c.input_tokens + c.output_tokens === 0) return null;
  const model = c.model_key || c.model_id || "unknown";
  const providerType = normalizeLlmProviderType(c.provider_type) || null;
  if (c.cost !== 0 || !isModelPriced(model, providerType)) return null;
  return calculateCost(
    model,
    c.input_tokens,
    c.output_tokens,
    c.cached_tokens,
    0,
    getCacheTokenAccounting(providerType, model),
    { providerType },
  );
}

/** One read transaction pins the task set, attempts, receipts and spend to the same snapshot.
 * Only run on demand. No additional scans in Usage Insights' background prefetch. */
export function readPilotReport(
  db: Database.Database,
  workspaceId: string,
  startMs: number,
  endMs: number,
): PilotSnapshot {
  const args = [workspaceId, startMs, endMs, ...names];
  return db.transaction(() => {
    const generatedAt = Date.now();
    const rows = new Map(tools.map((tool) => [tool, { tool, ...empty() }]));
    const totals = empty();
    const tasks = new Set<string>();
    let contractVerified = 0,
      statusOnly = 0;
    const taskRows = db
      .prepare(
        `SELECT DISTINCT t.id, CASE WHEN ${awuCompletedCondition("t.")} THEN ${awuOutcomeExpression("t.")} ELSE 'other' END AS outcome ${cohort}`,
      )
      .iterate(...args) as Iterable<{ id: string; outcome: string }>;
    for (const task of taskRows) {
      tasks.add(task.id);
      if (task.outcome === "verified_contract") contractVerified++;
      if (task.outcome === "verified_terminal") statusOnly++;
    }
    const { identity, aliases } = pilotIdentity(db, workspaceId);
    const fields = `a.id,a.task_id,a.tool_name,a.idempotency_key,a.run_id,a.operation_id,a.started_at,
      a.status,a.resolution,a.reason,a.pilot_case_key,a.pilot_issue_key`;
    const attempts = db
      .prepare(`SELECT ${fields}
      ${cohort} ORDER BY a.started_at DESC,a.rowid DESC`)
      .iterate(...args) as Iterable<PilotAttempt>;
    const seen = new Set<string>();
    const current = new Map<string, PilotAttempt>();
    const keys = new Set<string>();
    for (const a of attempts) {
      const tool = a.tool_name.replace(/^mcp_/, "") as PilotTool;
      const row = rows.get(tool)!;
      row.attempts++;
      const intent = JSON.stringify([a.task_id, tool, a.idempotency_key || a.id]);
      if (seen.has(intent)) continue;
      seen.add(intent);
      row.intents++;
      const key = identity(a, tool);
      if (!key) {
        row.unlinked++;
        continue;
      }
      keys.add(key);
      // Keep the latest attempt, including an unresolved or contradictory result.
      if (!current.has(tool + key)) current.set(tool + key, a);
    }
    for (const [key, issue] of aliases) if (issue && keys.has(issue)) keys.add(key);
    // Only fetch retained history for records touched in this window. A previous
    // failed attempt must not consume the first successful closure.
    const history = db.prepare(`SELECT ${fields} FROM tool_attempts a JOIN tasks t ON t.id=a.task_id
      WHERE t.workspace_id=? AND a.started_at<? AND a.tool_name IN (${placeholders})
      AND (a.pilot_case_key IN (SELECT value FROM json_each(?))
        OR a.pilot_issue_key IN (SELECT value FROM json_each(?)))`);
    const keyList = JSON.stringify([...keys]);
    const prior = new Map<string, PilotAttempt[]>();
    const receiptTasks = new Set(tasks);
    for (const a of history.iterate(
      workspaceId,
      startMs,
      ...names,
      keyList,
      keyList,
    ) as Iterable<PilotAttempt>) {
      const tool = a.tool_name.replace(/^mcp_/, "") as PilotTool;
      const key = identity(a, tool);
      if (!key || !current.has(tool + key)) continue;
      if (!prior.has(tool + key)) prior.set(tool + key, []);
      if (a.status === "completed") {
        prior.get(tool + key)!.push(a);
        receiptTasks.add(a.task_id);
      }
    }
    const receipts = new Map<string, Receipt>();
    const events = db
      .prepare(`SELECT e.task_id,e.payload FROM task_events e
      WHERE e.task_id IN (SELECT value FROM json_each(?))
      AND (e.legacy_type='tool_receipt_recorded' OR e.type='tool_receipt_recorded')
      ORDER BY e.task_id,e.seq,e.timestamp,e.rowid`)
      .iterate(JSON.stringify([...receiptTasks])) as Iterable<{ task_id: string; payload: string }>;
    for (const e of events) {
      let receipt: Receipt;
      try {
        receipt = JSON.parse(e.payload);
      } catch {
        continue;
      }
      if (typeof receipt?.attemptId === "string")
        receipts.set(JSON.stringify([e.task_id, receipt.attemptId]), receipt);
    }
    for (const [key, a] of current) {
      const tool = a.tool_name.replace(/^mcp_/, "") as PilotTool;
      const row = rows.get(tool)!;
      row.cases++;
      const earlier = prior.get(key);
      if (earlier) row.returning++;
      const classify = (attempt: PilotAttempt) =>
        classifyPilotOutcome(
          attempt,
          tool,
          receipts.get(JSON.stringify([attempt.task_id, attempt.id])),
          generatedAt,
        );
      const status = classify(a);
      const repeat =
        (status === "closures" || status === "confirmed") &&
        earlier?.some((previous) => {
          const result = classify(previous);
          return result === "closures" || result === status;
        });
      row[repeat ? "repeatVerified" : status]++;
    }
    const workflows = [...rows.values()].filter((r) => r.intents > 0);
    for (const row of workflows)
      for (const key of Object.keys(totals) as (keyof PilotCounts)[]) totals[key] += row[key];

    // Membership instead of a join prevents charging each call once per attempted write.
    const calls = db
      .prepare(`SELECT task_id,model_key,model_id,provider_type,input_tokens,output_tokens,cached_tokens,cost,success
      FROM llm_call_events WHERE workspace_id=? AND timestamp BETWEEN ? AND ?
      AND task_id IN (SELECT t.id ${cohort})`)
      .iterate(workspaceId, startMs, endMs, ...args) as Iterable<Call>;
    let knownCost = 0,
      unpricedCalls = 0,
      failedCalls = 0,
      callCount = 0;
    const pricedTasks = new Set<string>();
    for (const call of calls) {
      pricedTasks.add(call.task_id);
      callCount++;
      if (!call.success) failedCalls++;
      const price = callCost(call);
      if (price === null || !Number.isFinite(price)) unpricedCalls++;
      else knownCost += price;
    }
    const tasksWithoutCalls = tasks.size - pricedTasks.size;
    return {
      startMs,
      endMs,
      generatedAt,
      totals,
      workflows,
      taskCount: tasks.size,
      contractVerified,
      statusOnly,
      calls: callCount,
      failedCalls,
      unpricedCalls,
      tasksWithoutCalls,
      knownCost,
      costPerClosure:
        totals.closures > 0 && !unpricedCalls && !tasksWithoutCalls
          ? knownCost / totals.closures
          : null,
    };
  })();
}
