import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { AgentDaemon } from "../../agent/daemon";
import {
  OrchestrationGraphEngine,
  type OrchestrationGraphNodeInput,
} from "../../agent/orchestration/OrchestrationGraphEngine";
import { OrchestrationGraphStore } from "../../agent/orchestration/OrchestrationGraphRepository";
import { AgentRoleStore } from "../../agents/AgentRoleRepository";
import { AgentTeamStore } from "../../agents/AgentTeamRepository";
import { AgentTeamRunStore } from "../../agents/AgentTeamRunRepository";
import { AgentTeamItemStore } from "../../agents/AgentTeamItemRepository";
import { createTaskDeleter } from "../task-deletion";

// An orchestration run is tied to its root task only by `root_task_id`, with no foreign key.
// Its nodes hold the prompts and results of the work the task delegated. Deleting the task
// closes the runs rooted at it and deletes their records; the tasks they started stay.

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

describeWithSqlite("orchestration records of a deleted session", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;
  let repositories: typeof import("../../database/repositories");
  let taskRepo: import("../../database/repositories").TaskStore;
  let workspaceId: string;
  let engine: OrchestrationGraphEngine;
  let daemonLike: Any;
  let deleter: ReturnType<typeof createTaskDeleter<unknown[]>>;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-session-delete-graph-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    const [{ DatabaseManager }, loadedRepositories] = await Promise.all([
      import("../../database/schema"),
      import("../../database/repositories"),
    ]);
    repositories = loadedRepositories;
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
    engine = new OrchestrationGraphEngine(db, {
      createChildTask: (params) => AgentDaemon.prototype.createChildTask.call(daemonLike, params),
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
      // Stopping a task, as far as the run can see it.
      cancelTask: async (taskId) => {
        taskRepo.update(taskId, { status: "cancelled" });
      },
      getActiveAgentRoles: () => [],
      remoteAcpAdmission: {
        evaluate: vi.fn(async () => ({ decision: "allow" as const })),
        requestApproval: vi.fn(async () => ({ approved: true })),
      },
    });
    deleter = createTaskDeleter<unknown[]>({
      tasks: taskRepo,
      workspaces: { findById: () => ({ path: tmpDir }) },
      daemon: {
        captureQueuedAttachmentRefsForTask: () => [],
        releaseCapturedQueuedAttachmentRefs: vi.fn(),
        forgetUnsavedUntrustedSources: vi.fn(),
        // Like the daemon's cancelTask for a finished task: it returns before the runs.
        cancelTask: vi.fn(async () => {}),
        cancelOrchestrationRunsForRootTask: async (rootTaskId) => {
          await engine.cancelRunForRootTask(rootTaskId);
        },
        getWorktreeManager: () => ({ cleanup: vi.fn(async () => {}) }),
        getTurnChangeJournal: () => ({ forget: vi.fn(async () => {}) }),
      },
      closeBrowserTabViews: vi.fn(),
      purgeTaskFiles: vi.fn(async () => ({})),
      emptyTempFolder: vi.fn(async () => {}),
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

  function session(title = "Ordinary session"): Task {
    return taskRepo.create({
      title,
      prompt: "private question",
      status: "completed",
      workspaceId,
      agentConfig: {},
    });
  }

  function addEvent(taskId: string): void {
    db.prepare(
      "INSERT INTO task_events (id, task_id, timestamp, type, payload) VALUES (?, ?, ?, ?, ?)",
    ).run(randomUUID(), taskId, Date.now(), "log", JSON.stringify({ message: "private detail" }));
  }

  /** One delegated node, as the delegation tools write it. */
  function helper(
    rootTaskId: string,
    key: string,
    node: Partial<OrchestrationGraphNodeInput> = {},
  ): OrchestrationGraphNodeInput {
    return {
      key,
      title: `Helper ${key}`,
      prompt: `private prompt ${key}`,
      kind: "child_task",
      dispatchTarget: "native_child_task",
      parentTaskId: rootTaskId,
      ...node,
    };
  }

  /** A run rooted at `rootTaskId`; nodes without an incoming edge are dispatched at once. */
  async function delegate(
    rootTaskId: string,
    nodes: OrchestrationGraphNodeInput[],
    options: {
      kind?: "delegation" | "team";
      edges?: Array<{ fromNodeKey: string; toNodeKey: string }>;
    } = {},
  ) {
    const snapshot = await engine.createRun({
      rootTaskId,
      workspaceId,
      kind: options.kind ?? "delegation",
      maxParallel: Math.max(1, nodes.length),
      nodes,
      edges: options.edges,
    });
    const taskIdByKey = new Map(snapshot.nodes.map((node) => [node.key, node.taskId]));
    const started = (key: string): string => {
      const taskId = taskIdByKey.get(key);
      if (!taskId) throw new Error(`The run did not dispatch node ${key}`);
      return taskId;
    };
    return { runId: snapshot.run.id, started };
  }

  const count = (sql: string, ...params: unknown[]): number =>
    (db.prepare(sql).get(...params) as { n: number }).n;
  const runsRootedAt = (taskId: string): number =>
    count("SELECT COUNT(*) AS n FROM orchestration_graph_runs WHERE root_task_id = ?", taskId) +
    count("SELECT COUNT(*) AS n FROM orchestration_runs WHERE root_task_id = ?", taskId);
  /** Rows of every kind that belong to one run. */
  const recordsOfRun = (runId: string): number =>
    count("SELECT COUNT(*) AS n FROM orchestration_graph_runs WHERE id = ?", runId) +
    [
      "orchestration_graph_nodes",
      "orchestration_graph_edges",
      "orchestration_graph_node_events",
    ].reduce(
      (sum, table) => sum + count(`SELECT COUNT(*) AS n FROM ${table} WHERE run_id = ?`, runId),
      0,
    );
  const runningRuns = (): number =>
    count("SELECT COUNT(*) AS n FROM orchestration_graph_runs WHERE status = 'running'");
  const runStatus = (runId: string): string | undefined =>
    (
      db.prepare("SELECT status FROM orchestration_graph_runs WHERE id = ?").get(runId) as
        | { status: string }
        | undefined
    )?.status;

  it("deletes a session's second opinions with it, and leaves its side chats", async () => {
    const root = session();
    const side = (secondOpinion?: object) => {
      const task = taskRepo.create({
        title: "Side",
        prompt: "private question",
        status: "completed",
        workspaceId,
        source: "side_chat",
        agentConfig: secondOpinion ? { secondOpinion: secondOpinion as never } : {},
      });
      taskRepo.update(task.id, { branchFromTaskId: root.id });
      return task;
    };
    const review = side({ eventId: "reply", replyId: "reply", files: [] });
    const chat = side();
    addEvent(review.id);

    await deleter.deleteTaskCompletely(root.id);

    expect(taskRepo.findById(review.id)).toBeUndefined();
    expect(count("SELECT COUNT(*) AS n FROM task_events WHERE task_id = ?", review.id)).toBe(0);
    expect(taskRepo.findById(chat.id)).toBeDefined();
  });

  it("closes a finished session's running run and deletes its records; the sub-agents stay", async () => {
    const ordinary = session();
    addEvent(ordinary.id);
    // A background sub-agent that is still working, and one queued behind it.
    const run = await delegate(
      ordinary.id,
      [helper(ordinary.id, "first"), helper(ordinary.id, "second")],
      { edges: [{ fromNodeKey: "first", toNodeKey: "second" }] },
    );
    const childId = run.started("first");
    addEvent(childId);
    // What the table the graph replaced can still hold for an old session.
    db.prepare(
      `INSERT INTO orchestration_runs (id, root_task_id, workspace_id, tasks, status, created_at)
       VALUES (?, ?, ?, ?, 'running', ?)`,
    ).run(randomUUID(), ordinary.id, workspaceId, JSON.stringify([{ prompt: "private" }]), 1);

    expect(taskRepo.findById(ordinary.id)?.status).toBe("completed");
    expect(taskRepo.findById(childId)?.status).toBe("pending");
    expect(runStatus(run.runId)).toBe("running");
    // The run, both nodes with their prompts, the edge, and the dispatch event.
    expect(recordsOfRun(run.runId)).toBeGreaterThanOrEqual(5);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM orchestration_graph_nodes WHERE run_id = ? AND prompt LIKE 'private prompt%'",
        run.runId,
      ),
    ).toBe(2);

    await deleter.deleteTaskCompletely(ordinary.id);

    expect(taskRepo.findById(ordinary.id)).toBeUndefined();
    // No run rooted at it is left, running or otherwise, and nothing of the run is kept.
    expect(runsRootedAt(ordinary.id)).toBe(0);
    expect(recordsOfRun(run.runId)).toBe(0);
    expect(runningRuns()).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM orchestration_graph_nodes")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM orchestration_graph_edges")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM orchestration_graph_node_events")).toBe(0);

    // The sub-agent that was working was stopped and is kept as a session of its own,
    // with its events. The queued one never became a task.
    const child = taskRepo.findById(childId);
    expect(child?.status).toBe("cancelled");
    expect(child?.parentTaskId).toBeUndefined();
    expect(count("SELECT COUNT(*) AS n FROM task_events WHERE task_id = ?", childId)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM tasks")).toBe(1);

    // The engine has nothing left to tick for the deleted root.
    await expect(engine.resumeRunningRuns()).resolves.toBeUndefined();
  });

  it("deletes the records of a run that already finished", async () => {
    const ordinary = session();
    const run = await delegate(ordinary.id, [helper(ordinary.id, "only")]);
    const childId = run.started("only");
    taskRepo.update(childId, {
      status: "completed",
      terminalStatus: "ok",
      resultSummary: "private result",
    });
    await engine.tickRun(run.runId);
    expect(runStatus(run.runId)).toBe("completed");
    expect(
      count(
        "SELECT COUNT(*) AS n FROM orchestration_graph_nodes WHERE run_id = ? AND output = 'private result'",
        run.runId,
      ),
    ).toBe(1);

    await deleter.deleteTaskCompletely(ordinary.id);

    expect(recordsOfRun(run.runId)).toBe(0);
    // A finished sub-agent is left exactly as it was.
    const child = taskRepo.findById(childId);
    expect(child?.status).toBe("completed");
    expect(child?.resultSummary).toBe("private result");
  });

  it("leaves every other run alone, a surviving sub-agent's own included", async () => {
    const ordinary = session();
    const own = await delegate(ordinary.id, [helper(ordinary.id, "child")]);
    const childId = own.started("child");
    // The sub-agent delegated work of its own, and an unrelated session has a run too.
    const nested = await delegate(childId, [helper(childId, "grandchild")]);
    const other = session("Other session");
    const unrelated = await delegate(other.id, [helper(other.id, "elsewhere")]);
    const nestedRecords = recordsOfRun(nested.runId);
    const unrelatedRecords = recordsOfRun(unrelated.runId);

    await deleter.deleteTaskCompletely(ordinary.id);

    expect(recordsOfRun(own.runId)).toBe(0);
    expect(recordsOfRun(nested.runId)).toBe(nestedRecords);
    expect(recordsOfRun(unrelated.runId)).toBe(unrelatedRecords);
    expect(runStatus(unrelated.runId)).toBe("running");
    expect(taskRepo.findById(nested.started("grandchild"))?.parentTaskId).toBe(childId);

    // Deleting a sub-agent takes the runs rooted at it. Its node in a run rooted at a task
    // that is still there belongs to that task and stays.
    const elsewhereId = unrelated.started("elsewhere");
    await deleter.deleteTaskCompletely(childId);
    await deleter.deleteTaskCompletely(elsewhereId);
    expect(recordsOfRun(nested.runId)).toBe(0);
    expect(recordsOfRun(unrelated.runId)).toBe(unrelatedRecords);
    expect(
      count("SELECT COUNT(*) AS n FROM orchestration_graph_nodes WHERE task_id = ?", elsewhereId),
    ).toBe(1);
  });

  it("keeps a surviving team work item lane recognizable after its node is gone", async () => {
    // Admit the team while the parent is live. A completed session or an item ID
    // without an owning team is no longer sufficient authority to start a child.
    const ordinary = taskRepo.create({
      title: "Ordinary session",
      prompt: "private question",
      status: "executing",
      workspaceId,
    });
    const role = new AgentRoleStore(db).create({
      name: "session-team-lead",
      displayName: "Team lead",
      capabilities: [],
    });
    const team = new AgentTeamStore(db).create({
      workspaceId,
      name: "Session team",
      leadAgentRoleId: role.id,
      maxParallelAgents: 2,
    });
    const active = new AgentTeamRunStore(db).create({
      teamId: team.id,
      rootTaskId: ordinary.id,
      status: "running",
    });
    const item = (title: string) => ({
      teamRunId: active.id,
      teamItemId: new AgentTeamItemStore(db).create({
        teamRunId: active.id,
        title,
        ownerAgentRoleId: role.id,
      }).id,
      assignedAgentRoleId: role.id,
    });
    const run = await delegate(
      ordinary.id,
      [
        // A lane from before tasks carried `teamWorkItemLane`: only its node says so.
        helper(ordinary.id, "lane", {
          kind: "team_work_item",
          ...item("Research lane"),
          workerRole: "researcher",
        }),
        helper(ordinary.id, "implementer", {
          kind: "team_work_item",
          ...item("Implementation lane"),
          workerRole: "implementer",
        }),
      ],
      { kind: "team" },
    );
    // A delegated researcher has its own graph and is not a team work item.
    const delegated = await delegate(ordinary.id, [
      helper(ordinary.id, "researcher", { workerRole: "researcher" }),
    ]);
    const laneId = run.started("lane");
    const researcherId = delegated.started("researcher");
    const implementerId = run.started("implementer");
    const graphStore = new OrchestrationGraphStore(db);
    const before = taskRepo.findById(laneId);
    expect(before?.workerRole).toBe("researcher");
    expect(before?.agentConfig?.teamWorkItemLane).toBeUndefined();
    expect(graphStore.isTeamWorkItemTask(laneId)).toBe(true);
    expect(graphStore.isTeamWorkItemTask(researcherId)).toBe(false);

    await deleter.deleteTaskCompletely(ordinary.id);

    // The node that answered the question is gone; the answer is on the task.
    expect(graphStore.isTeamWorkItemTask(laneId)).toBe(false);
    const lane = taskRepo.findById(laneId);
    expect(lane?.agentConfig?.teamWorkItemLane).toBe(true);
    // The rest of its configuration is unchanged.
    expect({ ...lane?.agentConfig, teamWorkItemLane: undefined }).toEqual({
      ...before?.agentConfig,
      teamWorkItemLane: undefined,
    });
    expect(taskRepo.findById(researcherId)?.agentConfig?.teamWorkItemLane).toBeUndefined();
    expect(taskRepo.findById(implementerId)?.agentConfig?.teamWorkItemLane).toBeUndefined();
  });

  describe("automatic session retention", () => {
    /** A memory the session produced: learned memory, which retention leaves alone. */
    function addLearnedMemory(taskId: string): string {
      const memoryId = randomUUID();
      db.prepare(
        `INSERT INTO memories (
           id, workspace_id, task_id, type, content, summary, tokens,
           is_compressed, is_private, created_at, updated_at
         ) VALUES (?, ?, ?, 'observation', 'learned', 'learned', 1, 0, 0, ?, ?)`,
      ).run(memoryId, workspaceId, taskId, Date.now(), Date.now());
      return memoryId;
    }

    it("skips a session while a run it started is still running, then deletes its records", async () => {
      const ordinary = session();
      // Work the run started as a session of its own: every task of this session is
      // finished, the run is not.
      const run = await delegate(ordinary.id, [
        helper(ordinary.id, "unlinked", { dispatchTarget: "local_role", parentTaskId: undefined }),
      ]);
      const startedId = run.started("unlinked");
      expect(taskRepo.findById(startedId)?.parentTaskId).toBeUndefined();
      expect(taskRepo.findBySessionId(ordinary.id).map((task) => task.id)).toEqual([ordinary.id]);
      const memoryId = addLearnedMemory(ordinary.id);
      const records = recordsOfRun(run.runId);

      expect(taskRepo.deleteIfSessionPrunable(ordinary.id, ordinary.id)).toBe("active");
      // Nothing was deleted or stopped.
      expect(taskRepo.findById(ordinary.id)).toBeDefined();
      expect(recordsOfRun(run.runId)).toBe(records);
      expect(runStatus(run.runId)).toBe("running");
      expect(taskRepo.findById(startedId)?.status).toBe("pending");

      // The same answer through the service, which reports it as skipped.
      const { SessionRetentionService } = await import("../SessionRetentionService");
      const service = new SessionRetentionService(
        taskRepo,
        new repositories.TaskEventRepository(db),
        new repositories.TaskSessionMetadataStore(db),
        new repositories.WorkspaceStore(db),
      );
      const skipped = await service.pruneSessions({ all: true });
      expect(skipped.deletedTaskIds).toEqual([]);
      expect(skipped.skippedActive).toBeGreaterThan(0);
      expect(taskRepo.findById(ordinary.id)).toBeDefined();

      // Once the work ends the run finishes, and the next pass deletes the session.
      taskRepo.update(startedId, { status: "completed", terminalStatus: "ok" });
      await engine.tickRun(run.runId);
      expect(runStatus(run.runId)).toBe("completed");
      expect(taskRepo.deleteIfSessionPrunable(ordinary.id, ordinary.id)).toBe("deleted");

      // The run's records are conversation records and go with the session. Learned
      // memory is left to memory retention, only unlinked, as before.
      expect(recordsOfRun(run.runId)).toBe(0);
      expect(runsRootedAt(ordinary.id)).toBe(0);
      const memory = db.prepare("SELECT task_id FROM memories WHERE id = ?").get(memoryId) as
        | { task_id: string | null }
        | undefined;
      expect(memory).toEqual({ task_id: null });
      // The work it started is a session of its own and is not touched.
      expect(taskRepo.findById(startedId)?.status).toBe("completed");
    });

    it("counts a run started by any task of the session", async () => {
      const ordinary = session();
      const own = await delegate(ordinary.id, [helper(ordinary.id, "child")]);
      const childId = own.started("child");
      const nested = await delegate(childId, [
        helper(childId, "unlinked", { dispatchTarget: "local_role", parentTaskId: undefined }),
      ]);
      // The session's own tasks are finished and its own run is closed; the sub-agent's
      // run is still going.
      taskRepo.update(childId, { status: "completed", terminalStatus: "ok" });
      await engine.tickRun(own.runId);
      expect(runStatus(own.runId)).toBe("completed");
      expect(taskRepo.findBySessionId(ordinary.id).map((task) => task.id)).toEqual([
        ordinary.id,
        childId,
      ]);

      expect(taskRepo.deleteIfSessionPrunable(ordinary.id, ordinary.id)).toBe("active");
      expect(taskRepo.findById(ordinary.id)).toBeDefined();
      expect(recordsOfRun(own.runId)).toBeGreaterThan(0);

      taskRepo.update(nested.started("unlinked"), { status: "completed", terminalStatus: "ok" });
      await engine.tickRun(nested.runId);
      expect(taskRepo.deleteIfSessionPrunable(ordinary.id, ordinary.id)).toBe("deleted");
      expect(taskRepo.deleteIfSessionPrunable(childId, ordinary.id)).toBe("deleted");
      expect(count("SELECT COUNT(*) AS n FROM orchestration_graph_runs")).toBe(0);
      expect(count("SELECT COUNT(*) AS n FROM orchestration_graph_nodes")).toBe(0);
    });
  });
});
