// Workspace project run, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
//
// A workspace becomes a project with a three-task launch packet: a brief that first asks the
// person to approve a command, a QA summary, and an announcement that needs the brief. Start is
// sent twice with one request id and once with another. The app quits while the brief waits on
// that approval card and the QA task is mid-request, then relaunches. An approval card does not
// outlive the app, so the same brief task must come back waiting for the person's reply, with
// the same run and tasks and nothing dispatched twice. QA must resume, and replying to the brief
// must let it and then the announcement finish. Each finished task's file is kept with its hash,
// and a last relaunch shows the same result.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { launchCoworkDesktop } from "./electron-launch.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-workspace-project-"));
const folder = path.join(profile, "launch");
const model = "project-fixture";
const TASKS = {
  brief: { title: "Launch brief", file: "brief.md", asks: true },
  qa: { title: "QA summary", file: "qa.md", held: true },
  announce: { title: "Announcement draft", file: "announce.md" },
};
// Set COWORK_QA_SCREENSHOTS to a folder to keep a picture of each checked state.
const screenshotDir = process.env.COWORK_QA_SCREENSHOTS;

Object.assign(process.env, {
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
});
delete process.env.COWORK_PROFILE;
delete process.env.COWORK_PROFILE_ID;

async function capture(page, name) {
  if (!screenshotDir) return;
  fs.mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), animations: "disabled" });
}

// An OpenAI-compatible model that plays each project task from its prompt. The app sends a
// local model one request at a time, so QA only looks around until the brief has asked for its
// approval; from then on QA requests are held without an answer until released, so the app can
// quit while one is in flight.
async function startModel() {
  const log = [];
  let holdQa = true;
  let briefAsked = false;
  const held = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const json = (status, body) => {
      if (response.destroyed) return;
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "GET" && request.url === "/v1/models") {
      json(200, { data: [{ id: model, object: "model" }] });
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      json(404, { error: { message: "Not found" } });
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const text = JSON.stringify(messages);
    const tools = new Set((body.tools ?? []).map((tool) => tool?.function?.name).filter(Boolean));
    const called = new Set(
      messages.flatMap((message) =>
        (message?.tool_calls ?? []).map((call) => call?.function?.name).filter(Boolean),
      ),
    );
    const key = Object.keys(TASKS).find((candidate) =>
      text.includes(`Your task: ${TASKS[candidate].title}`),
    );
    const planning = text.toLowerCase().includes("create an execution plan");
    log.push({ key, planning, tools: [...tools], called: [...called] });
    const reply = (message, finish = "stop") =>
      json(200, {
        id: `chatcmpl-${log.length}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{ index: 0, message, finish_reason: finish }],
        usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
      });
    const toolCall = (name, args) =>
      reply(
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: `call_${name}_${log.length}`,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        "tool_calls",
      );
    const answer = () => {
      if (planning) {
        reply({
          role: "assistant",
          content: JSON.stringify({
            description: "Do the task.",
            steps: [{ id: "1", description: "Do the task.", kind: "primary", status: "pending" }],
          }),
        });
        return;
      }
      const task = key ? TASKS[key] : undefined;
      // Asked once only: after a relaunch the brief may resume without its earlier call.
      if (task?.asks && !briefAsked && tools.has("run_command")) {
        briefAsked = true;
        toolCall("run_command", { command: "printf launch-brief-check" });
        return;
      }
      if (task && tools.has("write_file") && !called.has("write_file")) {
        toolCall("write_file", { path: task.file, content: `# ${task.title}\n\nReady.\n` });
        return;
      }
      reply({ role: "assistant", content: task ? `Wrote ${task.file}.` : "Done." });
    };
    if (key === "qa" && !planning && holdQa) {
      if (briefAsked) held.push(answer);
      else toolCall("list_directory", { path: "." });
      return;
    }
    answer();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    log,
    heldCount: () => held.length,
    releaseQa: () => {
      holdQa = false;
      for (const answer of held.splice(0)) answer();
    },
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(resolve));
    },
  };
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
    fs.mkdirSync(folder);
    const workspace = new WorkspaceStore(db).create("Launch", folder, {
      read: true,
      write: true,
      delete: false,
      shell: true,
      network: false,
    });
    new TaskStore(db).create({
      workspaceId: workspace.id,
      title: "Earlier launch notes",
      prompt: "Earlier launch notes",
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
    return { workspace };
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
      SystemRoot: process.env.SystemRoot || "",
      NODE_ENV: "production",
      COWORK_USER_DATA_DIR: profile,
      COWORK_DISABLE_OS_KEYCHAIN: "1",
      COWORK_STARTUP_QUIET: "1",
      COWORK_BACKGROUND_AUTOSTART: "0",
      COWORK_DISABLE_UPDATE_CHECK: "1",
      COWORK_IMPORT_ENV_SETTINGS: "0",
      COWORK_TEST_HIDE_MAIN_WINDOW: "1",
      COWORK_DEV_BRAND_APP: "0",
    },
  });
  // Set COWORK_QA_DEBUG to a file path to keep the app's own output there.
  if (process.env.COWORK_QA_DEBUG) {
    const out = fs.createWriteStream(process.env.COWORK_QA_DEBUG, { flags: "a" });
    app.process().stdout?.pipe(out);
    app.process().stderr?.pipe(out);
  }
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

