import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseManager } from "../schema";
import { WorkspaceProjectStore } from "../workspace-project-sql";
import { TaskStore } from "../repositories";
import { OrchestrationGraphStore } from "../../agent/orchestration/OrchestrationGraphRepository";
import {
  buildWorkspaceProjectGraph,
  buildWorkspaceProjectRootTask,
} from "../../projects/WorkspaceProjectService";
import type { WorkspaceProjectPlanTask } from "../../../shared/workspace-project";

vi.mock("../../utils/safe-storage", () => ({
  getSafeStorage: () => ({
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  }),
}));

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      new module.default(":memory:").close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;
const NOW = 1_000_000_000;
const REQUEST = "11111111-1111-4111-8111-111111111111";
const OTHER_REQUEST = "22222222-2222-4222-8222-222222222222";

const planTask = (key: string, dependsOn: string[] = []): WorkspaceProjectPlanTask => ({
  key,
  title: `Task ${key}`,
  instructions: `Do ${key}.`,
  output: `${key}.md`,
  delivery: { version: 1, kind: "file", path: `${key}.md` } as const,
  check: `${key}.md exists`,
  dependsOn,
});

describeWithSqlite("workspace project store", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let store: WorkspaceProjectStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-projects-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    manager = new DatabaseManager();
    manager
      .getDatabase()
      .prepare(
        "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES (?, ?, ?, ?, ?)",
      )
      .run("ws-1", "Launch", path.join(tmpDir, "launch"), NOW, "{}");
    store = new WorkspaceProjectStore(manager.getDatabase());
  });

  afterEach(() => {
    manager?.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const enable = () =>
    store.enable({
      id: "project-1",
      workspaceId: "ws-1",
      name: "Launch packet",
      goal: "Ship",
      at: NOW,
    }).project;

  const savePlan = (
    id: string,
    baseRevision: number,
    tasks = [planTask("brief"), planTask("qa"), planTask("announce", ["brief"])],
  ) => store.savePlan({ id, projectId: "project-1", baseRevision, tasks, at: NOW });

  const start = (requestId: string, planId = "plan-1") => {
    const project = store.findById("project-1")!;
    const plan = store.findPlan(planId)!;
    return store.startRun({
      projectId: project.id,
      planId: plan.id,
      requestId,
      rootTask: buildWorkspaceProjectRootTask(project, plan, requestId),
      graph: buildWorkspaceProjectGraph(project, plan, requestId),
      at: NOW + 1,
    });
  };

  it("makes a workspace a project once and refuses a temporary workspace", () => {
    expect(enable().workspaceId).toBe("ws-1");
    const again = store.enable({
      id: "project-2",
      workspaceId: "ws-1",
      name: "Other",
      goal: "Other",
      at: NOW,
    });
    expect(again).toMatchObject({
      created: false,
      project: { id: "project-1", name: "Launch packet" },
    });
    expect(() =>
      store.enable({ id: "p-3", workspaceId: "missing", name: "X", goal: "Y", at: NOW }),
    ).toThrow("Choose a saved local workspace.");
  });

  it("keeps every plan revision and refuses an edit from a stale revision", () => {
    enable();
    expect(savePlan("plan-1", 0).revision).toBe(1);
    expect(savePlan("plan-2", 1, [planTask("only")]).revision).toBe(2);
    expect(() => savePlan("plan-3", 1)).toThrow("The plan changed since you opened it.");
    expect(store.findPlan("plan-1")?.tasks.map((task) => task.key)).toEqual([
      "brief",
      "qa",
      "announce",
    ]);
    expect(store.latestPlan("project-1")?.id).toBe("plan-2");
  });

  it("starts one run with its root task and graph, and repeats the same request safely", () => {
    enable();
    savePlan("plan-1", 0);
    const first = start(REQUEST);
    expect(first.created).toBe(true);
    expect(first.run).toMatchObject({ id: REQUEST, planRevision: 1, rootTaskId: REQUEST });

    const root = new TaskStore(manager.getDatabase()).findById(REQUEST);
    expect(root).toMatchObject({
      status: "pending",
      workspaceId: "ws-1",
      agentConfig: { workspaceProjectRun: { projectId: "project-1", runId: REQUEST } },
    });
    expect(root?.parentTaskId).toBeUndefined();

    const graph = new OrchestrationGraphStore(manager.getDatabase()).findSnapshotByRunId(REQUEST)!;
    expect(graph.run).toMatchObject({
      kind: "workspace_project",
      maxParallel: 2,
      rootTaskId: REQUEST,
    });
    expect(graph.nodes.map((node) => [node.id, node.dispatchTarget, node.parentTaskId])).toEqual([
      [`${REQUEST}:brief`, "local_role", undefined],
      [`${REQUEST}:qa`, "local_role", undefined],
      [`${REQUEST}:announce`, "local_role", undefined],
    ]);
    expect(graph.edges.map((edge) => [edge.fromNodeId, edge.toNodeId])).toEqual([
      [`${REQUEST}:brief`, `${REQUEST}:announce`],
    ]);

    expect(start(REQUEST)).toMatchObject({ created: false, run: { id: REQUEST } });
    const runs = manager
      .getDatabase()
      .prepare("SELECT COUNT(*) AS n FROM orchestration_graph_runs")
      .get() as { n: number };
    expect(runs.n).toBe(1);
  });

  it("drops a run when its record in the task list is deleted", () => {
    enable();
    savePlan("plan-1", 0);
    start(REQUEST);
    new TaskStore(manager.getDatabase()).delete(REQUEST);
    expect(store.findRun(REQUEST)).toBeUndefined();
    expect(store.latestRun("project-1")).toBeUndefined();
    expect(store.overviewRecords("project-1")?.run).toBeUndefined();
    // The project can start again.
    expect(start(OTHER_REQUEST).created).toBe(true);
  });

  it("refuses a second run while one is going, a stale plan, and a reused request", () => {
    enable();
    savePlan("plan-1", 0);
    start(REQUEST);
    expect(() => start(OTHER_REQUEST)).toThrow("This project already has work running.");

    savePlan("plan-2", 1);
    expect(() => start(REQUEST, "plan-2")).toThrow(
      "This request was already used for different work.",
    );

    manager
      .getDatabase()
      .prepare("UPDATE orchestration_graph_runs SET status = 'cancelled' WHERE id = ?")
      .run(REQUEST);
    expect(() => start(OTHER_REQUEST, "plan-1")).toThrow("The plan changed since you reviewed it.");
    expect(start(OTHER_REQUEST, "plan-2")).toMatchObject({
      created: true,
      run: { planRevision: 2 },
    });
    expect(store.latestRun("project-1")?.id).toBe(OTHER_REQUEST);
  });

  it("writes nothing when part of the start fails", () => {
    enable();
    savePlan("plan-1", 0);
    const project = store.findById("project-1")!;
    const plan = store.findPlan("plan-1")!;
    const graph = buildWorkspaceProjectGraph(project, plan, REQUEST);
    expect(() =>
      store.startRun({
        projectId: project.id,
        planId: plan.id,
        requestId: REQUEST,
        rootTask: buildWorkspaceProjectRootTask(project, plan, REQUEST),
        // An edge to a node that does not exist fails the graph insert after the root task.
        graph: {
          ...graph,
          edges: [{ fromNodeId: `${REQUEST}:missing`, toNodeId: `${REQUEST}:qa` }],
        },
        at: NOW,
      }),
    ).toThrow();
    expect(new TaskStore(manager.getDatabase()).findById(REQUEST)).toBeUndefined();
    expect(store.findRun(REQUEST)).toBeUndefined();
  });

  it("reads the overview records for the latest run", () => {
    enable();
    savePlan("plan-1", 0);
    expect(store.overviewRecords("project-1")).toMatchObject({ nodes: [], tasks: [] });
    start(REQUEST);
    const records = store.overviewRecords("project-1")!;
    expect(records.run?.id).toBe(REQUEST);
    expect(records.runPlan?.id).toBe("plan-1");
    expect(records.graphRun).toEqual({ id: REQUEST, status: "running" });
    expect(records.nodes.map((node) => node.key)).toEqual(["brief", "qa", "announce"]);
    expect(store.overviewRecords("missing")).toBeUndefined();
  });

  it("reads the nodes of earlier runs that list files, newest run first", () => {
    enable();
    savePlan("plan-1", 0);
    const db = manager.getDatabase();
    const listFiles = (nodeId: string, files: unknown) =>
      db
        .prepare(
          "UPDATE orchestration_graph_nodes SET metadata = json_set(metadata, '$.deliverables', json(?)), task_id = ? WHERE id = ?",
        )
        .run(JSON.stringify(files), `task-${nodeId}`, nodeId);
    const stop = (runId: string) =>
      db
        .prepare("UPDATE orchestration_graph_runs SET status = 'cancelled' WHERE id = ?")
        .run(runId);
    const THIRD_REQUEST = "33333333-3333-4333-8333-333333333333";

    start(REQUEST);
    listFiles(`${REQUEST}:brief`, [{ path: "brief.md", sha256: "aaa" }]);
    db.prepare("UPDATE orchestration_graph_nodes SET metadata = ? WHERE id = ?").run(
      '{"deliverables": [',
      `${REQUEST}:qa`,
    );
    stop(REQUEST);
    start(OTHER_REQUEST);
    listFiles(`${OTHER_REQUEST}:qa`, [{ path: "qa.md", sha256: "bbb" }]);
    stop(OTHER_REQUEST);
    start(THIRD_REQUEST);
    listFiles(`${THIRD_REQUEST}:announce`, [{ path: "announce.md", sha256: "ccc" }]);

    const records = store.overviewRecords("project-1")!;
    expect(records.run?.id).toBe(THIRD_REQUEST);
    expect(
      records.earlierNodes?.map((node) => [
        node.key,
        node.title,
        node.taskId,
        node.metadata?.deliverables,
      ]),
    ).toEqual([
      ["qa", "Task qa", `task-${OTHER_REQUEST}:qa`, [{ path: "qa.md", sha256: "bbb" }]],
      ["brief", "Task brief", `task-${REQUEST}:brief`, [{ path: "brief.md", sha256: "aaa" }]],
    ]);
  });
});
