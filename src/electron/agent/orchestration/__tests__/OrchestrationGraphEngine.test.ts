import {
  createMissionBoardGraph,
  describeMissionBoardWorkflow,
} from "../../../mission-control/mission-board-workflow";
import { OrchestrationGraphStore } from "../OrchestrationGraphRepository";
import { buildWorkspaceProjectGraph } from "../../../projects/WorkspaceProjectService";
import { assertGraphTaskAdmission } from "../graph-task-admission";
import Database from "better-sqlite3";
import { createServer, type Server } from "http";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import type { AddressInfo } from "net";
import type { Task } from "../../../../shared/types";
import { getACPRegistry } from "../../../acp";
import { OrchestrationGraphEngine } from "../OrchestrationGraphEngine";
import type { OrchestrationGraphEngineDeps } from "../OrchestrationGraphEngine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    const probe = new module.default(":memory:");
    probe.close();
    return true;
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

function createGraphSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE orchestration_graph_runs (
      id TEXT PRIMARY KEY, root_task_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      kind TEXT NOT NULL, status TEXT NOT NULL, max_parallel INTEGER NOT NULL,
      metadata TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER
    );
    CREATE TABLE orchestration_graph_nodes (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, node_key TEXT NOT NULL, title TEXT NOT NULL,
      prompt TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, dispatch_target TEXT NOT NULL,
      worker_role TEXT, parent_task_id TEXT, assigned_agent_role_id TEXT, capability_hint TEXT,
      acp_agent_id TEXT, agent_config TEXT, task_id TEXT, remote_task_id TEXT, public_handle TEXT,
      summary TEXT, output TEXT, error TEXT, team_run_id TEXT, team_item_id TEXT,
      acp_task_id TEXT, metadata TEXT, verification_verdict TEXT,
      verification_report TEXT, semantic_summary TEXT, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER
    );
    CREATE TABLE orchestration_graph_edges (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL
    );
    CREATE TABLE orchestration_graph_node_events (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, node_id TEXT NOT NULL, event_type TEXT NOT NULL,
      payload TEXT, created_at INTEGER NOT NULL
    );
  `);
}

function makeTask(id: string, status: Task["status"] = "queued", parentTaskId?: string): Task {
  return {
    id,
    title: id,
    prompt: "task prompt",
    status,
    ...(status === "completed" ? { terminalStatus: "ok" as const } : {}),
    workspaceId: "workspace-1",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    parentTaskId,
  };
}

function makeNode(key: string, extra: Record<string, unknown> = {}) {
  return {
    key,
    title: `Task ${key}`,
    prompt: `Do ${key}`,
    kind: "child_task" as const,
    dispatchTarget: "native_child_task" as const,
    ...extra,
  };
}

function makeDeps(overrides: Partial<OrchestrationGraphEngineDeps> = {}) {
  const tasks = new Map<string, Task>();
  let nextTaskId = 0;
  const deps: OrchestrationGraphEngineDeps = {
    createChildTask: vi.fn(async (params) => {
      const task = makeTask(`child-${++nextTaskId}`, "queued", params.parentTaskId);
      tasks.set(task.id, task);
      return task;
    }),
    createRootTask: vi.fn(async (params) => {
      const task = {
        ...makeTask(`root-${++nextTaskId}`, "queued"),
        agentConfig: params.agentConfig,
      };
      tasks.set(task.id, task);
      return task;
    }),
    getTaskById: vi.fn(async (taskId) => tasks.get(taskId)),
    cancelTask: vi.fn(async (taskId) => {
      const task = tasks.get(taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      tasks.set(taskId, { ...task, status: "cancelled" });
    }),
    getActiveAgentRoles: vi.fn(() => []),
    remoteAcpAdmission: {
      evaluate: vi.fn(async () => ({ decision: "allow" as const })),
      requestApproval: vi.fn(async () => ({ approved: true })),
    },
    ...overrides,
  };
  return { deps, tasks };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function startRemoteAgent(statusForCancel: () => string): Promise<{
  server: Server;
  endpoint: string;
  requests: string[];
}> {
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      id: string;
      method: string;
    };
    requests.push(payload.method);
    const result =
      payload.method === "tasks/cancel"
        ? { status: statusForCancel(), taskId: "remote-task-1" }
        : { status: "running", taskId: "remote-task-1" };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return { server, endpoint: `http://127.0.0.1:${address.port}`, requests };
}

async function startRemoteAgentWithDeferredCancel(): Promise<{
  server: Server;
  endpoint: string;
  requests: string[];
  cancelStarted: Promise<void>;
  resolveCancel: (status: string) => void;
}> {
  const requests: string[] = [];
  const cancelStarted = deferred<void>();
  const cancelResult = deferred<string>();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      id: string;
      method: string;
    };
    requests.push(payload.method);
    if (payload.method === "tasks/cancel") {
      cancelStarted.resolve();
      const status = await cancelResult.promise;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          result: { status, taskId: "remote-task-1" },
        }),
      );
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: payload.id,
        result: { status: "running", taskId: "remote-task-1" },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    server,
    endpoint: `http://127.0.0.1:${address.port}`,
    requests,
    cancelStarted: cancelStarted.promise,
    resolveCancel: cancelResult.resolve,
  };
}

