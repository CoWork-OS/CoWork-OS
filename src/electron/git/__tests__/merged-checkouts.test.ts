import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WORKTREE_SETTINGS, type Task, type WorktreeSettings } from "../../../shared/types";
import {
  summarizePullRequest,
  type PullRequestRef,
  type PullRequestStatus,
} from "../../../shared/pull-request-follow-up";
import type { AgentDaemon } from "../../agent/daemon";
import { assertContinuationCheckout, planForkCheckout } from "../../agent/checkout-continuation";
import { checkoutLeftovers, nameFiles } from "../checkout-leftovers";
import { GitService } from "../GitService";
import { checkoutUser, MergedCheckouts } from "../merged-checkouts";
import { WorktreeManager } from "../WorktreeManager";

vi.mock("../../utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: { isInitialized: () => false },
}));

const nativeSqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
})();

const PR: PullRequestRef = {
  url: "https://github.com/acme/orders/pull/42",
  owner: "acme",
  repo: "orders",
  number: 42,
};
const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
const folder = (name: string) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  roots.push(root);
  return root;
};
const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

describe("files that exist only in a checkout", () => {
  it("leaves out what costs nothing and names the rest", async () => {
    const project = folder("leftover-project-");
    const checkout = folder("leftover-checkout-");
    const write = (root: string, file: string, text: string) => {
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
    };
    write(checkout, "node_modules/left/index.js", "module.exports = 1");
    write(checkout, "app/__pycache__/main.pyc", "x");
    write(checkout, "tsconfig.tsbuildinfo", "{}");
    write(checkout, ".cowork/tmp/run/notes.txt", "scratch");
    write(project, "settings.local", "port=1");
    write(checkout, "settings.local", "port=1");
    write(project, "config/a.json", "{}");
    write(checkout, "config/a.json", "{}");
    fs.symlinkSync(project, path.join(checkout, "linked"), "junction");
    const free = [
      "node_modules/",
      "app/__pycache__/",
      "tsconfig.tsbuildinfo",
      ".cowork/",
      "settings.local",
      "config/",
      "linked",
      "gone.txt",
    ];
    expect(await checkoutLeftovers(project, checkout, free)).toEqual([]);

    write(checkout, "settings.local", "port=2");
    write(checkout, "dist/index.js", "a");
    write(checkout, "dist/index.css", "b");
    write(checkout, ".cowork/automated-outputs/report.pdf", "c");
    expect(await checkoutLeftovers(project, checkout, [...free, "dist/"])).toEqual([
      ".cowork/automated-outputs/report.pdf",
      "settings.local",
      "dist/",
    ]);
    expect(nameFiles(["a"])).toBe("a");
    expect(nameFiles(["a", "b"])).toBe("a and b");
    expect(nameFiles(["a", "b", "c", "d"])).toBe("a, b and 2 more");
  });
});

