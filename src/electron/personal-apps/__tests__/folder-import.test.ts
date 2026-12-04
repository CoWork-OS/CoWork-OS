import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonalAppsAPI } from "../../../shared/personal-apps";
import { returnsTrackerDefinition } from "../../../shared/personal-app-examples";
import type { Workspace } from "../../../shared/types";
import { PersonalAppFolderImports } from "../folder-import";
import { setupPersonalAppHandlers } from "../ipc";
import { PERSONAL_APP_SCHEMA } from "../personal-app-schema";

const electron = vi.hoisted(() => ({
  handle: vi.fn(),
  picker: vi.fn(),
  owner: { isDestroyed: () => false },
}));
vi.mock("electron", () => ({
  ipcMain: { handle: electron.handle },
  BrowserWindow: { fromWebContents: () => electron.owner },
  dialog: { showOpenDialog: electron.picker },
}));
let db: Database.Database;
let root: string;
let selected: string;
let workspace: Workspace;
let effective: Workspace["permissions"];
let sessionHost: PersonalAppFolderImports;
let owner: EventEmitter & { id: number };
let event: { sender: typeof owner };
let scope: { workspaceId: string; appId: string; expectedRevision: number };
function call<K extends keyof PersonalAppsAPI>(
  method: K,
  input: Parameters<PersonalAppsAPI[K]>[0],
  sender = event,
): ReturnType<PersonalAppsAPI[K]> {
  return electron.handle.mock.lastCall![1](sender, method, input);
}
async function choose() {
  const result = await call("chooseImportFolder", scope);
  expect(result).not.toBeNull();
  return result!;
}
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "personal-app-folder-"));
  selected = path.join(root, "Statements");
  await mkdir(selected);
  await mkdir(path.join(root, "workspace"));
  await mkdir(path.join(root, "profile"));
  vi.stubEnv("COWORK_USER_DATA_DIR", path.join(root, "profile"));
  db = new Database(":memory:");
  db.exec(
    `PRAGMA foreign_keys=ON; CREATE TABLE workspaces(id TEXT PRIMARY KEY); INSERT INTO workspaces VALUES('w'); ${PERSONAL_APP_SCHEMA}`,
  );
  workspace = {
    id: "w",
    name: "w",
    path: path.join(root, "workspace"),
    createdAt: 0,
    permissions: { read: true, write: true, delete: true, network: false, shell: false },
  };
  effective = { ...workspace.permissions };
  owner = Object.assign(new EventEmitter(), { id: 10 });
  event = { sender: owner };
  sessionHost = setupPersonalAppHandlers(
    db,
    (sender) => {
      if (!Object.is(sender, event)) throw new Error("Untrusted frame");
    },
    async (id) => (id === workspace.id ? workspace : undefined),
    (ws) => ({ ...ws, permissions: effective }),
  );
  electron.picker.mockReset();
  electron.picker.mockResolvedValue({ canceled: false, filePaths: [selected] });
  scope = {
    workspaceId: workspace.id,
    appId: (await call("save", { workspaceId: workspace.id, definition: returnsTrackerDefinition }))
      .id,
    expectedRevision: 1,
  };
});
afterEach(async () => {
  sessionHost.closeOwner(owner.id);
  db.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("personal app folder sources through trusted desktop IPC", () => {
  it("returns only opaque metadata for direct visible supported files and opens one selected file", async () => {
    await writeFile(path.join(selected, "receipt.txt"), "private contents");
    await writeFile(path.join(selected, ".hidden.md"), "hidden");
    await writeFile(path.join(selected, "large.csv"), Buffer.alloc(96001));
    await writeFile(path.join(selected, "photo.jpg"), "image");
    await writeFile(path.join(root, "outside.txt"), "unselected");
    await symlink(path.join(root, "outside.txt"), path.join(selected, "link.md"));
    await link(path.join(root, "outside.txt"), path.join(selected, "hard.md"));
    await mkdir(path.join(selected, "nested"));
    await writeFile(path.join(selected, "nested", "note.txt"), "nested");
    const result = await choose();
    expect(electron.picker).toHaveBeenCalledWith(
      electron.owner,
      expect.objectContaining({ properties: ["openDirectory"] }),
    );
    expect(result).toEqual({
      sessionId: expect.any(String),
      folderName: "Statements",
      truncated: false,
      skipped: 6,
      files: [{ id: expect.any(String), name: "receipt.txt", size: 16 }],
    });
    expect(JSON.stringify(result)).not.toContain(root);
    const ref = { ...scope, sessionId: result.sessionId, fileId: result.files[0].id };
    expect(new TextDecoder().decode(await call("readImportFile", ref))).toBe("private contents");
    await expect(call("readImportFile", { ...ref, fileId: randomUUID() })).rejects.toThrow(
      "not in the folder selection",
    );
    await expect(call("readImportFile", { ...ref, appId: randomUUID() })).rejects.toThrow(
      "no longer available",
    );
    await expect(call("readImportFile", ref, { sender: owner })).rejects.toThrow("Untrusted frame");
    await expect(
      call("readImportFile", { ...ref, path: path.join(root, "outside.txt") } as typeof ref),
    ).rejects.toThrow();
    await call("closeImportFolder", {
      workspaceId: scope.workspaceId,
      appId: scope.appId,
      sessionId: result.sessionId,
    });
    await expect(call("readImportFile", ref)).rejects.toThrow("no longer available");
    electron.picker.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await call("chooseImportFolder", scope)).toBeNull();
  });
  it("honors scoped profiles, per-file denials and app data restrictions before listing and after selection", async () => {
    const file = path.join(selected, "record.md");
    await writeFile(file, "source");
    effective.accessFilesystemScoped = true;
    await expect(call("chooseImportFolder", scope)).rejects.toThrow("access does not permit");
    effective.accessWorkspaceRoots = [selected];
    effective.accessFilesystemRules = [{ path: file, access: "deny" }];
    expect((await choose()).files).toEqual([]);
    effective.accessFilesystemRules = [];
    const result = await choose();
    const ref = { ...scope, sessionId: result.sessionId, fileId: result.files[0].id };
    effective.accessFilesystemRules = [{ path: file, access: "deny" }];
    await expect(call("readImportFile", ref)).rejects.toThrow("access does not permit");
    effective.accessFilesystemRules = [];
    workspace.permissions.read = false;
    await expect(call("readImportFile", ref)).rejects.toThrow("Read access");
    workspace.permissions.read = true;
    effective.accessFilesystemScoped = false;
    electron.picker.mockResolvedValueOnce({
      canceled: false,
      filePaths: [path.join(root, "profile")],
    });
    await expect(call("chooseImportFolder", scope)).rejects.toThrow("access does not permit");
  });
  it("rejects edited and replaced entries, folder replacement and symlink substitutions", async () => {
    const filename = path.join(selected, "record.txt");
    await writeFile(filename, "first");
    const current = async () => {
      const result = await choose();
      return { ...scope, sessionId: result.sessionId, fileId: result.files[0].id };
    };
    let ref = await current();
    await writeFile(filename, "second");
    await expect(call("readImportFile", ref)).rejects.toThrow("changed");
    ref = await current();
    await rename(filename, path.join(root, "original.txt"));
    await symlink(path.join(root, "original.txt"), filename);
    await expect(call("readImportFile", ref)).rejects.toThrow("changed");
    await rm(filename);
    await writeFile(filename, "source");
    ref = await current();
    await rename(selected, path.join(root, "moved"));
    await mkdir(selected);
    await writeFile(filename, "source");
    await expect(call("readImportFile", ref)).rejects.toThrow("changed");
    electron.picker.mockResolvedValueOnce({
      canceled: false,
      filePaths: [path.join(root, "link")],
    });
    await symlink(selected, path.join(root, "link"));
    await expect(call("chooseImportFolder", scope)).rejects.toThrow("visible folder");
  });
  it("revokes sessions after archive, revision changes, window reload/destruction, workspace deletion, expiry and cancellation during the dialog", async () => {
    await writeFile(path.join(selected, "record.txt"), "data");
    const current = async () => {
      const result = await choose();
      return { ...scope, sessionId: result.sessionId, fileId: result.files[0].id };
    };
    let ref = await current();
    await call("setArchived", {
      workspaceId: scope.workspaceId,
      appId: scope.appId,
      archived: true,
    });
    await expect(call("readImportFile", ref)).rejects.toThrow("archived");
    await call("setArchived", {
      workspaceId: scope.workspaceId,
      appId: scope.appId,
      archived: false,
    });
    ref = await current();
    await call("save", { ...scope, definition: { ...returnsTrackerDefinition, name: "Revised" } });
    await expect(call("readImportFile", ref)).rejects.toThrow("app changed");
    scope.expectedRevision = 2;
    ref = await current();
    owner.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    await expect(call("readImportFile", ref)).rejects.toThrow("no longer available");
    ref = await current();
    sessionHost.closeWorkspace(workspace.id);
    await expect(call("readImportFile", ref)).rejects.toThrow("no longer available");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    ref = await current();
    vi.advanceTimersByTime(30 * 60 * 1000 + 1);
    await expect(call("readImportFile", ref)).rejects.toThrow("no longer available");
    vi.useRealTimers();
    electron.picker.mockImplementationOnce(async () => {
      owner.emit("destroyed");
      return { canceled: false, filePaths: [selected] };
    });
    await expect(call("chooseImportFolder", scope)).rejects.toThrow("no longer available");
  });
  it("withholds pending reads when a session closes and rejects concurrent reads and other windows", async () => {
    await writeFile(path.join(selected, "note.txt"), "confidential");
    let delayRead = false;
    let resume!: () => void;
    const pause = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const imports = new PersonalAppFolderImports(async () => {
      if (delayRead) await pause;
      return workspace;
    });
    const picked = (await imports.choose(owner.id, scope, async () => selected))!;
    const args = [scope, picked.sessionId, picked.files[0].id] as const;
    await expect(imports.read(owner.id + 1, ...args)).rejects.toThrow("no longer available");
    delayRead = true;
    const pending = imports.read(owner.id, ...args);
    await expect(imports.read(owner.id, ...args)).rejects.toThrow("Wait for the current file");
    imports.closeOwner(owner.id);
    resume();
    await expect(pending).rejects.toThrow("no longer available");
  });
  it("caps both listed candidates and directory entries inspected", async () => {
    for (let i = 0; i < 101; i++) await writeFile(path.join(selected, `receipt-${i}.txt`), "");
    const candidates = await choose();
    expect(candidates.files).toHaveLength(100);
    expect(candidates.truncated).toBe(true);
    const other = path.join(root, "Scans");
    await mkdir(other);
    for (let i = 0; i < 1001; i++) await writeFile(path.join(other, `ignored-${i}.png`), "");
    electron.picker.mockResolvedValueOnce({ canceled: false, filePaths: [other] });
    const entries = await choose();
    expect(entries).toMatchObject({ files: [], truncated: true, skipped: 1000 });
  });
});
