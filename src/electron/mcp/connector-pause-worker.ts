import type { MessagePort } from "node:worker_threads";
import type { DatabaseSync as JournalDatabase } from "node:sqlite";
import type {
  ConnectorPause,
  ConnectorPauseRequest,
  ConnectorPauseStatus,
  ConnectorResumeRequest,
} from "../../shared/connector-pause";

// Both the source worker under Node 24 and the compiled Electron entry run as CommonJS.
const { isMainThread, workerData, parentPort } = process.getBuiltinModule(
  "node:worker_threads",
) as typeof import("node:worker_threads");
const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

// This entry point owns the separate profile journal. It must never run as a host module.
if (isMainThread || !parentPort || workerData?.kind !== "connector-pause") {
  throw new Error("The connector pause journal requires its dedicated worker.");
}

export type Call = {
  workspaceId?: string;
  serverId: string;
  tool: string;
  taskId?: string;
  attemptId?: string;
};
export type Review = { id: string; route: string; tools: string[] };
type PauseRow = { reviews: string };

export type JournalRequest =
  | { op: "open" | "close" | "revision" | "release" }
  | { op: "pause"; request: ConnectorPauseRequest; actor: string; reviews: Review[] }
  | { op: "resume"; request: ConnectorResumeRequest; actor: string }
  | { op: "status"; workspaceId: string }
  | { op: "check" | "acquire"; call: Call; revision: number; route?: string; reserve?: string }
  | { op: "finish"; id: string; returned: boolean };

