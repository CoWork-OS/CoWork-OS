import type { Comparison, CoverageFact } from "./coverage-facts";
import type { RecordBinding, RecordSet, PendingCall } from "./affected-records";
import type {
  IncidentQuery,
  IncidentAction,
  IncidentMember,
  IncidentDecision,
} from "../../shared/incident-recovery";
import type { MessagePort } from "node:worker_threads";
import type { DatabaseSync as JournalDatabase } from "node:sqlite";
import type {
  ConnectorPause,
  IncidentTrigger,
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
  preview?: boolean;
  audit?: RecordBinding;
};
export type Review = { id: string; route: string; tools: string[] };
type PauseRow = { reviews: string };

export type JournalRequest =
  | {
      op: "record";
      workspaceId: string;
      id: string;
      receipt?: { actionId: string; found: RecordSet; reviews: Review[] };
    }
  | { op: "coverage"; workspaceId: string; since: number; until: number }
  | { op: "pending"; workspaceId?: string }
  | { op: "published"; directory: string; actions: string[] }
  | { op: "manifest"; file: string }
  | { op: "open" | "close" | "revision" | "release" }
  | { op: "pause"; request: ConnectorPauseRequest; actor: string; reviews: Review[] }
  | { op: "resume"; request: ConnectorResumeRequest; actor: string }
  | { op: "status"; workspaceId: string }
  | { op: "check" | "acquire"; call: Call; revision: number; route?: string; reserve?: string }
  | {
      op: "finish";
      id: string;
      returned: boolean;
      preview?: boolean;
      trigger?: Pick<IncidentTrigger, "kind" | "checkedAt">;
      comparison?: Comparison;
      reviews?: Review[];
    }
  | { op: "incident"; query: IncidentQuery }
  | {
      op: "review";
      request: IncidentAction;
      actor: string;
      evidence: string;
      lastReview: number;
      state: string;
    };

export type IncidentSnapshot = ReturnType<typeof readIncident>;

