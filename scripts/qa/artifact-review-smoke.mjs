// Real Electron, real file tools, a disposable workspace and a loopback-only model fixture.
// Run npm run build:electron and npm run build:react first.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { launchCoworkDesktop, closeDisposableDesktop } from "./electron-launch.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-artifact-review-test-")));
const profile = path.join(cwd, "profile"),
  folder = path.join(cwd, "Studio"),
  home = path.join(cwd, "home");
for (const dir of [profile, folder, home]) fs.mkdirSync(dir, { mode: 0o700 });
const screenDir = process.env.COWORK_QA_SCREENSHOTS;
// Share only the installed presentation dependency, never a desktop profile or settings.
const testBundledRenderer = process.env.COWORK_QA_BUNDLED_RENDERER === "1";
if (testBundledRenderer) {
  const relative = ".cache/codex-runtimes/codex-primary-runtime/dependencies/node";
  const runtime = path.join(os.homedir(), relative),
    link = path.join(home, relative);
  assert(fs.existsSync(path.join(runtime, "node_modules/@oai/artifact-tool/package.json")));
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(runtime, link, "dir");
}
const model = "review-fixture";
const env = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: cwd,
  SystemRoot: process.env.SystemRoot || "",
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_SKIP_ENV_FILE: "1",
  COWORK_DISABLE_UPDATE_CHECK: "1",
  COWORK_STARTUP_QUIET: "1",
  COWORK_TEST_HIDE_MAIN_WINDOW: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
};
Object.assign(process.env, env);
delete process.env.COWORK_PROFILE;
delete process.env.COWORK_PROFILE_ID;
const digest = (data) => createHash("sha256").update(data).digest("hex");
const stored = (name) => fs.readFileSync(path.join(folder, name), "utf8");
const runs = [];
let active, app, page;

function scenario(file, repair, clean = false) {
  const csv = file.endsWith(".csv");
  const good = csv
    ? "item,quantity,unit_cost,total\nLinen,4,36,144\nCeramics,3,28,84\n"
    : "# Spring collection\n\nReorder linen first. The studio needs four rolls for April.\n";
  const bad = csv
    ? good.replace("144", "128")
    : good.replace("four rolls", "[insert number] rolls");
  const entry = {
    file,
    repair,
    good,
    bad,
    clean,
    csv,
    calls: [],
    writes: [],
    feedback: [],
    checked: false,
  };
  runs.push(entry);
  active = entry;
  return entry;
}

function officeScenario(file, toolName, outputs, args, repair) {
  const run = scenario(file, !!repair, !repair);
  Object.assign(run, { toolName, outputs, args, revised: repair });
  return run;
}

function exportFixture(file, name = file) {
  const bytes = fs.readFileSync(path.join(folder, file));
  if (screenDir) {
    fs.mkdirSync(path.join(screenDir, "examples"), { recursive: true });
    fs.writeFileSync(path.join(screenDir, "examples", name), bytes);
  }
  return digest(bytes);
}

