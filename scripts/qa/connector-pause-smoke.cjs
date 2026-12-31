// Run with Node after compiling Electron and Jira. No model or vendor account is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

require("./qa-temp.mjs").useQaTemp();
const repo = path.resolve(__dirname, "../..");
const built = (file) => path.join(repo, "dist/electron/electron", file);
const serverId = "qa-jira";
const tool = "jira.update_issue";

function launch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pause-drill-"));
  try {
    require("esbuild").buildSync({
      stdin: {
        contents: `
        import {createRoot} from "react-dom/client";
        import {ConnectorWritePause} from "./src/renderer/components/ConnectorWritePause";
        createRoot(document.querySelector("main")).render(<ConnectorWritePause workspaceId={new URLSearchParams(location.search).get("workspace")} />);
      `,
        resolveDir: repo,
        loader: "tsx",
      },
      bundle: true,
      jsx: "automatic",
      outfile: path.join(root, "drill.js"),
    });
    fs.writeFileSync(
      path.join(root, "drill.html"),
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><link rel="stylesheet" href="drill.css"><main></main><script src="drill.js"></script>',
    );
    for (const phase of [
      "pause",
      "resume",
      "automatic",
      "automatic-restart",
      "interrupt",
      "recover",
    ]) {
      const child = spawnSync(require("electron"), [__filename, phase, root], {
        stdio: "inherit",
        timeout: 45000,
        env: {
          PATH: process.env.PATH,
          HOME: root,
          TMPDIR: os.tmpdir(),
          COWORK_USER_DATA_DIR: root,
          COWORK_DB_WORKER: "0",
        },
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, phase);
    }
    console.log("PASS pause, queued rejection, workspace isolation, restart and reviewed resume");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function drill(root, phase) {
  const { BrowserWindow, dialog } = require("electron");
  const { DatabaseManager } = require(built("database/schema"));
  const { SecureSettingsRepository } = require(built("database/SecureSettingsRepository"));
  const { MCPSettingsManager } = require(built("mcp/settings"));
  const { MCPClientManager } = require(built("mcp/client/MCPClientManager"));
  const { mcpReadReviewRoute } = require(built("mcp/configuration-authority"));
  const { setupConnectorPauseHandlers } = require(built("ipc/connector-pause-handlers"));
  const db = new DatabaseManager({ dbPath: path.join(root, "fixture.db") });
  new SecureSettingsRepository(db.getDatabase());
  const { WorkspaceStore, TaskStore, ApprovalStore } = require(built("database/repositories"));
  const workspaces = new WorkspaceStore(db.getDatabase());
  const workspace = (name) => {
    const directory = path.join(root, name);
    fs.mkdirSync(directory, { recursive: true });
    return (
      workspaces.findByPath(directory) ??
      workspaces.create(name, directory, {
        read: true,
        write: true,
        network: true,
        shell: false,
        delete: false,
      })
    );
  };
  const workspaceId = workspace("qa-primary").id;
  const otherId = workspace("qa-secondary").id;
  const client = MCPClientManager.getInstance();
  const priorFile = path.join(root, "drill.json");
  const prior = phase === "pause" ? null : JSON.parse(fs.readFileSync(priorFile, "utf8"));
  const received = Promise.withResolvers();
  const release = Promise.withResolvers();
  const records = new Map();
  const calls = [];
  const http = require("node:http").createServer(async (req, res) => {
    const key = req.url.split("?")[0].split("/").at(-1);
    assert.match(key, /^OPS-\d+$/);
    calls.push(req.method + " " + key);
    if (req.method === "PUT") {
      let body = "";
      for await (const chunk of req) body += chunk;
      records.set(key, JSON.parse(body).fields);
      if (key === "OPS-90") records.set(key, { summary: "Destination changed this" });
      if (key === "OPS-1" || key === "OPS-8" || key === "OPS-90") {
        received.resolve();
        await release.promise;
      }
      res.writeHead(204).end();
      return;
    }
    assert.equal(req.method, "GET");
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ key, fields: records.get(key) }));
  });
  await new Promise((resolve, reject) =>
    http.once("error", reject).listen(prior?.port ?? 0, "127.0.0.1", resolve),
  );
  const port = http.address().port;
  const url = "http://127.0.0.1:" + port;
  console.log(phase, "fixture", url);
  const server = {
    id: serverId,
    name: "Jira",
    transport: "stdio",
    enabled: true,
    command: process.execPath,
    args: [path.join(repo, "connectors/jira-mcp/dist/index.js")],
    env: { JIRA_BASE_URL: url, JIRA_ACCESS_TOKEN: "synthetic" },
    reviewedReadOnlyTools: ["jira.get_issue"],
  };
  server.reviewedReadOnlyRoute = mcpReadReviewRoute(server);
  MCPSettingsManager.saveSettings({
    ...MCPSettingsManager.loadSettings(),
    enabled: true,
    servers: [server],
  });
  await client.connectServer(serverId);
  const win = new BrowserWindow({
    show: false,
    width: 1050,
    height: 840,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: built("preload.js"),
    },
  });
  setupConnectorPauseHandlers({
    db: db.getDatabase(),
    getMainWindow: () => win,
    findWorkspace: async (id) => workspaces.findById(id),
  });
  let confirm = false;
  let prompts = 0;
  dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, win);
    ++prompts;
    const resume = options.buttons.findIndex((button) => /resume/i.test(button));
    const cancel = options.buttons.findIndex((button) => /cancel|keep paused/i.test(button));
    assert.ok(resume >= 0 && cancel >= 0);
    assert.equal(options.defaultId, cancel);
    assert.equal(options.cancelId, cancel);
    assert.ok(options.detail.includes("qa-primary"));
    if (phase === "automatic-restart")
      assert.match(options.detail, /Automatic pause.*destination record.*jira.update_issue/);
    console.log("Native confirmation", confirm ? "confirmed" : "cancelled", options.message);
    return { response: confirm ? resume : cancel, checkboxChecked: false };
  };
  await win.loadFile(path.join(root, "drill.html"), { query: { workspace: workspaceId } });
  const inspect = (code) => win.webContents.executeJavaScript(code);
  const status = () =>
    inspect(`window.electronAPI.getConnectorPauseStatus({workspaceId:"${workspaceId}"})`);
  const delay = () => new Promise((resolve) => setTimeout(resolve, 20));
  async function waitFor(test, description) {
    for (let i = 0; i < 200; i++) {
      const answer = await test();
      if (answer) return answer;
      await delay();
    }
    throw new Error(description + " " + (await inspect("document.body.innerText")));
  }
  async function visibleState(task, state) {
    await waitFor(
      () =>
        inspect(
          `Array.from(document.querySelectorAll(".connector-pause li")).some(row =>row.innerText.includes(${JSON.stringify(task)})&&row.innerText.includes(${JSON.stringify(state)})&&row.innerText.includes("jira.update_issue"))`,
        ),
      "Missing visible " + task + " " + state,
    );
    console.log("PASS renderer", task, state);
  }
  async function click(label) {
    await waitFor(
      () =>
        inspect(
          `Array.from(document.querySelectorAll("button")).some(button=>button.innerText.trim()===${JSON.stringify(label)}&&!button.disabled)`,
        ),
      "Missing " + label,
    );
    await inspect(
      `Array.from(document.querySelectorAll("button")).find(button=>button.innerText.trim()===${JSON.stringify(label)}).click()`,
    );
  }
  const update = (n, workspace = workspaceId) =>
    client.callTool(
      tool,
      { id: "OPS-" + n, fields: { summary: "Synthetic " + n } },
      { workspaceId: workspace, taskId: "agent-" + n, idempotencyKey: "pause-test-" + n },
    );
  async function blocked(operation) {
    const { result, error } = await operation.then(
      (result) => ({ result }),
      (error) => ({ error }),
    );
    if (error) assert.match(error.message, /pause/i);
    else {
      assert.ok(
        result.isError || result.structuredContent?.status === "blocked",
        "A held update returned success",
      );
      assert.match(JSON.stringify(result), /pause/i);
    }
  }
  const summary = ({ pauses, calls }) => ({
    pauses: pauses.map(({ revision, workspaceId, serverId }) => ({
      revision,
      workspaceId,
      serverId,
    })),
    calls: calls.map(({ taskId, state, tool }) => ({ taskId, state, tool })),
  });
  async function verified(operation) {
    assert.equal((await operation).structuredContent.receipt.status, "verified");
  }
  if (phase === "pause") {
    assert.equal((await status()).pauses.length, 0);
    const first = verified(update(1));
    await Promise.race([
      received.promise,
      first.then(() => {
        throw new Error("First request completed before fixture acknowledged it");
      }),
    ]);
    // The real stdio connection queues this call until OPS-1 gets its response.
    const queued = blocked(update(2));
    const started = performance.now();
    await click("Pause writes");
    const paused = await waitFor(async () => {
      const snapshot = await status();
      return snapshot.pauses.length && snapshot;
    }, "Pause was not applied");
    console.log("Pause observed in", Math.ceil(performance.now() - started), "ms", summary(paused));
    const [pause] = paused.pauses;
    assert.equal(pause.workspaceId, workspaceId);
    assert.equal(pause.serverId, undefined);
    assert.ok(pause.actor);
    assert.deepEqual(
      (await inspect(`window.electronAPI.getConnectorPauseStatus({workspaceId:"${otherId}"})`))
        .pauses,
      [],
    );
    assert.ok(paused.calls.some((row) => row.taskId === "agent-1" && row.state === "in_flight"));
    assert.deepEqual(calls, ["PUT OPS-1"]);
    await visibleState("agent-1", "In flight");
    release.resolve();
    await Promise.all([first, queued]);
    await blocked(update(3));
    // A brand new task sees the pause before requesting permission from the user.
    const { AgentDaemon } = require(built("agent/daemon"));
    const { ToolRegistry } = require(built("agent/tools/registry"));
    const { MemoryService } = require(built("memory/MemoryService"));
    MemoryService.initialize(db);
    const daemon = new AgentDaemon(db, { startupRecovery: false });
    await daemon.initialize();
    const task = new TaskStore(db.getDatabase()).create({
      title: "Paused write",
      prompt: "Synthetic issue",
      workspaceId,
      status: "executing",
      agentConfig: { accessProfileId: "ask_for_approval", reviewPolicy: "off" },
    });
    const registry = new ToolRegistry(
      daemon.getEffectiveWorkspaceForTask(task.id),
      daemon,
      task.id,
    );
    await blocked(
      registry.executeTool("mcp_jira.update_issue", {
        id: "OPS-30",
        fields: { summary: "New task" },
        idempotencyKey: "pause-test-fresh",
      }),
    );
    assert.deepEqual(new ApprovalStore(db.getDatabase()).findPendingByTaskId(task.id), []);
    await daemon.cancelTask(task.id);
    await daemon.shutdown();
    await blocked(
      client.callServerTool(serverId, tool, {
        id: "OPS-31",
        fields: { summary: "Background" },
        idempotencyKey: "pause-test-bg",
      }),
    );
    console.log("PASS queued, fresh and unscoped background writes denied");
    assert.deepEqual(calls, ["PUT OPS-1", "GET OPS-1"]);
    const read = await client.callTool(
      "jira.get_issue",
      { id: "OPS-1" },
      { workspaceId, taskId: "reader" },
    );
    assert.ok(!read.isError);
    await verified(update(4, otherId));
    assert.deepEqual(calls, ["PUT OPS-1", "GET OPS-1", "GET OPS-1", "PUT OPS-4", "GET OPS-4"]);
    const snapshot = await status();
    console.log("After admission checks", summary(snapshot));
    assert.ok(snapshot.calls.some((row) => row.taskId === "agent-1" && row.state === "returned"));
    fs.writeFileSync(priorFile, JSON.stringify({ port, revision: pause.revision }));
  } else if (phase === "resume") {
    const snapshot = await status();
    assert.equal(snapshot.pauses[0].revision, prior.revision);
    await visibleState("agent-1", "Reply received");
    await blocked(update(5));
    assert.deepEqual(calls, []);
    const stale = prior.revision + 1;
    await assert.rejects(
      inspect(
        `window.electronAPI.resumeConnectorWrites({workspaceId:"${workspaceId}",revision:${stale}})`,
      ),
      /stale|changed|revision/i,
    );
    assert.equal((await status()).pauses.length, 1);
    assert.equal(prompts, 0);
    console.log("PASS stale revision refused before confirmation");
    const count = prompts;
    await click("Resume writes");
    await waitFor(() => prompts > count, "Missing cancellation dialog");
    assert.equal((await status()).pauses.length, 1);
    await blocked(update(6));
    assert.deepEqual(calls, []);
    confirm = true;
    await click("Resume writes");
    await waitFor(
      async () => (await status()).pauses.length === 0,
      "Pause still active after confirmation",
    );
    assert.equal(prompts, count + 2);
    assert.deepEqual(calls, []);
    // A caller admitted before the pause cannot use that approval after a resume.
    await blocked(
      client.callTool(
        tool,
        { id: "OPS-61", fields: { summary: "Old consent" } },
        {
          workspaceId,
          taskId: "old-consent",
          idempotencyKey: "pause-test-old",
          pauseRevision: prior.revision - 1,
        },
      ),
    );
    assert.deepEqual(calls, []);
    console.log("PASS pre-pause consent remains invalid after resume");
    await verified(update(7));
    assert.deepEqual(calls, ["PUT OPS-7", "GET OPS-7"]);
  } else if (phase === "automatic") {
    const first = update(90);
    await received.promise;
    const queued = blocked(update(91));
    assert.deepEqual((await status()).pauses, []);
    release.resolve();
    assert.equal((await first).structuredContent.receipt.status, "contradicted");
    await queued;
    const [pause] = (await status()).pauses;
    assert.equal(pause.trigger.kind, "record_mismatch");
    assert.equal(pause.trigger.tool, tool);
    assert.equal(pause.workspaceId, workspaceId);
    assert.equal(pause.serverId, undefined);
    await blocked(update(92));
    assert.deepEqual(calls, ["PUT OPS-90", "GET OPS-90"]);
    const read = await client.callTool("jira.get_issue", { id: "OPS-90" }, { workspaceId });
    assert.ok(!read.isError);
    await verified(update(93, otherId));
    assert.deepEqual(calls, ["PUT OPS-90", "GET OPS-90", "GET OPS-90", "PUT OPS-93", "GET OPS-93"]);
    fs.writeFileSync(
      priorFile,
      JSON.stringify({ port, revision: pause.revision, trigger: pause.trigger }),
    );
    console.log(
      "PASS automatic pause blocked queued and fresh agents, preserved reviewed reads and other workspace",
    );
  } else if (phase === "automatic-restart") {
    const [pause] = (await status()).pauses;
    assert.equal(pause.revision, prior.revision);
    assert.deepEqual(pause.trigger, prior.trigger);
    await blocked(update(94));
    await waitFor(
      () => inspect('document.body.innerText.includes("Automatic pause")'),
      "Missing trigger",
    );
    const coverage = (id) =>
      inspect(`window.electronAPI.getIncidentCoverage({workspaceId:"${id}"})`);
    const primary = await coverage(workspaceId);
    const jira = primary.rows.find((r) => r.tool === tool);
    assert.deepEqual(
      [jira.state, jira.calls, jira.checks, jira.triggers, jira.incident],
      ["verified", 3, 3, 1, pause.revision],
      JSON.stringify(jira),
    );
    assert.ok(!primary.rows.some((r) => r.tool === "jira.get_issue"));
    assert.doesNotMatch(JSON.stringify(primary), /synthetic|OPS-90|JIRA_ACCESS_TOKEN|127\.0\.0\.1/);
    const other = (await coverage(otherId)).rows.find((r) => r.tool === tool);
    assert.deepEqual(
      [other.state, other.calls, other.checks, other.triggers],
      ["checked", 2, 2, 0],
    );
    await click("Detection coverage");
    const visible = (text) =>
      inspect(
        `[...document.querySelectorAll(".detection-row")].some(row=>row.innerText.includes(${JSON.stringify(text)}))`,
      );
    await waitFor(() => visible("Pause verified"), "No coverage after restart");
    await inspect(
      'document.querySelector(".detection-coverage select").value="review"; document.querySelector(".detection-coverage select").dispatchEvent(new Event("change",{bubbles:true}))',
    );
    await waitFor(
      async () => !(await visible(tool)) && (await visible("Coverage gap")),
      "Expected only unresolved coverage",
    );
    await inspect(
      'document.querySelector(".detection-coverage select").value="verified"; document.querySelector(".detection-coverage select").dispatchEvent(new Event("change",{bubbles:true}))',
    );
    await click("Refresh coverage");
    await waitFor(() => visible("3/3 calls checked"), "Missing comparisons");
    await click("Review incident #" + pause.revision);
    console.log("PASS Jira coverage, workspace isolation, filters and incident link after restart");
    await waitFor(
      () =>
        inspect(
          'document.querySelector(".incident-entry")?.innerText.includes("Triggered this pause")',
        ),
      "Missing trigger call",
    );
    const report = await inspect(
      `window.electronAPI.getIncidentReport({workspaceId:"${workspaceId}"})`,
    );
    assert.equal(report.entries[0].member, pause.trigger.member);
    assert.equal(report.entries[0].tool, tool);
    await click("Resume writes");
    await waitFor(() => prompts === 1, "Missing cancel prompt");
    await blocked(update(95));
    confirm = true;
    await click("Resume writes");
    await waitFor(async () => !(await status()).pauses.length, "Missing confirmed resume");
    assert.equal(prompts, 2);
    assert.deepEqual(calls, []);
    console.log(
      "PASS automatic pause and trigger survived restart, cancelled resume, confirmed resume, no replay",
    );
  } else if (phase === "interrupt") {
    assert.equal((await status()).pauses.length, 0);
    assert.deepEqual(calls, []);
    // Interrupt a connector-specific pause with a dispatched request still outstanding.
    const interrupted = update(8);
    await Promise.race([
      received.promise,
      interrupted.then(() => {
        throw new Error("Response received before interruption");
      }),
    ]);
    await waitFor(
      () =>
        inspect(
          '!!document.querySelector(\'select[aria-label="MCP server"] option[value="qa-jira"]\')',
        ),
      "Jira option missing",
    );
    await inspect(`{
      const selector=document.querySelector('select[aria-label="MCP server"]');
      selector.value="qa-jira";
      selector.dispatchEvent(new Event("change",{bubbles:true}));
    }`);
    await click("Pause writes");
    await visibleState("agent-8", "In flight");
    const snapshot = await status();
    assert.equal(snapshot.pauses[0].serverId, serverId);
    assert.ok(snapshot.calls.some((row) => row.taskId === "agent-8" && row.state === "in_flight"));
    assert.deepEqual(calls, ["PUT OPS-8"]);
    console.log(
      "PASS interrupt. Stopping Electron with an unacknowledged PUT and an active Jira pause",
      calls,
    );
    return;
  } else {
    const snapshot = await status();
    assert.equal(snapshot.pauses[0].serverId, serverId);
    assert.ok(snapshot.calls.some((row) => row.taskId === "agent-8" && row.state === "unknown"));
    assert.ok(snapshot.calls.some((row) => row.taskId === "agent-1" && row.state === "returned"));
    await visibleState("agent-8", "Outcome unknown");
    await visibleState("agent-1", "Reply received");
    await blocked(update(9));
    assert.deepEqual(calls, []);
    console.log("Restart retained outstanding calls without replay", summary(snapshot));
  }
  console.log(
    "PASS",
    phase,
    "mutations",
    calls.filter((call) => call.startsWith("PUT")).length,
    "HTTP",
    calls,
  );
  win.destroy();
  await client.shutdown();
  http.close();
  db.close();
}

if (!process.versions.electron) launch();
else {
  const { app } = require("electron");
  const [, , phase, root] = process.argv;
  assert.equal(root, process.env.COWORK_USER_DATA_DIR);
  app.setPath("userData", root);
  app
    .whenReady()
    .then(() => drill(root, phase))
    .then(() => app.exit(0))
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