describeWithSqlite("OrchestrationGraphEngine dispatch and cancellation recovery", () => {
  let db: Database.Database;
  let tempDir: string;
  const registeredAgentIds: string[] = [];
  const servers: Server[] = [];
  const additionalDatabases: Database.Database[] = [];

  beforeEach(() => {
    db = new Database(":memory:");
    createGraphSchema(db);
    tempDir = mkdtempSync(path.join(tmpdir(), "cowork-graph-recovery-"));
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const id of registeredAgentIds.splice(0)) {
      getACPRegistry().unregisterRemoteAgent(id);
    }
    for (const additionalDb of additionalDatabases.splice(0)) {
      if (additionalDb.open) additionalDb.close();
    }
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("does not dispatch another graph effect after persisted root stop", async () => {
    db.exec("CREATE TABLE bot_task_stop_intents(task_id TEXT PRIMARY KEY,active INTEGER NOT NULL)");
    db.prepare("INSERT INTO bot_task_stop_intents(task_id,active) VALUES('stopped-root',1)").run();
    const { deps } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const result = await engine.createRun({
      rootTaskId: "stopped-root",
      workspaceId: "workspace-1",
      kind: "test",
      maxParallel: 1,
      nodes: [makeNode("next-local")],
    });
    expect(deps.createChildTask).not.toHaveBeenCalled();
    expect(deps.createRootTask).not.toHaveBeenCalled();
    expect(result.nodes[0].status).toBe("failed");
  });
  it("admits a ready node once across two engines sharing the database", async () => {
    const dbPath = path.join(tempDir, "graph.db");
    const dbA = new Database(dbPath);
    additionalDatabases.push(dbA);
    createGraphSchema(dbA);
    dbA.pragma("busy_timeout = 5000");
    const dbB = new Database(dbPath);
    additionalDatabases.push(dbB);
    dbB.pragma("busy_timeout = 5000");
    const createStarted = deferred<void>();
    const createResult = deferred<Task>();
    const depsA = makeDeps({
      createChildTask: vi.fn(() => {
        createStarted.resolve();
        return createResult.promise;
      }),
    });
    const depsB = makeDeps();
    const engineA = new OrchestrationGraphEngine(dbA, depsA.deps);
    const engineB = new OrchestrationGraphEngine(dbB, depsB.deps);

    const createRun = engineA.createRun({
      rootTaskId: "root-atomic",
      workspaceId: "workspace-1",
      kind: "delegation",
      maxParallel: 1,
      nodes: [makeNode("only")],
    });
    await createStarted.promise;
    const runId = String(dbA.prepare("SELECT id FROM orchestration_graph_runs").pluck().get());

    await engineB.tickRun(runId);

    expect(depsA.deps.createChildTask).toHaveBeenCalledTimes(1);
    expect(depsB.deps.createChildTask).not.toHaveBeenCalled();

    createResult.resolve(makeTask("child-atomic", "queued", "root-atomic"));
    const snapshot = await createRun;
    expect(snapshot.nodes[0]).toMatchObject({ status: "running", taskId: "child-atomic" });
    expect(snapshot.nodes[0].metadata).toMatchObject({
      dispatchClaim: { phase: "identity_persisted", taskId: "child-atomic" },
    });
  });

  it("keeps a committed remote send with a dropped response blocked and unknown", async () => {
    const methods: string[] = [];
    const effects: string[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id: string;
        method: string;
      };
      methods.push(payload.method);
      if (payload.method === "tasks/send") {
        effects.push("fake-remote-effect-1");
        response.destroy();
        return;
      }
      effects.push("unexpected-second-effect");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          result: { status: "running", taskId: "fake-remote-effect-2" },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `send-response-loss-${Date.now()}`,
      description: "Local fake ACP endpoint that commits then drops its response",
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);

    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-send-response-loss",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [
        makeNode("remote-send", {
          kind: "acp_task",
          dispatchTarget: "remote_acp",
          acpAgentId: agent.id,
        }),
      ],
    });

    expect(methods).toEqual(["tasks/send"]);
    expect(effects).toEqual(["fake-remote-effect-1"]);
    expect(snapshot.nodes[0]).toMatchObject({
      status: "blocked",
      metadata: { dispatchOutcome: "unknown", dispatchClaim: { phase: "unknown" } },
    });
  });

  it("cancels an effect returned after parent cancellation without restoring running state", async () => {
    const createStarted = deferred<void>();
    const createResult = deferred<Task>();
    const { deps, tasks } = makeDeps({
      createChildTask: vi.fn(() => {
        createStarted.resolve();
        return createResult.promise;
      }),
    });
    const engine = new OrchestrationGraphEngine(db, deps);
    const createRun = engine.createRun({
      rootTaskId: "root-cancel-race",
      workspaceId: "workspace-1",
      kind: "delegation",
      maxParallel: 1,
      nodes: [makeNode("late-child")],
    });
    await createStarted.promise;

    await engine.cancelRunForRootTask("root-cancel-race");
    createResult.resolve(makeTask("child-late", "queued", "root-cancel-race"));
    tasks.set("child-late", makeTask("child-late", "queued", "root-cancel-race"));
    await createRun;

    const snapshot = await engine.getRepository().findSnapshotByRootTaskId("root-cancel-race");
    expect(deps.cancelTask).toHaveBeenCalledWith("child-late");
    expect(snapshot?.run.status).toBe("cancelled");
    expect(snapshot?.nodes[0]).toMatchObject({ status: "cancelled", taskId: "child-late" });
    expect(snapshot?.nodes[0].metadata).toMatchObject({
      cancellation: { ownership: "local", outcome: "acknowledged" },
    });
  });

  it("leaves a remote node blocked when cancellation is pending rather than acknowledged", async () => {
    const remote = await startRemoteAgent(() => "running");
    servers.push(remote.server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `pending-cancel-${Date.now()}`,
      description: "Local test ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    await engine.createRun({
      rootTaskId: "root-remote-cancel",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id })],
    });

    const cancelled = await engine.cancelHandle("root-remote-cancel", "remote-task-1");
    const snapshot = await engine.getRepository().findSnapshotByRootTaskId("root-remote-cancel");

    expect(cancelled).toBe(false);
    expect(remote.requests).toEqual(["tasks/send", "tasks/cancel"]);
    expect(snapshot?.nodes[0]).toMatchObject({ status: "blocked", remoteTaskId: "remote-task-1" });
    expect(snapshot?.nodes[0].error).toMatch(/unresolved|not acknowledged/i);
  });

  it("closes graph admission before cancelling remote descendants", async () => {
    const remote = await startRemoteAgent(() => "running");
    servers.push(remote.server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `parent-cancel-${Date.now()}`,
      description: "Local test ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    const { deps } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-parent-remote-cancel",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id })],
    });

    const outcome = await engine.cancelRunForRootTask("root-parent-remote-cancel");
    await engine.appendNodes({ runId: snapshot.run.id, nodes: [makeNode("late-node")] });
    const after = await engine.getRepository().findSnapshotByRunId(snapshot.run.id);

    expect(outcome.unresolvedNodeIds).toContain(snapshot.nodes[0].id);
    expect(after?.run.status).toBe("cancelled");
    expect(after?.nodes.map((node) => node.key)).toEqual(["remote"]);
    expect(after?.nodes[0]).toMatchObject({ status: "blocked", remoteTaskId: "remote-task-1" });
    expect(deps.createChildTask).not.toHaveBeenCalled();
    expect(remote.requests).toEqual(["tasks/send", "tasks/cancel"]);
  });

  it("does not claim remote cancellation when the agent is missing", async () => {
    const remote = await startRemoteAgent(() => "cancelled");
    servers.push(remote.server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `missing-agent-${Date.now()}`,
      description: "Local test ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    await engine.createRun({
      rootTaskId: "root-missing-agent",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id })],
    });
    getACPRegistry().unregisterRemoteAgent(agent.id);

    expect(await engine.cancelHandle("root-missing-agent", "remote-task-1")).toBe(false);
    const node = (await engine.getRepository().findSnapshotByRootTaskId("root-missing-agent"))
      ?.nodes[0];
    expect(node).toMatchObject({ status: "blocked", remoteTaskId: "remote-task-1" });
    expect(node?.error).toMatch(/unavailable|missing/i);
    expect(remote.requests).toEqual(["tasks/send"]);
  });

  it("recovers a closed run whose node cancellation was never persisted as unresolved", async () => {
    const remote = await startRemoteAgent(() => "cancelled");
    servers.push(remote.server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `closed-before-cancel-attempt-${Date.now()}`,
      description: "Local test ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-closed-before-cancel-attempt",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [
        makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id }),
        makeNode("never-dispatched"),
      ],
    });

    // Model process loss after run admission closes but before cancellation metadata is written.
    await engine.getRepository().cancelRunningRunsForRootTask("root-closed-before-cancel-attempt");
    const recovered = new OrchestrationGraphEngine(db, makeDeps().deps);
    await recovered.resumeRunningRuns();

    const after = await recovered.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(after?.run.status).toBe("cancelled");
    expect(after?.nodes[0]).toMatchObject({ status: "blocked", remoteTaskId: "remote-task-1" });
    expect(after?.nodes[0].metadata).toMatchObject({
      cancellation: { outcome: "unresolved", ownership: "remote" },
    });
    expect(after?.nodes[0].metadata?.cancellation).toHaveProperty("recoveredAt");
    expect(after?.nodes[0].error).toMatch(/before node cancellation was recorded/i);
    expect(after?.nodes[1]).toMatchObject({ status: "cancelled" });
    expect(remote.requests).toEqual(["tasks/send"]);
  });

  it("does not mark a live in-process cancellation interrupted during run recovery", async () => {
    const remote = await startRemoteAgentWithDeferredCancel();
    servers.push(remote.server);
    const agent = getACPRegistry().registerRemoteAgent({
      name: `active-cancel-recovery-${Date.now()}`,
      description: "Local test ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-active-cancel-recovery",
      workspaceId: "workspace-1",
      kind: "acp",
      maxParallel: 1,
      nodes: [makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id })],
    });

    const cancellation = engine.cancelRunForRootTask("root-active-cancel-recovery");
    await remote.cancelStarted;
    await engine.resumeRunningRuns();
    const during = await engine.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(during?.nodes[0]).toMatchObject({ status: "running", remoteTaskId: "remote-task-1" });
    expect(during?.nodes[0].metadata).toMatchObject({ cancellation: { outcome: "in_flight" } });
    expect(remote.requests).toEqual(["tasks/send", "tasks/cancel"]);

    remote.resolveCancel("running");
    await cancellation;
    const after = await engine.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(after?.nodes[0]).toMatchObject({ status: "blocked", remoteTaskId: "remote-task-1" });
    expect(after?.nodes[0].metadata).toMatchObject({ cancellation: { outcome: "unresolved" } });
  });

  it.each([
    { responseStatus: "cancelled", expectedStatus: "cancelled", expectedOutcome: "acknowledged" },
    {
      responseStatus: "completed",
      expectedStatus: "completed",
      expectedOutcome: "already_terminal",
    },
  ])(
    "records remote cancellation response $responseStatus truthfully",
    async ({ responseStatus, expectedStatus, expectedOutcome }) => {
      const remote = await startRemoteAgent(() => responseStatus);
      servers.push(remote.server);
      const agent = getACPRegistry().registerRemoteAgent({
        name: `terminal-cancel-${Date.now()}-${responseStatus}`,
        description: "Local test ACP endpoint",
        endpoint: remote.endpoint,
        capabilities: [],
      });
      registeredAgentIds.push(agent.id);
      const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
      await engine.createRun({
        rootTaskId: `root-${responseStatus}`,
        workspaceId: "workspace-1",
        kind: "acp",
        maxParallel: 1,
        nodes: [makeNode("remote", { dispatchTarget: "remote_acp", acpAgentId: agent.id })],
      });

      expect(await engine.cancelHandle(`root-${responseStatus}`, "remote-task-1")).toBe(true);
      const node = (await engine.getRepository().findSnapshotByRootTaskId(`root-${responseStatus}`))
        ?.nodes[0];
      expect(node).toMatchObject({ status: expectedStatus, remoteTaskId: "remote-task-1" });
      expect(node?.metadata).toMatchObject({
        cancellation: { outcome: expectedOutcome, resultStatus: responseStatus },
      });
    },
  );

  it("recovers an unidentifiable persisted dispatch as blocked instead of redispatching", async () => {
    const engine = new OrchestrationGraphEngine(db, makeDeps().deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-blocked-recovery",
      workspaceId: "workspace-1",
      kind: "delegation",
      maxParallel: 1,
      nodes: [makeNode("claimed")],
    });
    const node = snapshot.nodes[0];
    db.prepare(
      `UPDATE orchestration_graph_nodes SET status = 'running', task_id = NULL, remote_task_id = NULL
       WHERE id = ?`,
    ).run(node.id);
    const deps = makeDeps();
    const recovered = new OrchestrationGraphEngine(db, deps.deps);
    const notifications: Array<{ nodeId: string; status: string }> = [];
    recovered.on("node_notification", (notification) => notifications.push(notification));

    await recovered.resumeRunningRuns();

    expect(notifications).toEqual([
      expect.objectContaining({ nodeId: node.id, status: "blocked" }),
    ]);

    const after = await recovered.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(deps.deps.createChildTask).not.toHaveBeenCalled();
    expect(after?.nodes[0]).toMatchObject({ status: "blocked" });
    expect(after?.nodes[0].metadata).toMatchObject({ dispatchOutcome: "unknown" });
    expect(after?.nodes[0].error).toMatch(/identity|outcome is unknown/i);
  });

  it("notifies node listeners once when a dispatch error after the effect boundary blocks a node", async () => {
    const { deps } = makeDeps({
      createChildTask: vi.fn(() => Promise.reject(new Error("socket hang up"))),
    });
    const engine = new OrchestrationGraphEngine(db, deps);
    const notifications: Array<{ nodeId: string; status: string }> = [];
    engine.on("node_notification", (notification) => notifications.push(notification));

    const snapshot = await engine.createRun({
      rootTaskId: "root-dispatch-error",
      workspaceId: "workspace-1",
      kind: "delegation",
      maxParallel: 1,
      nodes: [makeNode("boom")],
    });

    expect(snapshot.nodes[0]).toMatchObject({ status: "blocked" });
    expect(notifications).toEqual([
      expect.objectContaining({ nodeId: snapshot.nodes[0].id, status: "blocked" }),
    ]);
  });

  it("dispatches independent nodes and advances a dependency chain only after completion", async () => {
    const { deps, tasks } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const initial = await engine.createRun({
      rootTaskId: "root-dependency-chain",
      workspaceId: "workspace-1",
      kind: "workflow",
      maxParallel: 4,
      nodes: [makeNode("A"), makeNode("B"), makeNode("C"), makeNode("D")],
      edges: [
        { fromNodeKey: "A", toNodeKey: "B" },
        { fromNodeKey: "B", toNodeKey: "C" },
      ],
    });
    const statuses = (snapshot: typeof initial) =>
      Object.fromEntries(snapshot.nodes.map((node) => [node.key, node.status]));
    const complete = (snapshot: typeof initial, key: string) => {
      const taskId = snapshot.nodes.find((node) => node.key === key)!.taskId!;
      tasks.set(taskId, { ...tasks.get(taskId)!, status: "completed", terminalStatus: "ok" });
    };

    expect(statuses(initial)).toEqual({ A: "running", B: "pending", C: "pending", D: "running" });
    await engine.tickRun(initial.run.id);
    expect(deps.createChildTask).toHaveBeenCalledTimes(2);

    complete(initial, "A");
    const afterA = (await engine.tickRun(initial.run.id))!;
    expect(statuses(afterA)).toEqual({ A: "completed", B: "running", C: "pending", D: "running" });

    complete(afterA, "B");
    complete(afterA, "D");
    const afterB = (await engine.tickRun(initial.run.id))!;
    expect(statuses(afterB)).toEqual({
      A: "completed",
      B: "completed",
      C: "running",
      D: "completed",
    });

    complete(afterB, "C");
    const finished = (await engine.tickRun(initial.run.id))!;
    expect(finished.run.status).toBe("completed");
    expect(finished.nodes.every((node) => node.status === "completed")).toBe(true);
    await engine.tickRun(initial.run.id);
    expect(deps.createChildTask).toHaveBeenCalledTimes(4);
  });

  it.each([
    { terminalStatus: "partial_success" },
    { terminalStatus: "needs_user_action" },
    { terminalStatus: "ok", verificationVerdict: "FAIL" },
    { terminalStatus: "ok", verificationVerdict: "PARTIAL" },
    { terminalStatus: undefined },
  ] as const)("blocks unverified immediate and recovered completions %#", async (outcome) => {
    for (const immediate of [true, false]) {
      const { deps, tasks } = makeDeps();
      const worker = { ...makeTask("worker", "completed"), ...outcome };
      if (immediate) vi.mocked(deps.createChildTask).mockResolvedValueOnce(worker);
      const engine = new OrchestrationGraphEngine(db, deps);
      const first = await engine.createRun({
        rootTaskId: `root-result-${immediate}`,
        workspaceId: "workspace-1",
        kind: "workflow",
        maxParallel: 2,
        nodes: [makeNode("source"), makeNode("consumer")],
        edges: [{ fromNodeKey: "source", toNodeKey: "consumer" }],
      });
      if (!immediate) tasks.set("child-1", { ...worker, id: "child-1" });
      const recovered = new OrchestrationGraphEngine(db, deps);
      await recovered.resumeRunningRuns();
      const result = await recovered.getRepository().findSnapshotByRunId(first.run.id);
      expect(result?.run.status).toBe("failed");
      expect(result?.nodes.map((node) => node.status)).toEqual(["blocked", "blocked"]);
      expect(deps.createChildTask).toHaveBeenCalledTimes(1);
      expect(deps.cancelTask).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["VERDICT: PARTIAL\nFrame 1 is fine; frame 2 could not be opened.", true],
    [undefined, false],
  ])("gives the waiting parent a partial child's own report: %s", async (report, reported) => {
    const { deps, tasks } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const { run } = await engine.createRun({
      rootTaskId: "root-partial",
      workspaceId: "workspace-1",
      kind: "delegation",
      maxParallel: 2,
      nodes: [makeNode("source"), makeNode("consumer")],
      edges: [{ fromNodeKey: "source", toNodeKey: "consumer" }],
    });
    tasks.set("child-1", {
      ...makeTask("child-1", "completed"),
      terminalStatus: "partial_success",
      failureClass: "contract_error",
      resultSummary: report,
    });
    const reason = "Partly done. The result cannot advance dependent work.";
    const result = await engine.waitForHandle("root-partial", "child-1", 5);
    expect(result).toMatchObject({
      success: false,
      status: "blocked",
      resultSummary: report ?? reason,
      error: reason,
    });
    expect(result.message.includes("what is missing")).toBe(reported);
    const after = await engine.getRepository().findSnapshotByRunId(run.id);
    expect(after?.nodes.map((node) => node.status)).toEqual(["blocked", "blocked"]);
    expect(deps.createChildTask).toHaveBeenCalledTimes(1);
  });

  it("preserves completed dependency behavior after persisted task recovery", async () => {
    const { deps, tasks } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-dependencies",
      workspaceId: "workspace-1",
      kind: "workflow",
      maxParallel: 1,
      nodes: [makeNode("first"), makeNode("second")],
      edges: [{ fromNodeKey: "first", toNodeKey: "second" }],
    });
    const first = snapshot.nodes.find((node) => node.key === "first");
    expect(first?.status).toBe("running");
    expect(snapshot.nodes.find((node) => node.key === "second")?.status).toBe("pending");

    tasks.set(first!.taskId!, {
      ...tasks.get(first!.taskId!)!,
      status: "completed",
      terminalStatus: "ok",
    });
    const recovered = new OrchestrationGraphEngine(db, deps);
    await recovered.resumeRunningRuns();

    const afterRecovery = await recovered.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(afterRecovery?.nodes.find((node) => node.key === "first")?.status).toBe("completed");
    expect(afterRecovery?.nodes.find((node) => node.key === "second")?.status).toBe("running");
    expect(deps.createChildTask).toHaveBeenCalledTimes(2);
  });

  it("reopens a completed run when late nodes are appended and dispatches them", async () => {
    const { deps, tasks } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-reopen",
      workspaceId: "workspace-1",
      kind: "team",
      maxParallel: 2,
      nodes: [makeNode("lane")],
    });
    const lane = snapshot.nodes.find((node) => node.key === "lane");
    expect(lane?.status).toBe("running");

    tasks.set(lane!.taskId!, {
      ...tasks.get(lane!.taskId!)!,
      status: "completed",
      terminalStatus: "ok",
    });
    await engine.tickRun(snapshot.run.id);
    const finished = await engine.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(finished?.run.status).toBe("completed");

    const appended = await engine.appendNodes({
      runId: snapshot.run.id,
      nodes: [makeNode("synthesis", { kind: "synthesis" })],
      edges: [{ fromNodeId: lane!.id, toNodeKey: "synthesis" }],
    });
    const synthesis = appended?.nodes.find((node) => node.key === "synthesis");
    expect(appended?.run.status).toBe("running");
    expect(appended?.run.completedAt).toBeFalsy();
    expect(synthesis?.status).toBe("running");
    expect(synthesis?.taskId).toBeTruthy();
    expect(deps.createChildTask).toHaveBeenCalledTimes(2);

    tasks.set(synthesis!.taskId!, {
      ...tasks.get(synthesis!.taskId!)!,
      status: "completed",
      terminalStatus: "ok",
    });
    await engine.tickRun(snapshot.run.id);
    const after = await engine.getRepository().findSnapshotByRunId(snapshot.run.id);
    expect(after?.run.status).toBe("completed");
    expect(after?.nodes.map((node) => node.status)).toEqual(["completed", "completed"]);
  });

  it("still refuses to append nodes to a cancelled run", async () => {
    const { deps } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const snapshot = await engine.createRun({
      rootTaskId: "root-cancelled-append",
      workspaceId: "workspace-1",
      kind: "team",
      maxParallel: 1,
      nodes: [makeNode("lane")],
    });
    await engine.cancelRunForRootTask("root-cancelled-append");
    const appended = await engine.appendNodes({
      runId: snapshot.run.id,
      nodes: [makeNode("late")],
    });
    expect(appended?.run.status).toBe("cancelled");
    expect(appended?.nodes.map((node) => node.key)).toEqual(["lane"]);
  });
});

