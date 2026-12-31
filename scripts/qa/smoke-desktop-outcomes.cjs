/** Built desktop acceptance. Uses only synthetic work and a loopback Ollama stand-in. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { _electron } = require("playwright");
const { closeDisposableDesktop } = require("./electron-launch.mjs");

require("./qa-temp.mjs").useQaTemp();

const root = path.resolve(__dirname, "../..");
const packagedExecutable = process.env.COWORK_QA_DESKTOP_EXECUTABLE;
if (packagedExecutable)
  assert(path.isAbsolute(packagedExecutable), "Use an absolute executable path.");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-outcome-ui-"));
const profile = path.join(temp, "profile");
const workspace = path.join(temp, "workspace");
const home = path.join(temp, "home");
for (const dir of [profile, workspace, home]) fs.mkdirSync(dir, { mode: 0o700 });
const electronModule = (name) => require(path.join(root, "dist/electron/electron", name));
const env = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: temp,
  LANG: "en_US.UTF-8",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_DISABLE_UPDATE_CHECK: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_STARTUP_QUIET: "1",
  COWORK_TEST_HIDE_MAIN_WINDOW: "1",
  COWORK_IMPORT_ENV_SETTINGS: "1",
  COWORK_SKIP_ENV_FILE: "1",
  COWORK_LLM_PROVIDER: "ollama",
  OLLAMA_MODEL: "fixture-model",
  COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
};
const calls = [];
const provider = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw || "{}");
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/tags")
    return res.end(
      JSON.stringify({ models: [{ name: "fixture-model:latest", model: "fixture-model:latest" }] }),
    );
  if (req.url !== "/api/chat")
    return res.end(
      JSON.stringify({
        model_info: { "llama.context_length": 32768 },
        details: { family: "llama" },
      }),
    );
  const held = raw.includes("hold-8134");
  const verification = raw.includes("VERDICT: PASS");
  calls.push(held ? "held" : verification ? "check" : "reply");
  if (held) return; // Hold the response until the caller cancels.
  res.end(
    JSON.stringify({
      model: input.model || "fixture-model",
      message: {
        role: "assistant",
        content: verification ? "VERDICT: PASS\n6 × 7 = 42. The answer matches the request." : "42",
      },
      done: true,
      done_reason: "stop",
      prompt_eval_count: 20,
      eval_count: 1,
    }),
  );
});

function seed() {
  process.env.COWORK_USER_DATA_DIR = profile;
  process.env.COWORK_DISABLE_OS_KEYCHAIN = "1";
  process.env.HOME = home;
  const { DatabaseManager } = electronModule("database/schema.js");
  const { WorkspaceStore, TaskStore, TaskEventRepository } = electronModule(
    "database/repositories.js",
  );
  const { ToolAttemptStore } = electronModule("database/tool-attempt-sql.js");
  const { SecureSettingsRepository } = electronModule("database/SecureSettingsRepository.js");
  const manager = new DatabaseManager();
  try {
    const db = manager.getDatabase();
    new SecureSettingsRepository(db).save("appearance", {
      onboardingCompleted: true,
      disclaimerAccepted: true,
      onboardingCompletedAt: new Date().toISOString(),
      devRunLoggingEnabled: false,
      homeResearchVaultEnabled: false,
      homeNextActionsEnabled: false,
    });
    const workspaceId = new WorkspaceStore(db).create("Review lab", workspace, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
    const tasks = new TaskStore(db),
      ledger = new ToolAttemptStore(db);
    const review = tasks.create({
      workspaceId,
      title: "Review pending receipt",
      status: "executing",
      prompt: "Record the report.",
    });
    const id = randomUUID();
    ledger.begin({
      id,
      taskId: review.id,
      runId: review.runId,
      operationId: randomUUID(),
      toolName: "write_file",
      target: "report.md",
      effect: "write",
      argsHash: "fixture",
      idempotencyKey: randomUUID(),
      startedAt: Date.now() - 4000,
    });
    tasks.transition(review, { status: "cancelled", completedAt: Date.now() });
    // Simulate process loss after a write receipt but before the matching step
    // completion. Startup must preserve the write and ask what remains to do.
    const recorded = tasks.create({
      workspaceId,
      title: "Check the saved receipt",
      status: "executing",
      prompt: "Write the note to recorded.md.",
      agentConfig: { reviewPolicy: "off", retainMemory: false, shellAccess: false },
    });
    const step = { id: "save", description: "Save the note", status: "pending" };
    new TaskEventRepository(db).create({
      taskId: recorded.id,
      type: "plan_created",
      schemaVersion: 2,
      timestamp: Date.now(),
      payload: {
        taskRunId: recorded.runId ?? recorded.id,
        plan: { description: "Save the note", steps: [step] },
      },
    });
    const attemptId = randomUUID();
    ledger.begin({
      id: attemptId,
      taskId: recorded.id,
      runId: recorded.runId ?? recorded.id,
      stepId: step.id,
      operationId: randomUUID(),
      toolName: "write_file",
      target: "recorded.md",
      effect: "write",
      argsHash: "fixture-recorded",
      idempotencyKey: randomUUID(),
      startedAt: Date.now(),
    });
    fs.writeFileSync(path.join(workspace, "recorded.md"), "Saved once.\n");
    assert.equal(ledger.finish(attemptId, "completed", Date.now())?.status, "completed");
    const verify = tasks.create({
      workspaceId,
      title: "Independent check",
      status: "executing",
      prompt: "What is six times seven?",
      agentConfig: { executionMode: "chat", verificationAgent: true, reviewPolicy: "strict" },
    });
    tasks.transition(verify, {
      status: "blocked",
      terminalStatus: "awaiting_verification",
      outcomeReason: "verification_pending",
      resultSummary: "42",
    });
    const paused = tasks.create({
      workspaceId,
      title: "Continue a paused answer",
      status: "paused",
      prompt: "What is six times seven?",
      agentConfig: {
        executionMode: "chat",
        reviewPolicy: "off",
        retainMemory: false,
        shellAccess: false,
      },
    });
    return {
      workspaceId,
      review: review.id,
      verify: verify.id,
      paused: paused.id,
      recorded: recorded.id,
    };
  } finally {
    manager.close();
  }
}
let app, page;
async function launch() {
  app = await _electron.launch({
    executablePath: packagedExecutable || require("electron"),
    args: [
      "--user-data-dir=" + profile,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
      ...(packagedExecutable ? [] : ["."]),
    ],
    cwd: root,
    env,
    timeout: 45000,
  });

  page = await waitFor(
    async () => {
      for (const candidate of app.windows()) {
        if (
          await candidate
            .evaluate(
              () => !!window.electronAPI?.getTask && document.body.innerText.trim().length > 0,
            )
            .catch(() => false)
        )
          return candidate;
      }
    },
    "main renderer",
    35000,
  );
  assert.equal(
    fs.realpathSync(await app.evaluate(({ app }) => app.getPath("userData"))),
    fs.realpathSync(profile),
  );
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), Boolean(packagedExecutable));
  if (packagedExecutable) {
    assert.equal(
      fs.realpathSync(await app.evaluate(() => process.execPath)),
      fs.realpathSync(packagedExecutable),
    );
  }
}
async function stop() {
  if (!app) return;
  try {
    await closeDisposableDesktop(app, 25000);
  } finally {
    app = undefined;
  }
}
const get = (id) => page.evaluate((id) => window.electronAPI.getTask(id), id);
async function waitFor(fn, what, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error("Timed out waiting for " + what);
}
async function run() {
  await new Promise((resolve, reject) => {
    provider.once("error", reject);
    provider.listen(0, "127.0.0.1", resolve);
  });
  env.OLLAMA_BASE_URL = "http://127.0.0.1:" + provider.address().port;
  const ids = seed();
  await launch();
  const select = async (id) => {
    await page
      .locator('[data-task-id="' + id + '"]')
      .first()
      .click({ timeout: 8000 });
  };
  const visible = async (selector, text) => {
    const label = page.locator(selector).getByText(text, { exact: true });
    await label.waitFor({ state: "visible", timeout: 10000 });
  };
  const cancelled = async (remaining) => {
    await visible(".task-status-banner-cancelled", "Cancelled");
    await visible(
      ".task-status-banner-cancelled",
      remaining ? "The task stopped. A change still needs to be checked." : "The task stopped.",
    );
  };
  const click = async (name) => {
    const button = page.getByRole("button", { name, exact: true });
    await button.click({ timeout: 10000 });
  };
  const state = async (id, status, reason) => {
    return waitFor(
      async () => {
        const task = await get(id);
        return task?.status === status && (!reason || task.outcomeReason === reason)
          ? task
          : undefined;
      },
      status + " " + (reason || ""),
    );
  };
  const submit = async (title, prompt) => {
    const task = await page.evaluate(async (data) => window.electronAPI.createTask(data), {
      title,
      prompt,
      workspaceId: ids.workspaceId,
      generateTitle: false,
      budgetTokens: 100000,
      agentConfig: {
        executionMode: "chat",
        reviewPolicy: "off",
        shellAccess: false,
        retainMemory: false,
      },
    });
    assert(task?.id, "created task identity");
    return task.id;
  };
  const settings = await page.evaluate(async () => {
    const settings = await window.electronAPI.getLLMSettings();
    return [settings.providerType, settings.ollama?.baseUrl];
  });
  assert.deepEqual(settings, ["ollama", env.OLLAMA_BASE_URL]);
  const checkRecorded = async () => {
    const task = await state(ids.recorded, "completed", "review_before_replay");
    assert.equal(task.terminalStatus, "needs_user_action");
    await select(ids.recorded);
    await visible(".task-status-banner-blocked", "Needs attention");
    await visible(
      ".task-status-banner-blocked",
      "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
    );
    assert.equal(fs.readFileSync(path.join(workspace, "recorded.md"), "utf8"), "Saved once.\n");
    return task.runRevision;
  };
  const recordedRevision = await checkRecorded();
  const pending = await state(ids.review, "cancelled", "tool_outcome_unknown");
  const unavailable = await state(ids.verify, "failed", "verification_unavailable");
  assert.equal(unavailable.resultSummary, "42");
  await select(ids.review);
  await cancelled(true);
  await visible(".run-recovery", "Check outstanding changes");
  const draft = page.locator(".main-footer .input-field.input-textarea");
  const send = page.locator('.main-footer button[aria-label="Send message"]');
  const nextInstruction = "Check my changes before continuing.";
  await draft.fill(nextInstruction);
  assert.equal(await send.isDisabled(), true);
  await draft.press("Enter");
  await draft.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  assert.equal((await draft.innerText()).trim(), nextInstruction);
  assert.deepEqual(calls, []);
  await click("Inspect changes");
  await page.getByText("write_file · report.md", { exact: true }).waitFor({ timeout: 5000 });
  await click("No change");
  await click("Save decision");
  const resolved = await state(ids.review, "cancelled", "effects_reviewed");
  assert(resolved.runRevision > pending.runRevision);
  await cancelled(false);
  await page.locator(".run-recovery").waitFor({ state: "hidden", timeout: 5000 });
  await waitFor(() => send.isEnabled(), "composer re-enabled after review");
  assert.equal((await draft.innerText()).trim(), nextInstruction);
  assert.deepEqual(calls, []);
  assert.equal(fs.existsSync(path.join(workspace, "report.md")), false);
  console.log("PASS review keeps the draft, re-enables Send and makes no repeated call");
  const stopId = await submit(
    "Stop the fixture",
    "Answer only with the number six times seven. Reference hold-8134.",
  );
  await waitFor(() => calls.includes("held"), "delayed provider request");
  await page.evaluate((id) => window.electronAPI.cancelTask(id), stopId);
  await state(stopId, "cancelled");
  const before = calls.length;
  await stop();
  await launch();
  await state(stopId, "cancelled");
  await state(ids.review, "cancelled", "effects_reviewed");
  assert.equal(await checkRecorded(), recordedRevision);
  console.log("PASS confirmed write before step completion, no replay on either launch");
  await select(stopId);
  await cancelled(false);
  assert.equal(calls.length, before);
  console.log("PASS submit, stop and restart");
  await select(ids.verify);
  await visible(".run-recovery", "Independent verification");
  await click("Retry verification");
  await waitFor(
    async () => {
      const t = await get(ids.verify);
      return t.status !== "blocked" && t.runRevision > unavailable.runRevision;
    },
    "read-only verification",
    65000,
  );
  const retried = await get(ids.verify);
  assert.equal(retried.status, "completed");
  assert.equal(retried.runId, unavailable.runId);
  assert.equal(retried.resultSummary, "42");
  assert.equal(retried.terminalStatus, "ok");
  assert.equal(retried.verificationVerdict, "PASS");
  assert(
    calls.length > before && calls.slice(before).every((call) => call === "check"),
    "Only the independent verifier may access the model during a verification retry",
  );
  await page.locator(".run-recovery").waitFor({ state: "hidden", timeout: 8000 });
  console.log("PASS independent verification only");
  const beforeResume = calls.length;
  await page.evaluate((id) => window.electronAPI.resumeTask(id), ids.paused);
  const resumed = await state(ids.paused, "completed");
  assert.equal(resumed.terminalStatus, "ok");
  assert(calls.slice(beforeResume).includes("reply"));
  assert.equal(fs.existsSync(path.join(workspace, "report.md")), false);
  console.log("PASS resume after restart");
  const saved = await get(ids.recorded);
  const beforeFollowUp = calls.length;
  await page.evaluate(
    ({ taskId, messageId }) =>
      window.electronAPI.sendMessage(
        taskId,
        "I checked the saved note. Answer only with the number six times seven.",
        undefined,
        undefined,
        { deliveryMode: "follow_up", messageId, shellAccess: false },
      ),
    { taskId: ids.recorded, messageId: randomUUID() },
  );
  const followUp = await waitFor(
    async () => {
      const task = await get(ids.recorded);
      return task?.runId && task.runId !== saved.runId && task.status === "completed" ? task : null;
    },
    "fresh follow-up after reviewing the recorded change",
    65000,
  );
  assert.equal(followUp.terminalStatus, "ok");
  assert(calls.slice(beforeFollowUp).includes("reply"));
  await stop();
  const Database = require("better-sqlite3");
  const db = new Database(path.join(profile, "cowork-os.db"), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const attempts = db
      .prepare(
        "SELECT run_id, status FROM tool_attempts WHERE task_id=? AND tool_name='write_file'",
      )
      .all(ids.recorded);
    assert.deepEqual(attempts, [{ run_id: saved.runId, status: "completed" }]);
  } finally {
    db.close();
  }
  assert.equal(fs.readFileSync(path.join(workspace, "recorded.md"), "utf8"), "Saved once.\n");
  console.log("PASS explicit follow-up uses a fresh run and preserves exactly one write receipt");
}
run()
  .catch((error) => {
    console.error(error.stack?.slice(0, 1300) ?? error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await stop();
    } finally {
      provider.closeAllConnections();
      provider.close();
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
