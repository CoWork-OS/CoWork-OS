/** node scripts/qa/drive-desktop.mjs scripts/qa/agent-handoff-steps.mjs --sessions=0 --theme=calm */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { branchFixture } from "./branch-review-fixture.mjs";
import { startLocalOllama } from "./local-ollama-fixture.mjs";

async function until(fn, seconds = 12) {
  for (let n = 0; n < 10 * seconds; n++) {
    const value = await fn();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Missing expected state: " + String(fn).slice(0, 120));
}
export default async function run(context) {
  const local = await startLocalOllama();
  try {
    const { relaunch, shot, model } = context;
    const {
      page: initial,
      sessions,
      git,
      file,
    } = await branchFixture(context, {
      settings: local.settings,
      attachments: [
        {
          filename: "missing-sample.png",
          filePath: "missing-sample.png",
          mimeType: "image/png",
          sizeBytes: 110,
        },
      ],
    });
    let page = initial;
    const [a] = sessions;
    const edit = "export const rows = ids => Array.from(new Set(ids));\n";
    file(a.wt, "export.mjs", edit);
    file(a.wt, "excluded.txt", "EXCLUDED_UNTRACKED_NOTES\n");
    const dialog = () => page.getByRole("dialog", { name: "Continue with another agent" });
    const branches = () => page.getByRole("dialog", { name: "Review branches" });
    const button = (name) => dialog().getByRole("button", { name, exact: true });
    const getTask = (id) => page.evaluate((id) => window.electronAPI.getTask(id), id);
    const children = () =>
      page.evaluate(async (sid) => {
        const list = await window.electronAPI.listTasks({ limit: 25 });
        return (await Promise.all(list.map((t) => window.electronAPI.getTask(t.id)))).filter(
          (t) => t?.agentConfig?.agentHandoff?.sourceId === sid,
        );
      }, a.id);
    const preview = (destination) =>
      page.evaluate((data) => window.electronAPI.previewAgentHandoff(data), {
        taskId: a.id,
        destination,
      });
    const dest = { kind: "model", providerType: "ollama", modelKey: local.modelKey };
    const unsupported = await preview({ kind: "agent", agentId: randomUUID(), choices: {} });
    assert.match(unsupported.blocked, /isn't ready|unavailable/);
    const inactive = await preview({
      kind: "model",
      providerType: "ollama",
      modelKey: "not-an-option",
    });
    assert.ok(inactive.blocked);
    const before = await getTask(a.id);
    const sourceSnapshot = await preview(dest);
    console.log("Omitted attachments", sourceSnapshot.attachments);
    assert.ok(!sourceSnapshot.blocked, sourceSnapshot.blocked);
    const sendInput = {
      taskId: a.id,
      revision: sourceSnapshot.revision,
      destination: dest,
      paths: ["export.mjs"],
      note: "Keep the example id order.",
      confirmAccess: true,
    };
    const transfer = (data) =>
      page.evaluate((data) => window.electronAPI.createAgentHandoff(data), data);
    await assert.rejects(transfer({ ...sendInput, paths: ["not-previewed.txt"] }), /preview/);
    await page
      .locator('[data-task-id="' + a.id + '"]')
      .first()
      .click();
    await page.getByRole("button", { name: "Review changes on " + a.branch, exact: true }).click();
    const open = async () => {
      await branches().getByRole("button", { name: "Continue with another agent" }).click();
      const pick = dialog().getByLabel("Handoff destination");
      await until(async () =>
        (await pick.locator("option").allTextContents()).some((t) => t.includes(local.label)),
      );
      const option = (await pick.locator("option").allTextContents()).find((t) =>
        t.includes(local.label),
      );
      await pick.selectOption({ label: option });
      await dialog()
        .getByText(/Uses your existing provider/)
        .waitFor({ timeout: 6000 });
    };
    await open();
    await button("Cancel").click();
    assert.equal((await children()).length, 0);
    assert.equal(local.requests.length, 0);
    await open();
    const fill = async () => {
      const approved = dialog().getByLabel(/I approve this destination/);
      await dialog().getByLabel("Transfer export.mjs").check();
      assert.equal(await dialog().getByLabel("Transfer excluded.txt").isChecked(), false);
      await dialog().getByLabel("Next instruction or open question").fill(sendInput.note);
      await approved.check();
      assert.match(await dialog().innerText(), /missing-sample.png/);
      assert.match(await dialog().innerText(), /Copied edits need retesting/);
      assert.match(await dialog().innerText(), /1 pending change left/);
      assert.match(await dialog().innerText(), /1 attachment omitted/);
    };
    await fill();
    await shot("01-transfer");
    file(a.wt, "late.md", "another change");
    await button("Create handoff").click();
    await dialog()
      .getByText(/source, files or connection changed/)
      .waitFor({ timeout: 6000 });
    assert.equal((await children()).length, 0);
    await shot("02-source-changed");
    fs.unlinkSync(path.join(a.wt, "late.md"));
    await button("Refresh handoff").click();
    await dialog()
      .getByText(/Uses your existing provider/)
      .waitFor();
    await fill();
    await button("Create handoff").click();
    try {
      await dialog().waitFor({ state: "hidden", timeout: 12000 });
    } catch (e) {
      console.log("Creation error", await dialog().innerText());
      throw e;
    }
    const child = await until(async () => (await children())[0]);
    assert.ok(child.agentConfig.agentHandoff.ready);
    assert.equal(child.agentConfig.worktreeCheckCommand, "node --test export.test.mjs");
    assert.equal(child.agentConfig.providerType, "ollama");
    assert.equal(child.agentConfig.modelKey, local.modelKey);
    assert.notEqual(child.worktreePath, a.wt);
    assert.equal(git(child.worktreePath, "rev-parse", "HEAD"), a.head);
    assert.equal(fs.readFileSync(path.join(child.worktreePath, "export.mjs"), "utf8"), edit);
    assert.equal(fs.existsSync(path.join(child.worktreePath, "excluded.txt")), false);
    assert.equal(git(a.wt, "rev-parse", "HEAD"), a.head);
    assert.deepEqual((await getTask(a.id)).agentConfig, before.agentConfig);
    assert.equal(local.requests.length, 0);
    assert.equal((await transfer(sendInput)).id, child.id);
    await shot("03-prepared");
    const saved = fs.statSync(path.join(child.worktreePath, "export.mjs")).mtimeMs;
    const restarted = await relaunch();
    page = restarted.page;
    const seen = await children();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].id, child.id);
    assert.equal((await transfer(sendInput)).id, child.id);
    assert.equal(fs.statSync(path.join(child.worktreePath, "export.mjs")).mtimeMs, saved);
    await page
      .locator('[data-task-id="' + child.id + '"]')
      .first()
      .click();
    const input = page.getByRole("textbox", { name: "Message", exact: true }).first();
    await input.waitFor({ timeout: 8000 });
    assert.equal(local.requests.length, 0);
    const request = "Confirm the handoff contents in one sentence.";
    local.reply = () => "I have the export and the acceptance check.";
    // Pause just the Git save. Exercise Enter in the interval between a
    // completed turn and the checkout becoming available to the next turn.
    const releaseSave = await restarted.app.evaluateHandle(
      ({ app }, { root, taskId }) => {
        if (!app.getPath("userData").includes("cowork-drive-"))
          throw new Error("Disposable QA profile required");
        const req = process.mainModule.require.bind(process.mainModule);
        const manager = req(root + "/WorktreeManager.js").WorktreeManager.getInstance();
        const commit = manager.commitTaskChanges;
        let resume;
        const gate = new Promise((resolve) => {
          resume = resolve;
        });
        manager.commitTaskChanges = async function (...args) {
          if (args[0] === taskId) {
            manager.commitTaskChanges = commit;
            await gate;
          }
          return commit.apply(this, args);
        };
        return resume;
      },
      { root: path.join(process.cwd(), "dist/electron/electron/git"), taskId: child.id },
    );
    await input.fill(request);
    await input.press("Enter");
    await until(() => local.requests.some((r) => JSON.stringify(r.messages).includes(request)));
    const outbound = JSON.stringify(local.requests);
    assert.match(outbound, /Keep one row per order/);
    assert.match(outbound, /node --test export.test.mjs/);
    assert.match(outbound, /Keep the example id order/);
    assert.match(outbound, /Copied edits need retesting/);
    assert.doesNotMatch(
      outbound,
      /EXCLUDED_UNTRACKED_NOTES|missing-sample.png|order preservation test passed/,
    );
    await until(async () => (await getTask(child.id)).status === "completed", 22);
    await until(async () => (await getTask(child.id)).worktreeStatus === "committing");
    await page.getByText(/A follow-up will start when the branch is ready/).waitFor();
    await shot("04-resumed");
    assert.equal(fs.statSync(path.join(child.worktreePath, "export.mjs")).mtimeMs, saved);
    const second = "Do a final local quota check.";
    model.requests.splice(0);
    local.requests.splice(0);
    local.rateLimited = true;
    await input.fill(second);
    await input.press("Enter");
    await input.press("Enter");
    await shot("04b-saving");
    assert.equal(local.requests.length, 0);
    assert.equal((await getTask(child.id)).worktreeStatus, "committing");
    await releaseSave.evaluate((resume) => resume());
    await releaseSave.dispose();
    await until(() => local.requests.some((r) => JSON.stringify(r.messages).includes(second)));
    await until(
      async () =>
        ["failed", "paused", "blocked", "awaiting_user_input", "completed", "cancelled"].includes(
          (await getTask(child.id)).status,
        ),
      85,
    );
    assert.ok(
      !model.requests.some((r) => JSON.stringify(r.messages).includes(second) && r.tools?.length),
    );
    const accepted = await page.evaluate(
      async ({ id, message }) => {
        const events = await window.electronAPI.getTaskEvents(id, {
          types: ["user_message"],
          limit: 30,
        });
        return events.filter((event) => event.payload?.message === message).length;
      },
      { id: child.id, message: second },
    );
    assert.equal(accepted, 1, "Enter while saving admitted a single follow-up");
    assert.equal(git(a.wt, "rev-parse", "HEAD"), a.head);
    assert.equal(fs.statSync(path.join(child.worktreePath, "export.mjs")).mtimeMs, saved);
    await shot("05-limit");
    console.log(
      "PASS handoff with independent Git checkout, two local adapters, missing attachment, explicit access, stale source, cancellation, restart, exact file, no duplicate writes and quota without fallback.",
      (await getTask(child.id)).status,
    );
  } finally {
    await local.close();
  }
}
