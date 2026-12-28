import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { TEMP_WORKSPACE_ID_PREFIX, TEMP_WORKSPACE_NAME } from "../../../shared/types";
import {
  createUniqueScopedTempWorkspaceDirectorySync,
  ensureSavedTempWorkspaceDirectorySync,
  ensureTempWorkspaceDirectoryPathSync,
  getLegacyTempWorkspaceRoot,
  getTempWorkspaceRoot,
  isTempWorkspacePath,
  pruneTempWorkspaces,
  recreateMissingTempWorkspaceDirectorySync,
} from "../temp-workspace";

type WorkspaceRow = {
  id: string;
  name: string;
  path: string;
  created_at: number;
  last_used_at: number;
  permissions: string;
};

type TaskRow = {
  id: string;
  workspace_id: string;
  status: string;
};

type SessionRow = {
  id: string;
  workspace_id: string | null;
  state: string;
  last_activity_at?: number;
};

class MockDb {
  workspaces: WorkspaceRow[] = [];
  tasks: TaskRow[] = [];
  sessions: SessionRow[] = [];

  // Prune queries run as units, in a transaction (DB6); the mock runs the body directly.
  transaction<T>(fn: T): T {
    return fn;
  }

  prepare(sql: string): {
    all?: (...args: Any[]) => Any[];
    get?: (...args: Any[]) => Any;
    run?: (...args: Any[]) => Any;
  } {
    if (
      sql.includes("FROM workspaces") &&
      sql.includes("ORDER BY COALESCE(last_used_at, created_at) DESC")
    ) {
      return {
        all: (legacyId: string, _prefixLength: number, prefixValue: string) => {
          const prefix = String(prefixValue || "");
          return this.workspaces
            .filter((row) => row.id === legacyId || row.id.startsWith(prefix))
            .map((row) => ({
              id: row.id,
              path: row.path,
              created_at: row.created_at,
              last_used_at: row.last_used_at ?? row.created_at,
            }))
            .sort((a, b) => b.last_used_at - a.last_used_at);
        },
      };
    }

    if (
      sql.includes("FROM tasks") &&
      sql.includes("workspace_id = ? OR substr(workspace_id, 1, ?) = ?")
    ) {
      return {
        all: (
          legacyId: string,
          _prefixLength: number,
          prefixValue: string,
          ...statuses: string[]
        ) => {
          const prefix = String(prefixValue || "");
          const allowed = new Set(statuses.map((status) => String(status || "")));
          const seen = new Set<string>();
          const rows: Array<{ workspace_id: string }> = [];
          for (const task of this.tasks) {
            if (!(task.workspace_id === legacyId || task.workspace_id.startsWith(prefix))) continue;
            if (allowed.size > 0 && !allowed.has(task.status)) continue;
            if (!task.workspace_id || seen.has(task.workspace_id)) continue;
            seen.add(task.workspace_id);
            rows.push({ workspace_id: task.workspace_id });
          }
          return rows;
        },
      };
    }

    if (
      sql.includes("FROM channel_sessions") &&
      sql.includes("workspace_id = ? OR substr(workspace_id, 1, ?) = ?")
    ) {
      return {
        all: (legacyId: string, _prefixLength: number, prefixValue: string, cutoffMs: number) => {
          const prefix = String(prefixValue || "");
          const seen = new Set<string>();
          const rows: Array<{ workspace_id: string }> = [];
          for (const session of this.sessions) {
            if (!session.workspace_id) continue;
            if (!(session.workspace_id === legacyId || session.workspace_id.startsWith(prefix)))
              continue;
            const lastActivity = Number(session.last_activity_at ?? 0);
            if (
              session.state === "idle" &&
              !(Number.isFinite(lastActivity) && lastActivity >= cutoffMs)
            )
              continue;
            if (seen.has(session.workspace_id)) continue;
            seen.add(session.workspace_id);
            rows.push({ workspace_id: session.workspace_id });
          }
          return rows;
        },
      };
    }

    if (sql.includes("SELECT 1 FROM tasks WHERE workspace_id = ? AND status IN")) {
      return {
        get: (workspaceId: string, ...statuses: string[]) => {
          const allowed = new Set(statuses.map((status) => String(status || "")));
          return this.tasks.find(
            (task) =>
              task.workspace_id === workspaceId && (allowed.size === 0 || allowed.has(task.status)),
          );
        },
      };
    }

    if (
      sql.includes("SELECT 1 FROM channel_sessions WHERE workspace_id = ?") &&
      sql.includes("COALESCE(last_activity_at, created_at)")
    ) {
      return {
        get: (workspaceId: string, cutoffMs: number) =>
          this.sessions.find((session) => {
            if (session.workspace_id !== workspaceId) return false;
            if (session.state !== "idle") return true;
            const lastActivity = Number(session.last_activity_at ?? 0);
            return Number.isFinite(lastActivity) && lastActivity >= cutoffMs;
          }),
      };
    }

    if (sql.includes("DELETE FROM workspaces WHERE id = ?")) {
      return {
        run: (workspaceId: string) => {
          this.workspaces = this.workspaces.filter((workspace) => workspace.id !== workspaceId);
        },
      };
    }

    throw new Error(`Unsupported SQL in MockDb.prepare: ${sql}`);
  }
}

