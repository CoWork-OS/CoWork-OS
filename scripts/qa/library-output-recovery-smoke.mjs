// Library output recovery, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
//
// Two same-name outputs in different projects sit behind 201 newer outputs. The Library must open
// on what sessions made, find both by filename, tell them apart by project and session, reopen the
// right session, attach the chosen file to an unsent draft without losing its text, keep that draft
// after a relaunch, and explain a moved file while its session stays reachable.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { launchCoworkDesktop } from "./electron-launch.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-library-outputs-"));
const outputName = "quarterly-forecast.csv";
const movedName = "moved-summary.txt";
const draftText = "Compare this forecast with last quarter";
const archive = { name: "Archive A", task: "Quarterly launch source", body: "region,total\nnorth,120\n" };
const team = { name: "Team B", task: "Different report from team B", body: "region,total\nsouth,75\n" };
const movedTask = "Summary that was moved";
const newerOutputs = 201;
// Set COWORK_QA_SCREENSHOTS to a folder to keep a picture of each checked state.
const screenshotDir = process.env.COWORK_QA_SCREENSHOTS;

Object.assign(process.env, {
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_SKIP_ENV_FILE: "1",
});
delete process.env.COWORK_PROFILE;
delete process.env.COWORK_PROFILE_ID;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function capture(page, name) {
  if (!screenshotDir) return;
  fs.mkdirSync(screenshotDir, { recursive: true });
  // A hidden test window does not advance CSS transitions, so finish them before capturing.
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), animations: "disabled" });
}

function seedProfile() {
  const compiled = path.join(root, "dist/electron/electron");
  const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
  const { WorkspaceStore, TaskStore, ArtifactStore } = require(
    path.join(compiled, "database/repositories.js"),
  );
  const { SecureSettingsRepository } = require(
    path.join(compiled, "database/SecureSettingsRepository.js"),
  );
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    const workspaces = new WorkspaceStore(db);
    const tasks = new TaskStore(db);
    const artifacts = new ArtifactStore(db);
    const permissions = { read: true, write: true, delete: false, shell: false, network: false };
    const start = Date.now() - 7 * 86400000;
    const register = (task, filePath, body, createdAt) =>
      artifacts.create({
        taskId: task.id,
        path: filePath,
        mimeType: filePath.endsWith(".csv") ? "text/csv" : "text/plain",
        sha256: sha256(body),
        size: Buffer.byteLength(body),
        createdAt,
      });

    for (const [index, entry] of [archive, team].entries()) {
      const folder = path.join(profile, entry.name.toLowerCase().replace(/\s+/g, "-"));
      fs.mkdirSync(folder);
      entry.workspace = workspaces.create(entry.name, folder, permissions);
      entry.taskRecord = tasks.create({
        workspaceId: entry.workspace.id,
        title: entry.task,
        prompt: entry.task,
        status: "completed",
        source: "local",
      });
      const filePath = path.join(folder, outputName);
      fs.writeFileSync(filePath, entry.body);
      register(entry.taskRecord, filePath, entry.body, start + index * 1000);
    }

    // A registered output whose file has since moved.
    const moved = tasks.create({
      workspaceId: archive.workspace.id,
      title: movedTask,
      prompt: movedTask,
      status: "completed",
      source: "local",
    });
    register(moved, path.join(archive.workspace.path, movedName), "gone", start + 2000);

    // Newer outputs push both forecasts out of any recent-items window.
    const busy = tasks.create({
      workspaceId: archive.workspace.id,
      title: "Weekly notes",
      prompt: "Weekly notes",
      status: "completed",
      source: "local",
    });
    db.transaction(() => {
      for (let i = 0; i < newerOutputs; i++) {
        register(busy, path.join(archive.workspace.path, `note-${i}.txt`), `note ${i}`, start + 86400000 + i);
      }
    })();

    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      visualTheme: "calm",
      themeMode: "light",
    });
  } finally {
    manager.close();
  }
}

async function launch() {
  const app = await launchCoworkDesktop(_electron, {
    root,
    args: [`--user-data-dir=${profile}`, "--no-import-env-settings"],
    env: {
      PATH: process.env.PATH,
      TMPDIR: os.tmpdir(),
      // Linux only: the screen to draw on.
      ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
      ...(process.env.XAUTHORITY && { XAUTHORITY: process.env.XAUTHORITY }),
      SystemRoot: process.env.SystemRoot || "",
      NODE_ENV: "production",
      COWORK_USER_DATA_DIR: profile,
      COWORK_DISABLE_OS_KEYCHAIN: "1",
      COWORK_STARTUP_QUIET: "1",
      COWORK_BACKGROUND_AUTOSTART: "0",
      COWORK_DISABLE_UPDATE_CHECK: "1",
      COWORK_IMPORT_ENV_SETTINGS: "0",
      COWORK_SKIP_ENV_FILE: "1",
      COWORK_TEST_HIDE_MAIN_WINDOW: "1",
      COWORK_DEV_BRAND_APP: "0",
    },
  });
  const deadline = Date.now() + 60000;
  let page;
  while (!page && Date.now() < deadline) {
    page = app.windows().find((window) => window.url().includes("/renderer/index.html"));
    if (!page) await delay(100);
  }
  assert(page, "Main desktop window did not finish loading");
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => document.querySelector("[data-task-id]") !== null);
  return { app, page };
}

