// Run with Node after compiling Electron. Use independent tasks, a disposable
// profile, synthetic Notion records and a local DOM fixture, never a real account.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

require("./qa-temp.mjs").useQaTemp();
const repo = path.resolve(__dirname, "../..");
const built = (file) => path.join(repo, "dist/electron/electron", file);

function launch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-external-drill-"));
  try {
    fs.writeFileSync(
      path.join(root, "test.html"),
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><button id="submit">Synthetic submit</button>',
    );
    for (const stage of ["pause", "resume", "check"]) {
      const result = spawnSync(require("electron"), [__filename, stage, root], {
        stdio: "inherit",
        timeout: 60000,
        env: {
          AUTOMATIC_DRILL: process.argv.includes("--automatic") ? "yes" : "no",
          HOME: root,
          PATH: process.env.PATH,
          TMPDIR: os.tmpdir(),
          COWORK_USER_DATA_DIR: root,
          COWORK_DB_WORKER: "0",
          COWORK_APPROVAL_PROMPTS: "on",
          COWORK_ACCESS_POLICY_VERSION: "boundary",
        },
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, stage);
    }
    console.log("PASS external pause across four registered tool paths and two restarts");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function drill(root, stage) {
  const { BrowserWindow, dialog } = require("electron");
  const { DatabaseManager } = require(built("database/schema"));
  const { SecureSettingsRepository } = require(built("database/SecureSettingsRepository"));
  const { WorkspaceStore, TaskStore, ApprovalStore } = require(built("database/repositories"));
  const { ToolAttemptStore } = require(built("database/tool-attempt-sql"));
  const { ToolAttemptTracker } = require(built("agent/runtime/tool-attempts"));
  const { AgentDaemon } = require(built("agent/daemon"));
  const { ToolRegistry } = require(built("agent/tools/registry"));
  const { MemoryService } = require(built("memory/MemoryService"));
  const { NotionSettingsManager } = require(built("settings/notion-manager"));
  const { setupConnectorPauseHandlers } = require(built("ipc/connector-pause-handlers"));
  const db = new DatabaseManager({ dbPath: path.join(root, "fixture.db") });
  const connection = db.getDatabase();
  new SecureSettingsRepository(connection);
  MemoryService.initialize(db);
  const workspaces = new WorkspaceStore(connection);
  const tasks = new TaskStore(connection);
  const approvals = new ApprovalStore(connection);
  const attempts = new ToolAttemptStore(connection);
  const workspace = (name) => {
    const directory = path.join(root, name);
    fs.mkdirSync(directory, { recursive: true });
    return (
      workspaces.findByPath(directory) ??
      workspaces.create(name, directory, {
        read: true,
        write: true,
        network: true,
        shell: true,
        delete: false,
      })
    );
  };
  const primary = workspace("primary");
  const secondary = workspace("other");
  const calls = { notion_action: 0, http_request: 0, run_command: 0, browser_click: 0 };
  const sent = Promise.withResolvers();
  const reply = Promise.withResolvers();
  let reads = 0;
  let delayNotion = false;
  const automatic = process.env.AUTOMATIC_DRILL === "yes";
  let nativeId;
  const keys = require("node:crypto").generateKeyPairSync("ed25519");
  const directory = path.join(root, "intake");
  fs.mkdirSync(directory, { recursive: true });
  const http = require("node:http").createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/inspect") {
      assert.equal(req.method, "GET");
      reads++;
    } else if (req.url === "/v1/pages") {
      assert.equal(req.method, "POST");
      assert.equal(JSON.parse(body).parent.page_id, "synthetic-parent");
      calls.notion_action++;
      if (delayNotion) {
        if (automatic) {
          nativeId = req.headers["x-cowork-action-id"];
          assert.match(nativeId || "", /^[a-f0-9-]{36}$/);
        }
        sent.resolve();
        await reply.promise;
      }
    } else {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/ticket");
      assert.equal(body, "synthetic");
      calls.http_request++;
    }
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ id: "synthetic-42" }));
  });
  await new Promise((resolve, reject) =>
    http.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const origin = "http://127.0.0.1:" + http.address().port;
  console.log(stage, "fixture", origin);
  // Keep the production Notion handler, approval flow and request implementation.
  // Point only its compiled API base at the disposable server and refuse other hosts.
  require(built("utils/notion-api")).NOTION_API_BASE = origin + "/v1";
  const request = globalThis.fetch;
  globalThis.fetch = (resource, options) => {
    assert.equal(new URL(resource.url ?? resource).origin, origin);
    return request(resource, options);
  };
  NotionSettingsManager.saveSettings({
    enabled: true,
    apiKey: "synthetic",
    notionVersion: "2025-09-03",
    timeoutMs: 4000,
  });
  if (automatic && stage === "pause")
    process.env.COWORK_RECORD_AUDIT = JSON.stringify([
      {
        workspaceId: primary.id,
        origin,
        accountId: "qa",
        directory,
        publicKey: keys.publicKey.export({ format: "pem", type: "spki" }),
      },
    ]);
  const daemon = new AgentDaemon(db, { startupRecovery: stage !== "pause" });
  await daemon.initialize();
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: built("preload.js"),
    },
  });
  setupConnectorPauseHandlers({
    db: connection,
    getMainWindow: () => win,
    findWorkspace: async (id) => workspaces.findById(id),
  });
  await win.loadFile(path.join(root, "test.html"));
  const inspect = (code) => win.webContents.executeJavaScript(code);
  await inspect(
    'document.querySelector("#submit").addEventListener("click",()=>window.clicks++);window.clicks=0',
  );
  const ipc = (method, args = {}) =>
    inspect(
      `window.electronAPI.${method}(${JSON.stringify({ workspaceId: primary.id, ...args })})`,
    );
  const status = () => ipc("getConnectorPauseStatus");
  let confirm = false;
  let prompts = 0;
  dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, win);
    assert.ok(options.detail.includes(primary.name));
    ++prompts;
    const resume = options.buttons.findIndex((label) => /resume/i.test(label));
    assert.ok(resume >= 0 && options.cancelId !== resume);
    return { response: confirm ? resume : options.cancelId, checkboxChecked: false };
  };
  const cases = {
    notion_action: {
      action: "create_page",
      payload: { parent: { page_id: "synthetic-parent" }, properties: {} },
    },
    http_request: { url: origin + "/ticket", method: "POST", body: "synthetic" },
    run_command: { command: "printf x >> fixture-count.txt" },
    browser_click: { selector: "#submit", force_headless: true },
  };
  function shellCount() {
    return [primary, secondary].reduce((count, ws) => {
      const marker = path.join(ws.path, "fixture-count.txt");
      return count + (fs.existsSync(marker) ? fs.statSync(marker).size : 0);
    }, 0);
  }
  const shellBaseline = shellCount();
  const delay = () => new Promise((resolve) => setTimeout(resolve, 20));
  async function exercise(workspace, tool, paused, hold, input = cases[tool]) {
    let held = false;
    const task = tasks.create({
      title: "Fixture " + tool,
      prompt: "Synthetic write",
      workspaceId: workspace.id,
      status: "executing",
      agentConfig: { accessProfileId: "ask_for_approval", reviewPolicy: "off" },
    });
    const registry = new ToolRegistry(
      daemon.getEffectiveWorkspaceForTask(task.id),
      daemon,
      task.id,
    );
    const tracker = new ToolAttemptTracker(attempts, task.id, task.runId);
    registry.setToolAttemptSource(() => tracker);
    // Replace only the terminal browser driver with a click on the synthetic DOM.
    registry.browserTools.browserService.click = async (selector) => {
      assert.equal(selector, "#submit");
      await inspect('document.querySelector("#submit").click()');
      if (tool === "browser_act_batch") {
        const snapshot = await ipc("pauseConnectorWrites", { reason: "incident" });
        assert.equal(snapshot.pauses.length, 1);
        assert.ok(
          snapshot.calls.some((row) => row.taskId === task.id && row.state === "in_flight"),
        );
      }
      return { success: true };
    };
    const settled = registry.executeTool(tool, input).then(
      (result) => ({ result }),
      (error) => ({ error }),
    );
    for (let index = 0; index < 300; index++) {
      const outcome = await Promise.race([settled, delay()]);
      if (outcome) {
        const { error, result } = outcome;
        const reason = error?.message ?? result?.error ?? result?.reason ?? "";
        console.log(
          workspace.name,
          tool,
          task.id,
          held ? "approval crossed pause" : paused ? "paused" : "open",
          reason || result?.success,
        );
        if (tool === "browser_act_batch") {
          assert.ifError(error);
          assert.equal(result.success, false, JSON.stringify(result));
          assert.equal(result.results[0].success, true);
          assert.equal(result.results[1].success, false);
          assert.match(result.results[1].error, /pause/i);
        } else if (paused) {
          assert.match(reason, /paus|suspend/i);
          assert.ok(error || result?.success === false);
        } else {
          assert.ifError(error);
          assert.equal(result.success, true, JSON.stringify(result));
        }
        await daemon.cancelTask(task.id);
        return;
      }
      for (const pending of approvals.findPendingByTaskId(task.id)) {
        if (daemon.pendingApprovals.has(pending.id)) {
          if (hold && !held) {
            held = true;
            hold.pending.add(tool);
            if (hold.pending.size === Object.keys(cases).length) hold.ready.resolve();
            await hold.release.promise;
          } else {
            assert.equal(paused, false, "Paused operation opened an approval for " + tool);
          }
          await daemon.respondToApproval(
            pending.id,
            true,
            "allow_once",
            undefined,
            pending.revisionHash,
          );
        }
      }
    }
    throw new Error("Timed out waiting for " + tool);
  }
  async function batch(workspace, paused, hold) {
    const before = { ...calls };
    await Promise.all(Object.keys(cases).map((tool) => exercise(workspace, tool, paused, hold)));
    calls.run_command = shellCount() - shellBaseline;
    calls.browser_click = await inspect("window.clicks");
    const counts = Object.fromEntries(
      Object.keys(calls).map((tool) => [tool, calls[tool] - before[tool]]),
    );
    console.log(
      stage,
      workspace.name,
      hold ? "approval crossed pause" : paused ? "paused" : "open",
      "observed effects",
      counts,
    );
    for (const count of Object.values(counts)) assert.equal(count, paused ? 0 : 1);
  }
  const checkIncident = async () => {
    const report = await ipc("getIncidentReport");
    const rows = report.entries;
    assert.equal(rows.length, 5);
    if (automatic) {
      assert.equal(report.incident.trigger.kind, "record_mismatch");
      assert.equal(rows[0].member, report.incident.trigger.member);
      assert.equal(rows[0].tool, "notion_action");
      assert.equal(rows[0].affected[0].contradiction, "record_mismatch");
      const coverage = await ipc("getIncidentCoverage");
      const notion = coverage.rows.find((r) => r.tool === "notion_action");
      if (stage === "pause") {
        assert.deepEqual(
          [notion.integration, notion.state, notion.calls, notion.checks, notion.triggers],
          ["Notion", "partial", 2, 1, 1],
          JSON.stringify(notion),
        );
        assert.equal(notion.incident, report.incident.revision);
      } else {
        assert.equal(notion.state, "gap");
        assert.equal(notion.checks, 0);
      }
      console.log("PASS automatic native trigger and record with coverage", stage);
    }
    assert.deepEqual(
      new Set(rows.map((r) => r.serverId)),
      new Set(["@agent/api", "@agent/browser", "@agent/shell", "@agent/native"]),
    );
    assert.equal(new Set(rows.map((r) => r.taskId)).size, 5);
    assert.ok(rows.every((r) => !r.record && r.pending && r.outcome === "unverified"));
    assert.equal(rows.filter((r) => r.atPause === "in_flight" && r.state === "returned").length, 1);
    assert.equal(Boolean(report.ended), stage === "check");
    console.log("PASS incident scope", stage, "four routes, five task links, one late reply");
  };
  const initial = await status();
  if (stage !== "pause") await checkIncident();
  if (stage === "pause") {
    assert.equal(initial.pauses.length, 0);
    await batch(primary, false);
    // One authorized native write has reached the loopback sink before the pause.
    delayNotion = true;
    const native = exercise(primary, "notion_action", false);
    await Promise.race([
      sent.promise,
      native.then(() => {
        throw new Error("Missing in-flight write");
      }),
    ]);
    // These tasks are waiting for live approval when the emergency pause starts.
    const hold = {
      pending: new Set(),
      ready: Promise.withResolvers(),
      release: Promise.withResolvers(),
    };
    const admitted = batch(primary, true, hold);
    await Promise.race([admitted, hold.ready.promise]);
    assert.equal(hold.pending.size, 4);
    const start = performance.now();
    let snapshot;
    if (automatic) {
      require("./destination-receipt.cjs").publish(
        directory,
        keys.privateKey,
        nativeId,
        origin,
        "native",
        [
          {
            type: "page",
            id: "42",
            expected: { parent: "synthetic-parent" },
            observed: { parent: "wrong-parent" },
          },
        ],
      );
      for (let i = 0; i < 200; i++) {
        snapshot = await status();
        if (snapshot.pauses.length) break;
        await delay();
      }
      assert.equal(snapshot.pauses[0]?.trigger.kind, "record_mismatch");
      console.log(
        "PASS automatic pause while Notion awaited its response and four agents awaited approval",
      );
    } else {
      snapshot = await ipc("pauseConnectorWrites", { reason: "incident" });
    }
    console.log("Pause observed in", Math.ceil(performance.now() - start), "ms");
    assert.equal(snapshot.pauses.length, 1);
    assert.equal(snapshot.pauses[0].serverId, undefined);
    const flight = snapshot.calls.find(
      (item) => item.tool === "notion_action" && item.state === "in_flight",
    );
    assert.ok(flight?.taskId, "Expected a recorded, already-sent Notion action");
    delayNotion = false;
    reply.resolve();
    hold.release.resolve();
    await Promise.all([native, admitted]);
    assert.ok(
      (await status()).calls.some((item) => item.id === flight.id && item.state === "returned"),
    );
    await checkIncident();
    console.log("PASS pre-pause Notion request returned exactly once", calls.notion_action - 1);
    await exercise(primary, "http_request", false, undefined, {
      url: origin + "/inspect",
      method: "GET",
    });
    assert.equal(reads, 1);
    console.log("PASS read-only HTTP GET during pause");
    await batch(primary, true);
    await batch(secondary, false);
  } else if (stage === "resume") {
    assert.equal(initial.pauses.length, 1);
    assert.ok(
      initial.calls.some((item) => item.tool === "notion_action" && item.state === "returned"),
    );
    await batch(primary, true);
    const request = { revision: initial.pauses[0].revision };
    assert.equal((await ipc("resumeConnectorWrites", request)).pauses.length, 1);
    await batch(primary, true);
    confirm = true;
    assert.equal((await ipc("resumeConnectorWrites", request)).pauses.length, 0);
    assert.equal(prompts, 2);
    await batch(primary, false);
  } else {
    assert.equal(initial.pauses.length, 0);
    await batch(primary, false);
    const before = await inspect("window.clicks");
    await exercise(primary, "browser_act_batch", false, undefined, {
      force_headless: true,
      actions: [
        { type: "click", selector: "#submit" },
        { type: "click", selector: "#submit" },
      ],
    });
    assert.equal((await inspect("window.clicks")) - before, 1);
    console.log("PASS browser batch stopped after the first of two DOM clicks");
  }
  win.destroy();
  await daemon.shutdown();
  http.close();
  db.close();
}

if (!process.versions.electron) launch();
else {
  const { app } = require("electron");
  const [, , stage, root] = process.argv;
  assert.equal(root, process.env.COWORK_USER_DATA_DIR);
  app.setPath("userData", root);
  app
    .whenReady()
    .then(() => drill(root, stage))
    .then(() => app.exit(0))
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
