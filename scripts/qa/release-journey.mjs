/** A new task with real tool effects, tests, independent review and a release.
 * node scripts/qa/drive-desktop.mjs scripts/qa/release-journey.mjs --sessions=1 --theme=calm --shots=/private/tmp/release-journey
 * The one pre-existing session has no relationship to this job. Both model
 * endpoints are scripted on 127.0.0.1. No branch, check or release is seeded.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { inspectBesideChat, watchLive, checkChanged } from "./changes-pane-steps.mjs";
const dock = process.env.QA_DOCK === "1";
import { keys, enter, fits, enlarge } from "./branch-review-input.mjs";
import { chooseLaunch } from "./launch-line-steps.mjs";
import { startLocalOllama } from "./local-ollama-fixture.mjs";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);
const source = "id,amount\n2,35.00\n4,37.00\n2,35.00\n1,36.00\n";
const expected = "id,amount\n2,35.00\n4,37.00\n1,36.00\n";
const solution =
  "export const firstOrder = rows => {\n  const seen = new Set();\n  return rows.filter(row => {\n    const id = row.split(',')[0];\n    if (seen.has(id)) return false;\n    seen.add(id);\n    return true;\n  });\n};\n";
const check = "node --test export.test.mjs";
const prompt =
  "Fix the duplicate orders in export.mjs. Keep the first row per ID in the original order. Run node generate.mjs to update customer.csv, then run node --test export.test.mjs. Do not send the file.";
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const read = (cwd, name) => fs.readFileSync(path.join(cwd, name), "utf8");
const ownerEdit = process.env.QA_OWNER_EDIT === "1";
const ownerText = "The project owner wrote this before another agent started.\n";

function initialProject(folder) {
  assert.ok(!fs.existsSync(path.join(folder, ".git")));
  git(folder, "init", "-b", "main");
  git(folder, "config", "user.name", "QA");
  git(folder, "config", "user.email", "fixture@example.invalid");
  git(folder, "config", "commit.gpgsign", "false");
  const files = {
    ...(process.env.QA_UNIGNORED === "1" ? {} : { ".gitignore": ".cowork/\n.cowork-worktrees/\n" }),
    "orders.csv": source,
    "customer.csv": source,
    "export.mjs": "export const firstOrder = rows => rows;\n",
    "generate.mjs": `import fs from "node:fs";
import {firstOrder} from "./export.mjs";
const [head, ...rows]=fs.readFileSync("orders.csv","utf8").trim().split("\\n");
fs.writeFileSync("customer.csv",[head,...firstOrder(rows)].join("\\n")+"\\n");\n`,
    "export.test.mjs": `import assert from "node:assert/strict";
import fs from "node:fs";
import {firstOrder} from "./export.mjs";
assert.deepEqual(firstOrder(["2,10","1,5","2,9"]),["2,10","1,5"]);
assert.deepEqual(firstOrder([]),[]);
assert.equal(fs.readFileSync("customer.csv","utf8"),${JSON.stringify(expected)});\n`,
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
  git(folder, "add", ...Object.keys(files));
  git(folder, "commit", "-m", "Duplicate orders in the CSV");
  if (ownerEdit) fs.writeFileSync(path.join(folder, "my-notes.md"), ownerText);
  // Holds the automatic commit after the run once, so a file can be opened meanwhile.
  fs.mkdirSync(path.join(folder, ".git/hooks"), { recursive: true });
  fs.writeFileSync(path.join(folder, ".git/hooks/pre-commit"), '#!/bin/sh\nrm -- "$0"\nsleep 4\n', {
    mode: 0o755,
  });
  return git(folder, "rev-parse", "HEAD");
}

function scriptedEditor(model) {
  const calls = [];
  model.reply = ({ messages, tools }) => {
    if (!tools.length) return "Keep the first row per order and test the saved CSV.";
    const call = (name, args) => {
      assert.ok(tools.includes(name), "Tool unavailable " + name);
      calls.push(name);
      console.log("Requested", name, args.path || args.command);
      return {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "csv_" + calls.length,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      };
    };
    const recent = messages.filter((m) => m.role === "tool").at(-1);
    console.log(
      "Editor",
      calls.length,
      "available",
      tools.filter((t) => ["write_file", "read_file", "run_command", "edit_file"].includes(t)),
      "result",
      String(recent?.content || "").slice(0, 160),
    );
    if (calls.length === 0 && tools.includes("read_file"))
      return call("read_file", { path: "export.mjs" });
    if (!calls.includes("write_file") && tools.includes("write_file"))
      return call("write_file", { path: "export.mjs", content: solution });
    if (calls.includes("write_file") && tools.includes("run_command")) {
      const runs = calls.filter((x) => x === "run_command").length;
      if (runs === 0) return call("run_command", { command: "node generate.mjs" });
      if (runs === 1) return call("run_command", { command: check });
    }
    return "Updated export.mjs to keep the first occurrence of each order. Generated customer.csv. Tested the output and order preservation with node --test export.test.mjs.";
  };
  return calls;
}

export default async function run({ seeded, profile, model, relaunch, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const folder = seeded.workspace.path;
  console.log("Workspace", folder, "canonical", fs.realpathSync.native(folder));
  assert.equal(folder, path.join(profile, "workspace"));
  assert.equal(seeded.tasks.length, 1);
  const local = await startLocalOllama();
  local.reply = () =>
    "Verdict: Agrees\nSummary: The filter preserves first-seen order and returns one record per ID.";
  let page, app, base, id;
  const task = () => page.evaluate((t) => window.electronAPI.getTask(t), id);
  const list = () => page.evaluate(async () => window.electronAPI.listTasks({ limit: 10 }));
  const until = async (test, label, timeout = 45000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const result = await test();
      if (result) return result;
      await delay(275);
    }
    throw new Error("Timed out waiting for " + label);
  };
  try {
    ({ page, app } = await relaunch({
      whileClosed: async () => {
        base = initialProject(folder);
        const db = new DatabaseManager();
        try {
          const settings = new SecureSettingsRepository(db.getDatabase());
          const source = settings.load("llm");
          assert.equal(new URL(source.openaiCompatible.baseUrl).hostname, "127.0.0.1");
          settings.save("llm", {
            ...source,
            ...local.settings,
            cachedOpenAICompatibleModels: [
              {
                key: "scripted-model",
                displayName: "Editor A",
                description: "Scripted local editor.",
              },
            ],
          });
        } finally {
          db.close();
        }
      },
    }));
    if (keys) await enlarge(app, page);
    const calls = scriptedEditor(model);
    await page
      .locator('[data-task-id="' + seeded.task.id + '"]')
      .first()
      .click();
    await page.getByRole("button", { name: "New session", exact: true }).first().click();
    const composer = page.locator(".welcome-input").first();
    if (ownerEdit) {
      await page.getByRole("button", { name: "Inspect 1 existing edit" }).press("Enter");
      const edits = page.getByRole("dialog", { name: "Existing edits" });
      await edits.getByText("my-notes.md", { exact: true }).click();
      await edits
        .getByText(/project owner wrote/)
        .first()
        .waitFor();
      await shot("00-existing-edit");
      await page.keyboard.press("Escape");
      await edits.waitFor({ state: "hidden" });
    }
    await chooseLaunch(page, "Where to work", "worktree");
    await page.getByLabel("Check command for this branch").fill(check);
    await composer.fill(prompt);
    await shot("01-start");
    console.log("Before run", git(folder, "status", "--short", "-uall"));
    // The start commit is read first; Enter does nothing before that.
    await page.getByText("Starts at").waitFor();
    await composer.press("Enter");
    id = await until(
      async () => (await list()).find((t) => t.id !== seeded.task.id)?.id,
      "new task",
    );
    let last = "",
      approvals = 0;
    const final = await until(
      async () => {
        const t = await task();
        if (t.status !== last) {
          last = t.status;
          console.log("New session", last, t.worktreeBranch, t.error || "");
        }
        const allow = page.getByRole("button", { name: /^Allow once$/i }).first();
        if (await allow.isVisible()) {
          assert.ok(approvals++ < 8);
          const card = await allow.evaluate((el) => el.closest(".input-request-card")?.innerText);
          console.log("One-time decision", card?.slice(0, 190));
          assert.match(card || "", /export\.mjs|node generate\.mjs|node --test export\.test\.mjs/);
          await allow.click();
        }
        return ["completed", "failed", "cancelled", "interrupted"].includes(t.status) && t;
      },
      "real tool completion",
      90000,
    );
    await until(
      async () => (await task()).worktreeStatus === "committing",
      "the automatic commit to start",
    );
    const early = page.locator(".turn-outputs-file").filter({ hasText: "export.mjs" });
    await enter(page, early);
    await page.locator(".file-viewer-code").getByText("firstOrder").waitFor();
    assert.equal(
      (await task()).worktreeStatus,
      "committing",
      "The file opened only after the automatic commit",
    );
    console.log("A file of the session opened while its changes were committed.");
    await page.keyboard.press("Escape");
    await page.locator(".file-viewer-code").waitFor({ state: "detached" });
    await until(
      async () =>
        (await task()).worktreeStatus === "active" &&
        git(final.worktreePath, "rev-parse", "HEAD") !== base,
      "the background worktree commit",
      15000,
    );
    console.log(
      new Date().toISOString(),
      "After automatic commit",
      (await task()).worktreeStatus,
      git(final.worktreePath, "diff", "--name-status", base, "HEAD"),
      git(final.worktreePath, "status", "--short"),
    );
    await shot("02-finished");
    console.log("Root after run", git(folder, "status", "--short", "-uall"));
    assert.equal(final.status, "completed");
    assert.equal(final.workspaceId, seeded.workspace.id);
    assert.ok(final.worktreePath && final.worktreePath !== folder);
    assert.equal(final.agentConfig.worktreeBaseCommit, base);
    assert.equal(read(folder, "customer.csv"), source);
    assert.equal(read(final.worktreePath, "customer.csv"), expected);
    if (ownerEdit) {
      assert.equal(read(folder, "my-notes.md"), ownerText);
      assert.ok(!fs.existsSync(path.join(final.worktreePath, "my-notes.md")));
      assert.equal(git(folder, "status", "--short"), "?? my-notes.md");
    }
    assert.ok(calls.includes("write_file"));
    assert.ok(calls.includes("run_command"));
    console.log(
      "Verified real edit, generated file, actual command and untouched target.",
      final.worktreeBranch,
      final.terminalStatus,
      final.verificationVerdict,
      git(final.worktreePath, "status", "--short"),
    );
    const reopenApp = async () => {
      const current = await relaunch();
      ({ page, app } = current);
      return current;
    };
    await review({
      page,
      app,
      local,
      final,
      id,
      base,
      folder,
      until,
      shot,
      relaunch: reopenApp,
      task,
      model,
    });
  } catch (error) {
    if (page && !page.isClosed()) {
      console.log(
        new Date().toISOString(),
        "Displayed app text at failure",
        (
          await page
            .locator("body")
            .innerText({ timeout: 1800 })
            .catch(() => "")
        ).slice(-1400),
      );
      if (id) {
        const events = await page
          .evaluate((t) => window.electronAPI.getTaskEvents(t), id)
          .catch(() => []);
        console.log(
          "Recent event types",
          events
            .slice(-25)
            .map((e) => [
              new Date(e.timestamp).toISOString(),
              e.type,
              e.legacyType,
              e.payload?.name || e.payload?.tool || e.payload?.message?.slice?.(0, 60),
            ]),
        );
      }
    }
    throw error;
  } finally {
    await local.close();
  }
}

async function review({
  page,
  app,
  local,
  final,
  id,
  base,
  folder,
  until,
  shot,
  relaunch,
  task,
  model,
}) {
  const events = await page.evaluate((t) => window.electronAPI.getTaskEvents(t), id);
  const commit = events.find((e) => (e.legacyType || e.type) === "worktree_committed");
  const head = git(final.worktreePath, "rev-parse", "HEAD");
  assert.equal(commit?.payload?.filesChanged, 2);
  assert.deepEqual(commit.payload.committedPaths, ["customer.csv", "export.mjs"]);
  assert.equal(commit.payload.sha, head);
  const dialog = () => page.getByRole("dialog", { name: "Review branches" });
  const main = () => dialog().locator(".br-main");
  const btn = (name) => main().getByRole("button", { name, exact: typeof name === "string" });
  const panel = () => main().locator(".release-review");
  const board = () => page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), id);
  const row = async (title) => {
    const button = panel().locator(".rr-row-title").filter({ hasText: title }).first();
    await button.waitFor();
    if ((await button.getAttribute("aria-expanded")) !== "true") await enter(page, button);
  };
  const save = async () => {
    await enter(page, btn("Save release details"));
    await btn("Save release details").waitFor({ state: "detached" });
    assert.deepEqual(await panel().getByRole("alert").allTextContents(), []);
  };
  const outputs = page.getByRole("group", { name: "Files from this turn" }).last();
  await outputs.getByText("customer.csv", { exact: true }).waitFor();
  assert.equal(await outputs.locator(".turn-outputs-file").count(), 2);
  assert.doesNotMatch(await page.locator("body").innerText(), /cowork-report-[a-f\d]{8}\.md/);
  await page
    .getByRole("button", { name: "Review changes on " + final.worktreeBranch, exact: true })
    .waitFor();
  await shot("02b-branch-files");
  await enter(page, outputs.locator(".turn-outputs-file").filter({ hasText: "customer.csv" }));
  const sheet = page.locator(".spreadsheet-viewer-grid");
  await sheet.getByText("amount", { exact: true }).first().waitFor();
  const ids = await sheet.locator("tbody tr td:first-of-type").allTextContents();
  assert.deepEqual(ids.slice(0, 4), ["id", "2", "4", "1"]);
  assert.ok(!ids[4], "Must show the isolated export, not the four original rows");
  console.log(
    "The live spreadsheet displays only the three corrected rows, despite a fourth row in the original.",
  );
  await shot("02c-export");
  await enter(page, page.locator(".spreadsheet-viewer-close").first());
  if (dock) await inspectBesideChat({ page, shot, model, head });
  await enter(page, page.getByRole("button", { name: "Review changes", exact: true }));
  await page.locator(".br-main .br-file").first().waitFor();
  if (keys) await fits(main());
  await shot("03-review");
  assert.equal(await main().locator(".br-file").count(), 2);
  await enter(page, btn(/^Run checks( again)?$/));
  const card = main().locator(".br-permission");
  await card.locator(".input-request-card").waitFor();
  assert.match(await card.innerText(), /node --test export.test.mjs/);
  await enter(page, card.getByRole("button", { name: /^Allow once$/i }));
  await main().getByText("Check passed", { exact: true }).waitFor();
  console.log("Live branch controls on original session and exact two-file commit passed", head);

  if (ownerEdit) {
    await main()
      .getByText(/Project folder has 1 pending edit/)
      .first()
      .waitFor();
    assert.ok(await btn("Merge").isDisabled());
    await shot("04-owner-blocked");
    await page.keyboard.press("Escape");
    await dialog().waitFor({ state: "hidden" });
    if (dock) await watchLive(page);
    fs.appendFileSync(path.join(final.worktreePath, "customer.csv"), "2,35.00\n");
    const failed = spawnSync(process.execPath, ["--test", "export.test.mjs"], {
      cwd: final.worktreePath,
      encoding: "utf8",
    });
    assert.equal(failed.status, 1);
    console.log(
      "Duplicate row reintroduced. Node exit",
      failed.status,
      git(final.worktreePath, "diff", "--shortstat", base),
    );
    const signal = page.locator(".br-signal");
    await signal.getByText("Changed after check", { exact: true }).waitFor({ timeout: 9500 });
    await shot("04b-current-warning");
    if (dock) await checkChanged(page, shot);
    await enter(page, page.getByRole("button", { name: "Review changes", exact: true }));
    await main().getByText("Changed after check", { exact: true }).first().waitFor();
    await main().locator(".br-file").filter({ hasText: "customer.csv" }).waitFor();
    assert.ok(await btn("Merge").isDisabled());
    await shot("05-stale-diff");
    const scope = main().getByLabel("View a commit", { exact: true });
    await scope
      .locator("option")
      .filter({ hasText: "Last run commit" })
      .waitFor({ state: "attached" });
    await scope.selectOption(head);
    await main().getByText("One commit only", { exact: true }).waitFor();
    await main().locator(".br-file").filter({ hasText: "export.mjs" }).first().waitFor();
    assert.equal(await main().locator(".br-file").count(), 2);
    assert.ok(await btn("Prepare new candidate").isDisabled());
    assert.ok(await btn("Merge").isDisabled());
    await shot("06-saved-run");
    await enter(page, btn("Back to current"));
    await main().locator(".br-file").filter({ hasText: "customer.csv" }).waitFor();
    assert.equal(await main().locator(".br-file").count(), 1);
    assert.ok(await btn("Prepare new candidate").isEnabled());
    assert.ok(await btn("Merge").isDisabled());
    console.log(
      "The transcript flagged the stale check. Read-only run history showed two files, then returned to the one later edit.",
    );
    assert.equal(git(folder, "rev-parse", "HEAD"), base);
    assert.equal(read(folder, "my-notes.md"), ownerText);
    assert.equal(read(folder, "customer.csv"), source);
    assert.equal(git(final.worktreePath, "rev-parse", "HEAD"), head);
    console.log(
      "Owner edit remains on main only. Neither passing nor stale branch replaced the owner's changes.",
    );
    return;
  }

  await enter(page, btn("Review only export.mjs"));
  await main().getByLabel("Independent reviewer").selectOption({ label: local.label });
  assert.equal(await main().getByLabel("Include customer.csv").isChecked(), false);
  await main().getByLabel("Question").fill("Does this preserve the original order of the IDs?");
  if (keys) await fits(main());
  await shot("04-scope");
  await enter(page, btn("Request read-only review"));
  await main()
    .locator(".br-findings h3")
    .getByText("Agrees", { exact: true })
    .waitFor({ timeout: 30000 });
  const requests = local.requests.filter((r) =>
    JSON.stringify(r.messages).includes("SELECTED PATCH"),
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].tools?.length ?? 0, 0);
  assert.match(JSON.stringify(requests[0].messages), /seen\.has/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /2,35\.00|4,37\.00|1,36\.00/);
  console.log("Independent Ollama review saw only the change in export.mjs and no tools.");
  await shot("05-independent");
  await enter(page, btn("Release review"));
  await panel().locator(".rr-row-title").first().waitFor();
  const before = await board();
  assert.equal(before.patch.head, head);
  assert.equal(before.patch.target, base);
  assert.equal(before.patch.ready, true, before.patch.reason);
  assert.equal(before.reviews.length, 1);
  assert.deepEqual(before.patch.hunks.map((h) => h.path).sort(), ["customer.csv", "export.mjs"]);
  for (const item of await panel()
    .locator("details")
    .filter({ has: page.getByLabel(/^Reviewed /) })
    .all()) {
    if ((await item.getAttribute("open")) === null) await enter(page, item.locator("summary"));
    if (keys) await enter(page, item.getByLabel(/^Reviewed /), "Space");
    else await item.getByLabel(/^Reviewed /).check();
  }
  await enter(page, btn(/^Accept patch/));
  await panel().getByLabel("Source CSV", { exact: true }).waitFor();
  assert.equal((await board()).accepted.head, head);

  // Only the native file chooser is intercepted. Require the exact task checkout
  // as the dialog location. Registration, validation, and hashing use real files.
  await app.evaluate(
    ({ dialog }, { folder, paths }) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async (parent, options) => {
        if (
          options.title !== "Add a CSV from this task to Library" ||
          options.defaultPath !== folder
        )
          throw new Error("Wrong checkout opened for this session: " + options.defaultPath);
        const file = paths.shift();
        if (!paths.length) dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [file] };
      };
    },
    {
      folder: final.worktreePath,
      paths: ["orders.csv", "customer.csv"].map((name) => path.join(final.worktreePath, name)),
    },
  );
  for (const [which, label] of [
    ["source", "Source CSV"],
    ["export", "Export CSV"],
  ]) {
    await enter(page, btn("Add " + which + " from checkout…"));
    await until(
      () => panel().getByLabel(label, { exact: true }).inputValue(),
      "registering " + which,
      8000,
    );
  }
  await save();
  await enter(page, btn("Check rows and total"));
  await panel().getByText("Rows verified", { exact: true }).waitFor();
  const verified = await board();
  assert.equal(verified.comparison.passed, true);
  assert.equal(verified.comparison.expectedTotal, "$108.00");
  assert.deepEqual(verified.comparison.examples, ["2", "4", "1"]);
  if (keys) await fits(panel());
  await shot("06-verified");
  await row("Customer draft");
  await panel().getByLabel("Recipient or destination", { exact: true }).fill("Customer success");
  await panel()
    .getByLabel(/Introduction/)
    .fill("We checked your corrected export.");
  await save();
  await enter(page, btn("Approve draft locally"));
  await btn("Withdraw approval").waitFor();
  const approved = await board();
  assert.equal(approved.localReady, true);
  assert.match(approved.note.text, /3 unique rows totaling \$108.00/);
  assert.match(approved.delivery, /Unknown/);
  assert.match(approved.deployment, /Unknown/);
  if (keys) await fits(panel());
  await shot("07-approved");
  console.log("Release approved locally", approved.note.text, "Delivery and deployment unknown.");
  await enter(page, btn("Branch"));
  console.log("Target pending", git(folder, "status", "--short", "-uall"));
  assert.equal(git(folder, "status", "--short", "-uall"), "");
  await enter(page, btn("Merge"));
  await enter(page, btn("Merge " + head.slice(0, 8)));
  await main()
    .getByText("Merged " + final.worktreeBranch, { exact: false })
    .first()
    .waitFor();
  assert.equal(git(folder, "rev-parse", "HEAD"), head);
  assert.equal(read(folder, "customer.csv"), expected);
  assert.equal(read(folder, "export.mjs"), solution);
  await dialog().getByRole("button", { name: "Close branch review" }).click();
  const reopen = async () => {
    await page
      .getByRole("button", { name: "Release review for " + final.worktreeBranch, exact: true })
      .click();
    await panel().locator(".rr-row-title").first().waitFor();
    const merged = await board();
    assert.equal(merged.patch?.mergedLocally, true, merged.patch?.reason);
    console.log(
      "After merge",
      JSON.stringify({
        outstanding: merged.outstanding,
        input: merged.inputs?.input,
        output: merged.inputs?.output,
      }),
    );
    assert.equal(merged.localReady, true, JSON.stringify(merged.outstanding));
    assert.equal(merged.inputs.input.mergedInto, "main");
    assert.equal(merged.inputs.output.mergedInto, "main");
    assert.deepEqual(merged.note, approved.note);
    return merged;
  };
  const saved = await task();
  console.log(
    "Live checkout after promotion",
    saved.worktreeStatus,
    "path present?",
    fs.existsSync(final.worktreePath),
  );
  await reopen();
  await shot("08-on-target");
  ({ page, app } = await relaunch());
  if (keys) await enlarge(app, page);
  await page
    .locator('[data-task-id="' + id + '"]')
    .first()
    .click();
  const restored = await reopen();
  await row("Customer files");
  await panel().getByText("On main", { exact: false }).first().waitFor();
  await shot("09-reopened");
  const staged = await page.evaluate(
    (input) => window.electronAPI.getApprovedReleaseArtifact(input),
    { taskId: id, version: restored.version, workspaceId: final.workspaceId },
  );
  const artifacts = await page.evaluate((t) => window.electronAPI.listArtifacts(t), id);
  assert.equal(
    fs.realpathSync.native(artifacts.find((a) => a.id === staged.artifactId).path),
    fs.realpathSync.native(path.join(folder, "customer.csv")),
  );
  assert.equal(staged.sha256, approved.note.output);
  console.log(
    new Date().toISOString(),
    "Prepared approved attachment from merged target. Replacing target CSV.",
  );
  fs.writeFileSync(path.join(folder, "customer.csv"), source);
  await enter(page, btn("Refresh evidence"));
  const simultaneous = await Promise.all([board(), board(), board()]);
  assert.ok(simultaneous.every((r) => !r.localReady && r.note?.withdrawn));
  assert.equal(new Set(simultaneous.map((r) => r.version)).size, 1);
  const stale = simultaneous[0];
  assert.equal(stale.history.filter((r) => r.action === "Draft approval withdrawn").length, 1);
  assert.ok(stale.accepted && !stale.accepted.withdrawn);
  assert.ok(stale.note?.withdrawn);
  assert.equal(stale.comparisonCurrent, false);
  assert.match(stale.note.withdrawn.reason, /file|export/i);
  await panel()
    .getByText(/Previous result/)
    .first()
    .waitFor();
  await shot("10-stale");
  console.log(
    "Original session and relaunch retain exact merged evidence. Replacement of the CSV invalidated local approval only.",
  );
  if (process.env.QA_FORK === "1") {
    await enter(page, dialog().getByRole("button", { name: "Close branch review" }));
    await continueInBranch({ page, app, model, id, head, folder, final, until, shot, relaunch });
  }
}

async function continueInBranch({
  page,
  app,
  model,
  id,
  head,
  folder,
  final,
  until,
  shot,
  relaunch,
}) {
  const fork = page.getByRole("button", { name: "Start a new branch", exact: true });
  await fork.waitFor();
  await shot("11-closed");
  const send = (taskId) =>
    page.evaluate(async (key) => {
      try {
        const response = await window.electronAPI.sendMessage(
          key,
          "This should never be delivered.",
        );
        return response?.error || "delivered";
      } catch (error) {
        return String(error.message);
      }
    }, taskId);
  const before = model.requests.length;
  assert.match(await send(id), /checkout is closed/i);
  const children = async () =>
    await page.evaluate(
      async (key) =>
        (await window.electronAPI.listTasks({ limit: 30 })).filter(
          (t) => t.branchFromTaskId === key && t.branchLabel === "fork",
        ),
      id,
    );
  await fork.evaluate((el) => el.addEventListener("click", () => el.click(), { once: true }));
  await enter(page, fork);
  const child = await until(
    async () => (await children()).find((c) => c.worktreeStatus === "active"),
    "new checkout",
    12000,
  );
  assert.equal((await children()).length, 1);
  assert.notEqual(child.worktreePath, final.worktreePath);
  assert.equal(git(child.worktreePath, "rev-parse", "HEAD"), head);
  assert.equal(read(child.worktreePath, "customer.csv"), expected);
  assert.equal(read(folder, "customer.csv"), source);
  assert.equal(child.agentConfig.worktreeBaseCommit, head);
  assert.equal(child.agentConfig.compareGroupId, undefined);
  assert.equal(child.agentConfig.worktreeCheckCommand, check);
  assert.ok(!child.agentConfig.agentHandoff);
  const button = page.getByRole("button", {
    name: "Review changes on " + child.worktreeBranch,
    exact: true,
  });
  await button.waitFor();
  await shot("12-new-branch");
  assert.ok(
    !model.requests
      .slice(before)
      .some((r) => JSON.stringify(r.messages).includes("This should never be delivered.")),
  );
  git(child.worktreePath, "switch", "-c", "manual-version");
  assert.match(await send(child.id), /checkout is unavailable|switched branches/i);
  git(child.worktreePath, "switch", child.worktreeBranch);
  let sawRightFile = false,
    reads = 0;
  model.reply = ({ messages, tools }) => {
    if (!tools.length) return "Read the current CSV.";
    if (!reads && tools.includes("read_file")) {
      reads++;
      return {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "read_branch",
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "customer.csv" }) },
          },
        ],
      };
    }
    const result = messages.filter((m) => m.role === "tool").at(-1)?.content;
    if (result) {
      const body = String(result).replaceAll("\\n", "\n");
      sawRightFile = body.includes(expected.trim()) && !body.includes(source.trim());
    }
    return "Checked the checkout export. It contains the three expected rows. No edits were made.";
  };
  const input = page.locator(".input-textarea").last();
  await input.fill(
    "Read customer.csv with read_file and confirm the three expected IDs. No edits.",
  );
  await input.press("Enter");
  await until(
    async () => {
      const card = page.getByRole("button", { name: /^Allow once$/i }).first();
      if (await card.isVisible()) {
        assert.match(
          await card.evaluate((el) => el.closest(".input-request-card").innerText),
          /customer.csv/,
        );
        await card.click();
      }
      const current = (await children())[0];
      return sawRightFile && current?.status === "completed";
    },
    "new run read the right file",
    25000,
  );
  assert.equal(reads, 1);
  assert.equal(read(folder, "customer.csv"), source);
  await shot("13-new-run");
  ({ page, app } = await relaunch());
  if (keys) await enlarge(app, page);
  await page
    .locator('[data-task-id="' + child.id + '"]')
    .first()
    .click();
  await page
    .getByText(/Checked the checkout export/)
    .first()
    .waitFor();
  assert.equal((await children()).length, 1);
  assert.equal((await children())[0].worktreePath, child.worktreePath);
  assert.equal(reads, 1);
  await shot("14-continued-restart");
  console.log(
    "Closed checkout and a switched branch rejected follow-ups. A double click made one isolated successor from the merged target. It read only the committed CSV and survived a second restart.",
  );
}
