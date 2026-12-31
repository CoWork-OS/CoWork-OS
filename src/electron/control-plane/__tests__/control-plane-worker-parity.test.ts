import { buildSync } from "esbuild";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DatabaseClient } from "../../database/async/DatabaseClient";
import { DATABASE_COMMANDS, requiredTablesFor } from "../../database/async/commands";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { setStatementClient } from "../../database/statements/statement-route";
import { ControlPlaneCoreService } from "../ControlPlaneCoreService";
import { StrategicPlannerService } from "../StrategicPlannerService";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { TaskEvent } from "../../../shared/types";
import { isRemoteLifecycleEvent, storeRemoteSessions, withCurrentRun } from "../remote-task-shadow";

// The control plane on both backends (async SQLite migration plan, DB6): the same
// workload through the host connection and through the database worker returns the same
// results, and the run state machine stays atomic under concurrent callers.

const BUILD_DIR = path.resolve("node_modules/.cache/cowork-db-worker-test");
let workerPath: string;

beforeAll(() => {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  workerPath = path.join(BUILD_DIR, `database-worker-control-plane-${process.pid}.js`);
  buildSync({
    entryPoints: [path.resolve("src/electron/database/async/database-worker.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: workerPath,
    external: ["better-sqlite3", "electron"],
    logLevel: "silent",
  });
});

afterAll(() => {
  fs.rmSync(workerPath, { force: true });
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function stable(value: unknown, start: number): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, entry) => {
      if (typeof entry === "string")
        return entry.replace(UUID, "<uuid>").replace(/\/tmp[^"]*/, "<dir>");
      if (typeof entry === "number" && entry >= start - 60_000 && entry < start + 3_600_000) {
        return "<now>";
      }
      return entry;
    }),
  );
}

describe("control plane on the host and in the database worker", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  const previousUserDataDir = process.env.COWORK_USER_DATA_DIR;

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    setStatementClient(null, null, null);
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    vi.restoreAllMocks();
  });

  async function profile(backend: "host" | "worker") {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `cowork-cp-${backend}-`)));
    process.env.COWORK_USER_DATA_DIR = dir;
    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    let client: DatabaseClient | null = null;
    let workerCalls = 0;
    if (backend === "worker") {
      client = await DatabaseClient.start({
        dbPath: manager.getDatabasePath(),
        requiredTables: requiredTablesFor(DATABASE_COMMANDS),
        workerPath,
      });
      const execute = client.execute.bind(client);
      vi.spyOn(client, "execute").mockImplementation(((name: string, args: unknown) => {
        if (name.startsWith("statements.")) workerCalls += 1;
        return execute(name as Parameters<typeof execute>[0], args as never);
      }) as typeof client.execute);
      setStatementClient("controlPlane", manager.getDatabasePath(), client);
    }
    cleanups.push(async () => {
      await client?.close(2_000);
      manager.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const workspaceDir = path.join(dir, "ws");
    fs.mkdirSync(workspaceDir);
    const workspace = new WorkspaceStore(db).create("Parity", workspaceDir, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    });
    return { db, workspace, calls: () => workerCalls };
  }

  it.each(["host", "worker"] as const)(
    "mirrors only the owning device's authoritative run on %s",
    async (backend) => {
      const { db, workspace, calls } = await profile(backend);
      const tasks = new TaskStore(db);
      const nodeId = "remote-gateway:device-a";
      const local = tasks.create({
        workspaceId: workspace.id,
        prompt: "Keep",
        title: "Local",
        status: "cancelled",
      });
      const remote = {
        ...local,
        id: "remote-task",
        runId: "first",
        runRevision: 7,
        status: "executing" as const,
        title: "Remote",
        updatedAt: 100,
      };
      const save = async (next: Partial<typeof local>, node = nodeId) => {
        const [result] = await storeRemoteSessions(db, node, [
          { workspaceId: workspace.id, task: { ...remote, ...next } },
        ]);
        return result;
      };
      expect(await save({})).toEqual({ id: remote.id, result: "stored" });
      // Two computers can have a session with the same id, as after restoring a backup. Neither
      // touches the other's, or one of this computer.
      expect(await save({ id: local.id, status: "completed", terminalStatus: "ok" })).toEqual({
        id: `${nodeId}/${local.id}`,
        result: "stored",
      });
      expect(await save({ runRevision: 12 }, "remote-gateway:other")).toEqual({
        id: `remote-gateway:other/${remote.id}`,
        result: "stored",
      });
      expect(tasks.findById(local.id)).toMatchObject({ status: "cancelled", title: "Local" });
      expect(tasks.findById(remote.id)).toMatchObject({ status: "executing", runRevision: 7 });
      expect((await save({}, "device-a")).result).toBe("unrelated");

      const step: TaskEvent = {
        id: "step",
        schemaVersion: 2,
        timestamp: 101,
        taskId: remote.id,
        type: "timeline_step_finished",
        status: "completed",
        payload: { status: "completed", legacyType: "step_completed" },
      };
      expect(isRemoteLifecycleEvent(step)).toBe(false);
      const completion = {
        ...step,
        payload: { legacyType: "task_completed", terminalStatus: "ok" },
      } as TaskEvent;
      expect(isRemoteLifecycleEvent(completion)).toBe(true);
      const finished = {
        ...remote,
        status: "completed" as const,
        terminalStatus: "ok" as const,
        outcomeReason: "tool_outcome_unknown",
        runRevision: 11,
        updatedAt: 102,
      };
      expect(await save(finished)).toMatchObject({ result: "stored" });
      expect(withCurrentRun(completion, finished)).toMatchObject({
        payload: { outcomeReason: "tool_outcome_unknown", runRevision: 11 },
      });
      const stored = tasks.findById(remote.id)!;
      expect(stored).toMatchObject({ status: "completed", runId: "first", runRevision: 11 });
      expect(classifyRunOutcome(stored)).toMatchObject({
        canAdvance: false,
        nextAction: "reconcile",
      });
      const stale = [
        { runRevision: 9, updatedAt: 500 },
        {
          status: "completed" as const,
          terminalStatus: "ok" as const,
          runRevision: 11,
          updatedAt: 500,
        },
        { runId: "other", runRevision: 11, updatedAt: 600 },
        { runRevision: undefined, updatedAt: 700 },
      ];
      for (const older of stale) expect((await save(older)).result).toBe("stale");
      expect(tasks.findById(remote.id)?.outcomeReason).toBe("tool_outcome_unknown");
      expect((await save({ runId: "second", runRevision: 20, updatedAt: 200 })).result).toBe(
        "stored",
      );
      expect(tasks.findById(remote.id)).toMatchObject({
        status: "executing",
        runId: "second",
        runRevision: 20,
      });
      expect(tasks.findById(remote.id)?.outcomeReason).toBeUndefined();
      // The first run's end arrives after the second one began.
      const current = { ...remote, runId: "second", runRevision: 20, updatedAt: 200 };
      expect(withCurrentRun(completion, current)).toMatchObject({
        type: "task_status",
        payload: { status: "executing", runId: "second", runRevision: 20 },
      });
      expect(
        await save({
          status: "completed",
          terminalStatus: "ok",
          runId: "second",
          runRevision: 21,
          updatedAt: 205,
          verificationVerdict: "FAIL",
          failureClass: "required_verification",
        }),
      ).toMatchObject({ result: "stored" });
      expect(classifyRunOutcome(tasks.findById(remote.id)!)).toMatchObject({
        canAdvance: false,
        kind: "verification_failed",
      });

      // A sub-agent keeps its parent, and only what the list needs of the settings is stored.
      const [child] = await storeRemoteSessions(db, nodeId, [
        {
          workspaceId: workspace.id,
          task: {
            ...remote,
            id: "remote-child",
            parentTaskId: remote.id,
            source: "cron",
            agentConfig: { botConversation: true, modelKey: "private-model" },
          },
        },
      ]);
      expect(tasks.findById(child.id)).toMatchObject({
        parentTaskId: remote.id,
        source: "cron",
        targetNodeId: nodeId,
        agentConfig: { botConversation: true },
      });
      expect(calls() > 0).toBe(backend === "worker");
    },
  );

  async function runWorkload(backend: "host" | "worker") {
    const { db, workspace, calls } = await profile(backend);
    const start = Date.now();
    const core = new ControlPlaneCoreService(db);
    const taskRepo = new TaskStore(db);
    const company = await core.getDefaultCompany();
    const project = await core.createProject({ companyId: company.id, name: "Parity project" });
    const issue = await core.createIssue({
      companyId: company.id,
      projectId: project.id,
      workspaceId: workspace.id,
      title: "Ship the worker",
    });
    await core.createIssueComment({
      issueId: issue.id,
      authorType: "user",
      body: "Please check the parity suite first.",
    } as Parameters<ControlPlaneCoreService["createIssueComment"]>[0]);
    const checkout = await core.checkoutIssue({ issueId: issue.id, workspaceId: workspace.id });
    const second = await core
      .checkoutIssue({ issueId: issue.id, workspaceId: workspace.id })
      .catch((error: Error) => error.message);
    const task = taskRepo.create({
      title: "Execute",
      prompt: "Run the parity suite.",
      status: "planning",
      workspaceId: workspace.id,
      source: "manual",
    });
    const attached = await core.attachTaskToRun(checkout.run.id, task.id);
    await core.syncTaskLifecycle(task.id, { status: "executing" });
    taskRepo.update(task.id, { status: "completed", terminalStatus: "ok", resultSummary: "Done" });
    await core.syncTaskLifecycle(task.id);

    const planner = new StrategicPlannerService({ db });
    const config = await planner.getConfig(company.id);
    const updated = await planner.updateConfig(company.id, { enabled: true, maxIssuesPerRun: 3 });

    return {
      calls: calls(),
      result: stable(
        {
          second,
          attachedTask: { issueId: attached.task.issueId === issue.id, run: attached.run.status },
          issue: await core.getIssue(issue.id),
          runs: await core.listRuns({ issueId: issue.id }),
          events: (await core.getRunEvents(checkout.run.id)).map((event) => event.type),
          comments: await core.listIssueComments(issue.id),
          projects: await core.listProjects({ companyId: company.id }),
          costs: await core.summarizeCosts({ scopeType: "project", scopeId: project.id }),
          taskLink: taskRepo.findById(task.id)?.heartbeatRunId === checkout.run.id,
          planner: { config, updated, runs: await planner.listRuns({ companyId: company.id }) },
        },
        start,
      ),
    };
  }

  it("returns the same results on either backend", async () => {
    const host = await runWorkload("host");
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    setStatementClient(null, null, null);
    vi.restoreAllMocks();
    const worker = await runWorkload("worker");

    expect(host.calls).toBe(0);
    expect(worker.calls).toBeGreaterThan(15);
    expect(worker.result).toEqual(host.result);
    const result = host.result as Record<string, Any>;
    expect(result.second).toMatch(/already checked out/i);
    expect(result.issue.status).toBe("done");
    expect(result.events).toEqual([
      "issue.checked_out",
      "run.task_attached",
      "task.executing",
      "task.completed",
    ]);
    expect(result.taskLink).toBe(true);
    expect(result.planner.updated.enabled).toBe(true);
  });

  it("admits exactly one of several concurrent checkouts of an issue", async () => {
    const { db, workspace } = await profile("worker");
    const core = new ControlPlaneCoreService(db);
    const company = await core.getDefaultCompany();
    const issue = await core.createIssue({
      companyId: company.id,
      workspaceId: workspace.id,
      title: "Claim me once",
    });
    const outcomes = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        new ControlPlaneCoreService(db).checkoutIssue({ issueId: issue.id }),
      ),
    );
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect((await core.listRuns({ issueId: issue.id })).length).toBe(1);
  });
});
