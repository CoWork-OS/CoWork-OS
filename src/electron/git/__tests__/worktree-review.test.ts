import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { describe, it, expect, afterEach, vi } from "vitest";
import type { Task, WorktreeInfo, WorktreeCheck } from "../../../shared/types";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import { splitPatch } from "../../../shared/review-patch";
import type { AgentDaemon } from "../../agent/daemon";
import { GitService } from "../GitService";
import { commitOutputs } from "../commit-outputs";
import { WorktreeReview } from "../worktree-review";
import { excludeResumeCheckpoints } from "../../agent/workspace-private-paths";
import { assertContinuationCheckout, planForkCheckout } from "../../agent/checkout-continuation";
import { branchTestKey, mergedBranchEvidence } from "../related-branch-evidence";
import { worktreeContentKey } from "../../preview/preview-checkout";
import { ReleaseFiles } from "../../release-review/files";
import type { ArtifactRepository } from "../../database/repository-facades";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createReview() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-worktree-")));
  roots.push(root);
  const base = path.join(root, "project");
  const branch = path.join(root, "alternative");
  fs.mkdirSync(base);
  const run = (folder: string, ...args: string[]) =>
    execFileSync("git", ["-C", folder, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const git = (...args: string[]) => run(branch, ...args);
  const project = (...args: string[]) => run(base, ...args);
  project("init", "-b", "main");
  project("config", "user.name", "QA");
  project("config", "user.email", "fixture@example.invalid");
  project("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(base, "orders.txt"), "before\n");
  fs.writeFileSync(path.join(base, "extra.md"), "keep\n");
  fs.writeFileSync(path.join(base, ".gitignore"), "logs/\nignored.txt\n");
  project("add", ".");
  project("commit", "-m", "Initial commit");
  const baseCommit = project("rev-parse", "HEAD");
  project("worktree", "add", "-b", "review/fix", branch, baseCommit);
  const write = (file: string, text: string | Buffer) =>
    fs.writeFileSync(path.join(branch, file), text);
  write("orders.txt", "after\n");
  git("commit", "-am", "One row per order");
  const info: WorktreeInfo = {
    taskId: "t1",
    workspaceId: "demo",
    repoPath: base,
    worktreePath: branch,
    branchName: "review/fix",
    baseBranch: "main",
    baseCommit,
    status: "active",
    createdAt: Date.now(),
    lastCommitSha: git("rev-parse", "HEAD"),
  };
  const task = {
    id: "t1",
    workspaceId: "demo",
    title: "Sort orders",
    runId: "run-1",
    status: "completed",
    terminalStatus: "ok",
    worktreeStatus: "active",
    worktreePath: branch,
    worktreeBranch: info.branchName,
    currentAttempt: 1,
  } as Task;
  const history: WorktreeCheck[] = [];
  const logEvent = vi.fn((_id: string, name: string, data: { worktreeCheck?: WorktreeCheck }) => {
    if (name === "worktree_checked" && data.worktreeCheck) history.unshift(data.worktreeCheck);
  });
  const host = {
    getTask: () => task,
    readTaskReviewEvents: async () => [],
    assertTaskWorkspaceFilesystemAccess: vi.fn(),
    assertTaskBaseWorkspaceFilesystemAccess: vi.fn(),
    logEvent,
  };
  const reviewer = new WorktreeReview(host as unknown as AgentDaemon);
  vi.spyOn(reviewer, "history").mockImplementation(async () => history.slice());
  const inspect = async () => (await reviewer.inspect(info)).candidate;
  const act = async (
    action: "inspect" | "status" | "check" | "prepare" | "remove" | "update",
    revision?: string,
  ) =>
    reviewer.act(info, {
      action,
      taskId: task.id,
      revision: revision ?? (await inspect()).revision,
    });
  return { info, host, task, history, inspect, reviewer, act, write, git, project, branch, base };
}

describe("reviewing a real Git worktree", { timeout: 30000 }, () => {
  it("keeps resume files local with profile permission, preserving tracked and owner edits", () => {
    const { base, project } = createReview();
    const checkpoints = path.join(base, ".cowork/memory/transcripts/checkpoints");
    fs.mkdirSync(checkpoints, { recursive: true });
    fs.writeFileSync(path.join(checkpoints, "sample.json"), "{}");
    fs.writeFileSync(path.join(base, "notes.txt"), "owner");
    const before = fs.readFileSync(path.join(base, ".gitignore"), "utf8");
    const pending = () => project("status", "--short", "-uall");
    excludeResumeCheckpoints(
      base,
      () => true,
      () => false,
    );
    expect(pending()).toContain("sample.json");
    excludeResumeCheckpoints(
      base,
      () => false,
      () => true,
    );
    expect(pending()).toContain("sample.json");
    excludeResumeCheckpoints(
      base,
      () => true,
      () => true,
    );
    expect(pending()).toEqual("?? notes.txt");
    expect(fs.readFileSync(path.join(base, ".gitignore"), "utf8")).toEqual(before);
    expect(fs.existsSync(path.join(checkpoints, "sample.json"))).toBe(true);
  });

  it("keeps follow-ups on the assigned checkout and forks from the committed version only", async () => {
    const { base, branch, task, info, host, reviewer, write, git } = createReview();
    const manager = {
      isClosing: () => false,
      getWorktreeInfo: async () => info,
      getWorktreeStoragePath: async () => path.join(base, ".cowork-worktrees"),
      inspectCandidate: () => reviewer.inspect(info),
    };
    const daemon = {
      ...host,
      getWorktreeManager: () => manager,
      getBaseWorkspaceForTask: () => ({
        id: task.workspaceId,
        path: base,
        permissions: { write: true },
      }),
    } as unknown as AgentDaemon;
    task.agentConfig = {
      modelKey: "editor",
      compareGroupId: "A",
      compareVariant: 1,
      compareCheckCommand: "node --test",
      toolRestrictions: ["browser"],
    };
    await expect(assertContinuationCheckout(daemon, task, branch)).resolves.toBeUndefined();
    await expect(assertContinuationCheckout(daemon, task, base)).rejects.toThrow("unavailable");
    const plan = await planForkCheckout(daemon, task);
    expect(plan?.config).toMatchObject({
      modelKey: "editor",
      worktreeCheckCommand: "node --test",
      worktreeBaseBranch: "main",
      worktreeBaseCommit: git("rev-parse", "HEAD"),
      toolRestrictions: ["browser"],
    });
    expect(plan?.config.compareGroupId).toBeUndefined();
    write("orders.txt", "not ready\n");
    await expect(planForkCheckout(daemon, task)).rejects.toThrow("pending");
    git("switch", "-c", "manual");
    await expect(assertContinuationCheckout(daemon, task)).rejects.toThrow("switched");
    task.worktreeStatus = "merged";
    info.status = "merged";
    await expect(assertContinuationCheckout(daemon, task)).rejects.toThrow("closed");
    expect((await planForkCheckout(daemon, task))?.commit).toBe(info.baseCommit);
  });

  it("starts a rerun at the branch's last commit before the message, past pending edits", async () => {
    const { base, task, info, host, reviewer, write, git } = createReview();
    const manager = {
      isClosing: () => false,
      getWorktreeInfo: async () => info,
      getWorktreeStoragePath: async () => path.join(base, ".cowork-worktrees"),
      inspectCandidate: () => reviewer.inspect(info),
    };
    const events: unknown[] = [];
    const daemon = {
      ...host,
      readTaskReviewEvents: async () => events,
      getWorktreeManager: () => manager,
      getBaseWorkspaceForTask: () => ({
        id: task.workspaceId,
        path: base,
        permissions: { write: true },
      }),
    } as unknown as AgentDaemon;
    const commitAt = (name: string, at: string) => {
      write(name, `${name}\n`);
      git("add", name);
      process.env.GIT_COMMITTER_DATE = at;
      try {
        git("commit", "-m", name);
      } finally {
        delete process.env.GIT_COMMITTER_DATE;
      }
      return git("rev-parse", "HEAD");
    };
    const first = commitAt("first.txt", "2030-01-01T10:00:00Z");
    const second = commitAt("second.txt", "2030-01-01T12:00:00Z");
    write("pending.txt", "not committed\n");
    const planAt = async (at: string) =>
      (await planForkCheckout(daemon, task, Date.parse(at)))?.commit;
    expect(await planAt("2030-01-01T11:00:00Z")).toBe(first);
    expect(await planAt("2020-01-01T00:00:00Z")).toBe(info.baseCommit);
    // Git keeps whole seconds. A commit from the message's own second counts as made before it,
    // as when the message was waiting, unless CoWork recorded that it came after.
    const at = "2030-01-01T12:00:00.300Z";
    expect(await planAt(at)).toBe(second);
    events.push({ timestamp: Date.parse(at) + 200, payload: { sha: second } });
    expect(await planAt(at)).toBe(first);
  });

  it("only commits approved checkout paths automatically and preserves partial work", async () => {
    const { task, reviewer, write, git, info, branch } = createReview();
    task.worktreeStatus = "committing";
    write("new.csv", "2,35\n");
    const first = await reviewer.commitRun(info, "Finish export");
    expect(first?.paths).toEqual(["new.csv"]);
    write("orders.txt", "staged\n");
    git("add", "orders.txt");
    write("orders.txt", "changed again\n");
    await expect(reviewer.commitRun(info, "Cannot take partial edits")).rejects.toThrow("Partial");
    expect(git("show", ":orders.txt")).toBe("staged");
    git("add", "orders.txt");
    fs.mkdirSync(path.join(branch, ".cowork"));
    write(".cowork/cowork-report-test.md", "Local report");
    await expect(reviewer.commitRun(info, "Cannot take internal files")).rejects.toThrow(
      "internal",
    );
    expect(git("rev-parse", "HEAD")).toBe(first?.sha);
    expect(git("status", "--short")).toContain("?? .cowork/");
  });

  it("separates the active branch, recorded commits and later pending edits", async () => {
    const { info, act, write, git, inspect, reviewer } = createReview();
    const first = git("rev-parse", "HEAD");
    write("orders.txt", "final\n");
    git("commit", "-am", "Second run");
    const second = git("rev-parse", "HEAD");
    write("local.txt", "uncommitted draft\n");
    const { revision } = await inspect();
    const result = await act("inspect", revision);
    expect(result.checkpoints?.map((c) => c.commit)).toEqual([second, first]);
    expect(result.diff).toContain("+final");
    expect(result.pendingDiff).toContain("+uncommitted draft");
    const inspectCommit = (commit: string) =>
      reviewer.act(info, { action: "checkpoint", taskId: info.taskId, revision, commit });
    const previous = await inspectCommit(first);
    expect(previous.diff).toContain("+after");
    expect(previous.diff).not.toContain("final");
    expect(previous.pendingDiff).toBeUndefined();
    await expect(inspectCommit(info.baseCommit)).rejects.toThrow("outside");
    write("orders.txt", "changed");
    await expect(inspectCommit(second)).rejects.toThrow("Changed");
    expect(git("rev-parse", "HEAD")).toBe(second);
  });

  it("separates a commit still being saved from the ready, unchecked state", async () => {
    const { task, act, inspect } = createReview();
    task.worktreeStatus = "committing";
    expect(await inspect()).toMatchObject({
      state: "blocked",
      reason: expect.stringMatching(/Saving this run/),
    });
    await expect(act("check")).rejects.toThrow("Finish");
    task.worktreeStatus = "active";
    expect((await inspect()).state).toBe("unchecked");
  });

  it("shows a recent pass in the session only while the same checkout qualifies", async () => {
    const { info, reviewer, act, write } = createReview();
    const summary = async () =>
      (await reviewer.act(info, { action: "status", taskId: info.taskId })).snapshot;
    expect((await summary())?.state).toBe("unchecked");
    await act("check");
    expect((await summary())?.state).toBe("passed");
    write("late.txt", "one more");
    expect(await summary()).toMatchObject({ state: "changed", pending: 1 });
  });

  it("counts each committed path once, including a rename and a newline in a path", async () => {
    const { branch, write, git } = createReview();
    git("mv", "extra.md", "notes.md");
    write("new\nfile.csv", "one,two\n");
    const result = await GitService.commitAll(branch, "Update two files");
    expect(result).toEqual({
      sha: git("rev-parse", "HEAD"),
      filesChanged: 2,
      paths: ["new\nfile.csv", "notes.md"],
    });
    expect(await GitService.commitAll(branch, "No changes")).toBeNull();
  });

  it("projects only existing regular files the task can read, excluding internal reports", () => {
    const { host, task, branch, write } = createReview();
    write("orders.csv", "orders");
    write(".env", "fixture");
    fs.mkdirSync(path.join(branch, ".cowork"));
    write(".cowork/summary.md", "results");
    fs.symlinkSync(path.join(branch, "orders.csv"), path.join(branch, "alternate.csv"));
    host.assertTaskWorkspaceFilesystemAccess.mockImplementation((_id: string, file: string) => {
      if (file.endsWith("extra.md")) throw new Error("Cannot view this file");
    });
    expect(
      commitOutputs(host, task.id, branch, [
        "missing.csv",
        "alternate.csv",
        "extra.md",
        "../file",
        ".env",
        ".cowork/summary.md",
        "orders.csv",
      ]),
    ).toEqual(["orders.csv"]);
  });

  it("probes only current eligibility and never trusts a passing snapshot after a new edit", async () => {
    const { act, inspect, write, base } = createReview();
    await act("check");
    const c = await inspect();
    const status = await act("status", c.revision);
    expect(status.snapshot).toEqual({
      revision: c.revision,
      state: "passed",
      checkedAt: c.history[0].checkedAt,
      head: c.head,
      kind: c.kind,
      pending: 0,
    });
    const inspected = await act("inspect", status.snapshot!.revision!);
    expect(inspected.inspected).toMatchObject({
      revision: c.revision,
      head: c.head,
      baseBranch: c.baseBranch,
      ancestor: c.ancestor,
      pending: 0,
    });
    expect(inspected.inspected?.stats.filesChanged).toBe(c.history[0].paths.length);
    expect(status.diff).toBeUndefined();
    fs.writeFileSync(path.join(base, "my-work.md"), "local");
    expect((await act("status", c.revision)).snapshot?.targetBlock).toContain("pending");
    write("orders.txt", "changed");
    await expect(act("status", c.revision)).rejects.toThrow("Changed after check");
  });
  it.each(["cleaned", "merged"] as const)(
    "follows committed release files after a %s checkout and rejects a different branch",
    async (status) => {
      const { task, info, history, host, project, branch, base, act, git, write } = createReview();
      write("orders.csv", "id,amount\n1,108\n");
      git("add", "orders.csv");
      git("commit", "-m", "Include the export");
      await act("check");
      project("merge", "--ff-only", info.branchName);
      if (status === "cleaned") project("worktree", "remove", branch);
      info.status = task.worktreeStatus = status;
      info.mergeResult = { success: true, mergeSha: history[0].head, checkedRevision: history[0] };
      const alias = path.join(path.dirname(base), "project-link");
      fs.symlinkSync(base, alias, "junction");
      const workspace = {
        id: task.workspaceId,
        name: "Orders",
        path: alias,
        permissions: { read: true, write: true },
      };
      const original = {
        id: "orders",
        taskId: task.id,
        path: path.join(branch, "orders.csv"),
        sha256: "original",
      };
      const artifacts = { findById: vi.fn(async () => original) };
      const files = new ReleaseFiles(
        {
          ...host,
          getEffectiveWorkspaceForTask: () => workspace,
          getBaseWorkspaceForTask: () => workspace,
          getWorktreeManager: () => ({ getWorktreeInfo: async () => info }),
        } as unknown as AgentDaemon,
        artifacts as unknown as ArtifactRepository,
      );
      const access = vi.fn();
      const inspect = () => files.inspect(access, original.id);
      const first = await inspect();
      expect(first?.file).toMatchObject({ name: "orders.csv", mergedInto: "main" });
      expect(first?.bytes?.toString()).toContain("108");
      expect(first?.resolvedPath).toBe(path.join(base, "orders.csv"));
      expect(access).toHaveBeenCalledWith(task.id, "view");
      expect(host.assertTaskBaseWorkspaceFilesystemAccess).toHaveBeenCalledWith(
        task.id,
        first?.resolvedPath,
        "read",
        "merged export",
      );
      const target = path.join(base, "orders.csv");
      fs.writeFileSync(target, "id,amount\n2,144\n");
      expect((await inspect())?.bytes?.toString()).toContain("144");
      project("switch", "-c", "not-the-release");
      expect((await inspect())?.file.hash).toBeUndefined();
      project("switch", "main");
      fs.unlinkSync(target);
      expect((await inspect())?.bytes).toBeUndefined();
      fs.symlinkSync(path.join(base, "orders.txt"), target);
      expect((await inspect())?.bytes).toBeUndefined();
      project("restore", "--", "orders.csv");
      info.mergeResult.checkedRevision = { ...history[0], passed: false };
      expect((await inspect())?.bytes).toBeUndefined();
      info.mergeResult.checkedRevision = history[0];
      access.mockRejectedValue(new Error("No longer shared"));
      expect((await inspect())?.bytes).toBeUndefined();
    },
  );
  it("recreates the exact test and preview keys after checkout cleanup and fails closed on drift", async () => {
    const { task, info, history, host, project, branch, base, reviewer, act } = createReview();
    await act("check");
    const { candidate, fingerprint } = await reviewer.inspect(info);
    const contentKey = worktreeContentKey(task, branch, info.branchName, candidate);
    const key = branchTestKey(contentKey, fingerprint, null, history[0]);
    project("merge", "--ff-only", info.branchName);
    project("worktree", "remove", branch);
    info.status = "cleaned";
    task.worktreeStatus = "cleaned";
    info.mergeResult = { success: true, mergeSha: candidate.head, checkedRevision: history[0] };
    const recipe = vi.fn().mockReturnValue(null);
    const merged = async () =>
      mergedBranchEvidence(
        {
          ...host,
          getWorktreeManager: () => ({ getSetupRecipe: recipe, getWorktreeInfo: async () => info }),
        } as unknown as AgentDaemon,
        task,
        { id: task.workspaceId, path: base } as import("../../../shared/types").Workspace,
      );
    expect(await merged()).toMatchObject({
      testKey: key,
      checkout: { contentKey, revision: candidate.revision, fingerprint },
    });
    recipe.mockReturnValue({ copyFiles: ["dev.txt"] });
    expect((await merged()).testKey).not.toBe(key);
    for (const change of [
      { tree: "other" },
      { target: "moved" },
      { runId: "older" },
      { passed: false },
      { checkedAt: NaN },
    ]) {
      info.mergeResult.checkedRevision = { ...history[0], ...change };
      await expect(merged()).rejects.toThrow();
    }
    info.mergeResult.checkedRevision = history[0];
    task.currentAttempt = 2;
    await expect(merged()).rejects.toThrow();
    task.currentAttempt = 1;
    project("commit", "--allow-empty", "-m", "New target");
    await expect(merged()).rejects.toThrow("merged checkout");
  });
  it("keeps an installed program’s branch check pending for manual review", async () => {
    const { task, info, history, inspect } = createReview();
    task.agentConfig = {
      externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG,
      worktreeMode: "worktree",
      worktreeBaseCommit: info.baseCommit,
      worktreeCheckCommand: "node --version",
    };
    expect(task.successCriteria).toBeUndefined();
    expect(await inspect()).toMatchObject({
      kind: "command",
      command: "node --version",
      state: "unchecked",
    });
    expect(history).toHaveLength(0);
    task.agentConfig = {
      ...task.agentConfig,
      worktreeCheckCommand: undefined,
      compareGroupId: "group-one",
      compareVariant: 2,
      compareCheckCommand: "npm test",
    };
    expect(await inspect()).toMatchObject({
      kind: "command",
      command: "npm test",
      state: "unchecked",
    });
    expect(history).toHaveLength(0);
  });
  it("binds the passing result to the complete receipt and the current task attempt", async () => {
    const { info, history, task, inspect, act, reviewer } = createReview();
    expect((await inspect()).state).toBe("unchecked");
    const result = await act("check");
    expect(result.check).toMatchObject({
      kind: "patch",
      exitCode: 0,
      passed: true,
      paths: ["orders.txt"],
    });
    const { revision } = history[0];
    expect((await reviewer.requirePassed(info, revision)).candidate.state).toBe("passed");
    const previous = { ...history[0] };
    for (const delta of [
      { exitCode: undefined },
      { tree: "unrelated" },
      { paths: [] },
      { target: "new" },
      { command: "other" },
      { runId: "older" },
      { environment: "different" },
    ]) {
      history[0] = { ...previous, ...delta };
      expect((await inspect()).state).toBe("changed");
      await expect(reviewer.requirePassed(info, revision)).rejects.toThrow("Changed after check");
    }
    history[0] = previous;
    task.currentAttempt = 2;
    await expect(reviewer.requirePassed(info, revision)).rejects.toThrow("Changed after check");
    task.currentAttempt = 1;
    task.runId = "run-2";
    expect((await inspect()).state).toBe("changed");
  });
  it("regards only required regular files present in the commit and checkout as evidence", async () => {
    const { info, task, act, write, inspect, reviewer, branch } = createReview();
    task.successCriteria = { type: "file_exists", filePaths: ["orders.txt"] };
    const check = await act("check");
    expect(check.check).toMatchObject({ kind: "files", passed: true });
    const current = (await inspect()).revision;
    fs.unlinkSync(path.join(branch, "orders.txt"));
    await expect(reviewer.requirePassed(info, current)).rejects.toThrow("Changed");
    write("orders.txt", "after\n");
    write("ignored.txt", "not part of the commit\n");
    task.successCriteria.filePaths = ["ignored.txt"];
    expect((await inspect()).state).toBe("blocked");
    await expect(act("check")).rejects.toThrow("Required files");
    task.successCriteria.filePaths = ["../other.txt"];
    await expect(inspect()).rejects.toThrow("outside this checkout");
    task.successCriteria = { type: "shell_command", command: "" };
    await expect(inspect()).rejects.toThrow("Missing check command");
  });
  it("leaves a split index alone and refuses to prepare changes made after inspection", async () => {
    const { git, act, write, inspect } = createReview();
    const before = git("rev-parse", "HEAD");
    write("orders.txt", "only staged\n");
    git("add", "orders.txt");
    write("orders.txt", "more content\n");
    const partial = await inspect();
    await expect(act("prepare", partial.revision)).rejects.toThrow("partial");
    expect(git("show", ":orders.txt")).toBe("only staged");
    write("orders.txt", "newer\n");
    await expect(act("prepare", partial.revision)).rejects.toThrow("Changed");
    expect(git("rev-parse", "HEAD")).toBe(before);
  });
  it("preserves staged renames, deleted paths, Unicode and literal new file contents", async () => {
    const { git, write, act, inspect, project, branch } = createReview();
    const before = project("rev-parse", "HEAD");
    git("mv", "orders.txt", "çalışma list.txt");
    fs.unlinkSync(path.join(branch, "extra.md"));
    write("note.md", "diff --git a/a b/b\nNew file · not another file\n");
    const current = await inspect();
    expect(current.pending.sort()).toEqual(
      ["orders.txt", "çalışma list.txt", "extra.md", "note.md"].sort(),
    );
    const diff = await act("inspect");
    expect(
      splitPatch(diff.pendingDiff!)
        .map((f) => f.title)
        .sort(),
    ).toEqual(current.pending.sort());
    expect((await act("prepare", current.revision)).success).toBe(true);
    expect(git("status", "--short")).toBe("");
    expect(git("show", "HEAD:çalışma list.txt")).toBe("after");
    expect((await inspect()).state).toBe("changed");
    expect(project("rev-parse", "HEAD")).toBe(before);
  });
  it("preserves ignored files on removal and defers binary or sensitive pending files to manual review", async () => {
    const { act, write, git, branch } = createReview();
    write("ignored.txt", "local preferences");
    await expect(act("remove")).rejects.toThrow("exist only there: ignored.txt");
    expect(fs.readFileSync(path.join(branch, "ignored.txt"), "utf8")).toBe("local preferences");
    write(".env", "LOCAL_SETTING=sample\n");
    await expect(act("prepare")).rejects.toThrow("sensitive");
    fs.unlinkSync(path.join(branch, ".env"));
    write("binary.dat", Buffer.from([1, 0, 2]));
    await expect(act("prepare")).rejects.toThrow("binary");
    expect(git("status", "--short")).toBe("?? binary.dat");
  });
  it("preserves another person's primary edit and requires fresh evidence for the combined revision", async () => {
    const { base, project, inspect, act, info, reviewer } = createReview();
    const first = await act("check");
    const current = first.check!;
    fs.writeFileSync(path.join(base, "memo.md"), "from a colleague\n");
    // Plain git stash would leave this untracked file in place and the merge blocked.
    expect(await inspect()).toMatchObject({
      targetBlock:
        "Project folder has 1 pending edit. Commit it, move it or use git stash -u before merging.",
      targetPending: [{ path: "memo.md", untracked: true }],
    });
    expect((await GitService.mergeToBase(base, "main", current.target, current.head)).success).toBe(
      false,
    );
    project("add", "memo.md");
    project("commit", "-m", "Keep the note");
    expect((await inspect()).state).toBe("behind");
    await expect(reviewer.requirePassed(info, current.revision)).rejects.toThrow(
      "Changed after check",
    );
    expect((await act("update")).success).toBe(true);
    expect((await inspect()).state).toBe("changed");
    const rechecked = (await act("check")).check!;
    expect(
      (await GitService.mergeToBase(base, "main", rechecked.target, rechecked.head)).success,
    ).toBe(true);
    expect(project("rev-parse", "HEAD")).toBe(rechecked.head);
    expect(project("show", "HEAD:memo.md")).toBe("from a colleague");
    expect(
      (await GitService.mergeToBase(base, "main", rechecked.target, rechecked.head)).success,
    ).toBe(false);
  });
});
