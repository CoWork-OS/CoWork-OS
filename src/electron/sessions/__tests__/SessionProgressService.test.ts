import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApprovalStore,
  ArtifactStore,
  InputRequestStore,
  TaskEventRepository,
  TaskStore,
} from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { SessionProgressService } from "../SessionProgressService";

const nativeSqliteAvailable = (() => {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch {
    return false;
  }
})();

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("SessionProgressService", () => {
  let tempDir: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let db: Database.Database;
  let taskRepo: TaskStore;
  let eventRepo: TaskEventRepository;
  let service: SessionProgressService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-session-progress-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tempDir;
    manager = new DatabaseManager();
    db = manager.getDatabase();
    taskRepo = new TaskStore(db);
    eventRepo = new TaskEventRepository(db);
    service = new SessionProgressService(db);
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, permissions)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("workspace-1", "Workspace", path.join(tempDir, "workspace"), Date.now(), "{}");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function createTask(title: string, workspaceId = "workspace-1") {
    return taskRepo.create({
      title,
      prompt: `${title} prompt`,
      status: "executing",
      workspaceId,
      source: "manual",
    });
  }

  function addEvent(taskId: string, id: string, type: string, payload: Record<string, unknown>) {
    return eventRepo.create({
      id,
      taskId,
      timestamp: Date.now(),
      type: type as never,
      payload,
      schemaVersion: 2,
      eventId: id,
      seq: Number(id.replace(/\D/g, "")) || undefined,
    });
  }

  it("uses the newest visible headline and retains the actual tail event ID", () => {
    const task = createTask("Research");
    addEvent(task.id, "event-1", "assistant_message", { message: "First" });
    addEvent(task.id, "event-2", "assistant_message", { message: "Second  reply" });
    addEvent(task.id, "event-3", "assistant_message", { message: "Private", internal: true });
    addEvent(task.id, "event-4", "log", { message: "Diagnostic" });
    expect(service.rebuild(task.id)).toMatchObject({
      headline: "Second reply",
      lastEventId: "event-4",
    });
  });

  it("reads a bounded suffix only when both the plan and headline are recoverable", () => {
    const task = createTask("Research");
    const append = (seq: number, legacyType: string, payload: Record<string, unknown>) =>
      eventRepo.create({
        id: "e" + seq,
        taskId: task.id,
        timestamp: seq,
        seq,
        type: "timeline_step_updated",
        legacyType: legacyType as never,
        payload,
      });
    const plan = (id: string) => ({ plan: { steps: [{ id, description: id }] } });
    append(1, "plan_created", plan("old"));
    append(2, "assistant_message", { message: "Previous headline" });
    for (let seq = 3; seq < 140; seq++) append(seq, "log", {});
    append(140, "plan_revised", plan("current"));
    const fullRead = vi.spyOn(TaskEventRepository.prototype, "findByTaskId");
    expect(service.rebuild(task.id)).toMatchObject({
      headline: "Previous headline",
      currentStep: { id: "current" },
      totalSteps: 1,
    });
    expect(fullRead).toHaveBeenCalledTimes(1);
    append(141, "step_started", { step: { id: "current", description: "current" } });
    append(142, "log", { message: "internal" });
    fullRead.mockClear();
    expect(service.rebuild(task.id)).toMatchObject({
      headline: "Working on current",
      currentStep: { id: "current", status: "in_progress" },
      totalSteps: 1,
      lastEventId: "e142",
    });
    expect(fullRead).not.toHaveBeenCalled();
  });

  it("persists plan progress, waiting state, and the latest artifact", () => {
    const task = createTask("Prepare launch brief");
    addEvent(task.id, "event-1", "plan_created", {
      plan: {
        steps: [
          { id: "research", description: "Research the launch", status: "pending" },
          { id: "brief", description: "Write the brief", status: "pending" },
        ],
      },
    });
    addEvent(task.id, "event-2", "step_started", {
      step: { id: "research", description: "Research the launch" },
    });

    const artifactRepo = new ArtifactStore(db);
    artifactRepo.create({
      taskId: task.id,
      path: path.join(tempDir, "launch-brief.md"),
      mimeType: "text/markdown",
      sha256: "a".repeat(64),
      size: 120,
      createdAt: Date.now(),
    });
    const approval = new ApprovalStore(db).create({
      taskId: task.id,
      type: "network_access",
      description: "Allow the research request",
      details: { host: "example.test" },
      status: "pending",
      requestedAt: Date.now(),
    });

    const state = service.rebuild(task.id)!;
    expect(state).toMatchObject({
      taskId: task.id,
      phase: "waiting",
      headline: "Allow the research request",
      currentStep: { id: "research", status: "in_progress" },
      completedSteps: 0,
      totalSteps: 2,
      waiting: { kind: "approval", requestId: approval.id },
      latestArtifact: { path: path.join(tempDir, "launch-brief.md") },
      pendingApprovals: [{ id: approval.id, type: "network_access" }],
    });

    const restored = new SessionProgressService(db).get(task.id)!;
    expect(restored).toEqual(state);
  });

  it("keeps diagnostic logs out of the headline", () => {
    const task = createTask("Build a status page");
    addEvent(task.id, "event-1", "step_started", {
      step: { id: "build", description: "Build the page" },
    });
    addEvent(task.id, "event-2", "log", { message: "[skill-routing] plan.create.start" });

    expect(service.rebuild(task.id)?.headline).toBe("Working on Build the page");
  });

  it("heads a failed follow-up with the reply the person saw, not the raw error", () => {
    const task = createTask("Long chat");
    addEvent(task.id, "event-1", "timeline_error", {
      legacyType: "follow_up_failed",
      message: "Context capacity recovery exhausted after 1 recovery attempt.",
      error: "Context capacity recovery exhausted after 1 recovery attempt.",
      userMessage: "This conversation no longer fits in the model's context window.",
    });

    expect(service.rebuild(task.id)?.headline).toBe(
      "This conversation no longer fits in the model's context window.",
    );
  });

  it("restores pending structured input and searches only the requested workspace", () => {
    const task = createTask("Quarterly planning");
    new InputRequestStore(db).create({
      taskId: task.id,
      questions: [
        {
          header: "Priority",
          id: "priority",
          question: "Which priority should lead?",
          options: [{ label: "Revenue", description: "Focus on revenue." }],
        },
      ],
      requestedAt: Date.now(),
    });

    const state = service.get(task.id)!;
    expect(state.waiting).toMatchObject({ kind: "input", reason: "Which priority should lead?" });
    expect(state.pendingInputRequests).toHaveLength(1);

    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, permissions)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("workspace-2", "Other", path.join(tempDir, "other"), Date.now(), "{}");
    createTask("Quarterly planning for another team", "workspace-2");

    const results = service.search("Quarterly planning", { workspaceId: "workspace-1" });
    expect(results).toHaveLength(1);
    expect(results[0].task.id).toBe(task.id);
    expect(results[0].progress.pendingInputRequests[0]?.id).toBe(state.pendingInputRequests[0]?.id);
  });

  it("shows a fork waiting for its first message as ready, not queued", () => {
    const source = createTask("Plan the launch");
    taskRepo.update(source.id, { status: "completed" });
    const fork = createTask("Plan the launch (fork)");
    taskRepo.update(fork.id, { status: "pending" });
    // Copied history ends mid-run in the source session.
    addEvent(fork.id, "event-4", "step_started", {
      step: { id: "deliver", description: "DELIVER" },
    });

    // Stored before the task became a fork: a plain pending task is queued.
    expect(service.get(fork.id)?.phase).toBe("queued");

    taskRepo.update(fork.id, { branchFromTaskId: source.id });
    const state = service.get(fork.id)!;
    expect(state.phase).toBe("ready");
    expect(state.headline).toBe("Ready for your next message");

    taskRepo.update(fork.id, { status: "executing" });
    expect(service.get(fork.id)?.phase).toBe("executing");
  });

  it("shows a pause that asked the user something as waiting for an answer, not resumable", () => {
    const task = createTask("Summarize the attached files");
    taskRepo.update(task.id, { status: "paused" });
    // Stored before the pause recorded its reason: a plain pause is resumable.
    expect(service.get(task.id)?.waiting).toMatchObject({ kind: "paused" });

    taskRepo.update(task.id, {
      terminalStatus: "needs_user_action",
      awaitingUserInputReasonCode: "skill_parameters",
    });
    const state = service.get(task.id)!;
    expect(state.phase).toBe("waiting");
    expect(state.waiting).toEqual({
      kind: "input",
      reason: "It needs a few details from you before it can go on.",
    });
    expect(state.headline).toBe("It needs a few details from you before it can go on.");

    taskRepo.update(task.id, { awaitingUserInputReasonCode: "workspace_required" });
    expect(service.rebuild(task.id)?.waiting?.reason).toBe(
      "It's waiting for your input before it can go on.",
    );
  });

  it("marks interrupted sessions stale and exposes a safe resume checkpoint", () => {
    const task = createTask("Recover interrupted work");
    addEvent(task.id, "event-3", "conversation_snapshot", { summary: "checkpoint" });
    taskRepo.update(task.id, { status: "interrupted" });

    const state = service.rebuild(task.id)!;
    expect(state.phase).toBe("stale");
    expect(state.connectionState).toBe("stale");
    expect(state.waiting).toMatchObject({ kind: "reconnect" });
    expect(state.resumeFromEventId).toBe("event-3");
  });
});
