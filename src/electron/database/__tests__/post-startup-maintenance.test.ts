import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { DATABASE_COMMANDS } from "../async/commands";
import { createLocalEmbedding } from "../../memory/markdown-index-sql";
import {
  deleteOrphanTaskEventsChunk,
  dropLegacyNonAsciiEmbeddingsRange,
  recomputeDotlessIMarkdownEmbeddingsRange,
} from "../post-startup-maintenance";

describe("bounded orphan event cleanup", () => {
  let db: Database.Database;
  afterEach(() => db?.close());

  function seed(rows: Array<{ rowid: number; taskId: string }>) {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY);
      CREATE TABLE task_events (id TEXT PRIMARY KEY, task_id TEXT, payload TEXT);
      INSERT INTO tasks VALUES ('existing');
    `);
    const insert = db.prepare(
      "INSERT INTO task_events (rowid, id, task_id, payload) VALUES (?, ?, ?, ?)",
    );
    for (const row of rows) insert.run(row.rowid, `event-${row.rowid}`, row.taskId, "TEST DATA");
  }

  it("advances through valid events without searching later chunks for an orphan", () => {
    seed(
      Array.from({ length: 8 }, (_, index) => ({
        rowid: index + 1,
        taskId: index === 7 ? "missing" : "existing",
      })),
    );
    expect(deleteOrphanTaskEventsChunk(db, 0, 3)).toEqual({
      deleted: 0,
      nextRowid: 3,
      done: false,
    });
    expect(db.prepare("SELECT 1 FROM task_events WHERE rowid = 8").get()).toBeDefined();
    expect(deleteOrphanTaskEventsChunk(db, 3, 3)).toEqual({
      deleted: 0,
      nextRowid: 6,
      done: false,
    });
    expect(deleteOrphanTaskEventsChunk(db, 6, 3)).toEqual({ deleted: 1, nextRowid: 8, done: true });
    expect(db.prepare("SELECT COUNT(*) AS count FROM task_events").get()).toEqual({ count: 7 });
    expect(deleteOrphanTaskEventsChunk(db, 8, 3)).toEqual({ deleted: 0, nextRowid: 8, done: true });
  });

  it("handles rowid gaps, deleted boundary rows, and an exact final chunk", () => {
    seed([
      { rowid: 2, taskId: "missing" },
      { rowid: 100, taskId: "missing" },
      { rowid: 1000, taskId: "existing" },
      { rowid: 10000, taskId: "missing" },
    ]);
    expect(deleteOrphanTaskEventsChunk(db, 0, 2)).toEqual({
      deleted: 2,
      nextRowid: 100,
      done: false,
    });
    expect(deleteOrphanTaskEventsChunk(db, 100, 2)).toEqual({
      deleted: 1,
      nextRowid: 10000,
      done: false,
    });
    expect(deleteOrphanTaskEventsChunk(db, 10000, 2)).toEqual({
      deleted: 0,
      nextRowid: 10000,
      done: true,
    });
    expect(db.prepare("SELECT rowid FROM task_events").all()).toEqual([{ rowid: 1000 }]);
  });
});

describe("dropping local embeddings of non-ASCII text", () => {
  let db: Database.Database;
  afterEach(() => db?.close());

  function seedMemories(rows: Array<{ id: string; content: string; summary?: string }>) {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE memories (id TEXT PRIMARY KEY, content TEXT NOT NULL, summary TEXT);
      CREATE TABLE memory_embeddings (
        memory_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        embedding TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    const insertMemory = db.prepare("INSERT INTO memories (id, content, summary) VALUES (?, ?, ?)");
    const insertEmbedding = db.prepare(
      "INSERT INTO memory_embeddings (memory_id, workspace_id, embedding, updated_at) VALUES (?, 'ws', '[]', 1)",
    );
    for (const row of rows) {
      insertMemory.run(row.id, row.content, row.summary ?? null);
      insertEmbedding.run(row.id);
    }
  }

  const embeddedMemoryIds = () =>
    (
      db.prepare("SELECT memory_id FROM memory_embeddings ORDER BY rowid").all() as Array<{
        memory_id: string;
      }>
    ).map((row) => row.memory_id);

  it("drops a memory embedding when the content or the summary has a non-ASCII character", () => {
    seedMemories([
      { id: "ascii", content: "Deploy plan:\n\t- re-run the migration", summary: "Deploy plan" },
      { id: "turkish", content: "Öğrenci işleri toplantısı salı günü" },
      { id: "turkish-summary", content: "meeting notes", summary: "Toplantı notları" },
      { id: "cjk", content: "新製品の発表計画" },
      { id: "no-summary", content: "plain ASCII, no summary" },
    ]);

    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 0, 100)).toEqual({
      deleted: 3,
      nextRowid: 5,
      done: true,
    });
    expect(embeddedMemoryIds()).toEqual(["ascii", "no-summary"]);
    expect(db.prepare("SELECT COUNT(*) AS count FROM memories").get()).toEqual({ count: 5 });
    // Nothing is left to drop on a second pass.
    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 0, 100).deleted).toBe(0);
  });

  it("walks the embeddings in rowid chunks", () => {
    seedMemories([
      { id: "m1", content: "şehir planı" },
      { id: "m2", content: "city plan" },
      { id: "m3", content: "ödeme çizelgesi" },
      { id: "m4", content: "payment schedule" },
    ]);

    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 0, 2)).toEqual({
      deleted: 1,
      nextRowid: 2,
      done: false,
    });
    expect(embeddedMemoryIds()).toEqual(["m2", "m3", "m4"]);
    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 2, 2)).toEqual({
      deleted: 1,
      nextRowid: 4,
      done: false,
    });
    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 4, 2)).toEqual({
      deleted: 0,
      nextRowid: 4,
      done: true,
    });
    expect(embeddedMemoryIds()).toEqual(["m2", "m4"]);
  });

  it("drops a mailbox embedding only when a search record can rebuild it", () => {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE mailbox_search_records (
        id INTEGER PRIMARY KEY,
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        subject TEXT,
        sender TEXT,
        body TEXT,
        attachment_filename TEXT,
        attachment_text TEXT,
        UNIQUE (record_type, record_id)
      );
      CREATE TABLE mailbox_search_embeddings (
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        snippet TEXT NOT NULL,
        PRIMARY KEY (record_type, record_id)
      );
      INSERT INTO mailbox_search_records (record_type, record_id, subject, sender, body, attachment_filename, attachment_text)
      VALUES
        ('message', 'ascii', 'Invoice 42', 'billing@example.com', 'Please find the invoice attached.', NULL, NULL),
        ('message', 'turkish-body', 'Invoice 42', 'billing@example.com', 'Fatura ektedir, iyi çalışmalar.', NULL, NULL),
        ('attachment', 'turkish-file', NULL, NULL, NULL, 'sözleşme.pdf', 'contract text');
      INSERT INTO mailbox_search_embeddings (record_type, record_id, snippet)
      VALUES
        ('message', 'ascii', 'Invoice 42'),
        ('message', 'turkish-body', 'Invoice 42'),
        ('attachment', 'turkish-file', 'contract text'),
        ('message', 'no-record', 'Toplantı daveti');
    `);

    expect(dropLegacyNonAsciiEmbeddingsRange(db, "mailbox", 0, 100)).toEqual({
      deleted: 2,
      nextRowid: 4,
      done: true,
    });
    expect(
      db.prepare("SELECT record_id FROM mailbox_search_embeddings ORDER BY rowid").all(),
    ).toEqual([{ record_id: "ascii" }, { record_id: "no-record" }]);
  });

  it("is done at once when a table is missing", () => {
    db = new Database(":memory:");
    db.exec("CREATE TABLE memory_embeddings (memory_id TEXT PRIMARY KEY)");
    expect(dropLegacyNonAsciiEmbeddingsRange(db, "memory", 0, 100)).toEqual({
      deleted: 0,
      nextRowid: 0,
      done: true,
    });
    expect(dropLegacyNonAsciiEmbeddingsRange(db, "mailbox", 7, 100)).toEqual({
      deleted: 0,
      nextRowid: 7,
      done: true,
    });
  });

  it("rejects an unknown store or an oversized span as a worker command", () => {
    seedMemories([{ id: "turkish", content: "ışık" }]);
    const command = DATABASE_COMMANDS["maintenance.dropLegacyNonAsciiEmbeddingsRange"];

    expect(() => command.run(db, { target: "tasks" as never, afterRowid: 0, span: 10 })).toThrow(
      /target must be one of/,
    );
    expect(() => command.run(db, { target: "memory", afterRowid: 0, span: 1_000_000 })).toThrow();
    expect(command.run(db, { target: "memory", afterRowid: 0, span: 10 })).toEqual({
      deleted: 1,
      nextRowid: 1,
      done: true,
    });
  });
});

