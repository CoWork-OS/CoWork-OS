import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertContinuationCheckout, planForkCheckout } from "../../agent/checkout-continuation";
import type { AgentDaemon } from "../../agent/daemon";
import { resolvePreviewCheckout } from "../../preview/preview-checkout";
import { reviewAttention } from "../../release-review/attention";
import { resolveTerminalCheckout } from "../../terminal/terminal-checkout";
import type { Task, TaskEvent, Workspace } from "../../../shared/types";
import { findProjectRepositories, listRepositoryFolders } from "../project-repositories";
import { repositoryCheckout, SEVERAL_REPOSITORIES } from "../repository-checkouts";
import { WorktreeManager } from "../WorktreeManager";

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: () => true,
    getInstance: () => ({
      loadWithStatus: () => ({ status: "missing" }),
      save: vi.fn(),
      delete: vi.fn(),
    }),
  },
}));
const command = vi.hoisted(() => ({ folders: [] as string[], exitCode: 0 }));
vi.mock("../worktree-review-command", () => ({
  runReviewCommand: async (_host: unknown, _task: unknown, folder: string) => {
    command.folders.push(folder);
    return { success: command.exitCode === 0, exitCode: command.exitCode, stdout: "", stderr: "" };
  },
}));

const nativeSqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
})();
const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

function git(folder: string, ...args: string[]): string {
  return execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
}

function repository(folder: string, branch = "main"): string {
  fs.mkdirSync(folder, { recursive: true });
  git(folder, "init", "-b", branch);
  git(folder, "config", "user.name", "QA");
  git(folder, "config", "user.email", "fixture@example.invalid");
  git(folder, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(folder, "app.txt"), `${path.basename(folder)}\n`);
  git(folder, "add", ".");
  git(folder, "commit", "-m", "Initial commit");
  return folder;
}

