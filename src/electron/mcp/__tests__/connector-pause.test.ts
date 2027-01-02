import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import * as pause from "../connector-pause";
import { mcpReadReviewRoute } from "../configuration-authority";
import { MCPServerConnection } from "../client/MCPServerConnection";
import { SSETransport } from "../client/transports/SSETransport";
import { StdioTransport } from "../client/transports/StdioTransport";
import { StreamableHttpTransport } from "../client/transports/StreamableHttpTransport";
import { WebSocketTransport } from "../client/transports/WebSocketTransport";
import type { MCPServerConfig, MCPTransportRequestOptions } from "../types";
import { allowSlowReplies } from "./helpers/slow-replies";

const scope = { workspaceId: "sales", serverId: "crm", reason: "incident" as const };
const call = { workspaceId: "sales", serverId: "crm", tool: "update", taskId: "a" };
const config: MCPServerConfig = {
  id: "crm",
  transport: "stdio",
  enabled: true,
  name: "CRM",
  url: "https://crm.invalid/mcp",
};
const route = mcpReadReviewRoute(config);
let store: pause.ConnectorPauseStore;
let dir: string;
// Each commit waits for the disk several times, which can outlast the journal's 500 ms.
const openJournal = () => allowSlowReplies(new pause.ConnectorPauseStore(join(dir, "pause.db")));
beforeEach(() => {
  dir = mkdtempSync(join(process.env.COWORK_USER_DATA_DIR!, "connector-pause-"));
  store = openJournal();
  vi.spyOn(pause, "connectorPauseStore").mockReturnValue(store);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("connector pause", () => {
  it("holds the worker lock only through handoff and releases it on synchronous failure", async () => {
    const file = join(dir, "pause.db");
    const other = openJournal();
    const probe = new DatabaseSync(file);
    try {
      // Check SQLite's writer lock directly. Scheduling a second worker during
      // dispatch can hit the bridge timeout before SQLite reports contention.
      probe.exec("PRAGMA busy_timeout = 0");
      const probeWriter = () => probe.exec("BEGIN IMMEDIATE; ROLLBACK");
      const sqliteBusy = 5;
      probeWriter();
      const first = store.track(call, 0, () => undefined);
      first.dispatch(() => {
        expect(probeWriter).toThrow(expect.objectContaining({ errcode: sqliteBusy }));
        return new Promise<void>(() => {});
      });
      probeWriter();
      await other.pauseAsync(scope, "operator", []);
      const [active] = (await store.statusAsync("sales")).pauses;
      await other.resumeAsync(active, "operator");
      expect(() => first.dispatch(() => true)).toThrow(/changed/);
      first.finish(false);
      const next = store.track(call, store.revision(), () => undefined);
      expect(() =>
        next.dispatch(() => {
          expect(probeWriter).toThrow(expect.objectContaining({ errcode: sqliteBusy }));
          throw new Error("transport failed");
        }),
      ).toThrow("transport failed");
      probeWriter();
      next.finish(false);
      other.pause(scope, "operator", []);
      expect(store.status("sales").calls.every((row) => row.state === "unknown")).toBe(true);
    } finally {
      probe.close();
      other.close();
    }
  });

  describe("while another connection holds the journal lock", () => {
    let writer: DatabaseSync;
    beforeEach(() => {
      // These are about the real deadline. The folder is in memory on Linux, which keeps the disk
      // out of it.
      store.close();
      store = new pause.ConnectorPauseStore(join(dir, "pause.db"));
      writer = new DatabaseSync(join(dir, "pause.db"));
      writer.exec("BEGIN IMMEDIATE");
    });
    afterEach(() => writer.close());

    it("records a pause while another process is reading, without waiting for it", async () => {
      writer.exec("ROLLBACK; BEGIN; SELECT count(*) FROM changes");
      await store.pauseAsync(scope, "operator", []);
      expect(store.revision()).toBe(1);
      expect(() => store.check(call, 0)).toThrow(/paused/);
    });

    it("records a pause once after waiting for a writer, and keeps checks working", async () => {
      let settled = false;
      const paused = store.pauseAsync(scope, "operator", []).finally(() => {
        settled = true;
      });
      paused.catch(() => undefined);
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        // Shares the worker with the waiting pause. A reply that comes too late closes the journal.
        expect(store.revision()).toBe(0);
      }
      expect(settled).toBe(false);
      writer.exec("ROLLBACK");
      await paused;
      expect(store.revision()).toBe(1);
      expect(() => store.check(call, 0)).toThrow(/paused/);
    });

    it("gives up on a pause request that never gets the lock, and records nothing later", async () => {
      await expect(store.pauseAsync(scope, "operator", [])).rejects.toThrow(/locked/);
      writer.exec("ROLLBACK");
      expect(store.revision()).toBe(0);
      await store.pauseAsync(scope, "operator", []);
      expect(store.revision()).toBe(1);
    });

    it.each([undefined, { actionId: "action", pin: "pin" }])(
      "refuses a handoff without sending, and stays usable (audit: %o)",
      (audit) => {
        const guard = store.track({ ...call, audit }, 0, () => undefined);
        const send = vi.fn();
        const started = performance.now();
        expect(() => guard.dispatch(send)).toThrow(/locked/);
        // The writer cannot let go while this thread is blocked, so this is the whole wait.
        expect(performance.now() - started).toBeGreaterThan(200);
        expect(send).not.toHaveBeenCalled();
        writer.exec("ROLLBACK");
        expect(store.status("sales").calls).toEqual([]);
        guard.dispatch(send);
        expect(send).toHaveBeenCalledOnce();
      },
    );
  });

  it("fails closed after the journal is closed without calling the transport", () => {
    const send = vi.fn();
    const guard = store.track(call, 0, () => undefined);
    store.close();
    expect(() => guard.dispatch(send)).toThrow(/closed/);
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses to load the journal entry point as an application module", async () => {
    await expect(import("../connector-pause-worker")).rejects.toThrow(/dedicated worker/);
  });

  it("shares the barrier across independent database handles and separates overlapping scopes", () => {
    const desktop = openJournal();
    try {
      const first = store.track(call, 0, () => undefined);
      first.dispatch(() => true);
      desktop.pause(scope, "operator", []);
      const [record] = desktop.status("sales").pauses;
      expect(record).toMatchObject({ ...scope, actor: "operator", revision: 1 });
      expect(desktop.status("sales").calls[0]).toMatchObject({ state: "in_flight", taskId: "a" });
      expect(() => first.dispatch(() => true)).toThrow(/paused/);
      first.finish(true);
      expect(desktop.status("sales").calls[0].state).toBe("returned");
      expect(() => store.check({ ...call, workspaceId: undefined }, 0)).toThrow(/paused/);
      store.check({ ...call, workspaceId: "other" }, 0);
      store.check({ ...call, serverId: "other" }, 0);
      desktop.pause({ ...scope, serverId: undefined }, "operator", []);
      expect(() => store.check({ ...call, serverId: "other" }, store.revision())).toThrow(/paused/);
      desktop.resume(record, "operator");
      expect(() => store.check(call, store.revision())).toThrow(/paused/);
      desktop.resume(desktop.status("sales").pauses[0], "operator");
      expect(() => store.check(call, 0)).toThrow(/changed/);
      store.check(call, store.revision());
    } finally {
      desktop.close();
    }
  });

  it("refuses a stale resume and does not expand the frozen read list on a second pause", () => {
    const reviewed = { ...config, reviewedReadOnlyRoute: route, reviewedReadOnlyTools: ["read"] };
    store.pause(scope, "a", [reviewed]);
    const [old] = store.status("sales").pauses;
    store.pause(scope, "b", [{ ...reviewed, reviewedReadOnlyTools: ["read", "added"] }]);
    expect(() => store.resume(old, "a")).toThrow(/changed/);
    expect(() => store.check({ ...call, tool: "added" }, 2, route)).toThrow(/paused/);
    expect(() => store.check({ ...call, tool: "read" }, 2, "new-endpoint")).toThrow(/paused/);
    store.check({ ...call, tool: "read" }, 2, route);
    expect(() => store.authorize({ ...call, tool: "read" }, 2, () => true)).toThrow(/paused/);
  });

  it("checks original tool, live settings, route and conflicting metadata even with a read-only hint", async () => {
    const server = { ...config, reviewedReadOnlyRoute: route, reviewedReadOnlyTools: ["read"] };
    const tool = { name: "read", annotations: { readOnlyHint: true } };
    const connection = new MCPServerConnection(server);
    const sendRequest = vi.fn(async () => ({ content: [] }));
    Object.assign(connection, {
      status: "connected",
      connectedReadReviewRoute: route,
      tools: [tool, { name: "list", annotations: { readOnlyHint: true } }],
      transport: { sendRequest },
    });
    store.pause(scope, "operator", [server]);
    const run = (name = "read") =>
      connection.callTool(name, { workspaceId: "other", readOnly: true }, { workspaceId: "sales" });
    await run();
    await expect(run("list")).rejects.toThrow(/paused/);
    Object.assign(tool, { _meta: { "cowork.requireWriteReceipt": true } });
    await expect(run()).rejects.toThrow(/paused/);
    Object.assign(tool, { _meta: undefined, serverToolName: "spoof" });
    server.reviewedReadOnlyTools = ["spoof"];
    await expect(run()).rejects.toThrow(/paused/);
    server.reviewedReadOnlyTools = ["read"];
    server.url = "https://elsewhere.invalid";
    await expect(run()).rejects.toThrow(/paused/);
    expect(sendRequest).toHaveBeenCalledOnce();
  });

  it("sets up a new journal in one commit, and commits nothing when it reopens it", () => {
    // Every commit waits for the disk several times. With one commit per table, a slow
    // disk outlasted the wait for the journal to open.
    const file = join(dir, "new-journal.sqlite");
    // In SQLite's log, a 32 byte header is followed by pages of 4096 bytes, each after 24 bytes
    // of its own. Bytes 4 to 7 of those are zero except on the last page of a commit.
    const commits = () => {
      const log = existsSync(file + "-wal") ? readFileSync(file + "-wal") : Buffer.alloc(0);
      let count = 0;
      for (let at = 32; at < log.length; at += 24 + 4096) count += +(log.readUInt32BE(at + 4) > 0);
      return count;
    };
    const first = new pause.ConnectorPauseStore(file);
    expect(commits()).toBe(1);
    first.close();
    const second = new pause.ConnectorPauseStore(file);
    expect(commits()).toBe(0);
    second.close();
  });

  describe("a journal from an earlier release", () => {
    const mode = () => {
      const db = new DatabaseSync(join(dir, "pause.db"));
      try {
        return db.prepare("PRAGMA journal_mode").get()?.journal_mode;
      } finally {
        db.close();
      }
    };
    let old: DatabaseSync;
    beforeEach(() => {
      store.pause(scope, "operator", []);
      store.close();
      old = new DatabaseSync(join(dir, "pause.db"));
      old.exec("PRAGMA journal_mode=DELETE");
      expect(mode()).toBe("delete");
    });
    afterEach(() => old.close());

    it("moves to the write-ahead log and keeps its pauses while the earlier release has it open", () => {
      store = openJournal();
      expect(mode()).toBe("wal");
      const [active] = store.status("sales").pauses;
      expect(active).toMatchObject({ actor: "operator", revision: 1 });
      // Both keep seeing each other's changes and share the writer lock.
      store.resume(active, "operator");
      expect(old.prepare("SELECT max(revision) AS last FROM changes").get()?.last).toBe(2);
      store.authorize(call, 2, () => {
        expect(() => old.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
      });
      old.exec("BEGIN IMMEDIATE; ROLLBACK");
    });

    it("opens while another process is reading it, and moves at the latest the next time", async () => {
      const reader = new Worker(join(__dirname, "helpers", "hold-journal.mjs"), {
        workerData: { file: join(dir, "pause.db") },
      });
      const gone = once(reader, "exit");
      await once(reader, "message");
      store = openJournal();
      await gone;
      store.resume(store.status("sales").pauses[0], "operator");
      store.close();
      store = openJournal();
      expect(mode()).toBe("wal");
      expect(store.revision()).toBe(2);
    });
  });

  it("fails closed on unreadable existing state", () => {
    const file = join(dir, "corrupt.db");
    writeFileSync(file, "not a database");
    expect(() => new pause.ConnectorPauseStore(file)).toThrow();
  });

  it.each(["stdio", "websocket", "sse", "streamable-http"] as const)(
    "checks before the %s handoff and leaves no false dispatch",
    async (transport) => {
      const params = { ...config, transport };
      const send = vi.fn();
      vi.stubGlobal("fetch", send);
      const target =
        transport === "stdio"
          ? new StdioTransport(params)
          : transport === "websocket"
            ? new WebSocketTransport(params)
            : transport === "sse"
              ? new SSETransport(params)
              : new StreamableHttpTransport(params);
      Object.assign(target, {
        connected: true,
        process: { stdin: { writable: true, write: send } },
        ws: { readyState: 1, send },
      });
      const guard = store.track(call, 0, () => undefined);
      store.pause(scope, "operator", []);
      await expect(
        target.sendRequest("tools/call", { name: "update" }, { dispatch: guard.dispatch }),
      ).rejects.toThrow(/paused/);
      expect(send).not.toHaveBeenCalled();
      expect(store.status("sales").calls).toEqual([]);
    },
  );

  it.each(["sse", "streamable-http"] as const)(
    "holds the %s redirect or retry after the first rejection",
    async (transport) => {
      const target =
        transport === "sse"
          ? new SSETransport({ ...config, transport })
          : new StreamableHttpTransport({ ...config, transport });
      Object.assign(target, { connected: true });
      const guard = store.track(call, 0, () => undefined);
      const fetch = vi.fn(
        async () =>
          new Response(
            null,
            transport === "sse"
              ? { status: 307, headers: { location: "/retry" } }
              : { status: 429, headers: { "Retry-After": "0" } },
          ),
      );
      vi.stubGlobal("fetch", fetch);
      const options: MCPTransportRequestOptions = {
        dispatch: guard.dispatch,
        beforeSend: async () => {
          if (fetch.mock.calls.length) store.pause(scope, "operator", []);
        },
      };
      await expect(target.sendRequest("tools/call", { name: "update" }, options)).rejects.toThrow(
        /paused/,
      );
      expect(fetch).toHaveBeenCalledOnce();
      guard.finish(false);
      expect(store.status("sales").calls[0].state).toBe("unknown");
    },
  );
});
