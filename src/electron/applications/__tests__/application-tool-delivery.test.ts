import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApplicationRouteSchema } from "../../../shared/application-execution";
import type { Task } from "../../../shared/types";
import { DatabaseManager } from "../../database/schema";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { ToolAttemptRepository } from "../../database/repository-facades";
import { WorkSessionContractService } from "../../sessions/WorkSessionContractService";
import { WorkSessionProtocolService } from "../../sessions/WorkSessionProtocolService";
import type { AgentDaemon } from "../../agent/daemon";
import { ToolAttemptTracker } from "../../agent/runtime/tool-attempts";
import { ToolExecutionCoordinator } from "../../agent/runtime/ToolExecutionCoordinator";
import type { ToolRegistry } from "../../agent/tools/registry";
import { runApplicationTool } from "../../agent/tools/application-tools";
import {
  ApplicationTaskToolGateway,
  createDaemonApplicationExecution,
} from "../daemon-application-execution";
import type { ApplicationExecutionService } from "../ApplicationExecutionService";
import type { ApplicationAdapter } from "../ApplicationAdapterCatalog";

const request = {
  schemaVersion: 1,
  idempotencyKey: "fixture-command",
  capability: "fixture.change",
  objective: "Update the requested record",
  input: { value: 7 },
  resources: [
    {
      kind: "remote_entity",
      system: "fixture",
      identity: "record-1",
      accountId: "account-a",
      version: "1",
    },
  ],
};
const result = {
  kind: "record" as const,
  summary: "Record updated",
  resources: [],
  unmetCriteria: [],
};
const route = ApplicationRouteSchema.parse({
  id: "fixture.api",
  adapterId: "fixture",
  adapterVersion: "1",
  capability: "fixture.change",
  protocol: "api",
  control: "structured",
  environment: {
    id: "fixture",
    kind: "service",
    locality: "remote",
    isolated: true,
    background: true,
  },
  resourceKinds: ["remote_entity"],
  effect: "write",
  replay: "never",
  supports: {
    prepare: false,
    observe: true,
    cancel: true,
    verify: true,
    conditionalWrite: true,
    remoteFencing: false,
  },
  qualified: true,
  description: "Local receipt fixture",
});

