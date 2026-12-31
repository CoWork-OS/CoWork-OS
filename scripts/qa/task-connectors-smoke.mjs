// Task connectors, end to end in the desktop app on a disposable profile.
// Build with npm run build:electron and npm run build:react, then run this script with Node.
//
// Two local MCP servers are configured. In a new session the user turns one off before sending.
// The choice must survive a relaunch while the draft is unsent, the first model request must
// list only the other server's tool, a direct call to the excluded tool must be refused before
// it reaches the server, a forked session must keep the exclusion, reopening the task must show
// it, and an unrelated new session must start with both servers on.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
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
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-task-connectors-"));
const folder = path.join(profile, "field-notes");
const earlierTask = "Earlier field notes";
const prompt = "Check the field notes for the launch date";
const model = "connectors-fixture";
const servers = [
  { key: "alpha", name: "Alpha Notes" },
  { key: "beta", name: "Beta Files" },
];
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

// A minimal stdio MCP server with one read-only tool. Every tools/call is logged to a file.
function writeMcpServer() {
  const file = path.join(profile, "fixture-mcp-server.cjs");
  fs.writeFileSync(
    file,
    `const fs = require("fs");
const [key, log] = process.argv.slice(2);
let buffer = "";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.id === undefined) continue;
    const reply = (result) => send({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") {
      reply({
        protocolVersion: message.params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: key, version: "1.0.0" },
      });
    } else if (message.method === "tools/list") {
      reply({
        tools: [
          {
            name: key + "_lookup",
            description: "Look up " + key + " fixture notes.",
            inputSchema: { type: "object", properties: { query: { type: "string" } } },
            annotations: { readOnlyHint: true },
          },
        ],
      });
    } else if (message.method === "tools/call") {
      fs.appendFileSync(log, JSON.stringify(message.params) + "\\n");
      reply({ content: [{ type: "text", text: key + " fixture result" }] });
    } else if (message.method === "ping") {
      reply({});
    } else {
      send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Not supported" } });
    }
  }
});
`,
  );
  return file;
}

