import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ConnectorPauseStore } from "../connector-pause";
const scope = { workspaceId: "sales", reason: "incident" as const };
const day = 86400000;
describe("incident journal", () => {
  let dir: string, file: string, store: ConnectorPauseStore;
  beforeEach(() => {
    // The test run's data folder is in memory on Linux, so a slow disk can't use up the
    // journal's 500 ms deadline.
    dir = mkdtempSync(join(process.env.COWORK_USER_DATA_DIR!, "incident-"));
    file = join(dir, "pause.db");
    store = new ConnectorPauseStore(file);
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // The worker has its own clock. Age the persisted rows between sessions.
  function elapse(ms: number) {
    store.close();
    const db = new DatabaseSync(file);
    try {
      db.prepare("UPDATE calls SET started=started-?").run(ms);
      db.prepare("UPDATE changes SET at=at-?").run(ms);
      db.prepare("UPDATE incident_start SET at=at-?").run(ms);
      db.prepare("UPDATE incident_windows SET since=since-?").run(ms);
    } finally {
      db.close();
    }
    store = new ConnectorPauseStore(file);
  }
  function send(tool: string, serverId = "crm", workspaceId = "sales", preview = false) {
    const guard = store.track(
      { tool, serverId, workspaceId, preview },
      store.revision(),
      () => undefined,
    );
    guard.dispatch(() => true);
    return guard;
  }
  it("isolates incident membership across servers, workspaces, overlapping pauses, resume and restart", async () => {
    send("prior").finish(true);
    send("unrelated", "email").finish(true);
    send("foreign", "crm", "other").finish(true);
    send("preview", "crm", "sales", true).finish(true);
    send("background", "crm", "").finish(true);
    expect(store.status("sales").calls).toEqual([]);
    const late = send("late");
    store.pause({ ...scope, serverId: "crm" }, "first", []);
    store.pause(scope, "second", []);
    late.finish(true);
    store.resume({ ...scope, serverId: "crm", revision: 1 }, "first");
    store.resume({ ...scope, revision: 2 }, "second");
    send("same millisecond after resume").finish(true);
    store.close();
    store = new ConnectorPauseStore(file);
    const latest = (await store.incident(scope))!;
    expect(latest).toMatchObject({
      total: 3,
      previous: 1,
      ended: { actor: "second", paused: false },
    });
    expect(latest.entries.map((e) => e.tool)).toEqual(["late", "unrelated", "prior"]);
    const first = (await store.incident({ ...scope, revision: 1 }))!;
    expect(first.entries.map((e) => e.tool)).toEqual(["late", "prior"]);
    expect(first.entries[0]).toMatchObject({ atPause: "in_flight", state: "returned" });
    await expect(store.incident({ workspaceId: "other", revision: 1 })).rejects.toThrow(
      /workspace/,
    );
    expect(await store.incident({ workspaceId: "other" })).toBeNull();
  });
  it("bounds returned history, retains outstanding and active history, then expires resumed incidents", async () => {
    send("old").finish(true);
    send("unknown").finish(false);
    elapse(day + 5);
    send("new").finish(true);
    store.pause({ ...scope, serverId: "crm" }, "operator", []);
    elapse(32 * day);
    send("flush", "other").finish(true);
    expect((await store.incident(scope))?.entries.map((e) => e.tool)).toEqual(["unknown", "new"]);
    store.resume({ ...scope, serverId: "crm", revision: 1 }, "operator");
    elapse(31 * day);
    send("flush").finish(true);
    expect(await store.incident(scope)).toBeNull();
    expect(store.status("sales").calls.map((e) => e.tool)).toEqual(["unknown"]);
  });
  it("commits only one of two concurrent reviews of the same version across workers", async () => {
    send("change").finish(true);
    store.pause(scope, "operator", []);
    const entry = (await store.incident(scope))!.entries[0];
    const request = {
      workspaceId: scope.workspaceId,
      member: entry.member,
      revision: 1,
      version: "a".repeat(64),
      decision: "investigate" as const,
    };
    const other = new ConnectorPauseStore(file);
    try {
      const results = await Promise.allSettled(
        [store, other].map((client, i) =>
          client.review(request, "reviewer-" + i, "b".repeat(64), 0, entry.state),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")?.reason.message).toMatch(/changed/);
    } finally {
      other.close();
    }
    store.close();
    store = new ConnectorPauseStore(file);
    expect((await store.incident(scope))!.entries[0].reviews).toHaveLength(1);
  });
  it("pages every call without duplicates", async () => {
    send("first").finish(true);
    // Copy the other 205 calls in one commit. Sending each one takes about 1,600 disk
    // syncs, and a single slow one makes that send miss its deadline.
    const db = new DatabaseSync(file);
    try {
      db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<205)
        INSERT INTO calls(id,workspaceId,serverId,taskId,attemptId,tool,started,pid,state,observed)
        SELECT id||'-'||i,workspaceId,serverId,taskId,attemptId,tool,started,pid,state,observed FROM calls,n`);
    } finally {
      db.close();
    }
    store.pause(scope, "first", []);
    const page = (await store.incident(scope))!;
    const rest = (await store.incident({ ...scope, revision: 1, after: page.next }))!;
    expect(page.entries.length).toBe(200);
    expect(rest.next).toBeUndefined();
    expect(new Set([...page.entries, ...rest.entries].map((c) => c.id)).size).toBe(206);
  });
  it("opens a pre-incident pause journal without inventing retrospective evidence", async () => {
    store.close();
    const legacy = new DatabaseSync(file);
    legacy.exec(`DROP TABLE incident_reviews;DROP TABLE incident_members;DROP TABLE incident_windows;DROP TABLE incident_start;
      INSERT INTO changes(workspaceId,serverId,paused,reason,actor,at,reviews) VALUES ('sales','',1,'incident','first',1,'[]')`);
    legacy.close();
    store = new ConnectorPauseStore(file);
    expect(await store.incident(scope)).toBeNull();
    expect(store.status("sales").pauses).toHaveLength(1);
    expect(() => send("blocked")).toThrow(/paused/);
    store.pause(scope, "second", []);
    expect(await store.incident(scope)).toMatchObject({ total: 0, incident: { revision: 2 } });
  });
});
