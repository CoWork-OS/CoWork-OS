// Run with Node >=24 after build:daemon and build:cli. The optional argument selects a built checkout.
// The launcher, transport and database are real. Use --stored in a source checkout
// for local and remote attachment to synthetic historical rows, including stale events.
// oxlint-disable typescript/no-require-imports -- Standalone CommonJS QA entry point.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { BoundedControlPlaneClient } = require("./run_battery.cjs");

require("./qa-temp.mjs").useQaTemp();

const stored = process.argv.includes("--stored");
const runtime = path.resolve(
  process.argv.slice(2).find((arg) => arg !== "--stored") || path.join(__dirname, "../.."),
);
const daemonPath = path.join(runtime, "dist/daemon/daemon/main.js");
const cliPath = path.join(runtime, "bin/cowork-cli.js");
for (const file of [daemonPath, cliPath, path.join(runtime, "dist/cli/cli/main.js")]) {
  if (!fs.existsSync(file))
    throw new Error("Run npm run build:daemon and npm run build:cli first.");
}
const { classifyRunOutcome } = require(path.join(runtime, "dist/daemon/shared/run-outcome.js"));
const host = "127.0.0.1";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-remote-outcomes-"));
const profile = path.join(directory, "profile");
const workspace = path.join(directory, "workspace");
for (const dir of [profile, workspace]) fs.mkdirSync(dir, { mode: 0o700 });
const env = {
  PATH: process.env.PATH,
  LANG: "en_US.UTF-8",
  HOME: directory,
  TMPDIR: directory,
  COWORK_USER_DATA_DIR: profile,
  COWORK_CLI_CONFIG_DIR: path.join(directory, "cli"),
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_DISABLE_UPDATE_CHECK: "1",
  COWORK_STARTUP_QUIET: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_TEST_HIDE_MAIN_WINDOW: "1",
};
const evidence = { bind: host, model: "synthetic Ollama", checks: [] };
let daemon,
  client,
  cli,
  workspaceId,
  interrupted = false;
let wrote = false,
  read = false,
  claimedWithoutProof = false,
  holding = false;
const gate = Promise.withResolvers();
const successFile = "remote-success.txt";
const noProofFile = "remote-missing.txt";
const storedAnswer = "CoWork OS. İzmir ✓\n".repeat(4_000).trimEnd();
const reviewAnswer = "Review this section. İzmir ✓\n".repeat(500).trimEnd();
const contents = "REMOTE_TOOL_DISPATCH_OK";
const prompt = (file) =>
  "Create " +
  file +
  " containing exactly " +
  contents +
  ". Read it back to check it, then finish. Do not use other files or network tools.";

// Ollama response shape follows smoke_native_battery.cjs. Hold one turn until its observer exits.
const provider = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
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
  const input = JSON.parse(body);
  const tools = (input.tools || []).map((tool) => tool.function?.name);
  const message = { role: "assistant", content: "" };
  if (body.includes("REMOTE_INTERRUPT_OK")) {
    holding = true;
    await gate.promise;
    message.content = "REMOTE_INTERRUPT_OK";
  } else if (body.includes(noProofFile)) {
    claimedWithoutProof = true;
    message.content = "Created " + noProofFile + " and checked its contents: " + contents;
  } else if (body.includes(successFile) && tools.includes("write_file") && !wrote) {
    wrote = true;
    message.tool_calls = [
      { function: { name: "write_file", arguments: { path: successFile, content: contents } } },
    ];
  } else if (body.includes(successFile) && tools.includes("read_file") && !read) {
    read = true;
    message.tool_calls = [{ function: { name: "read_file", arguments: { path: successFile } } }];
  } else {
    message.content = "Created " + successFile + " and checked its contents: " + contents;
  }
  res.end(
    JSON.stringify({
      model: input.model || "fixture-model",
      message,
      done: true,
      done_reason: "stop",
      prompt_eval_count: 20,
      eval_count: 10,
    }),
  );
});

async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return server.address().port;
}

async function until(check, label, timeout = 25000) {
  const end = Date.now() + timeout;
  do {
    if (interrupted) throw new Error("Smoke check interrupted.");
    if (daemon?.ended) throw new Error("Daemon stopped unexpectedly.");
    const result = await check();
    if (result) return result;
    await sleep(50);
  } while (Date.now() < end);
  throw new Error("Timed out waiting for " + label);
}

