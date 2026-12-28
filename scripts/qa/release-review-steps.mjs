/**
 * Run with drive-desktop.mjs --sessions=0. Only its synthetic model, Git and local files
 * are used. The production renderer, IPC, approvals, Git, SQLite and file checks are real.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { branchFixture } from "./branch-review-fixture.mjs";
const req = createRequire(import.meta.url);
const { buildComposerDraftKey } = req("../../dist/electron/shared/composer-drafts.js");
async function until(read, explain) {
  for (let i = 0; i < 75; i++) {
    const result = await read();
    if (result) return result;
    await delay(120);
  }
  throw new Error("Timed out waiting for " + explain);
}
export default async function run(context) {
  const { shot, relaunch, profile } = context;
  const fixture = await branchFixture(context, { delivery: true });
  const { sessions, ws, git, delivery } = fixture;
  let { app, page } = fixture;
  const s = sessions[1];
  const base = git(ws.path, "rev-parse", "HEAD");
  const taskId = s.id;
  const dialog = () => page.getByRole("dialog", { name: "Review branches" });
  const main = () => dialog().locator(".br-main");
  const btn = (name) => main().getByRole("button", { name, exact: typeof name === "string" });
  const panel = () => main().locator(".release-review");
  const board = () =>
    page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), taskId);
  const attention = () =>
    page.evaluate((id) => window.electronAPI.getReviewAttention({ taskIds: [id] }), taskId);
  const row = async (title) => {
    const button = panel().locator(".rr-row-title").filter({ hasText: title }).first();
    await button.waitFor();
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  };
  const dropdown = (label) => panel().getByLabel(label, { exact: true });
  const open = async (merged = false) => {
    await page
      .locator('[data-task-id="' + taskId + '"]')
      .first()
      .click();
    await page
      .getByRole("button", {
        name: (merged ? "Release review for " : "Review changes on ") + s.branch,
        exact: true,
      })
      .click();
    if (!merged) await main().locator(".br-file").first().waitFor();
  };
  const release = async () => {
    await btn("Release review").click();
    await panel().locator(".rr-row-title").first().waitFor();
  };
  const settled = async () => {
    await until(
      async () =>
        !(await panel().getByRole("alert").count()) && (await btn("Refresh evidence").isEnabled()),
      "release update",
    );
    const error = await panel().getByRole("alert").allTextContents();
    assert.deepEqual(error, []);
  };
  const save = async () => {
    await btn("Save release details").click();
    await btn("Save release details").waitFor({ state: "detached" });
    await settled();
  };
  const refresh = async () => {
    await btn("Refresh evidence").click();
    await settled();
  };
  const approve = async () => {
    await row("Customer draft");
    await btn("Approve draft locally").click();
    await btn("Withdraw approval").waitFor();
    const result = await board();
    assert.equal(result.localReady, true);
    assert.equal(result.note.head, s.head);
    assert.match(result.note.text, /3 unique rows totaling \$108.00/);
    assert.match(result.delivery, /Unknown/);
    assert.match(result.deployment, /Unknown/);
    console.log(
      "Approved locally. No new external action.",
      result.note.text,
      result.note.output.slice(0, 8),
    );
    return result;
  };
  const owner = { scope: "local", workspaceId: delivery.project.id, surface: "main", taskId: null };
  const draft = () =>
    page.evaluate((input) => window.electronAPI.getComposerDraft(input), {
      ...owner,
      draftKey: buildComposerDraftKey(owner),
    });
  const attach = async () => {
    await panel().getByLabel("Attach to a new session in").selectOption(delivery.project.id);
    await btn("Attach approved export").click();
    await panel().getByRole("status").filter({ hasText: "Nothing sent" }).waitFor();
    const state = await draft();
    assert.equal(state.attachments.length, 1);
    assert.equal(state.attachments[0].sha256, (await board()).note.output);
    return state;
  };
  const checked = async () => {
    await row("Customer files");
    await btn("Recheck rows and total").click();
    await panel().getByText("Rows verified", { exact: true }).waitFor();
    assert.equal((await board()).comparisonCurrent, true);
  };
  const download = async (name, trigger) => {
    const dest = path.join(profile, name);
    await app.evaluate(({ session }, p) => {
      session.defaultSession.once("will-download", (_e, item) => item.setSavePath(p));
    }, dest);
    await trigger();
    await until(() => fs.existsSync(dest) && fs.statSync(dest).size > 0, "download " + name);
    return dest;
  };
  try {
    await open();
    await btn("Run checks").click();
    await main()
      .locator(".br-permission")
      .getByRole("button", { name: /^Allow once$/i })
      .click();
    await main().getByText("Check passed", { exact: true }).waitFor();
    console.log("1. Command ran with one-time permission", s.branch);
    if (process.env.QA_MERGE_FIRST === "1") {
      const current = await page.evaluate(
        async ([id, task]) => {
          const review = await window.electronAPI.getMergeReview(id);
          return review.groups.flatMap((g) => g.tasks).find((r) => r.taskId === task).candidate;
        },
        [ws.id, taskId],
      );
      await btn("Merge").click();
      await btn("Merge " + s.head.slice(0, 8)).click();
      await until(() => git(ws.path, "rev-parse", "HEAD") === s.head, "merge prior to release");
      await main()
        .getByText("Merged " + s.branch, { exact: false })
        .first()
        .waitFor();
      ({ page, app } = await relaunch());
      await open(true);
      await panel().locator(".rr-row-title").first().waitFor();
      const merged = await board();
      assert.equal(merged.patch?.mergedLocally, true, merged.evidenceError || merged.patch?.reason);
      assert.equal(merged.patch?.ready, true, merged.codeProblem || merged.evidenceError);
      assert.equal(merged.patch.revision, current.revision);
      assert.equal(merged.patch.check.checkedAt, current.history[0].checkedAt);
      assert.equal(merged.patch.head, s.head);
      assert.equal(merged.patch.target, base);
      assert.equal(merged.accepted, undefined);
      assert.equal(merged.localReady, false);
      await shot("01-merged-before-review");
      await panel()
        .getByLabel(/Reviewed export.mjs/)
        .check();
      await btn(/^Accept patch/).click();
      await dropdown("Source CSV").waitFor();
      assert.equal((await board()).accepted.head, s.head);
      console.log(
        "Exact checked patch recovered from a completed local merge after restart. Separate human approval required.",
      );
      return;
    }
    await release();
    const initial = await board();
    assert.equal(initial.patch.ready, true, initial.codeProblem || initial.patch.reason);
    assert.equal(initial.patch.head, s.head);
    assert.equal(initial.patch.target, base);
    assert.equal(initial.patch.hunks.length, 1);
    assert.equal(initial.localReady, false);
    await shot("01-code-review");
    await panel()
      .getByLabel(/Reviewed export.mjs/)
      .check();
    await btn(/^Accept patch/).click();
    await dropdown("Source CSV").waitFor();
    const code = (await board()).accepted;
    assert.equal(code.head, s.head);
    await dropdown("Source CSV").selectOption(delivery.input.id);
    await dropdown("Export CSV").selectOption(delivery.output.id);
    // A branch change while this form is dirty must offer a way to stay on the
    // current draft. Dismiss Electron's confirm, then verify both field values.
    let prompt;
    page.once("dialog", async (event) => {
      prompt = event.message();
      await event.dismiss();
    });
    await dialog().getByRole("button", { name: "Next branch", exact: true }).click();
    assert.match(prompt || "", /unsaved release details/);
    assert.equal(await dropdown("Source CSV").inputValue(), delivery.input.id);
    assert.equal(await dropdown("Export CSV").inputValue(), delivery.output.id);
    assert.equal((await board()).draft.outputId, undefined);
    await save();
    await btn("Check rows and total").click();
    await panel().getByText("Rows verified", { exact: true }).waitFor();
    const good = await board();
    assert.equal(good.comparison.passed, true);
    assert.equal(good.comparison.expectedTotal, "$108.00");
    assert.deepEqual(good.comparison.examples, ["2", "4", "1"]);
    assert.equal(good.comparison.output, delivery.output.sha256);
    await shot("02-file-check");
    console.log("2. Real CSV generated by the selected branch", good.comparison.claim);
    await row("Customer draft");
    await dropdown("Recipient or destination").fill("Customer success");
    await panel()
      .getByLabel(/Introduction/)
      .fill("We checked the corrected export.");
    await save();
    const first = await approve();
    await shot("03-local-approved");
    if (process.env.QA_RELEASE_REMOTE_ONLY) {
      await remoteAndMerge({
        app,
        page,
        panel,
        row,
        btn,
        shot,
        board,
        settled,
        approve,
        save,
        dialog,
        ws,
        s,
        git,
        base,
        attention,
        refresh,
        open,
        context,
      });
      return;
    }
    await row("Saved reviews");
    await panel()
      .getByLabel(/Save these checks/)
      .fill("Release order export");
    await btn("Save review requirements").click();
    await until(async () => (await board()).recipes.length === 1, "saved review");
    await settled();
    const recipe = (await board()).recipes[0];
    assert.equal(recipe.command, "node --test export.test.mjs");
    assert.equal("destination" in recipe, false);
    await panel().getByLabel("Dry run a saved review").selectOption(recipe.id);
    await btn("Stage requirements").waitFor();
    await shot("04-dry-run");
    await btn("Stage requirements").click();
    await btn("Discard edits").click();
    assert.equal((await board()).note.binding, first.note.binding);
    assert.equal((await board()).localReady, true);
    await row("Customer draft");
    const snapshot = await download("approved.csv", () => btn("Save approved CSV").click());
    const approvedCSV = fs.readFileSync(delivery.output.path);
    assert.deepEqual(fs.readFileSync(snapshot), approvedCSV);
    console.log("The approved CSV saved through the desktop matches the verified bytes.");
    const attached = await attach();
    await attach();
    assert.equal((await draft()).revision, attached.revision);
    console.log(
      "3. Saved criteria contain no recipient or file. Duplicate attachment preserved one existing version.",
    );
    await btn("Export review record").click();
    const record = JSON.parse(
      fs.readFileSync(
        await download("record.json", () => btn("Save record as JSON").click()),
        "utf8",
      ),
    );
    assert.equal(record.localApproval, true);
    assert.equal(record.branch.head, s.head);
    assert.equal(record.comparison.output, delivery.output.sha256);
    assert.equal(record.draft.decision.text, first.note.text);
    assert.ok(!JSON.stringify(record).includes(profile));
    console.log("4. Private JSON snapshot downloaded and parsed in the disposable profile.");
    const beforeEdit = await board();
    fs.writeFileSync(delivery.output.path, delivery.source);
    assert.deepEqual(fs.readFileSync(snapshot), approvedCSV);
    const staleDownload = await page.evaluate(
      async (input) => {
        try {
          await window.electronAPI.getApprovedReleaseCopy(input);
          return false;
        } catch {
          return true;
        }
      },
      { taskId, version: beforeEdit.version },
    );
    assert.equal(staleDownload, true);
    const refused = await page.evaluate(
      async ({ taskId, version, workspaceId }) => {
        try {
          await window.electronAPI.getApprovedReleaseArtifact({ taskId, version, workspaceId });
          return false;
        } catch {
          return true;
        }
      },
      { taskId, version: beforeEdit.version, workspaceId: delivery.project.id },
    );
    assert.equal(refused, true);
    await refresh();
    const invalid = await board();
    assert.equal(invalid.localReady, false);
    assert.ok(invalid.note.withdrawn);
    assert.equal(invalid.accepted.binding, code.binding);
    assert.equal(invalid.accepted.withdrawn, undefined);
    assert.equal(invalid.comparisonCurrent, false);
    assert.ok(
      (await attention()).some((r) => r.kind === "release" && r.action === "Inspect total"),
    );
    await row("Customer files");
    await btn("Recheck rows and total").click();
    await panel()
      .getByText(/Repeated ID 2/)
      .waitFor();
    const mismatch = await board();
    assert.equal(mismatch.comparison.actualTotal, "$144.00");
    assert.equal(mismatch.comparison.passed, false);
    await shot("05-edited-after-approval");
    console.log(
      "5. Stale approval rejected at use time, unaffected patch preserved. Work obligation present.",
      mismatch.comparison.issues,
    );
    ({ page, app } = await relaunch());
    await open();
    await release();
    const persisted = await board();
    assert.equal(persisted.comparison.actualTotal, "$144.00");
    assert.equal(persisted.localReady, false);
    assert.equal(persisted.accepted.binding, code.binding);
    assert.equal(persisted.accepted.withdrawn, undefined);
    assert.equal((await draft()).attachments[0].sha256, delivery.output.sha256);
    assert.ok(persisted.history.some((i) => i.action === "Draft approval withdrawn"));
    await row("Customer files");
    fs.writeFileSync(delivery.output.path, "id,amount\n2,35.00\n4,37.00\n1,36.00\n");
    await refresh();
    await btn("Recheck rows and total").click();
    await panel()
      .getByText(/Amount changed for 2/)
      .waitFor();
    const wrong = await board();
    assert.equal(wrong.comparison.expectedTotal, wrong.comparison.actualTotal);
    assert.equal(wrong.comparison.passed, false);
    await shot("06-same-total-wrong-items");
    fs.writeFileSync(delivery.output.path, delivery.rows);
    await refresh();
    assert.equal((await board()).localReady, false);
    await checked();
    const again = await approve();
    assert.equal(again.accepted.at, code.at);
    assert.notEqual(again.note.at, first.note.at);
    await dropdown("Recipient or destination").fill("Billing support");
    await save();
    const retargeted = await board();
    assert.equal(retargeted.localReady, false);
    assert.equal(retargeted.comparisonCurrent, true);
    assert.equal(retargeted.accepted.withdrawn, undefined);
    await approve();
    console.log(
      "6. Persisted history, wrong amounts with matching sum, regenerated result and new destination checked independently.",
    );
    if (process.env.QA_RELEASE_BASIC) return;
    await reviewRoundTrip({
      panel,
      row,
      btn,
      shot,
      board,
      settled,
      download,
      profile,
      app,
      approve,
      attention,
      refresh,
      delivery,
      checked,
    });
    await remoteAndMerge({
      app,
      page,
      panel,
      row,
      btn,
      shot,
      board,
      settled,
      approve,
      save,
      dialog,
      ws,
      s,
      git,
      base,
      attention,
      refresh,
      open,
      context,
    });
  } catch (error) {
    console.error("Review failure:", error.message);
    console.error(
      "Visible review at failure:",
      (
        await main()
          .innerText({ timeout: 1500 })
          .catch(() => "")
      ).slice(-1600),
    );
    throw error;
  }
}

async function reviewRoundTrip({
  panel,
  row,
  btn,
  shot,
  board,
  settled,
  download,
  profile,
  app,
  approve,
  attention,
  refresh,
  delivery,
  checked,
}) {
  await row("Limited review");
  await panel().getByLabel("Reviewer", { exact: true }).fill("Kai");
  await panel().getByLabel("Include only").selectOption("note");
  await btn("Preview limited review").click();
  await btn("Save offline review").waitFor();
  await shot("07-share-exact-selection");
  const file = await download("review-note.html", () => btn("Save offline review").click());
  const html = fs.readFileSync(file, "utf8");
  assert.ok(html.includes("3 unique rows totaling $108.00"));
  for (const excluded of [
    profile,
    "review/filter",
    "Billing support",
    "Customer success",
    "export.mjs",
    "Fix duplicate rows",
    "node --test",
    "Permit",
    "agentConfig",
    "electronAPI",
  ])
    assert.ok(!html.includes(excluded), excluded);
  // A fresh renderer without a preload or network sees exactly the offline review.
  const guest = await app.evaluateHandle(({ BrowserWindow }) => {
    const window = new BrowserWindow({
      show: false,
      width: 860,
      height: 780,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: "isolated-offline-review",
      },
    });
    window.webContents.session.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*"] },
      (_details, callback) => callback({ cancel: true }),
    );
    return window;
  });
  const reply = path.join(profile, "change-request.json");
  try {
    await guest.evaluate(
      (window, { dest, url }) => {
        window.webContents.session.on("will-download", (_e, item) => item.setSavePath(dest));
        return window.loadURL(url);
      },
      { dest: reply, url: pathToFileURL(file).href },
    );
    const page = await until(
      () => app.windows().find((w) => w.url() === pathToFileURL(file).href),
      "offline review",
    );
    assert.equal(await page.evaluate(() => typeof window.electronAPI), "undefined");
    const instruction = "Explain why this release covers the first occurrence of each order.";
    await page.locator("textarea").fill(instruction);
    if (process.argv.some((arg) => arg.startsWith("--shots="))) {
      const output = process.argv.find((arg) => arg.startsWith("--shots=")).slice(8);
      await page.screenshot({ path: path.join(output, "08-offline-review.png") });
    }
    await page.getByRole("button", { name: "Download change request" }).click();
    await until(() => fs.existsSync(reply) && fs.statSync(reply).size > 50, "offline reply");
    assert.equal(JSON.parse(fs.readFileSync(reply, "utf8")).text, instruction);
  } finally {
    await guest.evaluate((w) => w.destroy());
    await guest.dispose();
  }
  await settled();
  const upload = panel().locator('input[type="file"]');
  await upload.setInputFiles(reply);
  await btn("Confirm sender and request").waitFor();
  assert.equal((await board()).localReady, true);
  await btn("Confirm sender and request").click();
  await btn("Mark request resolved").waitFor();
  const changed = await board();
  assert.equal(changed.localReady, false);
  assert.equal(changed.comparisonCurrent, true);
  assert.equal(changed.accepted.withdrawn, undefined);
  assert.ok((await attention()).some((r) => r.section === "limited"));
  await shot("09-returned-request");
  const replay = await panel().evaluate(
    async (_el, args) => {
      try {
        await window.electronAPI.applyReleaseDecision(args);
        return true;
      } catch {
        return false;
      }
    },
    {
      taskId: changed.taskId,
      version: changed.version,
      action: { kind: "reply", ...JSON.parse(fs.readFileSync(reply, "utf8")) },
    },
  );
  assert.equal(replay, false);
  await btn("Mark request resolved").click();
  await btn("Mark request resolved").waitFor({ state: "detached" });
  await approve();
  console.log(
    "7. Offline review had no CoWork bridge or other session data. Owner accepted one change request. Replay refused, separate reapproval needed.",
  );
  await row("Limited review");
  await panel().getByLabel("Reviewer", { exact: true }).fill("Kai");
  await panel().getByLabel("Include only").selectOption("evidence");
  await btn("Preview limited review").click();
  await btn("Save offline review").waitFor();
  await download("review-evidence.html", () => btn("Save offline review").click());
  await settled();
  const active = (await board()).invitations[0];
  fs.writeFileSync(delivery.input.path, delivery.source.replace("2,36.00", "2,37.00"));
  await refresh();
  const now = await board();
  assert.equal(now.comparisonCurrent, false);
  const old = await panel().evaluate(
    async (_el, args) => {
      try {
        await window.electronAPI.applyReleaseDecision(args);
        return "accepted";
      } catch (e) {
        return String(e);
      }
    },
    {
      taskId: now.taskId,
      version: now.version,
      action: {
        kind: "reply",
        invitationId: active.id,
        binding: active.binding,
        text: "Out of date.",
      },
    },
  );
  assert.match(old, /old revision/);
  await btn("Close invitation").click();
  await btn("Close invitation").waitFor({ state: "detached" });
  fs.writeFileSync(delivery.input.path, delivery.source);
  await refresh();
  const restored = await board();
  assert.equal(restored.comparisonCurrent, false);
  assert.equal(restored.localReady, false);
  await checked();
  await approve();
  console.log(
    "8. Changed source revoked the file check. An old reply was refused and reverting bytes did not revive approval.",
  );
}

/** Provide only the PR creation event and gh stdout to a new test-only instance of the real index.
 * Never call gh, open a real PR, or connect to a remote. The desktop process is disposable. */
