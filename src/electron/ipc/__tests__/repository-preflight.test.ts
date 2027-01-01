import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS, type Workspace } from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";
import { GitService } from "../../git/GitService";
import { inspectExistingChanges, setupRepositoryPreflight } from "../repository-preflight";

type Handler = (_event: unknown, data: unknown) => Promise<unknown>;
const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, Handler>() }));
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
}));
vi.mock("../../utils/rate-limiter", () => ({
  rateLimiter: { configure: vi.fn(), check: () => true },
  RATE_LIMIT_CONFIGS: { standard: {} },
}));

describe("Read-only preview before a prompt", () => {
  let repo: string;
  let workspace: Workspace;
  const workspaceId = "22222222-2222-4222-8222-222222222222";
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  const write = (target: string, text: string | Buffer) =>
    fs.writeFileSync(path.join(workspace.path, target), text);
  const inspect = (name?: string) => inspectExistingChanges(workspace, { workspaceId, path: name });
  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-preview-"));
    workspace = {
      id: workspaceId,
      path: path.join(repo, "folder"),
      name: "Demo",
      createdAt: 1,
      permissions: { read: true, write: false, execute: false },
    };
    fs.mkdirSync(workspace.path);
    git("init", "-b", "main");
    git("config", "user.name", "QA");
    git("config", "user.email", "sample@example.invalid");
    write("draft.txt", "before\n");
    write("old.txt", "retired\n");
    write("rename.txt", "move this\n");
    write("../other.txt", "another folder\n");
    git("add", ".");
    git("commit", "-m", "fixture");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("keeps staged, partially staged, untracked, removed and renamed files distinct inside the chosen subfolder", async () => {
    write("draft.txt", "staged\n");
    git("add", "folder/draft.txt");
    write("draft.txt", "edited\n");
    git("mv", "folder/rename.txt", "folder/changed name.txt");
    git("rm", "folder/old.txt");
    write("new.md", "new line\nmore new\n");
    write("../other.txt", "outside\n");
    const before = git("status", "--short");
    expect(await GitService.isSubfolder(workspace.path)).toBe(true);
    expect(await GitService.isSubfolder(repo)).toBe(false);
    expect(await GitService.pendingPaths(workspace.path, { localFolderOnly: true })).toHaveLength(
      4,
    );
    expect(await GitService.pendingPaths(workspace.path)).toHaveLength(5);
    const result = await inspect();
    expect(result.headCommit).toBe(git("rev-parse", "HEAD"));
    expect(result.branch).toBe(git("branch", "--show-current"));
    expect(Object.fromEntries(result.paths.map((name, i) => [name, result.statuses[i]]))).toEqual({
      "draft.txt": "MM",
      "old.txt": "D ",
      "changed name.txt": "R ",
      "new.md": "??",
    });
    // A new file is not read for a count, and one that moved counts as a whole, as in its preview.
    expect(
      Object.fromEntries(result.paths.map((name, i) => [name, result.lineCounts?.[i]])),
    ).toEqual({
      "draft.txt": { added: 1, removed: 1 },
      "old.txt": { added: 0, removed: 1 },
      "changed name.txt": { added: 1, removed: 0 },
      "new.md": null,
    });
    expect(result).not.toHaveProperty("diff");
    expect((await inspect("draft.txt")).diff).toContain("-before\n+edited");
    expect((await inspect("old.txt")).diff).toContain("-retired");
    expect((await inspect("new.md")).diff).toContain("+new line\n+more new");
    expect(git("status", "--short")).toBe(before);
  });

  it("does not offer private, outside, linked, arbitrary or oversized file contents", async () => {
    write(".env.test", "sample only");
    write("../other.txt", "outside");
    write("large.txt", "a".repeat(48_001));
    write("image.dat", Buffer.from([1, 0, 255]));
    fs.symlinkSync("../other.txt", path.join(workspace.path, "jump.txt"));
    fs.linkSync(path.join(workspace.path, "draft.txt"), path.join(workspace.path, "linked.txt"));
    fs.mkdirSync(path.join(workspace.path, ".cowork"));
    write(".cowork/internal.txt", "private");
    const result = await inspect();
    expect(result.limited).toBe(true);
    expect(result.paths.sort()).toEqual(["image.dat", "large.txt", "linked.txt"]);
    for (const name of ["image.dat", "large.txt", "linked.txt"]) {
      const preview = await inspect(name);
      expect(preview.diff).toBeUndefined();
      expect(preview.notice).toContain("cannot be previewed");
    }
    for (const name of [
      ".env.test",
      "../other.txt",
      "draft.txt",
      "jump.txt",
      ".cowork/internal.txt",
      ":(glob)*",
    ]) {
      await expect(inspect(name)).rejects.toThrow("no longer available");
    }
  });

  it("counts only files it may name, and lists them also when Git can't count", async () => {
    write("draft.txt", Buffer.from([1, 0, 255]));
    write("../other.txt", "outside\n");
    const count = vi.spyOn(GitService, "lineCountsFromLastCommit");
    expect((await inspect()).lineCounts).toEqual([null]);
    expect(count.mock.calls.map(([, files]) => files)).toEqual([["draft.txt"]]);
    count.mockRejectedValueOnce(new Error("stopped"));
    const result = await inspect();
    expect(result.paths).toEqual(["draft.txt"]);
    expect(result.lineCounts).toBeUndefined();
  });

  it("marks each file so that a later change is noticed, and only that", async () => {
    write("draft.txt", "first edit\n");
    write("new.md", "new\n");
    const marks = async () => {
      const { paths, marks } = await inspect();
      return Object.fromEntries(paths.map((name, i) => [name, marks?.[i]]));
    };
    const first = await marks();
    expect(first["draft.txt"]).toBeTruthy();
    expect(first["new.md"]).toBeTruthy();
    expect(await marks()).toEqual(first);
    // Staging changes no line that is shown.
    git("add", "-A");
    expect(await marks()).toEqual(first);
    write("draft.txt", "other edit, longer\n");
    const second = await marks();
    expect(second["draft.txt"]).not.toBe(first["draft.txt"]);
    expect(second["new.md"]).toBe(first["new.md"]);
    fs.rmSync(path.join(workspace.path, "draft.txt"));
    expect((await marks())["draft.txt"]).not.toBe(second["draft.txt"]);
  });

  it("refuses a stale HEAD or unreadable project", async () => {
    write("draft.txt", "change\n");
    const base = await GitService.localCheckoutBase(workspace.path);
    vi.spyOn(GitService, "localCheckoutBase")
      .mockResolvedValueOnce(base)
      .mockResolvedValue({ ...base, headCommit: "a".repeat(40) });
    await expect(inspect("draft.txt")).rejects.toThrow("checkout changed");
    workspace.permissions.read = false;
    await expect(inspect()).rejects.toThrow("readable Git project");
    await expect(inspectExistingChanges(workspace, { workspaceId: "different" })).rejects.toThrow(
      "readable Git project",
    );
  });

  it("checks ownership, shape and workspace before opening any preview", async () => {
    const getWorkspaceById = vi.fn(() => undefined);
    const daemon = { getWorkspaceById } as unknown as AgentDaemon;
    setupRepositoryPreflight(daemon, (event) => Boolean(event));
    const invoke = handlers.get(IPC_CHANNELS.WORKTREE_PREFLIGHT)!;
    await expect(invoke(null, { workspaceId })).rejects.toThrow("owner");
    await expect(invoke({}, { workspaceId, directory: "other" })).rejects.toThrow();
    expect(getWorkspaceById).not.toHaveBeenCalled();
    await expect(invoke({}, { workspaceId })).rejects.toThrow("Project not found");
  });
});
