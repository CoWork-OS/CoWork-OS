/** Run only via scripts/qa/drive-desktop.mjs in its disposable profile, starting with --sessions=0.
 * Sets up a local-only fixture with two completed sessions and two real Git worktrees.
 * The old check events are seeded. The host must refuse them. All new checks run through CoWork.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, TaskEventRepository, WorkspaceStore, WorktreeInfoStore, ArtifactStore } = req(
  "./dist/electron/electron/database/repositories.js",
);
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);
function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function runTest(dir) {
  return spawnSync(process.execPath, ["--test", "export.test.mjs"], { cwd: dir, encoding: "utf8" })
    .status;
}
const file = (dir, name, contents) => fs.writeFileSync(path.join(dir, name), contents);
const bad = "export const rows = ids => ids;\n";
const fixes = [
  "export const rows = ids => [...new Set(ids)];\n",
  "export const rows = ids => ids.filter((id,i)=>ids.indexOf(id)===i);\n",
];
const test =
  'import {test} from "node:test";\nimport assert from "node:assert/strict";\nimport {rows} from "./export.mjs";\ntest("one copy per order, first seen order",()=>assert.deepEqual(rows([2,4,2,1]),[2,4,1]));\n';
export async function branchFixture({ relaunch, seeded, profile }, options = {}) {
  const ws = seeded.workspace;
  assert.equal(ws.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const sessions = [];
  const title = "Fix duplicate rows in CSV";
  const prompt =
    "Keep one row per order in the existing export. Preserve the order of the first occurrence.";
  const group = randomUUID();
  let delivery;
  const { page, app } = await relaunch({
    whileClosed: async () => {
      git(ws.path, "init", "-b", "main");
      git(ws.path, "config", "user.name", "Local fixture");
      git(ws.path, "config", "user.email", "fixture@example.invalid");
      file(ws.path, ".gitignore", ".cowork-worktrees/\n.cowork/\n");
      file(ws.path, "export.mjs", bad);
      file(ws.path, "export.test.mjs", test);
      if (options.delivery) {
        file(
          ws.path,
          "generate.mjs",
          'import {rows} from "./export.mjs";\nprocess.stdout.write("id,amount\\n"+rows([2,4,2,1]).map(id=>id+",36.00\\n").join(""));\n',
        );
        git(ws.path, "add", "generate.mjs");
      }
      git(ws.path, "add", ".gitignore", "export.mjs", "export.test.mjs");
      git(ws.path, "commit", "-m", "Initial export with duplicate rows");
      const base = git(ws.path, "rev-parse", "HEAD");
      assert.equal(runTest(ws.path), 1);
      const man = new DatabaseManager();
      try {
        const db = man.getDatabase();
        const settings = new SecureSettingsRepository(db);
        const llm = settings.load("llm");
        settings.save("llm", {
          ...llm,
          ...options.settings,
          cachedOpenAICompatibleModels: [
            { key: "scripted-model", displayName: "Review A", description: "Scripted local model" },
            { key: "second-model", displayName: "Review B", description: "Second local model" },
          ],
        });
        const store = new TaskStore(db),
          events = new TaskEventRepository(db),
          worktrees = new WorktreeInfoStore(db);
        for (let i = 1; i <= (options.coverage || 2); i++) {
          const variant = options.coverage
            ? options.coverage > 3 && (i === 2 || i === 3)
              ? i - 1
              : 0
            : i;
          const task = store.create({
            workspaceId: ws.id,
            title,
            prompt,
            status: "executing",
            source: "local",
            agentConfig: {
              worktreeMode: "worktree",
              taskOrigin: "build",
              ...(variant ? { compareGroupId: group, compareVariant: variant } : {}),
              worktreeBaseCommit: base,
              compareCheckCommand: "node --test export.test.mjs",
              accessProfileId: "approve_for_me",
            },
          });
          const wt = path.join(ws.path, ".cowork-worktrees", task.id.slice(0, 8));
          const branch =
            "review/" +
            (options.coverage
              ? "change-" + String(i).padStart(2, "0")
              : i === 1
                ? "set"
                : "filter");
          git(ws.path, "worktree", "add", "-b", branch, wt, base);
          const change =
            options.coverage && i !== 1 && i !== options.coverage
              ? "file-" + i + ".mjs"
              : "export.mjs";
          file(wt, change, fixes[i === 1 ? 0 : 1]);
          git(wt, "add", change);
          git(wt, "commit", "-m", "Remove duplicate order ids");
          const head = git(wt, "rev-parse", "HEAD");
          if (!options.coverage) assert.equal(runTest(wt), 0);
          const t = Date.now() - i * 60000;
          const summary = options.coverage
            ? "Prepared a separate local candidate."
            : "The export now keeps one row per order. The order preservation test passed.";
          const said = [
            ["user_message", prompt],
            ["verification_passed", "node --test export.test.mjs passed"],
            ["assistant_message", summary],
            ["task_completed", summary],
          ];
          said.forEach(([type, message], index) =>
            events.create({
              taskId: task.id,
              type,
              seq: index + 1,
              timestamp: t + index,
              payload: {
                taskRunId: task.runId,
                message,
                ...(index === 0 && options.attachments ? { images: options.attachments } : {}),
              },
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
          db.prepare(
            "UPDATE tasks SET updated_at=?,created_at=?,worktree_path=?,worktree_branch=?,worktree_status='active' WHERE id=?",
          ).run(t + 3, t, wt, branch, task.id);
          worktrees.create({
            taskId: task.id,
            workspaceId: ws.id,
            repoPath: ws.path,
            worktreePath: wt,
            branchName: branch,
            baseBranch: "main",
            baseCommit: base,
            status: "active",
            createdAt: t,
            lastCommitSha: head,
          });
          sessions.push({ id: task.id, wt, branch, head });
        }
        const notes = path.join(profile, "notes");
        fs.mkdirSync(notes);
        const project = new WorkspaceStore(db).create("Launch notes", notes, {
          read: true,
          write: true,
          delete: false,
          shell: false,
          network: false,
        });
        const note = store.create({
          workspaceId: project.id,
          title: "Prepare customer update",
          prompt: "Write a short update about the export.",
          status: "executing",
          source: "local",
        });
        events.create({
          taskId: note.id,
          type: "user_message",
          timestamp: Date.now() - 5000,
          payload: { message: note.prompt },
        });
        assert.ok(store.transition(note, { status: "paused" }));
        if (options.delivery) {
          const artifacts = new ArtifactStore(db);
          const register = (filename, contents) => {
            file(notes, filename, contents);
            const sha256 = createHash("sha256").update(contents).digest("hex");
            return artifacts.create({
              taskId: note.id,
              path: path.join(notes, filename),
              sha256,
              size: Buffer.byteLength(contents),
              mimeType: "text/csv",
              createdAt: Date.now(),
            });
          };
          // Generate the file using the exact candidate under review.
          const rows = execFileSync(process.execPath, ["generate.mjs"], {
            cwd: sessions[1].wt,
            encoding: "utf8",
          });
          const source = "id,amount\n2,36.00\n4,36.00\n2,36.00\n1,36.00\n";
          delivery = {
            project,
            note,
            source,
            rows,
            input: register("orders.csv", source),
            output: register("unique.csv", rows),
          };
        }
      } finally {
        man.close();
      }
    },
  });
  assert.equal(git(ws.path, "remote"), "");
  assert.equal(
    fs.realpathSync(git(ws.path, "rev-parse", "--show-toplevel")),
    fs.realpathSync(path.join(profile, "workspace")),
  );
  return { page, app, ws, sessions, git, file, runTest, fixes, delivery };
}