function launch(args, cwd, childEnv, timeout) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: childEnv,
    timeout,
    killSignal: "SIGKILL",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const result = { child, stdout: "", stderr: "", ended: false };
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    result.stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    result.stderr += chunk;
  });
  result.done = once(child, "close").then(([code, signal]) => {
    result.ended = true;
    return { code, signal };
  });
  return result;
}

const request = (method, params) => client.request(method, params, Date.now() + 5000);
const taskGet = async (taskId) => (await request("task.get", { taskId })).task;
function runCli(...args) {
  cli = launch(
    [cliPath, ...args, "--remote"],
    workspace,
    {
      ...env,
      COWORK_CONTROL_PLANE_URL: client.url,
      COWORK_CONTROL_PLANE_TOKEN: client.token,
    },
    60000,
  );
  return cli;
}

async function run(title, text) {
  const command = runCli(
    "run",
    text,
    "--title",
    title,
    "--workspace-id",
    workspaceId,
    "--permission-mode",
    "accept_edits",
  );
  return until(() => {
    const id = command.stdout.match(/Tail: cowork tail (\S+)/)?.[1];
    if (!id && command.ended)
      throw new Error("Failed to create remote task. " + command.stderr.slice(-500));
    return id;
  }, "remote submission");
}

async function checkAttachment(id, task, expected, local = false) {
  const args = ["tasks", "attach", id, "--json"];
  const attached = local ? launch([cliPath, ...args], workspace, env, 60000) : runCli(...args);
  cli = attached;
  const exit = await attached.done;
  assert.equal(exit.signal, null);
  const records = attached.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const outcomes = records.filter((frame) => frame.type === "task_outcome");
  assert.equal(outcomes.length, 1);
  const [record] = outcomes;
  assert.ok(task.runId);
  assert.ok(Number.isInteger(task.runRevision));
  assert.equal(record.taskId, id);
  assert.equal(record.runId, task.runId);
  assert.equal(record.runRevision, task.runRevision);
  assert.equal(record.status, task.status);
  assert.equal(record.terminalStatus, task.terminalStatus);
  assert.equal(record.outcome, expected.kind);
  assert.equal(record.successful, expected.successful);
  assert.equal(record.exitCode, expected.exitCode);
  assert.equal(exit.code, expected.exitCode);
  const review = expected.kind === "verification_failed" && task.verificationVerdict === "FAIL";
  if (stored && (expected.kind === "verified" || review)) {
    const body = review ? reviewAnswer : storedAnswer;
    const answers = records.filter((frame) => frame.type === "result_summary");
    // The local review event fits in storage. The wire version is a preview.
    if (local && review) {
      assert.equal(answers.length, 0, "Complete history should not be echoed");
      assert.ok(records.some((frame) => frame.event?.payload?.message === body));
    } else {
      assert.equal(answers.length, 1, "Missing or duplicate restored answer");
      assert.ok(answers[0].message === body, "Attached answer lost text");
    }
    assert.equal(records.at(-1), record);
    const textArgs = ["tasks", "attach", id];
    cli = local ? launch([cliPath, ...textArgs], workspace, env, 60000) : runCli(...textArgs);
    assert.deepEqual(await cli.done, { code: expected.exitCode, signal: null });
    assert.equal(cli.stdout.split(body).length, 2, "Expected exactly one full answer");
    assert.ok(!cli.stdout.includes("[... truncated"));
    assert.ok(
      cli.stdout
        .trimEnd()
        .split("\n")
        .at(-1)
        .startsWith(review ? "Verification failed" : "Completed"),
    );
    const source = local ? "local" : "remote";
    evidence[source + (review ? "ReviewBytes" : "AnswerBytes")] = Buffer.byteLength(body);
  }
  return exit.code;
}