describe.skipIf(!nativeSqliteAvailable)("after a merge on GitHub", { timeout: 30_000 }, () => {
  let db: Database.Database;
  let project: string;
  let origin: string;
  let manager: WorktreeManager;
  let task: Task;
  let settings: WorktreeSettings;
  let user: string | undefined;
  let prCommits: string[];
  const markWorktreeClosed = vi.fn();
  const open = () => fs.existsSync(task.worktreePath!);
  const inCheckout = (...args: string[]) => run(task.worktreePath!, ...args);
  const write = (file: string, text: string) =>
    fs.writeFileSync(path.join(task.worktreePath!, file), text);

  beforeEach(async () => {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE worktree_info (
        task_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, worktree_path TEXT NOT NULL,
        branch_name TEXT NOT NULL, base_branch TEXT NOT NULL, base_commit TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'creating', created_at INTEGER NOT NULL,
        last_commit_sha TEXT, last_commit_message TEXT, merge_result TEXT, repositories TEXT, repo_path TEXT
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const root = folder("merged-checkout-");
    origin = path.join(root, "origin.git");
    project = path.join(root, "project");
    fs.mkdirSync(project);
    execFileSync("git", ["init", "--bare", "-b", "main", origin], { stdio: "ignore" });
    run(project, "init", "-b", "main");
    for (const [key, value] of [
      ["user.name", "QA"],
      ["user.email", "fixture@example.invalid"],
      ["commit.gpgsign", "false"],
    ])
      run(project, "config", key, value);
    fs.writeFileSync(path.join(project, "orders.txt"), "before\n");
    fs.writeFileSync(path.join(project, ".gitignore"), "node_modules/\ndist/\n.cowork/\n");
    run(project, "add", ".");
    run(project, "commit", "-m", "Initial commit");
    run(project, "remote", "add", "origin", origin);
    run(project, "push", "origin", "main");

    task = { id: "11111111-task", workspaceId: "ws", status: "completed" } as Task;
    settings = { ...DEFAULT_WORKTREE_SETTINGS };
    user = undefined;
    prCommits = [];
    markWorktreeClosed.mockReset();
    markWorktreeClosed.mockImplementation((_id, status) => {
      task.worktreeStatus = status;
    });
    manager = new WorktreeManager(db, {
      getTask: () => task,
      markWorktreeClosed,
    } as unknown as AgentDaemon);
    vi.spyOn(manager, "getSettings").mockImplementation(() => settings);
    const info = await manager.createForTask(task.id, "Sort orders", "ws", project);
    Object.assign(task, {
      worktreePath: info.worktreePath,
      worktreeBranch: info.branchName,
      worktreeStatus: "active",
    });
    write("orders.txt", "after\n");
    inCheckout("commit", "-am", "Sort orders");
    prCommits = [inCheckout("rev-parse", "HEAD")];
  });
  afterEach(() => db.close());

  /** The pull request as a squash merge leaves it on GitHub: one new commit on its main. */
  function merged(more: Record<string, unknown> = {}): PullRequestStatus {
    const clone = path.join(folder("github-side-"), "clone");
    execFileSync("git", ["clone", "-q", origin, clone], { stdio: "ignore" });
    fs.writeFileSync(path.join(clone, "orders.txt"), "after\n");
    run(clone, "config", "user.name", "GitHub");
    run(clone, "config", "user.email", "fixture@example.invalid");
    run(clone, "-c", "commit.gpgsign=false", "commit", "-am", "Sort orders (#42)");
    run(clone, "push", "-q", "origin", "main");
    return summarizePullRequest(
      {
        number: 42,
        url: PR.url,
        state: "MERGED",
        headRefName: task.worktreeBranch,
        headRefOid: prCommits[prCommits.length - 1],
        baseRefName: "main",
        mergeCommit: { oid: run(clone, "rev-parse", "HEAD") },
        ...more,
      },
      PR,
      Date.now(),
    )!;
  }
  const checkouts = (read = vi.fn(), opened = [PR]) =>
    new MergedCheckouts({
      manager,
      reader: { read, hasCommit: async (_ref, commit) => prCommits.includes(commit) },
      pullRequests: { list: async () => opened },
      usedBy: async () => user,
      workspaceIds: async () => ["ws"],
    });

  it("removes the checkout and its branch, and follows the merge into the project folder", async () => {
    fs.mkdirSync(path.join(task.worktreePath!, "node_modules"));
    write("node_modules/index.js", "x");
    const status = merged();
    const service = checkouts();
    expect(await service.settle(task.id, status)).toEqual({
      state: "removed",
      text: "This session's checkout was removed. Pull main to get the merged files in your project folder.",
    });
    expect(open()).toBe(false);
    expect(run(project, "branch", "--list", task.worktreeBranch!)).toBe("");
    expect((await manager.getWorktreeInfo(task.id))?.status).toBe("cleaned");
    expect(markWorktreeClosed).toHaveBeenCalledExactlyOnceWith(task.id, "cleaned", undefined, 42);

    run(project, "pull", "-q", "origin", "main");
    expect((await service.settle(task.id, status))?.text).toContain("are in your project folder");
    expect(task.worktreeStatus).toBe("merged");
    await service.settle(task.id, status);
    expect(markWorktreeClosed).toHaveBeenCalledTimes(2);
    // Another pull request of the same session says nothing about this checkout.
    expect(await service.settle(task.id, { ...status, url: `${PR.url}0` })).toBeNull();
  });

  it("keeps every kind of work the pull request doesn't have", async () => {
    const status = merged();
    const service = checkouts();
    user = "a terminal is open in it";
    expect(await service.settle(task.id, status)).toEqual({
      state: "kept",
      text: "Checkout kept: a terminal is open in it.",
      busy: true,
    });
    user = undefined;
    write("notes.md", "not committed");
    expect(await service.settle(task.id, status)).toEqual({
      state: "kept",
      text: "Checkout kept: notes.md isn't committed.",
    });
    inCheckout("add", "notes.md");
    inCheckout("commit", "-m", "Notes after the merge");
    expect((await service.settle(task.id, status))?.text).toBe(
      "Checkout kept: its last commit isn't in the merged pull request.",
    );
    expect(open()).toBe(true);
    expect(await service.settle(task.id, { ...status, state: "closed" })).toBeNull();
    // GitHub's "Update branch" adds a commit after the last one here.
    prCommits.push(inCheckout("rev-parse", "HEAD"));
    expect((await service.settle(task.id, status))?.state).toBe("removed");
  });

  it("asks before deleting files Git ignores, and only for the files it named", async () => {
    fs.mkdirSync(path.join(task.worktreePath!, "dist"));
    write("dist/index.js", "built");
    const status = merged();
    const service = checkouts();
    const first = (await service.settle(task.id, status))!;
    expect(first.text).toBe("Checkout kept: dist/index.js exists only there.");
    write("dist/report.pdf", "a result");
    const second = (await service.settle(task.id, status, first.removal))!;
    expect(second.text).toBe("Checkout kept: dist/ exists only there.");
    expect(open()).toBe(true);
    // "dist/" also covers files that come or change after the person read it.
    write("dist/later.pdf", "another result");
    const third = (await service.settle(task.id, status, second.removal))!;
    expect(third.text).toBe(second.text);
    write("dist/later.pdf", "changed result");
    const fourth = (await service.settle(task.id, status, third.removal))!;
    expect(open()).toBe(true);
    expect((await service.settle(task.id, status, fourth.removal))?.state).toBe("removed");
    expect(open()).toBe(false);
  });

  it("leaves a branch alone that the project folder has checked out", async () => {
    const status = merged();
    inCheckout("checkout", "-q", "--detach");
    run(project, "checkout", "-q", task.worktreeBranch!);
    expect((await checkouts().settle(task.id, status))?.text).toContain("isn't on its own branch");
    expect(open()).toBe(true);
    expect(run(project, "rev-parse", "HEAD")).toBe(prCommits[0]);
    expect(run(project, "status", "--porcelain", "--untracked-files=no")).toBe("");
  });

  it("only offers the removal when automatic clean-up is off", async () => {
    settings.autoCleanOnMerge = false;
    const status = merged();
    const read = vi.fn(async () => ({ ok: true as const, status }));
    const service = checkouts(read);
    await service.sweep();
    expect(read).not.toHaveBeenCalled();
    const offer = (await service.settle(task.id, status))!;
    expect(offer).toMatchObject({ state: "kept", text: "The checkout is no longer needed." });
    expect(open()).toBe(true);
    // Confirmed while another look, which doesn't know about it, is still under way.
    const looking = service.settle(task.id, status);
    expect((await service.settle(task.id, status, offer.removal))?.state).toBe("removed");
    expect((await looking)?.state).toBe("kept");
  });

  it("finds merges nobody looked at, and stops asking without a sign-in", async () => {
    const signedOut = vi.fn(async () => ({
      ok: false as const,
      reason: "gh_signed_out" as const,
      message: "",
    }));
    await checkouts(signedOut).sweep();
    expect(open()).toBe(true);
    const status = merged();
    await checkouts(vi.fn(async () => ({ ok: true as const, status }))).sweep();
    expect(open()).toBe(false);
  });

  it("still looks on GitHub when GitLab can't be asked", async () => {
    const status = merged();
    const onGitLab = {
      ...PR,
      host: "gitlab" as const,
      url: "https://gitlab.com/acme/orders/-/merge_requests/1",
    };
    const read = vi.fn(async (ref: PullRequestRef) =>
      ref.host === "gitlab"
        ? { ok: false as const, reason: "gh_missing" as const, message: "" }
        : { ok: true as const, status },
    );
    await checkouts(read, [onGitLab, { ...onGitLab, number: 2 }, PR]).sweep();
    expect(read).toHaveBeenCalledTimes(2);
    expect(open()).toBe(false);
  });

  it("continues from the merged work, not from an older local branch", async () => {
    const status = merged();
    const before = run(project, "rev-parse", "main");
    let duringRemoval: unknown;
    const host = {
      getWorktreeManager: () => manager,
      getBaseWorkspaceForTask: () => ({ path: project, permissions: { write: true } }),
      assertTaskBaseWorkspaceFilesystemAccess: vi.fn(),
      assertTaskWorkspaceFilesystemAccess: vi.fn(),
    } as unknown as AgentDaemon;
    const remove = GitService.removeCleanCheckout.bind(GitService);
    vi.spyOn(GitService, "removeCleanCheckout").mockImplementation(async (...args) => {
      duringRemoval = await assertContinuationCheckout(host, task).catch((error) => error);
      return remove(...args);
    });
    await checkouts().settle(task.id, status);
    expect(String(duringRemoval)).toContain("This checkout is closed");

    const plan = await planForkCheckout(host, task);
    expect(plan?.commit).toBe(status.mergeSha);
    expect(run(project, "show", `${plan!.commit}:orders.txt`)).toBe("after");
    // The person's own branch is theirs to move.
    expect(run(project, "rev-parse", "main")).toBe(before);

    fs.renameSync(origin, `${origin}.offline`);
    run(project, "update-ref", "-d", "refs/remotes/origin/main");
    await expect(planForkCheckout(host, task)).rejects.toThrow("Pull main in the project folder");
  });
});

describe("who still uses a checkout", () => {
  const idle = {
    hasExecutor: false,
    executorRunning: false,
    queued: false,
    retryPending: false,
    waitingForUser: false,
    autoResumable: true,
  };
  const info = { taskId: "t1", worktreePath: "/repo/.cowork-worktrees/t1" };
  const none = { terminals: [], previews: [], processes: [] as string[], release: false };
  const ask = (
    status: string,
    runtime: Partial<typeof idle> = {},
    places: Partial<typeof none> & { terminals?: string[]; previews?: string[] } = {},
    others: Record<string, string> = {},
  ) =>
    checkoutUser(
      {
        getTask: () => ({ status }) as Task,
        getWatchdogTaskRuntime: () => ({ ...idle, ...runtime }),
        listRunningTaskIdsForWatchdog: () => Object.keys(others),
        getEffectiveWorkspaceForTask: (id: string) => ({ path: others[id] }),
      } as unknown as AgentDaemon,
      info,
      { ...none, ...places },
    );

  it("lets go of a finished session nothing else needs", () => {
    for (const status of ["completed", "failed", "cancelled"]) expect(ask(status)).toBeUndefined();
    expect(ask("completed", {}, { terminals: ["/repo", "/repo/.cowork-worktrees/t10"] })).toBe(
      undefined,
    );
    expect(ask("completed", {}, {}, { other: "/repo" })).toBeUndefined();
  });

  it("names what needs it", () => {
    expect(ask("executing")).toBe("the session is still working in it");
    expect(ask("completed", { queued: true })).toBe("the session is still working in it");
    expect(ask("interrupted")).toBe("the session is still working in it");
    expect(ask("paused")).toBe("the session is waiting for your answer");
    expect(ask("completed", { waitingForUser: true })).toBe(
      "the session is waiting for your answer",
    );
    expect(ask("completed", {}, {}, { reviewer: `${info.worktreePath}/src` })).toBe(
      "another session is working in it",
    );
    expect(ask("completed", {}, { terminals: [info.worktreePath] })).toBe(
      "a terminal is open in it",
    );
    expect(ask("completed", {}, { previews: [`${info.worktreePath}/web`] })).toBe(
      "a preview runs from it",
    );
    expect(ask("completed", {}, { processes: ["/repo"] })).toBeUndefined();
    // Started by a sub-agent, whose own turn is over.
    expect(ask("completed", {}, { processes: [`${info.worktreePath}/web`] })).toBe(
      "a process still runs in it",
    );
    expect(ask("completed", {}, { release: true })).toBe("its release review needs it");
  });
});
