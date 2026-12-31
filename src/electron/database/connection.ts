import type Database from "better-sqlite3";
import path from "path";

/**
 * Connection setup shared by the host `DatabaseManager` and the database worker
 * (async SQLite migration plan, DB2). Kept free of Electron and settings imports so
 * the worker can load it.
 */

export const DATABASE_FILE_NAME = "cowork-os.db";

/** Busy timeout for the host connection, which has no scheduler to retry lock conflicts. */
export const HOST_BUSY_TIMEOUT_MS = 5_000;

/** WAL size, in 4 KB pages, at which SQLite copies it into the database (default 1,000). */
export const WAL_CHECKPOINT_PAGES = 4_000;

export function resolveDatabasePath(userDataDir: string): string {
  return path.join(userDataDir, DATABASE_FILE_NAME);
}

/**
 * Apply the connection-local settings every writable connection needs. Pragmas are
 * per connection, so a worker must call this for its own handle.
 */
export function applyConnectionPragmas(
  db: Database.Database,
  options: { busyTimeoutMs: number },
): void {
  // The lock wait first (DB6): switching the journal mode needs a lock, and without a
  // busy timeout a second process opening the profile at the same moment fails at once
  // with SQLITE_BUSY instead of waiting.
  db.pragma(`busy_timeout = ${Math.max(0, Math.floor(options.busyTimeoutMs))}`);
  db.pragma("journal_mode = WAL");
  // Explicit durability level (async SQLite plan, decision 9). Without it the level
  // depends on history: FULL for the run that creates the database, NORMAL afterwards.
  // NORMAL in WAL mode survives process crashes; power loss can drop the latest commits.
  db.pragma("synchronous = NORMAL");
  // Copy the WAL into the database after 16 MB instead of 4 MB. Every event touches the
  // same few dozen index pages, and each copy writes and syncs them again. The WAL file
  // stays larger in return, and a power loss can drop somewhat more of the latest commits.
  db.pragma(`wal_autocheckpoint = ${WAL_CHECKPOINT_PAGES}`);
}

/**
 * Keep SQLite's undo data for nested transactions in memory. By default it goes to a
 * temporary file once it passes 64 KB, which every timeline batch does, and that file was
 * about a third of all writes in a busy session. Call this once the schema is ready:
 * index builds in migrations, and VACUUM, need temporary space as large as the data and
 * must keep using files.
 */
export function keepTemporaryDataInMemory(db: Database.Database): void {
  db.pragma("temp_store = MEMORY");
}

/** Send temporary data back to files, for work whose size follows the whole database. */
export function keepTemporaryDataInFiles(db: Database.Database): void {
  db.pragma("temp_store = FILE");
}
