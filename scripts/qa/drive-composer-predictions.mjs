/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-composer-predictions.mjs --sessions=0 --theme=calm --mode=dark --size=1200x820 --shots=output/playwright/predictions
 * The model can only be the ephemeral OpenAI-compatible fixture on 127.0.0.1.
 * Exercise the actual Settings control and bridge. Do not send an answer or start a handoff.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, TaskEventRepository } = req("./dist/electron/electron/database/repositories.js");

export default async function ({ relaunch, seeded, profile, model, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.tasks.length, 0);
  assert.equal(new URL(model.baseUrl).hostname, "127.0.0.1");
  const suggestion = "Show the updated totals.";
  const cases = [];
  model.reply = () => JSON.stringify({ text: suggestion });
  let { page } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const tasks = new TaskStore(db);
        const events = new TaskEventRepository(db);
        const add = (name, agentConfig) => {
          const task = tasks.create({
            workspaceId: seeded.workspace.id,
            title: name,
            prompt: name,
            status: "executing",
            source: "local",
            agentConfig,
          });
          const at = Date.now() - 60000;
          const resultSummary = "The totals are ready for " + name + ".";
          const event = events.create({
            taskId: task.id,
            type: "task_completed",
            seq: 1,
            timestamp: at,
            payload: { taskRunId: task.runId, resultSummary },
          });
          assert.ok(
            tasks.transition(task, {
              status: "completed",
              terminalStatus: "ok",
              completedAt: at + 100,
              resultSummary,
            }),
          );
          cases.push({ taskId: task.id, revision: event.id, name });
        };
        add("Check monthly export");
        add("Preview a handoff");
        add("Review this month");
        const sourceId = cases[0].taskId;
        for (const ready of [false, true])
          add("Transferred sample " + ready, {
            agentHandoff: {
              sourceId,
              sourceRevision: "v1",
              binding: "preview",
              createdAt: Date.now(),
              destination: "Sample model",
              ready,
            },
          });
        add("Private review packet", {
          secondOpinion: {
            eventId: cases[0].revision,
            replyId: cases[0].revision,
            files: [],
            reviewer: {
              providerType: "openai-compatible",
              modelKey: "scripted-model",
              label: "Sample",
            },
            patch: {
              requestDigest: "sample",
              revision: "rev",
              branch: "review",
              head: "sample",
              target: "main",
              paths: ["export.mjs"],
              omitted: 1,
              includedCheck: false,
            },
          },
        });
        add("External program example", {
          externalRuntime: {
            kind: "acpx",
            agent: "codex",
            sessionMode: "persistent",
            outputMode: "json",
            permissionMode: "approve-reads",
          },
        });
      } finally {
        manager.close();
      }
    },
  });
  const idle = () => page.waitForTimeout(1400);
  const preference = () =>
    page.evaluate(() => localStorage.getItem("composer-predictions-enabled"));
  const select = async (item) => {
    await page
      .locator('[data-task-id="' + item.taskId + '"] .cli-task-select-btn')
      .first()
      .click();
    await page
      .locator('[data-task-id="' + item.taskId + '"].task-item-selected')
      .first()
      .waitFor();
    await page
      .locator(".main-content")
      .getByText("The totals are ready for " + item.name + ".", { exact: true })
      .first()
      .waitFor();
  };
  const settings = async () => {
    await page.locator('.sidebar-rail button[aria-label^="Settings"]').first().click();
    await page.locator('.settings-sidebar [data-tab="appearance"]').first().click();
    const check = page.getByRole("checkbox", { name: "Enable composer predictions" });
    await check.scrollIntoViewIfNeeded();
    assert.match(
      await page.locator("#composer-predictions-description").innerText(),
      /12 recent messages.*default provider.*cost tokens/s,
    );
    return check;
  };
  page.setDefaultTimeout(7500);
  assert.equal(await preference(), null);
  await select(cases[0]);
  await idle();
  assert.equal(
    model.requests.length,
    0,
    "Should not predict when opening an old task with unset preference",
  );
  let check = await settings();
  assert.equal(await check.isChecked(), false);
  await shot("01-unset");
  await check.check();
  assert.equal(await preference(), "true");
  await shot("02-enabled");
  // Returning from Settings directly into a session can trigger the opt-in timer.
  // Open the supported preview from the session's own header before it fires.
  const leave = () =>
    page.locator('button.title-bar-history-btn[aria-label="Back"]').first().click();
  await leave();
  await page.locator(".main-header-task-menu-btn").first().click();
  await page.getByRole("menuitem", { name: "Continue with another agent", exact: true }).click();
  const handoff = page.getByRole("dialog", { name: "Continue with another agent" });
  await handoff.waitFor();
  await idle();
  assert.equal(model.requests.length, 0, "Handoff preview must suppress any pending prediction");
  await shot("03-preview");
  await handoff.getByRole("button", { name: "Cancel", exact: true }).click();
  for (const scope of cases.slice(3)) {
    const result = await page.evaluate(
      (request) => window.electronAPI.getComposerPrediction(request),
      { requestId: randomUUID(), taskId: scope.taskId, revision: scope.revision },
    );
    assert.equal(result, null, scope.name);
  }
  assert.equal(model.requests.length, 0);
  console.log(
    "Unset, handoff preview, incomplete and prepared transfers, scoped patch review and external runtime made zero requests.",
  );
  await select(cases[2]);
  const input = () => page.locator('.main-content [data-has-prediction="true"]').first();
  await idle();
  console.log("Requests after opening the eligible session with consent", model.requests.length);
  await input().waitFor();
  assert.equal(await input().getAttribute("data-placeholder"), suggestion);
  assert.equal(model.requests.length, 1);
  const request = model.requests[0];
  assert.ok(!request.tools?.length);
  assert.match(request.messages[0]?.content ?? "", /^Predict one concise next message the USER/);
  const sent = JSON.parse(request.messages[1].content);
  assert.equal(sent.initialPrompt, cases[2].name);
  assert.equal(sent.conversation.length, 1);
  assert.equal(sent.conversation[0].text, "The totals are ready for " + cases[2].name + ".");
  await shot("04-suggestion");
  await input().press("Tab");
  assert.equal(
    await page.locator(".main-content [aria-label=Message]").first().innerText(),
    suggestion,
  );
  await idle();
  assert.equal(model.requests.length, 1, "Tab must not send");
  ({ page } = await relaunch());
  page.setDefaultTimeout(7500);
  assert.equal(await preference(), "true");
  check = await settings();
  assert.equal(await check.isChecked(), true);
  await check.uncheck();
  assert.equal(await preference(), "false");
  await shot("05-disabled");
  ({ page } = await relaunch());
  page.setDefaultTimeout(7500);
  assert.equal(await preference(), "false");
  if (await page.locator(".settings-sidebar").first().isVisible()) await leave();
  await select(cases[1]);
  await idle();
  assert.equal(model.requests.length, 1);
  console.log(
    "Opt-in and opt-out survived separate restarts. One expected prediction reached loopback. Tab filled only the draft.",
  );
}
