import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TaskEventRepository } from "../repositories";

describe("TaskEventRepository.findTimelinePage", () => {
  let db: FakeTaskEventDb;
  let repo: TaskEventRepository;

  beforeEach(() => {
    db = new FakeTaskEventDb();
    repo = new TaskEventRepository(db as never);
  });

  function insertEvent(input: {
    id: string;
    taskId?: string;
    timestamp?: number;
    seq?: number;
    legacyType?: string;
    payload?: unknown;
  }): void {
    db.rows.push({
      id: input.id,
      task_id: input.taskId ?? "task-1",
      timestamp: input.timestamp ?? 1000,
      type: "timeline_evidence_attached",
      payload: JSON.stringify(input.payload ?? { title: input.id }),
      payload_bytes: Buffer.byteLength(JSON.stringify(input.payload ?? { title: input.id })),
      schema_version: 2,
      event_id: input.id,
      seq: input.seq ?? 10,
      ts: input.timestamp ?? 1000,
      status: "completed",
      step_id: null,
      group_id: null,
      actor: "assistant",
      legacy_type: input.legacyType ?? "file_created",
    });
  }

  it("reuses page statements across readers on one connection without retaining results", () => {
    insertEvent({ id: "first" });
    expect(repo.findTimelinePage({ taskId: "task-1" }).events.map((e) => e.id)).toEqual(["first"]);
    const prepared = db.preparedSqls.length;
    expect(prepared).toBeGreaterThan(0);
    insertEvent({ id: "other", taskId: "task-2" });
    const reader = new TaskEventRepository(db as never);
    expect(reader.findTimelinePage({ taskId: "task-2" }).events.map((e) => e.id)).toEqual([
      "other",
    ]);
    expect(db.preparedSqls).toHaveLength(prepared);
    const empty = new TaskEventRepository(new FakeTaskEventDb() as never);
    expect(empty.findTimelinePage({ taskId: "task-1" }).events).toEqual([]);
  });

  it("uses a stable id cursor so equal timestamp rows are not skipped", () => {
    insertEvent({ id: "evt-a" });
    insertEvent({ id: "evt-b" });
    insertEvent({ id: "evt-c" });

    const first = repo.findTimelinePage({ taskId: "task-1", limit: 2 });
    const second = repo.findTimelinePage({
      taskId: "task-1",
      limit: 2,
      cursor: first.nextCursor,
    });

    expect(first.events.map((event) => event.id)).toEqual(["evt-b", "evt-c"]);
    expect(first.nextCursor).toMatchObject({ id: "evt-b" });
    expect(second.events.map((event) => event.id)).toEqual(["evt-a"]);
  });

  it("caps large event payloads and exposes full payload through event detail", () => {
    const largeText = "x".repeat(96 * 1024);
    insertEvent({ id: "evt-large", payload: { text: largeText } });

    const page = repo.findTimelinePage({
      taskId: "task-1",
      limit: 10,
      byteLimit: 32 * 1024,
      singleEventByteLimit: 8 * 1024,
    });
    const event = page.events[0]!;

    expect(page.summary.truncatedEventCount).toBe(1);
    expect(event.payload?.__coworkPayloadTruncated).toBe(true);

    const detail = repo.findEventDetailById("evt-large");
    expect(detail.event?.payload?.text).toBe(largeText);
    expect(detail.payloadBytes).toBeGreaterThan(64 * 1024);
    expect(page.summary.databaseReadBytesEstimate).toBeLessThan(16 * 1024);
    const timelineQuery = db.preparedSqls.find(
      (sql) => sql.includes("timeline_order") && sql.includes("CASE"),
    );
    expect(timelineQuery).not.toContain("SELECT\n          *");
    expect(timelineQuery).toContain("SUBSTR");
  });

  it("scopes event detail lookups to the selected task and allowed child output events", () => {
    insertEvent({ id: "parent-detail", taskId: "parent", legacyType: "plan_created" });
    insertEvent({ id: "child-detail", taskId: "child", legacyType: "file_created" });
    insertEvent({ id: "child-noise", taskId: "child", legacyType: "llm_usage" });
    insertEvent({ id: "unrelated-detail", taskId: "unrelated", legacyType: "file_created" });

    expect(repo.findEventDetailById("parent-detail", { taskId: "parent" }).event?.id).toBe(
      "parent-detail",
    );
    expect(
      repo.findEventDetailById("child-detail", {
        taskId: "parent",
        additionalTaskIds: ["child"],
        additionalTaskEventTypes: ["file_created"],
      }).event?.id,
    ).toBe("child-detail");
    expect(
      repo.findEventDetailById("child-noise", {
        taskId: "parent",
        additionalTaskIds: ["child"],
        additionalTaskEventTypes: ["file_created"],
      }).event,
    ).toBeNull();
    expect(repo.findEventDetailById("unrelated-detail", { taskId: "parent" }).event).toBeNull();
  });

  it("can include only selected child output events for collaborative roots", () => {
    insertEvent({ id: "parent-event", taskId: "parent", legacyType: "plan_created" });
    insertEvent({ id: "child-file", taskId: "child", legacyType: "file_created" });
    insertEvent({ id: "child-noise", taskId: "child", legacyType: "llm_usage" });

    const page = repo.findTimelinePage({
      taskId: "parent",
      additionalTaskIds: ["child"],
      additionalTaskEventTypes: ["file_created"],
      limit: 10,
    });

    expect(page.events.map((event) => event.id)).toEqual(["child-file", "parent-event"]);
  });

  it("pins the task plan into the first page when recent history excludes it", () => {
    insertEvent({
      id: "plan",
      seq: 1,
      timestamp: 1,
      legacyType: "plan_created",
      payload: {
        plan: {
          steps: [{ id: "step-1", description: "Inspect the task", status: "pending" }],
        },
      },
    });
    insertEvent({ id: "middle", seq: 2, timestamp: 2, legacyType: "file_created" });
    insertEvent({ id: "latest", seq: 3, timestamp: 3, legacyType: "file_created" });

    const page = repo.findTimelinePage({ taskId: "task-1", limit: 1 });

    expect(page.events.map((event) => event.id)).toEqual(["plan", "latest"]);
    expect(page.summary.planStepCount).toBe(1);
    expect(page.hasMoreHistory).toBe(true);
    expect(page.nextCursor).toMatchObject({ id: "latest" });
  });

  it("does not pin the task plan into older cursor pages", () => {
    insertEvent({ id: "plan", seq: 1, timestamp: 1, legacyType: "plan_created" });
    insertEvent({ id: "middle", seq: 2, timestamp: 2, legacyType: "file_created" });
    insertEvent({ id: "latest", seq: 3, timestamp: 3, legacyType: "file_created" });

    const first = repo.findTimelinePage({ taskId: "task-1", limit: 1 });
    const second = repo.findTimelinePage({
      taskId: "task-1",
      limit: 1,
      cursor: first.nextCursor,
    });

    expect(first.events.map((event) => event.id)).toEqual(["plan", "latest"]);
    expect(second.events.map((event) => event.id)).toEqual(["middle"]);
  });

  it("splits child output scope into indexable chunk queries without dropping later child ids", () => {
    const childTaskIds = Array.from({ length: 505 }, (_, index) => `child-${index}`);
    insertEvent({ id: "parent-event", taskId: "parent", legacyType: "plan_created" });
    insertEvent({ id: "late-child-file", taskId: "child-504", legacyType: "file_created" });

    const page = repo.findTimelinePage({
      taskId: "parent",
      additionalTaskIds: childTaskIds,
      additionalTaskEventTypes: ["file_created"],
      limit: 10,
    });

    expect(page.events.map((event) => event.id)).toContain("late-child-file");

    const timelineSelects = db.preparedSqls.filter((sql) => sql.includes("FROM task_events"));
    expect(timelineSelects.some((sql) => sql.includes("task_id IN"))).toBe(true);
    expect(timelineSelects.filter((sql) => sql.includes("task_id IN")).length).toBeGreaterThan(1);
    expect(timelineSelects.some((sql) => sql.includes("task_id = ? OR"))).toBe(false);
  });
});

