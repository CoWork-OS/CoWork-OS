import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Task, Workspace, WorktreeInfo } from "../../../shared/types";
import { inspectHandoffSource, inspectHandoffTarget } from "../session-handoff-checkout";

let repo: string, source: string, target: string, ws: Workspace, info: WorktreeInfo, task: Task;
function git(folder: string, ...args: string[]) {
  return execFileSync("git", ["-C", folder, "-c", "core.hooksPath=" + os.devNull, ...args], {
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
const write = (folder: string, file: string, text: string) =>
  fs.writeFileSync(path.join(folder, file), text);
const read = (folder: string, file = "hello.ts") =>
  fs.readFileSync(path.join(folder, file), "utf8");
const review = (paths = ["hello.ts"]) =>
  inspectHandoffSource(
    {
      getEffectiveWorkspaceForTask: () => ({ ...ws, path: source }),
      assertTaskBaseWorkspaceFilesystemAccess: () => repo,
      getWorktreeManager: () => ({ getWorktreeInfo: async () => info }),
    },
    ws,
    task,
    paths,
  );
const destination = () => ({ ...ws, id: "target", path: target });

describe("reviewed checkout changes", () => {
  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "handoff-git-")));
    source = path.join(repo, "source");
    target = path.join(repo, "target");
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.name", "Checkout fixture");
    git(repo, "config", "user.email", "fixture@example.invalid");
    write(repo, "hello.ts", "first\nold\nlast\n");
    write(repo, "notes.txt", "hello");
    write(repo, ".gitignore", "target/\nsource/\n");
    git(repo, "add", "hello.ts", "notes.txt", ".gitignore");
    git(repo, "commit", "-m", "base");
    const base = git(repo, "rev-parse", "HEAD");
    git(repo, "worktree", "add", "-b", "topic", source, base);
    git(repo, "worktree", "add", "-b", "continuation", target, base);
    write(source, "hello.ts", "first\ncommitted\nlast\n");
    git(source, "commit", "-am", "committed edit");
    write(source, "hello.ts", "first\ncommitted\nlocal\nlast\n");
    write(source, "notes.txt", "hello again");
    ws = {
      id: "source",
      path: repo,
      permissions: { read: true, write: true, delete: false, shell: false, network: false },
    } as Workspace;
    info = {
      taskId: "one",
      workspaceId: ws.id,
      status: "active",
      worktreePath: source,
      branchName: "topic",
      baseCommit: base,
      baseBranch: "main",
      createdAt: Date.now(),
    };
    task = {
      id: "one",
      workspaceId: ws.id,
      status: "paused",
      worktreeStatus: "active",
      worktreePath: source,
      worktreeBranch: "topic",
    } as Task;
  });
  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  it("carries committed and pending lines, requires the same clean base, supports receipt rollback", async () => {
    const { checkout, preview } = await review(["hello.ts", "notes.txt"]);
    expect(preview.diff).toContain("-old\n+committed\n+local");
    expect(checkout.files[0].insert).toBe("committed\nlocal\n");
    const plan = await inspectHandoffTarget(destination(), checkout);
    expect(plan.diff).toEqual(preview.diff);
    expect(plan.review.targetBranch).toBe("continuation");
    expect(read(target)).toEqual(read(repo));
    const rollback = plan.apply();
    expect(read(target)).toEqual(read(source));
    expect(read(target, "notes.txt")).toBe("hello again");
    rollback(false);
    expect(read(target)).toEqual(read(repo));
    expect(read(target, "notes.txt")).toBe("hello");
    const finish = (await inspectHandoffTarget(destination(), checkout)).apply();
    finish(true);
    expect(read(target)).toEqual(read(source));
    expect(git(target, "rev-parse", "HEAD")).toEqual(checkout.base);
    expect(read(repo)).toEqual("first\nold\nlast\n");
    await expect(inspectHandoffTarget(destination(), checkout)).rejects.toThrow(/local changes/);
  });
  it("refuses a dirty or non-linked target, and rechecks every file immediately before writing", async () => {
    const { checkout } = await review(["hello.ts", "notes.txt"]);
    await expect(inspectHandoffTarget(ws, checkout)).rejects.toThrow(/linked/);
    const plan = await inspectHandoffTarget(destination(), checkout);
    write(target, "notes.txt", "concurrent edit");
    expect(() => plan.apply()).toThrow(/destination changed/);
    expect(read(target)).toEqual(read(repo));
    expect(read(target, "notes.txt")).toBe("concurrent edit");
    await expect(inspectHandoffTarget(destination(), checkout)).rejects.toThrow(/local changes/);
    git(target, "commit", "-am", "advance destination");
    await expect(inspectHandoffTarget(destination(), checkout)).rejects.toThrow(/exact base/);
  });
  it("rejects links, aliases, untracked, ignored, hidden, and executable files", async () => {
    write(source, "private.txt", "local");
    write(source, "extra.txt", "untracked");
    for (const bad of [
      ".git/config",
      "../hello.ts",
      "private.txt",
      "extra.txt",
      "AGENTS.md",
      "tools.config.ts",
      ".cowork/hooks/x.ts",
    ]) {
      await expect(review([bad])).rejects.toThrow();
    }
    await expect(review(["hello.ts", "HELLO.ts"])).rejects.toThrow(/different/);
    write(source, ".gitignore", "hello.ts\n");
    await expect(review()).rejects.toThrow(/Ignored/);
    write(source, ".gitignore", "");
    fs.chmodSync(path.join(source, "hello.ts"), 0o755);
    await expect(review()).rejects.toThrow(/non-executable/);
    fs.unlinkSync(path.join(source, "hello.ts"));
    fs.symlinkSync(path.join(repo, "hello.ts"), path.join(source, "hello.ts"));
    await expect(review()).rejects.toThrow(/symlink/);
    fs.unlinkSync(path.join(source, "hello.ts"));
    fs.linkSync(path.join(source, "notes.txt"), path.join(source, "hello.ts"));
    await expect(review()).rejects.toThrow(/links/);
  });
  it("enforces access profiles on the selected file and rejects sensitive or binary text", async () => {
    const { checkout } = await review();
    await expect(
      inspectHandoffTarget(
        { ...destination(), permissions: { ...ws.permissions, write: false } },
        checkout,
      ),
    ).rejects.toThrow(/denied/i);
    write(source, "hello.ts", "const password = 'example for scanner';");
    await expect(review()).rejects.toThrow(/credentials/);
    write(source, "hello.ts", "\0abc");
    await expect(review()).rejects.toThrow(/UTF-8/);
    write(source, "hello.ts", "a".repeat(65537));
    await expect(review()).rejects.toThrow(/64 KiB/);
    ws.permissions.read = false;
    await expect(review()).rejects.toThrow(/denied/i);
  });
  it("changes revision on a source edit and refuses unreviewed content or a different branch", async () => {
    const { checkout, preview } = await review();
    write(source, "hello.ts", "different\n");
    expect((await review()).preview.revision).not.toBe(preview.revision);
    checkout.files[0].insert = "other\n";
    await expect(inspectHandoffTarget(destination(), checkout)).rejects.toThrow(/invalid/);
    git(source, "switch", "-c", "different");
    await expect(review()).rejects.toThrow(/branch/);
    task.status = "executing";
    await expect(review()).rejects.toThrow(/Pause/);
  });
});