function seedStoredAnswer(db, taskId, taskRunId, now, review) {
  const { sanitizeTimelineEventForStorage } = require(
    path.join(runtime, "dist/daemon/electron/agent/timeline-payload-sanitizer.js"),
  );
  const body = review ? reviewAnswer : storedAnswer;
  db.prepare("UPDATE tasks SET result_summary = ? WHERE id = ?").run(body, taskId);
  const add = db.prepare(`INSERT INTO task_events
    (id, task_id, timestamp, type, payload, schema_version, event_id, seq)
    VALUES (?, ?, ?, ?, ?, 2, ?, ?)`);
  for (const [seq, type, key] of [
    [2, "assistant_message", "message"],
    [3, review ? "task_status" : "task_completed", "resultSummary"],
  ]) {
    const id = randomUUID();
    const timestamp = now - 1000 + seq;
    const { payload } = sanitizeTimelineEventForStorage({
      id,
      taskId,
      type,
      timestamp,
      schemaVersion: 2,
      payload: { [key]: body, taskRunId },
    });
    if (review) assert.ok(!payload.__coworkAnswerSha256 && payload[key] === body);
    else assert.ok(payload.__coworkAnswerSha256 && payload[key] !== body);
    add.run(id, taskId, timestamp, type, JSON.stringify(payload), id, seq);
  }
}

/** Reuse the independent expectations used by desktop, schedules and the CLI.
 * The first event is deliberately a successful older run of the same task. */
async function checkStoredOutcomes() {
  const { stoppedRunCases } = require("../../src/shared/__tests__/run-outcome-cases.ts");
  const Database = require("better-sqlite3");
  const db = new Database(path.join(profile, "cowork-os.db"), { fileMustExist: true });
  const cases = [];
  try {
    const insert = db.prepare(`INSERT INTO tasks
      (id, title, prompt, status, workspace_id, created_at, updated_at, completed_at, terminal_status,
        failure_class, verification_verdict, run_id, run_revision, provider_stop, outcome_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 8, ?, ?)`);
    const previous = db.prepare(`INSERT INTO task_events
      (id, task_id, timestamp, type, payload, schema_version, event_id, seq)
      VALUES (?, ?, ?, 'task_completed', ?, 2, ?, 1)`);
    for (const { snapshot, kind, exitCode } of stoppedRunCases) {
      const id = randomUUID();
      const runId = randomUUID();
      const eventId = randomUUID();
      const now = Date.now();
      insert.run(
        id,
        "Recorded " + kind,
        "Saved test case.",
        snapshot.status,
        workspaceId,
        now - 2000,
        now,
        now,
        snapshot.terminalStatus ?? null,
        snapshot.failureClass ?? null,
        snapshot.verificationVerdict ?? null,
        runId,
        snapshot.providerStop ?? null,
        snapshot.outcomeReason ?? null,
      );
      previous.run(
        eventId,
        id,
        now - 1800,
        JSON.stringify({
          runId: id,
          taskRunId: id,
          runRevision: 1,
          status: "completed",
          terminalStatus: "ok",
        }),
        eventId,
      );
      if (kind === "verified" || snapshot.verificationVerdict === "FAIL")
        seedStoredAnswer(db, id, runId, now, kind !== "verified");
      cases.push({
        id,
        task: { ...snapshot, runId, runRevision: 8 },
        expected: {
          kind,
          exitCode,
          successful: kind === "verified",
        },
      });
    }
  } finally {
    db.close();
  }
  for (const row of cases) {
    if (interrupted) throw new Error("Smoke check interrupted.");
    const task = await taskGet(row.id);
    for (const [key, value] of Object.entries(row.task)) assert.equal(task[key], value, key);
    row.remote = await checkAttachment(row.id, row.task, row.expected);
  }
  // Give the direct runner sole ownership of the disposable profile.
  client.close();
  daemon.child.kill("SIGTERM");
  await daemon.done;
  for (const row of cases) {
    if (interrupted) throw new Error("Smoke check interrupted.");
    const local = await checkAttachment(row.id, row.task, row.expected, true);
    const { runId, runRevision, ...snapshot } = row.task;
    evidence.checks.push({ snapshot, ...row.expected, remote: row.remote, local });
  }
  assert.equal(evidence.checks.length, stoppedRunCases.length);
}