describe("pruneTempWorkspaces", () => {
  const tempDirsToCleanup: string[] = [];

  afterEach(() => {
    for (const dir of tempDirsToCleanup) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors.
      }
    }
    tempDirsToCleanup.length = 0;
  });

  const createTempRoot = (): string => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-temp-prune-test-"));
    tempDirsToCleanup.push(root);
    return root;
  };

  const insertTempWorkspace = (
    db: MockDb,
    root: string,
    idSuffix: string,
    lastUsedAt: number,
  ): { id: string; dir: string } => {
    const id = `${TEMP_WORKSPACE_ID_PREFIX}${idSuffix}`;
    const dir = path.join(root, idSuffix);
    fs.mkdirSync(dir, { recursive: true });

    db.workspaces.push({
      id,
      name: TEMP_WORKSPACE_NAME,
      path: dir,
      created_at: lastUsedAt - 500,
      last_used_at: lastUsedAt,
      permissions: JSON.stringify({
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: false,
        unrestrictedFileAccess: true,
      }),
    });

    return { id, dir };
  };

  it("removes old temp workspaces but keeps current and active ones", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = 2_000_000;

    const recent = insertTempWorkspace(db, root, "recent", nowMs - 100);
    const activeOld = insertTempWorkspace(db, root, "active-old", nowMs - 20_000);
    const old = insertTempWorkspace(db, root, "old", nowMs - 20_000);

    db.tasks.push({ id: "t1", workspace_id: activeOld.id, status: "executing" });

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      currentWorkspaceId: recent.id,
      nowMs,
      keepRecent: 1,
      maxAgeMs: 1_000,
      hardLimit: 10,
      targetAfterPrune: 8,
    });

    expect(result.removedDirs).toBe(1);
    expect(result.removedRows).toBe(1);
    expect(fs.existsSync(recent.dir)).toBe(true);
    expect(fs.existsSync(activeOld.dir)).toBe(true);
    expect(fs.existsSync(old.dir)).toBe(false);
    expect(db.workspaces.some((workspace) => workspace.id === old.id)).toBe(false);
  });

  it("enforces hard limit by deleting oldest temp workspaces when needed", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = 3_000_000;

    const workspaces = Array.from({ length: 6 }, (_, index) =>
      insertTempWorkspace(db, root, `w${index}`, nowMs - index * 100),
    );

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 10_000_000,
      hardLimit: 4,
      targetAfterPrune: 3,
      minAgeForHardPruneMs: 0,
    });

    expect(result.removedDirs).toBe(3);
    expect(result.removedRows).toBe(3);

    const remainingIds = new Set(db.workspaces.map((workspace) => workspace.id));
    expect(remainingIds.size).toBe(3);
    expect(remainingIds.has(workspaces[0].id)).toBe(true);
    expect(remainingIds.has(workspaces[1].id)).toBe(true);
    expect(remainingIds.has(workspaces[2].id)).toBe(true);
  });

  it("keeps temp workspace referenced by idle session", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = 4_000_000;

    const idleReferenced = insertTempWorkspace(db, root, "idle-ref", nowMs - 50_000);
    db.sessions.push({
      id: "s1",
      workspace_id: idleReferenced.id,
      state: "idle",
      last_activity_at: nowMs - 100,
    });

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 2,
      targetAfterPrune: 1,
    });

    expect(result.removedDirs).toBe(0);
    expect(result.removedRows).toBe(0);
    expect(fs.existsSync(idleReferenced.dir)).toBe(true);
    expect(db.workspaces.some((workspace) => workspace.id === idleReferenced.id)).toBe(true);
  });

  it("prunes orphan temp directories that have no DB workspace rows", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = Date.now();

    const orphanDir = path.join(root, "orphan-old");
    fs.mkdirSync(orphanDir, { recursive: true });
    const oldDate = new Date(nowMs - 30 * 24 * 60 * 60 * 1000);
    fs.utimesSync(orphanDir, oldDate, oldDate);

    const freshOrphanDir = path.join(root, "orphan-fresh");
    fs.mkdirSync(freshOrphanDir, { recursive: true });

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 14 * 24 * 60 * 60 * 1000,
      hardLimit: 50,
      targetAfterPrune: 40,
    });

    expect(result.removedRows).toBe(0);
    expect(result.removedDirs).toBe(1);
    expect(fs.existsSync(orphanDir)).toBe(false);
    expect(fs.existsSync(freshOrphanDir)).toBe(true);
  });

  it("prunes folders of an earlier version by the same limits", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const legacy = createTempRoot();
    const nowMs = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const kept = insertTempWorkspace(db, legacy, "ui-kept", nowMs - day);
    const old = insertTempWorkspace(db, legacy, "ui-old", nowMs - 30 * day);

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      legacyTempWorkspaceRoot: legacy,
      nowMs,
      keepRecent: 0,
    });

    expect(result).toMatchObject({ removedDirs: 1, removedRows: 1 });
    expect(fs.existsSync(kept.dir)).toBe(true);
    expect(fs.existsSync(old.dir)).toBe(false);
  });

  it("creates unique scoped temp workspace directories as private direct children", () => {
    const root = createTempRoot();

    const first = createUniqueScopedTempWorkspaceDirectorySync(root, "ui");
    const second = createUniqueScopedTempWorkspaceDirectorySync(root, "ui");

    expect(first.workspaceId).toBe(`${TEMP_WORKSPACE_ID_PREFIX}${first.slug}`);
    expect(second.workspaceId).toBe(`${TEMP_WORKSPACE_ID_PREFIX}${second.slug}`);
    expect(first.path).not.toBe(second.path);
    expect(path.dirname(first.path)).toBe(path.resolve(root));
    expect(path.dirname(second.path)).toBe(path.resolve(root));
    expect(fs.lstatSync(first.path).isDirectory()).toBe(true);

    if (process.platform !== "win32") {
      expect(fs.statSync(first.path).mode & 0o077).toBe(0);
    }
  });

  it("rejects symlinked temp workspace directories", () => {
    const root = createTempRoot();
    const external = createTempRoot();
    const linkPath = path.join(root, "linked");
    try {
      fs.symlinkSync(external, linkPath, "dir");
    } catch {
      return;
    }

    expect(() => ensureTempWorkspaceDirectoryPathSync(root, linkPath)).toThrow(
      /not a safe directory/,
    );
    expect(fs.existsSync(external)).toBe(true);
  });

  it("does not follow or delete symlinked stale workspace paths", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const external = createTempRoot();
    const nowMs = 7_000_000;
    const linkPath = path.join(root, "linked-stale");
    try {
      fs.symlinkSync(external, linkPath, "dir");
    } catch {
      return;
    }

    db.workspaces.push({
      id: `${TEMP_WORKSPACE_ID_PREFIX}linked-stale`,
      name: TEMP_WORKSPACE_NAME,
      path: linkPath,
      created_at: nowMs - 100_000,
      last_used_at: nowMs - 100_000,
      permissions: "{}",
    });

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 10,
      targetAfterPrune: 8,
    });

    expect(result.removedRows).toBe(1);
    expect(result.removedDirs).toBe(0);
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(external)).toBe(true);
  });

  it("can report unused temp workspaces and orphan directories without deleting them", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = Date.now();

    const staleWorkspace = insertTempWorkspace(db, root, "stale-report", nowMs - 30_000);
    const orphanDir = path.join(root, "orphan-report");
    fs.mkdirSync(orphanDir, { recursive: true });
    const oldDate = new Date(nowMs - 30_000);
    fs.utimesSync(orphanDir, oldDate, oldDate);

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 50,
      targetAfterPrune: 40,
      dryRun: true,
    });

    expect(result.dryRun).toBe(true);
    expect(result.removedRows).toBe(0);
    expect(result.removedDirs).toBe(0);
    expect(result.checkedRows).toBe(1);
    expect(result.checkedDirs).toBe(2);
    expect(result.candidateWorkspaceIds).toEqual([staleWorkspace.id]);
    expect(result.candidateDirPaths).toEqual(
      expect.arrayContaining([staleWorkspace.dir, orphanDir]),
    );
    expect(fs.existsSync(staleWorkspace.dir)).toBe(true);
    expect(fs.existsSync(orphanDir)).toBe(true);
    expect(db.workspaces.some((workspace) => workspace.id === staleWorkspace.id)).toBe(true);
  });

  it("does not over-report hard-cap candidates in dry run after simulated stale row removal", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = 8_000_000;

    const stale = Array.from({ length: 3 }, (_, index) =>
      insertTempWorkspace(db, root, `stale-${index}`, nowMs - 20_000),
    );
    const fresh = Array.from({ length: 2 }, (_, index) =>
      insertTempWorkspace(db, root, `fresh-${index}`, nowMs - index * 100),
    );

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 4,
      targetAfterPrune: 3,
      minAgeForHardPruneMs: 0,
      dryRun: true,
    });

    expect(result.candidateWorkspaceIds).toEqual(stale.map((workspace) => workspace.id));
    expect(result.candidateDirPaths).toEqual(stale.map((workspace) => workspace.dir));
    for (const workspace of [...stale, ...fresh]) {
      expect(fs.existsSync(workspace.dir)).toBe(true);
      expect(db.workspaces.some((row) => row.id === workspace.id)).toBe(true);
    }
  });

  it("does not treat wildcard-like IDs as temp workspace IDs", async () => {
    const db = new MockDb();
    const root = createTempRoot();
    const nowMs = 5_000_000;

    const falsePositiveId = "abtempcworkspacede:looks-like-like-match";
    const falsePositiveDir = path.join(root, "false-positive");
    fs.mkdirSync(falsePositiveDir, { recursive: true });
    db.workspaces.push({
      id: falsePositiveId,
      name: "Not Temp",
      path: falsePositiveDir,
      created_at: nowMs - 100_000,
      last_used_at: nowMs - 100_000,
      permissions: "{}",
    });

    const oldTemp = insertTempWorkspace(db, root, "real-temp", nowMs - 100_000);

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: root,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 10,
      targetAfterPrune: 8,
    });

    expect(result.removedRows).toBe(1);
    expect(result.removedDirs).toBe(1);
    expect(db.workspaces.some((workspace) => workspace.id === falsePositiveId)).toBe(true);
    expect(fs.existsSync(falsePositiveDir)).toBe(true);
    expect(db.workspaces.some((workspace) => workspace.id === oldTemp.id)).toBe(false);
    expect(fs.existsSync(oldTemp.dir)).toBe(false);
  });

  it("prunes stale temp workspace DB rows even when temp root does not exist", async () => {
    const db = new MockDb();
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-temp-prune-missing-root-"));
    tempDirsToCleanup.push(base);
    const missingRoot = path.join(base, "missing-root");
    const nowMs = 6_000_000;

    db.workspaces.push({
      id: `${TEMP_WORKSPACE_ID_PREFIX}stale-no-root`,
      name: TEMP_WORKSPACE_NAME,
      path: path.join(missingRoot, "stale-no-root"),
      created_at: nowMs - 100_000,
      last_used_at: nowMs - 100_000,
      permissions: "{}",
    });

    const result = await pruneTempWorkspaces({
      db: db as Any,
      tempWorkspaceRoot: missingRoot,
      nowMs,
      keepRecent: 0,
      maxAgeMs: 1_000,
      hardLimit: 10,
      targetAfterPrune: 8,
    });

    expect(result.removedRows).toBe(1);
    expect(result.removedDirs).toBe(0);
    expect(db.workspaces.length).toBe(0);
  });
});

