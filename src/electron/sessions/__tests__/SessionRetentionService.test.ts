import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskEvent, Workspace } from "../../../shared/types";
import { isTerminalTaskStatus } from "../../../shared/task-status";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { SessionRetentionService } from "../SessionRetentionService";
import { QueuedAttachmentStore } from "../../agent/runtime/queued-attachment-store";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const Database = module.default;
      const probe = new Database(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("SessionRetentionService", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;
  let taskRepo: import("../../database/repositories").TaskStore;
  let eventRepo: import("../../database/repositories").TaskEventRepository;
  let metadataRepo: import("../../database/repositories").TaskSessionMetadataStore;
  let workspaceRepo: import("../../database/repositories").WorkspaceStore;
  let service: import("../SessionRetentionService").SessionRetentionService;
  let workspaceId: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-session-retention-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;

    const [{ DatabaseManager }, repositories, sessionRetention] = await Promise.all([
      import("../../database/schema"),
      import("../../database/repositories"),
      import("../SessionRetentionService"),
    ]);

    manager = new DatabaseManager();
    db = manager.getDatabase();
    taskRepo = new repositories.TaskStore(db);
    eventRepo = new repositories.TaskEventRepository(db);
    metadataRepo = new repositories.TaskSessionMetadataStore(db);
    workspaceRepo = new repositories.WorkspaceStore(db);
    service = new sessionRetention.SessionRetentionService(
      taskRepo,
      eventRepo,
      metadataRepo,
      workspaceRepo,
    );
    workspaceId = insertWorkspace();
  });

  afterEach(() => {
    manager?.close();
    if (previousUserDataDir === undefined) {
      delete process.env.COWORK_USER_DATA_DIR;
    } else {
      process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("archives a session without deleting task data and hides it from sidebar queries", () => {
    const task = createTask("completed", "Archived task");

    const result = service.archiveSession(task.id);

    expect(result.taskCount).toBe(1);
    expect(taskRepo.findById(task.id)).toBeDefined();
    expect(taskRepo.findSidebarSummaries(10, 0, { includeArchivedSessions: false })).toEqual([]);
    expect(
      taskRepo.findSidebarSummaries(10, 0, { includeArchivedSessions: true }).map((row) => row.id),
    ).toEqual([task.id]);
  });

  it("loads usage only for the requested page, including every task in each selected session", () => {
    const root = createTask("completed", "Project");
    const followUp = createTask("completed", "Project follow-up");
    const other = createTask("completed", "Other");
    const archived = createTask("completed", "Project archived");
    service.archiveSession(archived.id);
    db.prepare("UPDATE tasks SET session_id = ?, updated_at = ? WHERE id = ?").run(
      root.id,
      Date.now() + 100,
      followUp.id,
    );
    seedLlmUsage(root.id, "openai", "one", 10, 5, 0.1);
    seedLlmUsage(followUp.id, "local", "two", 20, 7, 0.2);
    seedLlmUsage(other.id, "other", "unused", 3, 5, 1);
    const read = vi.spyOn(eventRepo, "findSessionUsageEvents");
    const page = service.listSessions({ limit: 1 });
    expect(page).toHaveLength(1);
    expect(page[0]).toMatchObject({
      id: root.id,
      count: 2,
      totalTokens: 42,
      providers: ["local", "openai"],
      models: ["one", "two"],
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0].slice().sort()).toEqual([root.id, followUp.id].sort());
    read.mockClear();
    expect(service.listSessions({ title: "archived" })).toEqual([]);
    service.archiveInactiveSessions({ olderThanMs: 1, dryRun: true });
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps reading older sessions if the newest page fails usage filters", () => {
    const older = createTask("completed", "Older");
    const recent = createTask("completed", "Recent");
    db.prepare("UPDATE tasks SET updated_at = 1 WHERE id = ?").run(older.id);
    seedLlmUsage(older.id, "openai", "one", 100, 25, 0.2);
    seedLlmUsage(recent.id, "local", "two", 5, 1, 0);
    const page = service.listSessions({
      limit: 1,
      provider: "OPENAI",
      minCost: 0.1,
      minTokens: 10,
    });
    expect(page.map((s) => s.id)).toEqual([older.id]);
  });

  it("reports the saved result of each latest turn separately from its lifecycle", () => {
    const rows = stoppedRunCases.map(({ snapshot, kind, label }) => {
      const task = createTask("completed", label);
      taskRepo.update(task.id, snapshot);
      return { id: task.id, status: snapshot.status, kind, label };
    });
    const sessions = service.listSessions();
    for (const { id, status, kind, label } of rows) {
      expect(sessions.find((session) => session.id === id)).toMatchObject({
        latestStatus: status,
        latestOutcome: { kind, label, successful: kind === "verified" },
      });
    }
  });

  it("archives every session in a workspace, not just a loaded page", () => {
    const tasks = Array.from({ length: 5 }, (_, index) => createTask("completed", `Task ${index}`));
    // Subtasks belong to their parent's session and are not counted separately.
    taskRepo.create({
      title: "Child",
      prompt: "Child",
      status: "completed",
      workspaceId,
      parentTaskId: tasks[0].id,
    });
    const sideChat = taskRepo.create({
      title: "Side chat",
      prompt: "Side chat",
      status: "completed",
      workspaceId,
      source: "side_chat",
    });
    const otherWorkspaceId = workspaceRepo.create("Other", path.join(tmpDir, "other"), {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
    }).id;
    const otherTask = taskRepo.create({
      title: "Other",
      prompt: "Other",
      status: "completed",
      workspaceId: otherWorkspaceId,
    });

    const result = service.archiveWorkspaceSessions(workspaceId, {
      excludeSources: ["managed_agent_panel", "side_chat"],
    });

    expect(result.sessionCount).toBe(5);
    const visibleIds = taskRepo
      .findSidebarSummaries(50, 0, { includeArchivedSessions: false })
      .map((row) => row.id);
    expect(visibleIds).toEqual(expect.arrayContaining([otherTask.id, sideChat.id]));
    for (const task of tasks) expect(visibleIds).not.toContain(task.id);
    expect(taskRepo.findById(tasks[0].id)).toBeDefined();
  });

  it("unarchives a session so the sidebar lists it again", () => {
    const task = createTask("completed", "Restored task");
    service.archiveSession(task.id);

    const result = service.unarchiveSession(task.id);

    expect(result.taskCount).toBe(1);
    expect(result.metadata.archivedAt).toBeUndefined();
    expect(
      taskRepo.findSidebarSummaries(10, 0, { includeArchivedSessions: false }).map((row) => row.id),
    ).toEqual([task.id]);
    expect(taskRepo.findSidebarSummaries(10, 0, { archivedSessionsOnly: true })).toEqual([]);
  });

  it("unarchives every task of a continued session and keeps its name", () => {
    const first = createTask("completed", "First turn");
    taskRepo.update(first.id, { sessionId: "session-continued" });
    const second = createTask("completed", "Second turn");
    taskRepo.update(second.id, { sessionId: "session-continued" });
    service.renameSession("session-continued", "Kept name");
    service.archiveSession("session-continued");

    const result = service.unarchiveSession("session-continued");

    expect(result.taskCount).toBe(2);
    expect(result.metadata).toMatchObject({ sessionId: "session-continued", name: "Kept name" });
    expect(
      taskRepo
        .findSidebarSummaries(10, 0, { includeArchivedSessions: false })
        .map((row) => row.id)
        .sort(),
    ).toEqual([first.id, second.id].sort());
  });

  it("refuses to unarchive a session that does not exist", () => {
    expect(() => service.unarchiveSession("missing-session")).toThrow(
      "Session not found: missing-session",
    );
  });

  it("lists only top-level tasks of archived sessions, most recently archived first", () => {
    const older = createTask("completed", "Archived first");
    const newer = createTask("completed", "Archived second");
    const visible = createTask("completed", "Still visible");
    const child = taskRepo.create({
      title: "Child",
      prompt: "Child",
      status: "completed",
      workspaceId,
      parentTaskId: newer.id,
    });
    metadataRepo.archive(older.id, 1_000);
    metadataRepo.archive(newer.id, 2_000);

    const archived = taskRepo.findSidebarSummaries(10, 0, {
      archivedSessionsOnly: true,
      prioritizeSidebar: true,
    });

    expect(archived.map((row) => row.id)).toEqual([newer.id, older.id]);
    expect(archived.map((row) => row.sessionArchivedAt)).toEqual([2_000, 1_000]);
    expect(archived.every((row) => row.sessionArchived === true)).toBe(true);
    expect(archived.map((row) => row.id)).not.toContain(visible.id);
    expect(archived.map((row) => row.id)).not.toContain(child.id);
  });

  it("preserves metadata, de-duplicates ids and rolls back an incomplete archive", () => {
    const before = metadataRepo.rename("named", "Weekly report");
    expect(metadataRepo.archiveMany(["named", " named ", "", "new"], 1234.5)).toBe(2);
    expect(metadataRepo.findBySessionId("named")).toMatchObject({
      name: before.name,
      createdAt: before.createdAt,
      archivedAt: 1234,
    });
    expect(metadataRepo.findBySessionId("new")?.archivedAt).toBe(1234);
    db.exec(`CREATE TEMP TRIGGER ignore_archive BEFORE INSERT ON task_session_metadata
      WHEN NEW.session_id = 'skip' BEGIN SELECT RAISE(IGNORE); END`);
    expect(() => metadataRepo.archiveMany(["named", "another", "skip"], 9999)).toThrow();
    expect(metadataRepo.findBySessionId("named")?.archivedAt).toBe(1234);
    expect(metadataRepo.findBySessionId("another")).toBeUndefined();
  });

  it("archives nothing for a workspace without unarchived sessions", () => {
    const task = createTask("completed", "Already archived");
    service.archiveSession(task.id);

    expect(service.archiveWorkspaceSessions(workspaceId)).toEqual({
      sessionCount: 0,
      skippedRunning: 0,
    });
  });

  it("refuses to archive a session that is still running", () => {
    const running = createTask("executing", "Still working");
    expect(() => service.archiveSession(running.id)).toThrow(/still running/);
    expect(
      taskRepo.findSidebarSummaries(10, 0, { includeArchivedSessions: false }).map((r) => r.id),
    ).toContain(running.id);

    // A running subtask keeps its parent's session running too.
    const parent = createTask("completed", "Parent");
    const child = taskRepo.create({
      title: "Child",
      prompt: "Child",
      status: "executing",
      workspaceId,
      parentTaskId: parent.id,
    });
    taskRepo.update(child.id, { sessionId: parent.id });
    expect(() => service.archiveSession(parent.id)).toThrow(/still running/);
  });

  it("archives an idle fork, which waits pending for its next message", () => {
    const source = createTask("completed", "Source");
    const fork = taskRepo.create({ title: "Fork", prompt: "Fork", status: "pending", workspaceId });
    taskRepo.update(fork.id, { branchFromTaskId: source.id });
    expect(service.archiveSession(fork.id).taskCount).toBe(1);
  });

  it("rechecks running children and idle forks in bulk, including unassigned roots", () => {
    const root = createTask("completed", "Parent");
    const child = createTask("executing", "Child");
    const fork = createTask("pending", "Idle fork");
    taskRepo.update(child.id, { parentTaskId: root.id, sessionId: root.id });
    taskRepo.update(fork.id, { branchFromTaskId: root.id });
    db.prepare("UPDATE tasks SET session_id = NULL WHERE id = ?").run(root.id);
    const ids = Array.from({ length: 400 }, (_, i) => "missing-" + i);
    const activity = taskRepo.findSessionActivityTasks([...ids, root.id, root.id, fork.id]);
    expect(
      activity
        .get(root.id)
        ?.map((task) => task.status)
        .sort(),
    ).toEqual(["completed", "executing"]);
    const single = vi.spyOn(taskRepo, "findBySessionId");
    expect(service.archiveWorkspaceSessions(workspaceId)).toEqual({
      sessionCount: 1,
      skippedRunning: 1,
    });
    expect(single).not.toHaveBeenCalled();
    expect(metadataRepo.findBySessionId(fork.id)?.archivedAt).toBeTruthy();
    expect(metadataRepo.findBySessionId(root.id)?.archivedAt).toBeFalsy();
  });

  it("checks bot flags across the entire session before auto-archiving", () => {
    const root = createTask("completed", "Parent");
    const child = createTask("completed", "Bot");
    db.prepare("UPDATE tasks SET session_id = ?, agent_config = ? WHERE id = ?").run(
      root.id,
      JSON.stringify({ botConversation: true }),
      child.id,
    );
    db.prepare("UPDATE tasks SET updated_at = 1").run();
    const single = vi.spyOn(taskRepo, "findBySessionId");
    expect(service.archiveInactiveSessions({ olderThanMs: 1 }).sessionIds).toEqual([]);
    expect(single).not.toHaveBeenCalled();
  });

  it("leaves running sessions in place when archiving a workspace", () => {
    const done = createTask("completed", "Done");
    const running = createTask("executing", "Running");

    expect(service.archiveWorkspaceSessions(workspaceId)).toEqual({
      sessionCount: 1,
      skippedRunning: 1,
    });
    const visibleIds = taskRepo
      .findSidebarSummaries(10, 0, { includeArchivedSessions: false })
      .map((row) => row.id);
    expect(visibleIds).toContain(running.id);
    expect(visibleIds).not.toContain(done.id);
  });

  it("prunes only terminal unpinned sessions matching the retention window", async () => {
    const oldCompleted = createTask("completed", "Old completed");
    const oldActive = createTask("executing", "Old active");
    const oldPinned = createTask("completed", "Old pinned");
    taskRepo.togglePin(oldPinned.id);
    const oldUpdatedAt = Date.now() - 40 * 24 * 60 * 60 * 1000;
    db.prepare("UPDATE tasks SET updated_at = ?").run(oldUpdatedAt);

    const result = await service.pruneSessions({ olderThanMs: 30 * 24 * 60 * 60 * 1000 });

    expect(result.deletedTaskIds).toEqual([oldCompleted.id]);
    expect(taskRepo.findById(oldCompleted.id)).toBeUndefined();
    expect(taskRepo.findById(oldActive.id)).toBeDefined();
    expect(taskRepo.findById(oldPinned.id)).toBeDefined();
  });

  it("archives sessions idle past the limit, never pinned or running ones, and counts first", () => {
    const idle = createTask("completed", "Idle");
    const running = createTask("executing", "Running");
    const pinned = createTask("completed", "Pinned");
    taskRepo.togglePin(pinned.id);
    const recent = createTask("completed", "Recent");
    const day = 24 * 60 * 60 * 1000;
    db.prepare("UPDATE tasks SET updated_at = ? WHERE id != ?").run(
      Date.now() - 40 * day,
      recent.id,
    );

    const preview = service.archiveInactiveSessions({ olderThanMs: 30 * day, dryRun: true });
    expect(preview.sessionIds).toEqual([idle.id]);
    expect(taskRepo.findSidebarSummaries(10, 0, { includeArchivedSessions: false })).toHaveLength(
      4,
    );

    expect(service.archiveInactiveSessions({ olderThanMs: 30 * day }).sessionCount).toBe(1);
    const visible = taskRepo
      .findSidebarSummaries(10, 0, { includeArchivedSessions: false })
      .map((task) => task.id);
    expect(visible.sort()).toEqual([pinned.id, recent.id, running.id].sort());
  });

  it("deletes only sessions archived longer ago than the limit", async () => {
    const day = 24 * 60 * 60 * 1000;
    const oldArchived = createTask("completed", "Old archived");
    const newArchived = createTask("completed", "New archived");
    const notArchived = createTask("completed", "Not archived");
    db.prepare("UPDATE tasks SET updated_at = ?").run(Date.now() - 200 * day);
    service.archiveSession(oldArchived.id);
    service.archiveSession(newArchived.id);
    db.prepare("UPDATE task_session_metadata SET archived_at = ? WHERE session_id = ?").run(
      Date.now() - 100 * day,
      oldArchived.id,
    );

    const result = await service.pruneSessions({
      includeArchived: true,
      archivedOlderThanMs: 90 * day,
    });
    expect(result.deletedTaskIds).toEqual([oldArchived.id]);
    expect(taskRepo.findById(newArchived.id)).toBeDefined();
    expect(taskRepo.findById(notArchived.id)).toBeDefined();
  });

  it("keeps an archived session that was used again since it was archived", async () => {
    const day = 24 * 60 * 60 * 1000;
    const usedAgain = createTask("completed", "Used again");
    service.archiveSession(usedAgain.id);
    db.prepare("UPDATE task_session_metadata SET archived_at = ? WHERE session_id = ?").run(
      Date.now() - 100 * day,
      usedAgain.id,
    );
    db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(Date.now() - day, usedAgain.id);

    const result = await service.pruneSessions({
      includeArchived: true,
      archivedOlderThanMs: 90 * day,
    });
    expect(result.deletedTaskIds).toEqual([]);
    expect(taskRepo.findById(usedAgain.id)).toBeDefined();
  });

  it("supports provider and token filters in dry-run previews", async () => {
    const openaiTask = createTask("completed", "OpenAI task");
    const otherTask = createTask("completed", "Other task");
    seedLlmUsage(openaiTask.id, "openai", "gpt-5", 100, 25, 0.01);
    seedLlmUsage(otherTask.id, "anthropic", "claude", 10, 5, 0.02);

    const result = await service.pruneSessions(
      { all: true, provider: "openai", minTokens: 100 },
      { dryRun: true },
    );

    expect(result.sessions.map((session) => session.id)).toEqual([openaiTask.id]);
    expect(taskRepo.findById(openaiTask.id)).toBeDefined();
    expect(taskRepo.findById(otherTask.id)).toBeDefined();
  });

  it("guards deletion against active and pinned complete lineage in SQLite", () => {
    const first = createTask("completed", "First");
    const second = createTask("completed", "Second");
    taskRepo.update(first.id, { sessionId: first.id });
    taskRepo.update(second.id, { sessionId: first.id, status: "executing" });

    expect(taskRepo.deleteIfSessionPrunable(first.id, first.id)).toBe("active");
    expect(taskRepo.findById(first.id)).toBeDefined();
    taskRepo.update(second.id, { status: "completed" });
    taskRepo.togglePin(second.id);
    expect(taskRepo.deleteIfSessionPrunable(first.id, first.id)).toBe("pinned");
    expect(taskRepo.findById(first.id)).toBeDefined();
    taskRepo.togglePin(second.id);
    expect(taskRepo.deleteIfSessionPrunable(first.id, first.id)).toBe("deleted");
    expect(taskRepo.findById(first.id)).toBeUndefined();
    expect(taskRepo.findById(second.id)).toBeDefined();
  });

  it.each([null, ""])(
    "includes legacy roots with session_id %s in lineage and deletion guards",
    (legacySessionId) => {
      const root = createTask("completed", "Legacy root");
      const child = createTask("completed", "Child");
      taskRepo.update(child.id, { sessionId: root.id });
      db.prepare("UPDATE tasks SET session_id = ?, created_at = 0 WHERE id = ?").run(
        legacySessionId,
        root.id,
      );

      expect(taskRepo.findBySessionId(root.id).map((task) => task.id)).toEqual([root.id, child.id]);
      expect(taskRepo.findBySessionId(root.id, 1, 0).map((task) => task.id)).toEqual([root.id]);
      expect(taskRepo.findBySessionId(root.id, 1, 1).map((task) => task.id)).toEqual([child.id]);
      taskRepo.togglePin(root.id);
      expect(taskRepo.deleteIfSessionPrunable(child.id, root.id)).toBe("pinned");
      taskRepo.togglePin(root.id);
      taskRepo.update(root.id, { status: "executing" });
      expect(taskRepo.deleteIfSessionPrunable(child.id, root.id)).toBe("active");
      expect(taskRepo.findById(child.id)).toBeDefined();
      taskRepo.update(root.id, { status: "completed" });
      expect(taskRepo.deleteIfSessionPrunable(child.id, root.id)).toBe("deleted");
    },
  );

  function insertWorkspace(): string {
    const workspace = workspaceRepo.create("Workspace", path.join(tmpDir, "workspace"), {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
    });
    return workspace.id;
  }

  function createTask(status: "completed" | "executing" | "pending", title: string) {
    return taskRepo.create({
      title,
      prompt: title,
      status,
      workspaceId,
      ...(status === "completed" ? { completedAt: Date.now() } : {}),
    });
  }

  function seedLlmUsage(
    taskId: string,
    providerType: string,
    modelKey: string,
    inputTokens: number,
    outputTokens: number,
    cost: number,
  ): void {
    eventRepo.create({
      taskId,
      timestamp: Date.now(),
      type: "llm_usage",
      legacyType: "llm_usage",
      schemaVersion: 2,
      payload: {
        providerType,
        modelKey,
        usage: { inputTokens, outputTokens },
        cost,
      },
      id: randomUUID(),
    });
  }
});

describe("SessionRetentionService unit", () => {
  it.each([
    [undefined, "executing"],
    [undefined, "pinned"],
    ["", "executing"],
    ["", "pinned"],
  ] as const)(
    "keeps legacy root %s and children when root becomes %s during preparation",
    async (legacySessionId, change) => {
      const root = makeTask({ id: "legacy-root", sessionId: legacySessionId, status: "completed" });
      const child = makeTask({ id: "legacy-child", sessionId: root.id, status: "completed" });
      const tasks = [root, child];
      const service = makeService(tasks);
      let cleanupCalled = false;

      const result = await service.pruneSessions(
        { all: true },
        {
          prepareTaskDeletion: () => {
            if (change === "executing") root.status = "executing";
            else root.pinned = true;
          },
          onTaskDeleted: () => {
            cleanupCalled = true;
          },
        },
      );

      expect(result.deletedTaskIds).toEqual([]);
      expect(tasks).toEqual([root, child]);
      expect(cleanupCalled).toBe(false);
    },
  );

  it("does not prune a session when an omitted lineage task is active", async () => {
    const sessionId = "session-with-active-lineage";
    const tasks = [
      makeTask({ id: "recent-terminal", sessionId, status: "completed" }),
      makeTask({ id: "older-active", sessionId, status: "executing" }),
    ];
    const service = makeService(tasks);

    const result = await service.pruneSessions({ all: true });

    expect(result.deletedTaskIds).toEqual([]);
    expect(tasks.map((task) => task.id).sort()).toEqual(["older-active", "recent-terminal"]);
  });

  it("rechecks lineage after nondestructive metadata preparation", async () => {
    const sessionId = "session-changing-during-cleanup";
    const tasks = [
      makeTask({ id: "first", sessionId, status: "completed" }),
      makeTask({ id: "second", sessionId, status: "completed" }),
    ];
    const service = makeService(tasks);
    const result = await service.pruneSessions(
      { all: true },
      {
        prepareTaskDeletion: (task) => {
          if (task.id === "first") {
            const remaining = tasks.find((candidate) => candidate.id === "second");
            if (remaining) remaining.status = "executing";
          }
        },
      },
    );

    expect(result.deletedTaskIds).toEqual([]);
    expect(result).toMatchObject({ sessionCount: 0, taskCount: 0, deleted: false });
    expect(tasks.map((task) => task.id).sort()).toEqual(["first", "second"]);
  });

  it.each(["executing", "pinned"])(
    "retains the checkout when a task becomes %s while metadata capture is pending",
    async (change) => {
      const task = makeTask({
        id: "pending-prune",
        sessionId: "pending-prune",
        status: "completed",
      });
      const tasks = [task];
      const service = makeService(tasks);
      let entered!: () => void;
      let release!: () => void;
      const prepared = new Promise<void>((resolve) => (entered = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      let checkoutRemoved = false;
      const pruning = service.pruneSessions(
        { all: true },
        {
          prepareTaskDeletion: async () => {
            entered();
            await held;
          },
          onTaskDeleted: () => {
            checkoutRemoved = true;
          },
        },
      );
      await prepared;
      if (change === "executing") task.status = "executing";
      else task.pinned = true;
      release();
      const result = await pruning;
      expect(result.deletedTaskIds).toEqual([]);
      expect(tasks).toEqual([task]);
      expect(checkoutRemoved).toBe(false);
    },
  );

  it("commits deletion before awaited resource cleanup admits a resume", async () => {
    const task = makeTask({
      id: "deleted-before-cleanup",
      sessionId: "deleted-before-cleanup",
      status: "completed",
    });
    const tasks = [task];
    const service = makeService(tasks);
    let entered!: () => void;
    let release!: () => void;
    const cleaning = new Promise<void>((resolve) => (entered = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));
    const pruning = service.pruneSessions(
      { all: true },
      {
        onTaskDeleted: async () => {
          entered();
          await held;
        },
      },
    );
    await cleaning;
    // Resume/continue/pin cannot find the deleted task while cleanup is waiting.
    expect(tasks.find((candidate) => candidate.id === task.id)).toBeUndefined();
    release();
    expect((await pruning).deletedTaskIds).toEqual([task.id]);
  });

  it("deletes only terminal unpinned sessions in the selected window", async () => {
    const now = Date.now();
    const tasks: Task[] = [
      makeTask({ id: "delete-me", status: "completed", updatedAt: now - 40 * 24 * 60 * 60 * 1000 }),
      makeTask({ id: "active", status: "executing", updatedAt: now - 40 * 24 * 60 * 60 * 1000 }),
      makeTask({
        id: "pinned",
        status: "completed",
        pinned: true,
        updatedAt: now - 40 * 24 * 60 * 60 * 1000,
      }),
    ];
    const service = makeService(tasks);

    const result = await service.pruneSessions({ olderThanMs: 30 * 24 * 60 * 60 * 1000 });

    expect(result.deletedTaskIds).toEqual(["delete-me"]);
    expect(tasks.map((task) => task.id).sort()).toEqual(["active", "pinned"]);
  });

  it("uses usage filters for dry-run previews", async () => {
    const tasks: Task[] = [
      makeTask({ id: "openai-task", status: "completed" }),
      makeTask({ id: "other-task", status: "completed" }),
    ];
    const events: TaskEvent[] = [
      makeEvent("openai-task", {
        providerType: "openai",
        modelKey: "gpt-5",
        usage: { inputTokens: 120, outputTokens: 30 },
        cost: 0.01,
      }),
      makeEvent("other-task", {
        providerType: "anthropic",
        modelKey: "claude",
        usage: { inputTokens: 10, outputTokens: 20 },
        cost: 0.02,
      }),
    ];
    const service = makeService(tasks, events);

    const result = await service.pruneSessions(
      { all: true, provider: "openai", minTokens: 100 },
      { dryRun: true },
    );

    expect(result.sessions.map((session) => session.id)).toEqual(["openai-task"]);
    expect(tasks.map((task) => task.id).sort()).toEqual(["openai-task", "other-task"]);
  });

  it("releases queued attachment bytes only after the task delete succeeds", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-retention-attachments-"));
    const store = new QueuedAttachmentStore(path.join(root, "store"));
    const task = makeTask({ id: "delete-with-attachment", status: "completed" });
    const persisted = store.persist(task.id, "queued-image", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    const events = [makeAttachmentEvent(task.id, "queued-image", persisted.refs)];
    const service = makeService([task], events, store);

    const result = await service.pruneSessions({ all: true });

    expect(result.deletedTaskIds).toEqual([task.id]);
    expect(() => store.hydrate(task.id, "queued-image", persisted.refs)).toThrow(
      /manifest is missing/i,
    );
    fs.rmSync(root, { recursive: true, force: true });

    const retryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-retention-attachments-"));
    const retryStore = new QueuedAttachmentStore(path.join(retryRoot, "store"));
    const retryTask = makeTask({ id: "failed-delete-with-attachment", status: "completed" });
    const retryPersisted = retryStore.persist(retryTask.id, "retry-image", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    const retryService = makeService(
      [retryTask],
      [makeAttachmentEvent(retryTask.id, "retry-image", retryPersisted.refs)],
      retryStore,
      new Error("database delete failed"),
    );

    // A failed delete is isolated: the run completes, reports the task, and keeps its bytes.
    const retryResult = await retryService.pruneSessions({ all: true });
    expect(retryResult.deletedTaskIds).toEqual([]);
    expect(retryResult.failedTaskIds).toEqual([retryTask.id]);
    expect(() =>
      retryStore.hydrate(retryTask.id, "retry-image", retryPersisted.refs),
    ).not.toThrow();
    fs.rmSync(retryRoot, { recursive: true, force: true });
  });

  it("keeps pruning other tasks when one task delete fails", async () => {
    const tasks = [
      makeTask({ id: "blocked-task", status: "completed" }),
      makeTask({ id: "deletable-task", status: "completed" }),
    ];
    const service = makeService(tasks);
    const repo = (service as unknown as { taskRepo: { delete: (id: string) => void } }).taskRepo;
    const originalDelete = repo.delete;
    repo.delete = (id: string) => {
      if (id === "blocked-task") throw new Error("FOREIGN KEY constraint failed");
      originalDelete(id);
    };
    const deletedCallbacks: string[] = [];

    const result = await service.pruneSessions(
      { all: true },
      { onTaskDeleted: (task) => void deletedCallbacks.push(task.id) },
    );

    expect(result.deletedTaskIds).toEqual(["deletable-task"]);
    expect(result.failedTaskIds).toEqual(["blocked-task"]);
    expect(deletedCallbacks).toEqual(["deletable-task"]);
    expect(tasks.map((task) => task.id)).toEqual(["blocked-task"]);
  });

  it("garbage-collects only old records with no authoritative receipt reference", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-retention-orphans-"));
    const store = new QueuedAttachmentStore(path.join(root, "store"));
    const orphan = store.persist("crashed-task", "crashed-message", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    const referenced = store.persist("live-task", "live-message", [
      { data: "d29ybGQ=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    const referencedContentOnly = store.persist("live-content-task", "live-content-message", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    const initialContentOnly = store.persist("initial-media-task", "__task_initial_media__", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    fs.unlinkSync(path.join(store.rootDir, `${referencedContentOnly.refs[0].key}.json`));
    fs.unlinkSync(path.join(store.rootDir, `${initialContentOnly.refs[0].key}.json`));
    const oldSeconds = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    for (const record of store.listRecords()) {
      fs.utimesSync(record.manifestPath, oldSeconds, oldSeconds);
      fs.utimesSync(record.contentPath, oldSeconds, oldSeconds);
    }
    fs.utimesSync(referencedContentOnly.images[0].filePath!, oldSeconds, oldSeconds);
    fs.utimesSync(initialContentOnly.images[0].filePath!, oldSeconds, oldSeconds);
    const service = makeService(
      [
        makeTask({ id: "live-task" }),
        makeTask({ id: "live-content-task" }),
        makeTask({ id: "initial-media-task" }),
      ],
      [
        makeAttachmentEvent("live-task", "live-message", referenced.refs),
        makeAttachmentEvent(
          "live-content-task",
          "live-content-message",
          referencedContentOnly.refs,
        ),
        makeInitialTaskAttachmentEvent("initial-media-task", initialContentOnly.refs),
      ],
      store,
    );

    expect(service.cleanupOrphanedQueuedAttachments()).toBe(1);
    expect(() => store.hydrate("crashed-task", "crashed-message", orphan.refs)).toThrow(
      /manifest is missing/i,
    );
    expect(() => store.hydrate("live-task", "live-message", referenced.refs)).not.toThrow();
    expect(fs.existsSync(referencedContentOnly.images[0].filePath!)).toBe(true);
    expect(fs.existsSync(initialContentOnly.images[0].filePath!)).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("takes one stable owner snapshot when more than 500 tasks exist", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-retention-pagination-"));
    const store = new QueuedAttachmentStore(path.join(root, "store"));
    const referencedTask = makeTask({ id: "referenced-after-page-boundary" });
    const persisted = store.persist(referencedTask.id, "live-content-message", [
      { data: "aGVsbG8=", mimeType: "image/png", sizeBytes: 5 },
    ]);
    fs.unlinkSync(path.join(store.rootDir, `${persisted.refs[0].key}.json`));
    const oldSeconds = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(persisted.images[0].filePath!, oldSeconds, oldSeconds);

    const tasks = [
      ...Array.from({ length: 500 }, (_, index) => makeTask({ id: `filler-${index}` })),
      referencedTask,
    ];
    const calls: Array<[number, number]> = [];
    const findAll = (limit: number, offset: number): Task[] => {
      calls.push([limit, offset]);
      if (limit === -1 && offset === 0) return [...tasks];
      // This models the old offset loop after task ordering changes between
      // page queries: the referenced owner is skipped from the second page.
      if (offset === 0) return tasks.slice(0, 500);
      return [];
    };
    const service = makeService(
      tasks,
      [makeAttachmentEvent(referencedTask.id, "live-content-message", persisted.refs)],
      store,
      undefined,
      findAll,
    );

    expect(service.cleanupOrphanedQueuedAttachments()).toBe(0);
    expect(calls).toEqual([[-1, 0]]);
    expect(fs.existsSync(persisted.images[0].filePath!)).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

function makeService(
  tasks: Task[],
  events: TaskEvent[] = [],
  queuedAttachmentStore?: QueuedAttachmentStore,
  deleteError?: Error,
  findAllOverride?: (limit: number, offset: number) => Task[],
): SessionRetentionService {
  const taskRepo = {
    findSessionSummaryTasks: () => [...tasks],
    findAll: (limit = 100, offset = 0) =>
      findAllOverride ? findAllOverride(limit, offset) : [...tasks],
    findBySessionId: (sessionId: string) =>
      tasks.filter((task) => (task.sessionId || task.id) === sessionId),
    findById: (id: string) => tasks.find((task) => task.id === id),
    delete: (id: string) => {
      if (deleteError) throw deleteError;
      const index = tasks.findIndex((task) => task.id === id);
      if (index >= 0) tasks.splice(index, 1);
    },
    deleteIfSessionPrunable: (id: string, sessionId: string) => {
      const task = tasks.find((candidate) => candidate.id === id);
      if (!task || (task.sessionId || task.id) !== sessionId) return "missing";
      const lineage = tasks.filter(
        (candidate) => (candidate.sessionId || candidate.id) === sessionId,
      );
      if (lineage.some((candidate) => !isTerminalTaskStatus(candidate.status))) return "active";
      if (lineage.some((candidate) => candidate.pinned === true)) return "pinned";
      taskRepo.delete(id);
      return "deleted";
    },
  };
  const eventRepo = {
    findSessionUsageEvents: (taskIds: string[]) =>
      events.filter((event) => taskIds.includes(event.taskId)),
    findByTaskIds: (taskIds: string[], types?: string[]) =>
      events.filter((event) => {
        const effectiveType = event.legacyType || event.type;
        return taskIds.includes(event.taskId) && (!types?.length || types.includes(effectiveType));
      }),
    findByTaskId: (taskId: string) => events.filter((event) => event.taskId === taskId),
  };
  const metadata = new Map<
    string,
    { sessionId: string; archivedAt?: number; createdAt: number; updatedAt: number }
  >();
  const metadataRepo = {
    findBySessionIds: (sessionIds: string[]) =>
      new Map(
        sessionIds.flatMap((id) => {
          const value = metadata.get(id);
          return value ? [[id, value] as const] : [];
        }),
      ),
    findBySessionId: (sessionId: string) => metadata.get(sessionId),
    archive: (sessionId: string) => {
      const value = {
        sessionId,
        archivedAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      metadata.set(sessionId, value);
      return value;
    },
    rename: (sessionId: string, name: string) => {
      const value = { sessionId, name, createdAt: Date.now(), updatedAt: Date.now() };
      metadata.set(sessionId, value);
      return value;
    },
    delete: (sessionId: string) => {
      metadata.delete(sessionId);
    },
  };
  const workspaceRepo = {
    findAll: (): Workspace[] => [],
  };
  return new SessionRetentionService(
    taskRepo as never,
    eventRepo as never,
    metadataRepo as never,
    workspaceRepo as never,
    queuedAttachmentStore,
  );
}

function makeTask(overrides: Partial<Task>): Task {
  const now = Date.now();
  return {
    id: overrides.id || randomUUID(),
    title: overrides.title || overrides.id || "Task",
    prompt: overrides.prompt || "Task",
    status: overrides.status || "completed",
    workspaceId: overrides.workspaceId || "workspace-1",
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    completedAt: overrides.completedAt,
    pinned: overrides.pinned,
    sessionId: overrides.sessionId,
  };
}

function makeEvent(taskId: string, payload: Record<string, unknown>): TaskEvent {
  return {
    id: randomUUID(),
    taskId,
    timestamp: Date.now(),
    type: "llm_usage",
    legacyType: "llm_usage",
    schemaVersion: 2,
    payload,
  };
}

function makeAttachmentEvent(taskId: string, messageId: string, refs: unknown): TaskEvent {
  return {
    id: randomUUID(),
    taskId,
    timestamp: Date.now(),
    type: "user_message",
    legacyType: "user_message",
    schemaVersion: 2,
    payload: {
      messageId,
      deliveryMode: "message",
      deliveryStatus: "queued",
      queuedAttachmentRefs: refs,
    },
  };
}

function makeInitialTaskAttachmentEvent(taskId: string, refs: unknown): TaskEvent {
  return {
    id: randomUUID(),
    taskId,
    timestamp: Date.now(),
    type: "timeline_group_started",
    legacyType: "task_created",
    schemaVersion: 2,
    payload: {
      browserInitialAttachmentMessageId: "__task_initial_media__",
      queuedAttachmentRefs: refs,
    },
  };
}
