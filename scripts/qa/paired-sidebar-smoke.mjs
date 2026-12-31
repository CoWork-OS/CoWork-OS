// node scripts/qa/drive-desktop.mjs scripts/qa/paired-sidebar-smoke.mjs --shots=/tmp/paired-sidebar
// Needs build:electron, build:react and build:daemon. The other computer is a real headless
// daemon on loopback with a scripted Ollama. Its person starts sessions there; this desktop
// lists them, answers what they ask, and keeps them while that computer is off.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPairedDaemon, pairDaemon } from "./paired-daemon.mjs";
import { BoundedControlPlaneClient } from "./run_battery.cjs";

export const id = "qa-studio";
export const name = "Studio PC";
export const TITLES = {
  approval: "Save the review proof",
  question: "Choose a venue",
  running: "Index the archive",
  done: "Write the release note",
};
const COMMAND = "printf 'reviewed' > review-proof.txt";

/** Ollama that asks to run a command, asks a question, or keeps a session busy. */
async function startScriptedOllama() {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const asked = new Set();
  const server = http.createServer(async (req, res) => {
    const json = (body) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };
    if (req.url === "/api/tags")
      return json({ models: [{ name: "fixture-model:latest", model: "fixture-model:latest" }] });
    if (req.url !== "/api/chat")
      return json({ model_info: { "llama.context_length": 32768 }, details: { family: "llama" } });
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    const offers = (tool) => input.tools?.some((entry) => entry.function?.name === tool);
    const message = { role: "assistant", content: "It is done." };
    const call = (key, tool, args) => {
      if (asked.has(key) || !offers(tool)) return;
      asked.add(key);
      message.content = "";
      message.tool_calls = [{ function: { name: tool, arguments: args } }];
    };
    // Prompts also name other recent sessions, so go by what was asked for last.
    const request = String(input.messages?.findLast((entry) => entry.role === "user")?.content);
    const [wanted] = [TITLES.running, "review-proof.txt", TITLES.question]
      .filter((text) => request.includes(text))
      .sort((a, b) => request.lastIndexOf(b) - request.lastIndexOf(a));
    if (wanted === TITLES.running) await held;
    else if (wanted === "review-proof.txt") call("run", "run_command", { command: COMMAND });
    else if (wanted === TITLES.question)
      call("ask", "request_user_input", {
        questions: [
          {
            id: "venue",
            header: "Venue",
            question: "Which venue should I book?",
            options: [
              { label: "Harbour hall", description: "Seats 80" },
              { label: "Library", description: "Seats 40" },
            ],
          },
        ],
      });
    json({
      model: input.model,
      message,
      done: true,
      done_reason: "stop",
      prompt_eval_count: 20,
      eval_count: 10,
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    release,
    close() {
      release();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** The other computer, with a folder and a person of its own who starts sessions there. */
export async function startOtherComputer(dir) {
  const model = await startScriptedOllama();
  const daemon = await createPairedDaemon({ dir, modelUrl: model.url });
  const folder = path.join(dir, "workspace");
  fs.mkdirSync(folder, { recursive: true });
  let client;
  let workspace;
  const other = {
    daemon,
    folder,
    model,
    request: (method, params) => client.request(method, params, Date.now() + 10_000),
    async signIn() {
      client = new BoundedControlPlaneClient({
        url: daemon.url,
        token: daemon.token,
        deviceName: "studio-person",
      });
      await client.connect(Date.now() + 10_000);
    },
    async start(title, prompt = `${title}.`, extra = {}) {
      workspace ??= (await other.request("workspace.create", { name: "Studio", path: folder }))
        .workspace;
      const { task, taskId } = await other.request("task.create", {
        title,
        prompt,
        workspaceId: workspace.id,
        ...extra,
      });
      return taskId ?? task.id;
    },
    /** Wait until the session there is in the wanted state. */
    async until(taskId, matches) {
      let task;
      for (let i = 0; i < 300; i++) {
        ({ task } = await other.request("task.get", { taskId }));
        if (matches(task)) return task;
        await delay(100);
      }
      throw new Error(`Still ${task.status} (${task.terminalStatus}): ${task.title}`);
    },
    async close() {
      client?.ws?.terminate();
      await daemon.stop();
      await model.close();
    },
  };
  await daemon.start();
  await other.signIn();
  return other;
}

/** One session of each kind: finished, running, waiting for an approval, and for an answer. */
export async function startSessions(other) {
  const ids = {};
  ids.done = await other.start(TITLES.done);
  await other.until(ids.done, (task) => task.status === "completed");
  ids.approval = await other.start(
    TITLES.approval,
    `Run this command once to create the requested file: ${COMMAND}`,
    { shellAccess: true },
  );
  await other.until(ids.approval, (task) => task.terminalStatus === "awaiting_approval");
  // Sessions ask questions while they plan.
  ids.question = await other.start(TITLES.question, undefined, {
    agentConfig: { executionMode: "plan", allowUserInput: true },
  });
  await other.until(ids.question, (task) => task.terminalStatus === "needs_user_action");
  // Last, because a computer asks its local model one thing at a time and this one keeps it busy.
  ids.running = await other.start(TITLES.running);
  await other.until(ids.running, (task) => ["planning", "executing"].includes(task.status));
  return ids;
}

export async function pairAndConnect(page, other) {
  await pairDaemon(page, { id, name, url: other.daemon.url, token: other.daemon.token });
  const connected = await page.evaluate((device) => window.electronAPI.connectDevice(device), id);
  assert.ok(connected.ok, connected.error);
}

export default async function run({ page, profile, shot, seeded }) {
  const errors = [];
  page.on("console", (entry) => {
    if (entry.type() === "error") errors.push(entry.text());
  });
  const crashes = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  const other = await startOtherComputer(path.join(profile, "second-host"));
  const row = (title) => page.locator("[data-task-id]", { hasText: title });
  const shows = (title, text) =>
    row(title).filter({ hasText: text }).first().waitFor({ timeout: 20_000 });
  const waiting = () =>
    page.evaluate(async () =>
      (await window.electronAPI.listAttention()).items
        .filter((item) => item.place?.kind === "remote")
        .map((item) => `${item.title} on ${item.place.label}`)
        .sort(),
    );
  try {
    const ids = await startSessions(other);
    const localRows = await page.locator("[data-task-id]").count();
    await pairAndConnect(page, other);

    // They join the list, each with its computer's name, and what waits is counted once.
    for (const title of Object.values(TITLES)) await shows(title, name);
    assert.equal(await page.locator("[data-task-id]").count(), localRows + 4);
    await shows(TITLES.approval, "Approval needed");
    assert.deepEqual(await waiting(), [
      `${TITLES.question} on ${name}`,
      `${TITLES.approval} on ${name}`,
    ]);
    await shot("sidebar");

    // An approval is answered from here, once, and that computer runs the command.
    const proof = path.join(other.folder, "review-proof.txt");
    await row(TITLES.approval).click();
    const card = page.locator(".session-approval-inline");
    await card.getByText(COMMAND, { exact: true }).waitFor({ timeout: 20_000 });
    assert.deepEqual(await card.locator(".session-approval-actions button").allInnerTexts(), [
      "Deny once",
      "Allow once",
    ]);
    assert.equal(fs.existsSync(proof), false);
    await shot("approval");
    await card.getByRole("button", { name: "Allow once" }).click();
    await card.waitFor({ state: "detached", timeout: 20_000 });
    for (let i = 0; i < 100 && !fs.existsSync(proof); i++) await delay(100);
    assert.equal(fs.readFileSync(proof, "utf8"), "reviewed");
    await other.until(ids.approval, (task) => task.terminalStatus !== "awaiting_approval");
    await page.waitForFunction(
      async () => (await window.electronAPI.listAttention()).items.length === 1,
    );

    // A question answered on that computer leaves this one too.
    await row(TITLES.question).click();
    await page.getByText("Which venue should I book?").first().waitFor({ timeout: 20_000 });
    const venue = page.locator(".input-request-option", { hasText: "Harbour hall" });
    await venue.waitFor();
    await shot("question");
    const { inputRequests } = await other.request("input_request.list", {
      taskId: ids.question,
      status: "pending",
    });
    await other.request("input_request.respond", {
      requestId: inputRequests[0].id,
      status: "submitted",
      answers: { venue: { optionLabel: "Library" } },
    });
    await venue.waitFor({ state: "detached", timeout: 20_000 });
    await other.until(ids.question, (task) => task.terminalStatus !== "needs_user_action");
    await page.waitForFunction(
      async () => (await window.electronAPI.listAttention()).items.length === 0,
    );

    // Hiding the computer takes only its sessions out of the list, and is remembered.
    const filter = page.getByRole("button", { name: "Filter sessions" });
    await filter.click();
    const toggle = page.getByRole("button", { name: `On ${name}` });
    await shot("filter");
    await toggle.click();
    await row(TITLES.done).waitFor({ state: "detached" });
    assert.equal(await page.locator("[data-task-id]").count(), localRows);
    await toggle.click();
    await shows(TITLES.done, name);
    await filter.click();

    // Switched off: the last known state stays, and nothing looks as if it runs.
    await row(TITLES.running).click();
    await page.getByText(`On ${name}`, { exact: true }).first().waitFor({ timeout: 20_000 });
    const looksRunning = () => row(TITLES.running).first().getAttribute("class");
    assert.match(await looksRunning(), /task-item-running/);
    await other.daemon.stop({ crash: true });
    await shows(TITLES.running, "Offline");
    assert.doesNotMatch(await looksRunning(), /task-item-running/);
    await page.getByText(`${name} is offline`).first().waitFor();
    assert.equal(await page.getByTestId("session-header-status").count(), 0);
    await shot("offline");

    // Back: it is read again without a click, and the next session shows up by itself.
    await other.daemon.start();
    await other.signIn();
    await other.start("Plan the next issue");
    await shows("Plan the next issue", name);
    assert.equal(await row(TITLES.done).filter({ hasText: "Offline" }).count(), 0);
    await shot("back");

    // No longer paired: its sessions stay there and leave this list. Local ones never changed.
    await page.evaluate(async (device) => {
      const settings = await window.electronAPI.getControlPlaneSettings();
      await window.electronAPI.saveControlPlaneSettings({
        managedDevices: settings.managedDevices.filter((entry) => entry.id !== device),
        savedRemoteDevices: (settings.savedRemoteDevices ?? []).filter(
          (entry) => entry.id !== device,
        ),
      });
    }, id);
    await row(TITLES.done).waitFor({ state: "detached", timeout: 20_000 });
    assert.equal(await page.locator("[data-task-id]").count(), localRows);
    assert.ok(seeded.tasks.length > 0);
    assert.deepEqual(crashes, []);
    assert.deepEqual(
      errors.filter((text) => /remote session|maximum update/i.test(text)),
      [],
    );
  } finally {
    await other.close();
  }
}