describe("re-embedding markdown index chunks with dotless ı", () => {
  let db: Database.Database;
  afterEach(() => db?.close());

  function seedChunks(texts: string[]) {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE memory_markdown_chunks (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        embedding TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    const insert = db.prepare(
      "INSERT INTO memory_markdown_chunks (id, text, embedding, updated_at) VALUES (?, ?, '[0]', 1)",
    );
    texts.forEach((text, index) => insert.run(`c${index + 1}`, text));
  }

  const embeddings = () =>
    (
      db.prepare("SELECT id, embedding FROM memory_markdown_chunks ORDER BY rowid").all() as Array<{
        id: string;
        embedding: string;
      }>
    ).map((row) => [row.id, row.embedding]);

  it("recomputes only chunks containing ı, in rowid chunks", () => {
    seedChunks(["ığdır ışığı", "city plan", "IĞDIR", "Öğrenci işleri"]);

    expect(recomputeDotlessIMarkdownEmbeddingsRange(db, 0, 2)).toEqual({
      updated: 1,
      nextRowid: 2,
      done: false,
    });
    expect(recomputeDotlessIMarkdownEmbeddingsRange(db, 2, 2)).toEqual({
      updated: 0,
      nextRowid: 4,
      done: false,
    });
    expect(recomputeDotlessIMarkdownEmbeddingsRange(db, 4, 2)).toEqual({
      updated: 0,
      nextRowid: 4,
      done: true,
    });
    expect(embeddings()).toEqual([
      ["c1", JSON.stringify(createLocalEmbedding("ığdır ışığı"))],
      ["c2", "[0]"],
      ["c3", "[0]"],
      ["c4", "[0]"],
    ]);
  });

  it("is done at once when the table is missing", () => {
    db = new Database(":memory:");
    expect(recomputeDotlessIMarkdownEmbeddingsRange(db, 3, 100)).toEqual({
      updated: 0,
      nextRowid: 3,
      done: true,
    });
  });

  it("validates its arguments as a worker command", () => {
    seedChunks(["ılık su"]);
    const command = DATABASE_COMMANDS["maintenance.recomputeDotlessIMarkdownEmbeddingsRange"];

    expect(() => command.run(db, { afterRowid: -1, span: 10 })).toThrow();
    expect(() => command.run(db, { afterRowid: 0, span: 1_000_000 })).toThrow();
    expect(command.run(db, { afterRowid: 0, span: 10 })).toEqual({
      updated: 1,
      nextRowid: 1,
      done: true,
    });
  });
});
