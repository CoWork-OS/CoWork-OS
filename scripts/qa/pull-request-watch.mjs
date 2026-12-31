// node scripts/qa/drive-desktop.mjs scripts/qa/pull-request-watch.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-pr-watch
//
// Watches a pull request from its session, leaves the session, and lets its checks fail: the
// session is asked once, the person is told when it is ready, and Merge takes the shown commit.
// `gh` is answered inside the disposable app and never started: nothing reaches GitHub. Only the
// watcher's clock is moved, so minutes of waiting take seconds.
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const URL_42 = "https://github.com/cowork-local-fixture/order-example/pull/42";
const sha = (char) => char.repeat(40);
const run = (name, conclusion) => ({
  __typename: "CheckRun",
  name,
  status: conclusion ? "COMPLETED" : "IN_PROGRESS",
  conclusion,
});
const PENDING = { headRefOid: sha("a"), statusCheckRollup: [run("unit tests", "")] };
const FAILING = { headRefOid: sha("a"), statusCheckRollup: [run("unit tests", "FAILURE")] };
const FIXED = { headRefOid: sha("b"), statusCheckRollup: [run("unit tests", "SUCCESS")] };

async function until(read, explain) {
  for (let i = 0; i < 100; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

/** Stands in for `gh`, and holds the watcher's timer so a step decides when it looks. */
const install = (app, pullRequest) =>
  app.evaluate((_, start) => {
    const child = process.getBuiltinModule("child_process");
    const fs = process.getBuiltinModule("fs");
    const qa = { pullRequest: start, calls: [], look: null, skew: 0 };
    globalThis.__pullRequestQa = qa;
    const isGh = (file) => /[\\/]gh(\.exe)?$/.test(String(file));
    const { execFile } = child;
    const { statSync } = fs;
    fs.statSync = (file, ...rest) =>
      isGh(file) ? { isFile: () => true } : statSync.call(fs, file, ...rest);
    child.execFile = (file, args, options, done) => {
      if (!isGh(file)) return execFile.call(child, file, args, options, done);
      qa.calls.push(args);
      let out = qa.pullRequest;
      if (args[0] === "repo") out = { squashMergeAllowed: true, viewerDefaultMergeMethod: "SQUASH" };
      if (args[0] === "api") out = { data: { viewer: { login: "local-fixture" } } };
      if (args[1] === "merge") {
        const same = args[args.indexOf("--match-head-commit") + 1] === qa.pullRequest.headRefOid;
        if (same) qa.pullRequest = { ...qa.pullRequest, state: "MERGED" };
        out = {};
      }
      setImmediate(() => done(null, JSON.stringify(out), ""));
    };
    const { setTimeout: realTimeout } = globalThis;
    globalThis.setTimeout = (callback, ms, ...rest) => {
      if (!new Error().stack.includes("PullRequestWatchService.schedule"))
        return realTimeout(callback, ms, ...rest);
      qa.look = callback;
      return realTimeout(() => {}, 1);
    };
    const now = Date.now;
    Date.now = () => now() + qa.skew;
  }, pullRequest);

export default async function pullRequestWatch(context) {
  const { model, profile, relaunch, seeded, shot } = context;
  const root = path.resolve(path.dirname(process.argv[1]), "../..");
  const req = createRequire(path.join(root, "package.json"));
  const base = {
    number: 42,
    url: URL_42,
    title: "Keep the first order per ID",
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "",
    headRefName: "fix/first-order",
    baseRefName: "main",
    author: { login: "local-fixture" },
    comments: [],
    reviews: [],
  };
  const [other, task] = seeded.tasks;

  // The session's own record of opening the pull request, as `gh pr create` leaves it.
  let { app, page } = await relaunch({
    whileClosed: () => {
      const compiled = path.join(root, "dist/electron/electron/database");
      const { DatabaseManager } = req(path.join(compiled, "schema.js"));
      const { TaskEventRepository } = req(path.join(compiled, "repositories.js"));
      const manager = new DatabaseManager();
      try {
        const events = new TaskEventRepository(manager.getDatabase());
        const event = (type, payload) =>
          events.create({ taskId: task.id, type, timestamp: Date.now() - 1000, payload });
        const command = "gh pr create --fill";
        event("tool_call", { tool: "run_command", toolUseId: "pr-1", input: { command } });
        event("tool_result", {
          tool: "run_command",
          toolUseId: "pr-1",
          result: { command, stdout: `${URL_42}\n`, stderr: "", exitCode: 0 },
        });
      } finally {
        manager.close();
      }
    },
  });
  await install(app, { ...base, ...PENDING });

  const github = (next) =>
    app.evaluate((_, value) => {
      globalThis.__pullRequestQa.pullRequest = value;
    }, { ...base, ...next });
  const watches = () => page.evaluate(() => window.electronAPI.listPullRequestWatches());
  /** Moves the watcher's clock, lets it look as its timer would, and waits until it has. */
  const look = async (minutes) => {
    const [before] = await watches();
    await app.evaluate((_, ms) => {
      const qa = globalThis.__pullRequestQa;
      qa.skew += ms;
      qa.look();
    }, minutes * 60_000);
    await until(
      async () => (await watches())[0]?.lastReadAt !== before.lastReadAt,
      "the watcher to look",
    );
  };
  const phase = async () => (await watches())[0]?.phase;
  const asked = () =>
    model.requests.filter((request) =>
      JSON.stringify(request.messages).includes("Pull request #42 needs work"),
    ).length;
  const openSession = async (id) => {
    await page.locator(`[data-task-id="${id}"]`).first().click();
  };
  const chip = () => page.locator(".prfu-chip").filter({ hasText: "#42" });

  await openSession(task.id);
  await chip().click();
  await page.getByRole("button", { name: "Watch until it can merge" }).waitFor();
  await shot("1-offer");
  await page.getByRole("button", { name: "Watch until it can merge" }).click();
  await page.getByText("Waiting for the checks to finish.").waitFor();
  await shot("2-watching");

  // The person moves on to another session; the check fails meanwhile.
  await page.keyboard.press("Escape");
  await openSession(other.id);
  model.reply = () => "The test expected the old order. I fixed it and pushed.";
  await github(FAILING);
  assert.equal(asked(), 0);
  await look(2);
  await until(async () => (await phase()) === "fixing", "the session to be asked");
  await until(() => asked() > 0, "the request to reach the model");
  await until(
    async () =>
      (await page.evaluate((id) => window.electronAPI.getTask(id), task.id)).status === "completed",
    "the session to finish",
  );
  const turns = asked();

  // Still failing on the same commit: no second request. Then the fix shows up and passes.
  await look(1);
  assert.equal(asked(), turns, "The same failure must not start a second turn");
  await openSession(task.id);
  await page.getByText("Pull request watch").first().waitFor();
  await page.getByText("I fixed it and pushed").first().waitFor();
  await shot("3-asked");
  await github(FIXED);
  await look(1);
  await look(3);
  assert.equal(await phase(), "ready");
  const inbox = await page.evaluate(() => window.electronAPI.listNotifications());
  assert(
    inbox.some((item) => item.title === "order-example #42 is ready to merge"),
    "The person must be told once it is ready",
  );

  // Work lists it, also after a restart.
  ({ app, page } = await relaunch());
  await install(app, { ...base, ...FIXED });
  assert.equal(await phase(), "ready");
  await page.getByRole("button", { name: "Work", exact: true }).first().click();
  await page.getByRole("button", { name: /^GitHub/ }).click();
  await page.locator(".pr-watch-row").waitFor();
  await shot("4-work-list");

  // A commit that arrives after the person looked is never merged.
  await page.getByRole("button", { name: "Merge…" }).click();
  await github({ ...FIXED, headRefOid: sha("c") });
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await page.getByText("It has a newer commit now.").waitFor();
  const merges = () =>
    app.evaluate(() =>
      globalThis.__pullRequestQa.calls.filter((args) => args[1] === "merge"),
    );
  assert.deepEqual(await merges(), []);
  await shot("5-newer-commit");

  // The row has moved on to the new commit, so the next press merges that one.
  await page.getByRole("button", { name: "Merge…" }).click();
  await page.getByText("Merge commit ccccccc into main as local-fixture?").waitFor();
  await shot("6-confirm");
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await until(async () => (await watches()).length === 0, "the watch to end after the merge");
  assert.deepEqual(await merges(), [
    ["pr", "merge", URL_42, "--squash", "--match-head-commit", sha("c")],
  ]);
  assert(profile);
  console.log("Watched, asked once, told, refused a newer commit and merged the shown one.");
}
