// Workspace project run, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
// Pass --agent-mentions to check the desktop role picker and task dispatch in the same fixture.
// Pass --team to check a repeated collaborative onboarding request and restart.
//
// A two-step launch packet consists of a brief and a dependent announcement. Independent QA
// runs alongside the brief. Start is sent twice with one request ID and once with another.
// The app quits while the brief waits on a question and QA is mid-request, then relaunches.
// The same question, run and tasks must return without duplicate dispatch. QA must resume,
// and answering the question must let the brief and then the announcement finish.
// The reviewer accepts the original and a changed file separately. A last relaunch shows both.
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
import { closeDisposableDesktop, launchCoworkDesktop } from "./electron-launch.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const packagedExecutable = process.env.COWORK_QA_DESKTOP_EXECUTABLE;
if (packagedExecutable)
  assert(path.isAbsolute(packagedExecutable), "Use an absolute executable path");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-workspace-project-"));
const folder = path.join(profile, "launch");
const model = "project-fixture";
const checkTeam = process.argv.includes("--team");
const teamBrief =
  "Compare two short summaries in plain text. One says the launch is on Friday. The other says it is on the last weekday. State where they agree.";
const teamLanes = [
  { title: "First summary", description: "Identify the explicit day given in the first summary." },
  { title: "Second summary", description: "Interpret the last weekday in the second summary." },
];
const teamRequests = [];
const checkAgentMentions = process.argv.includes("--agent-mentions");
const TASKS = {
  brief: { title: "Launch brief", file: "brief.md", asks: true },
  qa: { title: "QA summary", file: "qa.md", held: true },
  announce: { title: "Announcement draft", file: "announce.md" },
};
const INCOMPLETE_TASKS = {
  missing: { title: "Missing notes", file: "missing.md", answer: "I wrote missing.md." },
  dependent: { title: "Format the missing notes", file: "formatted.md" },
  text: { title: "Reply in chat", answer: "Launch date is Friday." },
};
const ALL_TASKS = { ...TASKS, ...INCOMPLETE_TASKS };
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
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), animations: "disabled" });
}

