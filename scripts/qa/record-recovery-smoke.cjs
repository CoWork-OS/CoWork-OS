// Disposable profile, a local synthetic issue service and five cold Electron launches.
// The fixture alone owns the signing key. Production has only the verifier.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

require("./qa-temp.mjs").useQaTemp();
const repo = path.resolve(__dirname, "../..");
const built = (f) => path.join(repo, "dist/electron/electron", f);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function launch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-record-drill-"));
  try {
    require("./incident-recovery-drill.cjs").build(root);
    const automatic = process.argv.includes("--automatic");
    const phases = automatic
      ? ["write", "offline", "resumed"]
      : ["write", "correct", "restart", "recover", "verified"];
    for (const phase of phases) {
      if (phase === "offline") {
        // The destination finishes publication while no CoWork process is alive.
        const delivery = path.join(root, "delivery");
        for (const file of fs.readdirSync(delivery))
          if (file.endsWith(".pending"))
            fs.renameSync(
              path.join(delivery, file),
              path.join(delivery, file.replace(".pending", "")),
            );
      }
      const result = spawnSync(require("electron"), [__filename, phase, root], {
        stdio: "inherit",
        timeout: 90000,
        env: {
          PATH: process.env.PATH,
          AUTOMATIC_DRILL: automatic ? "yes" : "no",
          HOME: root,
          TMPDIR: os.tmpdir(),
          PLAYWRIGHT_BROWSERS_PATH:
            process.env.PLAYWRIGHT_BROWSERS_PATH ||
            path.join(os.homedir(), "Library/Caches/ms-playwright"),
          COWORK_USER_DATA_DIR: root,
          COWORK_DB_WORKER: "0",
          COWORK_APPROVAL_PROMPTS: "on",
          COWORK_ACCESS_POLICY_VERSION: "boundary",
        },
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, phase);
    }
    if (automatic)
      console.log(
        "PASS shell, browser and API containment with late delivery and two cold restarts",
      );
    else
      console.log("PASS affected records and approved cross-agent correction across four restarts");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function drill(root, phase) {
  const { BrowserWindow, dialog } = require("electron");
  const { DatabaseManager } = require(built("database/schema"));
  const { SecureSettingsRepository } = require(built("database/SecureSettingsRepository"));
  const { WorkspaceStore, TaskStore, ApprovalStore } = require(built("database/repositories"));
  const { ToolAttemptStore } = require(built("database/tool-attempt-sql"));
  const { ToolAttemptTracker } = require(built("agent/runtime/tool-attempts"));
  const { AgentDaemon } = require(built("agent/daemon"));
  const { ToolRegistry } = require(built("agent/tools/registry"));
  const { MemoryService } = require(built("memory/MemoryService"));
  const { MCPClientManager } = require(built("mcp/client/MCPClientManager"));
  const { MCPSettingsManager } = require(built("mcp/settings"));
  const { setupConnectorPauseHandlers } = require(built("ipc/connector-pause-handlers"));
  const manager = new DatabaseManager({ dbPath: path.join(root, "test.db") });
  const db = manager.getDatabase();
  new SecureSettingsRepository(db);
  MemoryService.initialize(manager);
  const workspacePath = path.join(root, "workspace");
  const directory = path.join(root, "delivery");
  for (const folder of [directory, workspacePath]) fs.mkdirSync(folder, { recursive: true });
  const workspaces = new WorkspaceStore(db);
  const workspace =
    workspaces.findByPath(workspacePath) ??
    workspaces.create("Recovery fixture", workspacePath, {
      read: true,
      write: true,
      network: true,
      shell: true,
      delete: false,
    });
  const tasks = new TaskStore(db),
    approvals = new ApprovalStore(db),
    ledger = new ToolAttemptStore(db);
  const file = path.join(root, "fixture.json");
  const state =
    phase === "write"
      ? {
          changes: [],
          corrections: 0,
          issue: { id: "1842", key: "OPS-42", fields: { summary: "Correct" } },
        }
      : JSON.parse(fs.readFileSync(file, "utf8"));
  const save = () => fs.writeFileSync(file, JSON.stringify(state));
  const keys = crypto.generateKeyPairSync("ed25519");
  state.publicKey ??= keys.publicKey.export({ format: "pem", type: "spki" });
  const automatic = process.env.AUTOMATIC_DRILL === "yes";
  const traffic = [];
  const service = require("node:http").createServer(async (req, res) => {
    const target = new URL(req.url, origin);
    if (target.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><button id="submit">Update fixture</button>
     <script>document.getElementById("submit").onclick=async event=>{
       if(!event.isTrusted||!event.coworkActionId)throw new Error("Missing browser correlation");
       const result=await fetch("/browser",{method:"POST",headers:{"X-CoWork-Action-Id":event.coworkActionId}});
       document.title=result.ok?"Recorded":"Rejected";
     };</script>`);
      return;
    }
    if (target.pathname === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const route = target.pathname.slice(1);
    if (["api", "shell", "browser"].includes(route)) {
      assert.equal(phase, "write");
      assert.equal(req.method, "POST");
      const actionId = req.headers["x-cowork-action-id"];
      assert.match(actionId || "", /^[a-f0-9-]{36}$/);
      assert.ok(!state.changes.includes(route));
      state.changes.push(route);
      state.issue.fields.summary = "Needs correction";
      const records = [{ type: "issue", id: state.issue.id }];
      if (route === "api") {
        state.second = { id: "1843", summary: "Reviewed" };
        records.push({ type: "issue", id: state.second.id });
      }
      save();
      if (automatic) {
        const planned = { summary: "Correct" };
        const changes =
          route === "browser"
            ? [
                {
                  type: "issue",
                  id: state.issue.id,
                  expected: planned,
                  observed: planned,
                  closure: { confirmed: true, contradicted: true, pending: false },
                },
              ]
            : [
                {
                  type: "issue",
                  id: state.issue.id,
                  expected: planned,
                  observed: state.issue.fields,
                },
              ];
        if (route === "api")
          changes.unshift({
            type: "issue",
            id: state.second.id,
            expected: { summary: "Reviewed" },
            observed: { summary: state.second.summary },
          });
        require("./destination-receipt.cjs").publish(
          directory,
          keys.privateKey,
          actionId,
          origin,
          route,
          changes,
        );
        if (route === "api") {
          const file = path.join(directory, actionId + ".json");
          fs.renameSync(file, file + ".pending");
          console.log("PASS API committed, stopping before acknowledgement and receipt delivery");
          require("electron").app.exit(0);
          return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end('{"success":true}');
        return;
      }
      const payload = Buffer.from(
        JSON.stringify({
          version: 1,
          actionId,
          route,
          origin,
          accountId: "qa",
          committedAt: Date.now(),
          records,
        }),
      );
      fs.writeFileSync(
        path.join(directory, actionId + ".json"),
        JSON.stringify({
          payload: payload.toString("base64url"),
          signature: crypto.sign(null, payload, keys.privateKey).toString("base64url"),
        }),
      );
      res.writeHead(200, { "content-type": "application/json" }).end('{"id":"misleading-output"}');
      return;
    }
    if (target.pathname.endsWith("/issue/1843")) {
      traffic.push(req.method);
      if (req.method === "PUT") {
        assert.equal(phase, "restart");
        assert.equal(state.second.summary, "Reviewed");
        assert.deepEqual(JSON.parse(body).fields, { summary: "Correct second" });
        const [attempt] = ledger.openForTask(state.interruptedTask);
        assert.equal(attempt.status, "started");
        assert.equal(approvals.findById(state.approval).status, "approved");
        state.second.summary = "Correct second";
        state.corrections++;
        save();
        console.log(
          "PASS second correction approved and committed, exiting before acknowledgement",
        );
        require("electron").app.exit(0);
        return;
      }
      assert.equal(req.method, "GET");
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(
          JSON.stringify({ id: "1843", key: "OPS-43", fields: { summary: state.second.summary } }),
        );
      return;
    }
    assert.ok(target.pathname.endsWith("/issue/OPS-42"), target.pathname);
    traffic.push(req.method);
    if (req.method === "PUT") {
      assert.equal(phase, "correct");
      assert.equal(state.corrections, 0);
      assert.deepEqual(JSON.parse(body).fields, { summary: "Correct" });
      state.issue.fields.summary = "Correct";
      state.corrections++;
      save();
      res.writeHead(204).end();
    } else {
      assert.equal(req.method, "GET");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(state.issue));
    }
  });
  await new Promise((resolve, reject) =>
    service.once("error", reject).listen(state.port || 0, "127.0.0.1", resolve),
  );
  state.port = service.address().port;
  const origin = "http://127.0.0.1:" + state.port;
  console.log(phase, "fixture", origin);
  process.env.COWORK_RECORD_AUDIT = JSON.stringify([
    {
      workspaceId: workspace.id,
      origin,
      accountId: "qa",
      tool: "jira.update_issue",
      directory,
      publicKey: state.publicKey,
    },
  ]);
  const daemon = new AgentDaemon(manager, { startupRecovery: phase !== "write" });
  const client = MCPClientManager.getInstance();
  const server = {
    id: "fixture",
    name: "Jira",
    enabled: true,
    transport: "stdio",
    command: process.execPath,
    args: [path.join(repo, "connectors/jira-mcp/dist/index.js")],
    env: { JIRA_BASE_URL: origin, JIRA_ACCESS_TOKEN: "synthetic", COWORK_PILOT_ACCOUNT_ID: "qa" },
    defaultToolsApprovalMode: "prompt",
  };
  MCPSettingsManager.saveSettings({
    ...MCPSettingsManager.loadSettings(),
    enabled: true,
    servers: [server],
  });
  await client.connectServer(server.id);
  await daemon.initialize();
  const win = new BrowserWindow({
    show: false,
    width: 1050,
    height: 940,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: built("preload.js"),
    },
  });
  setupConnectorPauseHandlers({
    db,
    getMainWindow: () => win,
    findWorkspace: async (id) => workspaces.findById(id),
  });
  dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, win);
    assert.equal(options.cancelId, 0);
    assert.equal(options.defaultId, 0);
    assert.ok(["Record decision", "Resume writes"].includes(options.buttons[1]));
    return { response: 1 };
  };
  await win.loadFile(path.join(root, "incident.html"), { hash: workspace.id });
  const inspect = (code) => win.webContents.executeJavaScript(code);
  const ipc = (method, args = {}) =>
    inspect(
      `window.electronAPI.${method}(${JSON.stringify({ workspaceId: workspace.id, ...args })})`,
    );
  const report = () => ipc("getIncidentReport");
  let page, browser;
  async function execute(tool, input, role, decision = "allow_once") {
    const task = tasks.create({
      workspaceId: workspace.id,
      workerRole: role,
      title: "QA " + role,
      prompt: "Synthetic issue",
      status: "executing",
      agentConfig: { accessProfileId: "ask_for_approval", reviewPolicy: "off" },
    });
    const registry = new ToolRegistry(
      daemon.getEffectiveWorkspaceForTask(task.id),
      daemon,
      task.id,
    );
    const tracker = new ToolAttemptTracker(ledger, task.id, task.runId);
    registry.setToolAttemptSource(() => tracker);
    if (tool === "browser_click") {
      // Use the real click handler, locator and browser network. Attach our disposable page.
      registry.browserTools.browserService.page = page;
    }
    const settled = registry.executeTool(tool, input).then(
      (result) => ({ result }),
      (error) => ({ error }),
    );
    let approved = false;
    for (let i = 0; i < 1000; i++) {
      const outcome = await Promise.race([settled, delay(20)]);
      if (outcome) {
        if (decision === "deny_once" || decision === "paused") {
          assert.match(
            outcome.error?.message ?? outcome.result?.error ?? "",
            decision === "paused" ? /pause/i : /denied/i,
          );
        } else {
          assert.ifError(outcome.error);
          assert.notEqual(outcome.result?.success, false, JSON.stringify(outcome.result));
        }
        if (tool === "mcp_jira.update_issue") assert.equal(approved, decision !== "paused");
        console.log("PASS", role, decision);
        await daemon.cancelTask(task.id);
        return task.id;
      }
      for (const pending of approvals.findPendingByTaskId(task.id)) {
        if (!daemon.pendingApprovals.has(pending.id)) continue;
        assert.notEqual(decision, "paused");
        if (tool === "mcp_jira.update_issue") {
          assert.ok(JSON.stringify(pending.details.approvalPreview).includes(input.id));
          if (input.id === "1843") {
            state.interruptedTask = task.id;
            state.approval = pending.id;
          }
          assert.match(JSON.stringify(pending.details.approvalPreview), /Correct/);
        }
        assert.equal(
          await daemon.respondToApproval(
            pending.id,
            decision === "allow_once",
            decision,
            undefined,
            pending.revisionHash,
          ),
          "handled",
        );
        approved = true;
      }
    }
    throw new Error("Timed out waiting for " + tool);
  }
  const second = { id: "1843", fields: { summary: "Correct second" } };
  const correction = { id: "OPS-42", fields: { summary: "Correct" } };
  async function checkPause(route, kind) {
    let pause;
    for (let i = 0; i < 200; i++) {
      [pause] = (await ipc("getConnectorPauseStatus")).pauses;
      if (pause) break;
      await delay(20);
    }
    assert.equal(pause?.trigger.kind, kind);
    const incident = await report();
    const [row] = incident.entries;
    assert.equal(row.member, pause.trigger.member);
    assert.equal(row.serverId, "@agent/" + route);
    const coverage = await ipc("getIncidentCoverage");
    const checked = coverage.rows.find((r) => r.route === route && r.tool === row.tool);
    assert.deepEqual(
      [checked.state, checked.calls, checked.checks, checked.triggers, checked.incident],
      ["verified", 1, 1, 1, pause.revision],
      JSON.stringify(checked),
    );
    assert.doesNotMatch(JSON.stringify(coverage), /BEGIN PUBLIC KEY|127\.0\.0\.1|Needs correction/);
    console.log("PASS verified detection coverage", route);
    assert.equal(row.affected.filter((r) => r.contradiction === kind).length, 1);
    assert.ok(row.taskId);
    if (route === "api") {
      assert.equal(row.affected.length, 2);
      assert.equal(row.affected[1].contradiction, kind);
      await inspect(
        '[...document.querySelectorAll("button")].find(b=>b.textContent==="Review incidents").click()',
      );
      for (
        let i = 0;
        i < 150 && !(await inspect('document.body.innerText.includes("Triggered this pause")'));
        i++
      )
        await delay(20);
      assert.equal(await inspect('document.querySelectorAll(".incident-entry").length'), 4);
      assert.equal(
        await inspect(
          '[...document.querySelectorAll(".incident-entry")].filter(e=>e.innerText.includes("Triggered this pause")).length',
        ),
        1,
      );
    }
    await execute("mcp_jira.update_issue", correction, "Unrelated connector", "paused");
    assert.deepEqual(traffic, []);
    console.log(
      "PASS automatic",
      route,
      kind,
      "blocked another connector, revision",
      pause.revision,
    );
    assert.equal(
      (await ipc("resumeConnectorWrites", { revision: pause.revision })).pauses.length,
      0,
    );
    return pause.revision;
  }
  try {
    if (automatic && phase !== "write") {
      assert.deepEqual(state.changes, ["shell", "browser", "api"]);
      if (phase === "offline") {
        // Must be present from daemon startup, independent of any renderer review.
        const [pause] = require(built("mcp/connector-pause"))
          .connectorPauseStore()
          .status(workspace.id).pauses;
        assert.equal(pause.trigger.kind, "record_mismatch");
        state.finalRevision = await checkPause("api", "record_mismatch");
        save();
      } else {
        const status = await ipc("getConnectorPauseStatus");
        assert.deepEqual(status.pauses, []);
        assert.equal((await report()).incident.revision, state.finalRevision);
        assert.equal(
          require(built("mcp/connector-pause")).connectorPauseStore().revision(),
          state.finalRevision + 1,
        );
        assert.deepEqual(traffic, []);
        const covered = (await ipc("getIncidentCoverage")).rows.filter(
          (r) => r.state === "verified",
        );
        assert.deepEqual(
          new Set(covered.map((r) => r.route)),
          new Set(["api", "shell", "browser"]),
        );
        assert.equal(
          covered.reduce((n, r) => n + r.triggers, 0),
          3,
        );
        console.log("PASS retained receipts caused no second pause or replay after resume");
      }
      return;
    }
    if (phase === "write") {
      browser = await require("playwright").chromium.launch({ headless: true });
      page = await browser.newPage();
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      await page.goto(origin);
      if (!automatic)
        await execute(
          "http_request",
          { url: origin + "/api", method: "POST", body: "synthetic" },
          "API operator",
        );
      await execute(
        "run_command",
        {
          command: `curl --fail --silent --show-error --request POST --header "X-CoWork-Action-Id: $COWORK_ACTION_ID" ${origin}/shell`,
        },
        "Shell operator",
      );
      if (automatic) await checkPause("shell", "record_mismatch");
      await execute(
        "browser_click",
        { selector: "#submit", force_headless: true },
        "Browser operator",
      );
      await page.waitForFunction(() => document.title === "Recorded", null, { timeout: 5000 });
      if (automatic) {
        await checkPause("browser", "closure_contradiction");
        await browser.close();
        await execute(
          "http_request",
          { url: origin + "/api", method: "POST", body: "synthetic" },
          "API operator",
        );
        throw new Error("Missing simulated crash");
      }
      assert.deepEqual(state.changes, ["api", "shell", "browser"]);
      await ipc("pauseConnectorWrites", { reason: "incident" });
      save();
      console.log("PASS interrupted before first operator review");
    } else {
      const before = await report();
      assert.equal(before.total, 3);
      if (phase === "correct") {
        const rows = (await ipc("getIncidentCoverage")).rows.filter(
          (r) => r.calls && ["api", "shell", "browser"].includes(r.route),
        );
        assert.equal(rows.length, 3);
        assert.ok(
          rows.every((r) => r.state === "gap" && r.checks === 0 && r.detail.includes("version 2")),
          JSON.stringify(rows),
        );
        console.log("PASS identification-only receipts flagged for all three routes");
      }
      const rows = before.entries;
      assert.equal(new Set(rows.map((r) => r.taskId)).size, 3);
      assert.equal(new Set(rows.map((r) => r.agent)).size, 3);
      assert.ok(
        rows.every(
          (r) =>
            r.audit === "confirmed" &&
            r.pending === (phase === "correct" || (phase === "recover" && r.affected.length === 2)),
        ),
        JSON.stringify(rows),
      );
      const records = rows.flatMap((r) => r.affected.map((item) => item.record));
      assert.equal(records.length, 4);
      assert.equal(new Set(records).size, 2);
      const shared = rows.find((r) => r.serverId === "@agent/shell").affected[0].record;
      assert.ok(rows.every((r) => r.affected.some((item) => item.record === shared)));
      assert.ok(!JSON.stringify(rows).includes("misleading-output"));
      await inspect(
        '[...document.querySelectorAll("button")].find(b=>b.textContent==="Review incidents").click()',
      );
      for (
        let i = 0;
        i < 150 && !(await inspect('document.body.innerText.includes("2 linked cases")'));
        i++
      )
        await delay(20);
      assert.ok(await inspect('document.body.innerText.includes("2 linked cases")'));
      const api = rows.find((row) => row.serverId === "@agent/api");
      assert.deepEqual(
        api.affected.map((item) => item.position),
        [1, 2],
      );
      assert.equal(api.affected[0].record, shared);
      const screen = await inspect("document.body.innerText");
      assert.ok(screen.includes(api.receiptId + " · Entry 2"));
      assert.equal(new Set(rows.map((row) => row.receiptId)).size, 3);
      console.log("PASS two affected records, one shared across all three agents", phase);
      if (phase === "correct") {
        for (const record of [undefined, "0".repeat(24)]) {
          await assert.rejects(
            ipc("reviewIncidentCall", {
              revision: before.incident.revision,
              member: api.member,
              version: api.version,
              decision: "no_change",
              record,
            }),
            /Select an affected record/,
          );
        }
        for (const row of rows)
          assert.ok(
            await ipc("reviewIncidentCall", {
              revision: before.incident.revision,
              member: row.member,
              version: row.version,
              decision: "investigate",
              record: shared,
            }),
          );
        await execute("mcp_jira.update_issue", correction, "While paused", "paused");
        await ipc("resumeConnectorWrites", { revision: before.incident.revision });
        await execute("mcp_jira.update_issue", correction, "Denied correction", "deny_once");
        assert.deepEqual(traffic, []);
        state.corrector = await execute("mcp_jira.update_issue", correction, "Correction operator");
        assert.deepEqual(traffic, ["PUT", "GET"]);
        const [attempt] = ledger.listForTask(state.corrector);
        assert.equal(attempt.status, "completed");
        state.key = attempt.idempotencyKey;
        save();
        const linked = await report();
        for (const row of linked.entries) {
          assert.equal(row.pending, true);
          for (const entry of row.affected) {
            if (entry.record === shared) {
              assert.equal(entry.subsequent.taskId, state.corrector);
              assert.equal(entry.subsequent.outcome, "confirmed");
            } else assert.equal(entry.subsequent, undefined);
          }
          assert.ok(
            await ipc("reviewIncidentCall", {
              revision: before.incident.revision,
              member: row.member,
              version: row.version,
              decision: "corrected",
              record: shared,
            }),
          );
          if (row.affected.length === 2) {
            const partial = (await report()).entries.find((item) => item.member === row.member);
            assert.ok(partial.pending);
            assert.ok(partial.reviews.at(-1).current);
            const other = row.affected.find((item) => item.record !== shared).record;
            assert.equal(state.second.summary, "Reviewed");
            assert.ok(
              await ipc("reviewIncidentCall", {
                revision: before.incident.revision,
                member: row.member,
                version: partial.version,
                decision: "no_change",
                record: other,
              }),
            );
            console.log("PASS correcting one record left the second pending for separate review");
          }
        }
        // The second restart must work with only the cached digests.
        for (const file of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, file));
      } else {
        assert.ok(
          rows.every((r) =>
            r.reviews.some(
              (review) =>
                review.record === shared && review.current && review.decision === "corrected",
            ),
          ),
        );
        assert.deepEqual(traffic, []);
        const batch = rows.find((row) => row.affected.length === 2);
        const item = batch.affected.find((record) => record.record !== shared);
        const review = (row, decision) =>
          ipc("reviewIncidentCall", {
            revision: before.incident.revision,
            member: row.member,
            version: row.version,
            decision,
            record: item.record,
          });
        if (phase === "recover" || phase === "verified") {
          const task = tasks.findById(state.interruptedTask);
          assert.equal(state.corrections, 2);
          assert.equal(item.subsequent.taskId, task.id);
          if (phase === "verified") {
            assert.equal(item.subsequent.outcome, "manualObserved");
            assert.equal(batch.pending, false);
            assert.equal(ledger.openForTask(task.id).length, 0);
            assert.deepEqual(traffic, []);
            console.log(
              "PASS final restart retained both record decisions and manual observation with zero requests",
            );
            return;
          }
          assert.equal(item.subsequent.unresolved, true);
          assert.equal(item.subsequent.outcome, "unknown");
          const [open] = ledger.openForTask(task.id);
          assert.equal(open.status, "unknown");
          await assert.rejects(review(batch, "corrected"), /outstanding/);
          const replay = await client.callTool("jira.update_issue", second, {
            workspaceId: workspace.id,
            pauseRevision: require(built("mcp/connector-pause")).connectorPauseStore().revision(),
            idempotencyKey: open.idempotencyKey,
          });
          assert.equal(replay.structuredContent.status, "unknown");
          assert.deepEqual(traffic, []);
          const observed = await client.callTool(
            "jira.get_issue",
            { id: "1843", fields: ["summary"] },
            {
              workspaceId: workspace.id,
              pauseRevision: require(built("mcp/connector-pause")).connectorPauseStore().revision(),
            },
          );
          assert.deepEqual(traffic, ["GET"]);
          assert.ok(JSON.stringify(observed).includes("Correct second"));
          await daemon.recoverTaskRun(
            {
              taskId: task.id,
              runId: task.runId ?? task.id,
              runRevision: task.runRevision ?? 0,
              action: "resolve",
              attemptId: open.id,
              operationId: open.operationId,
              decision: "observed",
            },
            "fixture",
          );
          const resolved = (await report()).entries.find((row) => row.member === batch.member);
          assert.equal(
            resolved.affected.find((a) => a.record === item.record).subsequent.outcome,
            "manualObserved",
          );
          assert.ok(await review(resolved, "corrected"));
          assert.deepEqual(traffic, ["GET"]);
          console.log(
            "PASS withheld stale review, inspected destination and reconciled interrupted correction with zero duplicate PUTs",
          );
          return;
        }
        const replay = await client.callTool("jira.update_issue", correction, {
          workspaceId: workspace.id,
          pauseRevision: require(built("mcp/connector-pause")).connectorPauseStore().revision(),
          idempotencyKey: state.key,
        });
        assert.equal(replay.structuredContent.status, "already_exists");
        assert.deepEqual(traffic, ["GET"]);
        assert.equal(state.corrections, 1);
        assert.equal(state.issue.fields.summary, "Correct");
        console.log("PASS restart no writes, duplicate correction only read back once");
        assert.ok(await review(batch, "investigate"));
        await execute("mcp_jira.update_issue", second, "Second correction operator");
        throw new Error("Missing simulated crash");
      }
    }
  } finally {
    await browser?.close();
    win.destroy();
    await client.shutdown();
    await daemon.shutdown();
    service.close();
    manager.close();
  }
}
if (!process.versions.electron) launch();
else {
  const { app } = require("electron");
  const [, , phase, root] = process.argv;
  assert.equal(process.env.COWORK_USER_DATA_DIR, root);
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