async function remoteAndMerge({
  app,
  page,
  panel,
  row,
  btn,
  shot,
  board,
  settled,
  approve,
  save,
  dialog,
  ws,
  s,
  git,
  base,
  attention,
  refresh,
  open,
  context,
}) {
  const root = path.join(process.cwd(), "dist/electron/electron/git");
  const url = "https://github.com/cowork-local-fixture/order-example/pull/42";
  assert.equal(git(ws.path, "remote"), "");
  git(
    ws.path,
    "remote",
    "add",
    "origin",
    "https://github.com/cowork-local-fixture/order-example.git",
  );
  const response = async (mode) => {
    await app.evaluate(
      ({ app }, args) => {
        if (!app.getPath("userData").includes("cowork-drive-"))
          throw new Error("Disposable QA profile required");
        const { root, mode, url, s, base } = args;
        const req = process.mainModule.require.bind(process.mainModule);
        const { TaskPullRequestIndex } = req(root + "/task-pull-requests.js");
        const { PullRequestStatusReader } = req(root + "/pull-request-status.js");
        const raw = {
          number: 42,
          url,
          title: "One row per order",
          baseRefName: "main",
          baseRefOid: base,
          headRefName: s.branch,
          headRefOid: mode === "old" ? base : s.head,
          state: "MERGED",
          reviewDecision: "APPROVED",
          statusCheckRollup: [
            { name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
            {
              name: "test",
              status: mode === "pending" ? "IN_PROGRESS" : "COMPLETED",
              conclusion: mode === "failed" ? "FAILURE" : mode === "pending" ? null : "SUCCESS",
            },
          ],
        };
        const run = async (args) => {
          if (args[0] !== "pr" || args[1] !== "view" || args[2] !== url)
            throw new Error("Unexpected read");
          if (mode === "offline") return { code: 1, stdout: "", stderr: "offline" };
          return { code: 0, stdout: JSON.stringify(raw), stderr: "" };
        };
        const reader = new PullRequestStatusReader(
          run,
          () => Date.now() - (mode === "expired" ? 360000 : 0),
        );
        const test = new TaskPullRequestIndex({
          reader,
          readToolEvents: async (id) =>
            id === s.id
              ? [{ type: "tool_result", payload: { tool: "create_pull_request", result: { url } } }]
              : [],
        });
        // Bind the index methods to local fixtures before making any references visible to the app.
        if (!globalThis.firstIndexForReview)
          globalThis.firstIndexForReview = {
            list: TaskPullRequestIndex.prototype.list,
            status: TaskPullRequestIndex.prototype.status,
          };
        const original = globalThis.firstIndexForReview;
        test.list = original.list.bind(test);
        test.status = original.status.bind(test);
        TaskPullRequestIndex.prototype.status = test.status;
        TaskPullRequestIndex.prototype.list = test.list;
      },
      { root, mode, url, s, base },
    );
  };
  await response("old");
  await refresh();
  assert.ok((await board()).requests.some((r) => r.url === url));
  await row("GitHub and delivery");
  await panel().getByLabel("Evidence required for the draft").selectOption("merged");
  await panel().getByLabel("Pull request", { exact: true }).selectOption(url);
  await panel().getByLabel("Required check names", { exact: false }).fill("build, test");
  await save();
  const read = async (mode, pattern) => {
    await response(mode);
    await btn("Refresh GitHub checks").click();
    await settled();
    const status = await board();
    assert.match(status.remote.summary, pattern);
    console.log("Simulated gh stdout", mode, status.remote.summary);
    return status;
  };
  const old = await read("old", /Different head/);
  assert.equal(old.remote.checksPassed, false);
  await shot("10-wrong-head");
  const pending = await read("pending", /Merged.*pending/);
  assert.equal(pending.remote.merged, true);
  assert.equal(pending.localReady, false);
  assert.ok((await attention()).some((r) => r.kind === "remote" && r.section === "remote"));
  await shot("11-merged-checks-pending");
  const failed = await read("failed", /failed/);
  assert.equal(failed.remote.checksPassed, false);
  const passed = await read("passed", /2 named checks passed/);
  assert.equal(passed.remote.checksPassed, true);
  const signed = await approve();
  // A synthetic verified connector read-back, through the real daemon event projection.
  await app.evaluate(
    ({ app }, args) => {
      if (!app.getPath("userData").includes("cowork-drive-"))
        throw new Error("Disposable QA profile required");
      const req = process.mainModule.require.bind(process.mainModule);
      const manager = req(args.root + "/WorktreeManager.js").WorktreeManager.getInstance();
      const host = manager.host;
      const hash = (text) => req("node:crypto").createHash("sha256").update(text).digest("hex");
      host.recordToolReceipt(args.id, {
        tool: "sample_delivery",
        serverName: "fixture",
        receipt: {
          status: "verified",
          summary: "Synthetic read-back. No delivery.",
          checkedAt: Date.now(),
          evidence: [{ source: "local fixture", claim: "received exact version" }],
          result: {
            kind: "record",
            summary: "checked",
            resources: [],
            unmetCriteria: [],
            data: {
              effect: "delivery",
              delivered: true,
              commitSha: args.note.head,
              outputSha256: args.note.output,
              textSha256: hash(args.note.text),
              destination: args.note.destination,
            },
          },
        },
      });
    },
    { root, id: s.id, note: signed.note },
  );
  const observedDelivery = await board();
  assert.match(observedDelivery.delivery, /Verified.*fixture/);
  assert.equal(observedDelivery.deliveryRecords.length, 1);
  assert.match(observedDelivery.deployment, /Unknown/);
  await row("GitHub and delivery");
  await response("failed");
  const observed = await page.evaluate(
    ([task, url]) => window.electronAPI.getPullRequestStatus(task, url, true),
    [s.id, url],
  );
  assert.ok(observed.ok && observed.status.checks.failed === 1);
  const fromChip = await board();
  assert.equal(fromChip.localReady, false);
  assert.equal(fromChip.remote.checksPassed, false);
  assert.match(fromChip.note.withdrawn.reason, /failed/);
  assert.ok(fromChip.comparisonCurrent);
  assert.equal(fromChip.accepted.withdrawn, undefined);
  assert.match(fromChip.previousDelivery, /Check before resending/);
  await response("passed");
  await refresh();
  const fresh = await board();
  assert.equal(fresh.remote.checksPassed, true);
  assert.equal(fresh.localReady, false);
  const renewed = await approve();
  assert.match(renewed.previousDelivery, /Check before resending/);
  assert.equal(renewed.deliveryRecords.length, 1);
  await row("GitHub and delivery");
  console.log(
    "The session PR chip withdrew an earlier approval before its five-minute limit. Explicit refresh read GitHub again. Reapproval was required.",
  );
  const expired = await read("expired", /Stale/);
  assert.equal(expired.localReady, false);
  assert.equal(expired.comparisonCurrent, true);
  assert.equal(expired.accepted.withdrawn, undefined);
  await read("offline", /Unknown/);
  await read("passed", /2 named checks passed/);
  await approve();
  // Remove the test dependency before restart. No simulated GitHub result is a deployment.
  await row("GitHub and delivery");
  await panel().getByLabel("Evidence required for the draft").selectOption("local");
  await panel().getByLabel("Pull request", { exact: true }).selectOption("");
  await save();
  await approve();
  git(ws.path, "remote", "remove", "origin");
  await btn("Branch").click();
  await btn("Merge").click();
  await btn("Merge " + s.head.slice(0, 8)).click();
  await until(() => git(ws.path, "rev-parse", "HEAD") === s.head, "exact local merge");
  await mainText("Merged " + s.branch);
  async function mainText(name) {
    await dialog().locator(".br-main").getByText(name, { exact: false }).first().waitFor();
  }
  await btn("Release review").click();
  await panel().locator(".rr-row-title").first().waitFor();
  const merged = await board();
  assert.equal(merged.patch?.mergedLocally, true, merged.evidenceError || merged.patch?.reason);
  assert.equal(merged.localReady, true, JSON.stringify(merged.outstanding));
  assert.equal(merged.accepted.head, s.head);
  assert.match(merged.deployment, /Unknown/);
  await shot("12-local-merge-keeps-exact-proof");
  const { page: restarted } = await context.relaunch();
  await restarted
    .locator('[data-task-id="' + s.id + '"]')
    .first()
    .click();
  await restarted
    .getByRole("button", { name: "Release review for " + s.branch, exact: true })
    .click();
  await restarted.locator(".release-review .rr-row-title").first().waitFor();
  const saved = await restarted.evaluate(
    (id) => window.electronAPI.getReleaseBoard({ taskId: id }),
    s.id,
  );
  assert.equal(saved.localReady, true, JSON.stringify(saved.outstanding));
  assert.match(saved.previousDelivery, /Check before resending/);
  assert.equal(saved.deliveryRecords.length, 1);
  console.log(
    "Synthetic verified delivery record survived later failing CI, reapproval and restart. No real message was sent.",
  );
  assert.equal(saved.accepted.head, s.head);
  await shot("13-reopened-after-merge");
  console.log(
    "9. Old PR, pending, failed, passed, expired and offline states tested. Local merge of exact selected commit and restart preserved approval. No real network operation.",
  );
}
