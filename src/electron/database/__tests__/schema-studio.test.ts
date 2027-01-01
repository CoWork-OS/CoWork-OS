import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredRental } from "../../studio/contracts";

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

describeWithSqlite("the Studio in an existing database", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-schema-studio-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
  });
  afterEach(() => {
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const studioTables = (db: import("better-sqlite3").Database) =>
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'studio\\_%' ESCAPE '\\'",
      )
      .pluck()
      .all() as string[];

  /** A database of the release before, with one session, opened again by this version. */
  async function upgraded() {
    const [{ DatabaseManager }, { TaskStore, WorkspaceStore }, { StudioSqlStore }] =
      await Promise.all([
        import("../schema"),
        import("../repositories"),
        import("../../studio/store/studio-sql"),
      ]);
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
    old.pragma("foreign_keys = OFF");
    for (const table of studioTables(old)) old.exec(`DROP TABLE ${table}`);
    expect(studioTables(old)).toEqual([]);
    before.close();

    const manager = new DatabaseManager();
    const db = manager.getDatabase();
    const studio = new StudioSqlStore(db);
    studio.putFilm({
      id: "f",
      workspaceId: "ws",
      name: "Film",
      brief: "",
      folder: "",
      fps: 24,
      width: 1920,
      height: 1080,
      paused: false,
      crewMachineIds: [],
      createdAt: 1,
      updatedAt: 1,
    });
    studio.putSeat({
      id: "s",
      filmId: "f",
      handle: "light",
      role: "",
      color: 0,
      runtime: { kind: "claude_code" },
      taskId: task.id,
      createdAt: 1,
    });
    studio.appendMessage({
      id: "m",
      filmId: "f",
      kind: "message",
      fromSeatId: null,
      toSeatIds: ["s"],
      toEveryone: false,
      forDirector: false,
      body: "Start",
      createdAt: 1,
      recipients: ["s"],
      hop: 0,
    });
    studio.putJob({
      id: "j",
      filmId: "f",
      shotId: null,
      seatId: "s",
      machineId: "m1",
      remoteJobId: "r",
      name: "render",
      command: "true",
      gpus: [],
      upload: [],
      sendCode: true,
      state: "running",
      startedAt: 1,
      limitSeconds: 60,
      sync: { state: "none", same: 0, total: 0, conflicts: [] },
      bringBack: true,
    });
    studio.tryClaim(
      {
        id: "c",
        filmId: "f",
        seatId: "s",
        target: "mac-gpu",
        note: "",
        createdAt: 1,
        expiresAt: 100,
      },
      1,
    );
    return {
      manager,
      db,
      studio,
      tasks: new TaskStore(db),
      workspaces: new WorkspaceStore(db),
      taskId: task.id,
    };
  }

  const rental: StoredRental = {
    id: "r",
    cloud: "lambda",
    name: "r",
    title: "",
    region: "",
    hourlyUsd: 4.36,
    state: "ready",
    machineId: "m1",
    requestedAt: 1,
    endsAt: 100,
    capUsd: 40,
    endWhenDone: true,
    tag: "cowork-r",
  };

  it("adds its tables, and an agent outlives its deleted session", async () => {
    const { manager, studio, tasks, taskId } = await upgraded();
    expect(tasks.findById(taskId)?.title).toBe("Kept");
    expect(studio.seatByTask(taskId)?.id).toBe("s");

    await tasks.delete(taskId);
    expect(tasks.findById(taskId)).toBeFalsy();
    expect(studio.getSeat("s")).toMatchObject({
      handle: "light",
      taskId: null,
      sessionDeleted: true,
    });
    expect(studio.unreadFor("s", ["waiting"]).map((message) => message.id)).toEqual(["m"]);
    expect(studio.getJob("j")).toMatchObject({ seatId: "s", state: "running" });
    // Nobody is left to give the graphics card back.
    expect(studio.listClaims("f", 1)).toEqual([]);
    manager.close();
  });

  it("leaves the plans of a project from the release before to the person's click", async () => {
    const [{ DatabaseManager }, { StudioSqlStore }] = await Promise.all([
      import("../schema"),
      import("../../studio/store/studio-sql"),
    ]);
    const { manager, db } = await upgraded();
    // That release has the other tables of the Studio, with the person's project in them.
    db.exec("DROP TABLE studio_plan_starts");
    manager.close();

    const next = new DatabaseManager();
    const studio = new StudioSqlStore(next.getDatabase());
    const film = studio.getFilm("f")!;
    expect(film).toMatchObject({ name: "Film" });
    expect(film).not.toHaveProperty("planStarts");
    studio.putFilm({ ...film, planStarts: true });
    next.close();

    const reopened = new DatabaseManager();
    expect(new StudioSqlStore(reopened.getDatabase()).getFilm("f")?.planStarts).toBe(true);
    reopened.close();
  });

  it("keeps a decision on a cut from before its file was remembered", async () => {
    const { manager, db, studio } = await upgraded();
    const cut = {
      id: "c",
      filmId: "f",
      shotId: null,
      path: "a.mp4",
      label: "Cut",
      fromSeatId: null,
      state: "approved" as const,
      createdAt: 1,
    };
    studio.putCut(cut);
    db.exec("DROP TABLE studio_cut_decisions");
    manager.close();

    const [{ DatabaseManager }, { StudioSqlStore }] = await Promise.all([
      import("../schema"),
      import("../../studio/store/studio-sql"),
    ]);
    const again = new DatabaseManager();
    const store = new StudioSqlStore(again.getDatabase());
    expect(store.listCuts("f")).toEqual([cut]);
    store.putCut({ ...cut, decidedVersion: "5-1700" });
    expect(store.listCuts("f")[0].decidedVersion).toBe("5-1700");
    again.close();
  });

  it("removes a workspace with its films, but not while a rented machine works for one", async () => {
    const { manager, db, studio, tasks, workspaces, taskId } = await upgraded();
    await tasks.delete(taskId);
    expect(studio.listSeats("f", false)[0]).toMatchObject({ taskId: null, sessionDeleted: true });
    const refused = { removed: false, blockers: ["rented Studio machines"] };

    // By the film it was rented for, and by a job on it.
    studio.insertRental({ ...rental, machineId: undefined, state: "unknown", filmId: "f" });
    expect(workspaces.removeWithHistory("ws")).toEqual(refused);
    expect(workspaces.removalBlockers("ws")).toEqual(refused.blockers);
    studio.putRental(rental);
    expect(workspaces.removeWithHistory("ws")).toEqual(refused);
    expect(studio.getFilm("f")).not.toBeNull();

    studio.putRental({ ...rental, state: "ended", endedAt: 5 });
    expect(workspaces.removeWithHistory("ws")).toEqual({ removed: true, blockers: [] });
    expect(studio.getRental("r")?.state).toBe("ended");
    expect(db.prepare("SELECT COUNT(*) FROM studio_detached_seats").pluck().get()).toBe(0);
    const left = studioTables(db).filter(
      (table) => Number(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()) > 0,
    );
    expect(left).toEqual(["studio_rentals"]);
    manager.close();
  });

  it("goes with a temporary workspace too", async () => {
    const { deleteWorkspaceAndRelatedData } = await import("../../utils/temp-workspace-sql");
    const { manager, db, studio } = await upgraded();
    studio.insertRental({ ...rental, state: "ended", endedAt: 5 });
    expect(deleteWorkspaceAndRelatedData(db, "ws")).toBe(true);
    expect(studio.getFilm("f")).toBeNull();
    expect(studio.getSeat("s")).toBeNull();
    expect(studio.getRental("r")).not.toBeNull();
    manager.close();
  });
});
