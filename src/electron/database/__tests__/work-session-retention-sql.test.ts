import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkSessionProtocolService } from "../../sessions/WorkSessionProtocolService";
import { DATABASE_COMMANDS } from "../async/commands";
import { cleanUpWorkSessions, pruneWorkSessionItems } from "../async/maintenance";
import {
  invalidateTaskRowReads,
  TaskEventRepository,
  TaskStore,
  WorkspaceStore,
} from "../repositories";
import { DatabaseManager } from "../schema";
import {
  deleteOrphanWorkSessionsChunk,
  slimWorkSessionSnapshotsRange,
} from "../work-session-retention-sql";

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

const DAY = 24 * 60 * 60 * 1000;

describeWithSqlite("work session retention", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let db: ReturnType<DatabaseManager["getDatabase"]>;
  let tasks: TaskStore;
  let events: TaskEventRepository;
  let protocol: WorkSessionProtocolService;
  let workspaceId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-work-session-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    manager = new DatabaseManager();
    db = manager.getDatabase();
    tasks = new TaskStore(db);
    events = new TaskEventRepository(db);
    protocol = new WorkSessionProtocolService(db);
    workspaceId = addWorkspace("main");
  });

  afterEach(() => {
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const addWorkspace = (name: string) =>
    new WorkspaceStore(db).create(name, path.join(tmpDir, name), {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;

  const log = (taskId: string, type: string, payload: Record<string, unknown>) => {
    const event = events.create({
      taskId,
      timestamp: Date.now(),
      type: type as never,
      payload,
      schemaVersion: 2,
    });
    protocol.recordTaskEvent(taskId, event);
    return event;
  };

  const seed = (title: string, extra: Record<string, unknown> = {}, sessionId?: string) => {
    const task = tasks.create({
      title,
      prompt: title,
      status: "completed",
      workspaceId,
      ...extra,
    });
    if (sessionId) {
      db.prepare("UPDATE tasks SET session_id = ? WHERE id = ?").run(sessionId, task.id);
      invalidateTaskRowReads(db);
    }
    log(task.id, "user_message", { message: `${title} question` });
    log(task.id, "assistant_message", { message: `${title} answer` });
    log(task.id, "conversation_snapshot", {
      conversationHistory: [{ role: "user", content: `${title} secret `.repeat(200) }],
    });
    return task.id;
  };

  const count = (table: string, where = "1 = 1", ...args: unknown[]) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args) as { n: number })
      .n;
  const mentions = (text: string) =>
    count("work_session_items", "instr(payload_json, ?) > 0", text);
  const sessionOf = (taskId: string) =>
    protocol.getRepository().findSessionIdForTask(taskId) as string;

  /** What deleting a task did up to 0.5.70: the task goes, its work session stays. */
  const deleteAsBefore = (taskId: string) => {
    db.prepare("DELETE FROM task_events WHERE task_id = ?").run(taskId);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
  };

  const cleanUp = () => cleanUpWorkSessions(null, db);

  describe("deleting a task", () => {
    it.each([
      ["a session", {}],
      ["a temporary session", { agentConfig: { temporary: true } }],
    ])("removes the work session of %s and leaves the others", (_name, extra) => {
      const deleted = seed("alpha", extra);
      const kept = seed("beta");
      const session = sessionOf(deleted);
      const keptItems = count("work_session_items", "session_id = ?", sessionOf(kept));

      tasks.delete(deleted);

      expect(count("work_sessions", "id = ?", session)).toBe(0);
      expect(count("work_session_turns", "session_id = ?", session)).toBe(0);
      expect(count("work_session_items", "session_id = ?", session)).toBe(0);
      expect(mentions("alpha")).toBe(0);
      expect(count("work_session_items", "session_id = ?", sessionOf(kept))).toBe(keptItems);
      expect(db.pragma("foreign_key_check")).toEqual([]);
    });

    it("rolls the work session back when the delete fails", () => {
      const task = seed("alpha");
      const items = count("work_session_items");
      db.exec("CREATE TRIGGER refuse BEFORE DELETE ON tasks BEGIN SELECT RAISE(ABORT, 'no'); END");
      expect(() => tasks.delete(task)).toThrow();
      expect(count("work_session_items")).toBe(items);
    });

    it("removes only its own content from a session another task is bound to", () => {
      const first = seed("alpha");
      const shared = sessionOf(first);
      // Up to 0.5.70 a task could take over the session a deleted task had left.
      db.prepare("UPDATE work_sessions SET task_id = NULL WHERE id = ?").run(shared);
      const second = seed("beta", {}, shared);
      expect(sessionOf(second)).toBe(shared);

      tasks.delete(first);

      expect(mentions("alpha")).toBe(0);
      expect(mentions("beta")).toBeGreaterThan(0);
      expect(sessionOf(second)).toBe(shared);
    });

    it("keeps the session a live task was recovered from until that task is deleted", async () => {
      const task = seed("alpha");
      const previous = sessionOf(task);
      protocol
        .getRepository()
        .recoverForTask(
          { taskId: task, workspaceId: addWorkspace("other"), sessionId: previous },
          { code: "SESSION_WORKSPACE_CONFLICT" },
        );
      await cleanUp();
      expect(count("work_sessions", "id = ?", previous)).toBe(1);

      tasks.delete(task);
      expect(count("work_sessions")).toBe(0);
      expect(count("work_session_items")).toBe(0);
    });
  });

  it("stores a reference instead of the conversation in a snapshot's item", () => {
    const task = tasks.create({ title: "t", prompt: "t", status: "executing", workspaceId });
    const history = [{ role: "user", content: "the whole conversation" }];
    const snapshot = log(task.id, "conversation_snapshot", { conversationHistory: history });

    expect(mentions("the whole conversation")).toBe(0);
    const item = protocol
      .getRepository()
      .findItemBySourceEvent(sessionOf(task.id), snapshot.eventId || snapshot.id);
    expect(item?.payload).toMatchObject({
      eventType: "conversation_snapshot",
      payload: { snapshotStoredIn: "task_events" },
    });
    // Restoring reads the event row, and the turn window counts events, so both are unchanged.
    expect(events.findLatestConversationSnapshot(task.id)?.payload.conversationHistory).toEqual(
      history,
    );
    expect(protocol.readTaskEventCount(task.id, () => -1)).toBe(events.countByTaskId(task.id));
  });

  describe("cleaning up a database written by an earlier version", () => {
    it("removes orphans in bounded chunks and nothing else", () => {
      const deleted = [seed("alpha"), seed("beta")];
      const kept = seed("gamma");
      const keptItems = count("work_session_items", "session_id = ?", sessionOf(kept));
      deleted.forEach(deleteAsBefore);
      expect(mentions("alpha")).toBeGreaterThan(0);

      let chunks = 0;
      for (;;) {
        const before = count("work_session_items");
        const result = deleteOrphanWorkSessionsChunk(db, 2);
        expect(before - count("work_session_items")).toBeLessThanOrEqual(2);
        if (result.done) break;
        chunks += 1;
      }
      expect(chunks).toBeGreaterThan(2);
      expect(count("work_sessions")).toBe(1);
      expect(count("work_session_items")).toBe(keptItems);
      expect(db.pragma("foreign_key_check")).toEqual([]);
    });

    it("keeps a session a later task has taken over", () => {
      const first = seed("alpha");
      const shared = sessionOf(first);
      deleteAsBefore(first);
      const second = seed("beta", {}, shared);
      expect(deleteOrphanWorkSessionsChunk(db, 100)).toEqual({ items: 0, sessions: 0, done: true });
      expect(sessionOf(second)).toBe(shared);
    });

    it("replaces old snapshot copies once, across chunks, and leaves other items alone", async () => {
      const task = seed("alpha");
      const old = JSON.stringify({
        eventType: "conversation_snapshot",
        payload: { conversationHistory: ["x".repeat(5_000)] },
      });
      db.prepare(
        "UPDATE work_session_items SET payload_json = ? WHERE instr(payload_json, 'snapshotStoredIn') > 0",
      ).run(old);
      const long = log(task, "log", { text: "y".repeat(5_000) });
      const items = count("work_session_items");

      let after = { sessionId: "", sequence: 0 };
      let updated = 0;
      for (;;) {
        const result = slimWorkSessionSnapshotsRange(db, after, 2);
        updated += result.updated;
        after = result.next;
        if (result.done) break;
      }
      expect(updated).toBe(1);
      expect(mentions("xxxxx")).toBe(0);
      expect(mentions("snapshotStoredIn")).toBe(1);
      expect(long.id && mentions("yyyyy")).toBe(1);
      expect(count("work_session_items")).toBe(items);

      await cleanUp();
      db.prepare(
        "UPDATE work_session_items SET payload_json = ? WHERE instr(payload_json, 'snapshotStoredIn') > 0",
      ).run(old);
      await cleanUp();
      expect(mentions("xxxxx")).toBe(1);
    });

    it("does both in one maintenance run", async () => {
      deleteAsBefore(seed("alpha"));
      const kept = seed("beta");
      await cleanUp();
      expect(mentions("alpha")).toBe(0);
      expect(tasks.findById(kept)).toBeDefined();
      expect(mentions("beta")).toBeGreaterThan(0);
    });
  });

  it("prunes the items of old finished tasks with their events", async () => {
    const age = (id: string, days: number, status = "completed") =>
      db
        .prepare("UPDATE tasks SET created_at = ?, status = ? WHERE id = ?")
        .run(Date.now() - days * DAY, status, id);
    const old = seed("alpha");
    const running = seed("beta");
    const recent = seed("gamma");
    age(old, 120);
    age(running, 120, "executing");
    const kept = count("work_session_items", "session_id <> ?", sessionOf(old));

    await events.pruneOldEvents(90);
    const deleted = await pruneWorkSessionItems(null, db, 90, 2);

    expect(deleted).toBeGreaterThan(2);
    expect(mentions("alpha")).toBe(0);
    expect(count("work_session_items")).toBe(kept);
    expect(mentions("gamma")).toBeGreaterThan(0);
    expect(tasks.findById(recent)).toBeDefined();
    // A follow-up to the pruned session still records.
    log(old, "user_message", { message: "back again" });
    expect(mentions("back again")).toBe(1);
  });

  it("keeps items while a newer task shares the session", async () => {
    const first = seed("alpha");
    const shared = sessionOf(first);
    db.prepare("UPDATE work_sessions SET task_id = NULL WHERE id = ?").run(shared);
    seed("beta", {}, shared);
    db.prepare("UPDATE tasks SET created_at = ? WHERE id = ?").run(Date.now() - 120 * DAY, first);
    expect(await pruneWorkSessionItems(null, db, 90)).toBe(0);
  });

  it("rejects unbounded chunks as worker commands", () => {
    expect(() =>
      DATABASE_COMMANDS["maintenance.deleteOrphanWorkSessionsChunk"].run(db, { limit: 1e6 }),
    ).toThrow();
    expect(() =>
      DATABASE_COMMANDS["maintenance.slimWorkSessionSnapshotsRange"].run(db, {
        after: { sessionId: "", sequence: 0 },
        span: 0,
      }),
    ).toThrow();
    expect(() =>
      DATABASE_COMMANDS["maintenance.pruneWorkSessionItemsBatch"].run(db, {
        cutoff: 0,
        batchSize: 0,
      }),
    ).toThrow();
  });
});
