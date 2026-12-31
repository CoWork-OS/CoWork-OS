import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorktreeInfo } from "../../../shared/types";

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

describeWithSqlite("checkouts of several repositories in an existing database", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-schema-repositories-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
  });
  afterEach(() => {
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("keeps the release before's checkouts and records each repository on its own", async () => {
    const [{ DatabaseManager }, { TaskStore, WorktreeInfoStore }] = await Promise.all([
      import("../schema"),
      import("../repositories"),
    ]);
    const checkout = (taskId: string, extra: Partial<WorktreeInfo> = {}): WorktreeInfo => ({
      taskId,
      workspaceId: "ws",
      repoPath: tmpDir,
      worktreePath: path.join(tmpDir, taskId),
      branchName: `cowork/${taskId}`,
      baseBranch: "main",
      baseCommit: "a".repeat(40),
      status: "active",
      createdAt: 1,
      ...extra,
    });
    const before = new DatabaseManager();
    const old = before.getDatabase();
    old
      .prepare(
        "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES ('ws', 'w', ?, 1, '{}')",
      )
      .run(tmpDir);
    const addTask = (db: typeof old) =>
      new TaskStore(db).create({
        title: "Kept",
        prompt: "Kept",
        status: "completed",
        workspaceId: "ws",
      } as Any).id;
    const oldTask = addTask(old);
    new WorktreeInfoStore(old).create(checkout(oldTask));
    old.exec("ALTER TABLE worktree_info DROP COLUMN repositories");
    before.close();

    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    const store = new WorktreeInfoStore(db);
    expect(store.findByTaskId(oldTask)).toEqual(checkout(oldTask));

    const taskId = addTask(db);
    const repositories = ["shop-api", "shop-web"].map((name) => ({
      path: name,
      baseBranch: "main",
      baseCommit: "b".repeat(40),
    }));
    store.create(checkout(taskId, { baseBranch: "", baseCommit: "", repositories }));
    expect(store.findByTaskId(taskId)?.repositories).toEqual(repositories);
    // An automatic commit in one and a merge in the other never undo each other's record.
    store.updateRepository(taskId, "shop-api", { lastCommitSha: "c1" });
    store.updateRepository(taskId, "shop-web", { mergedHead: "c2" });
    store.updateRepository(taskId, "elsewhere", { mergedHead: "c3" });
    store.updateRepository(oldTask, "shop-api", { mergedHead: "c4" });
    expect(store.findByTaskId(taskId)?.repositories).toEqual([
      { ...repositories[0], lastCommitSha: "c1" },
      { ...repositories[1], mergedHead: "c2" },
    ]);
    expect(store.findByTaskId(oldTask)?.repositories).toBeUndefined();
    manager.close();
  });
});
