import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";
import { GitTools } from "../../agent/tools/git-tools";
import { TaskCreateSchema } from "../../utils/validation";
import { inspectExistingChanges } from "../repository-preflight";
import { workspaceRepositories } from "../workspace-repositories";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

describe("a project folder with several repositories", { timeout: 30_000 }, () => {
  let folder: string;
  let workspace: Workspace;
  const git = (name: string, ...args: string[]) =>
    execFileSync("git", ["-C", path.join(folder, name), ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  const write = (file: string, text: string) => fs.writeFileSync(path.join(folder, file), text);
  function repository(name: string, branch = "main") {
    fs.mkdirSync(path.join(folder, name), { recursive: true });
    git(name, "init", "-b", branch);
    git(name, "config", "user.name", "QA");
    git(name, "config", "user.email", "sample@example.invalid");
    git(name, "config", "commit.gpgsign", "false");
    write(`${name}/app.txt`, `${name}\n`);
    git(name, "add", ".");
    git(name, "commit", "-m", "First");
  }
  beforeEach(() => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-repositories-")));
    workspace = {
      id: "22222222-2222-4222-8222-222222222222",
      path: folder,
      name: "Shop",
      createdAt: 1,
      permissions: { read: true, write: true, execute: true },
    } as Workspace;
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("offers a new branch with each repository's branch, commit and edits, or says why not", async () => {
    expect(await workspaceRepositories(workspace)).toEqual({
      available: false,
      reason: "Worktrees require a Git repository.",
      branches: [],
    });
    fs.mkdirSync(path.join(folder, "new"));
    git("new", "init");
    expect(await workspaceRepositories(workspace)).toMatchObject({
      available: false,
      reason: "new: no commit yet.",
    });
    repository("shop-api", "develop");
    repository("shop-web");
    write("shop-web/draft.txt", "x\n");
    expect(await workspaceRepositories(workspace)).toEqual({
      available: true,
      branches: [],
      repositories: [
        {
          path: "shop-api",
          branch: "develop",
          commit: git("shop-api", "rev-parse", "HEAD"),
          dirtyFiles: 0,
        },
        {
          path: "shop-web",
          branch: "main",
          commit: git("shop-web", "rev-parse", "HEAD"),
          dirtyFiles: 1,
        },
      ],
      leftOut: [{ path: "new", reason: "no commit yet" }],
    });
    for (let i = 0; i < 9; i++) fs.mkdirSync(path.join(folder, `p${i}/.git`), { recursive: true });
    expect(await workspaceRepositories(workspace)).toMatchObject({
      available: false,
      reason: expect.stringContaining("12 repositories"),
    });
  });

  it("previews the edits of all of them under their folder names", async () => {
    repository("shop-api");
    repository("shop-web");
    write("shop-api/app.txt", "changed\n");
    write("shop-web/draft.txt", "x\n");
    const list = await inspectExistingChanges(workspace, { workspaceId: workspace.id });
    expect(list.paths).toEqual(["shop-api/app.txt", "shop-web/draft.txt"]);
    expect(list.repositories?.map((item) => item.path)).toEqual(["shop-api", "shop-web"]);
    const read = (file: string) =>
      inspectExistingChanges(workspace, { workspaceId: workspace.id, path: file });
    expect(await read("shop-api/app.txt")).toMatchObject({
      path: "shop-api/app.txt",
      diff: expect.stringContaining("+changed"),
    });
    for (const file of ["app.txt", "shop-api", "other/app.txt"])
      await expect(read(file)).rejects.toThrow("no longer available");
  });

  it("gives the agent's Git tools every repository, or the one it names", async () => {
    repository("shop-api");
    repository("shop-web");
    write("shop-api/app.txt", "changed\n");
    const access = vi.fn();
    const logEvent = vi.fn();
    const tools = new GitTools(
      workspace,
      {
        assertTaskWorkspaceFilesystemAccess: access,
        logEvent,
        getWorktreeManager: () => ({ getWorktreeInfo: async () => undefined }),
      } as unknown as AgentDaemon,
      "task",
    );
    const all = await tools.gitStatus();
    expect(all).toContain("## shop-api\nOn branch: main\n\n");
    expect(all).toContain("## shop-web\nOn branch: main\nWorking tree clean");
    expect(await tools.gitStatus({ repository: "shop-web/" })).not.toContain("shop-api");
    await expect(tools.gitStatus({ repository: "../elsewhere" })).rejects.toThrow(
      "Choose shop-api and shop-web.",
    );
    // A file is named as the file tools name it, or inside the repository given.
    for (const input of [
      { file: "shop-api/app.txt" },
      { file: path.join(folder, "shop-api/app.txt") },
      { file: "app.txt", repository: "shop-api" },
    ])
      expect(await tools.gitDiff(input)).toContain("+changed");
    expect(await tools.gitDiff({ file: "app.txt" })).toContain("none of the workspace's");
    // A folder this session may not read is left out, and refused by name.
    access.mockImplementation((_task, target: string) => {
      if (target.endsWith("shop-api")) throw new Error("Access denied");
    });
    expect(await tools.gitStatus()).not.toContain("shop-api");
    await expect(tools.gitDiff({ repository: "shop-api" })).rejects.toThrow("Access denied");
  });

  it("accepts only clean repository starts from the window", () => {
    const start = { path: "services/api", branch: "main", commit: "a".repeat(40) };
    const parse = (worktreeRepositories: unknown) =>
      TaskCreateSchema.safeParse({
        title: "T",
        prompt: "P",
        workspaceId: workspace.id,
        agentConfig: { worktreeMode: "worktree", worktreeRepositories },
      }).success;
    expect(parse([start])).toBe(true);
    for (const bad of [
      [],
      Array.from({ length: 11 }, (_, i) => ({ ...start, path: `p${i}` })),
      [{ ...start, path: "../api" }],
      [{ ...start, path: ".git" }],
      [{ ...start, commit: "main" }],
      [{ ...start, root: "/" }],
    ])
      expect(parse(bad)).toBe(false);
  });
});
