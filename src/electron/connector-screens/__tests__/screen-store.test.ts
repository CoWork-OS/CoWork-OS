import { createRequire } from "module";
import { afterEach, describe, expect, it } from "vitest";
import { CONNECTOR_SCREEN_LIMITS } from "../../../shared/connector-screens";
import { ConnectorScreenStore } from "../ConnectorScreenStore";
import { deleteConnectorScreensForTask, type ConnectorScreenRecord } from "../screen-sql";

const require = createRequire(import.meta.url);
const BetterSqlite3 = (() => {
  try {
    const module = require("better-sqlite3") as typeof import("better-sqlite3");
    new module(":memory:").close();
    return module;
  } catch {
    return null;
  }
})();
const describeWithNativeDb = BetterSqlite3 ? describe : describe.skip;
const databases: Array<import("better-sqlite3").Database> = [];

function open() {
  const db = new BetterSqlite3!(":memory:");
  databases.push(db);
  ConnectorScreenStore.setDatabaseForTests(db);
  return db;
}

function screen(id: string, overrides: Partial<ConnectorScreenRecord> = {}): ConnectorScreenRecord {
  return {
    id,
    taskId: "task-1",
    serverId: "tickets",
    serverName: "Tickets",
    title: "Board",
    resourceUri: "ui://tickets/board.html",
    pageHash: "hash-a",
    pageMeta: { connectDomains: [], resourceDomains: [] },
    tool: { name: "show_board" },
    input: { q: "open" },
    result: { content: [{ type: "text", text: "1 open" }], _meta: { note: "page only" } },
    createdAt: 1,
    ...overrides,
  };
}

afterEach(() => {
  ConnectorScreenStore.setDatabaseForTests(undefined);
  for (const db of databases.splice(0)) db.close();
});

describeWithNativeDb("kept connector screens", () => {
  const pages = (db: import("better-sqlite3").Database) =>
    db.prepare("SELECT hash FROM connector_screen_pages ORDER BY hash").pluck().all();

  it("gives back what was kept, with the page stored once", async () => {
    const db = open();
    expect(await ConnectorScreenStore.insert(screen("s1"), "<p>a")).toBe(true);
    expect(await ConnectorScreenStore.insert(screen("s2"), "<p>a")).toBe(true);
    expect(await ConnectorScreenStore.get("s1")).toEqual({ ...screen("s1"), html: "<p>a" });
    expect(pages(db)).toEqual(["hash-a"]);

    await ConnectorScreenStore.setViewState("s1", '{"tab":"open"}');
    expect((await ConnectorScreenStore.get("s1"))?.viewState).toEqual({ tab: "open" });
    await ConnectorScreenStore.setViewState("s1", null);
    expect(await ConnectorScreenStore.get("s1")).not.toHaveProperty("viewState");
  });

  it("deletes a task's screens, and a page once nothing shows it", async () => {
    const db = open();
    await ConnectorScreenStore.insert(screen("s1"), "<p>a");
    await ConnectorScreenStore.insert(screen("s2", { taskId: "task-2" }), "<p>a");
    await ConnectorScreenStore.insert(screen("s3", { pageHash: "hash-b" }), "<p>b");

    deleteConnectorScreensForTask(db, "task-1");
    expect(await ConnectorScreenStore.get("s1")).toBeNull();
    expect(await ConnectorScreenStore.get("s2")).not.toBeNull();
    expect(pages(db)).toEqual(["hash-a"]);
    deleteConnectorScreensForTask(db, "task-2");
    expect(pages(db)).toEqual([]);
  });

  it("keeps nothing for a task that is gone", async () => {
    const db = open();
    db.exec("CREATE TABLE tasks (id TEXT PRIMARY KEY); INSERT INTO tasks VALUES ('task-2')");
    expect(await ConnectorScreenStore.insert(screen("s1"), "<p>a")).toBe(false);
    expect(await ConnectorScreenStore.insert(screen("s2", { taskId: "task-2" }), "<p>a")).toBe(
      true,
    );
  });

  it("drops the oldest screens past the limit", async () => {
    open();
    for (let i = 0; i <= CONNECTOR_SCREEN_LIMITS.perTask; i += 1) {
      await ConnectorScreenStore.insert(screen(`s${i}`, { createdAt: i }), "<p>a");
    }
    expect(await ConnectorScreenStore.get("s0")).toBeNull();
    expect(await ConnectorScreenStore.get("s1")).not.toBeNull();
  });

  it("hands each report to the agent once", async () => {
    open();
    await ConnectorScreenStore.insert(screen("s1"), "<p>a");
    await ConnectorScreenStore.insert(screen("s2", { createdAt: 2 }), "<p>a");
    await ConnectorScreenStore.setModelContext("s1", "first");
    await ConnectorScreenStore.setModelContext("s1", "2 open");
    await ConnectorScreenStore.addAction("s1", { title: "Close a ticket", outcome: "done" });
    await ConnectorScreenStore.addAction("s1", { title: "Reopen a ticket", outcome: "failed" });

    expect(await ConnectorScreenStore.takeReports("other")).toEqual([]);
    expect(await ConnectorScreenStore.takeReports("task-1")).toEqual([
      {
        title: "Board",
        serverName: "Tickets",
        context: "2 open",
        actions: [
          { title: "Close a ticket", outcome: "done" },
          { title: "Reopen a ticket", outcome: "failed" },
        ],
      },
    ]);
    expect(await ConnectorScreenStore.takeReports("task-1")).toEqual([]);
  });
});

describe("without a database", () => {
  it("keeps nothing and answers with nothing", async () => {
    ConnectorScreenStore.setDatabaseForTests(null);
    expect(await ConnectorScreenStore.insert(screen("s1"), "<p>a")).toBe(false);
    expect(await ConnectorScreenStore.get("s1")).toBeNull();
    expect(await ConnectorScreenStore.takeReports("task-1")).toEqual([]);
  });
});
