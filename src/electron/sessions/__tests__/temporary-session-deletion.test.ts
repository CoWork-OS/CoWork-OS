import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTeam, AgentTeamItem, AgentTeamRun, Task } from "../../../shared/types";
import { AgentDaemon } from "../../agent/daemon";
import { LLMProviderFactory } from "../../agent/llm/provider-factory";
import { OrchestrationGraphEngine } from "../../agent/orchestration/OrchestrationGraphEngine";
import { AgentTeamOrchestrator } from "../../agents/AgentTeamOrchestrator";
import { createTaskDeleter } from "../task-deletion";

// A temporary session is deleted for good once you leave it, or when the app next starts.
// The sub-agent tasks it started do not carry the `temporary` flag, so they have to go with
// it in the same delete: afterwards nothing links them to a temporary session any more.

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const probe = new module.default(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("deleting a temporary session", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;
  let taskRepo: import("../../database/repositories").TaskStore;
  let workspaceId: string;
  let engine: OrchestrationGraphEngine;
  let daemonLike: Any;
  let cancelTask: ReturnType<typeof vi.fn<(taskId: string) => Promise<void>>>;
  let purgeTaskFiles: ReturnType<typeof vi.fn<(params: { taskId: string }) => Promise<unknown>>>;
  let forgetUnsavedUntrustedSources: ReturnType<typeof vi.fn<(taskId: string) => void>>;
  let deleter: ReturnType<typeof createTaskDeleter<unknown[]>>;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-temporary-delete-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    const [{ DatabaseManager }, repositories] = await Promise.all([
      import("../../database/schema"),
      import("../../database/repositories"),
    ]);
    manager = new DatabaseManager();
    db = manager.getDatabase();
    taskRepo = new repositories.TaskStore(db);
    workspaceId = randomUUID();
    db.prepare(
      "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES (?, ?, ?, ?, ?)",
    ).run(workspaceId, "main", tmpDir, Date.now(), "{}");

    // The daemon's own child-task creation, on the real task store.
    daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
      workSessionContractService: { ensureChildSession: vi.fn() },
    };
    cancelTask = vi.fn(async (taskId: string) => {
      if (!taskRepo.findById(taskId)) throw new Error(`Task ${taskId} not found`);
    });
    engine = new OrchestrationGraphEngine(db, {
      createChildTask: (params) => createChild(params),
      createRootTask: async (params) =>
        taskRepo.create(
          {
            title: params.title,
            prompt: params.prompt,
            status: "pending",
            workspaceId: params.workspaceId,
          },
          params.graphAdmission,
        ),
      getTaskById: async (taskId) => taskRepo.findById(taskId),
      cancelTask: async (taskId) => {
        taskRepo.update(taskId, { status: "cancelled" });
      },
      getActiveAgentRoles: () => [],
      remoteAcpAdmission: {
        evaluate: vi.fn(async () => ({ decision: "allow" as const })),
        requestApproval: vi.fn(async () => ({ approved: true })),
      },
    });
    purgeTaskFiles = vi.fn(async () => ({}));
    forgetUnsavedUntrustedSources = vi.fn();
    deleter = createTaskDeleter<unknown[]>({
      tasks: taskRepo,
      workspaces: { findById: () => ({ path: tmpDir }) },
      daemon: {
        captureQueuedAttachmentRefsForTask: () => [],
        releaseCapturedQueuedAttachmentRefs: vi.fn(),
        forgetUnsavedUntrustedSources,
        cancelTask,
        cancelOrchestrationRunsForRootTask: async (rootTaskId) => {
          await engine.cancelRunForRootTask(rootTaskId);
        },
        getWorktreeManager: () => ({ cleanup: vi.fn(async () => {}) }),
        getTurnChangeJournal: () => ({ forget: vi.fn(async () => {}) }),
      },
      closeBrowserTabViews: vi.fn(),
      purgeTaskFiles,
      logger: { warn: vi.fn() },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    manager?.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function createChild(params: Any): Promise<Task> {
    return AgentDaemon.prototype.createChildTask.call(daemonLike, params);
  }

  function session(temporary: boolean, status: Task["status"] = "completed"): Task {
    return taskRepo.create({
      title: temporary ? "Temporary session" : "Ordinary session",
      prompt: "private question",
      status,
      workspaceId,
      agentConfig: temporary
        ? { temporary: true, retainMemory: false, chronicleMode: "disabled" }
        : {},
    });
  }

  function addEvent(taskId: string): void {
    db.prepare(
      "INSERT INTO task_events (id, task_id, timestamp, type, payload) VALUES (?, ?, ?, ?, ?)",
    ).run(randomUUID(), taskId, Date.now(), "log", JSON.stringify({ message: "private detail" }));
  }

  /** A sub-agent started the way the delegation tools start one, with an event of its own. */
  async function subAgent(parentTaskId: string, title = "Helper"): Promise<Task> {
    const child = await createChild({
      title,
      prompt: "private sub-question",
      workspaceId,
      parentTaskId,
      agentType: "sub",
    });
    addEvent(child.id);
    return child;
  }

  /** A sub-agent dispatched by an orchestration run rooted at `rootTaskId`. */
  async function graphSubAgent(rootTaskId: string, node: Record<string, unknown> = {}) {
    const snapshot = await engine.createRun({
      rootTaskId,
      workspaceId,
      kind: "delegation",
      maxParallel: 1,
      nodes: [
        {
          key: "spawn-1",
          title: "Graph helper",
          prompt: "private graph prompt",
          kind: "child_task",
          dispatchTarget: "native_child_task",
          parentTaskId: rootTaskId,
          ...node,
        },
      ],
    });
    const taskId = snapshot.nodes[0]?.taskId;
    if (!taskId) throw new Error("The orchestration run did not dispatch its node");
    addEvent(taskId);
    return { runId: snapshot.run.id, taskId };
  }

  const count = (sql: string, ...params: unknown[]): number =>
    (db.prepare(sql).get(...params) as { n: number }).n;
  const taskRows = (): number => count("SELECT COUNT(*) AS n FROM tasks");
  const eventRows = (): number => count("SELECT COUNT(*) AS n FROM task_events");
  const graphRows = (): number =>
    count("SELECT COUNT(*) AS n FROM orchestration_graph_runs") +
    count("SELECT COUNT(*) AS n FROM orchestration_graph_nodes") +
    count("SELECT COUNT(*) AS n FROM orchestration_graph_node_events");

  it("does not mark sub-agents temporary, so only the session's own delete can find them", async () => {
    const temporary = session(true);
    const child = await subAgent(temporary.id);
    const grandchild = await subAgent(child.id);

    expect(child.parentTaskId).toBe(temporary.id);
    expect(child.agentConfig?.temporary).toBeUndefined();
    expect(taskRepo.findTemporaryTaskIds()).toEqual([temporary.id]);
    expect(taskRepo.isInTemporarySession(temporary.id)).toBe(true);
    expect(taskRepo.isInTemporarySession(child.id)).toBe(true);
    expect(taskRepo.isInTemporarySession(grandchild.id)).toBe(true);
    expect(taskRepo.findStartedTaskIds(temporary.id)).toEqual([child.id]);

    const ordinaryChild = await subAgent(session(false).id);
    expect(taskRepo.isInTemporarySession(ordinaryChild.id)).toBe(false);
    expect(taskRepo.isInTemporarySession("missing")).toBe(false);
  });

  it("deletes its sub-agents and their events when you leave it", async () => {
    const temporary = session(true);
    addEvent(temporary.id);
    const child = await subAgent(temporary.id);
    const grandchild = await subAgent(child.id, "Helper of the helper");
    const sibling = await subAgent(temporary.id, "Second helper");

    // Leaving it makes the renderer delete that one task (TASK_DELETE).
    await deleter.deleteTaskCompletely(temporary.id);

    expect(taskRows()).toBe(0);
    expect(eventRows()).toBe(0);
    // Each one was stopped first, and its file-side memory purged like the session's.
    const stopped = cancelTask.mock.calls.map(([id]) => id);
    expect(stopped).toEqual(expect.arrayContaining([child.id, grandchild.id, sibling.id]));
    expect(purgeTaskFiles.mock.calls.map(([params]) => params.taskId).sort()).toEqual(
      [temporary.id, child.id, grandchild.id, sibling.id].sort(),
    );
    // Untrusted-read marks not yet written are dropped for each one, not kept for a gone task.
    expect(forgetUnsavedUntrustedSources.mock.calls.map(([id]) => id).sort()).toEqual(
      [temporary.id, child.id, grandchild.id, sibling.id].sort(),
    );
  });

  it("deletes a leftover one with its sub-agents when the app next starts", async () => {
    const temporary = session(true, "interrupted");
    const child = await subAgent(temporary.id);
    await subAgent(child.id);
    const ordinary = session(false);
    const ordinaryChild = await subAgent(ordinary.id);

    await deleter.deleteLeftoverTemporarySessions();

    expect(
      (db.prepare("SELECT id FROM tasks ORDER BY created_at, id").all() as { id: string }[])
        .map((row) => row.id)
        .sort(),
    ).toEqual([ordinary.id, ordinaryChild.id].sort());
    expect(
      count("SELECT COUNT(*) AS n FROM task_events WHERE task_id != ?", ordinaryChild.id),
    ).toBe(0);
    expect(taskRepo.findTemporaryTaskIds()).toEqual([]);
  });

  it("deletes sub-agents the orchestration graph engine started, and the run's records", async () => {
    const temporary = session(true, "executing");
    const { taskId } = await graphSubAgent(temporary.id);
    expect(taskRepo.findById(taskId)?.parentTaskId).toBe(temporary.id);
    // A run can also start a task that has no parent link; the run still ties it to the session.
    const unlinked = await graphSubAgent(temporary.id, {
      dispatchTarget: "local_role",
      parentTaskId: undefined,
    });
    expect(taskRepo.findById(unlinked.taskId)?.parentTaskId).toBeUndefined();
    expect(taskRepo.findStartedTaskIds(temporary.id).sort()).toEqual(
      [taskId, unlinked.taskId].sort(),
    );
    expect(graphRows()).toBeGreaterThan(0);

    taskRepo.update(temporary.id, { status: "completed" });
    await deleter.deleteTaskCompletely(temporary.id);

    expect(taskRows()).toBe(0);
    expect(eventRows()).toBe(0);
    // The nodes held the delegated prompts and results.
    expect(graphRows()).toBe(0);
  });

  it("deletes sub-agents the team orchestrator started", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      modelKey: "gpt-4o-mini",
    } as Any);
    const temporary = session(true, "executing");
    const now = Date.now();
    const team = {
      id: "team",
      workspaceId,
      name: "Team",
      leadAgentRoleId: "lead",
      maxParallelAgents: 2,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    } as AgentTeam;
    const run = {
      id: "team-run",
      teamId: team.id,
      rootTaskId: temporary.id,
      status: "running",
      startedAt: now,
    } as AgentTeamRun;
    const items = new Map<string, AgentTeamItem>(
      ["One", "Two"].map((title, index) => [
        `item-${index}`,
        {
          id: `item-${index}`,
          teamRunId: run.id,
          title,
          status: "todo",
          sortOrder: (index + 1) * 10,
          createdAt: now,
          updatedAt: now,
        } as AgentTeamItem,
      ]),
    );
    const orchestrator = new AgentTeamOrchestrator(
      {
        getDatabase: () => db,
        getTaskById: async (taskId) => taskRepo.findById(taskId),
        // The role is not a stored one in this test; the parent link is what matters here.
        createChildTask: ({ assignedAgentRoleId: _role, ...params }) => createChild(params),
        cancelTask: async () => {},
      },
      {
        teamRepo: { findById: () => team },
        runRepo: { findById: () => run, update: () => run },
        itemRepo: {
          listByRun: () => Array.from(items.values()),
          listBySourceTaskId: (taskId) =>
            Array.from(items.values()).filter((item) => item.sourceTaskId === taskId),
          update: (request) => {
            const existing = items.get(request.id);
            if (!existing) return undefined;
            const next = { ...existing, ...request } as AgentTeamItem;
            items.set(request.id, next);
            return next;
          },
          create: () => {
            throw new Error("not used");
          },
        },
      } as Any,
    );

    await orchestrator.tickRun(run.id, "dispatch");

    const started = taskRepo.findByParent(temporary.id);
    expect(started).toHaveLength(2);
    for (const task of started) addEvent(task.id);

    taskRepo.update(temporary.id, { status: "completed" });
    await deleter.deleteTaskCompletely(temporary.id);

    expect(taskRows()).toBe(0);
    expect(eventRows()).toBe(0);
  });

  it("takes a sub-agent's own sub-agents when that sub-agent is deleted by itself", async () => {
    const temporary = session(true);
    const child = await subAgent(temporary.id);
    await subAgent(child.id);

    await deleter.deleteTaskCompletely(child.id);

    expect(
      (db.prepare("SELECT id FROM tasks").all() as { id: string }[]).map((row) => row.id),
    ).toEqual([temporary.id]);
    expect(eventRows()).toBe(0);
  });

  it("keeps the session when a sub-agent cannot be deleted, so the next try finishes it", async () => {
    const temporary = session(true);
    const child = await subAgent(temporary.id);
    cancelTask.mockImplementationOnce(async () => {}); // the session itself
    cancelTask.mockImplementationOnce(async () => {
      throw new Error("still busy");
    });

    await expect(deleter.deleteTaskCompletely(temporary.id)).rejects.toThrow("still busy");
    // Nothing was orphaned: the session is still there and still marks the child as its own.
    expect(taskRepo.findTemporaryTaskIds()).toEqual([temporary.id]);
    expect(taskRepo.findById(child.id)?.parentTaskId).toBe(temporary.id);

    await deleter.deleteLeftoverTemporarySessions();
    expect(taskRows()).toBe(0);
    expect(eventRows()).toBe(0);
  });

  it("leaves an ordinary session's sub-agents as before", async () => {
    const ordinary = session(false, "executing");
    const child = await subAgent(ordinary.id);
    const grandchild = await subAgent(child.id);
    const graph = await graphSubAgent(ordinary.id);
    expect(graphRows()).toBeGreaterThan(0);
    taskRepo.update(ordinary.id, { status: "completed" });
    cancelTask.mockClear();

    await deleter.deleteTaskCompletely(ordinary.id);

    // Only the session was stopped and deleted; its children stay, without a parent.
    expect(cancelTask.mock.calls).toEqual([[ordinary.id]]);
    expect(purgeTaskFiles.mock.calls.map(([params]) => params.taskId)).toEqual([ordinary.id]);
    expect(taskRepo.findById(ordinary.id)).toBeUndefined();
    expect(taskRepo.findById(child.id)?.parentTaskId).toBeUndefined();
    expect(taskRepo.findById(graph.taskId)?.parentTaskId).toBeUndefined();
    expect(taskRepo.findById(grandchild.id)?.parentTaskId).toBe(child.id);
    expect(eventRows()).toBe(3);
    // The records of the work it delegated go with it, as for any deleted session
    // (session-deletion-orchestration.test.ts).
    expect(graphRows()).toBe(0);
  });
});
