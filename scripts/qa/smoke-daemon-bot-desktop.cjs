#!/usr/bin/env node
// Two bots use their own desktops at the same time in the real Node daemon, with real
// containers and a synthetic local model. Then a person watches one of them in the browser app,
// takes it over, types, and hands it back, starts a build on a fresh Linux computer and creates
// a bot that works on one. No account or paid model call.
//
//   npm run build:daemon && npm run build:web && node scripts/qa/smoke-daemon-bot-desktop.cjs
//
// Needs Docker or Podman, and Playwright's Chromium or COWORK_WEB_UI_BROWSER_EXECUTABLE. The first run may build the desktop image, which takes minutes.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const daemonEntry = path.join(root, "dist/daemon/daemon/main.js");
assert.ok(fs.existsSync(daemonEntry), "Run npm run build:daemon first.");
const { BoundedControlPlaneClient } = require("./run_battery.cjs");
const runtime = process.env.COWORK_QA_CONTAINER_RUNTIME || "docker";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-bot-desktop-"));
const profile = path.join(dir, "profile");
const workspace = path.join(dir, "workspace");
fs.mkdirSync(profile, { mode: 0o700 });
fs.mkdirSync(workspace, { mode: 0o700 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TIMEOUT_MS = Number(process.env.COWORK_QA_TIMEOUT_MS) || 120_000;

const BOTS = ["alpha", "beta"].map((name) => ({ name, marker: `typed-by-${name}`, results: [] }));
// A page that reports what is typed into it to its own server, inside the bot's desktop.
const page =
  "<title>probe</title><input autofocus style='position:fixed;inset:0;font-size:60px' " +
  "oninput='fetch(`/typed?v=${this.value}`)'>";
const steps = (bot) => [
  [
    "desktop_run",
    {
      command:
        `echo ${Buffer.from(page).toString("base64")} | base64 -d > ~/work/index.html; cd ~/work; ` +
        "nohup python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>~/work/requests.log & sleep 1",
    },
  ],
  ["desktop_open_url", { url: "http://127.0.0.1:8765/" }],
  ["desktop_run", { command: "sleep 4" }],
  ["desktop_click", { x: 640, y: 500 }],
  ["desktop_type", { text: bot.marker }],
  ["desktop_run", { command: "sleep 1; tail -n 1 ~/work/requests.log" }],
];

/** A build started in the browser app, which should run on a fresh computer. */
const BUILD = { prompt: "Build the page for probe gamma", command: "hostname; pwd" };

/** Plays each bot's steps and keeps the tool results it is sent back. */
const provider = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  let input = {};
  try {
    input = JSON.parse(body || "{}");
  } catch {
    // Not a chat request.
  }
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/tags") {
    const model = "fixture-model:latest";
    return res.end(JSON.stringify({ models: [{ name: model, model }] }));
  }
  if (req.url !== "/api/chat") {
    return res.end(
      JSON.stringify({
        model_info: { "llama.context_length": 65536 },
        details: { family: "llama" },
        capabilities: ["tools"],
      }),
    );
  }
  const text = JSON.stringify(input.messages || []);
  const bot = BOTS.find(({ name }) => text.includes(`probe for bot ${name}`));
  const tools = (input.tools || []).map((tool) => tool.function?.name);
  const message = { role: "assistant", content: "The probe is done." };
  if (bot && tools.includes("desktop_run")) {
    const plan = steps(bot);
    bot.step ??= 0;
    if (bot.step > 0) bot.lastMessages = text;
    if (bot.step < plan.length) {
      const [name, args] = plan[bot.step];
      bot.step += 1;
      bot.startedAt ??= Date.now();
      message.content = "";
      message.tool_calls = [{ function: { name, arguments: args } }];
    }
  }
  if (text.includes(BUILD.prompt) && tools.includes("run_command")) {
    if (BUILD.asked) BUILD.result ??= text;
    else {
      BUILD.asked = true;
      message.content = "";
      message.tool_calls = [
        { function: { name: "run_command", arguments: { command: BUILD.command } } },
      ];
    }
  }
  res.end(
    JSON.stringify({
      model: input.model,
      message,
      done: true,
      done_reason: "stop",
      prompt_eval_count: 20,
      eval_count: 10,
    }),
  );
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const env = {
  PATH: process.env.PATH,
  HOME: dir,
  LANG: "en_US.UTF-8",
  TMPDIR: os.tmpdir(),
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_USER_DATA_DIR: profile,
  COWORK_HEADLESS: "1",
  ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
};

/** Saves the two bots before the daemon starts, as the app would have. */
function createBots() {
  const script = `
    const { DatabaseManager } = require(${JSON.stringify(path.join(root, "dist/daemon/electron/database/schema.js"))});
    const { AgentRoleStore } = require(${JSON.stringify(path.join(root, "dist/daemon/electron/agents/AgentRoleRepository.js"))});
    const database = new DatabaseManager();
    const roles = new AgentRoleStore(database.getDatabase());
    const ids = ${JSON.stringify(BOTS.map(({ name }) => name))}.map((name) =>
      roles.create({ name, displayName: name, capabilities: ["code"], worksOn: "own_desktop" }).id);
    console.log("BOT_IDS " + JSON.stringify(ids));
    database.close();
    process.exit(0);`;
  const output = execFileSync(process.execPath, ["-e", script], { cwd: root, env }).toString();
  const ids = JSON.parse(output.match(/BOT_IDS (.*)/)[1]);
  BOTS.forEach((bot, index) => (bot.id = ids[index]));
}

/** The running desktops of this smoke's profile only. */
function runningDesktops() {
  const key = createHash("sha256").update(fs.realpathSync(profile)).digest("hex").slice(0, 32);
  return execFileSync(runtime, [
    "ps",
    "--filter",
    `label=cowork.profile=${key}`,
    "--format",
    "{{.Names}}",
  ])
    .toString()
    .split(/\s+/)
    .filter(Boolean);
}

/** What the page inside a bot's desktop last had in its field. */
function typedOn(bot) {
  const name = runningDesktops().find((candidate) => candidate === bot.container);
  return execFileSync(runtime, ["exec", name, "tail", "-n", "1", "/home/bot/work/requests.log"])
    .toString()
    .match(/typed\?v=(\S*)/)?.[1];
}

/** A person watches the bot's desktop in the browser app, takes it over and hands it back. */
async function useInBrowserApp(bot, origin, code) {
  const { chromium } = require("playwright");
  browser = await chromium.launch({
    executablePath: process.env.COWORK_WEB_UI_BROWSER_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15_000);
  const sockets = [];
  page.on("websocket", (socket) => sockets.push(new URL(socket.url())));
  const consoleLines = [];
  page.on("console", (message) => consoleLines.push(message.text().slice(0, 300)));
  page.on("pageerror", (error) => consoleLines.push(String(error).slice(0, 300)));
  const shot = async (name) => {
    if (!process.env.COWORK_QA_SCREENSHOTS) return;
    fs.mkdirSync(process.env.COWORK_QA_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.COWORK_QA_SCREENSHOTS, `${name}.png`) });
  };
  try {
    await page.goto(`${origin}/app/#pair=${code}`);
    await page.getByRole("button", { name: "Skip onboarding" }).click();
    const notice = page.getByRole("dialog", { name: "Before you start", exact: true });
    await notice.getByRole("button", { name: "I understand the risks", exact: true }).click();
    await page.getByText(`Desktop ${bot.name}`, { exact: true }).first().click();
    const panel = page.getByRole("complementary", { name: "Task computer", exact: true });
    await panel.getByRole("button", { name: "Open desktop" }).click();

    const dialog = page.getByRole("dialog", { name: bot.name });
    const canvas = dialog.locator("canvas");
    await canvas.waitFor({ state: "visible" });
    await dialog.getByText("Opening the screen…").waitFor({ state: "detached" });
    await sleep(1500);
    await shot("watching");
    const type = async (text) => {
      await canvas.click({ position: { x: 1100, y: 487 } });
      await page.keyboard.type(text, { delay: 40 });
      await sleep(1000);
    };
    await type("watching");
    assert.equal(typedOn(bot), bot.marker, "Watching must not type.");

    await dialog.getByRole("button", { name: "Take over" }).click();
    await dialog.locator(".is-controlling").waitFor();
    await sleep(1000);
    await type("-person");
    await shot("in-control");
    assert.equal(typedOn(bot), `${bot.marker}-person`, "The person types after taking over.");

    await dialog.getByRole("button", { name: "Hand back" }).click();
    await dialog.locator(".is-controlling").waitFor({ state: "detached" });
    await dialog.getByText("Opening the screen…").waitFor({ state: "detached" });
    await type("-after");
    assert.equal(typedOn(bot), `${bot.marker}-person`, "Handing back ends the person's control.");
    assert.ok(
      sockets.every((url) => url.origin === origin.replace("http", "ws")),
      "The page talks to CoWork's own address only.",
    );
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.getByText("Chat", { exact: true }).first().click();
    await page.getByRole("button", { name: "Show panel" }).click();
    const section = page.getByRole("region", { name: "Computer", exact: true });
    await section.getByRole("button", { name: "Open desktop" }).waitFor();
    await sleep(1000);
    assert.equal(await page.getByText("Action unavailable in this browser").count(), 0);
    await shot("conversation");
    await chooseComputers(page, shot);
  } catch (error) {
    await shot("failed");
    console.error(consoleLines.slice(-20).join("\n"));
    throw error;
  } finally {
    await browser.close();
  }
}