async function until(check, label, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await delay(500);
  }
  throw new Error(`Timed out: ${label}`);
}

const overview = (page, projectId) =>
  page.evaluate((id) => window.electronAPI.getWorkspaceProjectOverview(id), projectId);

const stateOf = (view) => Object.fromEntries(view.tasks.map((task) => [task.key, task.state]));

async function workspaceTasks(page, workspaceId) {
  const tasks = await page.evaluate(() => window.electronAPI.listTasks({ limit: 200 }));
  return tasks.filter((task) => task.workspaceId === workspaceId);
}

let app;
let modelServer;
try {
  const { workspace } = seedProfile();
  modelServer = await startModel();
  let page;
  ({ app, page } = await launch());
  await page.evaluate(
    ({ baseUrl, model }) =>
      window.electronAPI.saveLLMSettings({
        providerType: "openai-compatible",
        modelKey: model,
        openaiCompatible: { baseUrl, model, apiKey: "local-fixture" },
      }),
    { baseUrl: modelServer.baseUrl, model },
  );

  // 1. Make the workspace a project and save a plan.
  const enabled = await page.evaluate(
    (workspaceId) =>
      window.electronAPI.enableWorkspaceProject({
        workspaceId,
        name: "Friday launch packet",
        goal: "Prepare Friday's launch packet.",
      }),
    workspace.id,
  );
  const projectId = enabled.project.id;
  assert.equal(enabled.phase, "planning");
  const plan = await page.evaluate(
    ({ projectId, tasks }) =>
      window.electronAPI.saveWorkspaceProjectPlan({
        projectId,
        baseRevision: 0,
        constraints: "Keep all external publication outside this task.",
        tasks,
      }),
    {
      projectId,
      tasks: Object.entries(TASKS).map(([key, task]) => ({
        key,
        title: task.title,
        instructions: `Write ${task.file}.`,
        output: task.file,
        check: `${task.file} exists in the workspace`,
        dependsOn: key === "announce" ? ["brief"] : [],
      })),
    },
  );
  assert.equal(plan.revision, 1);

  // 2. Start twice with one request id, then once with another while it runs.
  const requestId = randomUUID();
  const start = (id) =>
    page.evaluate((request) => window.electronAPI.startWorkspaceProject(request), {
      projectId,
      planId: plan.id,
      requestId: id,
    });
  const [first, second] = await Promise.all([start(requestId), start(requestId)]);
  assert.equal(first.run.id, requestId);
  assert.equal(second.run.id, requestId);
  assert.equal([first.created, second.created].filter(Boolean).length, 1);
  await assert.rejects(start(randomUUID()), /already has work running/);

  // 3. The brief waits for an answer while QA is mid-request; the announcement waits.
  let lastView;
  const waiting = await until(async () => {
    const view = await overview(page, projectId);
    lastView = view;
    const states = stateOf(view);
    return states.brief === "needs_you" &&
      view.decisions.length === 1 &&
      modelServer.heldCount() > 0
      ? view
      : undefined;
  }, "brief waiting on its approval and QA in flight").catch(async (error) => {
    if (process.env.COWORK_QA_DEBUG) {
      console.error(JSON.stringify({ lastView, model: modelServer.log }, null, 1).slice(0, 12000));
      const tasks = await workspaceTasks(page, workspace.id);
      console.error(
        JSON.stringify(tasks.map((t) => [t.title, t.status, t.error, t.terminalStatus])),
      );
    }
    throw error;
  });
  assert.equal(waiting.phase, "needs_you");
  assert.equal(stateOf(waiting).announce, "waiting");
  const decision = waiting.decisions[0];
  // The approval is asked as a card in the brief task, listed once.
  assert.equal(decision.kind, "input_request");
  assert.equal(decision.taskKey, "brief");
  const before = await workspaceTasks(page, workspace.id);
  await capture(page, "1-waiting");

  // 4. Quit and relaunch.
  await app.close();
  ({ app, page } = await launch());
  const reopened = await overview(page, projectId);
  assert.equal(reopened.run.id, requestId);
  assert.equal(reopened.phase, "needs_you");
  const reopenedBrief = reopened.tasks.find((entry) => entry.key === "brief");
  assert.equal(reopenedBrief.taskId, decision.taskId, "the same brief task came back");
  assert.equal(reopenedBrief.state, "needs_you", "the brief waits for the person's reply");
  assert(
    !reopened.decisions.some((entry) => entry.id === decision.id),
    "the approval card was withdrawn when the app quit",
  );
  const afterRelaunch = await workspaceTasks(page, workspace.id);
  assert.deepEqual(
    afterRelaunch.map((task) => task.id).sort(),
    before.map((task) => task.id).sort(),
    "the relaunch created no tasks",
  );

  // 5. QA resumes and finishes; replying to the brief finishes the rest.
  modelServer.releaseQa();
  await until(async () => stateOf(await overview(page, projectId)).qa === "done", "QA finished");
  await page.evaluate(
    (taskId) => window.electronAPI.sendMessage(taskId, "Go ahead and finish the brief."),
    decision.taskId,
  );
  const finished = await until(
    async () => {
      const view = await overview(page, projectId);
      return view.phase === "ready_for_review" ? view : undefined;
    },
    "every task finished",
    90000,
  );
  assert.deepEqual(stateOf(finished), { brief: "done", qa: "done", announce: "done" });
  assert.equal(finished.decisions.length, 0);
  const hash = (file) =>
    createHash("sha256")
      .update(fs.readFileSync(path.join(folder, file)))
      .digest("hex");
  for (const [key, task] of Object.entries(TASKS)) {
    const delivered = finished.deliverables.find((entry) => entry.taskKey === key);
    assert(delivered, `${key} kept its file`);
    assert.equal(delivered.path, task.file);
    assert.equal(delivered.sha256, hash(task.file));
  }
  const nodeTasks = (await workspaceTasks(page, workspace.id)).filter((task) =>
    Object.values(TASKS).some((entry) => entry.title === task.title),
  );
  assert.equal(nodeTasks.length, 3, "each planned task ran as exactly one task");
  assert(
    nodeTasks.every((task) => !task.parentTaskId),
    "project tasks are top-level tasks",
  );
  assert(
    nodeTasks.every((task) => task.agentConfig?.workspaceProjectTask?.runId === requestId),
    "each project task names its run",
  );
  const rootTask = await page.evaluate((id) => window.electronAPI.getTask(id), requestId);
  assert.equal(rootTask.status, "completed");
  await capture(page, "2-finished");

  // 6. A last relaunch shows the same finished run.
  await app.close();
  ({ app, page } = await launch());
  const last = await overview(page, projectId);
  assert.equal(last.phase, "ready_for_review");
  assert.deepEqual(last.deliverables, finished.deliverables);
  assert.equal((await workspaceTasks(page, workspace.id)).length, afterRelaunch.length + 1);
  await app.close();
  app = undefined;

  console.log(
    "Started one project run from a repeated Start, kept its tasks through a relaunch while " +
      "the brief waited on an approval, resumed QA, finished the brief and announcement after " +
      "the person replied, and kept each task's file with its hash through another relaunch.",
  );
} finally {
  if (app) await app.close().catch(() => {});
  if (modelServer) await modelServer.close();
}
