// Routine schedule preview, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
//
// From a task's "…" menu, Create routine opens the routine dialog. A manual routine reads
// "On demand". The first launch keeps background work off, so the scheduler has not started: a
// schedule shows its time and says to start the scheduler, and Save stays off. A cron
// expression that is invalid or too long explains what to change. After a normal relaunch the
// scheduler runs: a schedule shows its next date, time, timezone and runner status, and saving a
// custom cron routine and an "Every 30m" routine stores the next run the preview showed.
import assert from "node:assert/strict";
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
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-routine-preview-"));
const taskTitle = "Summarize the release notes";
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

async function capture(page, name) {
  if (!screenshotDir) return;
  fs.mkdirSync(screenshotDir, { recursive: true });
  // A hidden test window does not advance CSS transitions, so finish them before capturing.
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), animations: "disabled" });
}

function seedProfile() {
  const compiled = path.join(root, "dist/electron/electron");
  const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
  const { WorkspaceStore, TaskStore } = require(path.join(compiled, "database/repositories.js"));
  const { SecureSettingsRepository } = require(
    path.join(compiled, "database/SecureSettingsRepository.js"),
  );
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    const folder = path.join(profile, "release-notes");
    fs.mkdirSync(folder);
    const workspace = new WorkspaceStore(db).create("Release notes", folder, {
      read: true,
      write: true,
      delete: false,
      shell: false,
      network: false,
    });
    const task = new TaskStore(db).create({
      workspaceId: workspace.id,
      title: taskTitle,
      prompt: taskTitle,
      status: "completed",
      source: "local",
    });
    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      visualTheme: "calm",
      themeMode: "light",
    });
    return task;
  } finally {
    manager.close();
  }
}

