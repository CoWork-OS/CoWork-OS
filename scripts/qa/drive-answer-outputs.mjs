/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-answer-outputs.mjs --sessions=0 --theme=warm --mode=light --size=1200x820 --shots=output/playwright/answer-files
 * Two synthetic completed sessions and eight disposable files. Never send or open external apps.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, TaskEventRepository } = req("./dist/electron/electron/database/repositories.js");

export default async function ({ relaunch, seeded, profile, model, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const workspace = seeded.workspace;
  assert.equal(workspace.path, path.join(profile, "workspace"));
  assert.equal(seeded.tasks.length, 0);
  const names = [
    "export.mjs",
    "customer.csv",
    "May/Notes.md",
    "June/Notes.md",
    "audit.log",
    "readme.txt",
    "sample.tsv",
    "checks.mjs",
  ];
  const ids = [];
  const { app, page } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const tasks = new TaskStore(db);
        const events = new TaskEventRepository(db);
        for (const name of names) {
          const full = path.join(workspace.path, name);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(
            full,
            name === "customer.csv"
              ? "id,amount\nA,123\nB,234\n"
              : "// Sample export for " + name + "\n",
          );
        }
        for (const long of [false, true]) {
          const task = tasks.create({
            workspaceId: workspace.id,
            title: long ? "Check monthly exports" : "Keep the first row per order",
            prompt: "Keep the first row per order. Check the export before delivery.",
            status: "executing",
            source: "local",
          });
          ids.push(task.id);
          const t = Date.now() - 200000;
          const summary = long
            ? Array.from(
                { length: 22 },
                (_, i) =>
                  i +
                  1 +
                  ". The monthly export preserves original order and includes only the first entry for each order.",
              ).join("\n")
            : "Removed duplicate orders and kept the first row in its original position. Both checks passed.";
          const records = [
            ["step_completed", { message: "Collected duplicate IDs" }],
            ...names.slice(0, long ? 8 : 2).map((name) => ["file_modified", { path: name }]),
            ["verification_passed", { message: "Order and uniqueness match the input." }],
            ["task_completed", { resultSummary: summary }],
          ];
          records.forEach(([type, payload], i) =>
            events.create({
              taskId: task.id,
              type,
              seq: i + 1,
              timestamp: t + i,
              payload: { taskRunId: task.runId, ...payload },
            }),
          );
          assert.ok(
            tasks.transition(task, {
              status: "completed",
              terminalStatus: "ok",
              completedAt: t + 100,
              resultSummary: summary,
            }),
          );
        }
      } finally {
        manager.close();
      }
    },
  });
  page.setDefaultTimeout(6000);
  const press = async (button, key = "Enter") => {
    await button.focus();
    await page.keyboard.press(key);
  };
  const focus = async (button) => {
    await button.waitFor();
    await page
      .waitForFunction((el) => document.activeElement === el, await button.elementHandle(), {
        timeout: 2000,
      })
      .catch(async () =>
        assert.fail(
          button +
            " not focused, got " +
            (await page.evaluate(() => document.activeElement.outerHTML.slice(0, 200))),
        ),
      );
  };
  const button = (within, name) => within.getByRole("button", { name, exact: true });
  const zoom = async (value) => {
    await app.evaluate(
      ({ BrowserWindow }, factor) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes("/renderer/index.html"))
          .webContents.setZoomFactor(factor),
      value,
    );
    await page.waitForFunction((factor) => Math.abs(window.innerWidth * factor - 1200) < 4, value);
  };
  const row = page.getByRole("group", { name: "Files from this turn" });
  const chip = row.locator(".turn-outputs-file").first();
  const panel = page.locator(".right-panel").first();
  const filesHeader = panel.locator(".cli-section-header").filter({ hasText: /Files/i }).first();
  const actions = page.locator(".chat-message.assistant-message .message-actions").last();
  const more = button(actions, "More answer actions");
  const input = page
    .locator(".main-content")
    .getByRole("textbox", { name: "Message", exact: true });
  const checkFit = async (control) => {
    const box = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        overflow: el.scrollWidth - el.clientWidth,
        left: r.left,
        right: r.right,
        width: innerWidth,
      };
    });
    assert.ok(
      box.overflow <= 2 && box.left >= -1 && box.right <= box.width + 1,
      control + " " + JSON.stringify(box),
    );
  };
  const checkMenu = async (menu) => {
    await checkFit(menu);
    const covered = await menu.evaluate((root) =>
      Array.from(root.querySelectorAll('[role="menuitem"]'))
        .filter((item) => {
          const r = item.getBoundingClientRect();
          return !item.contains(
            document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
          );
        })
        .map((item) => item.textContent),
    );
    assert.deepEqual(covered, [], "Clipped menu items in " + menu);
  };
  for (const [index, id] of ids.entries()) {
    if (index) await zoom(1);
    await page
      .locator('[data-task-id="' + id + '"] .cli-task-select-btn')
      .first()
      .click();
    await chip.waitFor();
    await more.waitFor();
    await filesHeader.waitFor();
    assert.equal(await filesHeader.getAttribute("aria-expanded"), "false");
    assert.equal(await panel.locator("button.cli-file-name").count(), 0);
    assert.equal(await page.locator(".task-status-strip-shell").count(), 1);
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator(".turn-outputs-file").count(), index ? 3 : 2);
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    assert.equal(await button(actions, "Reply").count(), 1);
    for (const name of ["Ask aside", "Select text"])
      assert.equal(await button(actions, name).count(), 0, name + " waits behind the menu");
    await shot(index ? "05-long" : "01-compact");
    await zoom(1.2);
    await input.press("ArrowUp");
    await focus(button(actions, "Reply"));
    await checkFit(actions);
    await checkFit(row);
    await shot(index ? "06-long-120" : "02-compact-120");
    await press(more);
    await page.keyboard.press("Tab");
    await focus(button(actions, "Ask aside"));
    await page.keyboard.press("Tab");
    await focus(button(actions, "Select text"));
    const opinion = actions.getByRole("button", { name: "Ask another model for a second opinion" });
    await opinion.locator("span").waitFor();
    await press(opinion);
    await page.getByRole("dialog", { name: "Second opinion" }).waitFor();
    await page.keyboard.press("Escape");
    await focus(opinion);
    await page.keyboard.press("Tab");
    const retry = button(actions, "Retry");
    await focus(retry);
    await checkFit(actions.getByRole("group", { name: "Answer actions" }));
    await page.keyboard.press("Enter");
    const retryMenu = page.getByRole("menu", { name: "Retry" });
    await retryMenu.waitFor();
    if (!index) await shot("02a-retry");
    await checkMenu(retryMenu);
    await page.keyboard.press("Tab");
    await focus(retryMenu.getByRole("menuitem").first());
    await page.keyboard.press("Escape");
    await focus(retry);
    await page.keyboard.press("Tab");
    await focus(button(actions, "Helpful"));
    await page.keyboard.press("Tab");
    const reject = button(actions, "Not helpful");
    await focus(reject);
    await page.keyboard.press("Enter");
    const reasons = actions.getByRole("menu");
    await reasons.waitFor();
    if (!index) await shot("02b-feedback");
    await checkMenu(reasons);
    await page.keyboard.press("Tab");
    await focus(reasons.getByRole("menuitem").first());
    await page.keyboard.press("Escape");
    await focus(reject);
    await page.keyboard.press("Escape");
    await focus(more);
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    if (index) {
      const expand = button(row, "+5 more");
      await press(expand);
      assert.equal(await row.locator(".turn-outputs-file").count(), 8);
      assert.match(await row.innerText(), /May\/Notes.md/);
      assert.match(await row.innerText(), /June\/Notes.md/);
      await checkFit(row);
      await shot("07-eight-files");
    }
    await press(chip, "Shift+F10");
    const menu = page.getByRole("menu", { name: "Actions for export.mjs" });
    await menu.waitFor();
    await page.keyboard.press("End");
    await focus(menu.getByRole("menuitem").last());
    await page.keyboard.press("Home");
    await focus(menu.getByRole("menuitem").first());
    await page.keyboard.press("Escape");
    await focus(chip);
    await press(button(row, "More file actions"));
    const all = button(row, "Session files");
    await press(all);
    const target = panel.locator(".cli-file-name").filter({ hasText: /^export.mjs$/ });
    await focus(target);
    assert.equal(await filesHeader.getAttribute("aria-expanded"), "true");
    assert.equal(await panel.locator("button.cli-file-name").count(), index ? 8 : 2);
    await shot(index ? "08-selected" : "03-selected");
    await page.keyboard.press("Enter");
    const modal = page.locator(".file-viewer-modal");
    await modal.waitFor();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await focus(target);
    await page.keyboard.press("Tab");
    const options = button(panel, "More actions for export.mjs");
    await focus(options);
    await page.keyboard.press("Enter");
    await menu.waitFor();
    await page.keyboard.press("Escape");
    await focus(options);
    await page.keyboard.press("Escape");
    await focus(all);
    await press(filesHeader);
    await panel.locator("button.cli-file-name").first().waitFor({ state: "detached" });
    await shot(index ? "09-long-return" : "04-return");
    console.log(
      "Passed " +
        (index ? "long eight-file" : "short two-file") +
        " result, keyboard controls, preview, scoped menu and focus return at 120%.",
    );
  }
  await page.waitForTimeout(1000);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("composer-predictions-enabled")),
    null,
  );
  assert.equal(
    model.requests.length,
    0,
    "Opening completed results with the default settings must not call a model",
  );
  console.log("The loopback model received zero requests while browsing both completed results.");
}
