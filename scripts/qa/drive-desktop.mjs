#!/usr/bin/env node
// Opens the built desktop app on a disposable profile and hands it to a steps file, so any
// screen can be tried and captured without writing the setup again.
//
//   npm run build:electron && npm run build:react
//   node scripts/qa/drive-desktop.mjs steps.mjs --shots=out/after
//   node scripts/qa/drive-desktop.mjs steps.mjs --shots=out/before --app=../other-checkout
//
// The steps file exports one function. It throws to fail:
//
//   export default async ({ page, shot }) => {
//     await page.getByRole("button", { name: "Settings", exact: true }).click();
//     await shot("settings");
//   };
//
// What it receives:
//   page       Playwright page of the main window; `window.electronAPI` works in page.evaluate
//   app        Playwright Electron application, for main-process checks
//   shot(name) saves <shots>/<name>.png; needs --shots
//   seeded     { workspace, tasks, task }: a folder and its finished sessions, newest first; `task`
//              is the newest. All are in the sidebar when the steps start
//   profile    folder of the throwaway profile
//   model      the local scripted model. `model.reply = ({ messages, tools }) => "text"` or a
//              message with tool_calls, or a promise of a message to hold the answer back;
//              `model.requests` lists what the app sent. `model.plan` is the text of the plan's
//              one step, or a list with the text of each step: name the files a step writes, or it
//              gets no tools for writing. While `model.refuse = { status, headers, body }` is set,
//              every request gets that error
//   relaunch() quits and starts the app again on the same profile; returns the new { page, app }.
//              relaunch({ crash: true }) kills it at once instead, as a crash of the computer does;
//              `whileClosed` runs before it starts again. Pass standby: true for a separate disposable profile.
//
// Options: --sessions=1 (how many finished sessions to start with, 0 for an empty app),
// --theme=warm|calm, --mode=light|dark, --size=1440x900, --app=<another built checkout>,
// --notifications (send real system notifications; off, because a signed local Electron shows them
// as if your own app had sent them).
// The window stays hidden, no account or real profile is used, and nothing leaves the machine
// unless a step does it.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { closeDisposableDesktop, launchCoworkDesktop } from "./electron-launch.mjs";
import { useQaTemp } from "./qa-temp.mjs";

const MODEL = "scripted-model";
const TITLES = [
  "Plan the spring workshop",
  "Compare three venues",
  "Summarize the survey answers",
  "Draft the invitation",
  "Check the catering quote",
  "List open questions",
];

/** Reads the command line. Throws with a readable message when it is wrong. */
export function readOptions(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: "string", default: fileURLToPath(new URL("../../", import.meta.url)) },
      mode: { type: "string", default: "light" },
      notifications: { type: "boolean", default: false },
      sessions: { type: "string", default: "1" },
      shots: { type: "string" },
      size: { type: "string", default: "1440x900" },
      theme: { type: "string", default: "warm" },
    },
  });
  assert(positionals.length === 1, "Give one steps file: drive-desktop.mjs <steps.mjs>");
  assert(["warm", "calm"].includes(values.theme), "--theme is warm or calm");
  assert(["light", "dark"].includes(values.mode), "--mode is light or dark");
  assert(/^\d{1,3}$/.test(values.sessions), "--sessions is a number, for example 8");
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(values.size);
  assert(size, "--size looks like 1440x900");
  return {
    steps: path.resolve(positionals[0]),
    root: path.resolve(values.app),
    shots: values.shots ? path.resolve(values.shots) : null,
    theme: values.theme,
    mode: values.mode,
    notifications: values.notifications,
    sessions: Number(values.sessions),
    size: { width: Number(size[1]), height: Number(size[2]) },
  };
}

/** The assistant message for one request: the plan, or whatever the steps file scripts. */
export function answer(body, reply, plan = "Do the task.") {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const tools = (body.tools ?? []).map((tool) => tool?.function?.name).filter(Boolean);
  if (JSON.stringify(messages).toLowerCase().includes("create an execution plan")) {
    // A step is its description, or { description, kind: "verification" } for a check.
    const steps = [plan].flat().map((step, index) => ({
      id: String(index + 1),
      kind: "primary",
      status: "pending",
      ...(typeof step === "string" ? { description: step } : step),
    }));
    return {
      role: "assistant",
      content: JSON.stringify({ description: steps[0].description, steps }),
    };
  }
  const scripted = reply({ messages, tools });
  return typeof scripted === "string" ? { role: "assistant", content: scripted } : scripted;
}

