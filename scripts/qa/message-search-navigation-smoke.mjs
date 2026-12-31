// Message search, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
//
// A 1,850-message conversation has two matches for one phrase, one near its start. After a
// relaunch, Cmd/Ctrl+K > Messages lists both under the conversation. Choosing either one, by
// click or with the arrow keys and Enter, opens the conversation with that message in view,
// focused and its passage highlighted. Return to latest goes back to the newest messages.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-message-search-"));
const query = "cobalt timetable";
const older = { seq: 8, text: "The first cobalt timetable includes the rehearsal." };
const newer = { seq: 1817, text: "The updated cobalt timetable moves the launch to Monday." };
const historyLength = 1850;
const agendaTitle = "Meeting agenda";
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

function seedHistory() {
  const compiled = path.join(root, "dist/electron/electron");
  const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
  const { WorkspaceStore, TaskStore, TaskEventRepository } =
    require(path.join(compiled, "database/repositories.js"));
  const { SecureSettingsRepository } = require(path.join(compiled, "database/SecureSettingsRepository.js"));
  const { ensureConversationIndexSchema, ConversationIndexStore, conversationEventKey } =
    require(path.join(compiled, "memory/conversation-index-sql.js"));
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    ensureConversationIndexSchema(db);
    const workspacePath = path.join(profile, "workspace");
    fs.mkdirSync(workspacePath);
    const workspace = new WorkspaceStore(db).create("Launch review", workspacePath, {
      read: true, write: true, delete: false, shell: false, network: false,
    });
    const tasks = new TaskStore(db);
    const createTask = (title) =>
      tasks.create({ workspaceId: workspace.id, title, prompt: title, status: "completed", source: "local" });
    const history = createTask("Launch decisions");
    const agenda = createTask(agendaTitle);
    const events = new TaskEventRepository(db);
    const index = new ConversationIndexStore(db);
    const start = Date.now() - 3 * 86400000;
    db.transaction(() => {
      for (let seq = 1; seq <= historyLength; seq++) {
        const role = seq % 2 ? "user" : "assistant";
        const match = [older, newer].find((item) => item.seq === seq);
        const text = match?.text ?? `Planning note ${seq}.`;
        const event = events.create({
          id: randomUUID(), eventId: randomUUID(), taskId: history.id, seq,
          type: `${role}_message`, timestamp: start + seq * 1000, payload: { message: text },
        });
        if (match) {
          match.eventId = event.eventId;
          index.indexEvents([{
            workspaceId: workspace.id, taskId: history.id, eventId: event.eventId,
            eventKey: conversationEventKey(event), type: event.type, seq, role, timestamp: event.timestamp, text,
          }]);
        }
      }
    })();
    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true, onboardingCompleted: true, visualTheme: "calm", themeMode: "light",
    });
    return agenda.id;
  } finally {
    manager.close();
  }
}

async function openSearch(page) {
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const menu = page.getByRole("dialog", { name: "Command menu" });
  await menu.getByRole("tab", { name: "Messages", exact: true }).click();
  await menu.getByRole("combobox").fill(query);
  return menu;
}

function selectedPassageIsVisible({ eventId, text, query }) {
  const body = document.querySelector(".main-body");
  const hits = body?.querySelectorAll("[data-transcript-search-hit]");
  const hit = hits?.[0];
  if (
    hits?.length !== 1 || hit.dataset.transcriptSearchHit !== eventId ||
    document.activeElement !== hit || !hit.textContent.includes(text)
  ) return false;
  const ranges = [...(CSS.highlights.get("cowork-search-passage") ?? [])];
  const painted = ranges.some((range) => hit.contains(range.commonAncestorContainer) && range.toString() === query);
  if (!painted) return false;
  const box = hit.getBoundingClientRect();
  const view = body.getBoundingClientRect();
  return box.top >= Math.max(0, view.top) && box.bottom <= Math.min(innerHeight, view.bottom);
}

async function checkHit(page, match) {
  const target = { ...match, query };
  await page.waitForFunction(selectedPassageIsVisible, target, { timeout: 15000 });
  // Virtual rows can remount during measurement. Check the settled node still owns focus and paint.
  await delay(750);
  assert(await page.evaluate(selectedPassageIsVisible, target), `Lost selected passage at event ${match.seq}`);
}

let app;
try {
  const agendaId = seedHistory();
  // Load the profile once before relaunching with the same on-disk conversation index.
  for (const restarted of [false, true]) {
    app = await launchCoworkDesktop(_electron, {
      root,
      args: [`--user-data-dir=${profile}`, "--no-import-env-settings"],
      env: {
        PATH: process.env.PATH, TMPDIR: os.tmpdir(), SystemRoot: process.env.SystemRoot || "",
        NODE_ENV: "production", COWORK_USER_DATA_DIR: profile, COWORK_DISABLE_OS_KEYCHAIN: "1",
        COWORK_STARTUP_QUIET: "1", COWORK_BACKGROUND_AUTOSTART: "0", COWORK_DISABLE_UPDATE_CHECK: "1",
        COWORK_IMPORT_ENV_SETTINGS: "0", COWORK_TEST_HIDE_MAIN_WINDOW: "1", COWORK_DEV_BRAND_APP: "0",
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
    await page.locator(`[data-task-id="${agendaId}"]`).click();
    await page.locator(".main-header-title").filter({ hasText: agendaTitle }).waitFor();
    const menu = await openSearch(page);
    const hit = (match) => menu.locator('[role="option"]:not([aria-expanded])').filter({ hasText: match.text });
    await hit(older).waitFor();
    await hit(newer).waitFor();
    if (restarted) {
      await capture(page, "1-message-results");
      await hit(older).click();
      await checkHit(page, older);
      await capture(page, "2-older-message");
      await openSearch(page);
      const input = menu.getByRole("combobox");
      const newerId = await hit(newer).getAttribute("id");
      await input.focus();
      const count = await menu.getByRole("option").count();
      for (let i = 0; i < count && await input.getAttribute("aria-activedescendant") !== newerId; i++) {
        await input.press("ArrowDown");
      }
      assert.equal(await input.getAttribute("aria-activedescendant"), newerId);
      await input.press("Enter");
      await checkHit(page, newer);
      await capture(page, "3-newer-message");

      await openSearch(page);
      await hit(older).click();
      await checkHit(page, older);
      await page.getByRole("button", { name: "Return to latest" }).click();
      await page.waitForFunction((latestText) => {
        const body = document.querySelector(".main-body");
        const latest = [...body.querySelectorAll(".chat-message")].find((row) => row.textContent.includes(latestText));
        if (!latest || body.querySelector("[data-transcript-search-hit]") ||
            CSS.highlights.get("cowork-search-passage")?.size) return false;
        const box = latest.getBoundingClientRect();
        const view = body.getBoundingClientRect();
        return box.top >= view.top && box.bottom <= view.bottom;
      }, `Planning note ${historyLength}.`);
      await capture(page, "4-returned-to-latest");
    }
    await app.close();
    app = undefined;
  }
  console.log(`Verified events ${older.seq} and ${newer.seq} of ${historyLength} after relaunch, and Return to latest.`);
} finally {
  await app?.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