let providerError;
const provider = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    providerError = error;
    res.writeHead(500);
    res.end();
  });
});
async function handleRequest(req, res) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  function json(value) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  }
  if (req.url === "/v1/models") return json({ data: [{ id: model, object: "model" }] });
  if (req.url !== "/v1/chat/completions" || !active) {
    res.writeHead(404);
    res.end();
    return;
  }
  const body = JSON.parse(raw);
  const text = JSON.stringify(body.messages);
  const tools = new Set((body.tools ?? []).map((t) => t.function?.name));
  const run = active;
  const planning = /create an execution plan/i.test(text);
  const messages = body.messages
    .filter((m) => m.role === "user")
    .map((m) => JSON.stringify(m.content));
  const feedback = messages.filter((m) => m.includes("Local artifact inspection"));
  const finding =
    run.toolName === "create_document"
      ? "A written calculation appears inconsistent"
      : run.toolName
        ? "Requested 3 slides · Found 2"
        : run.html
          ? "The page has no descriptive title"
          : run.csv
            ? "Row 2 · The total disagrees"
            : "Paragraph 2 · There appears to be placeholder text";
  const instruction = feedback.find((m) => m.includes(finding) && m.includes("Check now"));
  run.calls.push({
    planning,
    writer: tools.has("write_file"),
    editor: tools.has("edit_file"),
    feedback: feedback.length,
  });
  const reply = (message, finish_reason = "stop") =>
    json({
      id: "review-" + run.calls.length,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason }],
      usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
    });
  const tool = (name, args) =>
    reply(
      {
        content: null,
        tool_calls: [
          {
            id: "file_" + runs.length + "_" + run.calls.length,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      },
      "tool_calls",
    );
  if (planning)
    return reply({
      content: JSON.stringify({
        description: "Prepare the deliverable.",
        steps: [
          {
            id: "1",
            description: run.toolName
              ? "Use " +
                run.toolName +
                " to create " +
                run.outputs.join(" and ") +
                " in the workspace."
              : "Write " + run.file + " in the workspace.",
            kind: "primary",
            status: "pending",
          },
        ],
      }),
    });
  if (run.toolName) {
    if (!tools.size && !run.writes.length)
      return reply({ content: "Prepare the requested files in the local workspace." });
    if (!run.writes.length && tools.has(run.toolName)) {
      run.writes.push("first");
      return tool(run.toolName, run.args);
    }
    if (instruction) run.feedback.push(instruction);
    if (feedback.some((m) => m.includes("earlier finding cleared"))) run.checked = true;
    if (run.revised && instruction && run.writes.length === 1 && tools.has(run.toolName)) {
      run.drafts = new Map(run.outputs.map((file) => [file, exportFixture(file, "draft-" + file)]));
      run.writes[0] = run.drafts.get(run.file);
      run.writes.push("revised");
      return tool(run.toolName, run.revised);
    }
    if (run.writes.length && !tools.has("write_file") && tools.has("get_file_info")) {
      run.details ??= 0;
      if (run.details < run.outputs.length)
        return tool("get_file_info", { path: run.outputs[run.details++], inspectArtifact: true });
    }
    if (/VERDICT: PASS/.test(text))
      return reply({ content: "VERDICT: PASS\nThe requested work was saved." });
    // The existing read-only verifier requires a literal OK after its file reads.
    if (run.details && !run.verified && !tools.has("write_file") && tools.has("get_file_info")) {
      run.verified = true;
      return reply({ content: "OK" });
    }
    if (!run.writes.length)
      console.error(
        "Expected",
        run.toolName,
        "offered",
        Array.from(tools).filter((t) => t.includes("create")),
      );
    if (run.checked && run.file.endsWith(".pptx"))
      return reply({
        content:
          "The three slides cover the April order, its €144 cost, and the decision to reserve the linen by Friday.",
      });
    if (run.checked && run.file.endsWith(".docx"))
      return reply({
        content:
          "The [Word note](order-note.docx) and [PDF](order-note.pdf) now show **€144 for four rolls** at €36 each. Reserve the linen by Friday.",
      });
    if (run.file.endsWith(".xlsx") && run.writes.length)
      return reply({
        content:
          "The four rolls cost **144**. The formula in C2 updates the total if you change the quantity or unit cost.",
      });
    return reply({ content: "Saved " + run.outputs.join(" and ") + " for the studio." });
  }
  if (!run.writes.length && tools.has("write_file")) {
    const content = run.clean ? run.good : run.bad;
    run.writes.push(digest(content));
    return tool("write_file", { path: run.file, content });
  }
  if (instruction) run.feedback.push(instruction);
  if (feedback.some((m) => m.includes("earlier finding cleared"))) run.checked = true;
  // Simulate the person editing the workspace while the last response is in flight.
  // The change must invalidate the check, even when a correction is about to run.
  if (
    run.outsideEdit &&
    run.writes.length &&
    !run.externalSaved &&
    body.messages.some(
      (message) =>
        message.role === "tool" && message.tool_call_id?.startsWith("file_" + runs.length + "_"),
    )
  ) {
    assert.equal(stored(run.file), run.clean ? run.good : run.bad);
    fs.writeFileSync(path.join(folder, run.file), run.outsideEdit, "utf8");
    run.externalSaved = true;
    if (run.repair && instruction) {
      run.requestedStaleWrite = true;
      return tool("write_file", { path: run.file, content: run.good });
    }
  }
  if (run.requestedStaleWrite) {
    return reply({
      content: "The file changed while I was checking it. I left the newer version in place.",
    });
  }
  // No repair unless the real runtime located this planted error and requested a correction.
  if (
    run.repair &&
    instruction &&
    run.writes.length === 1 &&
    (tools.has("edit_file") || tools.has("write_file"))
  ) {
    assert.equal(stored(run.file), run.bad);
    run.writes.push(digest(run.good));
    exportFixture(run.file, "draft-" + run.file);
    if (run.html) return tool("write_file", { path: run.file, content: run.good });
    if (tools.has("edit_file"))
      return tool("edit_file", {
        file_path: run.file,
        old_string: run.csv ? "128" : "[insert number]",
        new_string: run.csv ? "144" : "four",
      });
    return tool("write_file", { path: run.file, content: run.good });
  }
  if (/VERDICT: PASS/.test(text))
    return reply({ content: "VERDICT: PASS\nThe requested file was saved." });
  if (
    tools.has("read_file") &&
    !run.read &&
    run.writes.length &&
    !run.completed &&
    text.includes("Verification step")
  ) {
    run.read = true;
    return tool("read_file", { path: run.file });
  }
  run.completed = true;
  if (run.checked && run.html)
    return reply({
      content:
        "The purchase note is ready. I added a descriptive page title and a mobile viewport.",
    });
  if (run.checked && run.csv)
    return reply({
      content: "The corrected order totals **228**. Linen accounts for 144 and ceramics for 84.",
    });
  if (run.checked)
    return reply({
      content: "Reorder linen first. The brief now specifies the four rolls needed for April.",
    });
  return reply({ content: "Saved the spring collection file as \u0060" + run.file + "\u0060." });
}

function seed() {
  const compiled = path.join(root, "dist/electron/electron");
  const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
  const { WorkspaceStore } = require(path.join(compiled, "database/repositories.js"));
  const { SecureSettingsRepository } = require(
    path.join(compiled, "database/SecureSettingsRepository.js"),
  );
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    const settings = new SecureSettingsRepository(db);
    settings.save("pulse", { consentState: "disabled", revision: 1 });
    settings.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      visualTheme: "warm",
      themeMode: process.env.COWORK_QA_DARK ? "dark" : "light",
      homeResearchVaultEnabled: false,
      homeNextActionsEnabled: false,
    });
    return new WorkspaceStore(db).create("Maré Studio", folder, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
  } finally {
    manager.close();
  }
}
async function until(get, label, timeout = 60000) {
  const end = Date.now() + timeout;
  do {
    if (providerError) throw providerError;
    const found = await get();
    if (found) return found;
    await delay(120);
  } while (Date.now() < end);
  throw new Error("Timed out waiting for " + label);
}
async function launch() {
  app = await launchCoworkDesktop(_electron, {
    root,
    env,
    args: [
      "--user-data-dir=" + profile,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
    timeout: 60000,
  });
  if (process.env.COWORK_QA_DEBUG) {
    const out = fs.createWriteStream(process.env.COWORK_QA_DEBUG, { flags: "a" });
    app.process().stdout?.pipe(out);
    app.process().stderr?.pipe(out);
  }
  page = await until(
    () => app.windows().find((w) => w.url().includes("/renderer/index.html")),
    "desktop",
  );
  assert.equal(fs.realpathSync(await app.evaluate(({ app }) => app.getPath("userData"))), profile);
  page.setDefaultTimeout(15000);
  await page.waitForFunction(
    () => window.electronAPI?.getTask && document.querySelector(".sidebar,.sidebar-rail"),
  );
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("/renderer/index.html"),
    );
    win?.setContentSize(1400, 880);
  });
}
async function shutdown() {
  if (!app) return;
  const disposable = app;
  app = undefined;
  await closeDisposableDesktop(disposable);
}
const getTask = (id) => page.evaluate((id) => window.electronAPI.getTask(id), id);
const getEvents = (id) => page.evaluate((id) => window.electronAPI.getTaskEvents(id), id);
async function create(workspaceId, title, prompt) {
  const task = await page.evaluate((opts) => window.electronAPI.createTask(opts), {
    workspaceId,
    title,
    prompt,
    generateTitle: false,
    budgetTokens: 100000,
    agentConfig: {
      executionMode: "execute",
      executionModeSource: "user",
      permissionMode: "accept_edits",
      qualityPasses: 1,
      reviewPolicy: "off",
      shellAccess: false,
      retainMemory: false,
    },
  });
  assert(task.id);
  active.id = task.id;
  return task.id;
}
async function check(id, run, previousRun) {
  const result = await until(
    async () => {
      const row = await getTask(id);
      return (
        row &&
        (!previousRun || row.runId !== previousRun) &&
        ["completed", "failed", "cancelled", "blocked", "paused"].includes(row.status) &&
        row
      );
    },
    "terminal state for " + run.file,
    75000,
  );
  run.outcome = result.terminalStatus;
  const events = await getEvents(id);
  const reviews = events
    .flatMap((event) => event.payload.artifactReviews || [])
    .filter((r) => r.path === run.file);
  const review = reviews.at(-1);
  if (run.toolName) {
    assert.equal(
      run.writes.length,
      run.repair ? 2 : 1,
      JSON.stringify(events.flatMap((e) => e.payload.artifactReviews || [])),
    );
    for (const file of run.outputs) {
      const row = events
        .flatMap((e) => e.payload.artifactReviews ?? [])
        .find((r) => r.path === file);
      assert(row, "No check for " + file);
      const sha = exportFixture(file);
      if (file === run.file) run.writes[run.writes.length - 1] = sha;
      console.log(file, sha.slice(0, 12), row.scope, row.findings, row.limit ?? "");
      assert.equal(row.sha256, sha);
      const emitted = events
        .filter((e) => e.payload?.path === file && e.payload?.sha256)
        .map((e) => e.payload.sha256);
      assert.equal(emitted.at(-1), sha, "Generator receipt must match saved " + file);
      if (run.drafts) {
        assert.equal(row.resolved?.sha256, run.drafts.get(file));
        assert(emitted.includes(run.drafts.get(file)));
      }
      if (run.toolName === "create_document") {
        assert.equal(row.resolved?.findings[0].code, "equation");
        assert.match(row.scope, /1 written calculation checked/);
        assert.match(row.scope, /2 source figures found in export/);
        assert(run.checked);
      }
      assert.deepEqual(row.findings, []);
      assert.equal(row.limit, undefined);
      if (file.endsWith(".xlsx")) assert.match(row.scope, /1 arithmetic check/);
      if (file.endsWith(".pptx")) {
        assert.match(row.scope, /3 of 3 slides/);
        assert.match(row.scope, /2 source figures found in export/);
        if (testBundledRenderer) {
          assert.match(row.scope, /3 previews checked for blank slides/);
          assert.match(row.scope, /text areas? checked for visibility/);
        } else assert.match(row.scope, /Slides not rendered/);
        assert.equal(row.resolved?.sha256, run.writes[0]);
        assert.equal(row.resolved?.findings[0].code, "requestedCount");
        assert(run.checked);
      }
    }
    assert.equal(result.terminalStatus, "ok");
    console.log("PASS", run.toolName, run.outputs, run.writes.length, "writes");
    return result;
  }
  assert(
    review,
    "No review for " + run.file + " (" + result.status + ", " + result.terminalStatus + ")",
  );
  if (run.outsideEdit) {
    assert(run.externalSaved);
    if (run.repair) assert(run.requestedStaleWrite);
    assert.equal(
      stored(run.file),
      run.outsideEdit,
      "A pending correction must preserve the newer user edit",
    );
    const writes = events.filter(
      (event) => event.payload?.path === run.file && event.payload?.sha256,
    );
    assert.equal(writes.length, 1, "Only the first write may run");
    exportFixture(run.file);
    assert.equal(result.terminalStatus, "partial_success");
    assert.equal(review.limit, "changed");
    assert.equal(review.sha256, undefined);
    assert.equal(review.resolved, undefined);
    assert.equal(run.writes.length, 1);
    console.log("PASS concurrent edit kept intact and original check withdrawn");
    return result;
  }
  if (!review.sha256)
    console.error({
      review,
      mtime: fs.statSync(path.join(folder, run.file)).mtimeMs,
      events: events
        .filter((e) => e.payload?.path === run.file)
        .map((e) => [e.timestamp, e.payload.sha256, e.payload.taskRunId]),
    });
  const wanted = run.repair || run.clean ? run.good : run.bad;
  assert.equal(stored(run.file), wanted);
  exportFixture(run.file);
  assert.equal(review.sha256, digest(wanted));
  assert.equal(run.writes.length, run.repair ? 2 : 1);
  assert.equal(run.feedback.length > 0, !run.clean);
  if (run.repair) {
    assert(run.checked, "The model should see the result of the second inspection");
    assert.equal(review.resolved.sha256, digest(run.bad));
    assert.deepEqual(review.findings, []);
  }
  if (!run.repair && !run.clean) {
    assert.equal(review.findings[0].code, "csvMath");
    assert.match(result.resultSummary, /needs attention/);
    assert.equal(result.terminalStatus, "partial_success");
  } else assert.equal(result.terminalStatus, "ok");
  console.log(
    "PASS",
    run.file,
    result.terminalStatus,
    "writes",
    run.writes.length,
    review.scope,
    review.sha256.slice(0, 12),
  );
  return result;
}