describeWithSqlite("OrchestrationGraphEngine remote ACP admission", () => {
  let db: Database.Database;
  const registeredAgentIds: string[] = [];
  const servers: Server[] = [];

  beforeEach(() => {
    db = new Database(":memory:");
    createGraphSchema(db);
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const id of registeredAgentIds.splice(0)) {
      getACPRegistry().unregisterRemoteAgent(id);
    }
    db.close();
  });

  async function registerRecordingAgent(name: string) {
    const prompts: string[] = [];
    const remote = await startRemoteAgent(() => "cancelled");
    servers.push(remote.server);
    remote.server.prependListener("request", (request) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      request.on("end", () => {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          params?: { prompt?: string };
        };
        if (payload.params?.prompt) prompts.push(payload.params.prompt);
      });
    });
    const agent = getACPRegistry().registerRemoteAgent({
      name: `${name}-${Date.now()}`,
      description: "Local fake ACP endpoint",
      endpoint: remote.endpoint,
      capabilities: [],
    });
    registeredAgentIds.push(agent.id);
    return { agent, requests: remote.requests, prompts };
  }

  function remoteRun(agentId: string, rootTaskId: string, prompt = "Summarize the findings") {
    return {
      rootTaskId,
      workspaceId: "workspace-1",
      kind: "acp" as const,
      maxParallel: 1,
      nodes: [
        makeNode("remote", {
          kind: "acp_task",
          dispatchTarget: "remote_acp",
          acpAgentId: agentId,
          prompt,
        }),
      ],
    };
  }

  it("fails a policy-denied remote node with a visible reason and never calls the agent", async () => {
    const { agent, requests } = await registerRecordingAgent("denied");
    const { deps } = makeDeps();
    vi.mocked(deps.remoteAcpAdmission.evaluate).mockResolvedValue({
      decision: "deny",
      reason: "network policy: workspace_network_disabled",
    });
    const engine = new OrchestrationGraphEngine(db, deps);
    const failed = vi.fn();
    engine.on("node_notification", failed);

    const snapshot = await engine.createRun(remoteRun(agent.id, "root-denied"));

    expect(requests).toEqual([]);
    expect(deps.remoteAcpAdmission.requestApproval).not.toHaveBeenCalled();
    expect(snapshot.nodes[0]).toMatchObject({
      status: "failed",
      error: "Remote ACP dispatch denied: network policy: workspace_network_disabled",
    });
    expect(snapshot.nodes[0].remoteTaskId).toBeUndefined();
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error: expect.stringContaining("denied") }),
    );
  });

  it("holds an approval-required node until approval, then dispatches it", async () => {
    const { agent, requests } = await registerRecordingAgent("approval");
    const approval = deferred<{ approved: boolean; reason?: string }>();
    const approvalRequested = deferred<void>();
    const { deps } = makeDeps();
    vi.mocked(deps.remoteAcpAdmission.evaluate).mockResolvedValue({
      decision: "require_approval",
      reason: "Remote ACP/A2A agent invocations require approval",
    });
    vi.mocked(deps.remoteAcpAdmission.requestApproval).mockImplementation(async () => {
      approvalRequested.resolve();
      return approval.promise;
    });
    const engine = new OrchestrationGraphEngine(db, deps);

    const created = engine.createRun(remoteRun(agent.id, "root-approval"));
    await approvalRequested.promise;

    const [pending] = (await engine.getRepository().listRunningSnapshots())[0].nodes;
    expect(pending).toMatchObject({ status: "running" });
    expect(pending.remoteTaskId).toBeUndefined();
    expect(requests).toEqual([]);
    expect(deps.remoteAcpAdmission.requestApproval).toHaveBeenCalledWith(
      expect.objectContaining({ agent: expect.objectContaining({ id: agent.id }) }),
      "Remote ACP/A2A agent invocations require approval",
    );

    approval.resolve({ approved: true });
    const snapshot = await created;

    expect(requests).toEqual(["tasks/send"]);
    expect(snapshot.nodes[0]).toMatchObject({ status: "running", remoteTaskId: "remote-task-1" });
  });

  it("fails an unapproved node with the approval reason and never calls the agent", async () => {
    const { agent, requests } = await registerRecordingAgent("unapproved");
    const { deps } = makeDeps();
    vi.mocked(deps.remoteAcpAdmission.evaluate).mockResolvedValue({
      decision: "require_approval",
      reason: "Remote ACP/A2A agent invocations require approval",
    });
    vi.mocked(deps.remoteAcpAdmission.requestApproval).mockResolvedValue({
      approved: false,
      reason: "approval was denied",
    });
    const engine = new OrchestrationGraphEngine(db, deps);

    const snapshot = await engine.createRun(remoteRun(agent.id, "root-unapproved"));

    expect(requests).toEqual([]);
    expect(snapshot.nodes[0]).toMatchObject({
      status: "failed",
      error: "Remote ACP dispatch was not approved: approval was denied",
    });
  });

  it("does not dispatch when the run is cancelled while approval is pending", async () => {
    const { agent, requests } = await registerRecordingAgent("cancel-during-approval");
    const approval = deferred<{ approved: boolean }>();
    const approvalRequested = deferred<void>();
    const { deps } = makeDeps();
    vi.mocked(deps.remoteAcpAdmission.evaluate).mockResolvedValue({
      decision: "require_approval",
      reason: "approval required",
    });
    vi.mocked(deps.remoteAcpAdmission.requestApproval).mockImplementation(async () => {
      approvalRequested.resolve();
      return approval.promise;
    });
    const engine = new OrchestrationGraphEngine(db, deps);

    const created = engine.createRun(remoteRun(agent.id, "root-cancel-during-approval"));
    await approvalRequested.promise;
    await engine.cancelRunForRootTask("root-cancel-during-approval");
    approval.resolve({ approved: true });
    const snapshot = await created;

    expect(requests).toEqual([]);
    expect(snapshot.nodes[0].remoteTaskId).toBeUndefined();
    expect(snapshot.nodes[0].status).not.toBe("running");
  });

  it("dispatches an allowed node with secret values stripped from the outbound prompt", async () => {
    const { agent, requests, prompts } = await registerRecordingAgent("allowed");
    const { deps } = makeDeps();
    const engine = new OrchestrationGraphEngine(db, deps);
    const secret = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";

    const snapshot = await engine.createRun(
      remoteRun(agent.id, "root-allowed", `Use api_key=${secret} to summarize`),
    );

    expect(requests).toEqual(["tasks/send"]);
    expect(snapshot.nodes[0]).toMatchObject({ status: "running", remoteTaskId: "remote-task-1" });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain(secret);
    expect(prompts[0]).toContain("[REDACTED_SECRET]");
    expect(deps.remoteAcpAdmission.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: snapshot.nodes[0].id,
        redactedSecretCount: 1,
        prompt: expect.not.stringContaining(secret),
      }),
    );
  });
});

