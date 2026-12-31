// Exercise the built desktop with local, synthetic data and a disposable profile.
// Run npm run build:electron and npm run build:react first.
// COWORK_QA_EXTENDED=1 node scripts/qa/desktop-journey-smoke.mjs warm light returning
// COWORK_QA_FINISHED_WORK=1 node scripts/qa/desktop-journey-smoke.mjs warm light empty
// Set COWORK_QA_DESKTOP_ARCHIVE to a local test build of app.asar to check packaged file access.
// Set COWORK_QA_SCREENSHOTS to keep captures. "edges" adds long names and another folder.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { launchCoworkDesktop, closeDisposableDesktop } from "./electron-launch.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const [visualTheme = "warm", themeMode = "light", scenario = "returning", density = "focused"] =
  process.argv.slice(2);
assert(["warm", "calm", "terminal"].includes(visualTheme));
assert(["light", "dark"].includes(themeMode));
assert(["returning", "empty", "edges"].includes(scenario));
assert(["focused", "full"].includes(density));
const base = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-journey-"));
const home = path.join(base, "home");
const profile = path.join(base, "profile");
for (const dir of [home, profile]) fs.mkdirSync(dir, { mode: 0o700 });
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: base,
  SystemRoot: process.env.SystemRoot || "",
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_DISABLE_UPDATE_CHECK: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_STARTUP_QUIET: "1",
  COWORK_TEST_HIDE_MAIN_WINDOW: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
};
Object.assign(process.env, env);
delete process.env.COWORK_PROFILE;
delete process.env.COWORK_PROFILE_ID;
const screenshotDir = process.env.COWORK_QA_SCREENSHOTS;
const prefix = [visualTheme, themeMode, scenario, ...(density === "full" ? ["full"] : [])].join(
  "-",
);
const extended = process.env.COWORK_QA_EXTENDED === "1";
const examples = process.env.COWORK_QA_FINISHED_WORK === "1";
if (examples) assert.equal(scenario, "empty", "Check examples against an empty profile");
const revisedHome = visualTheme !== "terminal";
async function capture(page, name) {
  if (!screenshotDir) return;
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  fs.mkdirSync(screenshotDir, { recursive: true });
  // Playwright clips screenshots of zoomed Electron windows to CSS viewport dimensions.
  if (name.endsWith("-narrow")) {
    const bytes = await app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes("/renderer/index.html"),
      );
      return (await main.webContents.capturePage()).toPNG();
    });
    fs.writeFileSync(path.join(screenshotDir, prefix + "-" + name + ".png"), bytes);
    return;
  }
  await page.screenshot({
    path: path.join(screenshotDir, prefix + "-" + name + ".png"),
    animations: "disabled",
    scale: "css",
  });
}
const compiled = path.join(root, "dist/electron/electron");
const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
const { WorkspaceStore, TaskStore, TaskEventRepository, ArtifactStore } = require(
  path.join(compiled, "database/repositories.js"),
);
const { SecureSettingsRepository } = require(
  path.join(compiled, "database/SecureSettingsRepository.js"),
);
const reportTitle = "Spring collection sales";
const pauseTitle = "Draft the supplier update";
const longTitle =
  "Prepare the December purchasing review for the spring collection across every studio and reconcile the stock forecast with the supplier agreements";