async function showCheck(run, label, detail, scene) {
  await page
    .locator('[data-task-id="' + run.id + '"]')
    .first()
    .click();
  const row = page
    .locator(".turn-outputs")
    .filter({ has: page.locator(".turn-outputs-file", { hasText: run.file }) })
    .last();
  const button = row.getByRole("button", { name: label, exact: true });
  // A clean check waits behind "…"; every other label is in view.
  if (label === "File checks")
    await row.getByRole("button", { name: "More file actions", exact: true }).click();
  await button.waitFor({ state: "visible" });
  const details = row.getByRole("region", { name: "File checks at delivery" });
  await button.focus();
  if ((await button.getAttribute("aria-expanded")) !== "true") await page.keyboard.press("Enter");
  await details.waitFor({ state: "visible" });
  const text = await details.innerText();
  assert(text.includes(detail), text);
  assert.equal(text.includes(run.writes.at(-1).slice(0, 8)), !run.outsideEdit);
  if (run.outsideEdit) assert(!text.includes("At delivery"));
  assert(await details.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  if (screenDir) {
    fs.mkdirSync(screenDir, { recursive: true });
    await details.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.screenshot({
      path: path.join(screenDir, scene + ".png"),
      animations: "disabled",
      scale: "css",
    });
  }
  await button.press("Space");
  await details.waitFor({ state: "hidden" });
  console.log("PASS", scene, label);
}

try {
  const workspaceId = seed();
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  await launch();
  const baseUrl = "http://127.0.0.1:" + provider.address().port + "/v1";
  await page.evaluate(
    ({ baseUrl, model }) =>
      window.electronAPI.saveLLMSettings({
        providerType: "openai-compatible",
        modelKey: model,
        openaiCompatible: { baseUrl, model, apiKey: "local-test" },
      }),
    { baseUrl, model },
  );
  const order = scenario("order.csv", true);
  const id = await create(
    workspaceId,
    "Spring collection order",
    "Create order.csv with columns item, quantity, unit_cost and total for Linen (4 at 36) and Ceramics (3 at 28). Save it in this workspace.",
  );
  const first = await check(id, order);
  await showCheck(order, "Rechecked", "Cleared on recheck", "01-order");
  const brief = scenario("brief.md", true);
  brief.id = id;
  await page.evaluate(
    (id) =>
      window.electronAPI.sendMessage(
        id,
        "Write brief.md recommending which fabric the studio should reorder for April. The studio needs four rolls of linen.",
        undefined,
        undefined,
        { deliveryMode: "follow_up", returnOnAccepted: true },
      ),
    id,
  );
  await check(id, brief, first.runId);
  await showCheck(brief, "Rechecked", "Paragraph 2", "02-brief");
  const clean = scenario("clean.csv", false, true);
  await check(
    await create(
      workspaceId,
      "Studio inventory",
      "Create clean.csv with item,quantity,unit_cost,total for Linen (4 at 36) and Ceramics (3 at 28).",
    ),
    clean,
  );
  await showCheck(clean, "File checks", "Line totals checked", "03-clean");
  const issue = scenario("forecast.csv", false);
  await check(
    await create(
      workspaceId,
      "Forecast for April",
      "Create forecast.csv with item,quantity,unit_cost,total for Linen (4 at 36) and Ceramics (3 at 28).",
    ),
    issue,
  );
  await showCheck(issue, "Needs attention", "Row 2", "04-unresolved");
  const note = (total) => ({
    filename: "order-note",
    formats: ["docx", "pdf"],
    accentColor: "#106A62",
    content: [
      { type: "heading", text: "Reorder linen for April", level: 1 },
      { type: "paragraph", text: "Reserve four rolls for the April collection by Friday." },
      { type: "paragraph", text: "4 × €36 = €" + total },
    ],
  });
  const documents = officeScenario(
    "order-note.docx",
    "create_document",
    ["order-note.docx", "order-note.pdf"],
    note(128),
    note(144),
  );
  await check(
    await create(
      workspaceId,
      "Order note",
      "Create order-note.docx and order-note.pdf. Write a purchase note for the April collection showing the cost of four rolls of linen at €36 each. Reserve them by Friday.",
    ),
    documents,
  );
  await showCheck(documents, "Rechecked", "The written calculation now agrees", "06-documents");
  const sheet = officeScenario("stock.xlsx", "create_spreadsheet", ["stock.xlsx"], {
    filename: "stock.xlsx",
    sheets: [
      {
        name: "Linen",
        data: [
          ["Rolls", "Cost", "Total"],
          [4, 36, "=A2*B2"],
        ],
      },
    ],
  });
  await check(
    await create(
      workspaceId,
      "Linen costs",
      "Create stock.xlsx using create_spreadsheet. Include four rolls at 36 each and calculate the total using a formula.",
    ),
    sheet,
  );
  await showCheck(sheet, "File checks", "arithmetic check", "07-workbook");
  const slides = [
    {
      title: "Approve the April linen order",
      subtitle: "Reserve four rolls by Friday",
      layout: "title",
    },
    {
      title: "What the studio will spend",
      layout: "metric",
      content: ["€144 for the linen order", "4 rolls for April", "€36 per roll"],
    },
    {
      title: "Reserve stock by Friday",
      layout: "process",
      content: [
        "Approve the €144 budget.",
        "Reserve four rolls of linen.",
        "Confirm the order with the studio.",
      ],
    },
  ];
  const deck = {
    filename: "spring.pptx",
    title: "April linen order",
    themeColor: "106A62",
    accentColor: "E27648",
    audience: "Maré Studio",
    author: "Maré Studio",
    slides,
  };
  const board = officeScenario(
    "spring.pptx",
    "create_presentation",
    ["spring.pptx"],
    { ...deck, slides: slides.slice(0, 2) },
    deck,
  );
  await check(
    await create(
      workspaceId,
      "Linen purchase decision",
      "Create spring.pptx with 3 slides. Ask Maré Studio to approve four rolls of linen for April at €36 per roll and reserve stock by Friday.",
    ),
    board,
  );
  await showCheck(board, "Rechecked", "The revision has the requested 3 slides", "08-deck");
  const catalog = scenario("catalog.html", true);
  catalog.html = true;
  const detail =
    '<title>April linen order · Maré Studio</title><meta name="viewport" content="width=device-width, initial-scale=1">';
  catalog.bad =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:12vh auto;width:min(36rem,86vw);font:1.15rem/1.5 system-ui;color:#143833;background:#f8f6f1}h1{font:2.6rem/1.1 Georgia,serif}header{font-weight:600;color:#106a62}dl{border-top:1px solid #c9c8b7;display:grid;grid-template-columns:1fr auto;padding-top:1rem}dd{font-variant-numeric:tabular-nums;text-align:right;margin:0}strong{font-size:1.35rem}</style></head><body><header>Maré Studio</header><main><h1>April linen order</h1><p>Approve the order so the studio can reserve four rolls by Friday.</p><dl><dt>4 rolls of linen</dt><dd>€36 each</dd><dt>Total</dt><dd><strong>€144</strong></dd></dl></main></body></html>';
  catalog.good = catalog.bad.replace("<style>", detail + "<style>");
  await check(
    await create(
      workspaceId,
      "Studio purchase note",
      "Write catalog.html, a standalone purchase note for Maré Studio. Four rolls for April at €36 each. Reserve them by Friday.",
    ),
    catalog,
  );
  await showCheck(catalog, "Rechecked", "The page now has a title", "09-html");
  const changed = scenario("revised.csv", false, true);
  changed.outsideEdit = changed.good.replace("Linen,4,36,144", "Linen,5,36,180");
  await check(
    await create(
      workspaceId,
      "April stock count",
      "Create revised.csv with item,quantity,unit_cost,total for Linen (4 at 36) and Ceramics (3 at 28).",
    ),
    changed,
  );
  await showCheck(changed, "Limited checks", "file changed", "10-changed");
  const intervened = scenario("supplier.csv", true);
  intervened.outsideEdit = intervened.good.replace("Linen,4,36,144", "Linen,6,36,216");
  await check(
    await create(
      workspaceId,
      "Supplier revision",
      "Create supplier.csv with item,quantity,unit_cost,total for Linen (4 at 36) and Ceramics (3 at 28).",
    ),
    intervened,
  );
  await showCheck(intervened, "Limited checks", "file changed", "11-stale-repair");
  await shutdown();
  await launch();
  const persisted = (await getEvents(id)).flatMap((e) => e.payload.artifactReviews ?? []);
  assert.equal(persisted.find((r) => r.path === "order.csv")?.sha256, digest(order.good));
  assert.equal(persisted.find((r) => r.path === "brief.md")?.sha256, digest(brief.good));
  const invalidated = (await getEvents(changed.id))
    .flatMap((e) => e.payload.artifactReviews ?? [])
    .find((row) => row.path === changed.file);
  assert.equal(invalidated?.limit, "changed");
  assert.equal(invalidated?.sha256, undefined);
  const checks = [];
  for (const run of runs) {
    const reports = (await getEvents(run.id)).flatMap((e) => e.payload.artifactReviews ?? []);
    for (const filename of run.outputs ?? [run.file]) {
      const row = reports.find((r) => r.path === filename);
      assert(row, "No persisted result for " + filename);
      checks.push({ outcome: run.outcome, writes: run.writes.length, review: row });
      if (run.outsideEdit) continue;
      assert.equal(row.sha256, digest(fs.readFileSync(path.join(folder, filename))));
      if (run.drafts) assert.equal(row?.resolved?.sha256, run.drafts.get(filename));
      if (run === issue) assert.equal(row.findings[0]?.code, "csvMath");
    }
  }
  if (screenDir) {
    fs.writeFileSync(path.join(screenDir, "checks.json"), JSON.stringify(checks, null, 2) + "\n");
  }
  await showCheck(brief, "Rechecked", "Paragraph 2", "05-after-restart");
  console.log("PASS checked revisions and unresolved findings persist after relaunch");
} catch (error) {
  if (page && screenDir) {
    fs.mkdirSync(screenDir, { recursive: true });
    await page
      .screenshot({ path: path.join(screenDir, "failure.png"), scale: "css" })
      .catch(() => {});
  }
  if (active) {
    console.error(active.file, active.calls, active.writes);
    if (active.id && page) {
      console.error(
        await getTask(active.id)
          .then((r) => [
            r.status,
            r.terminalStatus,
            r.error,
            r.resultSummary,
            r.agentConfig?.permissionMode,
            r.agentConfig?.executionMode,
            r.agentConfig?.taskIntent,
          ])
          .catch(() => null),
      );
      console.error(
        (await getEvents(active.id).catch(() => []))
          .filter((e) => e.payload?.path)
          .map((e) => [
            e.type,
            e.legacyType,
            e.payload.legacyType,
            e.payload.type,
            e.payload.path,
            e.payload.taskRunId,
          ]),
      );
      console.error(
        (await getEvents(active.id).catch(() => []))
          .slice(-22)
          .map((e) => [
            e.payload.legacyType || e.type,
            e.payload.tool,
            String(e.payload.message || e.payload.error || "").slice(0, 145),
          ]),
      );
    }
  }
  throw error;
} finally {
  await shutdown();
  provider.closeAllConnections();
  provider.close();
  fs.rmSync(cwd, { recursive: true, force: true });
}