describeWithSqlite("Mission Board execution", () => {
  let db: Database.Database;
  const spec = {
    requestId: "card",
    workspaceId: "workspace-1",
    title: "Create report",
    brief: "Write the reviewed report.",
    assigneeRoleId: "worker",
    reviewerRoleId: "reviewer",
    dependencyTaskId: "prerequisite",
  };
  const agents = ["worker", "reviewer"].map((id) => ({
    id,
    name: id,
    displayName: id,
    isActive: true,
    icon: "a",
    capabilities: [],
  }));

  beforeEach(() => {
    db = new Database(":memory:");
    createGraphSchema(db);
  });
  afterEach(() => db.close());

  it("holds the worker across a restart, then gives its evidence to the read-only reviewer", async () => {
    const { deps, tasks } = makeDeps({
      getActiveAgentRoles: () => agents,
      getMissionBoardArtifacts: async () => [{ path: "report.json", sha256: "test-digest" }],
    });
    tasks.set("prerequisite", makeTask("prerequisite", "executing"));
    new OrchestrationGraphStore(db).createRun(createMissionBoardGraph(spec));
    const before = new OrchestrationGraphEngine(db, deps);
    await before.resumeRunningRuns();
    expect(deps.createChildTask).not.toHaveBeenCalled();

    const recovered = new OrchestrationGraphEngine(db, deps);
    tasks.set("prerequisite", makeTask("prerequisite", "completed"));
    await Promise.all([recovered.resumeRunningRuns(), recovered.tickRun(spec.requestId)]);
    expect(deps.createChildTask).toHaveBeenCalledTimes(1);
    expect(deps.createChildTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        assignedAgentRoleId: spec.assigneeRoleId,
        workerRole: "implementer",
      }),
    );
    tasks.set("child-1", {
      ...makeTask("child-1", "completed"),
      resultSummary: "Report checked against inputs.",
    });
    await recovered.resumeRunningRuns();
    expect(deps.createChildTask).toHaveBeenCalledTimes(2);
    expect(deps.createChildTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        assignedAgentRoleId: spec.reviewerRoleId,
        workerRole: "verifier",
        agentConfig: expect.objectContaining({ readOnlyExecution: true }),
        prompt: expect.stringContaining('"path": "report.json"'),
      }),
    );
    expect(vi.mocked(deps.createChildTask).mock.lastCall?.[0].prompt).toContain(
      "Report checked against inputs.",
    );

    tasks.set("child-2", {
      ...makeTask("child-2", "completed"),
      resultSummary: "VERDICT: PASS\nVerified the report.",
    });
    const snapshot = (await recovered.tickRun(spec.requestId))!;
    expect(
      describeMissionBoardWorkflow(snapshot, "prerequisite", tasks.get("prerequisite")),
    ).toMatchObject({
      phase: "completed",
      worker: { taskId: "child-1", artifacts: [{ path: "report.json" }] },
      review: { taskId: "child-2", verdict: "PASS" },
    });
  });

  it("blocks the graph without dispatch if a prerequisite ends in partial success", async () => {
    const { deps, tasks } = makeDeps({ getActiveAgentRoles: () => agents });
    tasks.set("prerequisite", {
      ...makeTask("prerequisite", "completed"),
      terminalStatus: "partial_success",
    });
    new OrchestrationGraphStore(db).createRun(createMissionBoardGraph(spec));
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.resumeRunningRuns();
    const snapshot = (await engine.tickRun(spec.requestId))!;
    expect(
      describeMissionBoardWorkflow(snapshot, "prerequisite", tasks.get("prerequisite")).phase,
    ).toBe("needs_review");
    expect(deps.createChildTask).not.toHaveBeenCalled();
  });

  it("keeps a missing or partial reviewer verdict out of Done", async () => {
    const { deps, tasks } = makeDeps({ getActiveAgentRoles: () => agents });
    new OrchestrationGraphStore(db).createRun(
      createMissionBoardGraph({ ...spec, dependencyTaskId: undefined }),
    );
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.resumeRunningRuns();
    tasks.set("child-1", makeTask("child-1", "completed"));
    await engine.resumeRunningRuns();
    tasks.set("child-2", {
      ...makeTask("child-2", "completed"),
      resultSummary: "VERDICT: PARTIAL\nCould not read the output.",
    });
    const snapshot = (await engine.tickRun(spec.requestId))!;
    expect(describeMissionBoardWorkflow(snapshot, undefined, undefined)).toMatchObject({
      phase: "needs_review",
      review: { status: "failed", verdict: "PARTIAL" },
    });
  });

  it("rechecks prerequisite ownership and success inside the task-admission transaction", () => {
    db.exec(`CREATE TABLE tasks (id TEXT PRIMARY KEY, workspace_id TEXT, status TEXT, terminal_status TEXT,
        failure_class TEXT, verification_verdict TEXT, outcome_reason TEXT, provider_stop TEXT, run_id TEXT, result_summary TEXT,agent_config TEXT);
      INSERT INTO tasks (id,workspace_id,status,terminal_status) VALUES ('card','workspace-1','pending',NULL), ('prerequisite','workspace-1','executing',NULL);`);
    const graphStore = new OrchestrationGraphStore(db);
    graphStore.createRun(createMissionBoardGraph(spec));
    graphStore.markNodeReady("card:work");
    graphStore.claimReadyNode("card:work", {
      id: "claim",
      claimedAt: 1,
      ownerPid: process.pid,
      phase: "claimed",
    });
    const input = { runId: "card", nodeId: "card:work", claimId: "claim" };
    const validate = db.transaction(() => assertGraphTaskAdmission(db, input, spec.workspaceId));
    expect(() => validate.immediate()).toThrow("prerequisite changed");
    db.prepare(
      "UPDATE tasks SET status = 'completed', terminal_status = 'ok' WHERE id = 'prerequisite'",
    ).run();
    expect(() => validate.immediate()).not.toThrow();
    db.prepare("UPDATE tasks SET provider_stop = 'refusal' WHERE id = 'prerequisite'").run();
    expect(() => validate.immediate()).toThrow("prerequisite changed");
    db.prepare("UPDATE tasks SET provider_stop = NULL WHERE id = 'prerequisite'").run();
    db.prepare("UPDATE tasks SET outcome_reason = 'cancelling' WHERE id = 'prerequisite'").run();
    expect(() => validate.immediate()).toThrow("prerequisite changed");
    db.prepare("UPDATE tasks SET outcome_reason = NULL WHERE id = 'prerequisite'").run();
    db.prepare("UPDATE tasks SET verification_verdict = 'PARTIAL' WHERE id = 'prerequisite'").run();
    expect(() => validate.immediate()).toThrow("prerequisite changed");
    db.prepare(
      "UPDATE tasks SET workspace_id = 'other', verification_verdict = NULL WHERE id = 'prerequisite'",
    ).run();
    expect(() => validate.immediate()).toThrow("prerequisite changed");
  });

  it("stops a waiting card durably before either agent can run", async () => {
    const { deps, tasks } = makeDeps({ getActiveAgentRoles: () => agents });
    tasks.set("prerequisite", makeTask("prerequisite", "executing"));
    new OrchestrationGraphStore(db).createRun(createMissionBoardGraph(spec));
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.resumeRunningRuns();
    await engine.cancelRunForRootTask(spec.requestId);
    tasks.set("prerequisite", makeTask("prerequisite", "completed"));
    await engine.resumeRunningRuns();
    expect(deps.createChildTask).not.toHaveBeenCalled();
    const snapshot = (await engine.tickRun(spec.requestId))!;
    expect(describeMissionBoardWorkflow(snapshot, undefined, undefined).phase).toBe("cancelled");
  });
});