const day = 86400000;
const incidentPageSize = 200;
function initializeIncidents(db: JournalDatabase) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS calls_incident_scope ON calls(workspaceId,started);
    CREATE INDEX IF NOT EXISTS calls_retention ON calls(state,started);
    CREATE TABLE IF NOT EXISTS incident_start(id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS incident_windows(revision INTEGER PRIMARY KEY,since INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS incident_triggers(
      revision INTEGER PRIMARY KEY, member INTEGER UNIQUE NOT NULL, kind TEXT NOT NULL, checkedAt INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS clear_incident_trigger AFTER DELETE ON incident_windows
      BEGIN DELETE FROM incident_triggers WHERE revision=OLD.revision; END;
    CREATE TABLE IF NOT EXISTS incident_members(
      member INTEGER PRIMARY KEY AUTOINCREMENT, revision INTEGER NOT NULL, callId TEXT NOT NULL, atPause TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS incident_page ON incident_members(revision,member);
    CREATE INDEX IF NOT EXISTS incident_lookup ON incident_members(callId);
    CREATE TABLE IF NOT EXISTS incident_reviews(
      id INTEGER PRIMARY KEY AUTOINCREMENT, member INTEGER NOT NULL, actor TEXT NOT NULL,
      at INTEGER NOT NULL, decision TEXT NOT NULL, evidence TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS incident_review_records(reviewId INTEGER PRIMARY KEY,reference TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS clear_review_records AFTER DELETE ON incident_reviews
      BEGIN DELETE FROM incident_review_records WHERE reviewId=OLD.id; END;
    CREATE INDEX IF NOT EXISTS incident_decisions ON incident_reviews(member,id);
  `);
  db.prepare("INSERT OR IGNORE INTO incident_start VALUES(1,?)").run(Date.now());
}

function readTrigger(db: JournalDatabase, revision: number) {
  return db
    .prepare(`SELECT t.member,t.kind,t.checkedAt,c.tool FROM incident_triggers t
    JOIN incident_members m ON m.member=t.member AND m.revision=t.revision
    JOIN calls c ON c.id=m.callId WHERE t.revision=?`)
    .get(revision) as IncidentTrigger | undefined;
}

// Freeze membership in the same transaction as the pause. A later write, even
// in the very same millisecond, cannot appear in the earlier incident.
function captureIncident(
  db: JournalDatabase,
  revision: number,
  workspace: string,
  server: string,
  at: number,
  trigger?: Pick<IncidentTrigger, "kind" | "checkedAt"> & { callId: string },
) {
  db.prepare("INSERT INTO incident_windows SELECT ?,max(at,?) FROM incident_start WHERE id=1").run(
    revision,
    at - day,
  );
  db.prepare(`INSERT INTO incident_members(revision,callId,atPause)
    SELECT ?,id,state FROM calls WHERE workspaceId=? AND (?='' OR serverId=?)
    AND (started>=? OR state!='returned' OR id=?)
    ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END, CASE state WHEN 'in_flight' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END,started DESC,rowid DESC`).run(
    revision,
    workspace,
    server,
    server,
    at - day,
    trigger?.callId ?? null,
    trigger?.callId ?? null,
  );
  if (trigger) {
    const saved = db
      .prepare(`INSERT INTO incident_triggers(revision,member,kind,checkedAt)
      SELECT revision, member, ?, ? FROM incident_members WHERE revision=? AND callId=?`)
      .run(trigger.kind, trigger.checkedAt, revision, trigger.callId);
    if (!saved.changes) throw new Error("Missing incident trigger call.");
  }
}

// Never discard a live incident or the underlying outstanding-call ledger.
function pruneIncidents(db: JournalDatabase, now: number) {
  db.prepare(`DELETE FROM incident_windows WHERE revision IN (
    SELECT w.revision FROM incident_windows w JOIN changes c ON c.revision=w.revision
    WHERE EXISTS(SELECT 1 FROM changes n WHERE n.workspaceId=c.workspaceId AND n.serverId=c.serverId
      AND n.revision>c.revision AND n.at<?))`).run(now - 30 * day);
  db.exec(`DELETE FROM incident_reviews WHERE member IN
    (SELECT member FROM incident_members WHERE revision NOT IN (SELECT revision FROM incident_windows));
    DELETE FROM incident_members WHERE revision NOT IN (SELECT revision FROM incident_windows);`);
  db.prepare(`DELETE FROM calls WHERE state='returned' AND started<? AND (observed=0 OR started<?)
    AND NOT EXISTS (SELECT 1 FROM incident_members m WHERE m.callId=calls.id)`).run(
    now - day,
    now - 30 * day,
  );
}

type StoredReview = {
  reference?: string | null;
  id: number;
  member: number;
  actor: string;
  at: number;
  decision: IncidentDecision;
  evidence: string;
};
type JournalEntry = IncidentMember & { pid: number; reviews: StoredReview[] };
function readIncident(db: JournalDatabase, query: IncidentQuery) {
  const { workspaceId, revision, after = 0 } = query;
  const row = db
    .prepare(`SELECT c.workspaceId,c.serverId,c.revision,c.reason,c.actor,c.at,w.since
    FROM changes c JOIN incident_windows w ON c.revision=w.revision
    WHERE c.workspaceId=? AND c.paused=1 AND (? IS NULL OR c.revision=?) ORDER BY c.revision DESC LIMIT 1`)
    .get(workspaceId, revision ?? null, revision ?? null) as
    | (ConnectorPause & { since: number })
    | undefined;
  if (!row) {
    if (revision) throw new Error("Incident not available for this workspace.");
    return null;
  }
  const { since, ...scope } = row;
  const ended = db
    .prepare(
      `SELECT at,actor,paused FROM changes WHERE workspaceId=? AND serverId=? AND revision>? ORDER BY revision LIMIT 1`,
    )
    .get(workspaceId, row.serverId!, row.revision);
  const previous = db
    .prepare(
      `SELECT w.revision FROM incident_windows w JOIN changes c ON c.revision=w.revision WHERE c.workspaceId=? AND c.revision<? ORDER BY c.revision DESC LIMIT 1`,
    )
    .get(workspaceId, row.revision);
  const total = Number(
    db.prepare("SELECT count(*) n FROM incident_members WHERE revision=?").get(row.revision)!.n,
  );
  const entries = db
    .prepare(`SELECT m.member,m.atPause,c.id,c.serverId,c.tool,c.taskId,c.attemptId,c.started,c.state,c.pid
    FROM incident_members m JOIN calls c ON c.id=m.callId
    WHERE m.revision=? AND c.workspaceId=? AND m.member>? ORDER BY m.member LIMIT ?`)
    .all(row.revision, workspaceId, after, incidentPageSize + 1) as unknown as JournalEntry[];
  const more = entries.length > incidentPageSize;
  if (more) entries.pop();
  const reviews = db.prepare(
    "SELECT r.*,x.reference FROM incident_reviews r LEFT JOIN incident_review_records x ON x.reviewId=r.id WHERE r.member=? ORDER BY r.id",
  );
  for (const entry of entries)
    entry.reviews = reviews.all(entry.member) as unknown as StoredReview[];
  return {
    incident: {
      ...scope,
      serverId: scope.serverId || undefined,
      trigger: readTrigger(db, scope.revision),
    },
    since,
    ended: ended
      ? { at: Number(ended.at), actor: String(ended.actor), paused: !!ended.paused }
      : undefined,
    previous: previous ? Number(previous.revision) : undefined,
    total,
    next: more ? entries.at(-1)!.member : undefined,
    entries,
  };
}

function recordIncidentReview(
  db: JournalDatabase,
  request: IncidentAction,
  actor: string,
  evidence: string,
  lastReview: number,
  state: string,
) {
  const result = db
    .prepare(`INSERT INTO incident_reviews(member,actor,at,decision,evidence)
    SELECT m.member,?,?,?,? FROM incident_members m JOIN calls c ON c.id=m.callId
    WHERE m.member=? AND m.revision=? AND c.workspaceId=? AND c.state=?
    AND coalesce((SELECT max(id) FROM incident_reviews r WHERE r.member=m.member),0)=?`)
    .run(
      actor,
      Date.now(),
      request.decision,
      evidence,
      request.member,
      request.revision,
      request.workspaceId,
      state,
      lastReview,
    );
  if (!result.changes) throw new Error("Incident changed. Refresh before reviewing.");
  if (request.record)
    db.prepare("INSERT INTO incident_review_records VALUES(?,?)").run(
      result.lastInsertRowid,
      request.record,
    );
}

function initAffectedRecords(db: JournalDatabase) {
  db.exec(`CREATE TABLE IF NOT EXISTS affected_records(
    callId TEXT PRIMARY KEY, actionId TEXT UNIQUE NOT NULL, pin TEXT NOT NULL, result TEXT
  );
  CREATE INDEX IF NOT EXISTS pending_records ON affected_records(pin,callId) WHERE result IS NULL;
  CREATE TRIGGER IF NOT EXISTS clear_affected_records AFTER DELETE ON calls
    BEGIN DELETE FROM affected_records WHERE callId=OLD.id; END;`);
}

const { constants, openSync, closeSync, fstatSync, readSync, readdirSync } =
  process.getBuiltinModule("node:fs") as typeof import("node:fs");
const maxSize = 65536;
function readFileBounded(file: string) {
  try {
    const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(handle);
      if (!stat.isFile() || stat.size > maxSize || !stat.size)
        throw new Error("Invalid audit file");
      const buffer = Buffer.alloc(stat.size);
      if (readSync(handle, buffer, 0, buffer.length, 0) !== stat.size)
        throw new Error("Incomplete audit file");
      return buffer.toString("utf8");
    } finally {
      closeSync(handle);
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null;
  }
}

function initializeCoverage(db: JournalDatabase) {
  // No payloads, record IDs or configuration values. Follow call retention.
  db.exec(`CREATE TABLE IF NOT EXISTS detection_checks(
    callId TEXT PRIMARY KEY, pin TEXT NOT NULL, checkedAt INTEGER, excluded INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS clear_detection_checks AFTER DELETE ON calls
    BEGIN DELETE FROM detection_checks WHERE callId=OLD.id; END;`);
}

// One row per call before aggregation. An action can appear in many incident
// windows and one signed comparison can cover multiple records.
function readCoverageFacts(db: JournalDatabase, workspaceId: string, since: number, until: number) {
  return db
    .prepare(`WITH observations AS (
    SELECT c.serverId,c.tool,coalesce(a.pin,d.pin) AS pin,
      json_extract(a.result,'$.status') AS audit,
      coalesce(json_extract(a.result,'$.checkedAt'),d.checkedAt) AS checked,
      (SELECT t.revision FROM incident_members m JOIN incident_triggers t
        ON t.member=m.member AND t.revision=m.revision WHERE m.callId=c.id) AS revision
    FROM calls c
    LEFT JOIN affected_records a ON a.callId=c.id
    LEFT JOIN detection_checks d ON d.callId=c.id
    WHERE c.workspaceId=? AND c.started BETWEEN ? AND ?
      AND c.tool NOT LIKE 'Preview · %' AND coalesce(d.excluded,0)=0
  )
  SELECT serverId,tool,pin,audit,count(*) AS calls,count(checked) AS checks,
    max(checked) AS lastChecked,count(revision) AS triggers,max(revision) AS incident
    FROM observations GROUP BY serverId,tool,pin,audit`)
    .all(workspaceId, since, until) as CoverageFact[];
}

// Extra lock wait for removing the reservation of a handoff that was refused.
const cleanupWait = 100;
const lockPoll = 5;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

// SQLITE_BUSY, including its extended codes. The transaction did not commit.
const isBusy = (error: unknown) => (Number((error as { errcode?: number })?.errcode) & 0xff) === 5;

class Journal {
  private nextCleanup = 0;
  private lockDeadline = 0;
  private db: JournalDatabase;
  constructor(file: string, lockDeadline: number) {
    this.db = new DatabaseSync(file);
    this.startRequest(lockDeadline);
    this.db.exec("PRAGMA busy_timeout=0");
    this.useWriteAheadLog();
    // With the write-ahead log, FULL still waits for the disk before every commit returns, so a
    // reservation survives a power cut. NORMAL would not.
    this.db.exec("PRAGMA synchronous=FULL");
    // One transaction for the whole setup. Separate commits each wait for the disk
    // several times, which on a slow disk outlasts the caller's wait for this reply.
    this.locked(() => {
      this.db.exec(`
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
      initializeIncidents(this.db);
      initAffectedRecords(this.db);
      initializeCoverage(this.db);
    });
  }
  // A commit then waits for the disk once instead of about four times. A handoff commits its
  // reservation within the caller's 500 ms, which a slow disk could use up. The file keeps the
  // setting, and the switch needs it to itself for a moment: while another process is busy with
  // it, this run goes on with the old mode, which is as safe and only slower.
  private useWriteAheadLog() {
    try {
      this.db.exec("PRAGMA journal_mode=WAL");
    } catch (error) {
      if (!isBusy(error)) throw error;
    }
  }
  // Every lock wait in a request shares the caller's deadline (process.hrtime, in ms).
  // Separate limits would add up when a request takes the lock more than once, and a
  // reply that comes too late makes the caller close the journal.
  startRequest(lockDeadline: number) {
    this.lockDeadline = lockDeadline;
  }
  // SQLite's own busy_timeout adds up the sleeps it asked for, not the time that passed.
  // When the system delays timers it waits several times too long, so check the clock here.
  // The step must be a single statement or safe to repeat.
  waitForLock<T>(step: () => T, extraWait = 0): T {
    for (;;) {
      try {
        return step();
      } catch (error) {
        const now = Number(process.hrtime.bigint() / 1_000_000n);
        const left = this.lockDeadline + extraWait - now;
        if (left <= 0 || !isBusy(error)) throw error;
        Atomics.wait(sleeper, 0, 0, Math.min(lockPoll, left));
      }
    }
  }
  coverage(workspaceId: string, since: number, until: number) {
    return readCoverageFacts(this.db, workspaceId, since, until);
  }
  pending(workspaceId?: string) {
    return this.db
      .prepare(`SELECT c.workspaceId,c.serverId,a.callId,a.actionId,a.pin,c.started,a.result FROM affected_records a
      JOIN calls c ON c.id=a.callId WHERE a.result IS NULL AND (? IS NULL OR c.workspaceId=?)`)
      .all(workspaceId ?? null, workspaceId ?? null) as PendingCall[];
  }
  record({ workspaceId, id, receipt }: Extract<JournalRequest, { op: "record" }>) {
    if (receipt)
      this.locked(() => {
        const { actionId, found, reviews } = receipt;
        const encoded = JSON.stringify(found);
        // Exactly one process can publish the first comparison and its pause.
        // Reading an accepted receipt again must never invalidate a reviewed resume.
        const accepted = this.db
          .prepare(`UPDATE affected_records SET result=? WHERE callId=? AND actionId=? AND result IS NULL
          AND EXISTS(SELECT 1 FROM calls WHERE id=callId AND workspaceId=?)`)
          .run(encoded, id, actionId, workspaceId);
        if (!accepted.changes) {
          this.db
            .prepare(`UPDATE affected_records SET result='{"status":"conflict","keys":[]}'
          WHERE callId=? AND actionId=? AND result<>?
          AND EXISTS(SELECT 1 FROM calls WHERE id=callId AND workspaceId=?)`)
            .run(id, actionId, encoded, workspaceId);
          return;
        }
        const first = found.findings?.[0];
        if (first && found.checkedAt && workspaceId && workspaceId !== "__all__")
          this.pauseLocked({ workspaceId, reason: "incident" }, "CoWork OS", reviews, {
            kind: first.kind,
            checkedAt: found.checkedAt,
            callId: id,
          });
      });
    return this.waitForLock(() =>
      this.db
        .prepare(`SELECT a.actionId,a.pin,a.result,c.serverId,c.started FROM affected_records a
      JOIN calls c ON c.id=a.callId WHERE c.workspaceId=? AND c.id=?`)
        .get(workspaceId, id),
    );
  }
  incident(query: IncidentQuery) {
    this.db.exec("BEGIN");
    try {
      const data = readIncident(this.db, query);
      this.db.exec("COMMIT");
      return data;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  review(q: Extract<JournalRequest, { op: "review" }>) {
    this.locked(() =>
      recordIncidentReview(this.db, q.request, q.actor, q.evidence, q.lastReview, q.state),
    );
  }
  close() {
    this.db.close();
  }
  private locked<T>(fn: () => T, extraWait = 0): T {
    this.waitForLock(() => this.db.exec("BEGIN IMMEDIATE"), extraWait);
    try {
      const result = fn();
      // Without the write-ahead log, committing waits again, for readers in other
      // processes. A busy commit leaves the transaction open.
      this.waitForLock(() => this.db.exec("COMMIT"), extraWait);
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  pause(request: ConnectorPauseRequest, actor: string, reviews: Review[]) {
    this.locked(() => this.pauseLocked(request, actor, reviews));
  }

  private pauseLocked(
    request: ConnectorPauseRequest,
    actor: string,
    reviews: Review[],
    trigger?: Pick<IncidentTrigger, "kind" | "checkedAt"> & { callId: string },
  ) {
    const { workspaceId, serverId = "", reason } = request;
    // Reasserting an active pause invalidates a pending resume but cannot expand its read list.
    const current = this.db
      .prepare("SELECT reviews FROM current_pauses WHERE workspaceId=? AND serverId=?")
      .get(workspaceId, serverId);
    const at = Date.now();
    const created = this.db
      .prepare(
        "INSERT INTO changes(workspaceId,serverId,paused,reason,actor,at,reviews) VALUES(?,?,1,?,?,?,?)",
      )
      .run(workspaceId, serverId, reason, actor, at, current?.reviews ?? JSON.stringify(reviews));
    captureIncident(this.db, Number(created.lastInsertRowid), workspaceId, serverId, at, trigger);
    this.db
      .prepare(
        `UPDATE calls SET observed=1 WHERE (workspaceId=? OR workspaceId='') AND (serverId=? OR ?='') AND state='in_flight'`,
      )
      .run(workspaceId, serverId, serverId);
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
      WHERE (workspaceId=? OR workspaceId='') AND (state!='returned' OR observed=1) ORDER BY started DESC`)
      .all(workspaceId) as unknown as (ConnectorPauseStatus["calls"][number] & { pid: number })[];
    return {
      pauses: pauses.map((p) => ({
        ...p,
        serverId: p.serverId || undefined,
        trigger: readTrigger(this.db, p.revision),
      })),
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
      const reserve = () => {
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
            call.preview ? "Preview · " + call.tool : call.tool,
            Date.now(),
            process.pid,
          );
        if (call.audit)
          this.db
            .prepare("INSERT INTO affected_records(callId,actionId,pin) VALUES(?,?,?)")
            .run(id, call.audit.actionId, call.audit.pin);
      };
      this.locked(reserve);
    }
    try {
      this.waitForLock(() => this.db.exec("BEGIN IMMEDIATE"));
      try {
        this.check(call, revision, route);
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } catch (error) {
      if (id)
        this.locked(() => {
          this.db.prepare("DELETE FROM incident_members WHERE callId=?").run(id);
          this.db.prepare("DELETE FROM calls WHERE id=?").run(id);
        }, cleanupWait);
      throw error;
    }
  }

  release() {
    // The handoff transaction checks state only. The reservation committed before it.
    this.db.exec("ROLLBACK");
  }

  finish({
    id,
    returned,
    preview,
    trigger,
    reviews,
    comparison,
  }: Extract<JournalRequest, { op: "finish" }>) {
    this.locked(() => {
      if (preview && returned)
        this.db.prepare("DELETE FROM calls WHERE id=? AND observed=0").run(id);
      this.db
        .prepare("UPDATE calls SET state=? WHERE id=?")
        .run(returned ? "returned" : "unknown", id);
      // Resolve the workspace from the dispatched call. Commit the reply, pause and
      // incident together before another agent can acquire the handoff lock.
      if (returned && trigger && !preview) {
        const workspaceId = this.db
          .prepare("SELECT workspaceId FROM calls WHERE id=?")
          .get(id)?.workspaceId;
        if (typeof workspaceId === "string" && workspaceId && workspaceId !== "__all__")
          this.pauseLocked({ workspaceId, reason: "incident" }, "CoWork OS", reviews ?? [], {
            ...trigger,
            callId: id,
          });
      }
      const now = Date.now();
      if (now >= this.nextCleanup) {
        pruneIncidents(this.db, now);
        this.nextCleanup = now + 3600000;
      }
    });
    // Commit containment before optional metrics. Even a failed insert that
    // rolls back its entire transaction cannot undo the workspace pause.
    if (returned && !preview && comparison) {
      try {
        this.locked(() =>
          this.db
            .prepare(`INSERT INTO detection_checks(callId,pin,checkedAt,excluded)
          SELECT id,?,?,? FROM calls WHERE id=? AND workspaceId<>''`)
            .run(comparison.pin, comparison.checkedAt ?? null, Number(!!comparison.excluded), id),
        );
      } catch {
        return false;
      }
    }
    return true;
  }
}

let journal: Journal | undefined;
function execute(q: JournalRequest, lockDeadline: number) {
  if (q.op === "open") {
    journal = new Journal(workerData.file, lockDeadline);
    return;
  }
  if (!journal) throw new Error("Pause journal unavailable.");
  const current = journal;
  current.startRequest(lockDeadline);
  const read = <T>(step: () => T) => current.waitForLock(step);
  switch (q.op) {
    case "coverage":
      return read(() => current.coverage(q.workspaceId, q.since, q.until));
    case "pending":
      return read(() => current.pending(q.workspaceId));
    case "published": {
      // One local directory scan per producer, even with many outstanding calls.
      // Return only matching action IDs, never unrelated filenames.
      try {
        const files = new Set(readdirSync(q.directory));
        return q.actions.filter((id) => files.has(id + ".json"));
      } catch {
        return [];
      }
    }
    case "manifest":
      return readFileBounded(q.file);
    case "record":
      return journal.record(q);
    case "pause":
      return journal.pause(q.request, q.actor, q.reviews);
    case "resume":
      return journal.resume(q.request, q.actor);
    case "revision":
      return read(() => current.revision());
    case "status":
      return read(() => current.status(q.workspaceId));
    case "check":
      return read(() => current.check(q.call, q.revision, q.route));
    case "acquire":
      return journal.acquire(q.call, q.revision, q.route, q.reserve);
    case "release":
      return journal.release();
    case "finish":
      return journal.finish(q);
    case "incident":
      return read(() => current.incident(q.query));
    case "review":
      return journal.review(q);
    case "close":
      return journal.close();
  }
}

parentPort.on(
  "message",
  ({
    request,
    lockDeadline,
    reply,
    signal,
  }: {
    request: JournalRequest;
    lockDeadline: number;
    reply: MessagePort;
    signal?: Int32Array;
  }) => {
    try {
      reply.postMessage({ value: execute(request, lockDeadline) });
    } catch (error) {
      reply.postMessage({
        error: error instanceof Error ? error.message : "Pause journal failed.",
        busy: isBusy(error),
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
