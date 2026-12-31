import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATABASE_COMMANDS } from "../async/commands";
import { keepTemporaryDataInMemory, WAL_CHECKPOINT_PAGES } from "../connection";
import { TaskEventRepository } from "../repositories";
import { DatabaseManager } from "../schema";

const TEMP_FILE = 1;
const TEMP_MEMORY = 2;

// These settings decide how much a busy session writes to the disk.
describe("connection settings", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-connection-"));
    process.env.COWORK_USER_DATA_DIR = dir;
  });

  afterEach(() => {
    delete process.env.COWORK_USER_DATA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps temporary data in memory once the schema is ready", () => {
    const created = new DatabaseManager();
    const dbPath = created.getDatabasePath();
    const settings = (db: Database.Database) => [
      db.pragma("temp_store", { simple: true }),
      db.pragma("wal_autocheckpoint", { simple: true }),
    ];
    expect(settings(created.getDatabase())).toEqual([TEMP_MEMORY, WAL_CHECKPOINT_PAGES]);
    created.close();

    const reopened = new DatabaseManager({ dbPath, schemaInitialized: true });
    expect(settings(reopened.getDatabase())).toEqual([TEMP_MEMORY, WAL_CHECKPOINT_PAGES]);
    reopened.close();
  });

  it("builds the VACUUM copy in files, not in memory", () => {
    const db = new Database(path.join(dir, "vacuum.db"));
    keepTemporaryDataInMemory(db);
    DATABASE_COMMANDS["maintenance.vacuum"].run(db);
    expect(db.pragma("temp_store", { simple: true })).toBe(TEMP_FILE);
    db.close();
  });

  it("does the same for the VACUUM on the host, then goes back to memory", () => {
    const db = new Database(path.join(dir, "host-vacuum.db"));
    keepTemporaryDataInMemory(db);
    const during: unknown[] = [];
    const exec = db.exec.bind(db);
    db.exec = (sql: string) => {
      during.push(sql, db.pragma("temp_store", { simple: true }));
      return exec(sql);
    };
    expect(new TaskEventRepository(db).vacuumIfNeeded(0)).toBe(true);
    expect(during).toEqual(["VACUUM", TEMP_FILE]);
    expect(db.pragma("temp_store", { simple: true })).toBe(TEMP_MEMORY);
    db.close();
  });
});
