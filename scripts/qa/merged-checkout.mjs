// node scripts/qa/drive-desktop.mjs scripts/qa/merged-checkout.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-merged-checkout
//
// Two sessions with their own checkout have a pull request that was merged on GitHub. The first
// checkout goes with its branch, and "Start a new branch" continues from the merged work although
// the project folder wasn't pulled. The second has a result Git ignores, so it stays until the
// person says so. "GitHub" is a bare repository in the disposable profile, and `gh` is answered
// inside the app and never started: nothing leaves the computer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { branchFixture } from "./branch-review-fixture.mjs";

const urlOf = (number) => `https://github.com/cowork-local-fixture/order-example/pull/${number}`;

async function until(read, explain) {
  for (let i = 0; i < 100; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

/** Stands in for `gh pr view`. */
const install = (app, pullRequests) =>
  app.evaluate((_, answers) => {
    const child = process.getBuiltinModule("child_process");
    const fileSystem = process.getBuiltinModule("fs");
    const isGh = (file) => /[\\/]gh(\.exe)?$/.test(String(file));
    const { execFile } = child;
    const { statSync } = fileSystem;
    fileSystem.statSync = (file, ...rest) =>
      isGh(file) ? { isFile: () => true } : statSync.call(fileSystem, file, ...rest);
    child.execFile = (file, args, options, done) => {
      if (!isGh(file)) return execFile.call(child, file, args, options, done);
      const found = answers.find((item) => item.url === args[2]);
      setImmediate(() => done(null, JSON.stringify(found ?? {}), ""));
    };
  }, pullRequests);

export default async function mergedCheckout(context) {
  const { profile, relaunch, shot } = context;
  const { ws, sessions, git, file } = await branchFixture(context);
  const [first, second] = sessions;
  const root = path.resolve(path.dirname(process.argv[1]), "../..");
  const req = createRequire(path.join(root, "package.json"));

  // GitHub's side: both branches are pushed, then the first is squashed into main.
  const origin = path.join(profile, "origin.git");
  const remote = path.join(profile, "github-side");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  git(ws.path, "remote", "add", "origin", origin);
  git(ws.path, "push", "-q", "origin", "main", first.branch, second.branch);
  execFileSync("git", ["clone", "-q", origin, remote]);
  git(remote, "config", "user.name", "GitHub");
  git(remote, "config", "user.email", "fixture@example.invalid");
  git(remote, "merge", "--squash", `origin/${first.branch}`);
  git(remote, "commit", "-q", "-m", "Remove duplicate order ids (#42)");
  git(remote, "push", "-q", "origin", "main");
  const mergeSha = git(remote, "rev-parse", "HEAD");
  const merged = (number, session) => ({
    number,
    url: urlOf(number),
    title: "Remove duplicate order ids",
    state: "MERGED",
    isDraft: false,
    headRefName: session.branch,
    headRefOid: session.head,
    baseRefName: "main",
    mergeCommit: { oid: mergeSha },
    commits: [{ oid: session.head }],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "unit tests", status: "COMPLETED", conclusion: "SUCCESS" },
    ],
    comments: [],
    reviews: [],
  });
  const pullRequests = [merged(42, first), merged(43, second)];

  // Installed packages cost nothing to lose. A result that Git ignores does.
  fs.mkdirSync(path.join(first.wt, "node_modules"));
  file(first.wt, "node_modules/index.js", "export {};\n");
  fs.appendFileSync(path.join(ws.path, ".git/info/exclude"), "node_modules/\nexports/\n");
  fs.mkdirSync(path.join(second.wt, "exports"));
  file(second.wt, "exports/orders-march.csv", "id,amount\n2,36.00\n");

  const { app, page } = await relaunch({
    whileClosed: () => {
      const compiled = path.join(root, "dist/electron/electron/database");
      const { DatabaseManager } = req(path.join(compiled, "schema.js"));
      const { TaskEventRepository } = req(path.join(compiled, "repositories.js"));
      const manager = new DatabaseManager();
      try {
        const events = new TaskEventRepository(manager.getDatabase());
        sessions.forEach((session, index) => {
          const event = (type, payload) =>
            events.create({ taskId: session.id, type, timestamp: Date.now() - 1000, payload });
          const command = "gh pr create --fill";
          event("tool_call", { tool: "run_command", toolUseId: "pr-1", input: { command } });
          event("tool_result", {
            tool: "run_command",
            toolUseId: "pr-1",
            result: { command, stdout: `${urlOf(42 + index)}\n`, stderr: "", exitCode: 0 },
          });
        });
      } finally {
        manager.close();
      }
    },
  });
  await install(app, pullRequests);

  const task = (id) => page.evaluate((value) => window.electronAPI.getTask(value), id);
  const open = (session) => page.locator(`[data-task-id="${session.id}"]`).first().click();
  const chip = (number) => page.locator(".prfu-chip").filter({ hasText: `#${number}` });
  const popover = page.locator(".prfu-popover");
  const branches = () => git(ws.path, "branch", "--format=%(refname:short)").split("\n");

  await open(first);
  await chip(42).filter({ hasText: "Merged" }).waitFor();
  await until(() => !fs.existsSync(first.wt), "the first checkout to go");
  await until(() => !branches().includes(first.branch), "its branch to go");
  assert(branches().includes(second.branch), "Another session's branch must stay");
  await chip(42).click();
  await popover.getByText("Pull main to get the merged files in your project folder").waitFor();
  await page.getByText("This checkout is closed.").waitFor();
  // Release review reads branches merged on this computer.
  assert.equal(await page.getByRole("button", { name: /Release review|Review release/ }).count(), 0);
  await shot("1-removed");
  await page.keyboard.press("Escape");

  // The project folder still has the old main, so a new branch must come from GitHub's.
  await page.getByRole("button", { name: "Start a new branch" }).click();
  const fork = await until(async () => {
    const tasks = await page.evaluate((id) => window.electronAPI.listTasks({ workspaceId: id }), ws.id)
      .catch(() => page.evaluate(() => window.electronAPI.listTasks()));
    return tasks.find((item) => item.branchFromTaskId === first.id && item.worktreePath);
  }, "the new branch");
  assert.equal(git(fork.worktreePath, "rev-parse", "HEAD"), mergeSha);
  assert.notEqual(git(ws.path, "rev-parse", "main"), mergeSha, "The person's main must not move");

  // Once pulled, the session's files are the project's.
  git(ws.path, "pull", "-q", "--ff-only", "origin", "main");
  await open(first);
  await chip(42).filter({ hasText: "Merged" }).click();
  await popover.getByText("The merged files are in your project folder.").waitFor();
  assert.equal((await task(first.id)).worktreeStatus, "merged");
  assert.equal(await page.getByRole("button", { name: /Release review|Review release/ }).count(), 0);
  await page.keyboard.press("Escape");

  await open(second);
  await chip(43).filter({ hasText: "Merged" }).click();
  await popover.getByText("Checkout kept: exports/orders-march.csv exists only there.").waitFor();
  assert(fs.existsSync(second.wt));
  await shot("2-kept");
  await popover.getByRole("button", { name: "Remove checkout…" }).click();
  await popover.getByRole("button", { name: "Delete checkout" }).waitFor();
  await shot("3-confirm");
  // The whole question must show before anything is deleted, in the narrowest window too.
  const resize = (width) =>
    app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), width);
  await resize(680);
  await until(async () => {
    const box = await popover.boundingBox();
    const width = await page.evaluate(() => window.innerWidth);
    return width <= 680 && box && box.x >= 0 && box.x + box.width <= width;
  }, "the details to fit a narrow window");
  await shot("3-confirm-narrow");
  await resize(1440);
  // A file that came after the question isn't part of the answer.
  file(second.wt, "exports/orders-april.csv", "id,amount\n4,36.00\n");
  await popover.getByRole("button", { name: "Delete checkout" }).click();
  await popover.getByText("Checkout kept: exports/ exists only there.").waitFor();
  assert(fs.existsSync(second.wt));
  await popover.getByRole("button", { name: "Remove checkout…" }).click();
  await popover.getByRole("button", { name: "Delete checkout" }).click();
  await popover.getByText("This session's checkout was removed.").waitFor();
  assert(!fs.existsSync(second.wt));
  await shot("4-removed-by-hand");
  console.log("Removed what the merge has, kept what it hasn't, and continued from the merge.");
}
