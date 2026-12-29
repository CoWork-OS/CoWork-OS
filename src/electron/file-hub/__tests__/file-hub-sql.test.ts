import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TaskRepository } from "../../database/repository-facades";
import { WorkspaceStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { FileHubStore } from "../file-hub-sql";

describe("sessions with files to record for the Library", () => {
  let directory: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let store: FileHubStore;
  let taskIds: string[];

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-file-hub-sql-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    manager = new DatabaseManager({ dbPath: path.join(directory, "test.db") });
    const db = manager.getDatabase();
    store = new FileHubStore(db);
    const permissions = { read: true, write: true, delete: false, network: false, shell: false };
    const workspaceId = new WorkspaceStore(db).create("Project", directory, permissions).id;
    taskIds = [];
    for (const title of ["a", "b"]) {
      const task = { title, prompt: title, status: "completed" as const, workspaceId };
      taskIds.push((await new TaskRepository(db).create(task)).id);
    }
    const insert = db.prepare(
      "INSERT INTO task_events (id, task_id, timestamp, type, legacy_type, payload) VALUES (?, ?, ?, ?, ?, '{}')",
    );
    const [a, b] = taskIds;
    insert.run("1", a, 100, "timeline_step_updated", "file_created");
    insert.run("2", a, 300, "timeline_artifact_emitted", "artifact_created");
    // Rows from before the timeline keep their name in `type`.
    insert.run("3", b, 200, "file_created", null);
    insert.run("4", b, 400, "timeline_step_updated", "file_modified");
  });

  afterEach(() => {
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it("finds them after a time, with their first file", () => {
    const [a, b] = taskIds;
    expect(store.tasksWithFilesSince(0)).toEqual([
      { taskId: a, first: 100 },
      { taskId: b, first: 200 },
    ]);
    expect(store.tasksWithFilesSince(200)).toEqual([{ taskId: a, first: 300 }]);
    expect(store.tasksWithFilesSince(300)).toEqual([]);
  });

  it("remembers up to when they were recorded", () => {
    expect(store.outputsRecordedUntil()).toBe(0);
    store.setOutputsRecordedUntil(1234);
    expect(store.outputsRecordedUntil()).toBe(1234);
  });
});
