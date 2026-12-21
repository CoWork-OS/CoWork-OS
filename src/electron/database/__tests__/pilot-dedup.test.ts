import { readIncidentEvidence } from "../incident-evidence";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseManager } from "../schema";
import { TaskStore, WorkspaceStore } from "../repositories";
import { readPilotReport } from "../pilot-report";
import { project, measuredUnitCost } from "../../../renderer/components/pilotMemo";
import { pilotCaseKey } from "../../mcp/pilot-case";
import type { PilotTool } from "../../../shared/pilot-report";

const input = {
  volume: "1000",
  rate: "75",
  saved: "4",
  review: "2",
  wage: "45",
  other: "250",
  model: "",
};
const tool = "salesforce.update_record",
  jira = "jira.update_issue";
const server = { id: "qa", name: "QA", enabled: true, transport: "stdio" as const };
describe("case-level pilot credit", () => {
  let root: string, manager: DatabaseManager, workspace: string, seq: number;
  function open() {
    manager = new DatabaseManager({ dbPath: path.join(root, "test.db") });
  }
  function restart() {
    manager.close();
    open();
  }
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-dedup-"));
    open();
    workspace = new WorkspaceStore(manager.getDatabase()).create("QA", root, {
      read: true,
      write: true,
      delete: false,
      shell: false,
      network: false,
    }).id;
    seq = 0;
  });
  afterEach(() => {
    manager.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  function add(
    at: number,
    id: string | null,
    mode: "closed" | "fields" | "unknown" | "contradicted" | "failed" = "closed",
    name: PilotTool = tool,
    numeric?: string,
  ) {
    const db = manager.getDatabase();
    const task = new TaskStore(db).create({
      workspaceId: workspace,
      title: "QA",
      prompt: "QA",
      status: "pending",
    });
    const attempt = "a" + ++seq;
    const key = (value: string) =>
      pilotCaseKey(workspace, server, name, { id: value, object: "Case" })!;
    const status =
      mode === "unknown"
        ? "started"
        : mode === "failed"
          ? "failed"
          : mode === "contradicted"
            ? "unknown"
            : "completed";
    db.prepare(`INSERT INTO tool_attempts(id,task_id,tool_name,args_hash,idempotency_key,effect,status,started_at,pilot_case_key,pilot_issue_key)
     VALUES(?,?,?,'args',?,'external',?,?,?,?)`).run(
      attempt,
      task.id,
      "mcp_" + name,
      attempt,
      status,
      at,
      id ? key(id) : null,
      numeric ? key(numeric) : null,
    );
    if (mode !== "unknown" && mode !== "failed") {
      const r = {
        tool: name,
        attemptId: attempt,
        idempotencyKey: attempt,
        observed: true,
        checkedAt: at,
        status: mode === "contradicted" ? "contradicted" : "verified",
        ...(mode === "fields"
          ? {}
          : {
              contract: "case-closure.v1",
              technicalStatus: "verified",
              businessStatus: "verified",
              expiresAt: at + 100,
              unmetCriteria: [],
              referenceDigest: "f".repeat(64),
            }),
      };
      db.prepare(
        "INSERT INTO task_events(id,task_id,timestamp,type,payload) VALUES(?,?,?,'tool_receipt_recorded',?)",
      ).run(attempt, task.id, at, JSON.stringify(r));
    }
    db.prepare(
      "INSERT INTO llm_call_events(id,workspace_id,task_id,timestamp,source_kind,cost,success) VALUES(?,?,?,?,'task_event',0.10,?)",
    ).run(attempt, workspace, task.id, at, mode === "failed" ? 0 : 1);
    return { taskId: task.id, attemptId: attempt, tool: name };
  }
  it("preserves a contradiction after manual resolution and surfaces only later work on that case", () => {
    const first = add(10, "500000000000042", "contradicted");
    const read = () =>
      readIncidentEvidence(manager.getDatabase(), {
        workspaceId: workspace,
        pausedAt: 11,
        calls: [first],
      })[0];
    add(12, "500000000000043", "fields");
    expect(read()).toMatchObject({ outcome: "mismatched", unresolved: true });
    expect(read().subsequent).toBeUndefined();
    manager
      .getDatabase()
      .prepare(
        "UPDATE tool_attempts SET status='checked',resolution='operator_observed' WHERE id=?",
      )
      .run(first.attemptId);
    const later = add(13, "500000000000042AAA", "fields");
    restart();
    expect(read()).toMatchObject({
      outcome: "manualObserved",
      contradictedBeforeReview: true,
      unresolved: false,
      subsequent: { taskId: later.taskId, at: 13, outcome: "confirmed", unresolved: false },
    });
    const interrupted = add(14, "500000000000042", "unknown");
    expect(read().subsequent).toMatchObject({
      taskId: interrupted.taskId,
      unresolved: true,
      outcome: "unknown",
    });
  });
  it("joins a renamed Jira issue by numeric id but excludes another issue using its old key", () => {
    const first = add(10, "OPS-42", "fields", jira, "123");
    const later = add(12, "NEW-42", "fields", jira, "123");
    add(13, "OPS-42", "fields", jira, "456");
    const [result] = readIncidentEvidence(manager.getDatabase(), {
      workspaceId: workspace,
      pausedAt: 11,
      calls: [first],
    });
    expect(result.subsequent).toMatchObject({ taskId: later.taskId, outcome: "confirmed" });
  });
  const report = (start = 1, end = 100) =>
    readPilotReport(manager.getDatabase(), workspace, start, end);
  it("keeps all costs while a new task, changed idempotency key and two cold reopens earn just one credit", () => {
    add(10, "500000000000042");
    const before = report();
    expect(before.totals.closures).toBe(1);
    expect(project(before, input)?.net).toBe(400);
    restart();
    add(20, "500000000000042AAA", "failed");
    expect(report().totals).toMatchObject({ closures: 0, failed: 1 });
    add(30, "500000000000042AAA");
    const after = report();
    expect(after).toMatchObject({
      taskCount: 3,
      calls: 3,
      failedCalls: 1,
      totals: { cases: 1, intents: 3, attempts: 3, closures: 1, unlinked: 0 },
    });
    expect(after.costPerClosure).toBeCloseTo(0.3);
    expect(measuredUnitCost(after)).toBeCloseTo(0.3);
    expect(project(after, input)?.net).toBeCloseTo(200);
    restart();
    expect(report().totals).toEqual(after.totals);
    expect(project(report(), input)).toEqual(project(after, input));
    expect(report(11).totals).toMatchObject({
      cases: 1,
      returning: 1,
      repeatVerified: 1,
      closures: 0,
    });
    expect(report(11).costPerClosure).toBeNull();
    expect(project(report(11), input)).toBeNull();
    expect(JSON.stringify(report())).not.toContain("500000000000042");
    expect(JSON.stringify(report())).not.toMatch(/[a-f0-9]{64}/);
  });
  it("keeps distinct cases with identical evidence and a first successful closure after failure", () => {
    add(10, "42", "failed");
    add(20, "42");
    add(20, "43");
    add(20, "44", "fields");
    expect(report(20).totals).toMatchObject({ cases: 3, returning: 1, closures: 2, confirmed: 1 });
    expect(measuredUnitCost(report(20))).toBeCloseTo(0.15);
    add(30, "44");
    expect(report(30).totals.closures).toBe(1);
    expect(report().totals.closures).toBe(3);
  });
  it("supersedes stale success on a tie, stays conservative on interrupted writes and excludes legacy receipts", () => {
    add(10, "42");
    add(10, "42", "contradicted");
    expect(report().totals).toMatchObject({ cases: 1, closures: 0, mismatched: 1 });
    add(11, "42", "unknown");
    add(12, null);
    add(13, "43");
    restart();
    expect(report().totals).toMatchObject({ cases: 2, closures: 1, unlinked: 1, unknown: 1 });
    expect(project(report(), input)).toBeNull();
  });
  it("withholds credit when a completed Jira update has no reliable numeric identity", () => {
    add(10, "OLD-42", "fields", jira);
    add(11, "123", "fields", jira, "123");
    expect(report().totals).toMatchObject({ cases: 1, confirmed: 1, unlinked: 1 });
  });
  it("links Jira key, id and renamed issue across tasks and restart and handles key reuse conservatively", () => {
    add(10, "OPS-42", "fields", jira, "123");
    restart();
    add(11, "123", "fields", jira, "123");
    add(12, "NEW-42", "fields", jira, "123");
    expect(report().totals).toMatchObject({ cases: 1, confirmed: 1 });
    expect(report(11).totals).toMatchObject({ returning: 1, repeatVerified: 1, confirmed: 0 });
    add(13, "OPS-42", "fields", jira, "456");
    add(14, "OPS-42", "unknown", jira);
    expect(report().totals).toMatchObject({ cases: 2, confirmed: 2, unlinked: 1 });
  });
});