async function searchArtifacts(page, query) {
  await page.getByRole("button", { name: "Library", exact: true }).first().click();
  await page.locator(".calm-library").waitFor();
  // Nothing is clicked first: this is the list the Library opens on.
  const pressed = page.locator('.file-hub-tab[aria-pressed="true"]');
  assert.deepEqual(await pressed.allInnerTexts(), ["Created"]);
  const search = page.getByRole("searchbox", { name: "Search created files" });
  await search.fill(query);
  return page.locator(".library-output-row").filter({ hasText: query });
}

function rowFor(rows, workspaceName) {
  return rows.filter({ hasText: workspaceName });
}

/** Attaches a row's file to a new session through the row's menu. */
async function useInNewSession(page, row, destination) {
  await row.getByRole("button", { name: /^More actions for / }).click();
  const item = page.getByRole("menuitem", { name: /^Use in a new session/ });
  if (destination) assert.match(await item.innerText(), new RegExp(`In ${destination}`));
  await item.click();
}

async function readNewTaskDraft(page, workspaceId) {
  const { buildComposerDraftKey } = require(path.join(root, "dist/electron/shared/composer-drafts.js"));
  const owner = { scope: "local", workspaceId, surface: "main", taskId: null };
  return page.evaluate(
    (request) => window.electronAPI.getComposerDraft(request),
    { ...owner, draftKey: buildComposerDraftKey(owner) },
  );
}

let app;
try {
  seedProfile();
  let page;
  ({ app, page } = await launch());

  // 1. Both same-name outputs are found by filename and told apart.
  let rows = await searchArtifacts(page, outputName);
  await rowFor(rows, archive.name).waitFor();
  await rowFor(rows, team.name).waitFor();
  assert.equal(await rows.count(), 2, "Expected exactly the two same-name outputs");
  assert.match(await rowFor(rows, archive.name).innerText(), new RegExp(archive.task));
  assert.match(await rowFor(rows, team.name).innerText(), new RegExp(team.task));
  await capture(page, "1-library-results");

  // 2. A row's session link opens the session that made the file.
  await rowFor(rows, team.name).getByRole("button", { name: `Open session ${team.task}` }).click();
  await page.locator(".main-header-title").filter({ hasText: team.task }).waitFor();

  // 3. Start an unsent draft in Team B, then reuse Archive A's output in it.
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  const composer = page.getByRole("textbox").last();
  await composer.click();
  await page.keyboard.type(draftText);
  await delay(600);
  rows = await searchArtifacts(page, outputName);
  await useInNewSession(page, rowFor(rows, archive.name), team.name);
  await page.getByRole("button", { name: `Remove ${outputName}` }).waitFor();
  await page.getByRole("textbox").filter({ hasText: draftText }).waitFor();
  let draft = await readNewTaskDraft(page, team.workspace.id);
  assert.equal(draft?.text?.trim(), draftText, "Draft text was not kept");
  assert.deepEqual(
    draft.attachments.map((file) => [file.name, file.sha256]),
    [[outputName, sha256(archive.body)]],
    "Draft should hold Archive A's version of the file",
  );
  await capture(page, "2-draft-with-output");

  // 4. A moved output explains itself, and its session still opens.
  rows = await searchArtifacts(page, movedName);
  await rows.first().waitFor();
  await useInNewSession(page, rows.first());
  await page.getByRole("alert").filter({ hasText: "moved or been deleted" }).waitFor();
  await capture(page, "3-moved-output");
  await rows.first().getByRole("button", { name: `Open session ${movedTask}` }).click();
  await page.locator(".main-header-title").filter({ hasText: movedTask }).waitFor();

  await app.close();
  app = undefined;

  // 5. After a relaunch the draft still holds its text and the chosen file.
  ({ app, page } = await launch());
  draft = await readNewTaskDraft(page, team.workspace.id);
  assert.equal(draft?.text?.trim(), draftText, "Draft text was lost after relaunch");
  assert.deepEqual(
    draft.attachments.map((file) => [file.name, file.sha256, file.status ?? "available"]),
    [[outputName, sha256(archive.body), "available"]],
    "Draft attachment was lost after relaunch",
  );
  // The relaunch restores the last task (in Archive A). Return to Team B's new-task composer.
  await page.locator(`[data-task-id="${team.taskRecord.id}"]`).first().click();
  await page.locator(".main-header-title").filter({ hasText: team.task }).waitFor();
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  await page.getByRole("button", { name: `Remove ${outputName}` }).waitFor();
  await page.getByRole("textbox").filter({ hasText: draftText }).waitFor();
  await capture(page, "4-draft-after-relaunch");
  await app.close();
  app = undefined;

  console.log(
    `Found both ${outputName} outputs behind ${newerOutputs} newer ones, opened the right session, ` +
      "reused Archive A's file in a Team B draft that survived a relaunch, and explained a moved file.",
  );
} finally {
  await app?.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