let project: string;
beforeEach(() => {
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-several-")));
  command.folders = [];
  command.exitCode = 0;
});
afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe("repositories in a project folder", { timeout: 30_000 }, () => {
  it("finds them two folders deep and never opens what isn't the project's", async () => {
    repository(path.join(project, "shop-web"));
    repository(path.join(project, "services", "shop-api"), "develop");
    // Inside a repository, in installed packages, hidden, too deep, or only linked here.
    repository(path.join(project, "shop-web", "nested"));
    repository(path.join(project, "node_modules", "pkg"));
    repository(path.join(project, ".hidden"));
    repository(path.join(project, "a", "b", "c"));
    const outside = repository(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outside-")));
    fs.symlinkSync(outside, path.join(project, "linked"));
    try {
      expect(await findProjectRepositories(project)).toEqual({
        repositories: [
          {
            path: "shop-web",
            root: path.join(project, "shop-web"),
            branch: "main",
            head: git(path.join(project, "shop-web"), "rev-parse", "HEAD"),
          },
          {
            path: "services/shop-api",
            root: path.join(project, "services/shop-api"),
            branch: "develop",
            head: git(path.join(project, "services/shop-api"), "rev-parse", "HEAD"),
          },
        ],
        leftOut: [],
      });
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("says why one can't be used", async () => {
    const web = repository(path.join(project, "web"));
    git(web, "worktree", "add", "-b", "other", path.join(project, "web-copy"));
    git(repository(path.join(project, "detached")), "checkout", "--detach");
    repository(path.join(project, "closed"));
    fs.mkdirSync(path.join(project, "empty"));
    git(path.join(project, "empty"), "init");
    fs.mkdirSync(path.join(project, "broken", ".git"), { recursive: true });
    const found = await findProjectRepositories(project, (folder) => !folder.endsWith("closed"));
    expect(found.repositories.map((item) => item.path)).toEqual(["web"]);
    expect(Object.fromEntries(found.leftOut.map((item) => [item.path, item.reason]))).toEqual({
      broken: "Git can't open it",
      closed: "not open to sessions",
      detached: "not on a branch",
      empty: "no commit yet",
      "web-copy": "the same repository as web",
    });
  });

  it("counts, but doesn't take, a folder full of projects or the home folder", async () => {
    for (let i = 0; i < 11; i++)
      fs.mkdirSync(path.join(project, `p${i}`, ".git"), { recursive: true });
    expect(await findProjectRepositories(project)).toMatchObject({
      repositories: [],
      tooMany: 11,
    });
    const home = vi.spyOn(os, "homedir").mockReturnValue(path.join(project, "p1"));
    expect(listRepositoryFolders(project)).toEqual([]);
    home.mockRestore();
    expect(await findProjectRepositories(path.join(project, "gone"))).toEqual({
      repositories: [],
      leftOut: [],
    });
  });
});

describeWithSqlite("a session in several repositories", { timeout: 60_000 }, () => {
  let db: Database.Database;
  let api: string;
  let web: string;
  let task: Task;
  let workspace: Workspace;
  let events: TaskEvent[];
  let manager: WorktreeManager;
  let daemon: AgentDaemon;

  beforeEach(() => {
    web = repository(path.join(project, "shop-web"));
    api = repository(path.join(project, "shop-api"), "develop");
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE worktree_info (
        task_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, worktree_path TEXT NOT NULL,
        branch_name TEXT NOT NULL, base_branch TEXT NOT NULL, base_commit TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'creating', created_at INTEGER NOT NULL,
        last_commit_sha TEXT, last_commit_message TEXT, merge_result TEXT, repo_path TEXT,
        repositories TEXT
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    events = [];
    workspace = { id: "ws", path: project, permissions: { read: true, write: true } } as Workspace;
    task = {
      id: "11111111-aaaa",
      workspaceId: "ws",
      title: "Add discounts",
      runId: "run",
      status: "completed",
      terminalStatus: "ok",
      currentAttempt: 1,
    } as Task;
    daemon = {
      getTask: () => task,
      getTaskById: async () => task,
      getWorkspaceById: () => workspace,
      getBaseWorkspaceForTask: () => workspace,
      getEffectiveWorkspaceForTask: () => ({ ...workspace, path: task.worktreePath }),
      getWorktreeManager: () => manager,
      assertTaskWorkspaceFilesystemAccess: vi.fn(),
      assertTaskBaseWorkspaceFilesystemAccess: vi.fn(),
      logEvent: (_id: string, type: string, payload: unknown) =>
        events.push({ type, payload, timestamp: Date.now() } as TaskEvent),
      withWorktreeCheck: async (current: Task, run: (task: Task) => Promise<unknown>) =>
        run(current),
      readTaskReviewEvents: async (_id: string, types: string[]) =>
        events.filter((event) => types.includes(event.type)),
      markWorktreeClosed: vi.fn((_id: string, status: "merged" | "cleaned") => {
        if (status === "merged" || task.worktreeStatus !== "merged") task.worktreeStatus = status;
      }),
    } as unknown as AgentDaemon;
    manager = new WorktreeManager(db, daemon);
  });
  afterEach(() => db.close());

  async function start() {
    const starts = await manager.getProjectStarts(project);
    const info = await manager.createForTask(
      task.id,
      task.title,
      "ws",
      project,
      undefined,
      undefined,
      false,
      starts,
    );
    task.worktreePath = info.worktreePath;
    task.worktreeBranch = info.branchName;
    task.worktreeStatus = "active";
    return info;
  }
  /** What the end of a run does with the session's edits. */
  const save = async (message: string) => {
    task.worktreeStatus = "committing";
    const result = await manager.commitCheckouts(task.id, message);
    task.worktreeStatus = "active";
    return result;
  };
  const inSession = (file: string) => path.join(task.worktreePath!, file);
  const status = async (repo: string) => {
    const result = await manager.reviewAction({
      taskId: task.id,
      action: "status",
      repository: repo,
    });
    if (!result.snapshot?.revision) throw new Error(result.message);
    return { ...result.snapshot, revision: result.snapshot.revision };
  };
  const check = async (repo: string) =>
    manager.reviewAction({
      taskId: task.id,
      action: "check",
      repository: repo,
      revision: (await status(repo)).revision,
    });
  const merge = async (repo: string) =>
    manager.mergeToBase(task.id, (await status(repo)).revision, repo);

  it("is offered only when chosen, and starts one branch in each", async () => {
    expect(await manager.shouldUseWorktree(project, false)).toBe(false);
    expect(await manager.shouldUseWorktree(project, false, true)).toBe(false);
    expect(await manager.shouldUseWorktree(project, false, undefined, "worktree")).toBe(true);
    expect(await manager.shouldUseWorktree(web, false, undefined, "worktree")).toBe(true);
    expect(await manager.getProjectStarts(web)).toBeUndefined();

    fs.writeFileSync(path.join(project, "compose.yml"), "services: {}\n");
    fs.writeFileSync(path.join(project, ".env"), "KEY=1\n");
    fs.mkdirSync(path.join(project, "assets"));
    fs.writeFileSync(path.join(web, "edit.txt"), "mine\n");
    const info = await start();
    expect(info).toMatchObject({
      repoPath: project,
      worktreePath: path.join(project, ".cowork-worktrees", "11111111"),
      baseBranch: "",
      repositories: [
        { path: "shop-api", baseBranch: "develop" },
        { path: "shop-web", baseBranch: "main" },
      ],
    });
    for (const name of ["shop-api", "shop-web"])
      expect(git(inSession(name), "branch", "--show-current")).toBe(info.branchName);
    // Loose files come along as copies. Private ones and other folders don't.
    expect(fs.readdirSync(task.worktreePath!).sort()).toEqual([
      "compose.yml",
      "shop-api",
      "shop-web",
    ]);
    expect(git(web, "status", "--porcelain", "-uall")).toBe("?? edit.txt");
    expect(fs.existsSync(inSession("shop-web/edit.txt"))).toBe(false);
    expect((await manager.getWorktreeInfo(task.id))?.repositories).toEqual(info.repositories);
    // Asking again gives the same session, while its checkouts are all there.
    expect((await start()).createdAt).toBe(info.createdAt);
    git(web, "worktree", "remove", "--force", inSession("shop-web"));
    await expect(start()).rejects.toThrow("unavailable");
  });

  it("starts at the commits the person was shown, or not at all", async () => {
    const shown = (await manager.getProjectStarts(project))!.map(({ path, branch, commit }) => ({
      path,
      branch,
      commit,
    }));
    git(web, "commit", "--allow-empty", "-m", "Later");
    const starts = await manager.getProjectStarts(project, shown);
    expect(starts?.map((item) => item.commit)).toEqual(shown.map((item) => item.commit));
    for (const pins of [
      [{ ...shown[0], path: "../elsewhere" }],
      [{ ...shown[0], path: "missing" }],
      [{ ...shown[0], branch: "gone" }],
      [{ ...shown[0], commit: "f".repeat(40) }],
      [shown[0], shown[0]],
    ])
      await expect(manager.getProjectStarts(project, pins)).rejects.toThrow();
    // Pinned repositories are checked in parallel. Deny one at a time so the error is unambiguous.
    for (const denied of [api, web]) {
      await expect(
        manager.getProjectStarts(project, shown, (folder) => folder !== denied),
      ).rejects.toThrow(`The repository ${path.basename(denied)} is unavailable`);
    }
    await expect(manager.getProjectStarts(web, shown)).rejects.toThrow("one repository now");
  });

  it("leaves nothing behind when one repository refuses", async () => {
    const starts = (await manager.getProjectStarts(project))!;
    const bad = [starts[0], { ...starts[1], commit: "f".repeat(40) }];
    await expect(
      manager.createForTask(task.id, task.title, "ws", project, undefined, undefined, false, bad),
    ).rejects.toThrow("shop-web");
    expect(git(api, "branch", "--list", "--format=%(refname:short)")).toBe("develop");
    expect(git(api, "worktree", "list")).not.toContain(".cowork-worktrees");
    expect(fs.readdirSync(path.join(project, ".cowork-worktrees"))).not.toContain("11111111");
    expect(await manager.getWorktreeInfo(task.id)).toBeUndefined();
  });

  it("commits, checks and merges each on its own, and closes with the last", async () => {
    await start();
    fs.writeFileSync(inSession("shop-api/discounts.txt"), "10%\n");
    fs.writeFileSync(inSession("shop-web/discounts.txt"), "10%\n");
    const commits = await save("Discounts");
    expect(commits.map((item) => [item.repository, item.commit?.paths])).toEqual([
      ["shop-api", ["discounts.txt"]],
      ["shop-web", ["discounts.txt"]],
    ]);
    const overview = await manager.reviewAction({ taskId: task.id, action: "status" });
    expect(overview.repositories).toMatchObject([
      { repository: "shop-api", state: "unchecked", files: 1 },
      { repository: "shop-web", state: "unchecked", files: 1 },
    ]);

    expect(await check("shop-api")).toMatchObject({ success: true });
    expect((await status("shop-api")).state).toBe("passed");
    expect((await status("shop-web")).state).toBe("unchecked");
    expect(await merge("shop-web")).toMatchObject({ success: false });
    expect(await merge("shop-api")).toMatchObject({ success: true, remaining: ["shop-web"] });
    expect(fs.existsSync(path.join(api, "discounts.txt"))).toBe(true);
    expect(git(api, "branch", "--show-current")).toBe("develop");
    expect(fs.existsSync(path.join(web, "discounts.txt"))).toBe(false);
    expect(task.worktreeStatus).toBe("active");
    expect(events.map((event) => event.type)).toContain("worktree_repository_merged");
    expect((await status("shop-api")).state).toBe("empty");

    await check("shop-web");
    const last = await merge("shop-web");
    expect(last.success).toBe(true);
    expect(last.remaining).toBeUndefined();
    expect(fs.existsSync(path.join(web, "discounts.txt"))).toBe(true);
    expect(task.worktreeStatus).toBe("merged");
  });

  it("alerts about the repositories that still wait, not about one that is merged", async () => {
    await start();
    fs.writeFileSync(inSession("shop-api/a.txt"), "a\n");
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    const alerts = async () => {
      const found = await reviewAttention(
        [task.id],
        {
          host: Object.assign(daemon, {
            getSecondOpinions: () => ({ hasPatchReviews: () => false, list: async () => [] }),
          }),
          events: {
            findByTaskIdAndTypes: async (_id: string, types: string[]) =>
              events.filter((event) => types.includes(event.type)).slice(-1),
          },
        } as unknown as Parameters<typeof reviewAttention>[1],
        { authorize: async () => {} } as unknown as Parameters<typeof reviewAttention>[2],
        () => false,
        vi.fn(),
      );
      return found.map((item) => item.kind);
    };
    await check("shop-web");
    expect(await alerts()).toEqual(["changed"]);
    // The newest record is the one of the repository that is merged next.
    await check("shop-api");
    expect(await alerts()).toEqual(["ready"]);
    expect(await merge("shop-api")).toMatchObject({ success: true });
    expect(await alerts()).toEqual(["ready"]);
    fs.writeFileSync(inSession("shop-web/later.txt"), "x\n");
    expect(await alerts()).toEqual(["changed"]);
  });

  it("says which files beside the repositories no merge brings over", async () => {
    fs.writeFileSync(path.join(project, "docker-compose.yml"), "port: 1\n");
    fs.writeFileSync(path.join(project, "AGENTS.md"), "Be kind.\n");
    await start();
    const note = async () =>
      (await manager.reviewAction({ taskId: task.id, action: "status" })).besideNote;
    expect(await note()).toBeUndefined();
    // The project's own file moves on. The session never touched its copy.
    fs.writeFileSync(path.join(project, "AGENTS.md"), "Be kinder.\n");
    expect(await note()).toBeUndefined();

    fs.writeFileSync(inSession("docker-compose.yml"), "port: 2\n");
    expect(await note()).toBe(
      "docker-compose.yml is in no repository, so merging leaves it in .cowork-worktrees/11111111. Copy it to the project if you need it.",
    );
    fs.writeFileSync(inSession("start.sh"), "echo\n");
    expect(await note()).toContain("docker-compose.yml and start.sh are in no repository");

    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    await check("shop-web");
    const expected = await note();
    expect(await merge("shop-web")).toMatchObject({ success: true, besideNote: expected });
    expect(vi.mocked(daemon.markWorktreeClosed).mock.calls[0][4]).toContain(expected);
    expect(fs.readFileSync(inSession("docker-compose.yml"), "utf8")).toBe("port: 2\n");
  });

  it("runs one command across all of them and lets it answer for each", async () => {
    await start();
    task.successCriteria = { type: "shell_command", command: "npm test" };
    fs.writeFileSync(inSession("shop-api/a.txt"), "a\n");
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("First");
    await check("shop-api");
    expect(command.folders).toEqual([task.worktreePath]);
    expect((await status("shop-api")).state).toBe("passed");
    expect((await status("shop-web")).state).toBe("passed");
    // Merging one doesn't change what the check read.
    await merge("shop-api");
    expect((await status("shop-web")).state).toBe("passed");

    // An edit in one repository could break the other.
    fs.writeFileSync(inSession("shop-api/a.txt"), "b\n");
    expect(await status("shop-web")).toMatchObject({ state: "blocked" });
    expect(await merge("shop-web")).toMatchObject({
      success: false,
      error: expect.stringContaining("shop-api"),
    });
    await save("Second");
    expect((await status("shop-web")).state).toBe("changed");
    command.exitCode = 1;
    await check("shop-web");
    expect((await status("shop-api")).state).toBe("failed");
    expect(command.folders).toHaveLength(2);
  });

  it("asks for required files only in the repository they are in", async () => {
    await start();
    task.successCriteria = { type: "file_exists", filePaths: ["shop-api/report.csv"] };
    fs.writeFileSync(inSession("shop-api/report.csv"), "id\n");
    fs.writeFileSync(inSession("shop-web/page.txt"), "id\n");
    await save("Report");
    expect((await status("shop-api")).kind).toBe("files");
    expect((await status("shop-web")).kind).toBe("patch");
    expect((await check("shop-api")).check).toMatchObject({ repository: "shop-api", passed: true });
  });

  it("keeps one repository's failed commit from hiding the other's work", async () => {
    await start();
    fs.writeFileSync(inSession("shop-api/a.txt"), "a\n");
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    git(inSession("shop-api"), "switch", "-c", "elsewhere");
    const [first, second] = await save("Work");
    expect(first).toMatchObject({ repository: "shop-api", commit: null });
    expect(first.error).toBeInstanceOf(Error);
    expect(second.commit?.filesChanged).toBe(1);
  });

  it("removes all checkouts together, and never a file that is only there", async () => {
    await start();
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    const remove = async () =>
      manager.reviewAction({
        taskId: task.id,
        action: "remove",
        repository: "shop-web",
        revision: (await status("shop-web")).revision,
      });
    fs.writeFileSync(inSession("notes.md"), "only here\n");
    await expect(remove()).rejects.toThrow("notes.md");
    fs.unlinkSync(inSession("notes.md"));
    fs.writeFileSync(inSession("shop-api/draft.txt"), "only here\n");
    await expect(remove()).rejects.toThrow("draft.txt in shop-api");
    expect(fs.existsSync(inSession("shop-web/a.txt"))).toBe(true);
    fs.unlinkSync(inSession("shop-api/draft.txt"));
    expect(await remove()).toMatchObject({ success: true });
    expect(fs.existsSync(task.worktreePath!)).toBe(false);
    expect(git(web, "log", "-1", "--format=%s", task.worktreeBranch!)).toContain("Work");
    expect(task.worktreeStatus).toBe("cleaned");
  });

  it("closes once every pull request was merged on GitHub", async () => {
    git(api, "remote", "add", "origin", "https://github.com/shop/api.git");
    git(web, "remote", "add", "origin", "git@github.com:shop/web.git");
    await start();
    fs.writeFileSync(inSession("shop-api/a.txt"), "a\n");
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    const close = (name: string) =>
      manager.closeMergedCheckout(
        task.id,
        { number: 7, url: `https://github.com/shop/${name}/pull/7`, baseBranch: "main" } as Any,
        { merged: async () => true, usedBy: async () => undefined },
      );
    expect(await close("other")).toBeNull();
    expect(await close("api")).toMatchObject({
      state: "kept",
      text: expect.stringContaining("shop-web"),
    });
    expect(fs.existsSync(inSession("shop-api"))).toBe(true);
    expect(await close("web")).toMatchObject({ state: "removed" });
    expect(fs.existsSync(task.worktreePath!)).toBe(false);
  });

  it("refuses what follows one branch in plain words", async () => {
    const info = await start();
    await expect(manager.inspectCandidate(info)).rejects.toThrow(SEVERAL_REPOSITORIES);
    expect(await manager.mergeToBase(task.id, "a".repeat(64))).toMatchObject({
      success: false,
      error: expect.stringContaining("Choose one"),
    });
    expect(() => repositoryCheckout(info, "elsewhere")).toThrow("no checkout of elsewhere");
  });

  it("gives terminals the session's folder and previews their own repository", async () => {
    await start();
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    expect(await resolveTerminalCheckout(daemon, workspace, task)).toMatchObject({
      cwd: task.worktreePath,
      checkout: { root: task.worktreePath, kind: "worktree", branch: task.worktreeBranch },
    });
    const preview = (folder?: string) => resolvePreviewCheckout(daemon, workspace, task, folder);
    const source = await preview("shop-web");
    expect(source.head).toBe(git(inSession("shop-web"), "rev-parse", "HEAD"));
    expect(source.changedFiles).toBe(1);
    // The session's folder itself is in no repository.
    expect((await preview()).head).toBe("");
    git(web, "worktree", "remove", "--force", inSession("shop-web"));
    await expect(resolveTerminalCheckout(daemon, workspace, task)).rejects.toThrow();
  });

  it("continues, and copies the session at each repository's own commit", async () => {
    await start();
    fs.writeFileSync(inSession("shop-web/a.txt"), "a\n");
    await save("Work");
    await expect(assertContinuationCheckout(daemon, task)).resolves.toBeUndefined();
    const plan = await planForkCheckout(daemon, task);
    expect(plan?.config.worktreeRepositories).toEqual([
      { path: "shop-api", branch: "develop", commit: git(api, "rev-parse", "HEAD") },
      {
        path: "shop-web",
        branch: "main",
        commit: git(inSession("shop-web"), "rev-parse", "HEAD"),
      },
    ]);
    fs.writeFileSync(inSession("shop-api/draft.txt"), "x\n");
    await expect(planForkCheckout(daemon, task)).rejects.toThrow("pending changes");
    git(web, "worktree", "remove", "--force", inSession("shop-web"));
    await expect(assertContinuationCheckout(daemon, task)).rejects.toThrow();
  });
});
