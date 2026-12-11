/**
 * The local-embedding tokenizer used to delete every character outside `[a-z0-9_-]`, and
 * later kept dotless ı apart from i. Post-startup maintenance drops, once, the embeddings
 * it wrote for non-ASCII text, so the memory backfill recomputes them with the current
 * tokenizer, and re-embeds markdown index chunks that contain ı.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalEmbedding } from "../../memory/markdown-index-sql";
import { findMissingEmbeddingRows } from "../../memory/memory-embedding-cache";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const Probe = module.default;
      const probe = new Probe(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("DatabaseManager legacy non-ASCII embedding drop", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-legacy-embedding-drop-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
  });

  afterEach(() => {
    if (previousUserDataDir === undefined) {
      delete process.env.COWORK_USER_DATA_DIR;
    } else {
      process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("drops them once and leaves them to the memory backfill", async () => {
    const { DatabaseManager } = await import("../schema");
    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    try {
      db.prepare(
        "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES ('ws-1', 'Test', ?, 1, '{}')",
      ).run(tmpDir);
      const insertMemory = db.prepare(
        `INSERT INTO memories (id, workspace_id, type, content, summary, created_at, updated_at)
         VALUES (?, 'ws-1', 'insight', ?, ?, 10, 10)`,
      );
      const insertEmbedding = db.prepare(
        "INSERT INTO memory_embeddings (memory_id, workspace_id, embedding, updated_at) VALUES (?, 'ws-1', '[1,0]', 10)",
      );
      insertMemory.run("ascii", "Deploy the release on Tuesday", "Release plan");
      insertMemory.run("turkish", "Öğrenci işleri toplantısı salı günü", null);
      insertEmbedding.run("ascii");
      insertEmbedding.run("turkish");

      const embedded = () =>
        (
          db.prepare("SELECT memory_id FROM memory_embeddings ORDER BY memory_id").all() as Array<{
            memory_id: string;
          }>
        ).map((row) => row.memory_id);
      const flag = () =>
        (
          db
            .prepare(
              "SELECT value FROM maintenance_state WHERE key = 'local_embedding_unicode_tokenizer_v2_completed'",
            )
            .get() as { value: string } | undefined
        )?.value;

      expect(flag()).toBeUndefined();
      await manager.runPostStartupMaintenance();

      expect(embedded()).toEqual(["ascii"]);
      expect(flag()).toBe("1");
      // The memory backfill now sees the Turkish memory as missing its embedding.
      expect(findMissingEmbeddingRows(db, "ws-1", 10).map((row) => row.memoryId)).toEqual([
        "turkish",
      ]);

      // An embedding written afterwards comes from the new tokenizer and is kept.
      insertEmbedding.run("turkish");
      await manager.runPostStartupMaintenance();
      expect(embedded()).toEqual(["ascii", "turkish"]);
    } finally {
      manager.close();
    }
  });

  it("runs once more where the v1 step completed, since ı now folds to i", async () => {
    const { DatabaseManager } = await import("../schema");
    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    try {
      db.prepare(
        "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES ('ws-1', 'Test', ?, 1, '{}')",
      ).run(tmpDir);
      db.prepare(
        `INSERT INTO maintenance_state (key, value, updated_at)
         VALUES ('local_embedding_unicode_tokenizer_v1_completed', '1', 1)`,
      ).run();
      const insertMemory = db.prepare(
        `INSERT INTO memories (id, workspace_id, type, content, summary, created_at, updated_at)
         VALUES (?, 'ws-1', 'insight', ?, NULL, 10, 10)`,
      );
      const insertEmbedding = db.prepare(
        "INSERT INTO memory_embeddings (memory_id, workspace_id, embedding, updated_at) VALUES (?, 'ws-1', '[1,0]', 10)",
      );
      insertMemory.run("ascii", "Quarterly planning notes");
      insertMemory.run("dotless", "Iğdır şubesi çalışan listesi");
      insertEmbedding.run("ascii");
      insertEmbedding.run("dotless");

      const insertChunk = db.prepare(
        `INSERT INTO memory_markdown_chunks
           (id, workspace_id, path, start_line, end_line, text, embedding, mtime, updated_at)
         VALUES (?, 'ws-1', 'notes.md', 1, 2, ?, '[0]', 5, 5)`,
      );
      insertChunk.run("chunk-dotless", "Iğdır şubesindeki çalışanlar");
      insertChunk.run("chunk-accented", "Öğrenci işleri müdürlüğü");
      insertChunk.run("chunk-ascii", "Quarterly planning notes");
      const chunks = () =>
        db
          .prepare("SELECT id, embedding, updated_at FROM memory_markdown_chunks ORDER BY id")
          .all() as Array<{ id: string; embedding: string; updated_at: number }>;

      await manager.runPostStartupMaintenance();

      expect(
        (
          db.prepare("SELECT memory_id FROM memory_embeddings").all() as Array<{
            memory_id: string;
          }>
        ).map((row) => row.memory_id),
      ).toEqual(["ascii"]);
      const [accented, ascii, dotless] = chunks();
      expect(dotless.id).toBe("chunk-dotless");
      expect(JSON.parse(dotless.embedding)).toEqual(
        createLocalEmbedding("Iğdır şubesindeki çalışanlar"),
      );
      expect(dotless.updated_at).toBeGreaterThan(5);
      // Text without ı embeds as before and is left alone.
      expect([accented.embedding, accented.updated_at]).toEqual(["[0]", 5]);
      expect([ascii.embedding, ascii.updated_at]).toEqual(["[0]", 5]);
      // The chunk text itself is never rewritten.
      expect(
        db.prepare("SELECT text FROM memory_markdown_chunks WHERE id = 'chunk-dotless'").get(),
      ).toEqual({ text: "Iğdır şubesindeki çalışanlar" });

      // Completed: a later start changes nothing.
      insertEmbedding.run("dotless");
      db.prepare(
        "UPDATE memory_markdown_chunks SET embedding = '[0]' WHERE id = 'chunk-dotless'",
      ).run();
      await manager.runPostStartupMaintenance();
      expect(db.prepare("SELECT COUNT(*) AS count FROM memory_embeddings").get()).toEqual({
        count: 2,
      });
      expect(chunks()[2].embedding).toBe("[0]");
      expect(db.prepare("SELECT COUNT(*) AS count FROM memories").get()).toEqual({ count: 2 });
    } finally {
      manager.close();
    }
  });
});