async function checkResult(name, file, shouldSucceed) {
  const id = await run(name, prompt(file));
  const exit = await cli.done;
  const task = await taskGet(id);
  const result = classifyRunOutcome(task);
  const row = {
    name,
    status: task.status,
    terminalStatus: task.terminalStatus,
    reason: task.outcomeReason,
    failureClass: task.failureClass,
    outcome: result.kind,
    exit: exit.code,
    signal: exit.signal,
  };
  evidence.checks.push(row);
  assert.equal(exit.signal, null);
  assert.equal(exit.code, result.exitCode);
  assert.equal(result.canAdvance, shouldSucceed);
  assert.equal(result.successful, shouldSucceed);
  assert.equal(exit.code === 0, shouldSucceed);
  assert.ok(cli.stdout.trimEnd().split("\n").at(-1).startsWith(result.label));
  if (shouldSucceed) {
    assert.equal(task.terminalStatus, "ok");
    assert.ok(wrote && read);
    assert.equal(fs.readFileSync(path.join(workspace, file), "utf8"), contents);
  } else {
    assert.ok(claimedWithoutProof);
    assert.equal(task.failureClass, "contract_unmet_write_required");
    assert.equal(exit.code, 1);
    assert.equal(fs.existsSync(path.join(workspace, file)), false);
  }
  row.attachExit = await checkAttachment(id, task, result);
}

async function checkSignal() {
  const id = await run("Interrupt observer", "Reply with exactly REMOTE_INTERRUPT_OK");
  await until(() => holding, "held model response");
  assert.equal(cli.child.kill("SIGINT"), true);
  const exit = await cli.done;
  const before = await taskGet(id);
  const row = {
    name: "Interrupt observer",
    exit: exit.code,
    signal: exit.signal,
    serverStatus: before.status,
  };
  evidence.checks.push(row);
  assert.deepEqual(exit, { code: 130, signal: null });
  assert.match(cli.stdout, /Client interrupted/);
  assert.equal(classifyRunOutcome(before).kind, "active");
  gate.resolve();
  const after = await until(async () => {
    const task = await taskGet(id);
    return classifyRunOutcome(task).exitCode === null ? null : task;
  }, "server completion after client disconnect");
  assert.equal(after.runId, before.runId);
  row.finalStatus = after.status;
  row.attachExit = await checkAttachment(id, after, classifyRunOutcome(after));
  assert.equal(row.attachExit, 0);
  assert.equal(after.terminalStatus, "ok");
}

function interrupt() {
  interrupted = true;
  gate.resolve();
  if (cli && !cli.ended) cli.child.kill("SIGTERM");
  if (daemon && !daemon.ended) daemon.child.kill("SIGTERM");
}
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

async function main() {
  const modelPort = await listen(provider);
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  daemon = launch(
    [
      daemonPath,
      "--headless",
      "--enable-control-plane",
      "--import-env-settings",
      "--user-data-dir",
      profile,
    ],
    runtime,
    {
      ...env,
      COWORK_HEADLESS: "1",
      COWORK_CONTROL_PLANE_HOST: host,
      COWORK_CONTROL_PLANE_PORT: String(port),
      COWORK_IMPORT_ENV_SETTINGS: "1",
      COWORK_SKIP_ENV_FILE: "1",
      COWORK_LLM_PROVIDER: "ollama",
      OLLAMA_BASE_URL: "http://" + host + ":" + modelPort,
      OLLAMA_MODEL: "fixture-model",
    },
    180000,
  );
  const token = await until(() => {
    const logs = daemon.stdout + daemon.stderr;
    return (
      logs.includes("Control Plane listening:") && logs.match(/Control Plane token: (\S+)/)?.[1]
    );
  }, "isolated control plane");
  client = new BoundedControlPlaneClient({
    url: "ws://" + host + ":" + port,
    token,
    deviceName: "remote-outcome-smoke",
  });
  await client.connect(Date.now() + 5000);
  const created = await request("workspace.create", {
    name: "Remote outcome smoke",
    path: workspace,
  });
  workspaceId = created.workspace?.id || created.id;
  assert.ok(workspaceId);
  if (stored) {
    await checkStoredOutcomes();
    return;
  }
  await checkResult("Native file proof", successFile, true);
  await checkResult("Missing file proof", noProofFile, false);
  await checkSignal();
}

main()
  .catch((error) => {
    process.exitCode = 1;
    console.error(String(error.stack || error).replaceAll(client?.token || "unused", "[redacted]"));
  })
  .finally(async () => {
    client?.close();
    interrupt();
    for (const owned of [cli, daemon]) {
      if (!owned || owned.ended) continue;
      const timeout = setTimeout(() => owned.child.kill("SIGKILL"), 3000);
      await owned.done;
      clearTimeout(timeout);
    }
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
    console.log(JSON.stringify(evidence, null, 2));
  });
