// Only drive-desktop's disposable, empty test profile may be seeded here.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, TaskEventRepository, WorktreeInfoStore } = req(
  "./dist/electron/electron/database/repositories.js",
);

export async function makeCheckoutFixture({ relaunch, seeded, profile }, { previewScript } = {}) {
  const ws = seeded.workspace;
  assert.equal(ws.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.tasks.length, 0);
  assert.equal(fs.existsSync(path.join(ws.path, ".git")), false);
  const root = fs.realpathSync(ws.path);
  function git(folder, ...args) {
    const dir = fs.realpathSync(folder);
    assert.ok(dir === root || dir.startsWith(root + path.sep));
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  const sessions = [];
  let { app, page } = await relaunch({
    whileClosed: async () => {
      git(root, "init", "-b", "main");
      git(root, "config", "user.name", "Local checkout fixture");
      git(root, "config", "user.email", "fixture@example.invalid");
      fs.writeFileSync(path.join(root, ".gitignore"), ".cowork-worktrees/\n.cowork/\n");
      fs.writeFileSync(path.join(root, "checkout.txt"), "checkout-file-main\n");
      git(root, "add", ".gitignore", "checkout.txt");
      git(root, "-c", "commit.gpgsign=false", "commit", "-m", "Initial checkout");
      const base = git(root, "rev-parse", "HEAD");
      const man = new DatabaseManager();
      try {
        const db = man.getDatabase();
        const store = new TaskStore(db),
          events = new TaskEventRepository(db),
          worktrees = new WorktreeInfoStore(db);
        for (const [index, branch] of ["main", "review/a", "review/b"].entries()) {
          const task = store.create({
            workspaceId: ws.id,
            title: (previewScript ? "Visual check " : "Terminal ") + branch,
            prompt: "Inspect checkout.txt",
            status: "executing",
            source: "local",
            agentConfig: { worktreeMode: index ? "worktree" : "local", taskOrigin: "build" },
          });
          const wt = index ? path.join(root, ".cowork-worktrees", task.id.slice(0, 8)) : root;
          const t = Date.now() - index * 60000;
          if (index) {
            git(root, "worktree", "add", "-b", branch, wt, base);
            fs.writeFileSync(path.join(wt, "checkout.txt"), "checkout-file-" + branch + "\n");
            if (previewScript) {
              // Only the task checkout offers a preview. Looking for the manifest
              // in the base folder would hide the real user's Start action.
              fs.writeFileSync(
                path.join(wt, "package.json"),
                JSON.stringify({
                  name: "local-qa",
                  private: true,
                  scripts: { dev: "node server.cjs" },
                }),
              );
              fs.writeFileSync(path.join(wt, "server.cjs"), previewScript);
              git(wt, "add", "checkout.txt", "package.json", "server.cjs");
              git(wt, "-c", "commit.gpgsign=false", "commit", "-m", "Prepare " + branch);
            }
          }
          const summary = "Review checkout.txt";
          [
            ["user_message", { message: "Inspect checkout.txt" }],
            ["file_modified", { path: "checkout.txt", filePath: "checkout.txt" }],
            ["assistant_message", { message: summary }],
            ["task_completed", { message: summary }],
          ].forEach(([type, payload], idx) =>
            events.create({
              taskId: task.id,
              type,
              seq: idx + 1,
              timestamp: t + idx,
              payload: { taskRunId: task.runId, ...payload },
            }),
          );
          assert.ok(
            store.transition(task, {
              status: "completed",
              terminalStatus: "ok",
              completedAt: t + 3,
              resultSummary: summary,
            }),
          );
          if (index) {
            db.prepare(
              "UPDATE tasks SET updated_at=?,created_at=?,worktree_path=?,worktree_branch=?,worktree_status='active' WHERE id=?",
            ).run(t + 3, t, wt, branch, task.id);
            worktrees.create({
              taskId: task.id,
              workspaceId: ws.id,
              repoPath: root,
              worktreePath: wt,
              branchName: branch,
              baseBranch: "main",
              baseCommit: base,
              status: "active",
              createdAt: t,
            });
          }
          sessions.push({ id: task.id, wt, branch });
        }
      } finally {
        man.close();
      }
    },
  });
  return { app, page, sessions, git, ws, root };
}