// An OpenAI-compatible model that records each request's tools and tries the excluded tool once.
async function startModel() {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const json = (status, body) => {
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
    const tools = (body.tools ?? []).map((tool) => tool?.function?.name).filter(Boolean);
    const toolResults = messages
      .filter((message) => message?.role === "tool")
      .map((message) =>
        typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      );
    requests.push({ tools, toolResults });
    const planning = JSON.stringify(messages).toLowerCase().includes("create an execution plan");
    let message = { role: "assistant", content: "The field notes do not list a launch date." };
    let finish = "stop";
    if (planning) {
      message = {
        role: "assistant",
        content: JSON.stringify({
          description: "Look up the launch date.",
          steps: [
            {
              id: "1",
              description: "Look up the launch date.",
              kind: "primary",
              status: "pending",
            },
          ],
        }),
      };
    } else if (tools.length > 0 && toolResults.length === 0) {
      // Ask for the excluded connector's tool by name, as a model might after seeing it elsewhere.
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_beta_lookup",
            type: "function",
            function: { name: "mcp_beta_lookup", arguments: JSON.stringify({ query: "launch" }) },
          },
        ],
      };
      finish = "tool_calls";
    }
    json(200, {
      id: `chatcmpl-${requests.length}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message, finish_reason: finish }],
      usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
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
    const workspace = new WorkspaceStore(db).create("Field notes", folder, {
      read: true,
      write: true,
      delete: false,
      shell: false,
      network: false,
    });
    const task = new TaskStore(db).create({
      workspaceId: workspace.id,
      title: earlierTask,
      prompt: earlierTask,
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
    return { workspace, task };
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

async function until(check, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(150);
  }
  throw new Error(`Timed out: ${label}`);
}

async function openNewSession(page, seeded) {
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.locator(".main-header-title").filter({ hasText: earlierTask }).waitFor();
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  return page.getByRole("button", { name: /^Task connectors/ });
}

async function bothConnected(page) {
  const connected = page
    .locator(".new-task-connectors-row small")
    .filter({ hasText: /^Connected$/ });
  await until(async () => (await connected.count()) === servers.length, "both servers connected");
}

async function connectorChoice(page, name) {
  const box = page.getByRole("checkbox", { name: `Allow ${name} for this task` });
  await box.waitFor();
  return box;
}

let app;
let modelServer;
try {
  const seeded = seedProfile();
  const mcpServer = writeMcpServer();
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
  for (const server of servers) {
    server.log = path.join(profile, `${server.key}-calls.log`);
    const added = await page.evaluate((config) => window.electronAPI.addMCPServer(config), {
      name: server.name,
      enabled: true,
      transport: "stdio",
      command: process.execPath,
      args: [mcpServer, server.key, server.log],
    });
    server.id = added.id;
    await page.evaluate((id) => window.electronAPI.connectMCPServer(id), server.id);
  }

  // 1. A new session lists both servers as connected; turn Beta off before typing.
  let trigger = await openNewSession(page, seeded);
  await trigger.click();
  for (const server of servers) {
    const box = await connectorChoice(page, server.name);
    assert.equal(await box.isChecked(), true, `${server.name} should start on`);
  }
  await bothConnected(page);
  await (await connectorChoice(page, "Beta Files")).uncheck();
  await page.getByRole("button", { name: "Task connectors (1 off)" }).waitFor();
  await capture(page, "1-beta-off-before-send");
  await page.keyboard.press("Escape");
  const composer = page.getByRole("textbox").last();
  await composer.click();
  await page.keyboard.type(prompt);
  await delay(800);
  await app.close();
  app = undefined;

  // 2. After a relaunch the unsent draft still has its text and Beta is still off.
  ({ app, page } = await launch());
  // Connect the servers now rather than wait for startup's own connection pass.
  for (const server of servers) {
    await page.evaluate((id) => window.electronAPI.connectMCPServer(id), server.id);
  }
  trigger = await openNewSession(page, seeded);
  await page.getByRole("button", { name: "Task connectors (1 off)" }).waitFor();
  await page.getByRole("textbox").filter({ hasText: prompt }).waitFor();
  await trigger.click();
  await bothConnected(page);
  assert.equal(await (await connectorChoice(page, "Alpha Notes")).isChecked(), true);
  assert.equal(await (await connectorChoice(page, "Beta Files")).isChecked(), false);
  await capture(page, "2-draft-after-relaunch");
  await page.keyboard.press("Escape");

  // 3. Send. The first request with tools offers Alpha's tool and not Beta's.
  await page.getByRole("textbox").filter({ hasText: prompt }).click();
  await page.keyboard.press("Enter");
  const task = await until(async () => {
    const tasks = await page.evaluate(() => window.electronAPI.listTasks({ limit: 50 }));
    return (Array.isArray(tasks) ? tasks : (tasks?.tasks ?? [])).find(
      (entry) => entry.prompt === prompt && entry.workspaceId === seeded.workspace.id,
    );
  }, "task created from the draft");
  await until(
    () => modelServer.requests.some((entry) => entry.toolResults.length > 0),
    "model received the refused tool call result",
    60000,
  );
  const summary = () =>
    modelServer.requests
      .map(
        (entry, index) =>
          `#${index}: ${entry.tools.length} tools [${entry.tools
            .filter((name) => /mcp|lookup|tool_search/.test(name))
            .join(", ")}] results=${entry.toolResults.length}`,
      )
      .join("\n");
  const firstWithTools = modelServer.requests.find((entry) => entry.tools.length > 0);
  assert(firstWithTools, `No model request offered tools\n${summary()}`);
  assert(
    firstWithTools.tools.some((name) => name.endsWith("alpha_lookup")),
    `Alpha's tool was missing from the first tool list\n${summary()}`,
  );
  assert(
    !modelServer.requests.some((entry) => entry.tools.some((name) => name.endsWith("beta_lookup"))),
    "Beta's tool was offered to the model",
  );

  // 4. The direct call to Beta's tool is refused and never reaches the server.
  const refusal = modelServer.requests.flatMap((entry) => entry.toolResults).join("\n");
  assert.match(refusal, /turned off|not available|unknown tool|not allowed|disabled/i, refusal);
  assert.equal(fs.existsSync(servers[1].log), false, "Beta's server received a tool call");
  const saved = await page.evaluate((id) => window.electronAPI.getTask(id), task.id);
  assert.deepEqual(saved.agentConfig?.connectorsOff, [servers[1].id]);

  // 5. A forked session keeps the exclusion.
  const fork = await page.evaluate(
    (taskId) => window.electronAPI.forkTaskSession({ taskId, branchLabel: "Fork check" }),
    task.id,
  );
  const forkId = fork?.task?.id ?? fork?.id ?? fork?.taskId;
  assert(forkId, `Fork returned no task: ${JSON.stringify(fork)}`);
  const forked = await page.evaluate((id) => window.electronAPI.getTask(id), forkId);
  assert.deepEqual(forked.agentConfig?.connectorsOff, [servers[1].id], "Fork lost the exclusion");

  // 6. An unrelated new session starts with both servers on.
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  trigger = page.getByRole("button", { name: "Task connectors", exact: true });
  await trigger.waitFor();
  await trigger.click();
  for (const server of servers) {
    assert.equal(await (await connectorChoice(page, server.name)).isChecked(), true);
  }
  await capture(page, "3-unrelated-session-defaults");
  await page.keyboard.press("Escape");
  await app.close();
  app = undefined;

  // 7. Reopening the task after a relaunch shows Beta off for that conversation.
  ({ app, page } = await launch());
  for (const server of servers) {
    await page.evaluate((id) => window.electronAPI.connectMCPServer(id), server.id);
  }
  await page.locator(`[data-task-id="${task.id}"]`).first().click();
  const reopened = await page.evaluate((id) => window.electronAPI.getTask(id), task.id);
  assert.deepEqual(reopened.agentConfig?.connectorsOff, [servers[1].id]);
  // The panel shows one Connectors row; its switches are behind it.
  await page.getByRole("button", { name: /^Connectors/ }).first().click();
  const betaSwitch = page.getByRole("switch", { name: "Beta Files in this conversation" });
  await betaSwitch.first().waitFor({ timeout: 30000 });
  assert.equal(await betaSwitch.first().getAttribute("aria-checked"), "false");
  assert.equal(
    await page
      .getByRole("switch", { name: "Alpha Notes in this conversation" })
      .first()
      .getAttribute("aria-checked"),
    "true",
  );
  await capture(page, "4-reopened-task");
  await app.close();
  app = undefined;

  console.log(
    "Turned Beta Files off in a new session, kept the choice through a relaunch, sent with only " +
      "Alpha Notes offered, refused a direct Beta call, kept the exclusion in a fork and after " +
      "reopening, and started an unrelated session with both servers on.",
  );
} finally {
  if (app) await app.close().catch(() => {});
  if (modelServer) await modelServer.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
