import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describeWithSqlite("TaskRepository.delete", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../schema").DatabaseManager;
  let db: ReturnType<import("../schema").DatabaseManager["getDatabase"]>;
  let taskRepo: import("../repositories").TaskStore;

  const insertWorkspace = (name = "main") => {
    const workspace = {
      id: randomUUID(),
      name,
      path: path.join(tmpDir, name),
      createdAt: Date.now(),
      permissions: JSON.stringify({
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: true,
      }),
    };

    fs.mkdirSync(workspace.path, { recursive: true });
    db.prepare(
      `
        INSERT INTO workspaces (id, name, path, created_at, permissions)
        VALUES (?, ?, ?, ?, ?)
      `,
    ).run(workspace.id, workspace.name, workspace.path, workspace.createdAt, workspace.permissions);

    return workspace;
  };

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-task-delete-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;

    const [{ DatabaseManager }, repositories] = await Promise.all([
      import("../schema"),
      import("../repositories"),
    ]);

    manager = new DatabaseManager();
    db = manager.getDatabase();
    taskRepo = new repositories.TaskStore(db);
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

  it("finds sessions on GitHub work, without sub-agents, side chats and archived ones", async () => {
    const { TaskRepository } = await import("../repository-facades");
    const { TaskSessionMetadataStore } = await import("../repositories");
    const workspaceId = insertWorkspace().id;
    const url = "https://github.com/acme/widgets/issues/7";
    const create = (title: string, body: Record<string, unknown> = {}) =>
      taskRepo.create({ workspaceId, status: "pending", title, prompt: "Plan", ...body });
    const asked = create("Asked", { prompt: `Work on ${url}` });
    const reported = create("Reported");
    taskRepo.update(reported.id, { resultSummary: `Opened ${url}` });
    const branch = create("Branch");
    taskRepo.update(branch.id, { worktreeBranch: "cowork/fix" });
    create("Unrelated");
    create("Sub-agent", { prompt: url, parentTaskId: asked.id });
    create("Side chat", { prompt: url, source: "side_chat" });
    const archived = create("Archived", { prompt: url });
    new TaskSessionMetadataStore(db).archiveMany([archived.sessionId || archived.id]);

    const found = await new TaskRepository(db).findGitHubSessions();
    expect(found.map((session) => session.title).sort()).toEqual(["Asked", "Branch", "Reported"]);
    expect(found.find((session) => session.id === asked.id)?.prompt).toContain(url);
    expect(found.find((session) => session.id === reported.id)?.result).toContain(url);
    expect(found.find((session) => session.id === branch.id)?.branch).toBe("cowork/fix");
    expect(await new TaskRepository(db).findGitHubSessions(1)).toHaveLength(1);
  });

  it("finds handoffs by origin and removes only the deleted task's reviews and backups", async () => {
    const { ensureSecureSettingsSchema } = await import("../secure-settings-sql");
    const { TaskRepository } = await import("../repository-facades");
    ensureSecureSettingsSchema(db);
    const workspaceId = insertWorkspace().id;
    const create = (title: string) =>
      taskRepo.create({ workspaceId, status: "pending", title, prompt: title });
    const original = create("First export");
    const handoff = create("Check totals");
    const other = create("Keep this");
    taskRepo.update(handoff.id, { branchFromTaskId: original.id, branchLabel: "handoff" });
    taskRepo.update(other.id, { branchFromTaskId: original.id, branchLabel: "fork" });
    const repository = new TaskRepository(db);
    expect((await repository.findHandoffs(original.id)).map((task) => task.id)).toEqual([
      handoff.id,
    ]);
    expect(await repository.findHandoffs(other.id)).toEqual([]);
    const keep = [`release-review:${other.id}`, "release-review-recipes"];
    const remove = ["visual-checks", "related-branches", "release-review"].map(
      (kind) => `${kind}:${original.id}`,
    );
    for (const category of [...keep, ...remove]) {
      db.prepare(
        "INSERT INTO secure_settings (id,category,encrypted_data,checksum,created_at,updated_at) VALUES (?,?,'fixture','fixture',0,0)",
      ).run(randomUUID(), category);
      db.prepare(
        "INSERT INTO secure_settings_unreadable_backup (id,category,encrypted_data,checksum,status,created_at,updated_at,backed_up_at) VALUES (?,?,'fixture','fixture','unreadable',0,0,0)",
      ).run(randomUUID(), category);
    }
    await repository.delete(original.id);
    for (const table of ["secure_settings", "secure_settings_unreadable_backup"]) {
      const read = db.prepare(`SELECT 1 FROM ${table} WHERE category = ?`);
      for (const category of remove) expect(read.get(category)).toBeUndefined();
      for (const category of keep) expect(read.get(category)).toBeDefined();
    }
  });

  it("removes task rows while nulling newer task-linked history tables", () => {
    const now = Date.now();
    const workspace = insertWorkspace();

    const task = taskRepo.create({
      title: "Root task",
      prompt: "archive me",
      status: "pending",
      workspaceId: workspace.id,
    });

    const childTask = taskRepo.create({
      title: "Child task",
      prompt: "branch from root",
      status: "pending",
      workspaceId: workspace.id,
    });
    taskRepo.update(childTask.id, {
      parentTaskId: task.id,
      branchFromTaskId: task.id,
    });

    db.prepare(
      `
        INSERT INTO llm_call_events (
          id, timestamp, workspace_id, task_id, source_kind, source_id, provider_type, model_key, model_id,
          input_tokens, output_tokens, cached_tokens, cost, success, error_code, error_message
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      randomUUID(),
      now,
      workspace.id,
      task.id,
      "task",
      `source-${randomUUID()}`,
      "openai",
      "gpt-5.4",
      "gpt-5.4",
      10,
      20,
      0,
      0.01,
      1,
      null,
      null,
    );

    taskRepo.delete(task.id);

    expect(taskRepo.findById(task.id)).toBeUndefined();
    expect(taskRepo.findById(childTask.id)?.parentTaskId).toBeUndefined();
    expect(taskRepo.findById(childTask.id)?.branchFromTaskId).toBeUndefined();

    expect(
      db.prepare("SELECT task_id FROM llm_call_events WHERE source_kind = 'task'").get() as {
        task_id: string | null;
      },
    ).toEqual({ task_id: null });

    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("archives tasks that have memory and managed-session history", () => {
    const now = Date.now();
    const workspace = insertWorkspace();

    const task = taskRepo.create({
      title: "Task with retained history",
      prompt: "archive me without breaking history",
      status: "completed",
      workspaceId: workspace.id,
    });

    const memoryId = randomUUID();
    db.prepare(
      `
        INSERT INTO memories (
          id, workspace_id, task_id, type, content, summary, tokens,
          is_compressed, is_private, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      memoryId,
      workspace.id,
      task.id,
      "task_result",
      "Retained memory content",
      "Retained memory",
      12,
      0,
      0,
      now,
      now,
    );

    // An older profile that still has the retired curated table.
    db.exec(`
      CREATE TABLE IF NOT EXISTS curated_memory_entries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        task_id TEXT,
        target TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        normalized_key TEXT NOT NULL,
        source TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.7,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_confirmed_at INTEGER,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY (task_id) REFERENCES tasks(id)
      )
    `);
    db.prepare(
      `
        INSERT INTO curated_memory_entries (
          id, workspace_id, task_id, target, kind, content, normalized_key,
          source, confidence, status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      randomUUID(),
      workspace.id,
      task.id,
      "workspace",
      "preference",
      "A curated memory tied to the archived task",
      "workspace:preference:test",
      "task",
      0.9,
      "active",
      now,
      now,
    );

    db.prepare(
      `
        INSERT INTO memory_observation_metadata (
          memory_id, workspace_id, task_id, origin, observation_type, title,
          narrative, content_hash, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      memoryId,
      workspace.id,
      task.id,
      "task",
      "summary",
      "Retained observation",
      "Observation metadata tied to the archived task",
      "hash-archive-task",
      now,
      now,
    );

    const agentId = randomUUID();
    const environmentId = randomUUID();
    const managedSessionId = randomUUID();
    db.prepare(
      `
        INSERT INTO managed_agents (id, name, description, status, current_version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(agentId, "Archive Test Agent", null, "active", 1, now, now);
    db.prepare(
      `
        INSERT INTO managed_environments (id, name, kind, revision, status, config_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(environmentId, "Archive Test Env", "local", 1, "active", "{}", now, now);
    db.prepare(
      `
        INSERT INTO managed_sessions (
          id, agent_id, agent_version, environment_id, title, status, workspace_id,
          backing_task_id, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      managedSessionId,
      agentId,
      1,
      environmentId,
      "Managed archive session",
      "completed",
      workspace.id,
      task.id,
      now,
      now,
    );
    db.prepare(
      `
        INSERT INTO managed_session_events (
          id, session_id, seq, timestamp, type, payload_json, source_task_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(randomUUID(), managedSessionId, 1, now, "task_event", "{}", task.id, now);

    taskRepo.delete(task.id);

    expect(taskRepo.findById(task.id)).toBeUndefined();
    expect(
      db.prepare("SELECT task_id FROM memories WHERE id = ?").get(memoryId) as {
        task_id: string | null;
      },
    ).toEqual({ task_id: null });
    expect(
      db.prepare("SELECT task_id FROM curated_memory_entries").get() as {
        task_id: string | null;
      },
    ).toEqual({ task_id: null });
    expect(
      db
        .prepare("SELECT task_id FROM memory_observation_metadata WHERE memory_id = ?")
        .get(memoryId) as {
        task_id: string | null;
      },
    ).toEqual({ task_id: null });
    expect(
      db
        .prepare("SELECT backing_task_id FROM managed_sessions WHERE id = ?")
        .get(managedSessionId) as {
        backing_task_id: string | null;
      },
    ).toEqual({ backing_task_id: null });
    expect(
      db
        .prepare("SELECT source_task_id FROM managed_session_events WHERE session_id = ?")
        .get(managedSessionId) as {
        source_task_id: string | null;
      },
    ).toEqual({ source_task_id: null });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("cleans legacy task foreign keys that are not hard-coded in the delete path", () => {
    const workspace = insertWorkspace();
    const task = taskRepo.create({
      title: "Task with legacy references",
      prompt: "archive me from an upgraded database",
      status: "completed",
      workspaceId: workspace.id,
    });

    db.exec(`
      CREATE TABLE legacy_required_task_refs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        note TEXT NOT NULL
      );

      CREATE TABLE legacy_optional_task_refs (
        id TEXT PRIMARY KEY,
        source_task_id TEXT REFERENCES tasks(id),
        note TEXT NOT NULL
      );
    `);
    db.prepare("INSERT INTO legacy_required_task_refs (id, task_id, note) VALUES (?, ?, ?)").run(
      randomUUID(),
      task.id,
      "delete this row",
    );
    const optionalRefId = randomUUID();
    db.prepare(
      "INSERT INTO legacy_optional_task_refs (id, source_task_id, note) VALUES (?, ?, ?)",
    ).run(optionalRefId, task.id, "preserve this row");

    taskRepo.delete(task.id);

    expect(taskRepo.findById(task.id)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(1) AS count FROM legacy_required_task_refs").get()).toEqual({
      count: 0,
    });
    expect(
      db
        .prepare("SELECT source_task_id FROM legacy_optional_task_refs WHERE id = ?")
        .get(optionalRefId),
    ).toEqual({ source_task_id: null });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("deletes only the asked-for sessions of the asked-for computer", () => {
    const workspace = insertWorkspace();
    const add = (title: string, targetNodeId?: string) =>
      taskRepo.create({
        title,
        prompt: title,
        status: "executing",
        workspaceId: workspace.id,
        targetNodeId,
      });
    const here = add("Here");
    const kept = add("Kept", "remote-gateway:one");
    const gone = add("Gone", "remote-gateway:one");
    const underOldName = add("Stored by an older version", "one-client-id");
    const other = add("Other computer", "remote-gateway:two");

    expect(
      taskRepo.deleteByTargetNodeIds(
        ["remote-gateway:one", "one-client-id"],
        [gone.id, underOldName.id, other.id, here.id],
      ),
    ).toEqual(expect.arrayContaining([gone.id, underOldName.id]));
    expect(taskRepo.findAll().map((task) => task.title)).toEqual(
      expect.arrayContaining(["Here", "Kept", "Other computer"]),
    );
    expect(taskRepo.findAll()).toHaveLength(3);

    // Without ids, every session of a computer that is no longer paired.
    expect(taskRepo.deleteByTargetNodeIds(["remote-gateway:one"])).toEqual([kept.id]);
    expect(taskRepo.deleteByTargetNodeIds(["local:this-device"])).toEqual([]);
    expect(taskRepo.deleteByTargetNodeIds([])).toEqual([]);
    expect(taskRepo.findById(here.id)).toBeDefined();
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("says that a session is archived when it is read on its own", async () => {
    const { readTaskSnapshot, taskListingFields } =
      await import("../../control-plane/task-snapshot");
    const { TaskSessionMetadataStore } = await import("../repositories");
    const { id } = taskRepo.create({
      title: "Old",
      prompt: "Old",
      status: "blocked",
      workspaceId: insertWorkspace().id,
    });
    expect((await readTaskSnapshot(db, id))?.sessionArchived).toBeUndefined();
    new TaskSessionMetadataStore(db).archive(id);
    const archived = await readTaskSnapshot(db, id);
    expect(archived?.sessionArchived).toBe(true);
    // Also for a computer that may only read, without the rest of the settings.
    const agentConfig = { temporary: true, maxTurns: 3 };
    expect(taskListingFields({ ...archived!, agentConfig })).toMatchObject({
      sessionArchived: true,
      agentConfig: { temporary: true, botConversation: undefined },
    });
    expect(await readTaskSnapshot(db, "missing")).toBeUndefined();
  });

  it("leaves paired computers' sessions out of what this computer works on", () => {
    const workspace = insertWorkspace();
    const add = (title: string, targetNodeId?: string) =>
      taskRepo.create({
        title,
        prompt: title,
        status: "executing",
        workspaceId: workspace.id,
        targetNodeId,
      });
    const here = add("Here");
    const remote = add("There", "remote-gateway:one");
    const titles = (tasks: Array<{ title: string }>) => tasks.map((task) => task.title);

    // Start-up recovery reads these: it must never resume, or fail, work of another computer.
    expect(titles(taskRepo.findByStatus("executing"))).toEqual(["Here"]);
    expect(titles(taskRepo.findAll(100, 0, { localOnly: true }))).toEqual(["Here"]);
    expect(titles(taskRepo.findByWorkspace(workspace.id, 10, 0, { localOnly: true }))).toEqual([
      "Here",
    ]);
    expect(titles(taskRepo.findSessionSummaryTasks())).toEqual(["Here"]);
    // Agents ask these what was done here.
    const range = { startMs: 0, endMs: Date.now() + 1000 };
    expect(titles(taskRepo.findByCreatedAtRange(range))).toEqual(["Here"]);
    expect(titles(taskRepo.searchByTerms({ workspaceId: workspace.id, terms: ["here"] }))).toEqual([
      "Here",
    ]);
    expect(titles(taskRepo.findAll())).toEqual(expect.arrayContaining(["Here", "There"]));

    // Pinning one keeps the time its own computer gave it.
    db.prepare("UPDATE tasks SET updated_at = 5").run();
    expect(taskRepo.togglePin(remote.id)).toMatchObject({ pinned: true, updatedAt: 5 });
    expect(taskRepo.togglePin(here.id)?.updatedAt).toBeGreaterThan(5);
  });
});