describe("TaskEventRepository.findTimelinePage sqlite integration", () => {
  let sqliteLoadError: unknown = null;
  let db: Any = null;
  let repo: TaskEventRepository | null = null;

  beforeEach(async () => {
    sqliteLoadError = null;
    db = null;
    repo = null;
    try {
      const sqlite = await import("better-sqlite3");
      const Database = sqlite.default;
      db = new Database(":memory:");
      db.exec(`
        CREATE TABLE task_events (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          timestamp INTEGER NOT NULL,
          type TEXT NOT NULL,
          payload TEXT,
          schema_version INTEGER,
          event_id TEXT,
          seq INTEGER,
          ts INTEGER,
          status TEXT,
          step_id TEXT,
          group_id TEXT,
          actor TEXT,
          legacy_type TEXT
        );
      `);
      repo = new TaskEventRepository(db);
    } catch (error) {
      sqliteLoadError = error;
    }
  });

  afterEach(() => {
    db?.close?.();
  });

  function skipIfSqliteUnavailable(): boolean {
    if (!sqliteLoadError) return false;
    console.warn(
      "[task-event-repository-timeline-page] skipping sqlite integration:",
      sqliteLoadError instanceof Error ? sqliteLoadError.message : String(sqliteLoadError),
    );
    return true;
  }

  function insertSqliteEvent(input: { id: string; timestamp?: number; seq?: number }): void {
    db.prepare(`
      INSERT INTO task_events (
        id,
        task_id,
        timestamp,
        type,
        payload,
        schema_version,
        event_id,
        seq,
        ts,
        status,
        step_id,
        group_id,
        actor,
        legacy_type
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.id,
      "task-1",
      input.timestamp ?? 1000,
      "timeline_evidence_attached",
      JSON.stringify({ title: input.id }),
      2,
      input.id,
      input.seq ?? 10,
      input.timestamp ?? 1000,
      "completed",
      null,
      null,
      "assistant",
      "file_created",
    );
  }

  it("counts the tools and read files before a page, and only those", () => {
    if (skipIfSqliteUnavailable()) return;
    const add = (seq: number, legacyType: string, payload: unknown, taskId = "task-1") => {
      const id = `call-${taskId}-${seq}`;
      insertSqliteEvent({ id, seq });
      db.prepare(
        "UPDATE task_events SET type = 'timeline_step_updated', legacy_type = ?, payload = ?, task_id = ? WHERE id = ?",
      ).run(legacyType, JSON.stringify(payload), taskId, id);
    };
    const read = (path: string, toolUseId: string) => ({
      tool: "read_file",
      toolUseId,
      input: { path },
    });
    add(1, "tool_call", read("a.md", "1"));
    add(2, "tool_result", { tool: "read_file", toolUseId: "1" });
    add(3, "tool_call", { tool: "run_command", toolUseId: "2", input: { command: "ls" } });
    // The shell's own note about the same command is not a second call.
    add(4, "tool_call", { tool: "run_command", command: "ls", cwd: "/tmp" });
    add(5, "tool_call", read("b.md", "3"));
    add(6, "tool_call", read("c.md", "4"));
    add(7, "tool_call", read("other.md", "5"), "task-2");
    insertSqliteEvent({ id: "broken", seq: 1 });
    db.prepare(
      "UPDATE task_events SET legacy_type = 'tool_call', payload = '{' WHERE id = 'broken'",
    ).run();
    const before = { order: 6, timestamp: 1000, id: "call-task-1-6" };
    const expected = {
      tools: [
        { name: "read_file", count: 2, lastUsed: 1000 },
        { name: "run_command", count: 1, lastUsed: 1000 },
      ],
      readFiles: ["b.md", "a.md"],
    };
    expect(repo!.findToolUsageBefore("task-1", before)).toEqual(expected);
    // The row knows its place, also when the session was numbered after the page was read.
    expect(repo!.findToolUsageBefore("task-1", { ...before, order: 1000 })).toEqual(expected);
  });

  it("reads only through the first over-budget row and resumes from the last returned event", () => {
    if (skipIfSqliteUnavailable()) return;
    for (let seq = 1; seq <= 20; seq++) insertSqliteEvent({ id: `event-${seq}`, seq });
    const text = "é".repeat(12 * 1024);
    db.prepare("UPDATE task_events SET payload = ?").run(JSON.stringify({ text }));
    const request = {
      taskId: "task-1",
      limit: 16,
      byteLimit: 32 * 1024,
      singleEventByteLimit: 16 * 1024,
    };
    const first = repo!.findTimelinePage(request);
    expect(first.summary).toMatchObject({
      metadataRowCount: 3,
      truncatedEventCount: 2,
      largestEventPayloadBytes: Buffer.byteLength(JSON.stringify({ text })),
    });
    expect(first.events.map((event) => event.id)).toEqual(["event-19", "event-20"]);
    expect(first.nextCursor?.id).toBe("event-19");
    const older = repo!.findTimelinePage({ ...request, cursor: first.nextCursor });
    expect(older.summary.metadataRowCount).toBe(3);
    expect(older.events.map((event) => event.id)).toEqual(["event-17", "event-18"]);
    expect(db.inTransaction).toBe(false);
  });

  it("runs the stable cursor query against real sqlite when the native binding is loadable", () => {
    if (skipIfSqliteUnavailable()) return;
    insertSqliteEvent({ id: "evt-a" });
    insertSqliteEvent({ id: "evt-b" });
    insertSqliteEvent({ id: "evt-c" });

    const first = repo!.findTimelinePage({ taskId: "task-1", limit: 2 });
    const second = repo!.findTimelinePage({
      taskId: "task-1",
      limit: 2,
      cursor: first.nextCursor,
    });

    expect(first.events.map((event) => event.id)).toEqual(["evt-b", "evt-c"]);
    expect(second.events.map((event) => event.id)).toEqual(["evt-a"]);
  });

  it("limits a child's mixed output types together and respects a cursor without an ID", () => {
    if (skipIfSqliteUnavailable()) return;
    for (let seq = 1; seq <= 6; seq++) insertSqliteEvent({ id: "e-" + seq, seq, timestamp: seq });
    db.exec(`UPDATE task_events SET task_id = 'child' WHERE seq > 1;
      UPDATE task_events SET legacy_type = 'file_modified' WHERE seq IN (3,5);
      UPDATE task_events SET legacy_type = 'tool_call' WHERE seq = 6;`);
    const request = {
      taskId: "task-1",
      additionalTaskIds: ["child"],
      additionalTaskEventTypes: ["file_modified", "file_created", "file_modified"],
      limit: 3,
    };
    const page = repo!.findTimelinePage(request);
    expect(page.events.map((e) => e.id)).toEqual(["e-3", "e-4", "e-5"]);
    expect(page.nextCursor?.id).toBe("e-3");
    const older = repo!.findTimelinePage({ ...request, cursor: { order: 3, timestamp: 3 } });
    expect(older.events.map((e) => e.id)).toEqual(["e-1", "e-2"]);
  });

  it("resolves alternate IDs within scope and preserves chronology when IDs overlap", () => {
    if (skipIfSqliteUnavailable()) return;
    db.exec(`CREATE INDEX idx_task_events_alias
      ON task_events(event_id) WHERE event_id IS NOT NULL AND event_id IS NOT id`);
    insertSqliteEvent({ id: "shared", seq: 1 });
    insertSqliteEvent({ id: "later", seq: 2 });
    insertSqliteEvent({ id: "child", seq: 3 });
    insertSqliteEvent({ id: "legacy", seq: 4 });
    db.exec(`
      UPDATE task_events SET event_id = 'shared' WHERE id IN ('later','child');
      UPDATE task_events SET task_id = 'task-2' WHERE id = 'child';
      UPDATE task_events SET event_id = NULL WHERE id = 'legacy';
    `);
    expect(repo!.findEventCursorById("task-1", "shared")?.id).toBe("later");
    expect(repo!.findEventCursorById("task-2", "shared")?.id).toBe("child");
    expect(repo!.findEventCursorById("task-3", "shared")).toBeNull();
    expect(repo!.findEventCursorById("task-1", "legacy")?.id).toBe("legacy");
    const scope = { taskId: "task-3", additionalTaskIds: ["task-2"] };
    expect(repo!.findEventDetailById("shared", scope).event).toBeNull();
    expect(
      repo!.findEventDetailById("shared", {
        ...scope,
        additionalTaskEventTypes: ["tool_call"],
      }).event,
    ).toBeNull();
    expect(
      repo!.findEventDetailById("shared", {
        ...scope,
        additionalTaskEventTypes: ["file_created"],
      }).event?.id,
    ).toBe("child");
    const payload = JSON.stringify({ text: "é🎈" });
    db.prepare("UPDATE task_events SET payload = ?, event_id = 'alternate' WHERE id = 'later'").run(
      payload,
    );
    expect(repo!.findEventDetailById("alternate")).toMatchObject({
      event: { id: "later" },
      payloadBytes: Buffer.byteLength(payload),
    });
    expect(repo!.findEventDetailById("shared", { taskId: "task-1" }).event?.id).toBe("shared");
  });

  it("seeks directly to a scoped message by event UUID or physical row ID", () => {
    if (skipIfSqliteUnavailable()) return;
    db.transaction(() => {
      for (let i = 0; i < 1850; i++) {
        insertSqliteEvent({ id: `row-${String(i).padStart(4, "0")}`, seq: i });
      }
    })();
    db.prepare("UPDATE task_events SET event_id = ? WHERE id = ?").run("uuid-old", "row-0008");
    for (const id of ["row-0008", "uuid-old"]) {
      const page = repo!.findTimelinePage({ taskId: "task-1", aroundEventId: id, limit: 5 });
      expect(page.resolvedAnchorId).toBe("row-0008");
      expect(page.events.map((e) => e.id)).toEqual([
        "row-0006",
        "row-0007",
        "row-0008",
        "row-0009",
        "row-0010",
      ]);
    }
    const inaccessible = repo!.findTimelinePage({
      taskId: "other",
      additionalTaskIds: ["task-1"],
      aroundEventId: "uuid-old",
    });
    expect(inaccessible).toMatchObject({ resolvedAnchorId: null, events: [], nextCursor: null });
  });
});

type FakeTaskEventRow = {
  id: string;
  task_id: string;
  timestamp: number;
  type: string;
  payload: string;
  payload_bytes: number;
  schema_version: number;
  event_id: string;
  seq: number;
  ts: number;
  status: string;
  step_id: string | null;
  group_id: string | null;
  actor: string;
  legacy_type: string;
  timeline_order?: number;
};

class FakeTaskEventDb {
  rows: FakeTaskEventRow[] = [];
  preparedSqls: string[] = [];

  prepare(sql: string): {
    all: (...args: unknown[]) => FakeTaskEventRow[];
    iterate: (...args: unknown[]) => Iterable<FakeTaskEventRow>;
    get: (...args: unknown[]) => FakeTaskEventRow | undefined;
  } {
    this.preparedSqls.push(sql);
    return {
      all: (...args: unknown[]) => this.selectRows(sql, args),
      iterate: (...args: unknown[]) => this.selectRows(sql, args),
      get: (...args: unknown[]) => {
        if (
          sql.includes("WHERE task_id = ?") &&
          sql.includes("COALESCE(legacy_type, type) IN (?)")
        ) {
          const taskId = String(args[0] ?? "");
          const type = String(args[1] ?? "");
          return this.rows
            .filter((row) => row.task_id === taskId && (row.legacy_type || row.type) === type)
            .map((row) => ({ ...row, timeline_order: row.seq ?? row.timestamp }))
            .sort((a, b) => {
              const orderDelta = (b.timeline_order ?? 0) - (a.timeline_order ?? 0);
              if (orderDelta !== 0) return orderDelta;
              const timestampDelta = b.timestamp - a.timestamp;
              if (timestampDelta !== 0) return timestampDelta;
              return b.id.localeCompare(a.id);
            })[0];
        }
        const id = String(args[0] ?? "");
        const row = this.rows.find((candidate) => candidate.id === id || candidate.event_id === id);
        if (!row || !sql.includes("AND task_id")) return row;
        if (sql.includes("task_id = ?")) {
          return row.task_id === String(args[2] ?? "") ? row : undefined;
        }
        const taskIdInMatch = sql.match(/task_id IN \(([^)]*)\)/);
        const typeMatch = sql.match(/COALESCE\(legacy_type, type\) IN \(([^)]*)\)/);
        const taskIdCount = (taskIdInMatch?.[1]?.match(/\?/g) ?? []).length;
        const typeCount = (typeMatch?.[1]?.match(/\?/g) ?? []).length;
        const taskIds = args.slice(2, 2 + taskIdCount).map(String);
        const types = args.slice(2 + taskIdCount, 2 + taskIdCount + typeCount).map(String);
        return taskIds.includes(row.task_id) && types.includes(row.legacy_type || row.type)
          ? row
          : undefined;
      },
    };
  }

  private selectRows(sql: string, args: unknown[]): FakeTaskEventRow[] {
    const limit = Number(args[args.length - 1]) || 100;
    const countPlaceholders = (pattern: RegExp): number => {
      const match = sql.match(pattern);
      return (match?.[1]?.match(/\?/g) ?? []).length;
    };
    const taskIdInCount = countPlaceholders(/task_id IN \(([^)]*)\)/);
    const typeCount = countPlaceholders(/COALESCE\(legacy_type, type\) IN \(([^)]*)\)/);
    const scopedTaskIds =
      taskIdInCount > 0 ? args.slice(0, taskIdInCount).map(String) : [String(args[0] ?? "")];
    const scopedTypes =
      typeCount > 0 ? args.slice(taskIdInCount, taskIdInCount + typeCount).map(String) : [];
    const cursorStart = taskIdInCount > 0 ? taskIdInCount + typeCount : 1;
    const hasStableCursor = sql.includes("AND id < ?");
    const hasLegacyCursor = !hasStableCursor && sql.includes("timestamp < ?");
    // An id cursor re-resolves its position from the anchor row (falling back to the
    // cursor's values when the row is gone): args are (id, task, order) twice, then
    // (id, task, timestamp) twice, then the id.
    const anchored = hasStableCursor && sql.includes("a.id = ? AND a.task_id = ?");
    const anchorRow = anchored
      ? this.rows.find(
          (row) =>
            row.id === String(args[cursorStart]) && row.task_id === String(args[cursorStart + 1]),
        )
      : undefined;
    const cursorOrder = anchored
      ? anchorRow
        ? (anchorRow.seq ?? anchorRow.timestamp)
        : Number(args[cursorStart + 2])
      : hasStableCursor || hasLegacyCursor
        ? Number(args[cursorStart])
        : null;
    const cursorTimestamp = anchored
      ? anchorRow
        ? anchorRow.timestamp
        : Number(args[cursorStart + 8])
      : hasStableCursor || hasLegacyCursor
        ? Number(args[cursorStart + 2])
        : null;
    const cursorId = anchored
      ? String(args[cursorStart + 12] ?? "")
      : hasStableCursor
        ? String(args[cursorStart + 4] ?? "")
        : null;

    return this.rows
      .filter((row) => {
        if (!scopedTaskIds.includes(row.task_id)) return false;
        return scopedTypes.length === 0 || scopedTypes.includes(row.legacy_type || row.type);
      })
      .filter((row) => {
        if (cursorOrder === null || cursorTimestamp === null) return true;
        const order = row.seq ?? row.timestamp;
        if (order < cursorOrder) return true;
        if (order !== cursorOrder) return false;
        if (row.timestamp < cursorTimestamp) return true;
        if (!cursorId) return false;
        return row.timestamp === cursorTimestamp && row.id < cursorId;
      })
      .map((row) => ({ ...row, timeline_order: row.seq ?? row.timestamp }))
      .sort((a, b) => {
        const orderDelta = (b.timeline_order ?? 0) - (a.timeline_order ?? 0);
        if (orderDelta !== 0) return orderDelta;
        const timestampDelta = b.timestamp - a.timestamp;
        if (timestampDelta !== 0) return timestampDelta;
        return b.id.localeCompare(a.id);
      })
      .slice(0, limit);
  }
}