// A quiet launch leaves the scheduler stopped; a normal one starts it.
async function launch({ quiet }) {
  const app = await launchCoworkDesktop(_electron, {
    root,
    args: [`--user-data-dir=${profile}`, "--no-import-env-settings"],
    env: {
      PATH: process.env.PATH,
      TMPDIR: os.tmpdir(),
      SystemRoot: process.env.SystemRoot || "",
      NODE_ENV: "production",
      COWORK_USER_DATA_DIR: profile,
      COWORK_DISABLE_OS_KEYCHAIN: "1",
      ...(quiet ? { COWORK_STARTUP_QUIET: "1", COWORK_BACKGROUND_AUTOSTART: "0" } : {}),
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

async function openRoutineDialog(page, taskId) {
  await page.locator(`[data-task-id="${taskId}"]`).first().click();
  await page.locator(".main-header-task-menu-btn").click();
  await page.getByRole("menuitem", { name: "Create routine" }).click();
  const dialog = page.getByRole("dialog", { name: "Create routine" });
  await dialog.waitFor();
  return dialog;
}

async function chooseTrigger(dialog, current, next) {
  await dialog.locator(".task-automation-pill-control").filter({ hasText: current }).click();
  await dialog
    .locator(".task-automation-popover-item")
    .filter({ hasText: new RegExp(`^${next}$`) })
    .click();
}

async function waitForSave(page) {
  await page.waitForFunction(
    () => !document.querySelector(".task-automation-save-btn")?.hasAttribute("disabled"),
  );
}

// The preview's next run, read from the <time> element's ISO value.
async function previewedRun(preview) {
  const time = preview.locator(".task-automation-preview-time time");
  await time.waitFor();
  const iso = await time.getAttribute("datetime");
  const ms = Date.parse(iso);
  assert(Number.isFinite(ms), `Preview time is not a date: ${iso}`);
  return { ms, text: await preview.innerText() };
}

let app;
try {
  const task = seedProfile();
  let page;
  ({ app, page } = await launch({ quiet: true }));

  let status = await page.evaluate(() => window.electronAPI.getCronStatus());
  assert.equal(status.scheduler.state, "not_started", "A quiet launch leaves the scheduler off");

  let dialog = await openRoutineDialog(page, task.id);
  let preview = dialog.getByRole("region", { name: "Schedule preview" });
  let save = dialog.getByRole("button", { name: "Create routine", exact: true });
  const cronInput = dialog.getByRole("textbox", { name: "Cron expression" });

  // 1. A manual routine runs on demand and can be saved without a schedule.
  await preview.getByText("On demand. Start this routine manually.").waitFor();
  assert.equal(await save.isEnabled(), true, "A manual routine can be saved");
  await capture(page, "1-manual");

  // 2. With the scheduler stopped, a schedule shows its time, says what to do, and can't be saved.
  await chooseTrigger(dialog, "Manual", "Daily");
  const stopped = await previewedRun(preview);
  assert.match(stopped.text, /^Scheduled time/);
  assert.match(stopped.text, /Desktop app( on [^·]+)? · Scheduler has not started · Checked /);
  assert.match(stopped.text, /Start the scheduler and retry to save this schedule\./);
  await preview.getByRole("button", { name: "Retry preview" }).waitFor();
  assert.equal(await save.isEnabled(), false, "Save stays off while the scheduler is stopped");
  await capture(page, "2-scheduler-stopped");

  // 3. An invalid cron expression says what to change and keeps Save off.
  await chooseTrigger(dialog, "Daily", "Custom");
  await cronInput.fill("61 * * * *");
  await preview.getByText("Schedule must be a valid five-field cron expression.").waitFor();
  await preview.getByText(/Use five fields, for example/).waitFor();
  assert.equal(await cronInput.getAttribute("aria-invalid"), "true");
  assert.equal(await save.isEnabled(), false, "Save stays off for an invalid expression");
  assert.equal(await preview.locator("time").count(), 0, "No time is shown for an invalid one");
  await capture(page, "3-invalid-cron");

  // 4. An over-long expression is refused before it reaches the scheduler.
  await cronInput.fill(`0 9 * * ${"1,".repeat(70)}1`);
  await preview.getByText("Shorten the cron expression to 120 characters or fewer.").waitFor();
  assert.equal(await save.isEnabled(), false, "Save stays off for an over-long expression");

  await app.close();
  ({ app, page } = await launch({ quiet: false }));
  status = await page.evaluate(() => window.electronAPI.getCronStatus());
  const zone = status.scheduler.timeZone;
  assert.equal(status.scheduler.state, "running", "A normal launch starts the scheduler");

  // 5. Daily shows the next 09:00 in the scheduler's timezone, and who will run it.
  dialog = await openRoutineDialog(page, task.id);
  preview = dialog.getByRole("region", { name: "Schedule preview" });
  save = dialog.getByRole("button", { name: "Create routine", exact: true });
  await chooseTrigger(dialog, "Manual", "Daily");
  const daily = await previewedRun(preview);
  const now = Date.now();
  assert(daily.ms > now && daily.ms <= now + 86400000, "Daily runs within the next day");
  const hour = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: zone,
  }).format(new Date(daily.ms));
  assert.equal(hour, "09:00", `Daily should run at 09:00 ${zone}, got ${hour}`);
  assert.match(daily.text, /^Next run/);
  assert(daily.text.includes(`· ${zone}`), `Preview should name ${zone}`);
  assert.match(daily.text, /Desktop app( on [^·]+)? · Running · Checked /);
  await waitForSave(page);
  await capture(page, "4-daily");

  // 6. A valid custom expression saves with the next run the preview showed.
  await chooseTrigger(dialog, "Daily", "Custom");
  const customInput = dialog.getByRole("textbox", { name: "Cron expression" });
  await customInput.fill("30 1 * * *");
  const custom = await previewedRun(preview);
  assert.equal(await customInput.getAttribute("aria-invalid"), "false");
  await waitForSave(page);
  await capture(page, "5-custom-cron");
  await save.click();
  await dialog.waitFor({ state: "detached" });

  let jobs = await page.evaluate(() => window.electronAPI.listCronJobs({ includeDisabled: true }));
  const cronJob = jobs.find(
    (job) => job.schedule.kind === "cron" && job.schedule.expr === "30 1 * * *",
  );
  assert(cronJob, "The custom routine's schedule was not saved");
  assert.equal(cronJob.schedule.tz, zone, "The saved schedule keeps the previewed timezone");
  assert.equal(cronJob.state.nextRunAtMs, custom.ms, "Saved next run matches the preview");

  // 7. "Every 30m" keeps the previewed start, so the saved next run matches too.
  dialog = await openRoutineDialog(page, task.id);
  await chooseTrigger(dialog, "Manual", "Every 30m");
  const every = await previewedRun(dialog.getByRole("region", { name: "Schedule preview" }));
  assert(every.ms > Date.now() && every.ms <= Date.now() + 30 * 60000, "Runs within 30 minutes");
  await capture(page, "6-every-30m");
  await dialog.getByRole("button", { name: "Create routine", exact: true }).click();
  await dialog.waitFor({ state: "detached" });

  jobs = await page.evaluate(() => window.electronAPI.listCronJobs({ includeDisabled: true }));
  const everyJob = jobs.find((job) => job.schedule.kind === "every");
  assert(everyJob, "The every-30-minutes routine's schedule was not saved");
  assert.equal(everyJob.schedule.everyMs, 30 * 60000);
  assert.equal(everyJob.state.nextRunAtMs, every.ms, "Saved next run matches the preview");

  const routines = await page.evaluate(() => window.electronAPI.listRoutines());
  assert.equal(routines.length, 2, "Both routines were created");

  console.log(
    JSON.stringify(
      {
        ok: true,
        timeZone: zone,
        daily: new Date(daily.ms).toISOString(),
        custom: new Date(custom.ms).toISOString(),
        every30m: new Date(every.ms).toISOString(),
      },
      null,
      2,
    ),
  );
  await app.close();
  app = undefined;
} finally {
  await app?.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