// An OpenAI-compatible model that plays each project task from its prompt. The app sends a
// local model one request at a time, so QA only looks around until the brief has asked for its
// decision. From then on QA requests are held without an answer until released, so the app can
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
    // The system can quote earlier work in memory. Only the current request
    // identifies the worker to play, even when another step's title appears first.
    const requestText = messages
      .filter((message) => message.role === "user")
      .map((message) => JSON.stringify(message.content))
      .reverse()
      .find((message) => message.includes("Required output:"));
    const key = Object.keys(ALL_TASKS).find((candidate) =>
      requestText?.includes(
        ALL_TASKS[candidate].file
          ? `Required output: File at ${ALL_TASKS[candidate].file}`
          : "Required output: Text in the final answer",
      ),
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
      const task = key ? ALL_TASKS[key] : undefined;
      if (checkTeam) {
        if (text.includes("team composition advisor")) {
          const memberIds = [
            ...new Set(text.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/g) ?? []),
          ].slice(0, 2);
          teamRequests.push({ kind: "select", text, count: memberIds.length });
          reply({
            role: "assistant",
            content: JSON.stringify({ memberIds, leaderId: memberIds[0] }),
          });
          return;
        }
        if (text.includes("Split a user request into independent parallel work lanes")) {
          teamRequests.push({ kind: "plan", text });
          reply({ role: "assistant", content: JSON.stringify(teamLanes) });
          return;
        }
        reply({
          role: "assistant",
          content:
            "The two summaries agree that the launch is on Friday. The first names the day directly. The second refers to the last weekday, which is Friday.",
        });
        return;
      }
      if (checkAgentMentions) {
        reply({
          role: "assistant",
          content:
            "The quoted names are examples. They stay in the paragraph as plain text and carry no instruction to contact or invite anybody.",
        });
        return;
      }
      if (task?.answer) {
        reply({ role: "assistant", content: task.answer });
        return;
      }
      // Asked once only: after a relaunch the brief may resume without its earlier call.
      if (task?.asks && !briefAsked && tools.has("request_user_input")) {
        briefAsked = true;
        toolCall("request_user_input", {
          questions: [
            {
              id: "audience",
              header: "Audience",
              question: "Who should read the brief?",
              options: [
                { label: "Staff", description: "Use internal guidance." },
                { label: "Partners", description: "Use partner language." },
              ],
            },
          ],
        });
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
  const { AgentRoleStore } = require(path.join(compiled, "agents/AgentRoleRepository.js"));
  const { WorkspaceStore, TaskStore } = require(path.join(compiled, "database/repositories.js"));
  const { SecureSettingsRepository } = require(
    path.join(compiled, "database/SecureSettingsRepository.js"),
  );
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    fs.mkdirSync(folder);
    new AgentRoleStore(db).create({
      name: "launch-reviewer",
      displayName: "Launch Reviewer",
      capabilities: ["review"],
    });
    if (checkTeam) {
      new AgentRoleStore(db).create({
        name: "launch-analyst",
        displayName: "Launch Analyst",
        capabilities: ["research"],
      });
    }
    const workspace = new WorkspaceStore(db).create("Launch", folder, {
      read: true,
      write: true,
      delete: false,
      shell: false,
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
  const options = {
    timeout: 45000,
    args: [
      `--user-data-dir=${profile}`,
      "--no-import-env-settings",
      // Playwright's default Electron loader adds this for a test profile. Launching
      // a packaged executable skips that loader. The project deliberately quits
      // with a request still running, so use the same unattended mode in both.
      ...(packagedExecutable ? ["--use-mock-keychain"] : []),
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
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
      COWORK_SKIP_ENV_FILE: "1",
      COWORK_TEST_HIDE_MAIN_WINDOW: "1",
      COWORK_DEV_BRAND_APP: "0",
    },
  };
  const app = packagedExecutable
    ? await _electron.launch({ executablePath: packagedExecutable, cwd: root, ...options })
    : await launchCoworkDesktop(_electron, { root, ...options });
  try {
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
    assert.equal(
      fs.realpathSync(await app.evaluate(({ app }) => app.getPath("userData"))),
      fs.realpathSync(profile),
    );
    assert.equal(await app.evaluate(({ app }) => app.isPackaged), Boolean(packagedExecutable));
    assert.equal(
      await app.evaluate(({ app }) => app.commandLine.hasSwitch("use-mock-keychain")),
      true,
      "The disposable project test must be able to quit with a request in flight",
    );
    if (packagedExecutable) {
      assert.equal(
        fs.realpathSync(await app.evaluate(() => process.execPath)),
        fs.realpathSync(packagedExecutable),
      );
    }
    page.setDefaultTimeout(15000);
    await page.waitForFunction(() => document.querySelector("[data-task-id]") !== null);
    return { app, page };
  } catch (error) {
    await closeDisposableDesktop(app).catch(() => {});
    throw error;
  }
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
async function stop() {
  if (!app) return;
  const desktop = app;
  app = undefined;
  await closeDisposableDesktop(desktop);
}
let modelServer;

async function verifyAgentMentions(page, workspace) {
  const role = await page.evaluate(async () =>
    (await window.electronAPI.getAgentRoles()).find(
      (role) => role.displayName === "Launch Reviewer",
    ),
  );
  assert(role?.isActive, "active role fixture missing");
  const home = async () => {
    // New sessions inherit the current real folder. A scratch workspace would
    // get a new ID at each launch and could not own a cross-restart draft.
    await page
      .locator("[data-task-id]")
      .filter({ hasText: "Earlier launch notes" })
      .first()
      .click();
    await page
      .locator(".input-status-workspace:visible")
      .filter({ hasText: "Launch" })
      .first()
      .waitFor();
    await page.getByRole("button", { name: "New session", exact: true }).first().click();
    const composer = page.locator(".prompt-composer-input[role=textbox]:visible").first();
    await composer.click();
    return composer;
  };
  const editor = await home();
  await page.keyboard.type("Ask @launch", { delay: 50 });
  await page
    .locator(".mention-autocomplete-item")
    .filter({ hasText: "Launch Reviewer" })
    .first()
    .click();
  await editor.locator("[data-integration-mention-id]").waitFor();
  await page.keyboard.type("explain the example '@everyone' in the paragraph.", { delay: 20 });
  await editor.blur();
  const draft = await until(async () => {
    const saved = await page.evaluate(
      (workspaceId) =>
        window.electronAPI.getComposerDraft({
          draftKey: `local:${workspaceId}:new:main`,
          workspaceId,
          scope: "local",
          taskId: null,
          surface: "main",
        }),
      workspace.id,
    );
    return saved?.mentions?.length && saved.text.includes("paragraph.") ? saved : undefined;
  }, "role draft persisted");
  assert.deepEqual(
    draft.mentions.map((span) => span.mention.id),
    [role.id],
  );
  await stop();
  ({ app, page } = await launch());
  const restored = await home();
  await restored.locator("[data-integration-mention-id]").waitFor();
  await restored.press("End");
  await restored.press("Enter");
  const task = await until(async () => {
    const tasks = await workspaceTasks(page, workspace.id);
    return tasks.find((task) => task.prompt.includes("@Launch Reviewer") && !task.parentTaskId);
  }, "role task started");
  assert.deepEqual(task.mentionedAgentRoleIds, [role.id]);

  const plain = await page.evaluate(
    (workspaceId) =>
      window.electronAPI.createTask({
        title: "@Launch Reviewer @all",
        prompt: "Should we quote '@Launch Reviewer' or me@qa.example?",
        workspaceId,
      }),
    workspace.id,
  );
  await assert.rejects(
    page.evaluate(
      ({ workspaceId, roleId }) =>
        window.electronAPI.createTask({
          title: "stale",
          prompt: "@Renamed review",
          workspaceId,
          agentMentions: [{ source: "agent", id: roleId, label: "Renamed", iconKey: "agent" }],
        }),
      { workspaceId: workspace.id, roleId: role.id },
    ),
    /changed or is unavailable/,
  );
  const finished = await until(async () => {
    const tasks = await workspaceTasks(page, workspace.id);
    const checked = tasks.filter((entry) => entry.title !== "Earlier launch notes");
    if (
      checked.length < 3 ||
      checked.some((entry) => !["completed", "failed", "cancelled"].includes(entry.status))
    ) {
      return;
    }
    return checked;
  }, "selected agent and plain task finish");
  assert.equal(finished.length, 3);
  const [child] = finished.filter((entry) => entry.parentTaskId === task.id);
  assert.equal(child.assignedAgentRoleId, role.id);
  assert(!finished.find((entry) => entry.id === plain.id).mentionedAgentRoleIds?.length);
  for (const entry of finished) {
    assert.equal(entry.status, "completed");
    assert.equal(entry.terminalStatus, "ok");
  }
  console.log(
    "Restored the selected role, completed one child, ignored quoted names and rejected a stale selection.",
  );
}

async function verifyTeam(page, workspace) {
  const { ONBOARDING_FIRST_TASK_OPTIONS: options } = require(
    path.join(root, "dist/electron/shared/onboarding.js"),
  );
  const request = {
    submissionId: randomUUID(),
    workspaceId: workspace.id,
    title: "Compare launch summaries",
    prompt: teamBrief,
    agentConfig: {
      ...options.agentConfig,
      accessProfileId: options.accessProfileId,
      collaborativeMode: true,
      multitaskMode: true,
      multitaskLaneCount: 2,
    },
  };
  const submit = (count) =>
    page.evaluate(
      async ({ request, count }) => {
        const { currentProvider, currentModel } = await window.electronAPI.getLLMConfigStatus();
        const input = {
          ...request,
          agentConfig: {
            ...request.agentConfig,
            providerType: currentProvider,
            modelKey: currentModel,
          },
        };
        return Promise.all(
          Array.from({ length: count }, () => window.electronAPI.createTask(input)),
        );
      },
      { request, count },
    );
  const [first, retry] = await submit(2);
  assert.equal(first.id, retry.id, "lost reply created duplicate team roots");
  const read = () =>
    page.evaluate(
      async ({ workspaceId, id }) => {
        const api = window.electronAPI;
        const root = await api.getTask(id);
        const teams = await api.listTeams(workspaceId, true);
        const runs = (await Promise.all(teams.map((team) => api.listTeamRuns(team.id))))
          .flat()
          .filter((run) => run.rootTaskId === id);
        const items = runs.length ? await api.listTeamItems(runs[0].id) : [];
        const tasks = await Promise.all(
          items.map((item) => (item.sourceTaskId ? api.getTask(item.sourceTaskId) : undefined)),
        );
        return { root, runs, items, tasks };
      },
      { workspaceId: workspace.id, id: first.id },
    );
  const summarize = ({ root, runs, items, tasks }) => ({
    root: [root.status, root.terminalStatus, root.outcomeReason, root.error],
    teams: runs.map((run) => [run.id, run.status, run.phase, run.error]),
    items: items.map((item) => [item.title, item.status, item.sourceTaskId]),
    children: tasks.map((task) => task && [task.id, task.status, task.terminalStatus, task.error]),
  });
  let latest;
  try {
    await until(
      async () => {
        latest = await read();
        return ["completed", "failed", "cancelled"].includes(latest.root.status);
      },
      "collaborative task finishes",
      90000,
    );
    assert.equal(latest.runs.length, 1);
    assert.equal(latest.runs[0].rootRunId, first.runId ?? first.id);
    assert.equal(latest.root.status, "completed");
    assert.equal(latest.root.terminalStatus, "ok");
    assert.equal(latest.runs[0].status, "completed");
    assert.deepEqual(
      latest.items.slice(0, 2).map((item) => item.title),
      teamLanes.map((lane) => lane.title),
    );
    assert.deepEqual(
      teamRequests.map((req) => req.kind),
      ["select", "plan"],
    );
    assert.equal(teamRequests[0].count, 2);
    assert(
      teamRequests.every(
        (req) =>
          req.text.includes(teamBrief) && !req.text.includes("Keep research/tool loops bounded"),
      ),
    );
    assert(
      latest.tasks.every((task) => task?.parentTaskId === first.id && task.terminalStatus === "ok"),
    );
    assert.equal(new Set(latest.tasks.map((task) => task.id)).size, latest.items.length);
    const saved = summarize(latest);
    await stop();
    ({ app, page } = await launch());
    const [replayed] = await submit(1);
    assert.equal(replayed.id, first.id);
    latest = await read();
    assert.deepEqual(summarize(latest), saved);
    assert.equal(teamRequests.length, 2, "restart must not repeat role selection or planning");
    console.log(
      "PASS one collaborative onboarding request, two lanes, no duplicate work after restart",
    );
  } catch (error) {
    if (latest) console.error("Team state", JSON.stringify(summarize(latest)));
    throw error;
  }
}

async function runChecks() {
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

  if (checkTeam) return verifyTeam(page, workspace);
  if (checkAgentMentions) return verifyAgentMentions(page, workspace);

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
        constraints:
          "Keep all external publication outside this task. Treat '@everyone' and '@Launch Reviewer' as quoted examples.",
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
        delivery: { version: 1, kind: "file", path: task.file, contains: `# ${task.title}` },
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
  }, "brief waiting on its question and QA in flight").catch(async (error) => {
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
  // The question is asked as a card in the brief task, listed once.
  assert.equal(decision.kind, "input_request");
  assert.equal(decision.taskKey, "brief");
  const before = await workspaceTasks(page, workspace.id);
  await capture(page, "1-waiting");

  // 4. Quit and relaunch.
  await stop();
  ({ app, page } = await launch());
  const reopened = await overview(page, projectId);
  assert.equal(reopened.run.id, requestId);
  assert.equal(reopened.phase, "needs_you");
  const reopenedBrief = reopened.tasks.find((entry) => entry.key === "brief");
  assert.equal(reopenedBrief.taskId, decision.taskId, "the same brief task came back");
  assert.equal(reopenedBrief.state, "needs_you", "the brief waits for the person's reply");
  assert.deepEqual(reopened.decisions, [decision], "the unanswered question survived the restart");
  const afterRelaunch = await workspaceTasks(page, workspace.id);
  assert.deepEqual(
    afterRelaunch.map((task) => task.id).sort(),
    before.map((task) => task.id).sort(),
    "the relaunch created no tasks",
  );

  // 5. QA resumes and finishes; replying to the brief finishes the rest.
  modelServer.releaseQa();
  await until(async () => stateOf(await overview(page, projectId)).qa === "done", "QA finished");
  const response = await page.evaluate(
    (requestId) =>
      window.electronAPI.respondToInputRequest({
        requestId,
        status: "submitted",
        answers: { audience: { optionLabel: "Staff" } },
      }),
    decision.id,
  );
  assert.equal(response.status, "handled");
  const finished = await until(
    async () => {
      const view = await overview(page, projectId);
      if (view.phase === "blocked" || view.phase === "stopped") {
        throw new Error(`Project stopped unexpectedly: ${JSON.stringify(view.tasks)}`);
      }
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
  assert(
    nodeTasks.every((task) => !task.mentionedAgentRoleIds?.length),
    "quoted names and Everybody in the project constraints cannot recruit agents",
  );
  const rootTask = await page.evaluate((id) => window.electronAPI.getTask(id), requestId);
  assert.equal(rootTask.status, "completed");
  assert.equal(rootTask.terminalStatus, "ok");
  await capture(page, "2-finished");

  // 6. A changed file must be reviewed again and cannot replace the original acceptance.
  const file = finished.deliverables.find((entry) => entry.taskKey === "brief");
  const revision = { projectId, ...file };
  const preview = (request) =>
    page.evaluate((input) => window.electronAPI.previewProjectRevision(input), request);
  const accept = (snapshot) =>
    page.evaluate((input) => window.electronAPI.acceptProjectRevision(input), {
      ...revision,
      reviewId: snapshot.content.reviewId,
      reviewedSha256: snapshot.reviewedSha256,
    });
  const original = await preview(revision);
  assert.equal(original.changed, false);
  assert.deepEqual(
    Buffer.from(original.content.bytes),
    fs.readFileSync(path.join(folder, file.path)),
  );
  const firstReview = await accept(original);
  const stale = await preview(revision);
  fs.appendFileSync(path.join(folder, file.path), "\nReviewed and updated.\n");
  await assert.rejects(accept(stale), /changed after preview/);
  const changed = await preview(revision);
  assert.equal(changed.changed, true);
  assert.equal(changed.reviewedSha256, hash(file.path));
  assert.equal(changed.content, undefined);
  assert.deepEqual(changed.history, [firstReview]);
  const current = await preview({ ...revision, reviewSha256: changed.reviewedSha256 });
  assert.deepEqual(
    Buffer.from(current.content.bytes),
    fs.readFileSync(path.join(folder, file.path)),
  );
  const secondReview = await accept(current);

  // 7. A last relaunch shows the same finished run and both reviewed revisions.
  await stop();
  ({ app, page } = await launch());
  const last = await overview(page, projectId);
  assert.equal(last.phase, "ready_for_review");
  assert.deepEqual(last.deliverables, finished.deliverables);
  assert.deepEqual((await preview(revision)).history, [secondReview, firstReview]);
  assert.equal((await workspaceTasks(page, workspace.id)).length, afterRelaunch.length + 1);

  // 8. A claim without a file blocks the next step. A separate text task can still succeed.
  const secondRun = randomUUID();
  await page.evaluate(
    async ({ projectId, baseRevision, requestId, tasks }) => {
      const saved = await window.electronAPI.saveWorkspaceProjectPlan({
        projectId,
        baseRevision,
        goal: "Write missing.md and formatted.md. Review the final packet.",
        tasks,
      });
      await window.electronAPI.startWorkspaceProject({ projectId, planId: saved.id, requestId });
    },
    {
      projectId,
      baseRevision: plan.revision,
      requestId: secondRun,
      tasks: Object.entries(INCOMPLETE_TASKS).map(([key, task]) => ({
        key,
        title: task.title,
        instructions: task.file ? `Write ${task.file}.` : "Respond in chat with the launch date.",
        output: task.file ?? "The launch date",
        check: "Review the launch date.",
        delivery: task.file
          ? { version: 1, kind: "file", path: task.file }
          : { version: 1, kind: "text", contains: "Friday" },
        dependsOn: key === "dependent" ? ["missing"] : [],
      })),
    },
  );
  const incomplete = await until(async () => {
    const view = await overview(page, projectId);
    return view.run.id === secondRun && view.runStatus !== "running" ? view : undefined;
  }, "missing-file run settled");
  assert.equal(incomplete.phase, "blocked");
  const states = stateOf(incomplete);
  assert(["failed", "blocked"].includes(states.missing));
  assert.equal(states.dependent, "blocked");
  assert.equal(states.text, "done");
  assert(!incomplete.tasks.find((task) => task.key === "dependent").taskId);
  assert(!modelServer.log.some((entry) => entry.key === "dependent"));
  assert(!incomplete.deliverables.some((entry) => entry.runId === secondRun));
  assert(!fs.existsSync(path.join(folder, "missing.md")));
  const failedRoot = await page.evaluate((id) => window.electronAPI.getTask(id), secondRun);
  assert.equal(failedRoot.status, "failed");
  assert.equal(failedRoot.terminalStatus, "failed");
  assert.deepEqual((await preview(revision)).history, [secondReview, firstReview]);
  await stop();

  console.log(
    "Started one project run from a repeated Start, kept its tasks through a relaunch while " +
      "the brief waited on a question, resumed QA, finished the brief and announcement after " +
      "the person replied, rejected a stale review and kept both accepted revisions after restart. " +
      "Missing output blocked the dependent step while an independent text task succeeded.",
  );
}

try {
  await runChecks();
} finally {
  try {
    await stop();
  } finally {
    if (modelServer) await modelServer.close();
  }
}
// A failed check retains the disposable profile for diagnosis.
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