async function until(done, message) {
  for (let i = 0; i < 60; i++) {
    if (done()) return;
    await sleep(500);
  }
  assert.fail(message);
}

/** A person starts a build on a fresh computer and creates a bot that works on one. */
async function chooseComputers(page, shot) {
  // Build is in the Calm style.
  await page.evaluate(async () => {
    const appearance = await window.electronAPI.getAppearanceSettings();
    await window.electronAPI.saveAppearanceSettings({ ...appearance, visualTheme: "calm" });
  });
  await page.reload();
  const main = page.getByRole("navigation", { name: "Main", exact: true });
  await main.getByRole("button", { name: "More", exact: true }).click();
  await main.getByRole("menuitem", { name: "Build", exact: true }).click();
  await page.getByLabel("Task computer").selectOption("bot-desktop");
  await page.getByRole("button", { name: /^Permission access mode/ }).click();
  await page.getByRole("menuitemradio", { name: /Full access/ }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByText(/can run at once on this server|One can run at a time/).waitFor();
  await page.getByLabel("Describe what to build").fill(BUILD.prompt);
  await shot("build");
  await page.getByRole("button", { name: "Start building" }).click();
  await until(() => BUILD.result, "The build did not run its command.");
  await shot("building");
  assert.match(BUILD.result, /bot-desktop\\+n\/home\/bot\/work/, "The build runs on its computer.");
  await until(() => runningDesktops().length === BOTS.length, "The build's computer was kept.");

  await main.getByRole("button", { name: "Bots", exact: true }).click();
  await page.getByRole("button", { name: "New bot" }).first().click();
  const form = page.getByRole("dialog", { name: "New bot" });
  await form.getByLabel("Name").fill("Gamma");
  await form.getByLabel("Works on").selectOption("own_desktop");
  await form.getByLabel("Computer execution").selectOption("bot-desktop");
  await form.getByLabel("Keep this computer").selectOption("task");
  await shot("new-bot");
  await form.getByRole("button", { name: "Create bot" }).click();
  await form.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit Gamma" }).first().click();
  const edit = page.getByRole("dialog", { name: "Edit bot" });
  assert.equal(await edit.getByLabel("Works on").inputValue(), "own_desktop");
  assert.equal(await edit.getByLabel("Computer execution").inputValue(), "bot-desktop");
  await edit.getByLabel("Works on").selectOption("off");
  await edit.getByRole("button", { name: "Save" }).click();
  await edit.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit Gamma" }).first().click();
  await edit.getByLabel("Works on").waitFor();
  assert.equal(await edit.getByLabel("Works on").inputValue(), "off");
  assert.equal(await page.getByText("Action unavailable in this browser").count(), 0);
}

let browser;
let child;
let client;
let log = "";
const exited = () => child.exitCode !== null || child.signalCode !== null;

async function main() {
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  createBots();
  const port = await freePort();
  child = spawn(
    process.execPath,
    [daemonEntry, "--headless", "--enable-control-plane", "--import-env-settings"],
    {
      cwd: root,
      env: {
        ...env,
        COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
        COWORK_CONTROL_PLANE_PORT: String(port),
        COWORK_IMPORT_ENV_SETTINGS: "1",
        COWORK_WEB_ENABLED: "1",
        COWORK_LLM_PROVIDER: "ollama",
        OLLAMA_BASE_URL: `http://127.0.0.1:${provider.address().port}`,
        OLLAMA_MODEL: "fixture-model",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (log += data));
  const startBy = Date.now() + 30_000;
  let token;
  while (!(token && log.includes("Control Plane listening:"))) {
    assert.ok(!exited() && Date.now() < startBy, "The daemon did not start.");
    await sleep(100);
    token = log.match(/Control Plane token: (\S+)/)?.[1];
  }
  client = new BoundedControlPlaneClient({
    url: `ws://127.0.0.1:${port}`,
    token,
    deviceName: "bot-desktop-smoke",
  });
  await client.connect(Date.now() + 5000);
  const request = (method, params) => client.request(method, params, Date.now() + 15_000);
  const created = await request("workspace.create", { name: "Bot desktops", path: workspace });
  const workspaceId = created.workspace?.id || created.id;
  await Promise.all(
    BOTS.map(async (bot) => {
      const task = await request("task.create", {
        title: `Desktop ${bot.name}`,
        prompt: `Run the desktop probe for bot ${bot.name}.`,
        workspaceId,
        assignedAgentRoleId: bot.id,
        agentConfig: { permissionMode: "bypass_permissions", accessProfileId: "full_access" },
      });
      bot.taskId = task.taskId || task.task?.id;
    }),
  );

  const doneBy = Date.now() + TIMEOUT_MS;
  let most = 0;
  while (!BOTS.every((bot) => bot.lastMessages && bot.step === steps(bot).length)) {
    assert.ok(!exited() && Date.now() < doneBy, "The bots did not finish their probes in time.");
    most = Math.max(most, runningDesktops().length);
    await sleep(500);
  }
  // The last tool result arrives with the request after the last step.
  await sleep(3000);
  for (const bot of BOTS) {
    const other = BOTS.find((candidate) => candidate !== bot);
    assert.ok(!bot.lastMessages.includes("not ready yet"), `${bot.name}: no desktop service`);
    assert.match(bot.lastMessages, new RegExp(`typed\\?v=${bot.marker} HTTP`), bot.name);
    assert.ok(!bot.lastMessages.includes(`typed?v=${other.marker} `), `${bot.name} saw the other`);
  }
  assert.equal(most, 2, "Both desktops should run at once.");
  console.log("Two bots used their own desktops at once in the daemon.");

  const [bot] = BOTS;
  bot.container = runningDesktops().find((name) =>
    execFileSync(runtime, ["exec", name, "cat", "/home/bot/work/requests.log"])
      .toString()
      .includes(bot.marker),
  );
  // The bot's own conversation shows its computer in the bot's panel.
  await request("task.create", {
    title: "Chat",
    prompt: "Hello.",
    workspaceId,
    assignedAgentRoleId: bot.id,
    agentConfig: { botConversation: true },
  });
  const { code } = await request("web.pair", {});
  await useInBrowserApp(bot, `http://127.0.0.1:${port}`, code);
  console.log("A person watched, took over and handed back a desktop in the browser app.");
  console.log(
    "A build ran on a fresh computer and a bot was given one, both from the browser app.",
  );
}

main()
  .catch((error) => {
    process.exitCode = 1;
    console.error(error);
    console.error(log.slice(-(Number(process.env.COWORK_QA_LOG_CHARS) || 4000)));
    for (const bot of BOTS) console.error(bot.name, bot.step, bot.lastMessages?.slice(-300));
  })
  .finally(async () => {
    client?.close();
    if (child && !exited()) {
      child.kill("SIGTERM");
      for (let i = 0; i < 300 && !exited(); i++) await sleep(100);
      if (!exited()) child.kill("SIGKILL");
    }
    const left = runningDesktops();
    if (left.length > 0) {
      process.exitCode = 1;
      console.error("Desktops still running after the daemon stopped:", left);
      execFileSync(runtime, ["rm", "--force", ...left]);
    } else console.log("No desktop was left running.");
    provider.closeAllConnections();
    provider.close();
    if (process.exitCode) console.error("Kept for inspection:", dir);
    else fs.rmSync(dir, { recursive: true, force: true });
  });
