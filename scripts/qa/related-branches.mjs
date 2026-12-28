// node scripts/qa/drive-desktop.mjs scripts/qa/related-branches.mjs --sessions=0 --theme=calm --shots=/private/tmp/cowork-related
// Both the desktop driver and the API fixture use 127.0.0.1 only.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, TaskEventRepository, WorktreeInfoStore, WorkspaceStore } = req(
  "./dist/electron/electron/database/repositories.js",
);

const server = `
const http=require("node:http");
let calls=0;
let compatible=true;
http.createServer((request,response)=>{
  response.setHeader("Content-Type","application/json");
  if(request.url==="/toggle") compatible=!compatible;
  if(request.url==="/contract") {calls++;response.end(JSON.stringify({version:compatible?2:1}));return;}
  response.end(JSON.stringify({calls,compatible}));
}).listen(Number(process.env.PORT),"127.0.0.1");
`;
const integration = `
const assert=require("node:assert/strict");
const index=process.argv.indexOf("--api-url");
assert.ok(index>=2);
const url=new URL(process.argv[index+1]);
assert.equal(url.hostname,"127.0.0.1");
assert.equal(url.protocol,"http:");
fetch(new URL("/contract",url),{redirect:"error",signal:AbortSignal.timeout(3000)})
  .then(response=>response.json()).then(data=>assert.equal(data.version,2))
  .catch(error=>{console.error(error.message);process.exitCode=1;});
`;

export default async function run(context) {
  return runRelatedFixture(context);
}