describe("where sessions without a folder work", () => {
  let base: string;

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-temp-root-test-")));
    fs.mkdirSync(path.join(base, "tmp"));
    vi.stubEnv("COWORK_USER_DATA_DIR", path.join(base, "data"));
    vi.stubEnv("TMPDIR", path.join(base, "tmp"));
    vi.stubEnv("TEMP", path.join(base, "tmp"));
    vi.stubEnv("TMP", path.join(base, "tmp"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("is outside the folder that the system empties", () => {
    expect(getTempWorkspaceRoot().startsWith(path.join(base, "data"))).toBe(true);
    expect(getTempWorkspaceRoot().startsWith(os.tmpdir())).toBe(false);
    expect(isTempWorkspacePath(path.join(getTempWorkspaceRoot(), "ui-a", "x"))).toBe(true);
    expect(isTempWorkspacePath(path.join(getLegacyTempWorkspaceRoot(), "ui-a"))).toBe(true);
    expect(isTempWorkspacePath(path.join(base, "data", "elsewhere"))).toBe(false);
  });

  it("keeps an older folder while it exists, and replaces it in the data folder when gone", () => {
    const legacy = path.join(getLegacyTempWorkspaceRoot(), "gateway-a");
    fs.mkdirSync(legacy, { recursive: true });
    expect(ensureSavedTempWorkspaceDirectorySync(legacy)).toBe(legacy);

    fs.rmSync(legacy, { recursive: true });
    const moved = path.join(getTempWorkspaceRoot(), "gateway-a");
    expect(ensureSavedTempWorkspaceDirectorySync(legacy)).toBe(moved);
    expect(fs.existsSync(moved)).toBe(true);
    expect(fs.existsSync(legacy)).toBe(false);

    const imported = path.join(base, "other-profile", "cowork-os-temp", "gateway-b");
    fs.mkdirSync(imported, { recursive: true });
    expect(ensureSavedTempWorkspaceDirectorySync(imported)).toBe(
      path.join(getTempWorkspaceRoot(), "gateway-b"),
    );
  });

  it("makes a session's missing folder again in the same place, and only there", () => {
    const legacy = path.join(getLegacyTempWorkspaceRoot(), "ui-session-a");
    expect(recreateMissingTempWorkspaceDirectorySync(legacy)).toBe(true);
    expect(fs.existsSync(legacy)).toBe(true);
    expect(recreateMissingTempWorkspaceDirectorySync(legacy)).toBe(false);

    const outside = path.join(base, "projects", "gone");
    expect(recreateMissingTempWorkspaceDirectorySync(outside)).toBe(false);
    expect(fs.existsSync(outside)).toBe(false);
  });
});