const files = {
  "April sales.csv":
    "Collection,March,April,Change\nLinen,12860,16620,3760\nCeramics,9340,9510,170\nGlass,6820,6080,-740\nTotal,29020,32210,3190\n",
  "March/Notes.md": "# March\n\nCheck the new linen range.\n",
  "April/Notes.md": "# April\n\nLinen drove growth in April.\n",
  "Summary.md": "# Spring collection\n\nLinen led sales in April.\n",
  "Next steps.txt": "Confirm the May linen order with the supplier.\n",
};
function seed() {
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      visualTheme,
      themeMode,
      uiDensity: density,
      autoOpenTurnOutput: false,
    });
    if (scenario === "empty") return {};
    const workspaces = new WorkspaceStore(db);
    const tasks = new TaskStore(db);
    const events = new TaskEventRepository(db);
    const artifacts = new ArtifactStore(db);
    const folder = path.join(base, "Maré Studio");
    fs.mkdirSync(folder);
    const workspace = workspaces.create("Maré Studio", folder, {
      read: true,
      write: true,
      delete: false,
      shell: false,
      network: false,
    });
    function makeTask(
      title,
      prompt,
      minutes,
      content,
      outputs = {},
      paused = false,
      workspaceId = workspace.id,
    ) {
      const task = tasks.create({
        workspaceId,
        title,
        prompt,
        status: "executing",
        source: "local",
      });
      let t = Date.now() - minutes * 60000;
      let seq = 0;
      const event = (type, payload) =>
        events.create({
          taskId: task.id,
          type,
          seq: ++seq,
          timestamp: ++t,
          payload: { taskRunId: task.runId, ...payload },
        });
      event("user_message", { message: prompt });
      for (const [name, body] of Object.entries(outputs)) {
        const target = path.join(folder, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, body);
        artifacts.create({
          taskId: task.id,
          path: target,
          mimeType: name.endsWith(".csv") ? "text/csv" : "text/plain",
          sha256: createHash("sha256").update(body).digest("hex"),
          size: Buffer.byteLength(body),
          createdAt: t,
        });
        event("file_created", { path: name });
      }
      if (scenario === "edges" && title === reportTitle) {
        for (const id of ["one", "two"]) {
          event("command_output", {
            type: "start",
            commandId: id,
            command: "echo " + id,
            description: "Review " + id,
            output: "$ echo " + id + "\n",
          });
          event("command_output", { type: "end", commandId: id, exitCode: 0 });
        }
      }
      event("assistant_message", { message: content });
      if (!paused) event("task_completed", { result: content });
      tasks.transition(
        task,
        paused
          ? { status: "paused" }
          : { status: "completed", terminalStatus: "ok", completedAt: t, resultSummary: content },
      );
      db.prepare("UPDATE tasks SET updated_at=?,created_at=? WHERE id=?").run(
        t,
        t - 30000,
        task.id,
      );
      return task.id;
    }
    makeTask(
      "Studio opening checklist",
      "What is left before opening?",
      3230,
      "Confirm the insurance certificate and collect the spare keys.",
    );
    makeTask(
      "Research local makers",
      "Find workshops in Porto",
      1560,
      "I shortlisted three workshops.",
    );
    makeTask(
      "Autumn stock forecast",
      "Summarize the stock forecast",
      135,
      "The current order covers September.",
    );
    const paused = makeTask(
      pauseTitle,
      "Prepare a reorder request for May.",
      42,
      "I have the sizes and proposed quantities. I paused before preparing the final draft.",
      {},
      true,
    );
    const report = makeTask(
      reportTitle,
      "Compare March and April sales. Save a spreadsheet and a short brief for the team.",
      12,
      "Sales rose **11% in April**, from €29,020 to €32,210. Linen accounted for all of the growth and covered a decline in glass.\n\n| Collection | March | April | Change |\n|:--|--:|--:|--:|\n| Linen | €12,860 | €16,620 | +€3,760 |\n| Ceramics | €9,340 | €9,510 | +€170 |\n| Glass | €6,820 | €6,080 | −€740 |\n\nI’d increase the May linen order and keep the glass order flat. The figures are in `April sales.csv`." +
        (scenario === "edges"
          ? "\n\nSources: [April post](https://x.com/example/status/123), [Sales report](https://example.org/report)"
          : ""),
      files,
    );
    let another;
    if (scenario === "edges") {
      const otherFolder = path.join(base, "Field notes");
      fs.mkdirSync(otherFolder);
      const other = workspaces.create("Field notes", otherFolder, {
        read: true,
        write: true,
        delete: false,
        shell: false,
        network: false,
      });
      another = makeTask(
        longTitle,
        "Prepare the purchasing review",
        9,
        "Review the delivery dates before confirming the totals.",
        {},
        false,
        other.id,
      );
    }
    return { report, paused, folder, another };
  } finally {
    manager.close();
  }
}
const ids = seed();
let app, page;
async function resize(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("/renderer/index.html"),
      );
      win.setContentSize(size.width, size.height);
    },
    { width, height },
  );
  await page.waitForFunction(
    ([width, height]) => window.innerWidth === width && window.innerHeight === height,
    [width, height],
  );
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

async function press(locator, key = "Enter") {
  await locator.waitFor();
  await locator.focus();
  await page.keyboard.press(key);
}