describe("application commands through the persisted daemon gateway", () => {
  let directory: string;
  let database: DatabaseManager;
  let task: Task;
  let ledger: ToolAttemptRepository;
  let tracker: ToolAttemptTracker;
  let daemon: AgentDaemon;
  let service: ApplicationExecutionService;
  let gateway: ApplicationTaskToolGateway;
  let events: Array<Record<string, unknown>>;
  const dispatched = vi.fn<ApplicationAdapter["execute"]>();
  const observed = vi.fn<NonNullable<ApplicationAdapter["observe"]>>();
  const verified = vi.fn<NonNullable<ApplicationAdapter["verify"]>>();
  const cancelled = vi.fn<NonNullable<ApplicationAdapter["cancel"]>>();
  const resume = vi.fn();
  const open = () => ledger.openForTask(task.id);
  const rows = () => ledger.listForTask(task.id);
  function invoke(input: Record<string, unknown>) {
    return tracker.dispatch(
      "application_operation",
      input,
      undefined,
      () => runApplicationTool(daemon, task.id, input),
      (value) => value,
    );
  }
  async function create(overrides: Record<string, unknown> = {}) {
    const plan = await invoke({ action: "create", request: { ...request, ...overrides } });
    expect(plan).toMatchObject({ status: "in_progress", operation: { execution: "planned" } });
    expect(await open()).toEqual([]);
    return (plan as { operationId: string }).operationId;
  }
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-application-delivery-"));
    vi.stubEnv("COWORK_USER_DATA_DIR", directory);
    database = new DatabaseManager({ dbPath: path.join(directory, "profile.db") });
    const db = database.getDatabase();
    const workspace = new WorkspaceStore(db).create("Fixture", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    });
    task = new TaskStore(db).create({
      title: "Persisted application",
      prompt: "Change one record",
      status: "executing",
      workspaceId: workspace.id,
    });
    const session = new WorkSessionContractService(db, new WorkSessionProtocolService(db));
    session.ensureForTask(task);
    ledger = new ToolAttemptRepository(db);
    tracker = new ToolAttemptTracker(ledger, task.id, task.runId);
    gateway = new ApplicationTaskToolGateway();
    events = [];
    resume.mockReset().mockResolvedValue(undefined);
    daemon = {
      getTask: (id: string) => new TaskStore(db).findById(id),
      getDatabase: () => db,
      getToolAttemptRepository: () => ledger,
      getWorkSessionContractService: () => session,
      getApplicationExecutionService: () => service,
      resumeAfterApplicationOperations: resume,
      logEvent: (id: string, type: string, payload: Record<string, unknown>) =>
        events.push({ id, type, ...payload }),
    } as unknown as AgentDaemon;
    service = createDaemonApplicationExecution(daemon, gateway);
    dispatched
      .mockReset()
      .mockResolvedValue({ status: "running", externalId: "job-1", pollAfterMs: 60000 });
    observed.mockReset().mockResolvedValue({ status: "completed", result });
    verified.mockReset().mockImplementation(async () => ({
      status: "verified",
      checkedAt: Date.now(),
      summary: "Read back record",
      evidence: [{ source: "fixture:record:1", claim: "Field is present" }],
    }));
    cancelled
      .mockReset()
      .mockResolvedValue({ confirmed: true, summary: "Original request cancelled" });
    service.catalog.register({
      route,
      validateInput: () => undefined,
      readiness: async () => ({ ready: true }),
      execute: dispatched,
      observe: observed,
      verify: verified,
      cancel: cancelled,
    });
  });
  afterEach(async () => {
    await service.stop();
    database.close();
    vi.unstubAllEnvs();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it("persists separate plan and prepare receipts, then reconciles exactly one dispatch", async () => {
    const operationId = await create();
    await expect(invoke({ action: "prepare", operationId })).resolves.toMatchObject({
      status: "in_progress",
      operation: { execution: "prepared" },
    });
    expect(events.map((event) => event.execution)).toEqual(["planned", "prepared"]);
    expect(await open()).toEqual([]);
    expect((await rows()).map((row) => row.status)).toEqual(["completed", "completed"]);
    const stateAtSend: string[] = [];
    dispatched.mockImplementationOnce(async () => {
      stateAtSend.push(...(await open()).map((row) => row.status));
      return { status: "running", externalId: "job-1", pollAfterMs: 60000 };
    });
    await expect(invoke({ action: "execute", operationId })).resolves.toMatchObject({
      status: "running",
      pending: true,
      success: false,
      jobId: operationId,
    });
    expect(stateAtSend).toEqual(["started"]);
    expect(await open()).toMatchObject([{ status: "unknown", reason: "awaiting_receipt" }]);
    await expect(invoke({ action: "execute", operationId })).rejects.toThrow("outstanding change");
    await expect(invoke({ action: "get", operationId })).resolves.toMatchObject({
      status: "running",
      pending: true,
    });
    await expect(invoke({ action: "list" })).resolves.toMatchObject({
      operations: [{ operationId, status: "in_progress" }],
    });
    expect(dispatched).toHaveBeenCalledTimes(1);
    expect(observed).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    await expect(invoke({ action: "reconcile", operationId })).resolves.toMatchObject({
      status: "complete",
      operation: { execution: "completed", verification: "verified" },
    });
    expect(await open()).toEqual([]);
    expect(await rows()).toContainEqual(
      expect.objectContaining({ status: "completed", resolution: "application_receipt" }),
    );
    expect(events.map((event) => event.status)).toEqual([
      "in_progress",
      "in_progress",
      "in_progress",
      "in_progress",
      "complete",
    ]);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(verified).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveBeenCalledTimes(1);
  });

  it.each(["android_phone_observe", "channel_download_discord_attachment"])(
    "requires an intent for the files saved by %s",
    async (name) => {
      const call = vi.fn(async () => ({ success: true }));
      database
        .getDatabase()
        .exec(
          `CREATE TRIGGER reject_intent BEFORE INSERT ON tool_attempts BEGIN SELECT RAISE(ABORT,'no space'); END`,
        );
      await expect(tracker.dispatch(name, {}, undefined, call, (value) => value)).rejects.toThrow(
        "not dispatched",
      );
      expect(call).not.toHaveBeenCalled();
    },
  );

  it("never dispatches when SQLite skips the application intent", async () => {
    const operationId = await create();
    database.getDatabase().exec(`
      CREATE TRIGGER skip_intent BEFORE INSERT ON application_operation_attempts
      BEGIN SELECT RAISE(IGNORE); END`);
    await expect(invoke({ action: "execute", operationId })).rejects.toThrow(
      "intent was not saved",
    );
    expect(await service.repository.attempts(operationId)).toEqual([]);
    expect(dispatched).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it.each([
    ["attempt", "BEFORE UPDATE ON application_operation_attempts", "submitting"],
    [
      "operation",
      "BEFORE UPDATE ON application_operations WHEN OLD.execution = 'submitting'",
      "submitting",
    ],
    [
      "verification",
      "BEFORE INSERT ON application_operation_attempts WHEN json_extract(NEW.data, '$.phase') = 'verify'",
      "completed",
    ],
  ])(
    "holds the original write if SQLite skips the %s receipt",
    async (_label, trigger, execution) => {
      const operationId = await create();
      database.getDatabase().exec(`
      CREATE TRIGGER skip_receipt ${trigger}
      BEGIN SELECT RAISE(IGNORE); END`);
      dispatched.mockResolvedValueOnce({ status: "completed", result });
      await expect(invoke({ action: "execute", operationId })).rejects.toMatchObject({
        outcome: "unknown",
      });
      expect(await service.get(operationId)).toMatchObject({ execution });
      expect(await open()).toMatchObject([{ status: "unknown" }]);
      expect(events.some((event) => event.status === "complete")).toBe(false);
      expect(resume).not.toHaveBeenCalled();
      await expect(invoke({ action: "execute", operationId })).rejects.toThrow(
        "outstanding change",
      );
      expect(dispatched).toHaveBeenCalledOnce();
      expect(verified).not.toHaveBeenCalled();
    },
  );

  it("keeps a lost result unresolved through unavailable readback and retries verification alone", async () => {
    const operationId = await create();
    dispatched.mockResolvedValueOnce({ status: "unknown", summary: "No response" });
    await expect(invoke({ action: "execute", operationId })).rejects.toMatchObject({
      outcome: "unknown",
    });
    verified.mockResolvedValueOnce({
      status: "unavailable",
      summary: "No readback",
      checkedAt: Date.now(),
      evidence: [],
    });
    await expect(invoke({ action: "reconcile", operationId })).resolves.toMatchObject({
      success: false,
      status: "error",
    });
    expect(await open()).toMatchObject([{ status: "unknown" }]);
    expect(events.at(-1)).toMatchObject({ status: "unverified" });
    await expect(invoke({ action: "execute", operationId })).rejects.toThrow("outstanding change");
    await expect(invoke({ action: "reconcile", operationId })).resolves.toMatchObject({
      status: "complete",
    });
    expect(verified).toHaveBeenCalledTimes(2);
    expect(dispatched).toHaveBeenCalledTimes(1);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(await open()).toEqual([]);
  });

  it("cancels the matching outstanding operation without dispatching it twice", async () => {
    const operationId = await create();
    await invoke({ action: "execute", operationId });
    await expect(invoke({ action: "cancel", operationId })).resolves.toMatchObject({
      status: "cancelled",
      success: false,
    });
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ status: "cancelled" });
    expect(await open()).toEqual([]);
    expect(await rows()).toContainEqual(
      expect.objectContaining({ status: "cancelled", resolution: "application_receipt" }),
    );
  });

  it("does not open a second unknown write when cancellation is unsupported", async () => {
    service.catalog.register({
      route: {
        ...route,
        id: "uncancellable.fixture",
        capability: "uncancellable.change",
        supports: { ...route.supports, cancel: false },
      },
      validateInput: () => undefined,
      readiness: async () => ({ ready: true }),
      execute: dispatched,
      observe: observed,
      verify: verified,
    });
    const operationId = await create({ capability: "uncancellable.change" });
    await invoke({ action: "execute", operationId });
    await expect(invoke({ action: "cancel", operationId })).resolves.toMatchObject({
      status: "blocked",
      success: false,
    });
    expect(await open()).toHaveLength(1);
    await invoke({ action: "reconcile", operationId });
    expect(await open()).toEqual([]);
    expect(cancelled).not.toHaveBeenCalled();
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("keeps the queued state and excludes success evidence when the coordinator wraps a direct attempt", async () => {
    const operationId = await create();
    const coordinator = new ToolExecutionCoordinator({
      executeToolWithRuntime: async (_name: string, input: Record<string, unknown>) => ({
        result: await invoke(input),
      }),
    } as unknown as ToolRegistry);
    const emitEvent = vi.fn();
    const context = { taskId: task.id, phase: "step" as const, emitEvent };
    const execute = await coordinator.executeTool(
      "application_operation",
      { action: "execute", operationId },
      context,
    );
    expect(execute.outcome).toMatchObject({
      success: false,
      status: "unknown",
      pending: { state: "running", id: operationId },
    });
    expect(emitEvent).toHaveBeenLastCalledWith(
      "log",
      expect.objectContaining({
        metric: "tool_runtime_trace",
        envelope: expect.objectContaining({ status: "running", evidence: [] }),
      }),
    );
    const completed = await coordinator.executeTool(
      "application_operation",
      { action: "reconcile", operationId },
      context,
    );
    expect(completed.outcome.success).toBe(true);
    expect(await open()).toEqual([]);
    expect(dispatched).toHaveBeenCalledOnce();
  });

  it("does not record a confirmed write when only execution finished", async () => {
    const operationId = await create();
    dispatched.mockResolvedValueOnce({ status: "completed", result });
    verified.mockResolvedValueOnce({
      status: "unavailable",
      summary: "No readback",
      checkedAt: Date.now(),
      evidence: [],
    });
    await expect(invoke({ action: "execute", operationId })).rejects.toMatchObject({
      outcome: "unknown",
    });
    expect(await open()).toMatchObject([{ status: "unknown" }]);
    await expect(invoke({ action: "execute", operationId })).rejects.toThrow("outstanding change");
    await expect(invoke({ action: "reconcile", operationId })).resolves.toMatchObject({
      status: "complete",
    });
    expect(await open()).toEqual([]);
    expect(dispatched).toHaveBeenCalledOnce();
    expect(observed).not.toHaveBeenCalled();
    expect(verified).toHaveBeenCalledTimes(2);
  });

  it("binds admission to the host run, rejects input spoofing and never reuses a saved plan across runs", async () => {
    const operationId = await create();
    const original = await service.get(operationId);
    expect(original.taskRunId).toBe(task.runId ?? task.id);
    const db = database.getDatabase();
    db.prepare("UPDATE tasks SET run_id = 'next-run' WHERE id = ?").run(task.id);
    const count = events.length;
    await expect(service.create(original.request)).resolves.toMatchObject({
      id: operationId,
      taskRunId: original.taskRunId,
    });
    expect(events).toHaveLength(count);
    await expect(service.execute(operationId)).rejects.toThrow("no longer active");
    await expect(
      runApplicationTool(daemon, task.id, { action: "execute", operationId }),
    ).rejects.toThrow("different task run");
    await expect(runApplicationTool(daemon, task.id, { action: "list" })).resolves.toEqual({
      operations: [],
    });
    const next = { ...original.request, idempotencyKey: "next" };
    await expect(service.create(next, original.taskRunId)).rejects.toThrow(
      "changed before admission",
    );
    await expect(
      runApplicationTool(daemon, task.id, {
        action: "create",
        request: { ...request, taskRunId: "next-run" },
      }),
    ).rejects.toThrow();
    await expect(service.create({ ...next, dependsOn: [operationId] })).rejects.toThrow(
      "dependency",
    );
    await expect(
      service.create({ ...next, supersedes: operationId, planRevision: 2 }),
    ).rejects.toThrow("superseded");
    await expect(service.create(next)).resolves.toMatchObject({ taskRunId: "next-run" });
    expect(dispatched).not.toHaveBeenCalled();
  });

  it.each(["cancelling", "cancelled", "interrupted", "awaiting_verification", "replaced"])(
    "checks the task after authorization and never sends when it is %s",
    async (state) => {
      const authorize = vi.fn(async () => {
        const db = database.getDatabase();
        db.prepare(
          "UPDATE tasks SET run_id=?, status=?, terminal_status=?, outcome_reason=? WHERE id=?",
        ).run(
          state === "replaced" ? "another-run" : task.id,
          ["cancelled", "interrupted"].includes(state) ? state : "executing",
          state === "awaiting_verification" ? state : null,
          state === "cancelling" ? state : null,
          task.id,
        );
      });
      service.catalog.register({
        route: { ...route, id: "authorized.fixture", capability: "authorized.change" },
        validateInput: () => undefined,
        readiness: async () => ({ ready: true }),
        authorize,
        execute: dispatched,
        observe: observed,
        verify: verified,
        cancel: cancelled,
      });
      const operationId = await create({ capability: "authorized.change" });
      const before = events.length;
      await expect(service.execute(operationId)).resolves.toMatchObject({
        execution: "failed",
        notDispatched: true,
      });
      expect(authorize).toHaveBeenCalledOnce();
      expect(dispatched).not.toHaveBeenCalled();
      expect(events).toHaveLength(before);
      expect(resume).not.toHaveBeenCalled();
    },
  );

  it.each(["replaced", "cancelled", "cancelling"])(
    "preserves late proof without resuming a %s task",
    async (state) => {
      const operationId = await create();
      await invoke({ action: "execute", operationId });
      const before = events.length;
      database
        .getDatabase()
        .prepare("UPDATE tasks SET run_id=?, status=?, outcome_reason=? WHERE id=?")
        .run(
          state === "replaced" ? "another-run" : task.id,
          state === "cancelled" ? state : "executing",
          state === "cancelling" ? state : null,
          task.id,
        );
      await expect(service.reconcile(operationId)).resolves.toMatchObject({
        execution: "completed",
        verification: "verified",
      });
      expect((await service.repository.events(operationId)).at(-1)?.kind).toBe("verify.completed");
      expect(events).toHaveLength(before);
      expect(resume).not.toHaveBeenCalled();
      expect(dispatched).toHaveBeenCalledOnce();
      expect(observed).toHaveBeenCalledOnce();
      if (state === "replaced") expect(await open()).toMatchObject([{ status: "unknown" }]);
      else expect(await open()).toEqual([]);
    },
  );

  it.each([
    [{ status: "blocked", success: true }, "failed"],
    [{ status: "cancelled", success: true }, "unknown"],
    [{ status: "queued", jobId: "remote-1" }, "unknown"],
    [undefined, "unknown"],
  ] as const)(
    "never publishes completion from a legacy gateway response %j",
    async (output, status) => {
      const call = vi.fn().mockResolvedValue(output);
      gateway.bind(task.id, { call });
      const operationId = await create({
        capability: "cowork.tool",
        input: { name: "custom_write", arguments: {} },
      });
      const execution = invoke({ action: "execute", operationId });
      if (status === "unknown")
        await expect(execution).rejects.toMatchObject({ outcome: "unknown" });
      else await expect(execution).resolves.toMatchObject({ success: false, status: "error" });
      expect((await service.get(operationId)).execution).toBe(status);
      expect(events.at(-1)).toMatchObject({ status });
      expect(events.some((event) => event.status === "complete")).toBe(false);
      expect(call).toHaveBeenCalledTimes(1);
    },
  );
});