/** A local OpenAI-compatible model. */
export async function startModel() {
  const model = { requests: [], reply: () => "Done.", refuse: null, names: [MODEL] };
  const server = http.createServer(async (request, response) => {
    const json = (status, body) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    try {
      if (request.url === "/v1/models")
        return json(200, { data: model.names.map((id) => ({ id, object: "model" })) });
      if (request.url !== "/v1/chat/completions")
        return json(404, { error: { message: "Not found" } });
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      model.requests.push(body);
      if (model.refuse) {
        for (const [name, value] of Object.entries(model.refuse.headers ?? {}))
          response.setHeader(name, value);
        return json(model.refuse.status, model.refuse.body);
      }
      const message = await answer(body, model.reply, model.plan);
      return json(200, {
        id: `chatcmpl-${model.requests.length}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: MODEL,
        choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
      });
    } catch (error) {
      console.error("[model]", error);
      return json(500, { error: { message: String(error) } });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  model.baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  model.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return model;
}

/** Fills a fresh profile with a folder, finished sessions, appearance and model settings. */
function seedProfile({ root, profile, theme, mode, sessions, baseUrl }) {
  const compiled = path.join(root, "dist/electron/electron");
  const require = createRequire(path.join(root, "package.json"));
  const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
  const { WorkspaceStore, TaskStore, TaskEventRepository } = require(
    path.join(compiled, "database/repositories.js"),
  );
  const { SecureSettingsRepository } = require(
    path.join(compiled, "database/SecureSettingsRepository.js"),
  );
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    const folder = path.join(profile, "workspace");
    fs.mkdirSync(folder);
    const workspace = new WorkspaceStore(db).create("Sample project", folder, {
      read: true,
      write: true,
      delete: false,
      shell: true,
      network: true,
    });
    const store = new TaskStore(db);
    const events = new TaskEventRepository(db);
    const tasks = [];
    // Oldest first, a minute apart, so the list order is the same in every run.
    for (let age = sessions; age > 0; age -= 1) {
      const number = sessions - age;
      const round = Math.floor(number / TITLES.length);
      const title = TITLES[number % TITLES.length] + (round ? ` (${round + 1})` : "");
      const task = store.create({
        workspaceId: workspace.id,
        title,
        prompt: title,
        status: "completed",
        source: "local",
        promptProvenance: "user_typed",
      });
      const at = Date.now() - age * 60_000;
      const said = [
        ["user_message", `${title}, please.`],
        ["assistant_message", `Here is a draft: ${title.toLowerCase()}, in three short steps.`],
      ];
      said.forEach(([type, message], index) => {
        events.create({
          taskId: task.id,
          type,
          timestamp: at + index * 1000,
          payload: { message },
        });
      });
      db.prepare(
        "UPDATE tasks SET created_at = ?, updated_at = ?, completed_at = ? WHERE id = ?",
      ).run(at, at + 1000, at + 1000, task.id);
      tasks.unshift(task);
    }
    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      visualTheme: theme,
      themeMode: mode,
    });
    settings.save("llm", {
      providerType: "openai-compatible",
      modelKey: MODEL,
      openaiCompatible: { baseUrl, model: MODEL, apiKey: "local-fixture" },
    });
    return { workspace, tasks, task: tasks[0] };
  } finally {
    manager.close();
  }
}

async function launch({ electron, root, home, profile, size, notifications, onPageError }) {
  const app = await launchCoworkDesktop(electron, {
    root,
    args: [`--user-data-dir=${profile}`, "--no-import-env-settings"],
    env: {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env.PATH,
      TMPDIR: os.tmpdir(),
      SystemRoot: process.env.SystemRoot || "",
      // Linux only: the screen to draw on.
      ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
      ...(process.env.XAUTHORITY && { XAUTHORITY: process.env.XAUTHORITY }),
      NODE_ENV: "production",
      COWORK_USER_DATA_DIR: profile,
      COWORK_DISABLE_OS_KEYCHAIN: "1",
      COWORK_STARTUP_QUIET: "1",
      COWORK_BACKGROUND_AUTOSTART: "0",
      COWORK_DISABLE_UPDATE_CHECK: "1",
      COWORK_IMPORT_ENV_SETTINGS: "0",
      COWORK_SKIP_ENV_FILE: "1",
      COWORK_TEST_HIDE_MAIN_WINDOW: "1",
      COWORK_TEST_NATIVE_NOTIFICATIONS: notifications ? "1" : "0",
      COWORK_DEV_BRAND_APP: "0",
    },
  });
  try {
    const isMain = (window) => window.url().includes("/renderer/index.html");
    const deadline = Date.now() + 60_000;
    while (!app.windows().some(isMain) && Date.now() < deadline) await delay(100);
    const page = app.windows().find(isMain);
    assert(page, "The main window did not finish loading");
    page.on("pageerror", onPageError);
    page.setDefaultTimeout(15_000);
    await app.evaluate(({ BrowserWindow, shell }, { width, height }) => {
      // A link must never open in the browser of whoever runs this.
      shell.openExternal = async () => {};
      const main = BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().includes("/renderer/index.html"),
      );
      main.setContentSize(width, height);
    }, size);
    // The sidebar fills before the main area does, so wait for the message box too.
    // After a restart the app opens the last session, whose box is outside the main body.
    await page
      .locator(".main-body textarea, .main-body [contenteditable=true], .input-textarea")
      .first()
      .waitFor();
    return { app, page };
  } catch (error) {
    // The caller never sees this app, so close it here.
    await closeDisposableDesktop(app).catch(() => {});
    throw error;
  }
}

async function main() {
  const { mode, notifications, root, sessions, shots, size, steps, theme } = readOptions(
    process.argv.slice(2),
  );
  for (const built of ["dist/electron/electron/main.js", "dist/renderer/index.html"]) {
    assert(
      fs.existsSync(path.join(root, built)),
      `${built} is missing in ${root}. Run npm run build:electron && npm run build:react there.`,
    );
  }
  const { default: run } = await import(pathToFileURL(steps).href);
  assert(typeof run === "function", `${steps} must export a default function`);
  const { _electron: electron } = await import("playwright");

  // Also covers the folders a steps file makes, since it runs in this process.
  useQaTemp();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-drive-"));
  const home = path.join(profile, "home");
  fs.mkdirSync(home);
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    COWORK_USER_DATA_DIR: profile,
    COWORK_DISABLE_OS_KEYCHAIN: "1",
    COWORK_IMPORT_ENV_SETTINGS: "0",
    COWORK_SKIP_ENV_FILE: "1",
  });
  delete process.env.COWORK_PROFILE;
  delete process.env.COWORK_PROFILE_ID;
  if (shots) fs.mkdirSync(shots, { recursive: true });

  const model = await startModel();
  const errors = [];
  let current;
  const open = async (standby = false) => {
    const activeProfile = standby ? path.join(profile, "qa-standby") : profile;
    if (standby && !fs.existsSync(activeProfile)) {
      fs.mkdirSync(path.join(activeProfile, "home"), { recursive: true });
      process.env.COWORK_USER_DATA_DIR = activeProfile;
      try {
        seedProfile({ root, profile: activeProfile, theme, mode, sessions: 0, baseUrl: model.baseUrl });
      } finally {
        process.env.COWORK_USER_DATA_DIR = profile;
      }
    }
    const onPageError = (error) => errors.push(String(error));
    current = await launch({
      electron,
      root,
      home: standby ? path.join(activeProfile, "home") : home,
      profile: activeProfile,
      size,
      notifications,
      onPageError,
    });
    return current;
  };
  const shot = async (name) => {
    assert(shots, "Pass --shots=<folder> to save screenshots");
    const file = path.join(shots, `${name}.png`);
    await current.page.evaluate(() => document.fonts.ready.then(() => {}));
    // A hidden window does not advance CSS transitions, so finish them first.
    const zoomed = await current.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) =>
        window.webContents.getURL().includes("/renderer/index.html") &&
        Math.abs(window.webContents.getZoomFactor() - 1) > 0.001,
      ),
    );
    if (zoomed) {
      // Playwright's CSS viewport clips the edges of a zoomed Electron window.
      await current.page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
        }
      });
      // Wait until Electron has painted a newly focused control or text edit.
      await delay(80);
      const bytes = await current.app.evaluate(async ({ BrowserWindow }) => {
        const main = BrowserWindow.getAllWindows().find((window) =>
          window.webContents.getURL().includes("/renderer/index.html"),
        );
        return (await main.webContents.capturePage()).toPNG();
      });
      fs.writeFileSync(file, bytes);
    } else {
      await current.page.screenshot({ path: file, animations: "disabled" });
    }
    console.log(`Saved ${file}`);
  };
  try {
    const seeded = seedProfile({
      root,
      profile,
      theme,
      mode,
      sessions,
      baseUrl: model.baseUrl,
    });
    await open();
    // Below 900px wide the sidebar is closed and its sessions are icons in the rail.
    if (sessions) {
      await current.page.locator("[data-task-id], [data-strip-item]").first().waitFor();
    }
    const relaunch = async ({ crash = false, whileClosed, standby = false } = {}) => {
      if (crash) {
        const child = current.app.process();
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
      } else {
        // Quitting right after a session finishes can bring it back as one to resume.
        await delay(1000);
        await closeDisposableDesktop(current.app);
      }
      await whileClosed?.();
      return open(standby);
    };
    try {
      await run({ ...current, model, profile, relaunch, seeded, shot });
    } catch (error) {
      if (shots) await shot("failed").catch(() => {});
      throw error;
    }
    assert.deepEqual(errors, [], "The page threw errors");
  } finally {
    try {
      if (current && current.app.process().exitCode === null && !current.app.process().signalCode) {
        await closeDisposableDesktop(current.app);
      }
    } finally {
      await model.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  }
  console.log("Steps passed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
