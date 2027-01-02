/**
 * A small program of its own that copies a profile folder for an export. ProfileManager starts it.
 *
 * It must not run inside the app. Closing any handle on a file drops all locks the same process
 * holds on it, and SQLite relies on those: after a plain copy inside the app, another CoWork OS
 * process can delete the log of an open database, and what the app writes next is lost to it.
 * That includes pauses of connector writes.
 *
 * It uses nothing but Node, so that it also starts from source in the tests.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

const [source, destination, ...left] = process.argv.slice(2);
const LOCK_WAIT_MS = 5_000;
// One step for the whole file, so a write in between doesn't make the copy start again.
const PAGES_PER_STEP = 0x7fffffff;

/** The app's own databases lie at the top of the profile. */
const databases = fs
  .readdirSync(source, { withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(db|sqlite)$/.test(entry.name))
  .map((entry) => entry.name);
const sideFilesOf = (name: string) => ["-wal", "-shm", "-journal"].map((end) => name + end);
const apart = new Set(databases.flatMap((name) => [name, ...sideFilesOf(name)]));

/** SQLite's own copy is of one moment, also while the app writes. */
async function copyDatabase(name: string): Promise<void> {
  const from = path.join(source, name);
  const to = path.join(destination, name);
  try {
    const database = new DatabaseSync(from, { timeout: LOCK_WAIT_MS });
    try {
      await backup(database, to, { rate: PAGES_PER_STEP });
    } finally {
      database.close();
    }
    fs.chmodSync(to, fs.statSync(from).mode);
  } catch {
    // Not a database, or a damaged one. The export still takes the files as they are.
    for (const file of [name, ...sideFilesOf(name)]) {
      fs.rmSync(path.join(destination, file), { force: true });
      if (fs.existsSync(path.join(source, file)))
        fs.copyFileSync(path.join(source, file), path.join(destination, file));
    }
  }
}

async function main(): Promise<void> {
  const skipped = new Set([...left, ...apart].map((name) => path.resolve(source, name)));
  await fs.promises.cp(source, destination, {
    recursive: true,
    errorOnExist: true,
    filter: (file) => !skipped.has(path.resolve(file)),
  });
  for (const name of databases) await copyDatabase(name);
}

main().catch((error: unknown) => {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