async function modifyFile(id, target) {
  await app.evaluate(
    ({ BrowserWindow }, input) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("/renderer/index.html"),
      );
      const now = Date.now();
      win.webContents.send("task:event", {
        id: input.id,
        eventId: input.id,
        ts: now,
        timestamp: now,
        schemaVersion: 2,
        taskId: input.taskId,
        type: "file_modified",
        payload: { path: input.target },
      });
    },
    { id, taskId: ids.report, target },
  );
}

async function verifyEntryPoints() {
  await press(page.locator(".title-bar-search"));
  await page.locator(".command-menu").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".command-menu").waitFor({ state: "hidden" });
  const notice = page.locator(".sidebar-notice-toggle");
  if (await notice.isVisible()) {
    assert.equal(await notice.getAttribute("aria-expanded"), "false");
    await press(notice, "Space");
    await page.locator(".sidebar-notice-card").first().waitFor();
    await press(notice);
    await page.locator(".sidebar-notice-card").first().waitFor({ state: "hidden" });
  }
  if (revisedHome) {
    await press(page.getByRole("button", { name: "Browse examples" }));
    await page.locator(".use-cases-dialog").waitFor();
    await page.locator(".use-cases-close").click();
    if (!ids.report) {
      await press(page.locator(".work-home-starter").first());
      await page.locator(".welcome-input").filter({ hasText: "Compare the periods" }).waitFor();
      assert.equal(await page.locator("[data-task-id]").count(), 0);
      assert(
        await page.locator(".welcome-input").evaluate((el) => el.contains(document.activeElement)),
      );
      await capture(page, "draft");
      // Reopening the gallery through What's new must not silently replace the draft.
      await page.evaluate(() => {
        window.__replaceDraft = [];
        window.confirm = (question) => {
          window.__replaceDraft.push(question);
          return false;
        };
        window.dispatchEvent(new Event("cowork:open-use-cases", { cancelable: true }));
      });
      await press(page.getByRole("tab", { name: "Tasks", exact: true }));
      await press(page.locator(".use-cases-card").first());
      await page.waitForFunction(() => window.__replaceDraft.length === 1);
      await page.locator(".welcome-input").filter({ hasText: "Compare the periods" }).waitFor();
      assert.equal(await page.locator("[data-task-id]").count(), 0);
    }
  }
}

async function verifyEditProtection() {
  const cell = page.locator(".spreadsheet-viewer-formula-input");
  await page.evaluate(() => {
    window.__journeyConfirmations = [];
    window.confirm = (message) => {
      window.__journeyConfirmations.push(message);
      return false;
    };
  });
  const absolute = path.join(ids.folder, "April sales.csv");
  // A clean file follows a task write in the same workspace.
  fs.writeFileSync(absolute, files["April sales.csv"].replace("Collection,", "Category,"));
  await modifyFile("new-headings", absolute);
  await page.waitForFunction(
    () => document.querySelector(".spreadsheet-viewer-formula-input")?.value === "Category",
  );
  await cell.fill("Local draft");
  await modifyFile("another-folder", "Archive/April sales.csv");
  await delay(250);
  assert.equal(await page.locator(".artifact-refresh-notice").count(), 0);
  assert.equal(await cell.inputValue(), "Local draft");
  fs.writeFileSync(absolute, files["April sales.csv"]);
  await modifyFile("amended", absolute);
  await page.locator(".artifact-refresh-notice").waitFor();
  assert.equal(await cell.inputValue(), "Local draft");
  await capture(page, "edit");
  await page.locator(".artifact-refresh-notice button").click();
  await page.locator(".turn-outputs-file").filter({ hasText: "March/Notes.md" }).first().click();
  await page
    .locator('[data-task-id="' + ids.paused + '"]')
    .first()
    .click();
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  await page.locator('button.sidebar-rail-btn[aria-label^="Settings"]').click();
  await page.locator('button.title-bar-history-btn[aria-label="Back"]').click();
  await page.waitForFunction(() => window.__journeyConfirmations.length >= 6);
  assert.equal(await cell.inputValue(), "Local draft");
  assert.equal(fs.readFileSync(absolute, "utf8"), files["April sales.csv"]);
  await page.evaluate(() => {
    window.confirm = () => true;
  });
  await page.locator(".artifact-refresh-notice button").click();
  await page.waitForFunction(
    () => document.querySelector(".spreadsheet-viewer-formula-input")?.value === "Collection",
  );
  await page.locator(".artifact-refresh-notice").waitFor({ state: "hidden" });
}

