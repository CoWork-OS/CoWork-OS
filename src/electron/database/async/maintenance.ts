import type Database from "better-sqlite3";
import { HOST_BUSY_TIMEOUT_MS } from "../connection";
import { setMaintenanceStateValue } from "../post-startup-maintenance";
import { getMaintenanceStateValue } from "../profile-lifecycle";
import {
  deleteOrphanWorkSessionsChunk,
  pruneWorkSessionItemsBatch,
  slimWorkSessionSnapshotsRange,
  type WorkSessionItemCursor,
} from "../work-session-retention-sql";
import type { StorageStats } from "./commands";
import { DatabaseClient } from "./DatabaseClient";

/**
 * Maintenance through the database worker, the DB2 pilot domain. Each batch is a
 * separate bounded write command, so other commands interleave between batches and
 * the host thread never runs the deletes.
 */
export async function pruneTaskEventsWithWorker(
  client: DatabaseClient,
  retentionDays: number,
  batchSize = 500,
): Promise<number> {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let deleted = 0;
  for (;;) {
    // Deleting by predicate is idempotent, so a batch with an unknown outcome is
    // reconciled simply by running the next one.
    const result = await client.execute("maintenance.pruneTaskEventsBatch", { cutoff, batchSize });
    deleted += result.deleted;
    if (result.deleted < batchSize) return deleted;
  }
}

const SNAPSHOT_REFERENCE_STATE_KEY = "work_session_snapshot_reference_v1_completed";
/** Small, because one item of an old session can hold a whole conversation. */
const WORK_SESSION_CHUNK = 200;

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * The migration of databases written up to 0.5.70, where deleting a task left its work
 * session behind and every conversation snapshot was stored a second time in it. It runs
 * with the daily maintenance rather than when the schema opens, in short chunks in the
 * worker (or on the host, yielding between them), so a large database never holds up a
 * start. Stopping midway is safe: the next run continues with what is left. Orphans are
 * looked for on every run, because an older version opening the database can leave new ones.
 */
export async function cleanUpWorkSessions(
  client: DatabaseClient | null,
  host: Database.Database,
): Promise<{ sessions: number; items: number; snapshots: number }> {
  const removed = { sessions: 0, items: 0, snapshots: 0 };
  while (client || host.open) {
    const chunk = client
      ? await client.execute("maintenance.deleteOrphanWorkSessionsChunk", {
          limit: WORK_SESSION_CHUNK,
        })
      : host.transaction(() => deleteOrphanWorkSessionsChunk(host, WORK_SESSION_CHUNK)).immediate();
    removed.sessions += chunk.sessions;
    removed.items += chunk.items;
    if (chunk.done) break;
    await yieldToEventLoop();
  }

  if (!host.open || getMaintenanceStateValue(host, SNAPSHOT_REFERENCE_STATE_KEY) === "1") {
    return removed;
  }
  let after: WorkSessionItemCursor = { sessionId: "", sequence: 0 };
  while (client || host.open) {
    const from = after;
    const chunk = client
      ? await client.execute("maintenance.slimWorkSessionSnapshotsRange", {
          after: from,
          span: WORK_SESSION_CHUNK,
        })
      : host
          .transaction(() => slimWorkSessionSnapshotsRange(host, from, WORK_SESSION_CHUNK))
          .immediate();
    removed.snapshots += chunk.updated;
    after = chunk.next;
    if (chunk.done) {
      if (client) {
        await client.execute("maintenance.setState", {
          key: SNAPSHOT_REFERENCE_STATE_KEY,
          value: "1",
        });
      } else {
        setMaintenanceStateValue(host, SNAPSHOT_REFERENCE_STATE_KEY, "1");
      }
      break;
    }
    await yieldToEventLoop();
  }
  return removed;
}

/**
 * Delete the work-session copies of the events pruned above, in batches of `batchSize`: in
 * the worker when this run has one, otherwise on the host with the event loop running
 * between batches.
 */
export async function pruneWorkSessionItems(
  client: DatabaseClient | null,
  host: Database.Database,
  retentionDays: number,
  batchSize = 500,
): Promise<number> {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let deleted = 0;
  while (client || host.open) {
    const batch = client
      ? (await client.execute("maintenance.pruneWorkSessionItemsBatch", { cutoff, batchSize }))
          .deleted
      : pruneWorkSessionItemsBatch(host, cutoff, batchSize);
    deleted += batch;
    if (batch < batchSize) break;
    await yieldToEventLoop();
  }
  return deleted;
}

/** How long a VACUUM may take, and how long the app's own writes wait for it. */
const VACUUM_DEADLINE_MS = 10 * 60_000;

/**
 * VACUUM in a worker started for it, when at least `thresholdMb` is free. The app's thread
 * and its reads keep running (measured: 1.6 s for 400 MB of data, 5 s for 1.5 GB). Writes
 * still wait for the lock, wherever VACUUM runs, so call this only while no task is active;
 * a write in that window, on the host or through `appClient`, waits instead of failing.
 */
export async function vacuumInWorker(
  host: Database.Database,
  appClient: DatabaseClient,
  thresholdMb: number,
  options: { workerPath?: string } = {},
): Promise<boolean> {
  const freePages = Number(host.pragma("freelist_count", { simple: true }));
  const pageSize = Number(host.pragma("page_size", { simple: true }));
  if ((freePages * pageSize) / (1024 * 1024) < thresholdMb) return false;
  const client = await DatabaseClient.start({
    dbPath: host.name,
    requiredTables: [],
    maxRestarts: 0,
    ...options,
  });
  try {
    host.pragma(`busy_timeout = ${VACUUM_DEADLINE_MS}`);
    await appClient.withMinimumDeadline(VACUUM_DEADLINE_MS, () =>
      client.execute("maintenance.vacuum", undefined, { deadlineMs: VACUUM_DEADLINE_MS }),
    );
    return true;
  } finally {
    if (host.open) host.pragma(`busy_timeout = ${HOST_BUSY_TIMEOUT_MS}`);
    await client.close();
  }
}

export function readStorageStats(client: DatabaseClient): Promise<StorageStats> {
  return client.execute("maintenance.storageStats", undefined);
}