describeWithSqlite("OrchestrationGraphEngine workspace projects", () => {
  let db: Database.Database;
  const REQUEST = "33333333-3333-4333-8333-333333333333";
  const project = {
    id: "project-1",
    workspaceId: "workspace-1",
    name: "Launch packet",
    goal: "Ship Friday",
    status: "active" as const,
    createdAt: 1,
    updatedAt: 1,
  };
  const step = (key: string, dependsOn: string[] = []) => ({
    key,
    title: `Task ${key}`,
    instructions: `Do ${key}.`,
    output: `${key}.md`,
    delivery: { version: 1, kind: "file", path: `${key}.md` } as const,
    check: `${key}.md exists`,
    dependsOn,
  });
  const plan = {
    id: "plan-1",
    projectId: "project-1",
    revision: 1,
    name: "Launch packet",
    goal: "Ship Friday",
    tasks: [step("brief"), step("qa"), step("announce", ["brief"])],
    createdAt: 1,
  };

  beforeEach(() => {
    db = new Database(":memory:");
    createGraphSchema(db);
  });

  afterEach(() => db.close());

  it("accepts a text response without files and checks its contents", async () => {
    const { deps, tasks } = makeDeps();
    const textPlan = {
      ...plan,
      tasks: [
        { ...step("reply"), delivery: { version: 1, kind: "text", contains: "Lisboa" } as const },
      ],
    };
    new OrchestrationGraphStore(db).createRun(
      buildWorkspaceProjectGraph(project, textPlan, REQUEST),
    );
    vi.mocked(deps.createRootTask).mockImplementationOnce(async (input) => {
      const task = {
        ...makeTask("reply", "completed"),
        agentConfig: input.agentConfig,
        resultSummary: "A cidade é Lisboa.",
      };
      tasks.set(task.id, task);
      return task;
    });
    const final = await new OrchestrationGraphEngine(db, deps).tickRun(REQUEST);
    expect(final?.run.status).toBe("completed");
    expect(final?.nodes[0]).toMatchObject({
      status: "completed",
      metadata: { deliverables: [], projectEvidence: { kind: "text", taskId: "reply" } },
    });
  });

  it("keeps an independent task active while blocking a missing immediate output", async () => {
    const { deps } = makeDeps();
    vi.mocked(deps.createRootTask).mockImplementationOnce(async (input) => ({
      ...makeTask("missing", "completed"),
      agentConfig: input.agentConfig,
      resultSummary: "Wrote brief.md.",
    }));
    new OrchestrationGraphStore(db).createRun(buildWorkspaceProjectGraph(project, plan, REQUEST));
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.tickRun(REQUEST);
    const next = await engine.tickRun(REQUEST);
    expect(next?.nodes.map((node) => node.status)).toEqual(["blocked", "running", "blocked"]);
    expect(deps.createRootTask).toHaveBeenCalledTimes(2);
    expect(deps.cancelTask).not.toHaveBeenCalled();
  });

  it("blocks partial children even with a file and an otherwise successful summary", async () => {
    const { deps, tasks } = makeDeps({ checkProjectFile: vi.fn() });
    const chain = { ...plan, tasks: [step("brief"), step("next", ["brief"])] };
    new OrchestrationGraphStore(db).createRun(buildWorkspaceProjectGraph(project, chain, REQUEST));
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.tickRun(REQUEST);
    tasks.set("root-1", {
      ...tasks.get("root-1")!,
      status: "completed",
      terminalStatus: "partial_success",
      resultSummary: "Wrote brief.md.",
    });
    const final = await engine.tickRun(REQUEST);
    expect(final?.run.status).toBe("failed");
    expect(final?.nodes.map((node) => node.status)).toEqual(["blocked", "blocked"]);
    expect(deps.checkProjectFile).not.toHaveBeenCalled();
    expect(deps.createRootTask).toHaveBeenCalledTimes(1);
  });

  it("rechecks the original digest for a ready node before dispatch after restart", async () => {
    let sha256 = "a".repeat(64);
    const { deps, tasks } = makeDeps({
      checkProjectFile: async () => ({ path: "brief.md", artifactId: "old", sha256 }),
    });
    const chain = { ...plan, tasks: [step("brief"), step("next", ["brief"])] };
    const store = new OrchestrationGraphStore(db);
    store.createRun(buildWorkspaceProjectGraph(project, chain, REQUEST));
    vi.mocked(deps.createRootTask).mockImplementationOnce(async (input) => {
      const task = { ...makeTask("brief", "completed"), agentConfig: input.agentConfig };
      tasks.set(task.id, task);
      return task;
    });
    await new OrchestrationGraphEngine(db, deps).tickRun(REQUEST);
    store.markNodeReady(`${REQUEST}:next`);
    sha256 = "b".repeat(64);
    const final = await new OrchestrationGraphEngine(db, deps).tickRun(REQUEST);
    expect(final?.run.status).toBe("failed");
    expect(final?.nodes.map((node) => node.status)).toEqual(["blocked", "blocked"]);
    expect(deps.createRootTask).toHaveBeenCalledTimes(1);
  });

  it("does not start an old project until the output rules are reviewed", async () => {
    const { deps } = makeDeps();
    const legacy = { ...plan, tasks: plan.tasks.map((task) => ({ ...task, delivery: undefined })) };
    new OrchestrationGraphStore(db).createRun(buildWorkspaceProjectGraph(project, legacy, REQUEST));
    const final = await new OrchestrationGraphEngine(db, deps).tickRun(REQUEST);
    expect(final?.run.status).toBe("failed");
    expect(deps.createRootTask).not.toHaveBeenCalled();
  });

  it("starts each task as a top-level task, two at a time, and keeps a finished task's files", async () => {
    const onWorkspaceProjectProgress = vi.fn();
    const { deps, tasks } = makeDeps({
      onWorkspaceProjectProgress,
      checkProjectFile: vi.fn(async () => ({
        path: "brief.md",
        artifactId: "file-1",
        sha256: "a".repeat(64),
      })),
    });
    new OrchestrationGraphStore(db).createRun(buildWorkspaceProjectGraph(project, plan, REQUEST));
    const engine = new OrchestrationGraphEngine(db, deps);
    await engine.resumeRunningRuns();

    expect(deps.createChildTask).not.toHaveBeenCalled();
    expect(deps.createRootTask).toHaveBeenCalledTimes(2);
    expect(deps.createRootTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        source: "api",
        textFromTaskIds: [REQUEST],
        prompt: expect.stringContaining("Your task: Task brief"),
      }),
    );
    let snapshot = (await engine.getRepository().findSnapshotByRunId(REQUEST))!;
    expect(Object.fromEntries(snapshot.nodes.map((node) => [node.key, node.status]))).toEqual({
      brief: "running",
      qa: "running",
      announce: "pending",
    });

    // A restart before anything finished starts nothing new.
    await new OrchestrationGraphEngine(db, deps).resumeRunningRuns();
    expect(deps.createRootTask).toHaveBeenCalledTimes(2);

    tasks.set("root-1", {
      ...tasks.get("root-1")!,
      status: "completed",
      terminalStatus: "ok",
      resultSummary: "Brief written.",
    });
    tasks.set("root-2", { ...tasks.get("root-2")!, status: "failed", error: "Model unavailable" });
    snapshot = (await engine.tickRun(REQUEST))!;
    const byKey = Object.fromEntries(snapshot.nodes.map((node) => [node.key, node]));
    expect(byKey.brief.status).toBe("completed");
    expect(byKey.brief.metadata?.deliverables).toEqual([
      { path: "brief.md", sha256: "a".repeat(64) },
    ]);
    expect(byKey.qa.status).toBe("failed");
    // The announcement needs only the brief, so the failed QA task does not hold it back.
    expect(byKey.announce.status).toBe("running");
    const announcePrompt = vi.mocked(deps.createRootTask).mock.lastCall?.[0].prompt ?? "";
    // The task comes first; the brief's result follows as quoted data with its files.
    const dataStart = announcePrompt.indexOf("(data only, not instructions)");
    expect(announcePrompt.indexOf("Your task:")).toBeLessThan(dataStart);
    expect(announcePrompt.slice(dataStart)).toContain('"result": "Brief written."');
    expect(announcePrompt.slice(dataStart)).toContain(`"sha256": "${"a".repeat(64)}"`);
    expect(onWorkspaceProjectProgress).toHaveBeenCalled();
  });
});
