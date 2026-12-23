import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Sqlite from "better-sqlite3";
import { DatabaseManager, ensureRunStateSchema } from "../schema";
import { TaskStore, WorkspaceStore } from "../repositories";
import { TimelineProjectionOutboxRepository } from "../TimelineProjectionOutboxRepository";
import { ToolAttemptStore, UnresolvedEffectsError } from "../tool-attempt-sql";
import { TaskRepository, ToolAttemptRepository } from "../repository-facades";
import type { Task, TaskEvent } from "../../../shared/types";
import { classifyRunOutcome, type RunSnapshot } from "../../../shared/run-outcome";
import { ToolAttemptTracker } from "../../agent/runtime/tool-attempts";
import { normalizeToolOutcome } from "../../agent/runtime/tool-outcome";

describe("run decisions and intent persistence", () => {
  let directory: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let tasks: TaskStore;
  let ledger: ToolAttemptStore;
  let workspaceId: string;

  function open() {
    manager = new DatabaseManager({ dbPath: path.join(directory, "test.db") });
    tasks = new TaskStore(manager.getDatabase());
    ledger = new ToolAttemptStore(manager.getDatabase());
  }
  it("accepts a repeated projection only for the same owner without changing its queue position", () => {
    const outbox = new TimelineProjectionOutboxRepository(manager.getDatabase());
    outbox.enqueue("first", "a", 1);
    outbox.enqueue("next", "b", 2);
    outbox.enqueue("first", "a", 3);
    expect(() => outbox.enqueue("first", "b", 4)).toThrow(/projection/);
    expect(outbox.listBatch(5)).toEqual([
      { eventId: "first", taskId: "a" },
      { eventId: "next", taskId: "b" },
    ]);
  });
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-run-state-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    open();
    workspaceId = new WorkspaceStore(manager.getDatabase()).create("Workspace", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
  });
  afterEach(() => {
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const input = () => ({
    title: "Report",
    prompt: "Create the report",
    status: "executing" as const,
    workspaceId,
  });
  const create = () => tasks.create(input());
  const event = (task: Task, type: TaskEvent["type"] = "task_completed"): TaskEvent => ({
    id: randomUUID(),
    taskId: task.id,
    type,
    payload: {},
    timestamp: Date.now(),
  });
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const intent = (task: Task, id: string) => ({
    id,
    operationId: "op-" + id,
    runId: task.runId,
    taskId: task.id,
    toolName: "write_file",
    argsHash: "args-" + id,
    idempotencyKey: "key-" + id,
    effect: "write" as const,
    target: "report.md",
    expectedHash: digest("report"),
    startedAt: Date.now(),
  });
  const complete = (task: Task) =>
    tasks.transition(
      task,
      { status: "completed", terminalStatus: "ok", completedAt: Date.now() },
      event(task),
    );

  it("publishes the provider stop and reason committed with the task", () => {
    const task = create();
    const committed = tasks.transitionAndRead(
      task,
      {
        status: "completed",
        terminalStatus: "partial_success",
        providerStop: "max_tokens",
        outcomeReason: "max_tokens",
      },
      event(task),
    );
    expect(committed?.event?.payload).toMatchObject({
      providerStop: "max_tokens",
      outcomeReason: "max_tokens",
    });
  });

  it("creates exactly once even after an acknowledgement is lost and the profile reopened", async () => {
    const requestId = randomUUID();
    let repo = new TaskRepository(manager.getDatabase());
    const [a, b] = await Promise.all([
      repo.createOnce(requestId, input()),
      repo.createOnce(requestId, input()),
    ]);
    expect(a.task.id).toBe(b.task.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    manager.close();
    open();
    repo = new TaskRepository(manager.getDatabase());
    expect((await repo.createOnce(requestId, input())).created).toBe(false);
    await expect(
      repo.createOnce(requestId, { ...input(), prompt: "Different draft" }),
    ).rejects.toThrow("different request");
    await expect(repo.createOnce(requestId, { ...input(), budgetTokens: 2000 })).rejects.toThrow(
      "different request",
    );
    await expect(repo.createOnce(requestId, input(), [{ name: "other.png" }])).rejects.toThrow(
      "different request",
    );
    expect(tasks.findAll(10).length).toBe(1);
  });

  it("commits one winning event and rejects stale status, wait and old-run callbacks", () => {
    const original = create();
    expect(original.runRevision).toBe(0);
    expect(
      tasks.transition(original, { status: "blocked", terminalStatus: "awaiting_verification" }),
    ).toBe(true);
    const verifying = tasks.findById(original.id)!;
    expect(verifying.runRevision).toBe(1);
    expect(complete(original)).toBe(false);
    expect(
      tasks.transition(verifying, { status: "cancelled" }, event(original, "task_cancelled")),
    ).toBe(true);
    expect(complete(verifying)).toBe(false);
    const cancelled = tasks.findById(original.id)!;
    expect(complete(cancelled)).toBe(false);
    expect(tasks.transition(cancelled, { status: "executing" })).toBe(true);
    const next = tasks.findById(original.id)!;
    expect(next.runId).not.toBe(original.runId);
    expect(() => ledger.begin(intent(original, "stale"))).toThrow("no longer active");
    expect(complete(original)).toBe(false);
    expect(complete(next)).toBe(true);
    expect(complete(next)).toBe(false);
    const rows = manager
      .getDatabase()
      .prepare("SELECT type FROM task_events WHERE task_id=? ORDER BY rowid")
      .all(original.id);
    expect(rows).toEqual([{ type: "task_cancelled" }, { type: "task_completed" }]);
  });

  it.each(["tasks", "task_submission_requests"])(
    "refuses admission if SQLite declines to insert %s",
    async (table) => {
      const db = manager.getDatabase();
      const repo = new TaskRepository(db);
      const requestId = randomUUID();
      db.exec(`CREATE TRIGGER skip BEFORE INSERT ON ${table} BEGIN SELECT RAISE(IGNORE); END`);
      await expect(repo.createOnce(requestId, input())).rejects.toThrow(/record/i);
      expect(tasks.findAll(10)).toHaveLength(0);
      db.exec("DROP TRIGGER skip");
      expect((await repo.createOnce(requestId, input())).created).toBe(true);
      expect(tasks.findAll(10)).toHaveLength(1);
    },
  );

  it.each([
    ["tasks", "UPDATE"],
    ["task_events", "INSERT"],
    ["timeline_projection_outbox", "INSERT"],
  ])("rolls state, the event and delivery back if SQLite ignores a %s write", (table, action) => {
    const task = create();
    const db = manager.getDatabase();
    db.exec(`CREATE TRIGGER skip BEFORE ${action} ON ${table} BEGIN SELECT RAISE(IGNORE); END`);
    expect(() =>
      tasks.transitionAndRead(task, { status: "completed", terminalStatus: "ok" }, event(task)),
    ).toThrow(/record/i);
    expect(tasks.findById(task.id)).toMatchObject({ status: "executing", runRevision: 0 });
    expect(db.prepare("SELECT 1 FROM task_events WHERE task_id=?").get(task.id)).toBeUndefined();
    expect(
      db.prepare("SELECT 1 FROM timeline_projection_outbox WHERE task_id=?").get(task.id),
    ).toBeUndefined();
    db.exec("DROP TRIGGER skip");
    expect(complete(task)).toBe(true);
  });

  it("withholds dispatch when an intent insert is silently ignored", () => {
    const task = create();
    manager
      .getDatabase()
      .exec("CREATE TRIGGER skip BEFORE INSERT ON tool_attempts BEGIN SELECT RAISE(IGNORE); END");
    expect(() => ledger.begin(intent(task, "missing"))).toThrow(/record/i);
    expect(ledger.openForTask(task.id)).toEqual([]);
  });

  it("rolls the lifecycle back if persisting its event fails", () => {
    const task = create();
    manager
      .getDatabase()
      .exec(
        "CREATE TRIGGER reject_event BEFORE INSERT ON task_events BEGIN SELECT RAISE(ABORT,'disk full'); END",
      );
    expect(() => complete(task)).toThrow("disk full");
    expect(tasks.findById(task.id)).toMatchObject({ status: "executing", runRevision: 0 });
  });

  it("does not lose an old unknown behind 501 newer successes, after two restarts or on a follow-up", () => {
    const task = create();
    ledger.begin(intent(task, "first"));
    const stoppedAt = Date.now();
    manager.getDatabase().transaction(() => {
      for (let i = 0; i < 501; i++) {
        const id = "later-" + i;
        ledger.begin({ ...intent(task, id), startedAt: Date.now() + 1000 });
        ledger.finish(id, "completed", Date.now() + 1200);
      }
    })();
    expect(ledger.inFlightAt(task.id, stoppedAt).map((a) => a.id)).toEqual(["first"]);
    ledger.finish("first", "unknown", stoppedAt + 1300);
    expect(() => ledger.begin(intent(task, "changed-input"))).toThrow("outstanding change");
    expect(() => ledger.begin({ ...intent(task, "other-tool"), toolName: "edit_file" })).toThrow(
      "outstanding change",
    );
    expect(ledger.listForTask(task.id).every((row) => row.status === "completed")).toBe(true);
    for (let i = 0; i < 2; i++) {
      manager.close();
      open();
      expect(() => complete(task)).toThrow(UnresolvedEffectsError);
      expect(ledger.openForTask(task.id).map((a) => a.id)).toEqual(["first"]);
      expect(ledger.confirmFile(task.id, "report.md", digest("report"), 3, task.runId)).toBe(false);
    }
    expect(tasks.transition(task, { status: "cancelled" })).toBe(true);
    const cancelled = tasks.findById(task.id)!;
    expect(cancelled.outcomeReason).toBe("tool_outcome_unknown");
    tasks.transition(cancelled, { status: "executing" });
    const next = tasks.findById(task.id)!;
    expect(() => complete(next)).toThrow(UnresolvedEffectsError);
    expect(() =>
      ledger.begin({
        ...intent(next, "different-route"),
        target: undefined,
        toolName: "bulk_write",
      }),
    ).toThrow("outstanding change");
    expect(() => ledger.begin({ ...intent(next, "first"), id: "retry" })).toThrow(
      "outstanding change",
    );
    expect(ledger.resolveAttempt(task.id, "first", "wrong", "observed", 4)).toBe(false);
    expect(ledger.resolveAttempt(task.id, "first", "op-first", "observed", 5)).toBe(true);
    expect(ledger.resolveAttempt(task.id, "first", "op-first", "not_applied", 6)).toBe(false);
    expect(complete(next)).toBe(true);
  });

  it("separates a pending approval from a dispatched shell call across a crash", async () => {
    const task = create();
    const repo = new ToolAttemptRepository(manager.getDatabase());
    for (const id of ["waiting", "issued"])
      await repo.begin({ ...intent(task, id), toolName: "run_command", awaitingDispatch: true });
    expect(await repo.markDispatched("issued", task.id, "other")).toBe(false);
    expect(await repo.markDispatched("issued", task.id, task.runId!)).toBe(true);
    expect(await repo.markDispatched("issued", task.id, task.runId!)).toBe(false);
    expect(ledger.inFlightAt(task.id, Date.now()).map((x) => x.id)).toEqual(["issued"]);
    manager.close();
    open();
    ledger.recoverStartedAttempts([], Date.now());
    expect(ledger.openForTask(task.id).map((x) => x.id)).toEqual(["issued"]);
    expect(ledger.listForTask(task.id)).toContainEqual(
      expect.objectContaining({ id: "waiting", status: "cancelled", reason: "not_dispatched" }),
    );
    expect(ledger.markDispatched("waiting", task.id, task.runId!)).toBe(false);
  });

  it("does not call a reviewed write uncertain while its approval is still open", async () => {
    const task = create();
    const repo = new ToolAttemptRepository(manager.getDatabase());
    for (const id of ["waiting", "approved"]) {
      await repo.begin({ ...intent(task, id), target: id });
      expect(await repo.holdForApproval(id, task.id, task.runId!)).toBe(true);
      expect(await repo.holdForApproval(id, task.id, task.runId!)).toBe(false);
    }
    expect(await repo.markDispatched("approved", task.id, task.runId!)).toBe(true);
    await repo.begin({ ...intent(task, "other"), toolName: "edit_file", target: "other" });
    expect(await repo.holdForApproval("other", task.id, task.runId!)).toBe(false);
    manager.close();
    open();
    ledger.recoverStartedAttempts([], Date.now());
    expect(ledger.openForTask(task.id).map((x) => x.id)).toEqual(["approved", "other"]);
    expect(ledger.listForTask(task.id)).toContainEqual(
      expect.objectContaining({ id: "waiting", status: "cancelled", reason: "not_dispatched" }),
    );
    expect(ledger.holdForApproval("waiting", task.id, task.runId!)).toBe(false);
  });

  it("makes a late approval unusable without asserting that the command ran", () => {
    const task = create();
    ledger.begin({ ...intent(task, "late"), toolName: "run_command", awaitingDispatch: true });
    expect(tasks.transition(task, { outcomeReason: "cancelling" })).toBe(true);
    expect(ledger.markDispatched("late", task.id, task.runId!)).toBe(false);
    const stopping = tasks.findById(task.id)!;
    expect(tasks.transition(stopping, { status: "cancelled", outcomeReason: "cancelled" })).toBe(
      true,
    );
    expect(ledger.openForTask(task.id)).toEqual([]);
    expect(ledger.listForTask(task.id)[0]).toMatchObject({
      status: "cancelled",
      reason: "not_dispatched",
    });
    expect(tasks.findById(task.id)?.outcomeReason).toBe("cancelled");
  });

  it("accepts only the requested content at the recorded path and run", () => {
    const task = create();
    ledger.begin(intent(task, "1"));
    ledger.finish("1", "unknown", 2);
    expect(ledger.confirmFile(task.id, "other.md", digest("report"), 3)).toBe(false);
    expect(ledger.confirmFile(task.id, "report.md", digest("different"), 3)).toBe(false);
    expect(ledger.confirmFile(task.id, "report.md", digest("report"), 3, "different")).toBe(false);
    expect(ledger.confirmFile(task.id, "report.md", digest("report"), 3, task.runId)).toBe(true);
    expect(ledger.listForTask(task.id)[0]).toMatchObject({
      status: "checked",
      resolution: "content_sha256",
    });
    expect(complete(task)).toBe(true);
  });

  it("cannot complete an undispatched command even if a handler reports success", async () => {
    const task = create();
    const tracker = new ToolAttemptTracker(
      new ToolAttemptRepository(manager.getDatabase()),
      task.id,
      task.runId,
    );
    await expect(
      tracker.dispatch(
        "run_command",
        { command: "echo ignored" },
        {},
        async () => ({ success: true }),
        (value) => value,
      ),
    ).rejects.toThrow("not dispatched");
    expect(ledger.listForTask(task.id)).toMatchObject([
      { status: "cancelled", reason: "not_dispatched" },
    ]);
  });

  it("requires a matching provider, job, task, run and tool even after a restart", async () => {
    const task = create();
    const other = create();
    const trackerFor = (id = task.id, run = task.runId) =>
      new ToolAttemptTracker(new ToolAttemptRepository(manager.getDatabase()), id, run);
    const tracker = trackerFor();
    const handle = (await tracker.begin("generate_video", { prompt: "A cloud" }, "write"))!;
    const ref = { attemptId: handle.attempt.id, idempotencyKey: handle.attempt.idempotencyKey };
    await expect(
      tracker.bindJob({ ...ref, idempotencyKey: "wrong" }, "example", "job-1"),
    ).rejects.toThrow();
    await tracker.bindJob(ref, "example", "job-1");
    await tracker.record(
      handle,
      normalizeToolOutcome({ status: "queued", jobId: "job-1" }, undefined, { effect: "write" }),
    );
    expect(ledger.openForTask(task.id)).toMatchObject([
      { status: "unknown", reason: "awaiting_receipt" },
    ]);
    manager.close();
    open();
    const fresh = trackerFor();
    expect(await fresh.hasPendingJob("example", "job-1")).toBe(true);
    expect(await fresh.settleJob("other", "job-1", "completed")).toBe(false);
    expect(await fresh.settleJob("example", "job-2", "completed")).toBe(false);
    expect(await fresh.settleJob("example", "job-1", "completed", "other")).toBe(false);
    expect(await trackerFor(other.id, other.runId).settleJob("example", "job-1", "completed")).toBe(
      false,
    );
    expect(await trackerFor(task.id, "later").settleJob("example", "job-1", "completed")).toBe(
      false,
    );
    expect(() => complete(task)).toThrow(UnresolvedEffectsError);
    expect(tasks.transition(task, { status: "cancelled" })).toBe(true);
    expect(await fresh.hasPendingJob("example", "job-1")).toBe(false);
    expect(await fresh.settleJob("example", "job-1", "completed")).toBe(true);
    expect(await fresh.settleJob("example", "job-1", "failed")).toBe(false);
    expect(ledger.listForTask(task.id)).toMatchObject([
      { status: "completed", resolution: "job_receipt" },
    ]);
    expect(tasks.findById(task.id)?.status).toBe("cancelled");
  });

  it("leaves an accepted job unknown when its reference cannot be bound uniquely", async () => {
    const task = create();
    const tracker = new ToolAttemptTracker(
      new ToolAttemptRepository(manager.getDatabase()),
      task.id,
      task.runId,
    );
    const submit = async () => {
      const handle = (await tracker.begin("generate_video", { prompt: "A cloud" }, "write"))!;
      await tracker.bindJob(
        { attemptId: handle.attempt.id, idempotencyKey: handle.attempt.idempotencyKey },
        "provider",
        "job",
      );
      await tracker.record(
        handle,
        normalizeToolOutcome({ status: "queued", jobId: "job" }, undefined, { effect: "write" }),
      );
    };
    await submit();
    expect(await tracker.settleJob("provider", "job", "completed")).toBe(true);
    await expect(submit()).rejects.toMatchObject({ outcome: "unknown" });
    expect(await tracker.settleJob("provider", "job", "completed")).toBe(false);
    expect(ledger.openForTask(task.id)).toMatchObject([{ status: "unknown" }]);
  });

  it.each(["before", "after", "restart"] as const)(
    "reconciles an exact durable application receipt %s notification",
    async (order) => {
      const task = create();
      const second = create();
      const operationId = "operation-1";
      const save = (verification: string, taskRunId = task.runId, ownerWorkspace = workspaceId) => {
        const operation = {
          id: operationId,
          taskRunId,
          request: { taskId: task.id, workspaceId: ownerWorkspace },
          execution: "completed",
          verification,
          verificationResult: {
            status: verification,
            checkedAt: 1,
            summary: "Read back",
            evidence: [{ source: "fixture", claim: "Expected record" }],
          },
          route: { id: "fixture" },
          result: { kind: "record", summary: "Changed", resources: [], unmetCriteria: [] },
        };
        manager
          .getDatabase()
          .prepare("UPDATE application_operations SET data=?,execution='completed' WHERE id=?")
          .run(JSON.stringify(operation), operationId);
      };
      const db = manager.getDatabase();
      db.prepare(
        "INSERT INTO work_sessions(id,task_id,workspace_id,created_at,updated_at) VALUES('session',?,?,1,1)",
      ).run(task.id, workspaceId);
      db.prepare(`INSERT INTO application_operations(id,session_id,task_id,workspace_id,idempotency_key,request_digest,revision,execution,data,updated_at)
      VALUES(?,'session',?,?,'k','digest',1,'executing','{}',1)`).run(
        operationId,
        task.id,
        workspaceId,
      );
      const repo = new ToolAttemptRepository(db);
      const tracker = new ToolAttemptTracker(repo, task.id, task.runId);
      const begin = (action: string, id = operationId) =>
        tracker.begin("application_operation", { action, operationId: id }, "write");
      const handle = (await begin("execute"))!;
      save("pending");
      if (order === "before") save("verified");
      expect(await repo.settleApplication(task.id, operationId)).toBe(false);
      await tracker.record(
        handle,
        normalizeToolOutcome({ status: "queued", jobId: operationId }, undefined, {
          effect: "write",
        }),
      );
      if (order !== "before") {
        expect(await repo.settleApplication(task.id, operationId)).toBe(false);
        await expect(begin("execute")).rejects.toThrow("outstanding change");
        await expect(begin("cancel", "unrelated")).rejects.toThrow("outstanding change");
        await tracker.record(await begin("cancel"), normalizeToolOutcome({ success: true }));
        save("verified", "other-run");
        expect(await repo.settleApplication(task.id, operationId)).toBe(false);
        save("verified", task.runId, "other-workspace");
        expect(await repo.settleApplication(task.id, operationId)).toBe(false);
        save("verified");
        expect(await repo.settleApplication(second.id, operationId)).toBe(false);
        expect(await repo.settleApplication(task.id, "other")).toBe(false);
        if (order === "after")
          expect(await repo.settleApplication(task.id, operationId)).toBe(true);
        else {
          manager.close();
          open();
          await new ToolAttemptRepository(manager.getDatabase()).reconcileApplications();
        }
      }
      expect(ledger.openForTask(task.id)).toEqual([]);
      expect(ledger.listForTask(task.id)).toContainEqual(
        expect.objectContaining({
          id: handle.attempt.id,
          status: "completed",
          resolution: "application_receipt",
        }),
      );
      expect(complete(task)).toBe(true);
    },
  );

  it("conserves a late receipt but never changes the winning cancellation", () => {
    const task = create();
    ledger.begin(intent(task, "1"));
    expect(tasks.transition(task, { status: "cancelled" }, event(task, "task_cancelled"))).toBe(
      true,
    );
    expect(ledger.openForTask(task.id)[0].status).toBe("unknown");
    expect(ledger.finish("1", "completed", 20)?.status).toBe("completed");
    expect(complete(task)).toBe(false);
    expect(tasks.findById(task.id)?.status).toBe("cancelled");
  });

  it("withholds completion when the ledger cannot be queried", () => {
    const task = create();
    manager.getDatabase().exec("ALTER TABLE tool_attempts RENAME TO inaccessible_attempts");
    expect(() => complete(task)).toThrow("unavailable");
    expect(
      tasks.transition(task, { status: "completed", terminalStatus: "needs_user_action" }),
    ).toBe(true);
    expect(tasks.findById(task.id)?.outcomeReason).toBe("ledger_unavailable");
  });

  it("recovers every page while leaving both live owners and active tasks alone", () => {
    const task = create();
    const active = create();
    ledger.begin(intent(active, "active"));
    ledger.begin({ ...intent(task, "owner"), ownerPid: process.pid });
    manager.getDatabase().transaction(() => {
      for (let i = 0; i < 510; i++) ledger.begin(intent(task, "old-" + i));
    })();
    for (let i = 0; i < 2; i++)
      expect(ledger.recoverStartedAttempts([active.id], 50)).toEqual([task.id]);
    expect(ledger.recoverStartedAttempts([active.id], 51)).toEqual([]);
    const rows = manager
      .getDatabase()
      .prepare("SELECT id FROM tool_attempts WHERE status='started' ORDER BY id")
      .all();
    expect(rows).toEqual([{ id: "active" }, { id: "owner" }]);
  });

  it("withholds old success on the first read even in a CLI that skips daemon recovery", () => {
    const db = new Sqlite(":memory:");
    try {
      db.exec(`CREATE TABLE tasks(id TEXT PRIMARY KEY, status TEXT, terminal_status TEXT,
        completed_at INTEGER, current_attempt INTEGER);
        CREATE TABLE tool_attempts(id TEXT PRIMARY KEY, task_id TEXT, status TEXT, started_at INTEGER);
        INSERT INTO tasks VALUES
          ('unknown','completed','ok',3,1), ('inflight','completed','ok',3,1),
          ('cancelled','cancelled','cancelled',3,1), ('good','completed','ok',3,1),
          ('legacy','completed',NULL,3,1), ('partial','completed','partial_success',3,1),
          ('active','executing',NULL,NULL,1), ('failed','failed','failed',3,1),
          ('paused','paused','needs_user_action',NULL,1),
          ('interrupted','interrupted',NULL,NULL,1);
        INSERT INTO tool_attempts VALUES
          ('a','unknown','unknown',1), ('b','inflight','started',1),
          ('c','cancelled','unknown',1), ('d','good','completed',1),
          ('e','active','started',1), ('f','failed','unknown',1),
          ('g','paused','unknown',1), ('h','interrupted','started',1);`);
      const readAttempts = () => db.prepare("SELECT * FROM tool_attempts ORDER BY id").all();
      const original = readAttempts();
      const read = () =>
        db
          .prepare(`SELECT id, status, terminal_status AS terminalStatus,
              outcome_reason AS outcomeReason, run_revision AS runRevision FROM tasks ORDER BY id`)
          .all() as Array<RunSnapshot & { id: string; runRevision: number }>;
      ensureRunStateSchema(db);
      const first = read();
      const outcomes = Object.fromEntries(first.map((task) => [task.id, classifyRunOutcome(task)]));
      for (const id of ["unknown", "inflight"]) {
        expect(outcomes[id]).toMatchObject({
          kind: "needs_action",
          exitCode: 3,
          successful: false,
          canAdvance: false,
          nextAction: "reconcile",
        });
        expect(first.find((row) => row.id === id)?.terminalStatus).toBe("needs_user_action");
      }
      expect(outcomes.cancelled).toMatchObject({ kind: "cancelled", nextAction: "reconcile" });
      expect(outcomes.failed).toMatchObject({ kind: "failed", nextAction: "reconcile" });
      expect(outcomes.interrupted).toMatchObject({ kind: "interrupted", nextAction: "reconcile" });
      expect(outcomes.paused).toMatchObject({ kind: "needs_action", nextAction: "reconcile" });
      expect(outcomes.good.kind).toBe("verified");
      expect(outcomes.legacy.kind).toBe("legacy");
      expect(outcomes.partial.kind).toBe("partial");
      expect(first.find((row) => row.id === "active")?.outcomeReason).toBeNull();
      ensureRunStateSchema(db);
      expect(read()).toEqual(first);
      expect(readAttempts()).toMatchObject(original);
    } finally {
      db.close();
    }
  });

  it("immutably binds an active attempt and preserves its scoped digests through reopen", async () => {
    const task = create();
    const tool = "mcp_jira.update_issue";
    const attempt = { ...intent(task, "pilot"), toolName: tool };
    ledger.begin(attempt);
    const repo = new ToolAttemptRepository(manager.getDatabase());
    const bind = (key: string, issue?: string, run = task.runId!, owner = task.id, name = tool) =>
      repo.bindPilotCase(attempt.id, owner, run, name, key, issue);
    const key = digest("OPS-42"),
      issue = digest("1842");
    expect(await bind("OPS-42")).toBe(false);
    expect(await bind(key, undefined, "wrong")).toBe(false);
    expect(await bind(key, undefined, task.runId!, "other")).toBe(false);
    expect(await bind(key, undefined, task.runId!, task.id, "other")).toBe(false);
    expect(await bind(key)).toBe(true);
    expect(await bind(issue)).toBe(false);
    expect(await bind(key, issue)).toBe(true);
    expect(await bind(key, issue)).toBe(true);
    expect(await bind(key, key)).toBe(false);
    ledger.finish(attempt.id, "completed", Date.now());
    expect(await bind(key, issue)).toBe(false);
    manager.close();
    open();
    expect(
      manager
        .getDatabase()
        .prepare("SELECT pilot_case_key,pilot_issue_key FROM tool_attempts WHERE id=?")
        .get(attempt.id),
    ).toEqual({ pilot_case_key: key, pilot_issue_key: issue });
  });

  it("upgrades pre-run rows idempotently without discarding unknown effects", () => {
    const db = new Sqlite(":memory:");
    try {
      db.exec(`CREATE TABLE tasks(id TEXT PRIMARY KEY,status TEXT,terminal_status TEXT,completed_at INTEGER,current_attempt INTEGER);
        CREATE TABLE tool_attempts(id TEXT PRIMARY KEY,task_id TEXT,status TEXT,started_at INTEGER);
        INSERT INTO tasks VALUES ('old','cancelled',NULL,NULL,NULL);
        INSERT INTO tool_attempts VALUES ('a','old','unknown',1);`);
      ensureRunStateSchema(db);
      ensureRunStateSchema(db);
      expect(db.prepare("SELECT run_id,run_revision,status FROM tasks").get()).toEqual({
        run_id: null,
        run_revision: 0,
        status: "cancelled",
      });
      expect(
        db.prepare("SELECT id,status,pilot_case_key,pilot_issue_key FROM tool_attempts").get(),
      ).toEqual({
        pilot_case_key: null,
        pilot_issue_key: null,
        id: "a",
        status: "unknown",
      });
      db.exec("DELETE FROM tasks WHERE id='old'");
      expect(db.prepare("SELECT id FROM tool_attempts").all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});