export async function runRelatedFixture({ relaunch, seeded, profile, shot }, release) {
  assert.equal(seeded.tasks.length, 0);
  assert.equal(seeded.workspace.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = fs.realpathSync(profile);
  const apiFolder = path.join(home, "api");
  fs.mkdirSync(apiFolder);
  const git = (folder, ...args) => {
    const dir = fs.realpathSync(folder);
    assert.ok(dir.startsWith(home + path.sep));
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  };
  const sessions = [];
  let { page, app } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const store = new TaskStore(db),
          events = new TaskEventRepository(db),
          worktrees = new WorktreeInfoStore(db);
        const apiWorkspace = new WorkspaceStore(db).create("Counter API", apiFolder, {
          read: true,
          write: true,
          delete: false,
          shell: true,
          network: true,
        });
        for (const [i, workspace] of [seeded.workspace, apiWorkspace].entries()) {
          const root = fs.realpathSync(workspace.path);
          assert.equal(fs.existsSync(path.join(root, ".git")), false);
          git(root, "init", "-b", "main");
          git(root, "config", "user.name", "Integration fixture");
          git(root, "config", "user.email", "fixture@example.invalid");
          fs.writeFileSync(path.join(root, ".gitignore"), ".cowork/\n.cowork-worktrees/\n");
          fs.writeFileSync(path.join(root, "README.md"), "Original branch\n");
          git(root, "add", ".gitignore", "README.md");
          git(root, "-c", "commit.gpgsign=false", "commit", "-m", "Initial fixture");
          const base = git(root, "rev-parse", "HEAD");
          const branch = i ? "api/versions" : "client/versions";
          const prompt = i ? "Serve the current contract" : "Read version 2 from the API";
          const task = store.create({
            workspaceId: workspace.id,
            title: prompt,
            prompt,
            status: "executing",
            source: "local",
            agentConfig: {
              worktreeMode: "worktree",
              taskOrigin: "build",
              worktreeBaseCommit: base,
              compareCheckCommand: "node --test local.test.cjs",
              accessProfileId: "approve_for_me",
            },
          });
          const wt = path.join(root, ".cowork-worktrees", task.id.slice(0, 8));
          git(root, "worktree", "add", "-b", branch, wt, base);
          fs.writeFileSync(
            path.join(wt, "package.json"),
            JSON.stringify({
              name: i ? "counter-api" : "counter-client",
              private: true,
              scripts: i
                ? { dev: "node server.cjs" }
                : {
                    "test:integration": "node integration.cjs",
                    ...(release ? { dev: "node client.cjs" } : {}),
                  },
            }),
          );
          const entry = i ? "server.cjs" : "integration.cjs";
          fs.writeFileSync(path.join(wt, entry), i ? server : integration);
          fs.writeFileSync(
            path.join(wt, "local.test.cjs"),
            'require("node:test")("local contract",()=>require("node:assert/strict").equal(1+1,2));\n',
          );
          git(wt, "add", "package.json", entry, "local.test.cjs");
          if (!i && release) {
            fs.writeFileSync(path.join(wt, "client.cjs"), release.preview);
            git(wt, "add", "client.cjs");
          }
          git(wt, "-c", "commit.gpgsign=false", "commit", "-m", "Prepare " + branch);
          const head = git(wt, "rev-parse", "HEAD");
          const t = Date.now() - i * 60000;
          const summary = "Review the version 2 contract";
          for (const [index, [type, payload]] of [
            ["user_message", { message: prompt }],
            ["assistant_message", { message: summary }],
            ["task_completed", { message: summary }],
          ].entries()) {
            events.create({
              taskId: task.id,
              type,
              seq: index + 1,
              timestamp: t + index,
              payload: { taskRunId: task.runId, ...payload },
            });
          }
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
            workspaceId: workspace.id,
            repoPath: root,
            worktreePath: wt,
            branchName: branch,
            baseBranch: "main",
            baseCommit: base,
            status: "active",
            createdAt: t,
            lastCommitSha: head,
          });
          sessions.push({ id: task.id, wt, root, branch, workspaceId: workspace.id, head, base });
        }
        release?.seed({ db, sessions });
      } finally {
        manager.close();
      }
    },
  });
  const [client, api] = sessions;
  const row = async (session) =>
    page.evaluate(
      async ({ workspaceId, id }) =>
        (await window.electronAPI.getMergeReview(workspaceId)).groups
          .flatMap((group) => group.tasks)
          .find((row) => row.taskId === id),
      session,
    );
  const view = () =>
    page.evaluate((taskId) => window.electronAPI.listRelatedBranches({ taskId }), client.id);
  const status = async () => (await view()).targets[0];
  const button = (name) => page.getByRole("button", { name, exact: true });
  const select = async (s) =>
    page
      .locator('[data-task-id="' + s.id + '"]')
      .first()
      .click();
  const open = async () => {
    await select(client);
    await button("Review changes on " + client.branch).click();
    await button("Repositories").click();
    await page.locator(".br-related .br-repository").first().waitFor();
  };
  async function approve(scope, timeout = 14000) {
    const allow = scope
      .getByRole("button", { name: /^(Allow once|Approve once|Approve|Allow)$/i })
      .first();
    await allow.waitFor({ timeout });
    await allow.click();
  }
  async function localCheck(s) {
    await select(s);
    const before = (await row(s)).candidate;
    const run = page.evaluate(
      ([taskId, revision]) =>
        window.electronAPI.reviewWorktree({ taskId, revision, action: "check" }),
      [s.id, before.revision],
    );
    for (let i = 0; i < 35; i++) {
      const res = await Promise.race([run, page.waitForTimeout(500)]);
      if (res) {
        assert.ok(res.success, res.message);
        return (await row(s)).candidate;
      }
      await approve(page, 200).catch(() => {});
    }
    throw Error("Ordinary checkout test timed out");
  }
  async function testPair(expected, reopen = false) {
    await button("Run integration test").click();
    const card = page.locator(".br-related .br-permission");
    await card
      .getByRole("button", { name: /^(Allow once|Approve once|Approve|Allow)$/i })
      .first()
      .waitFor({ timeout: 10000 });
    const activeCommand = await page.locator(".br-related-target").innerText();
    assert.ok(activeCommand.includes("npm run test:integration -- --api-url http://127.0.0.1:"));
    if (reopen) {
      await button("Close branch review").click();
      await open();
      await card.getByRole("button", { name: "Allow once" }).waitFor();
      assert.equal(await card.count(), 1);
      assert.equal((await status()).running, true);
      console.log("Verified approval remains available exactly once after reopening the dialog");
    }
    await card.scrollIntoViewIfNeeded();
    await shot("related-approval");
    await approve(card);
    for (let i = 0; i < 35; i++) {
      const result = await status();
      if (result.status === expected) {
        await page
          .locator(".br-related")
          .getByText(expected === "passed" ? "Integration passed" : "Integration failed", {
            exact: true,
          })
          .waitFor();
        return result;
      }
      if (result.status === "failed") throw Error(result.message);
      await approve(card, 350).catch(() => {});
    }
    throw Error("Integration test did not reach " + expected);
  }
  let serverId;
  try {
    const ordinary = await localCheck(client);
    assert.equal(ordinary.state, "passed");
    console.log("Verified real local check before linking", ordinary.revision);
    if (release)
      await release.beforeLink({ page, app, api, client, shot, select, row, approve, button });
    else await open();
    await page.getByLabel("API branch").selectOption(api.id);
    await button("Link branch").click();
    await page.locator(".br-related-target .br-repository").waitFor();
    assert.equal((await status()).status, "pending");
    await page
      .locator(".br-related-target")
      .getByRole("button", { name: /View diff/ })
      .click();
    await page.locator(".br-related-patch").filter({ hasText: "server.cjs" }).waitFor();
    await shot("related-diff");
    await button("Hide diff").click();
    await button("Start API preview · npm run dev").click();
    await button("Run integration test").waitFor();
    const pending = await status();
    const preview = pending.preview;
    serverId = preview.id;
    assert.equal(new URL(preview.url).hostname, "127.0.0.1");
    if (release) {
      await testPair("passed");
      await button("Stop API preview").click();
      await button("Start API preview · npm run dev").waitFor();
      serverId = undefined;
      await release.afterPair({ page, api, client, shot, row, button, git, relaunch });
      return;
    }
    const apiStatus = async (path) =>
      (await fetch(new URL(path, preview.url), { redirect: "error" })).json();
    assert.equal((await apiStatus("/")).calls, 0);
    await button("Run integration test").click();
    await page
      .locator(".br-related .br-permission")
      .getByRole("button", { name: "Deny", exact: true })
      .click();
    await page.getByText("Integration test was not approved.", { exact: true }).waitFor();
    assert.equal((await apiStatus("/")).calls, 0);
    console.log("Verified denial does not run the integration");
    const result = await testPair("passed", true);
    assert.equal((await apiStatus("/")).calls, 1);
    assert.equal(result.currentRevision, ordinary.revision);
    assert.equal(result.lastResult.clientHead, client.head);
    assert.equal(result.lastResult.apiHead, api.head);
    assert.equal((await row(client)).candidate.state, "passed");
    assert.equal((await row(client)).candidate.history.length, 1);
    await shot("related-passed");
    console.log(
      "Verified API request by the client, both commit identities, and retained ordinary check",
    );
    await apiStatus("/toggle");
    const failed = await testPair("failed");
    assert.equal(failed.lastResult.exitCode, 1);
    assert.equal((await apiStatus("/")).calls, 2);
    assert.equal((await row(client)).candidate.state, "passed");
    await shot("related-failed");
    console.log("Verified incompatible API fails the combined test");
    await apiStatus("/toggle");
    await testPair("passed");
    await button("Stop API preview").click();
    await button("Start API preview · npm run dev").waitFor();
    serverId = undefined;
    ({ page } = await relaunch());
    await open();
    const restored = await status();
    assert.equal(restored.status, "passed");
    assert.equal(restored.currentRevision, ordinary.revision);
    assert.equal((await row(client)).candidate.state, "passed");
    fs.appendFileSync(path.join(api.wt, "server.cjs"), "\n// updated API\n");
    await button("Refresh linked repositories").click();
    await page.getByText("Earlier result", { exact: true }).waitFor();
    assert.equal((await status()).status, "stale");
    await shot("related-stale");
    git(api.wt, "restore", "server.cjs");
    fs.appendFileSync(path.join(client.wt, "integration.cjs"), "\n// updated client\n");
    assert.equal((await status()).status, "stale");
    git(client.wt, "restore", "integration.cjs");
    assert.equal((await status()).status, "passed");
    await button("Close branch review").click();
    const rechecked = await localCheck(client);
    assert.notEqual(rechecked.revision, ordinary.revision);
    assert.equal((await status()).status, "stale");
    assert.equal(git(api.root, "rev-parse", "HEAD"), api.base);
    assert.equal(git(client.root, "rev-parse", "HEAD"), client.base);
    console.log(
      "Verified restart, invalidation of either branch, local recheck and unmodified base branches",
    );
  } catch (error) {
    console.error(
      "Repositories",
      await page
        .locator(".br-related")
        .allInnerTexts()
        .catch(() => []),
    );
    const result = await status().catch(() => undefined);
    console.error("Latest result", result?.status, result?.message);
    throw error;
  } finally {
    if (serverId)
      await page
        .evaluate((id) => window.electronAPI.stopLocalPreview(id), serverId)
        .catch(() => {});
  }
}
