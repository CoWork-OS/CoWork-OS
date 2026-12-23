import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { DatabaseManager } from "../../../database/schema";
import { TaskStore, WorkspaceStore } from "../../../database/repositories";
import { AgentRoleStore } from "../../../agents/AgentRoleRepository";
import { AgentTeamStore } from "../../../agents/AgentTeamRepository";
import { AgentTeamRunStore } from "../../../agents/AgentTeamRunRepository";
import { AgentTeamItemStore } from "../../../agents/AgentTeamItemRepository";
import { AgentTeamOrchestrator } from "../../../agents/AgentTeamOrchestrator";
import { LLMProviderFactory } from "../../llm/provider-factory";
import { assertTeamTaskAdmission } from "../graph-task-admission";
import { BotWorkControlStore } from "../../../automation/BotWorkControlStore";
import { OrchestrationGraphStore } from "../OrchestrationGraphRepository";
import { OrchestrationGraphEngine } from "../OrchestrationGraphEngine";
describe("atomic graph task admission and scoped stop selection", () => {
  let dir: string,
    manager: DatabaseManager,
    tasks: TaskStore,
    graphs: OrchestrationGraphStore,
    root: string,
    workspaceId: string,
    botId: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-graph-admit-"));
    vi.stubEnv("COWORK_USER_DATA_DIR", dir);
    manager = new DatabaseManager({ dbPath: path.join(dir, "fixture.db") });
    const db = manager.getDatabase();
    tasks = new TaskStore(db);
    graphs = new OrchestrationGraphStore(db);
    workspaceId = new WorkspaceStore(db).create("Fixture", dir, {
      read: true,
      write: false,
      delete: false,
      shell: false,
      network: false,
    }).id;
    botId = new AgentRoleStore(db).create({
      name: "private-graph-fixture",
      displayName: "Fixture",
      description: "Fixture",
      capabilities: [],
    }).id;
    root = tasks.create({
      title: "Root",
      prompt: "Root",
      workspaceId,
      assignedAgentRoleId: botId,
      status: "paused",
    }).id;
  });
  afterEach(() => {
    manager.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  function claim(team?: { teamRunId: string; teamItemId: string }) {
    const snapshot = graphs.createRun({
      run: {
        id: "graph",
        rootTaskId: root,
        workspaceId,
        kind: team ? "team" : "delegation",
        status: "running",
        maxParallel: 1,
      },
      nodes: [
        {
          id: "node",
          key: "node",
          title: "Local work",
          prompt: "Fixture",
          kind: "child_task",
          ...(team ? { ...team, parentTaskId: root, assignedAgentRoleId: botId } : {}),
          status: "ready",
          dispatchTarget: "local_role",
        },
      ],
    });
    graphs.claimReadyNode(snapshot.nodes[0].id, {
      id: "claim",
      claimedAt: Date.now(),
      ownerPid: process.pid,
      phase: "claimed",
    });
    return { runId: "graph", nodeId: "node", claimId: "claim" };
  }
  function publishTeam() {
    const db = manager.getDatabase();
    tasks.update(root, { status: "executing", agentConfig: { collaborativeMode: true } });
    const team = new AgentTeamStore(db).create({
      workspaceId,
      name: "Fixture team",
      leadAgentRoleId: botId,
    });
    const runs = new AgentTeamRunStore(db);
    const run = runs.create({
      teamId: team.id,
      rootTaskId: root,
      status: "running",
      collaborativeMode: true,
    });
    const items = new AgentTeamItemStore(db);
    const item = items.create({ teamRunId: run.id, title: "Compare" });
    const owner = { teamRunId: run.id, teamItemId: item.id, parentTaskId: root, workspaceId };
    return { db, runs, run, team, items, item, owner };
  }
  function claimTeam() {
    const setup = publishTeam();
    const { run, item } = setup;
    const admission = claim({ teamRunId: run.id, teamItemId: item.id });
    const insert = () =>
      tasks.create(
        {
          title: "Work",
          prompt: "Work",
          workspaceId,
          parentTaskId: root,
          status: "queued",
          assignedAgentRoleId: botId,
        },
        { teamRunId: run.id, teamItemId: item.id, graph: admission },
      );
    return { ...setup, insert };
  }
  it("shares one published graph across racing recovery owners and two database reopens", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      modelKey: "fixture",
    });
    const { run, items } = publishTeam();
    items.create({ teamRunId: run.id, title: "Review", ownerAgentRoleId: botId });
    const start = vi.fn();
    const rootEvent = vi.fn();
    for (let restart = 0; restart < 2; restart++) {
      manager.close();
      manager = new DatabaseManager({ dbPath: path.join(dir, "fixture.db") });
      const db = manager.getDatabase();
      tasks = new TaskStore(db);
      graphs = new OrchestrationGraphStore(db);
      const getTaskById = async (id: string) => tasks.findById(id);
      const engine = new OrchestrationGraphEngine(db, {
        getTaskById,
        emitRootEvent: rootEvent,
        createChildTask: async (params) => {
          start(params.teamItemId);
          return tasks.create(
            {
              title: params.title,
              prompt: params.prompt,
              status: "queued",
              parentTaskId: params.parentTaskId,
              workspaceId: params.workspaceId,
              assignedAgentRoleId: params.assignedAgentRoleId,
            },
            {
              teamRunId: params.teamRunId!,
              teamItemId: params.teamItemId!,
              graph: params.graphAdmission,
            },
          );
        },
        createRootTask: vi.fn(),
        cancelTask: vi.fn(),
        getActiveAgentRoles: () => new AgentRoleStore(db).findAll(false),
        remoteAcpAdmission: { evaluate: vi.fn(), requestApproval: vi.fn() },
      });
      const fallback = vi.fn();
      // Both owners see the publication gap before either writer acquires SQLite.
      let publishers = 0;
      let release!: () => void;
      const competing = new Promise<void>((resolve) => {
        release = resolve;
      });
      const createOwner = () =>
        new AgentTeamOrchestrator({
          getDatabase: () => db,
          getTaskById,
          createChildTask: fallback,
          cancelTask: vi.fn(),
          findOrchestrationGraphByTeamRunId: async (id) => graphs.findSnapshotByTeamRunId(id),
          createOrchestrationGraphRun: async (params) => {
            if (++publishers === 2) release();
            await competing;
            return engine.createRun(params);
          },
          appendOrchestrationGraphNodes: (params) => engine.appendNodes(params),
        });
      const orch = createOwner();
      const second = createOwner();
      const published = tasks.findById(root)!;
      expect(
        await Promise.all([
          orch.resumePublishedRoot(published),
          orch.resumePublishedRoot(published),
          second.resumePublishedRoot(published),
        ]),
      ).toEqual([true, true, true]);
      expect(publishers).toBe(restart === 0 ? 2 : 0);
      expect(
        rootEvent.mock.calls.filter((call) => call[1] === "orchestration_run_created"),
      ).toHaveLength(1);
      await engine.resumeRunningRuns();
      expect(fallback).not.toHaveBeenCalled();
      const children = tasks.findByParent(root);
      expect(start).toHaveBeenCalledTimes(2);
      expect(children).toHaveLength(2);
      expect(graphs.listSnapshotsByRootTaskId(root)).toHaveLength(1);
      expect(
        new AgentTeamItemStore(db)
          .listByRun(run.id)
          .map((item) => item.sourceTaskId)
          .sort(),
      ).toEqual(children.map((child) => child.id).sort());
      orch.dispose();
      second.dispose();
    }
  });
  it("binds task, graph and team item together and admits only the linked child on dequeue", () => {
    const { db, run, items, item, owner, insert } = claimTeam();
    expect(run.rootRunId).toBe(root);
    const child = insert();
    expect(tasks.findById(child.id)?.agentConfig?.teamWorkItemAdmission).toEqual({
      teamRunId: run.id,
      teamItemId: item.id,
    });
    expect(items.findById(item.id)).toMatchObject({
      status: "in_progress",
      sourceTaskId: child.id,
    });
    expect(graphs.findNodeById("node")?.taskId).toBe(child.id);
    const dequeue = (id: string) => assertTeamTaskAdmission(db, { ...owner, childTaskId: id });
    expect(() => dequeue(child.id)).not.toThrow();
    expect(() => dequeue("wrong")).toThrow("team");
    expect(() => assertTeamTaskAdmission(db, owner)).toThrow("team");
    tasks.update(root, { status: "cancelled" });
    expect(() => dequeue(child.id)).toThrow("team");
    tasks.update(root, { status: "executing" });
    expect(tasks.findById(root)?.runId).not.toBe(run.rootRunId);
    expect(() => dequeue(child.id)).toThrow("team");
  });
  it.each(["role", "parent", "workspace", "team lead", "item owner"])(
    "rejects a queued lane after its %s changes",
    (change) => {
      const { db, owner, insert, item, items } = claimTeam();
      const child = insert();
      const replacement = new AgentRoleStore(db).create({
        name: "replacement",
        displayName: "Replacement",
        description: "Fixture",
        capabilities: [],
      });
      if (change === "role") tasks.update(child.id, { assignedAgentRoleId: replacement.id });
      if (change === "parent")
        db.prepare("UPDATE tasks SET parent_task_id=NULL WHERE id=?").run(child.id);
      if (change === "workspace") {
        const other = new WorkspaceStore(db).create("Other", path.join(dir, "other"), {
          read: true,
          write: false,
          delete: false,
          shell: false,
          network: false,
        });
        db.prepare("UPDATE tasks SET workspace_id=? WHERE id=?").run(other.id, child.id);
      }
      if (change === "team lead")
        db.prepare("UPDATE agent_roles SET is_active=0 WHERE id=?").run(botId);
      if (change === "item owner") items.update({ id: item.id, ownerAgentRoleId: replacement.id });
      expect(() => assertTeamTaskAdmission(db, { ...owner, childTaskId: child.id })).toThrow(
        "team",
      );
      expect(() => tasks.transition(tasks.findById(child.id)!, { status: "executing" })).toThrow(
        "team",
      );
      expect(tasks.findById(child.id)?.status).toBe("queued");
    },
  );
  it("uses the active item owner when assigned and otherwise requires the lead", () => {
    const { db, owner, items, item } = claimTeam();
    const member = new AgentRoleStore(db).create({
      name: "member",
      displayName: "Member",
      description: "Fixture",
      capabilities: [],
    });
    const admit = (id: string) =>
      assertTeamTaskAdmission(db, { ...owner, assignedAgentRoleId: id });
    expect(() => admit(botId)).not.toThrow();
    expect(() => admit(member.id)).toThrow("team");
    items.update({ id: item.id, ownerAgentRoleId: member.id });
    expect(() => admit(botId)).toThrow("team");
    expect(() => admit(member.id)).not.toThrow();
    db.prepare("UPDATE agent_roles SET is_active=0 WHERE id=?").run(member.id);
    expect(() => admit(member.id)).toThrow("team");
    expect(() => admit(botId)).toThrow("team");
  });
  it.each(["cancel", "replaced", "paused", "refused", "different team workspace", "item linked"])(
    "denies a late team node after %s",
    (change) => {
      const { db, run, runs, team, item, items, insert } = claimTeam();
      if (change === "cancel" || change === "replaced") tasks.update(root, { status: "cancelled" });
      if (change === "replaced") tasks.update(root, { status: "executing" });
      if (change === "paused") runs.update(run.id, { status: "paused" });
      if (change === "refused") tasks.update(root, { providerStop: "refusal" });
      if (change === "different team workspace") {
        const other = new WorkspaceStore(db).create("Other", path.join(dir, "other"), {
          read: true,
          write: false,
          delete: false,
          shell: false,
          network: false,
        });
        db.prepare("UPDATE agent_teams SET workspace_id=? WHERE id=?").run(other.id, team.id);
      }
      if (change === "item linked") items.update({ id: item.id, sourceTaskId: root });
      expect(insert).toThrow("team");
      expect(tasks.findAll()).toHaveLength(1);
      expect(graphs.findNodeById("node")?.taskId).toBeUndefined();
    },
  );
  it("rolls back task and node if SQLite rejects the team item link", () => {
    const { db, items, item, insert } = claimTeam();
    db.exec(
      "CREATE TRIGGER reject_item_link BEFORE UPDATE OF source_task_id ON agent_team_items BEGIN SELECT RAISE(IGNORE); END;",
    );
    expect(insert).toThrow("Team item link changed");
    expect(tasks.findAll()).toHaveLength(1);
    expect(graphs.findNodeById("node")?.taskId).toBeUndefined();
    expect(items.findById(item.id)?.sourceTaskId).toBeUndefined();
  });
  it("adds the run pin on upgrade without binding old teams to newer attempts", () => {
    const { db, run, team, owner } = claimTeam();
    db.exec("ALTER TABLE agent_team_runs DROP COLUMN root_run_id");
    tasks.update(root, { status: "failed" });
    tasks.update(root, { status: "executing" });
    const next = tasks.findById(root)?.runId;
    expect(next).toBeTruthy();
    expect(next).not.toBe(root);
    manager.close();
    manager = new DatabaseManager({ dbPath: path.join(dir, "fixture.db") });
    const reopened = manager.getDatabase();
    const runs = new AgentTeamRunStore(reopened);
    expect(runs.findById(run.id)?.rootRunId).toBeUndefined();
    expect(() => assertTeamTaskAdmission(reopened, owner)).toThrow("team");
    const current = runs.create({
      teamId: team.id,
      rootTaskId: root,
      status: "running",
      collaborativeMode: true,
    });
    expect(current.rootRunId).toBe(next);
    expect(runs.findByRootTaskId(root)?.rootRunId).toBe(next);
    expect(() => runs.create({ teamId: team.id, rootTaskId: "missing" })).toThrow("root task");
  });
  it("links an unparented local task before a stop can select work", () => {
    const admission = claim();
    const task = tasks.create(
      { title: "Local", prompt: "Local", workspaceId, status: "paused" },
      admission,
    );
    expect(graphs.findNodeById("node")?.taskId).toBe(task.id);
    const receipt = new BotWorkControlStore(manager.getDatabase()).begin(
      {
        scope: { workspaceId, agentRoleId: botId },
        requestId: "stop",
        action: "stop_turn",
        taskId: root,
      },
      Date.now(),
    );
    expect(receipt.tasks.map((item) => item.taskId).sort()).toEqual([root, task.id].sort());
    expect(graphs.findSnapshotByRunId("graph")?.run.status).toBe("cancelled");
  });
  it("denies a late local insert once node cancellation starts", () => {
    const admission = claim();
    graphs.beginNodeCancellation(admission.nodeId, {
      requestId: "stop",
      requestedAt: Date.now(),
      ownership: "unknown",
      outcome: "in_flight",
    });
    expect(() =>
      tasks.create({ title: "Late", prompt: "Late", workspaceId, status: "pending" }, admission),
    ).toThrow("admission");
    expect(tasks.findAll()).toHaveLength(1);
  });

  it("rechecks the whole dependency chain at the last insert and rejects a stale ancestor", () => {
    const prepare = (key: string) =>
      tasks.create({
        title: key,
        prompt: key,
        workspaceId,
        status: "completed",
        terminalStatus: "ok",
      });
    const first = prepare("first");
    const second = prepare("second");
    const node = (key: string, taskId?: string) => ({
      id: key,
      key,
      title: key,
      prompt: key,
      taskId,
      dispatchTarget: "local_role" as const,
      kind: "child_task" as const,
      status: taskId ? ("completed" as const) : ("ready" as const),
    });
    graphs.createRun({
      run: {
        id: "graph",
        rootTaskId: root,
        workspaceId,
        kind: "delegation",
        status: "running",
        maxParallel: 1,
      },
      nodes: [node("first", first.id), node("second", second.id), node("third")],
      edges: [
        { fromNodeId: "first", toNodeId: "second" },
        { fromNodeId: "second", toNodeId: "third" },
      ],
    });
    graphs.claimReadyNode("third", {
      id: "claim",
      claimedAt: Date.now(),
      ownerPid: process.pid,
      phase: "claimed",
    });
    const create = () =>
      tasks.create(
        { title: "third", prompt: "third", workspaceId, status: "pending" },
        { runId: "graph", nodeId: "third", claimId: "claim" },
      );
    tasks.update(first.id, { terminalStatus: "partial_success" });
    expect(create).toThrow("required result changed");
    expect(graphs.findNodeById("third")?.taskId).toBeUndefined();
    tasks.update(first.id, { terminalStatus: "ok", providerStop: "max_tokens" });
    expect(create).toThrow("required result changed");
    expect(graphs.findNodeById("third")?.taskId).toBeUndefined();
    tasks.update(first.id, { providerStop: "end_turn" });
    expect(create().id).toBe(graphs.findNodeById("third")?.taskId);
  });
  it("keeps a winning terminal outcome if the dispatch callback returns later", () => {
    const admission = claim();
    const task = tasks.create(
      { title: "Local", prompt: "Local", workspaceId, status: "pending" },
      admission,
    );
    const expected = graphs.findNodeById(admission.nodeId)!;
    const result = graphs.transitionNode(expected, {
      status: "completed",
      output: "Verified output",
    });
    expect(result?.status).toBe("completed");
    expect(
      graphs.updateNodeForDispatchClaim(admission.nodeId, admission.claimId, {
        status: "running",
        taskId: task.id,
        output: "Old response",
      }),
    ).toBeUndefined();
    expect(graphs.findNodeById(admission.nodeId)).toMatchObject({
      status: "completed",
      output: "Verified output",
    });
  });
  it("rejects a task racing after the stop transaction without leaving an orphan", () => {
    const admission = claim();
    new BotWorkControlStore(manager.getDatabase()).begin(
      {
        scope: { workspaceId, agentRoleId: botId },
        requestId: "stop",
        action: "stop_turn",
        taskId: root,
      },
      Date.now(),
    );
    expect(() =>
      tasks.create({ title: "Late", prompt: "Late", workspaceId, status: "paused" }, admission),
    ).toThrow("admission is closed");
    expect(tasks.findAll()).toHaveLength(1);
    expect(graphs.findNodeById("node")?.taskId).toBeUndefined();
  });
  it("rolls back task creation when its durable node link cannot commit", () => {
    const admission = claim();
    manager
      .getDatabase()
      .exec(
        "CREATE TRIGGER refuse_graph_link BEFORE UPDATE OF task_id ON orchestration_graph_nodes BEGIN SELECT RAISE(ABORT,'link interrupted'); END",
      );
    expect(() =>
      tasks.create({ title: "Late", prompt: "Late", workspaceId, status: "paused" }, admission),
    ).toThrow("link interrupted");
    expect(tasks.findAll()).toHaveLength(1);
  });
  it("rejects stale claims, foreign workspaces and duplicate admission", () => {
    const admission = claim();
    expect(() =>
      tasks.create(
        { title: "Bad", prompt: "Bad", workspaceId, status: "paused" },
        { ...admission, claimId: "stale" },
      ),
    ).toThrow("claim changed");
    expect(() =>
      tasks.create(
        { title: "Bad", prompt: "Bad", workspaceId: "foreign", status: "paused" },
        admission,
      ),
    ).toThrow("admission is closed");
    tasks.create({ title: "Local", prompt: "Local", workspaceId, status: "paused" }, admission);
    expect(() =>
      tasks.create(
        { title: "Duplicate", prompt: "Duplicate", workspaceId, status: "paused" },
        admission,
      ),
    ).toThrow("already linked");
    expect(tasks.findAll()).toHaveLength(2);
  });
  for (const timing of ["before", "after"] as const) {
    it(`closes a real engine dispatch ${timing} task admission without a late broad cancellation`, async () => {
      let entered = false,
        release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const cancel = vi.fn(async () => {});
      const create = async (
        params: Parameters<
          import("../OrchestrationGraphEngine").OrchestrationGraphEngineDeps["createRootTask"]
        >[0],
      ) => {
        if (timing === "before") {
          entered = true;
          await gate;
        }
        const task = tasks.create(
          {
            title: params.title,
            prompt: params.prompt,
            workspaceId: params.workspaceId,
            status: "paused",
          },
          params.graphAdmission,
        );
        if (timing === "after") {
          entered = true;
          await gate;
        }
        return task;
      };
      const engine = new OrchestrationGraphEngine(manager.getDatabase(), {
        createRootTask: create,
        createChildTask: create,
        getTaskById: async (id) => tasks.findById(id),
        cancelTask: cancel,
        getActiveAgentRoles: () => [],
        remoteAcpAdmission: { evaluate: vi.fn(), requestApproval: vi.fn() },
      });
      const creating = engine.createRun({
        rootTaskId: root,
        workspaceId,
        kind: "delegation",
        maxParallel: 1,
        nodes: [
          {
            key: "local",
            title: "Local",
            prompt: "Fixture",
            kind: "child_task",
            dispatchTarget: "local_role",
          },
        ],
      });
      await vi.waitFor(() => expect(entered).toBe(true));
      const store = new BotWorkControlStore(manager.getDatabase());
      const request = {
        scope: { workspaceId, agentRoleId: botId },
        requestId: "race-stop",
        action: "stop_turn" as const,
        taskId: root,
      };
      const receipt = store.begin(request, Date.now());
      for (const item of receipt.tasks) tasks.update(item.taskId, { status: "cancelled" });
      store.syncGraphs(
        { scope: request.scope, requestId: request.requestId },
        receipt.tasks.map((item) => item.taskId),
      );
      release();
      const snapshot = await creating;
      expect(snapshot.run.status).toBe("cancelled");
      expect(cancel).not.toHaveBeenCalled();
      expect(tasks.findAll()).toHaveLength(timing === "after" ? 2 : 1);
      expect(snapshot.nodes[0].status).toBe(timing === "after" ? "cancelled" : "failed");
    });
  }
});
