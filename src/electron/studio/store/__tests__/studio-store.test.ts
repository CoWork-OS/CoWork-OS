import { buildSync } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DATABASE_COMMANDS, requiredTablesFor } from "../../../database/async/commands";
import { DatabaseClient } from "../../../database/async/DatabaseClient";
import { DatabaseManager } from "../../../database/schema";
import { setStatementClient } from "../../../database/statements/statement-route";
import type { StudioStore } from "../../contracts";
import { createStudioStore } from "../studio-store";

// The same calls on the host connection and in the database worker, as the app routes them.

const BUILD_DIR = path.resolve("node_modules/.cache/cowork-db-worker-test");
let workerPath: string;

beforeAll(() => {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  workerPath = path.join(BUILD_DIR, `database-worker-studio-${process.pid}.js`);
  buildSync({
    entryPoints: [path.resolve("src/electron/database/async/database-worker.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: workerPath,
    external: ["better-sqlite3", "electron"],
    logLevel: "silent",
  });
  return () => fs.rmSync(workerPath, { force: true });
});

describe.each(["host", "worker"] as const)("createStudioStore on the %s", (backend) => {
  let dir: string;
  let manager: DatabaseManager;
  let client: DatabaseClient | null;
  let store: StudioStore;
  const previousUserDataDir = process.env.COWORK_USER_DATA_DIR;

  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-studio-store-")));
    process.env.COWORK_USER_DATA_DIR = dir;
    manager = new DatabaseManager();
    const db = manager.getDatabase();
    db.prepare(
      "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES ('ws', 'w', ?, 1, '{}')",
    ).run(dir);
    client = null;
    if (backend === "worker") {
      client = await DatabaseClient.start({
        dbPath: manager.getDatabasePath(),
        requiredTables: requiredTablesFor(DATABASE_COMMANDS),
        workerPath,
      });
      setStatementClient("services", manager.getDatabasePath(), client);
    }
    store = createStudioStore(db);
    await store.putFilm({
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
    for (const id of ["a", "b", "c"]) {
      await store.putSeat({
        id,
        filmId: "f",
        handle: id,
        role: "",
        color: 0,
        runtime: { kind: "claude_code" },
        taskId: null,
        createdAt: 1,
      });
    }
  });
  afterEach(async () => {
    setStatementClient(null, null, null);
    await client?.close(2_000);
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps messages and claims in order when agents act at the same moment", async () => {
    const sent = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        store.appendMessage({
          id: `m${index}`,
          filmId: "f",
          kind: "message",
          fromSeatId: "a",
          toSeatIds: [],
          toEveryone: true,
          forDirector: false,
          body: "x",
          createdAt: index,
          recipients: ["b", "c"],
          hop: 0,
        }),
      ),
    );
    expect(new Set(sent.map((message) => message.seq)).size).toBe(12);
    expect(await store.waitingCounts("f")).toEqual({ a: 0, b: 12, c: 12 });

    const answers = await Promise.all(
      ["a", "b", "c"].map((seatId) =>
        store.tryClaim(
          {
            id: `claim-${seatId}`,
            filmId: "f",
            seatId,
            target: "mac-gpu",
            note: "",
            createdAt: 0,
            expiresAt: 100,
          },
          1,
        ),
      ),
    );
    expect(answers.filter((answer) => "claim" in answer)).toHaveLength(1);
    expect(await store.listClaims("f", 1)).toHaveLength(1);
  });

  it("passes the reason of a refusal on and keeps nothing of it", async () => {
    const shot = (id: string) => ({
      id,
      filmId: "f",
      code: "s1",
      title: "",
      notes: "",
      frameStart: 0,
      frameEnd: 9,
      framesDir: "",
      status: "todo" as const,
      ownerSeatId: null,
      position: 0,
      updatedAt: 1,
    });
    await expect(store.putShots([shot("1"), shot("2")])).rejects.toThrow("used twice");
    expect(await store.listShots("f")).toEqual([]);
  });
});
