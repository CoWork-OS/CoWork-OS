import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      new module.default(":memory:").close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);
const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("connector screens in an existing database", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-schema-connector-screens-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
  });
  afterEach(() => {
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("adds its tables to a database from the release before, and deletes them with the task", async () => {
    const [{ DatabaseManager }, { TaskStore }, { ConnectorScreenSqlStore }] = await Promise.all([
      import("../schema"),
      import("../repositories"),
      import("../../connector-screens/screen-sql"),
    ]);
    // The release before had everything but these two tables.
    const before = new DatabaseManager();
    const old = before.getDatabase();
    old
      .prepare(
        "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES ('ws', 'w', ?, 1, '{}')",
      )
      .run(tmpDir);
    const task = new TaskStore(old).create({
      title: "Kept",
      prompt: "Kept",
      status: "completed",
      workspaceId: "ws",
    } as Any);
    old.exec("DROP TABLE connector_screens; DROP TABLE connector_screen_pages");
    before.close();

    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    const tasks = new TaskStore(db);
    expect(tasks.findById(task.id)?.title).toBe("Kept");
    const screens = new ConnectorScreenSqlStore(db);
    const insert = (id: string) =>
      screens.insert(
        {
          id,
          taskId: task.id,
          serverId: "s",
          serverName: "S",
          title: "T",
          resourceUri: "ui://s/p",
          pageHash: "h",
          pageMeta: { connectDomains: [], resourceDomains: [] },
          tool: { name: "t" },
          input: {},
          result: { content: [] },
          createdAt: 1,
        },
        "<p>x",
      );
    expect(insert("a")).toBe(true);
    expect(screens.get("a")?.html).toBe("<p>x");

    await tasks.delete(task.id);
    expect(screens.get("a")).toBeNull();
    expect(db.prepare("SELECT count(*) FROM connector_screen_pages").pluck().get()).toBe(0);
    expect(insert("b")).toBe(false);
    manager.close();
  });
});