async function verifyProjectDraft() {
  const taskDraft = "Double-check the inventory before I send the figures.";
  await page.locator(".input-field.input-textarea").fill(taskDraft);
  await page.getByRole("button", { name: "Organize projects" }).click();
  await page.locator('[data-menu-option="add-all"]').click();
  const startInProject = async (name) => {
    if (visualTheme === "calm") {
      await press(page.getByRole("button", { name: "Project actions for " + name }));
      await press(page.getByRole("menuitem", { name: "New session", exact: true }));
    } else {
      await press(page.getByRole("button", { name: "New session in " + name }));
    }
  };
  await startInProject("Maré Studio");
  await page.locator(".welcome-view").waitFor();
  await page.locator(".welcome-view").getByText("Maré Studio", { exact: true }).first().waitFor();
  await page.waitForFunction(() => document.activeElement?.matches(".welcome-input"));
  assert.equal(
    await page
      .locator(".welcome-input")
      .innerText()
      .then((s) => s.trim()),
    "",
  );
  await capture(page, "project");
  if (ids.another) {
    const filter = page.locator('input[aria-label="Search sessions"]');
    await filter.fill("purchasing review");
    const matching = page.locator('[data-task-id="' + ids.another + '"]').first();
    await matching.waitFor();
    await page
      .locator('[data-task-id="' + ids.report + '"]')
      .first()
      .waitFor({ state: "hidden" });
    await matching.click();
    await page.locator(".main-header-title").filter({ hasText: longTitle }).waitFor();
    await filter.fill("");
    await startInProject("Field notes");
    await page.locator(".welcome-view").getByText("Field notes", { exact: true }).first().waitFor();
    const otherDraft = "Draft a short note for the field team.";
    await page.locator(".welcome-input").fill(otherDraft);
    await startInProject("Maré Studio");
    await page.locator(".welcome-view").getByText("Maré Studio", { exact: true }).first().waitFor();
    await page.waitForFunction(
      () => !document.querySelector(".welcome-input")?.textContent?.trim(),
    );
    await startInProject("Field notes");
    await page.locator(".welcome-input").filter({ hasText: otherDraft }).waitFor();
  }
  // The inactive project is collapsed. Reopen its session directly from Home.
  if (revisedHome) await press(page.locator(".work-home-row").filter({ hasText: reportTitle }));
  else
    await page
      .locator('[data-task-id="' + ids.report + '"]')
      .first()
      .click();
  await page.locator(".input-field.input-textarea").filter({ hasText: taskDraft }).waitFor();
  if (visualTheme === "warm") {
    // Focus the waiting session as soon as Home mounts, before its deferred autofocus.
    await page.evaluate((title) => {
      const observer = new MutationObserver(() => {
        const waiting = [...document.querySelectorAll(".work-home-row")].find((row) =>
          row.textContent?.includes(title),
        );
        if (!waiting) return;
        observer.disconnect();
        waiting.focus();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, pauseTitle);
  }
  await startInProject("Maré Studio");
  await page.locator(".welcome-view").getByText("Maré Studio", { exact: true }).first().waitFor();
  if (visualTheme === "warm") {
    const waiting = page.locator(".work-home-row").filter({ hasText: pauseTitle });
    const retainedFocus = await waiting.evaluate(async (row) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return document.activeElement === row;
    });
    assert(retainedFocus, "Home should keep focus on the session chosen by the user");
  }
}

async function verifyTextPreviews() {
  // The same bytes must survive both extension-based and sniffed previews.
  const samples = [
    ["LICENSE", "İstanbul", "utf16le"],
    ["notes.txt", "İstanbul", "utf16le"],
    ["notes.md", "# Café", "latin1"],
    ["items.csv", "Name,Count\nCafé,2\n", "latin1"],
    ["summary.uncommon", "中文", "utf8"],
    ["raw.unknown", null, null],
  ];
  const folder = fs.mkdtempSync(path.join(ids.folder, "preview-"));
  try {
    for (const [name, text, encoding] of samples) {
      const bytes = text === null
        ? Buffer.from([0, 1, 2, 3])
        : Buffer.from(encoding === "utf16le" ? "\ufeff" + text : text, encoding);
      fs.writeFileSync(path.join(folder, name), bytes);
      const result = await page.evaluate(
        ({ file, workspace }) => window.electronAPI.readFileForViewer(file, workspace),
        { file: path.join(folder, name), workspace: ids.folder },
      );
      if (text === null) assert.equal(result.fileType, "unsupported");
      else assert.equal(result.data?.content, text, name);
    }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

async function verifyFileIdentity() {
  // Neither opening a deleted file nor saving it can substitute a file with the same name.
  const rootNote = path.join(ids.folder, "Notes.md");
  const nestedNote = path.join(ids.folder, "April", "Notes.md");
  fs.writeFileSync(rootNote, "Keep this file");
  fs.renameSync(nestedNote, nestedNote + ".old");
  const fallbackSheet = path.join(ids.folder, "Backup.csv");
  const otherSheet = "Category,Count\nBooks,10\n";
  fs.writeFileSync(fallbackSheet, otherSheet);
  const result = await page.evaluate(
    async ({ folder, nestedNote }) => {
      const api = window.electronAPI;
      const relative = await api.readFileForViewer("April/Notes.md", folder);
      const absolute = await api.readFileForViewer(nestedNote, folder);
      const other = await api.readFileForViewer("March/Notes.md", folder);
      const sheet = await api.readFileForViewer("Backup.csv", folder);
      const save = await api.updateSpreadsheetFile({
        filePath: "March/Backup.csv",
        workspacePath: folder,
        preview: sheet.data.spreadsheetPreview,
      });
      return [relative.success, absolute.success, other.success, save.success];
    },
    { folder: ids.folder, nestedNote },
  );
  assert.deepEqual(result, [false, false, true, false]);
  assert.equal(fs.readFileSync(rootNote, "utf8"), "Keep this file");
  assert.equal(fs.readFileSync(fallbackSheet, "utf8"), otherSheet);
}
try {
  const start = Date.now();
  console.log("Launching", prefix);
  app = await launchCoworkDesktop(_electron, {
    root: process.env.COWORK_QA_DESKTOP_ARCHIVE ? path.resolve(process.env.COWORK_QA_DESKTOP_ARCHIVE) : root,
    cwd: root,
    env,
    timeout: 90000,
    args: [
      "--user-data-dir=" + profile,
      "--no-import-env-settings",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
  });
  const end = Date.now() + 45000;
  while (!page && Date.now() < end) {
    page = app.windows().find((w) => w.url().includes("/renderer/index.html"));
    if (!page) await delay(100);
  }
  assert(page, "Desktop did not load");
  console.log("Window ready after", Date.now() - start, "ms");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  if (extended) await page.emulateMedia({ reducedMotion: "reduce" });
  await resize(1400, 880);
  await page.locator(".welcome-view").waitFor();
  const recentWork = page.locator(".work-home-toggle");
  if (ids.report && revisedHome) await recentWork.waitFor();
  if (!ids.report && revisedHome) await page.locator(".work-home-starter").first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await capture(page, "home");
  // Recent work starts folded and stays open once asked for, also in the next window.
  if (ids.report && revisedHome) {
    assert.equal(await recentWork.getAttribute("aria-expanded"), "false");
    await press(recentWork);
    await page.locator(".work-home-row").filter({ hasText: reportTitle }).waitFor();
  }
  if (scenario === "edges") await verifyTextPreviews();
  if (scenario === "edges" && visualTheme === "calm") {
    const folderMenu = page.locator(".workspace-dropdown");
    const trigger = page.locator(".launch-folder .launch-menu-button");
    await trigger.click();
    await folderMenu.waitFor();
    await page.keyboard.press("ArrowDown");
    await folderMenu.locator(".workspace-dropdown-item:focus").waitFor();
    await page.keyboard.press("Escape");
    await folderMenu.waitFor({ state: "hidden" });
    assert(await trigger.evaluate((el) => document.activeElement === el));

    const input = page.locator(".prompt-composer-input").first();
    await input.click();
    await page.keyboard.insertText("Before ");
    await input.evaluate((el) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "https://x.com/example/status/123");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    });
    await page.keyboard.insertText("after");
    await input.locator(".composer-link-label").waitFor();
    const favicon = input.locator(".composer-link-favicon");
    await favicon.dispatchEvent("error");
    assert(await favicon.isHidden());
    const offset = await input.evaluate((el) => {
      const top = (node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().top;
      };
      return Math.abs(top(el.firstChild) - top(el.querySelector(".composer-link-label")));
    });
    assert(offset < 1, `Pasted link differs by ${offset}px`);
    await capture(page, "composer");
    const copied = await input.evaluate((el) => {
      window.getSelection().selectAllChildren(el);
      const clipboardData = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
      return clipboardData.getData("text/plain");
    });
    assert.equal(copied, "Before [x.com/example/status](https://x.com/example/status/123) after");
    await page.keyboard.press("Backspace");
  }
  if (examples) {
    const { verifyFinishedWork } = await import("./finished-work-smoke.mjs");
    await verifyFinishedWork({ app, page, base, capture, resize, press, revisedHome });
  } else if (extended) {
    await resize(1200, 800);
    await capture(page, "home-compact");
    if (revisedHome) {
      const actions = await page
        .locator(".welcome-input-footer button:visible")
        .evaluateAll((buttons) =>
          buttons.map((button) => {
            const box = button.getBoundingClientRect();
            return {
              label: button.getAttribute("aria-label") || button.title,
              reachable:
                box.width > 0 &&
                box.left >= 0 &&
                box.right <= innerWidth &&
                box.top >= 0 &&
                box.bottom <= innerHeight &&
                button.contains(
                  document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
                ),
            };
          }),
        );
      // This disposable profile has no provider. Neither control should imply
      // that a model is connected or a draft can be sent yet.
      assert.equal(actions.filter((action) => action.label === "Connect AI").length, 1);
      assert.equal(actions.filter((action) => action.label === "Connect AI to send").length, 1);
      assert.deepEqual(
        actions.filter((action) => !action.reachable),
        [],
      );
    }
    if (ids.another && revisedHome) {
      const longRow = page.locator(".work-home-row").filter({ hasText: longTitle });
      assert(await longRow.evaluate((row) => row.scrollWidth <= row.clientWidth + 1));
      assert(
        await longRow
          .locator(".work-home-title")
          .evaluate((title) => title.scrollWidth > title.clientWidth),
      );
    }
    const box = await page.locator(".welcome-input").boundingBox();
    assert(box && box.y > 0 && box.y + box.height < 720);
    await verifyEntryPoints();
    await resize(1400, 880);
  }
  if (ids.report) {
    const select = async (id) =>
      page
        .locator('[data-task-id="' + id + '"]')
        .first()
        .click();
    if (revisedHome) await press(page.locator(".work-home-row").filter({ hasText: reportTitle }));
    else await select(ids.report);
    const outputs = page.locator(".turn-outputs-file");
    const disclosure = page.locator(".turn-outputs-more");
    await outputs.first().waitFor();
    const filesHeading = page.locator(".right-panel .cli-section-header").filter({ hasText: /Files/i }).first();
    await filesHeading.waitFor();
    if ((await filesHeading.getAttribute("aria-expanded")) === "false") await press(filesHeading);
    await page.locator(".cli-file-name").first().waitFor();
    await delay(300);
    assert.deepEqual(await outputs.allTextContents(), [
      "April sales.csv",
      "March/Notes.md",
      "April/Notes.md",
    ]);
    assert.equal(await page.locator("button.cli-file-name").count(), 5);
    if (scenario === "edges") {
      const label = page.locator(".markdown-content .x-social-link-label").filter({ hasText: "April post" }).first();
      await label.waitFor();
      const offset = await label.evaluate((element) => {
        const report = element.closest("p").querySelector('a[href*="example.org/report"]');
        const textTop = (link) => {
          const range = document.createRange();
          range.selectNodeContents(link);
          return range.getBoundingClientRect().top;
        };
        return Math.abs(textTop(element) - textTop(report));
      });
      assert(offset < 1, `Inline source labels differ by ${offset}px`);

      if (density === "focused") {
        const turn = page.locator(".turn-header-toggle").first();
        await turn.click();
        const steps = page.locator(".step-run-line");
        assert.match(await steps.innerText(), /ran 2 commands/i);
        await steps.click();
        assert.equal(await steps.getAttribute("aria-expanded"), "true");
        await page.getByText("Review one", { exact: true }).first().waitFor();
        await page.getByText("Review two", { exact: true }).first().waitFor();
        await steps.click();
        assert.equal(await steps.getAttribute("aria-expanded"), "false");
        await turn.click();
      }

      const menu = page.getByRole("menu", { name: "Link actions" });
      const quote = page.locator(".selection-reply-popover");
      const report = page.getByRole("link", { name: "Sales report", exact: true }).first();
      await report.click({ button: "right" });
      await menu.getByText("Open in external browser").waitFor();
      await menu.getByText("Copy link").waitFor();
      await capture(page, "link-menu");
      assert.equal(await quote.count(), 0);
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      // Exercise the nested X label without touching the user's clipboard.
      await label.click({ button: "right" });
      await menu.waitFor();
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (url) => { window.copiedLink = url; } },
        });
      });
      const choose = async (name) => {
        await report.click({ button: "right" });
        await menu.getByText(name, { exact: true }).click();
        await menu.waitFor({ state: "hidden" });
      };
      try {
        await menu.getByText("Copy link").click();
        assert.equal(await page.evaluate(() => window.copiedLink), "https://x.com/example/status/123");
        await choose("Copy message");
        const plain = await page.evaluate(() => window.copiedLink);
        assert(plain.includes("The figures are in April sales.csv."), plain);
        assert(plain.includes("Sources: April post, Sales report"), plain);
        assert.match(plain, /Sales rose 11% in April/);
        assert.match(plain, /Sales report/);
        assert(!plain.includes("**"));
        await choose("Copy message as Markdown");
        const markdown = await page.evaluate(() => window.copiedLink);
        assert(markdown.includes("**11% in April**"));
        assert(markdown.includes("[Sales report](https://example.org/report)"));
      } finally {
        await page.evaluate(() => {
          delete navigator.clipboard;
          delete window.copiedLink;
        });
      }
      await menu.waitFor({ state: "hidden" });
      assert.equal(await quote.count(), 0);
      await choose("Pin as a chapter");
      await choose("Unpin chapter");
      await choose("Attach message as context");
      await page.locator(".composer-quoted-assistant").filter({ hasText: "Sales rose" }).waitFor();
      await page.getByRole("button", { name: "Remove quoted message" }).click();
      const selectPassage = async () => {
        await report.evaluate((passage) => {
          window.getSelection().selectAllChildren(passage);
          passage.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
        });
        await quote.waitFor();
      };
      await selectPassage();
      assert.deepEqual(await quote.locator("button").allTextContents(), ["Ask in side chat", "Quote"]);
      assert.equal(await quote.locator("textarea").count(), 0);
      await capture(page, "selection-actions");
      await page.keyboard.press("Escape");
      await quote.waitFor({ state: "hidden" });
      await selectPassage();
      await quote.getByText("Quote", { exact: true }).click();
      const reply = quote.locator("textarea");
      await reply.waitFor();
      assert.equal(await quote.locator("blockquote").innerText(), "Sales report");
      assert(await reply.evaluate((input) => input === document.activeElement));
      assert.equal(await quote.locator("button").count(), 1);
      const send = quote.getByRole("button", { name: "Send reply" });
      assert(await send.isDisabled());
      await reply.fill("Could you explain this?");
      assert(await send.isEnabled());
      await capture(page, "selection-reply");
      await reply.dispatchEvent("contextmenu", { button: 2 });
      assert.equal(await reply.inputValue(), "Could you explain this?");
      await page.keyboard.press("Escape");
      await quote.waitFor({ state: "hidden" });
      await selectPassage();
      await quote.getByText("Ask in side chat").click();
      const sideInput = page.getByRole("textbox", { name: "Ask a side question" });
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Ask a side question");
      assert.equal(await sideInput.inputValue(), "> Sales report\n\n");
      await sideInput.fill("Keep my question");
      await selectPassage();
      await quote.getByText("Ask in side chat").click();
      await page.waitForFunction(() => document.activeElement?.value?.includes("Keep my question") && document.activeElement.value.startsWith("> "));
      assert.equal(await sideInput.inputValue(), "> Sales report\n\nKeep my question");
      await page.getByRole("button", { name: "Close side conversation" }).click();
    }
    await capture(page, "result");
    await press(disclosure);
    assert.equal(await outputs.count(), 5);
    assert.equal(await disclosure.getAttribute("aria-expanded"), "true");
    if (extended) await capture(page, "outputs");
    await press(disclosure, "Space");
    assert.equal(await outputs.count(), 3);
    const answer = page
      .locator(".chat-bubble-content .clickable-file-path")
      .filter({ hasText: "April sales.csv" })
      .first();
    await answer.click();
    await page
      .locator(".spreadsheet-viewer-grid")
      .getByText("16620", { exact: true })
      .first()
      .waitFor();
    await page.locator(".right-panel").first().waitFor({ state: "hidden" });
    await delay(350);
    const divider = page.getByRole("separator", { name: "Resize workbench sidebar" });
    const atWidth = (value) => divider.and(page.locator(`[aria-valuenow="${value}"]`));
    const width = Number(await divider.getAttribute("aria-valuenow"));
    assert(width >= 570, "sheet should have reading room at 1400px");
    await capture(page, "workbench");
    if (extended) {
      await resize(1200, 800);
      await delay(350);
      await capture(page, "workbench-compact");
      const small = Number(await divider.getAttribute("aria-valuenow"));
      assert(small < width && small >= 420, "sheet should fit 1200px");
      if (scenario === "edges") {
        await resize(1780, 950);
        await page.locator(".right-panel").first().waitFor();
        await capture(page, "wide");
      }
      await resize(1400, 880);
      await page.locator(".right-panel").first().waitFor({ state: "hidden" });
      // The task panel can disappear while the left sidebar is still changing width.
      // Check that automatic sizing recovered before making a persistent adjustment.
      await atWidth(width).waitFor();
      await press(divider, "ArrowRight");
      await atWidth(width - 32).waitFor();
      await verifyEditProtection();
    }
    await page.locator(".spreadsheet-viewer-close").click();
    await page.locator(".right-panel").first().waitFor();
    if (extended) {
      await press(page.locator("button.cli-file-name").filter({ hasText: /^April sales\.csv$/ }));
      await page.locator(".spreadsheet-viewer-grid").first().waitFor();
      await atWidth(width - 32).waitFor();
      await page.locator(".spreadsheet-viewer-close").click();
      await verifyProjectDraft();
      // Project draft checks finish on Home. The fork action belongs to the report.
      if (scenario === "edges") {
        if (revisedHome) await press(page.locator(".work-home-row").filter({ hasText: reportTitle }));
        else await select(ids.report);
      }
    }
    if (scenario === "edges") {
      const link = page.getByRole("link", { name: "Sales report", exact: true }).first();
      const eventId = await link.evaluate((node) => node.closest("[data-reply-event-id]").dataset.replyEventId);
      assert(eventId);
      await link.click({ button: "right" });
      await page.getByRole("menuitem", { name: /Fork from here/ }).click();
      await page.locator(".main-header-title").filter({ hasText: reportTitle + " (fork)" }).waitFor();
      const tasks = await page.evaluate(() => window.electronAPI.listTasks());
      assert(tasks.some((task) => task.id === ids.report));
      assert(tasks.some((task) => task.branchFromTaskId === ids.report && task.branchFromEventId === eventId));
    }
    if (revisedHome && visualTheme === "warm") {
      if (!extended || scenario === "edges")
        await page.getByRole("button", { name: "New session", exact: true }).first().click();
      await press(page.locator(".work-home-row").filter({ hasText: pauseTitle }));
    } else await select(ids.paused);
    await page.locator(".main-header-title").filter({ hasText: pauseTitle }).waitFor();
    await page.locator(".task-status-strip-stop").waitFor();
    assert.equal(await page.locator(".task-status-banner-paused").count(), 0);
    assert.equal(await page.locator(".task-status-strip-primary").innerText(), "Paused");
    await delay(300);
    await capture(page, "paused");
    if (extended) await verifyFileIdentity();
  }
  assert.deepEqual(errors, []);
  console.log("PASS", prefix);
} catch (error) {
  if (page) await capture(page, "failure").catch(() => {});
  throw error;
} finally {
  if (app) await closeDisposableDesktop(app);
  fs.rmSync(base, { recursive: true, force: true });
}