class Journal {
  private db: JournalDatabase;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout=100;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS changes (
        revision INTEGER PRIMARY KEY AUTOINCREMENT, workspaceId TEXT NOT NULL, serverId TEXT NOT NULL,
        paused INTEGER NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL, reviews TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scope_changes ON changes(workspaceId,serverId,revision);
      CREATE VIEW IF NOT EXISTS current_pauses AS SELECT * FROM changes WHERE paused=1 AND revision IN
        (SELECT MAX(revision) FROM changes GROUP BY workspaceId,serverId);
      CREATE TABLE IF NOT EXISTS calls (
        id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL, serverId TEXT NOT NULL, taskId TEXT, attemptId TEXT,
        tool TEXT NOT NULL, started INTEGER NOT NULL, pid INTEGER NOT NULL, state TEXT NOT NULL, observed INTEGER DEFAULT 0
      );
    `);
  }
  close() {
    this.db.close();
  }
  private locked<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  pause(request: ConnectorPauseRequest, actor: string, reviews: Review[]) {
    this.locked(() => {
      const { workspaceId, serverId = "", reason } = request;
      // Reasserting an active pause invalidates a pending resume but cannot expand its read list.
      const current = this.db
        .prepare("SELECT reviews FROM current_pauses WHERE workspaceId=? AND serverId=?")
        .get(workspaceId, serverId);
      this.db
        .prepare(
          "INSERT INTO changes(workspaceId,serverId,paused,reason,actor,at,reviews) VALUES(?,?,1,?,?,?,?)",
        )
        .run(
          workspaceId,
          serverId,
          reason,
          actor,
          Date.now(),
          current?.reviews ?? JSON.stringify(reviews),
        );
      this.db
        .prepare(
          `UPDATE calls SET observed=1 WHERE (workspaceId=? OR workspaceId='') AND (serverId=? OR ?='') AND state='in_flight'`,
        )
        .run(workspaceId, serverId, serverId);
    });
  }

  resume({ workspaceId, serverId = "", revision }: ConnectorResumeRequest, actor: string) {
    this.locked(() => {
      const current = this.db
        .prepare(
          "SELECT reason FROM current_pauses WHERE workspaceId=? AND serverId=? AND revision=?",
        )
        .get(workspaceId, serverId, revision);
      if (!current) throw new Error("Pause changed. Refresh before resuming.");
      this.db
        .prepare(
          "INSERT INTO changes(workspaceId,serverId,paused,reason,actor,at,reviews) VALUES(?,?,0,?,?,?,'[]')",
        )
        .run(workspaceId, serverId, String(current.reason), actor, Date.now());
    });
  }

  status(workspaceId: string): Pick<ConnectorPauseStatus, "pauses" | "calls"> {
    const pauses = this.db
      .prepare(
        "SELECT workspaceId,serverId,revision,reason,actor,at FROM current_pauses WHERE workspaceId=? ORDER BY revision DESC",
      )
      .all(workspaceId) as unknown as ConnectorPause[];
    const rows = this.db
      .prepare(`SELECT id,serverId,taskId,attemptId,tool,started,state,pid FROM calls
      WHERE (workspaceId=? OR workspaceId='') ORDER BY started DESC`)
      .all(workspaceId) as unknown as (ConnectorPauseStatus["calls"][number] & { pid: number })[];
    return {
      pauses: pauses.map((p) => ({ ...p, serverId: p.serverId || undefined })),
      calls: rows.map(({ pid, ...entry }) => {
        if (entry.state === "in_flight" && pid !== process.pid) {
          try {
            process.kill(pid, 0);
          } catch {
            entry.state = "unknown";
          }
        }
        return entry;
      }),
    };
  }

  revision(): number {
    return Number(this.db.prepare("SELECT IFNULL(MAX(revision),0) AS rev FROM changes").get()?.rev);
  }

  check(call: Call, revision: number, reviewedRoute?: string) {
    const { workspaceId = "", serverId } = call;
    const match = "(workspaceId=? OR ?='') AND (serverId=? OR serverId='')";
    const pauses = this.db
      .prepare("SELECT reviews FROM current_pauses WHERE " + match)
      .all(workspaceId, workspaceId, serverId) as unknown as PauseRow[];
    if (
      reviewedRoute &&
      pauses.every((p) => {
        const reviews: Review[] = JSON.parse(p.reviews);
        return reviews.some(
          (r) => r.id === serverId && r.route === reviewedRoute && r.tools.includes(call.tool),
        );
      })
    )
      return;
    if (
      pauses.length ||
      this.db
        .prepare("SELECT 1 FROM changes WHERE revision>? AND " + match)
        .get(revision, workspaceId, workspaceId, serverId)
    )
      throw new Error(workerData.changed);
  }

  // The committed reservation survives a process exit during handoff. Acquire the
  // same writer lock as pause/resume before checking the revision one last time.
  acquire(call: Call, revision: number, route?: string, id?: string) {
    if (id) {
      this.db
        .prepare(
          "INSERT INTO calls(id,workspaceId,serverId,taskId,attemptId,tool,started,pid,state) VALUES(?,?,?,?,?,?,?,?,'in_flight')",
        )
        .run(
          id,
          call.workspaceId ?? "",
          call.serverId,
          call.taskId ?? null,
          call.attemptId ?? null,
          call.tool,
          Date.now(),
          process.pid,
        );
    }
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.check(call, revision, route);
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } catch (error) {
      if (id) this.db.prepare("DELETE FROM calls WHERE id=?").run(id);
      throw error;
    }
  }

  release() {
    // The handoff transaction checks state only. The reservation committed before it.
    this.db.exec("ROLLBACK");
  }

  finish(id: string, returned: boolean) {
    this.locked(() => {
      if (returned) this.db.prepare("DELETE FROM calls WHERE id=? AND observed=0").run(id);
      this.db
        .prepare("UPDATE calls SET state=? WHERE id=?")
        .run(returned ? "returned" : "unknown", id);
      this.db
        .prepare("DELETE FROM calls WHERE state='returned' AND started<?")
        .run(Date.now() - 30 * 86400000);
    });
  }
}

let journal: Journal | undefined;
function execute(q: JournalRequest) {
  if (q.op === "open") {
    journal = new Journal(workerData.file);
    return;
  }
  if (!journal) throw new Error("Pause journal unavailable.");
  switch (q.op) {
    case "pause":
      return journal.pause(q.request, q.actor, q.reviews);
    case "resume":
      return journal.resume(q.request, q.actor);
    case "revision":
      return journal.revision();
    case "status":
      return journal.status(q.workspaceId);
    case "check":
      return journal.check(q.call, q.revision, q.route);
    case "acquire":
      return journal.acquire(q.call, q.revision, q.route, q.reserve);
    case "release":
      return journal.release();
    case "finish":
      return journal.finish(q.id, q.returned);
    case "close":
      return journal.close();
  }
}
parentPort.on(
  "message",
  ({
    request,
    reply,
    signal,
  }: {
    request: JournalRequest;
    reply: MessagePort;
    signal?: Int32Array;
  }) => {
    try {
      reply.postMessage({ value: execute(request) });
    } catch (error) {
      reply.postMessage({
        error: error instanceof Error ? error.message : "Pause journal failed.",
      });
    } finally {
      reply.close();
      if (signal) {
        Atomics.store(signal, 0, 1);
        Atomics.notify(signal, 0);
      }
      if (request.op === "close") parentPort?.close();
    }
  },
);
