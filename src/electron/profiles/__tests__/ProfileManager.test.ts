import { execFileSync } from "node:child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const relaunchMock = vi.fn();
const exitMock = vi.fn();

vi.mock("electron", () => ({
  app: {
    relaunch: relaunchMock,
    exit: exitMock,
  },
}));

describe("ProfileManager", () => {
  let originalArgv: string[];
  let envSnapshot: Record<string, string | undefined>;
  let userDataRoot: string;

  beforeEach(() => {
    originalArgv = [...process.argv];
    envSnapshot = { ...process.env };
    userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-profile-manager-"));
    relaunchMock.mockReset();
    exitMock.mockReset();
    vi.resetModules();
  });

  afterEach(() => {
    process.argv = originalArgv;
    for (const key of Object.keys(process.env)) {
      delete process.env[key];
    }
    Object.assign(process.env, envSnapshot);
    fs.rmSync(userDataRoot, { recursive: true, force: true });
  });

  it("creates named profiles under the profiles root and lists them with default", async () => {
    process.env.COWORK_USER_DATA_DIR = userDataRoot;
    process.argv = ["electron", "app"];

    const { ProfileManager } = await import("../ProfileManager");
    const created = await ProfileManager.ensureProfile("Work Alpha");
    const profiles = await ProfileManager.listProfiles();

    expect(created.id).toBe("work-alpha");
    expect(created.userDataDir).toBe(path.join(userDataRoot, "profiles", "work-alpha"));
    expect(fs.existsSync(path.join(created.userDataDir, ".cowork-profile.json"))).toBe(true);
    expect(profiles.some((profile) => profile.id === "default")).toBe(true);
    expect(profiles.some((profile) => profile.id === "work-alpha")).toBe(true);
  });

  it("relaunches with a single normalized profile argument when switching", async () => {
    process.env.COWORK_USER_DATA_DIR = userDataRoot;
    process.argv = ["electron", "app", "--inspect", "--profile", "old-profile"];

    const { ProfileManager } = await import("../ProfileManager");
    await ProfileManager.switchProfile("Ops Team");

    expect(relaunchMock).toHaveBeenCalledWith({
      args: ["app", "--inspect", "--profile", "ops-team"],
    });
    expect(exitMock).toHaveBeenCalledWith(0);
  });

  it("exports and imports a profile bundle", async () => {
    process.env.COWORK_USER_DATA_DIR = userDataRoot;
    process.argv = ["electron", "app"];

    const { ProfileManager } = await import("../ProfileManager");
    const created = await ProfileManager.ensureProfile("Research");
    fs.writeFileSync(path.join(created.userDataDir, "notes.txt"), "hello profile");
    fs.mkdirSync(path.join(created.userDataDir, "cowork-os-temp", "ui-a"), { recursive: true });

    const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-profile-export-"));
    const exported = await ProfileManager.exportProfile(created.id, exportRoot);
    expect(fs.existsSync(path.join(exported.bundlePath, "notes.txt"))).toBe(true);
    expect(fs.existsSync(path.join(exported.bundlePath, "cowork-profile-export.json"))).toBe(true);
    expect(fs.existsSync(path.join(exported.bundlePath, "cowork-os-temp"))).toBe(false);

    const imported = await ProfileManager.importProfile(exported.bundlePath, "Imported Research");
    expect(imported.id).toBe("imported-research");
    expect(fs.readFileSync(path.join(imported.userDataDir, "notes.txt"), "utf8")).toBe(
      "hello profile",
    );

    fs.rmSync(exportRoot, { recursive: true, force: true });
  });

  it("leaves an open journal's pauses visible to other processes", async () => {
    process.env.COWORK_USER_DATA_DIR = userDataRoot;
    process.argv = ["electron", "app"];
    const { ProfileManager } = await import("../ProfileManager");
    const { ConnectorPauseStore } = await import("../../mcp/connector-pause");
    const profile = await ProfileManager.ensureProfile("Research");
    const file = path.join(profile.userDataDir, "connector-pause.sqlite");
    // Another CoWork OS process that opens the journal, reads it and ends.
    const pausesSeenElsewhere = () =>
      Number(
        execFileSync(process.execPath, [
          "-e",
          `const { DatabaseSync } = require("node:sqlite");
           const journal = new DatabaseSync(process.argv[1]);
           console.log(journal.prepare("SELECT count(*) AS n FROM changes").get().n);
           journal.close();`,
          file,
        ]).toString(),
      );
    const store = new ConnectorPauseStore(file);
    try {
      store.pause({ workspaceId: "sales", reason: "incident" }, "operator", []);
      const exported = await ProfileManager.exportProfile(
        profile.id,
        path.join(userDataRoot, "exports"),
      );
      expect(pausesSeenElsewhere()).toBe(1);
      store.pause({ workspaceId: "support", reason: "incident" }, "operator", []);
      expect(pausesSeenElsewhere()).toBe(2);

      // The bundle holds the state at the export in the database itself.
      expect(
        fs.readdirSync(exported.bundlePath).filter((name) => /-(wal|shm)$/.test(name)),
      ).toEqual([]);
      const copy = new ConnectorPauseStore(
        path.join(exported.bundlePath, "connector-pause.sqlite"),
      );
      expect(copy.status("sales").pauses).toHaveLength(1);
      expect(copy.status("support").pauses).toEqual([]);
      copy.close();
    } finally {
      store.close();
    }
  });

  it("exports a database file that SQLite can't read as it is", async () => {
    process.env.COWORK_USER_DATA_DIR = userDataRoot;
    process.argv = ["electron", "app"];
    const { ProfileManager } = await import("../ProfileManager");
    const profile = await ProfileManager.ensureProfile("Research");
    fs.writeFileSync(path.join(profile.userDataDir, "cowork-os.db"), "damaged, but all there is");
    const { bundlePath } = await ProfileManager.exportProfile(
      profile.id,
      path.join(userDataRoot, "x"),
    );
    expect(fs.readFileSync(path.join(bundlePath, "cowork-os.db"), "utf8")).toBe(
      "damaged, but all there is",
    );
  });
});
