import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace, Task } from "../../../shared/types";
import type { ProjectRevision } from "../../../shared/project-delivery";
import { DatabaseManager } from "../../database/schema";
import { TaskStore, TaskEventRepository } from "../../database/repositories";
import { ToolAttemptStore } from "../../database/tool-attempt-sql";
import { WorkspaceProjectRepository } from "../../database/repository-facades";
import {
  OrchestrationGraphEngine,
  type OrchestrationGraphEngineDeps,
} from "../../agent/orchestration/OrchestrationGraphEngine";
import { AgentDaemon } from "../../agent/daemon";
import { buildCompletionContract } from "../../agent/executor-completion-utils";
import { normalizeTaskEventToTimelineV2 } from "../../../shared/timeline-v2";
import { sanitizeTimelineEventForStorage } from "../../agent/timeline-payload-sanitizer";
import { WorkspaceProjectService } from "../WorkspaceProjectService";
import { captureProjectFileWrite, connectorReceipt, verifyProjectFile } from "../project-delivery";

vi.mock("../../utils/safe-storage", () => ({
  getSafeStorage: () => ({
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  }),
}));

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const brief = "# Brief\nEdited Friday";
const plan = [
  {
    key: "brief",
    title: "Write brief",
    instructions: "Write a Markdown brief.",
    output: "Launch brief",
    delivery: { version: 1, kind: "file", path: "brief.md", contains: "# Brief" } as const,
    check: "Check dates.",
    dependsOn: [],
  },
  {
    key: "review",
    title: "Review brief",
    instructions: "Check the dates.",
    output: "Report",
    check: "Review dates.",
    delivery: { version: 1, kind: "file", path: "review.md" } as const,
    dependsOn: ["brief"],
  },
];

describe("Workspace project delivery against a real workspace and SQLite profile", () => {
  let profile: string;
  let previousProfile: string | undefined;
  let manager: DatabaseManager;
  let taskStore: TaskStore;
  let eventStore: TaskEventRepository;
  let repo: WorkspaceProjectRepository;
  let service: WorkspaceProjectService;
  let engine: OrchestrationGraphEngine;
  let workspace: Workspace;
  let projectId: string;
  let planId: string;
  let runId: string;
  let started: Task[];
  let stopBeforeQueue: boolean;
  let notifyQueue: ((task: Task) => Promise<void>) | undefined;
  const connect = () => {
    manager = new DatabaseManager();
    const db = manager.getDatabase();
    taskStore = new TaskStore(db);
    eventStore = new TaskEventRepository(db);
    repo = new WorkspaceProjectRepository(db);
    const deps: OrchestrationGraphEngineDeps = {
      createChildTask: vi.fn(async () => {
        throw new Error("Unexpected child dispatch");
      }),
      createRootTask: async ({ title, prompt, workspaceId, agentConfig, graphAdmission }) => {
        const input = { title, prompt, workspaceId, agentConfig };
        // Exercise the real durable boundary before startTask can notify the in-memory queue.
        const task = stopBeforeQueue
          ? Object.assign(Object.create(AgentDaemon.prototype), {
              taskRepo: taskStore,
              prepareTaskCreation: () => ({ input }),
              ensureTaskSessionProjections: vi.fn(),
            }).createTaskRecord({ ...input, graphAdmission }).task
          : taskStore.create({ ...input, status: "executing" }, graphAdmission);
        started.push(task);
        await notifyQueue?.(task);
        return task;
      },
      checkProjectFile: async (task, spec) =>
        verifyProjectFile(
          task,
          workspace,
          spec,
          [],
          eventStore.findByTaskIdAndTypes(task.id, ["file_created", "file_modified"]),
        ),
      getProjectReceipt: async (task, source) =>
        connectorReceipt(
          task,
          source,
          eventStore.findByTaskIdAndTypes(task.id, ["tool_receipt_recorded"]),
        ),
      getTaskById: async (taskId) => taskStore.findById(taskId),
      cancelTask: async (taskId) => taskStore.update(taskId, { status: "cancelled" }),
      getActiveAgentRoles: () => [],
      remoteAcpAdmission: { evaluate: vi.fn(), requestApproval: vi.fn() },
    };
    engine = new OrchestrationGraphEngine(db, deps);
    service = new WorkspaceProjectService(repo, {
      getEffectiveWorkspaceForTask: () => workspace,
      adoptWorkspaceProjectRun: async (id) => {
        await engine.tickRun(id);
      },
      cancelTask: deps.cancelTask,
    });
  };
  const restart = () => {
    manager.close();
    connect();
  };

  beforeEach(async () => {
    previousProfile = process.env.COWORK_USER_DATA_DIR;
    profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-project-review-"));
    process.env.COWORK_USER_DATA_DIR = profile;
    started = [];
    stopBeforeQueue = false;
    notifyQueue = undefined;
    workspace = {
      id: randomUUID(),
      name: "Project",
      path: path.join(profile, "workspace"),
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    };
    fs.mkdirSync(workspace.path);
    connect();
    manager
      .getDatabase()
      .prepare("INSERT INTO workspaces (id,name,path,created_at,permissions) VALUES (?,?,?,?,?)")
      .run(
        workspace.id,
        workspace.name,
        workspace.path,
        workspace.createdAt,
        JSON.stringify(workspace.permissions),
      );
    projectId = (
      await service.enable({ workspaceId: workspace.id, name: "Project", goal: "Launch" })
    ).project.id;
    planId = (await service.savePlan({ projectId, baseRevision: 0, tasks: plan })).id;
    runId = randomUUID();
  });

  afterEach(() => {
    manager?.close();
    if (previousProfile === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousProfile;
    fs.rmSync(profile, { recursive: true, force: true });
  });

  const start = () => service.start({ projectId, planId, requestId: runId });
  const write = (task: Task, file: string, text: string) => {
    fs.writeFileSync(path.join(workspace.path, file), text);
    const payload = { path: file };
    captureProjectFileWrite(
      workspace,
      task.agentConfig!.workspaceProjectTask!.filePath!,
      "file_created",
      payload,
      task.runId ?? task.id,
    );
    eventStore.create(
      sanitizeTimelineEventForStorage(
        normalizeTaskEventToTimelineV2({
          taskId: task.id,
          type: "file_created",
          timestamp: Date.now(),
          eventId: randomUUID(),
          seq: 1,
          payload,
        }),
      ),
    );
  };
  const complete = (task: Task) =>
    taskStore.update(task.id, {
      status: "completed",
      terminalStatus: "ok",
      completedAt: Date.now(),
      resultSummary: "I wrote brief.md.",
    });
  const projectPendingRoot = async () => {
    const root = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: taskStore,
      nextEventSeq: () => 1,
      logEventWithinTaskRowReadScope: vi.fn(),
    });
    const snapshot = await engine.getRepository().findSnapshotByRunId(runId);
    root.projectWorkspaceProjectRun(snapshot);
    root.projectWorkspaceProjectRun(snapshot);
    return root.logEventWithinTaskRowReadScope;
  };
  const successfulRun = async () => {
    await start();
    expect(started).toHaveLength(1);
    write(started[0], "brief.md", brief);
    complete(started[0]);
    restart();
    await engine.resumeRunningRuns();
    expect(started).toHaveLength(2);
    expect(started[1].prompt).toContain(digest(brief));
    write(started[1], "review.md", "Dates are correct.");
    complete(started[1]);
    await engine.tickRun(runId);
    const overview = await service.overview(projectId);
    expect(overview.phase).toBe("ready_for_review");
    const thisRun = overview.deliverables.filter((entry) => entry.runId === runId);
    expect(thisRun).toHaveLength(2);
    const file = thisRun.find((entry) => entry.taskKey === "brief")!;
    expect(file.sha256).toBe(digest(brief));
    const revision: ProjectRevision = {
      projectId,
      runId: file.runId!,
      taskKey: file.taskKey,
      taskId: file.taskId!,
      artifactId: file.artifactId!,
      path: file.path,
      sha256: file.sha256,
    };
    return revision;
  };

  it.each([
    ["Respond in chat with the launch date.", false],
    ["Review the schedule and verify the launch date.", true],
    ["Read the schedule and verify the launch date.", true],
  ] as const)(
    "keeps reviewer guidance separate from the task contract for %s",
    async (instructions, verify) => {
      const check = "Review and verify the date against the attached meeting notes.";
      const title = "Reply in chat";
      planId = (
        await service.savePlan({
          projectId,
          baseRevision: 1,
          goal: "Write launch.pdf. Review the final report.",
          tasks: [
            {
              key: "text",
              title,
              instructions,
              output: "The launch date",
              check,
              delivery: { version: 1, kind: "text", contains: "Friday" },
              dependsOn: [],
            },
          ],
        })
      ).id;
      await start();
      expect((await service.overview(projectId)).tasks[0].check).toBe(check);
      expect(started[0].prompt).toContain("launch.pdf");
      expect(started[0].prompt).not.toContain(check);
      const daemon = Object.create(AgentDaemon.prototype);
      const routed = daemon.deriveTaskStrategy(started[0]);
      expect(routed.prompt).toContain("launch.pdf");
      if (!verify) expect(routed.agentConfig.taskDomain).not.toBe("writing");
      const contract = buildCompletionContract({
        taskTitle: title,
        taskPrompt: started[0].prompt,
        requiresDirectAnswer: true,
        requiresDecisionSignal: false,
        isWatchSkipRecommendationTask: false,
      });
      expect(contract.requiresArtifactEvidence).toBe(false);
      expect(contract.requiresVerificationEvidence).toBe(verify);
    },
  );

  it("waits for interrupted workers to resume before testing their result or admitting a successor", async () => {
    await start();
    const [worker] = started;
    taskStore.update(worker.id, { status: "interrupted", terminalStatus: "resume_available" });
    restart();
    await engine.resumeRunningRuns();
    await engine.tickRun(runId);
    expect(started).toHaveLength(1);
    const waiting = await service.overview(projectId);
    expect(waiting.tasks[0].taskId).toBe(worker.id);
    expect(waiting.tasks[1].state).toBe("waiting");
    taskStore.update(worker.id, { status: "executing" });
    write(worker, "brief.md", brief);
    complete(worker);
    await engine.tickRun(runId);
    expect(started).toHaveLength(2);
    expect(started[1].prompt).toContain(digest(brief));
  });

  it("uses a verified receipt and text answer after restart without requiring unrelated files", async () => {
    const source = "mcp:Jira:jira.create_issue";
    planId = (
      await service.savePlan({
        projectId,
        baseRevision: 1,
        tasks: [
          { ...plan[0], delivery: { version: 1, kind: "external_receipt", source } },
          { ...plan[1], delivery: { version: 1, kind: "text", contains: "OPS-1" } },
        ],
      })
    ).id;
    await start();
    const first = started[0];
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: taskStore,
      workSessionContractService: { recordEvidence: vi.fn() },
      logEvent: (taskId: string, type: string, payload: unknown) =>
        eventStore.create(
          sanitizeTimelineEventForStorage(
            normalizeTaskEventToTimelineV2({
              taskId,
              type,
              payload,
              timestamp: Date.now(),
              eventId: randomUUID(),
              seq: 1,
            }),
          ),
        ),
    });
    daemon.recordToolReceipt(first.id, {
      tool: "jira.create_issue",
      serverName: "Jira",
      runId: first.runId,
      attemptId: "attempt",
      operationId: "operation",
      receipt: {
        status: "verified",
        checkedAt: Date.now(),
        summary: "Saved OPS-1",
        evidence: [{ source: "Jira", claim: "Saved OPS-1" }],
      },
    });
    complete(first);
    restart();
    await engine.resumeRunningRuns();
    expect(started).toHaveLength(2);
    taskStore.update(started[1].id, {
      status: "completed",
      terminalStatus: "ok",
      completedAt: Date.now(),
      resultSummary: "OPS-1",
    });
    restart();
    await engine.resumeRunningRuns();
    const overview = await service.overview(projectId);
    expect(overview.phase).toBe("ready_for_review");
    expect(overview.tasks[0].receiptId).toBeTruthy();
    expect(overview.tasks[1].text).toBe("OPS-1");
    expect(overview.deliverables).toEqual([]);
    // Neither an edited answer nor its old digest may certify a pending root projection.
    taskStore.update(started[1].id, { resultSummary: "OPS-1 amended after verification" });
    expect((await service.overview(projectId)).phase).toBe("blocked");
    await projectPendingRoot();
    expect(taskStore.findById(runId)?.status).toBe("failed");
  });

  it.each(["missing", "unrelated", "stale", "invalid", "empty", "symlink", "wrong text"])(
    "blocks %s outputs and their dependents after restart",
    async (failure) => {
      await start();
      const task = started[0];
      const expected = path.join(workspace.path, "brief.md");
      if (failure === "unrelated") {
        fs.writeFileSync(expected, brief);
        write(task, "notes.md", brief);
      }
      if (failure === "stale") {
        write(task, "brief.md", brief);
        fs.writeFileSync(expected, brief + " altered");
      }
      if (failure === "invalid") write(task, "brief.md", brief + "\0");
      if (failure === "empty") write(task, "brief.md", " ");
      if (failure === "wrong text") write(task, "brief.md", "Wrong heading.");
      if (failure === "symlink") {
        fs.writeFileSync(path.join(profile, "outside.md"), brief);
        fs.symlinkSync(path.join(profile, "outside.md"), expected);
      }
      complete(task);
      restart();
      await engine.resumeRunningRuns();
      const result = await service.overview(projectId);
      expect(result.phase).toBe("blocked");
      expect(result.tasks.map((entry) => entry.state)).toEqual(["blocked", "blocked"]);
      expect(result.deliverables).toHaveLength(0);
      expect(started).toHaveLength(1);
      const notifications = await engine.getRepository().listNodeNotifications(runId);
      expect(notifications.map(({ status }) => status)).toEqual(["blocked", "blocked"]);
      expect(await projectPendingRoot()).toHaveBeenCalledTimes(1);
      expect(taskStore.findById(runId)?.status).toBe("failed");
    },
  );

  const wakeWorker = async (task: Task, uncertain = false) => {
    const execute = vi.fn(async () => taskStore.update(task.id, { status: "executing" }));
    const failed = vi.fn((id: string, error: string) => {
      taskStore.update(id, { status: "failed", terminalStatus: "failed", error });
      return true;
    });
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: taskStore,
      orchestrationGraphEngine: engine,
      getDatabase: () => manager.getDatabase(),
      attemptStore: new ToolAttemptStore(manager.getDatabase()),
      findUnverifiedToolAttempts: () => (uncertain ? [{ status: "unknown" }] : []),
      failTask: failed,
      finishQueueSlot: vi.fn(),
      finishQueueSlotIfTracked: vi.fn(),
      pendingContinuationTaskIds: new Set<string>(),
      shouldStartAsQueuedContinuation: () => true,
      // Stop at the first possible dispatch. No model or network call is made.
      startQueuedContinuation: execute,
    });
    await daemon.startTaskImmediate(task);
    return { execute, failed };
  };

  it("can start the original worker before the graph receives its queue acknowledgement", async () => {
    stopBeforeQueue = true;
    const callbacks: boolean[] = [];
    notifyQueue = async (task) => {
      const { execute } = await wakeWorker(task);
      callbacks.push(execute.mock.calls.length === 1);
    };
    await start();
    expect(callbacks).toEqual([true]);
    expect(taskStore.findById(started[0].id)?.status).toBe("executing");
    write(started[0], "brief.md", brief);
    complete(started[0]);
    await engine.resumeRunningRuns();
    expect(callbacks).toEqual([true, true]);
    expect(taskStore.findById(started[1].id)?.status).toBe("executing");
  });

  it("recovers a linked project worker once if the host exits before queue notification", async () => {
    stopBeforeQueue = true;
    await start();
    expect(started).toHaveLength(1);
    expect(started[0].status).toBe("queued");
    restart();
    await engine.resumeRunningRuns();
    const queued = taskStore.findByStatus("queued");
    expect(queued.map((task) => task.id)).toEqual([started[0].id]);
    const { execute } = await wakeWorker(queued[0]);
    expect(execute).toHaveBeenCalledOnce();
    restart();
    await engine.resumeRunningRuns();
    expect(taskStore.findByStatus("queued")).toEqual([]);
    expect(started).toHaveLength(1);
    expect((await wakeWorker(queued[0])).execute).not.toHaveBeenCalled();
    complete(started[0]);
    await engine.resumeRunningRuns();
    expect((await service.overview(projectId)).phase).toBe("blocked");
    expect(started).toHaveLength(1);
  });

  it.each(["changed", "cancelled", "membership", "unknown", "permission", "stale claim"] as const)(
    "rechecks the linked queue entry at restart if %s",
    async (issue) => {
      await start();
      write(started[0], "brief.md", brief);
      complete(started[0]);
      stopBeforeQueue = true;
      await engine.tickRun(runId);
      expect(started[1].status).toBe("queued");
      restart();
      if (issue === "changed")
        fs.writeFileSync(path.join(workspace.path, "brief.md"), "# Brief replaced");
      if (issue === "cancelled") await engine.cancelRunForRootTask(runId);
      if (issue === "membership")
        taskStore.update(started[1].id, {
          agentConfig: { workspaceProjectTask: { projectId: "foreign", runId, key: "review" } },
        });
      if (issue === "permission") workspace.permissions.read = false;
      if (issue === "stale claim")
        manager
          .getDatabase()
          .prepare(
            "UPDATE orchestration_graph_nodes SET metadata=json_set(metadata,'$.dispatchClaim.phase','unknown') WHERE task_id=?",
          )
          .run(started[1].id);
      const current = taskStore.findById(started[1].id)!;
      const { execute } = await wakeWorker(current, issue === "unknown");
      expect(execute).not.toHaveBeenCalled();
      restart();
      await engine.resumeRunningRuns();
      expect(started).toHaveLength(2);
      expect(taskStore.findByStatus("queued")).toEqual([]);
      expect((await service.overview(projectId)).phase).not.toBe("ready_for_review");
    },
  );

  it("blocks an old linked pending worker after restart without submitting a duplicate", async () => {
    await start();
    taskStore.update(started[0].id, { status: "pending" });
    for (let pass = 0; pass < 2; pass++) {
      restart();
      await engine.resumeRunningRuns();
      const graph = await engine.getRepository().findSnapshotByRunId(runId);
      expect(graph?.nodes.find((node) => node.key === "brief")?.status).toBe("blocked");
      expect(graph?.run.status).toBe("failed");
      expect(started).toHaveLength(1);
      expect(taskStore.findByStatus("queued")).toEqual([]);
    }
  });

  it("recovers a committed graph before root publication and never replays completion or writes", async () => {
    const revision = await successfulRun();
    const original = await service.preview(revision);
    expect(taskStore.findById(runId)?.status).toBe("pending");
    restart();
    await engine.resumeRunningRuns();
    await expect(
      service.accept({
        ...revision,
        reviewId: original.content!.reviewId,
        reviewedSha256: revision.sha256,
      }),
    ).rejects.toThrow("review it before accepting");
    expect(await projectPendingRoot()).toHaveBeenCalledTimes(1);
    restart();
    await engine.resumeRunningRuns();
    expect(await projectPendingRoot()).not.toHaveBeenCalled();
    expect(taskStore.findById(runId)).toMatchObject({ status: "completed", terminalStatus: "ok" });
    expect(eventStore.findByTaskIdAndTypes(runId, ["task_status"])).toHaveLength(1);
    expect(started).toHaveLength(2);
    expect(
      manager
        .getDatabase()
        .prepare(`SELECT node_id, COUNT(*) n FROM orchestration_graph_node_events
      WHERE run_id=? AND event_type='orchestration_node_completed' GROUP BY node_id ORDER BY node_id`)
        .all(runId),
    ).toEqual([
      { node_id: runId + ":brief", n: 1 },
      { node_id: runId + ":review", n: 1 },
    ]);
    expect(await engine.getRepository().listNodeNotifications(runId)).toEqual([
      expect.objectContaining({ status: "completed" }),
      expect.objectContaining({ status: "completed" }),
    ]);
  });

  it("preserves acceptance history, rechecks replacement bytes and retains nothing after deleting the run", async () => {
    const revision = await successfulRun();
    const original = await service.preview(revision);
    expect(original).toMatchObject({
      changed: false,
      reviewedSha256: digest(brief),
      history: [],
      check: "Check dates.",
    });
    expect(Buffer.from(original.content!.bytes).toString()).toBe(brief);
    const old = await service.accept({
      ...revision,
      reviewId: original.content!.reviewId,
      reviewedSha256: revision.sha256,
    });
    const second = await service.preview(revision);
    const changed = brief + " morning";
    fs.writeFileSync(path.join(workspace.path, revision.path), changed);
    await expect(
      service.accept({
        ...revision,
        reviewId: second.content!.reviewId,
        reviewedSha256: revision.sha256,
      }),
    ).rejects.toThrow("changed after preview");
    restart();
    const replacement = await service.preview(revision);
    expect(replacement).toMatchObject({
      changed: true,
      reviewedSha256: digest(changed),
      history: [old],
    });
    expect(replacement.content).toBeUndefined();
    await expect(
      service.accept({
        ...revision,
        reviewId: original.content!.reviewId,
        reviewedSha256: digest(changed),
      }),
    ).rejects.toThrow("review it before accepting");
    const fresh = await service.preview({ ...revision, reviewSha256: replacement.reviewedSha256 });
    expect(Buffer.from(fresh.content!.bytes).toString()).toBe(changed);
    const accepted = await service.accept({
      ...revision,
      reviewId: fresh.content!.reviewId,
      reviewedSha256: digest(changed),
    });
    restart();
    expect((await service.preview(revision)).history).toEqual([accepted, old]);
    expect((await service.overview(projectId)).deliverables[0].sha256).toBe(revision.sha256);
    taskStore.delete(runId);
    await expect(service.preview(revision)).rejects.toThrow("unavailable");
    expect(
      manager.getDatabase().prepare("SELECT COUNT(*) AS n FROM workspace_project_reviews").get(),
    ).toEqual({ n: 0 });
  });

  it("preserves the original review across a new run writing the same path and bytes", async () => {
    const revision = await successfulRun();
    const opened = await service.preview(revision);
    const review = await service.accept({
      ...revision,
      reviewId: opened.content!.reviewId,
      reviewedSha256: revision.sha256,
    });
    started = [];
    runId = randomUUID();
    const rerun = await successfulRun();
    restart();
    expect(rerun.runId).not.toBe(revision.runId);
    expect(rerun.sha256).toBe(revision.sha256);
    const files = (await service.overview(projectId)).deliverables.filter(
      (item) => item.path === revision.path,
    );
    expect(files.map((file) => file.runId)).toEqual([rerun.runId, revision.runId]);
    expect((await service.preview(revision)).history).toEqual([review]);
    expect((await service.preview(rerun)).history).toEqual([]);
  });

  it("rejects foreign identities, revoked access, invalid replacements and changed digest selection", async () => {
    const revision = await successfulRun();
    for (const patch of [
      { artifactId: "foreign" },
      { runId: randomUUID() },
      { path: "review.md" },
      { taskKey: "review" },
      { sha256: digest("other") },
      { projectId: randomUUID() },
      { taskId: started[1].id },
    ]) {
      await expect(service.preview({ ...revision, ...patch })).rejects.toThrow("unavailable");
    }
    const original = await service.preview(revision);
    workspace.permissions.read = false;
    await expect(
      service.accept({
        ...revision,
        reviewId: original.content!.reviewId,
        reviewedSha256: revision.sha256,
      }),
    ).rejects.toThrow("access");
    await expect(service.preview(revision)).rejects.toThrow("access");
    workspace.permissions.read = true;
    fs.writeFileSync(path.join(workspace.path, revision.path), "Wrong title");
    const invalid = await service.preview(revision);
    expect(invalid.changed).toBe(true);
    expect(invalid.issue).toContain("required text");
    expect(invalid.content).toBeUndefined();
    fs.writeFileSync(path.join(workspace.path, revision.path), brief + " edited");
    expect(
      (await service.preview({ ...revision, reviewSha256: invalid.reviewedSha256 })).content,
    ).toBeUndefined();
  });

  it("upgrades an old database without authorizing or editing ambiguous saved plans", async () => {
    const db = manager.getDatabase();
    db.exec("DROP TABLE workspace_project_reviews");
    db.prepare("UPDATE workspace_project_plans SET tasks_json=? WHERE id=?").run(
      JSON.stringify(
        plan.map(({ delivery, ...task }) => {
          void delivery;
          return task;
        }),
      ),
      planId,
    );
    restart();
    expect(
      manager.getDatabase().prepare("SELECT COUNT(*) AS n FROM workspace_project_reviews").get(),
    ).toEqual({ n: 0 });
    await expect(start()).rejects.toThrow("choose an output type");
    expect((await service.overview(projectId)).plan!.tasks[0]).not.toHaveProperty("delivery");
    const oldId = planId;
    planId = (await service.savePlan({ projectId, baseRevision: 1, tasks: plan })).id;
    await start();
    expect(started).toHaveLength(1);
    expect((await repo.findPlan(oldId))!.tasks[0]).not.toHaveProperty("delivery");
  });
});
