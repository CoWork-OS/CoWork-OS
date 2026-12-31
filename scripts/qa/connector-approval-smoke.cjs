// Run with Node after compiling Electron, Jira and Salesforce. Everything uses a disposable profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

require("./qa-temp.mjs").useQaTemp();
const repo = path.resolve(__dirname, "../..");
const fromBuild = (file) => require(path.join(repo, "dist/electron/electron", file));
const phase = process.argv[2];
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-connector-approval-"));
  try {
    require("./incident-recovery-drill.cjs").build(root);
    require("esbuild").buildSync({
      entryPoints: [path.join(__dirname, "connector-approval-dialog.tsx")],
      bundle: true,
      outfile: path.join(root, "dialog.js"),
      jsx: "automatic",
    });
    fs.writeFileSync(
      path.join(root, "dialog.html"),
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><link rel="stylesheet" href="dialog.css"><main></main><script src="dialog.js"></script>',
    );
    for (const stage of ["write", "inspect", "resolved"]) {
      const result = spawnSync(require("electron"), [__filename, stage, root], {
        stdio: "inherit",
        timeout: 60000,
        env: {
          PATH: process.env.PATH,
          HOME: root,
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
    console.log(
      "PASS Electron approval, denial, revocation, interrupted dispatch, restart and reconciliation",
    );
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
} else {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const root = process.argv[3];
  assert.equal(root, process.env.COWORK_USER_DATA_DIR);
  app.setPath("userData", root);
  app
    .whenReady()
    .then(async () => {
      const { DatabaseManager } = fromBuild("database/schema");
      const { SecureSettingsRepository } = fromBuild("database/SecureSettingsRepository");
      const { WorkspaceStore, TaskStore, ApprovalStore } = fromBuild("database/repositories");
      const { ToolAttemptStore } = fromBuild("database/tool-attempt-sql");
      const { ToolAttemptTracker } = fromBuild("agent/runtime/tool-attempts");
      const { AgentDaemon } = fromBuild("agent/daemon");
      const { ToolRegistry } = fromBuild("agent/tools/registry");
      const { MemoryService } = fromBuild("memory/MemoryService");
      const { MCPClientManager } = fromBuild("mcp/client/MCPClientManager");
      const { MCPSettingsManager } = fromBuild("mcp/settings");
      const manager = new DatabaseManager({ dbPath: path.join(root, "qa.db") });
      const db = manager.getDatabase();
      new SecureSettingsRepository(db);
      MemoryService.initialize(manager);
      const daemon = new AgentDaemon(manager, { startupRecovery: phase !== "write" });
      const tasks = new TaskStore(db);
      const approvals = new ApprovalStore(db);
      const ledger = new ToolAttemptStore(db);
      const client = MCPClientManager.getInstance();
      const reference = path.join(root, "task.json");
      const stateFile = path.join(root, "issue.json");
      const prior = phase === "write" ? null : JSON.parse(fs.readFileSync(reference, "utf8"));
      const input = { id: "OPS-42", fields: { summary: "Synthetic fix" } };
      const interruptedInput = { id: "OPS-42", fields: { summary: "Synthetic fix (interrupted)" } };
      const closeCase = { object: "Case", id: "500000000000042", fields: { Status: "Closed" } };
      let closureMode;
      let patched = false;
      const closureChecks = [];
      const closureTasks = [];
      const readReceipts = (taskId) =>
        db
          .prepare(
            "SELECT payload FROM task_events WHERE task_id=? AND legacy_type='tool_receipt_recorded' ORDER BY seq",
          )
          .all(taskId)
          .map((row) => JSON.parse(row.payload));
      function checkReceipt({ taskId, mode }) {
        const expected = mode === "case-safe" ? "verified" : "contradicted";
        const receipts = readReceipts(taskId);
        assert.equal(receipts.length, 1, "Expected a single durable receipt");
        const [receipt] = receipts;
        assert.equal(receipt.tool, "salesforce.update_record");
        assert.equal(receipt.status, expected);
        assert.equal(receipt.observed, expected === "verified");
        console.log(
          "Persisted case receipt",
          phase,
          receipt.status,
          receipt.technicalStatus,
          receipt.businessStatus,
        );
        assert.equal(receipt.contract, "case-closure.v1");
        assert.equal(receipt.technicalStatus, mode === "case-blocked" ? "not_sent" : "verified");
        assert.equal(receipt.attemptId, ledger.listForTask(taskId)[0].id);
        assert.equal(receipt.unmetCriteria.length, mode === "case-safe" ? 0 : 1);
        assert.ok(!JSON.stringify(receipt).includes("reply-42"));
        assert.equal(receipt.businessStatus, expected);
      }
      let acknowledgedKey;
      const calls = [];
      let interrupt = false;
      const http = require("node:http").createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        calls.push(req.method);
        const route = new URL(req.url, "http://127.0.0.1");
        if (route.pathname.endsWith("/sobjects/Case/" + closeCase.id)) {
          assert.equal(phase, "write");
          assert.ok(closureMode);
          if (req.method === "PATCH") {
            assert.equal(closureChecks.length, 1);
            assert.equal(closureChecks[0], "Id,Closure__c");
            assert.notEqual(closureMode, "case-blocked");
            assert.equal(patched, false);
            assert.deepEqual(JSON.parse(body), closeCase.fields);
            patched = true;
            res.writeHead(204).end();
            return;
          }
          assert.equal(req.method, "GET");
          const selection = route.searchParams.get("fields");
          closureChecks.push(selection);
          const data = { Id: closeCase.id };
          if (selection === "Id,Closure__c") {
            data.Closure__c = JSON.stringify({
              recordId: closeCase.id,
              confirmed: true,
              contradicted:
                closureMode === "case-blocked" || (closureMode === "case-recurrence" && patched),
              pending: false,
              checkedAt: Date.now(),
              reference: "reply-42-" + closureTasks.length,
            });
          } else {
            assert.equal(selection, "Id,Status");
            assert.equal(patched, true);
            data.Status = "Closed";
          }
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
          return;
        }
        assert.equal(route.pathname.endsWith("/issue/OPS-42"), true);
        if (req.method === "PUT") {
          assert.equal(phase, "write", "Unexpected mutation on restart");
          const { fields } = JSON.parse(body);
          assert.deepEqual(fields, interrupt ? interruptedInput.fields : input.fields);
          fs.writeFileSync(stateFile, JSON.stringify({ key: "OPS-42", id: "1842", fields }));
          if (interrupt) {
            const { taskId } = JSON.parse(fs.readFileSync(reference, "utf8"));
            const [attempt] = ledger.openForTask(taskId);
            assert.equal(attempt.status, "started");
            fs.writeFileSync(
              reference,
              JSON.stringify({
                taskId,
                attemptId: attempt.id,
                operationId: attempt.operationId,
                acknowledgedKey,
                closureTasks,
                port: http.address().port,
              }),
            );
            console.log(
              "PASS PUT received with durable intent, stopping Electron before acknowledging it",
            );
            app.exit(0);
            return;
          }
          res.writeHead(204).end();
        } else
          res
            .writeHead(200, { "content-type": "application/json" })
            .end(fs.readFileSync(stateFile));
      });
      await new Promise((resolve) => http.listen(prior?.port ?? 0, "127.0.0.1", resolve));
      const url = "http://127.0.0.1:" + http.address().port;
      console.log("Fixture listening at", url);
      const server = {
        id: "qa-jira",
        name: "Jira",
        transport: "stdio",
        enabled: true,
        command: process.execPath,
        args: [path.join(repo, "connectors/jira-mcp/dist/index.js")],
        env: {
          JIRA_BASE_URL: url,
          JIRA_ACCESS_TOKEN: "synthetic",
        },
        defaultToolsApprovalMode: "prompt",
      };
      const salesforce = {
        ...server,
        id: "qa-salesforce",
        name: "Salesforce",
        args: [path.join(repo, "connectors/salesforce-mcp/dist/index.js")],
        env: {
          SALESFORCE_INSTANCE_URL: url,
          SALESFORCE_ACCESS_TOKEN: "synthetic",
          COWORK_CASE_CLOSURE_FIELD: "Closure__c",
        },
      };
      MCPSettingsManager.saveSettings({
        ...MCPSettingsManager.loadSettings(),
        enabled: true,
        servers: [server, salesforce],
      });
      await client.connectServer(server.id);
      await client.connectServer(salesforce.id);
      await daemon.initialize();
      if (phase !== "write") {
        const { taskId, attemptId, operationId } = prior;
        assert.equal(prior.closureTasks.length, 5);
        prior.closureTasks.forEach(checkReceipt);
        const task = tasks.findById(taskId);
        const { readPilotReport } = fromBuild("database/pilot-report");
        const pilot = readPilotReport(db, task.workspaceId, Date.now() - 86400000, Date.now());
        console.log("Pilot report", phase, pilot.workflows);
        const sf = pilot.workflows.find((row) => row.tool === "salesforce.update_record");
        assert.equal(sf.intents, 5);
        assert.equal(sf.cases, 2);
        assert.equal(sf.blocked, 0);
        assert.equal(sf.closures, 1);
        assert.equal(sf.mismatched, 1);
        const jira = pilot.workflows.find((row) => row.tool === "jira.update_issue");
        assert.equal(jira.cases, 1);
        const { pilotCaseKey } = fromBuild("mcp/pilot-case");
        const alias = db
          .prepare(
            "SELECT pilot_case_key,pilot_issue_key FROM tool_attempts WHERE idempotency_key=? AND status='completed'",
          )
          .get(prior.acknowledgedKey);
        assert.equal(
          alias.pilot_case_key,
          pilotCaseKey(task.workspaceId, server, "jira.update_issue", input),
        );
        assert.equal(
          alias.pilot_issue_key,
          pilotCaseKey(task.workspaceId, server, "jira.update_issue", { id: "1842" }),
        );
        assert.ok(!JSON.stringify(pilot).includes(alias.pilot_issue_key));
        console.log("PASS Jira key and numeric id persisted privately", phase);
        assert.equal(jira.confirmed, 0);
        assert.equal(jira.unknown, phase === "resolved" ? 0 : 1);
        assert.equal(jira.manualObserved, phase === "resolved" ? 1 : 0);
        assert.equal(pilot.costPerClosure, null);
        console.log("Restart", phase, task.status, task.outcomeReason, ledger.openForTask(taskId));
        assert.equal(task.status, "paused");
        const ref = { taskId, runId: task.runId ?? taskId, runRevision: task.runRevision ?? 0 };
        if (phase === "inspect") {
          assert.equal(task.outcomeReason, "tool_outcome_unknown");
          const [open] = ledger.openForTask(taskId);
          assert.equal(open.status, "unknown");
          assert.equal(open.reason, "process_restarted");
          assert.deepEqual(calls, []);
          const replay = await client.callTool("jira.update_issue", interruptedInput, {
            idempotencyKey: open.idempotencyKey,
          });
          assert.equal(replay.structuredContent.status, "unknown");
          assert.deepEqual(calls, []);
          const earlier = await client.callTool("jira.update_issue", input, {
            idempotencyKey: prior.acknowledgedKey,
          });
          assert.equal(earlier.structuredContent.status, "already_exists");
          assert.equal(earlier.structuredContent.receipt.status, "contradicted");
          assert.deepEqual(calls, ["GET"]);
          console.log(
            "PASS interrupted key sent no request, acknowledged key rechecked changed issue with GET only",
          );
          await require("./incident-recovery-drill.cjs").run(
            root,
            phase,
            db,
            task.workspaceId,
            prior,
          );
          const review = await daemon.recoverTaskRun({ ...ref, action: "inspect" }, "fixture");
          assert.equal(review.pending.length, 1);
          assert.equal(review.pending[0].attemptId, attemptId);
          assert.equal(review.pending[0].canResolve, true);
          assert.deepEqual(
            JSON.parse(fs.readFileSync(stateFile, "utf8")).fields,
            interruptedInput.fields,
          );
          await daemon.recoverTaskRun(
            { ...ref, action: "resolve", attemptId, operationId, decision: "observed" },
            "fixture",
          );
        }
        if (phase === "resolved")
          await require("./incident-recovery-drill.cjs").run(
            root,
            phase,
            db,
            task.workspaceId,
            prior,
          );
        assert.equal(ledger.openForTask(taskId).length, 0);
        assert.equal(tasks.findById(taskId).outcomeReason, "effects_reviewed");
        assert.deepEqual(calls, phase === "inspect" ? ["GET"] : []);
        await client.shutdown();
        http.close();
        await daemon.shutdown();
        manager.close();
        return;
      }
      const workspace = new WorkspaceStore(db).create("Isolated", root, {
        read: true,
        write: true,
        delete: false,
        network: true,
        shell: false,
      });
      const win = new BrowserWindow({
        show: false,
        width: 1050,
        height: 840,
        webPreferences: {
          backgroundThrottling: false,
          preload: path.join(__dirname, "connector-approval-preload.cjs"),
        },
      });

      await win.loadFile(path.join(root, "dialog.html"));
      const inspect = (code) => win.webContents.executeJavaScript(code);
      const delay = () => new Promise((resolve) => setTimeout(resolve, 25));
      for (const mode of [
        "deny",
        "revoke",
        "pause-during-approval",
        "pause-after-approval",
        "allow",
        "case-blocked",
        "case-safe",
        "case-recurrence",
        "case-safe",
        "case-safe",
        "interrupt",
      ]) {
        closureMode = mode.startsWith("case-") ? mode : undefined;
        if (closureTasks.length >= 3) closeCase.id = "500000000000043";
        closureChecks.length = 0;
        patched = false;
        const request = closureMode ? closeCase : mode === "interrupt" ? interruptedInput : input;
        const tool = closureMode ? "mcp_salesforce.update_record" : "mcp_jira.update_issue";
        const task = tasks.create({
          title: "Fixture " + mode,
          workerRole: closureTasks.length % 2 === 0 ? "Case reviewer" : "Support operator",
          prompt: closureMode ? "Synthetic Salesforce case" : "Synthetic issue",
          workspaceId: workspace.id,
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
        const before = calls.length;
        const settled = registry.executeTool(tool, request).then(
          (result) => ({ result }),
          (error) => ({ error }),
        );
        const pending = await Promise.race([
          (async () => {
            for (let index = 0; index < 300; index++) {
              const [approval] = approvals.findPendingByTaskId(task.id);
              if (approval && daemon.pendingApprovals.has(approval.id)) return approval;
              await delay();
            }
            throw new Error("Missing live approval");
          })(),
          settled.then(({ error, result }) => {
            throw error || new Error("Finished before approval " + JSON.stringify(result));
          }),
        ]);
        console.log("Prompt", mode, pending.details.approvalPreview);
        assert.equal(calls.length, before);
        const decision = new Promise((resolve, reject) => {
          ipcMain.once("fixture-answer", async (event, action, revision) => {
            try {
              assert.equal(event.sender, win.webContents);
              assert.equal(action, mode === "deny" ? "deny_once" : "allow_once");
              const pauseGate = fromBuild("mcp/connector-pause").connectorPauseStore();
              const pauseAndResume = () => {
                const scope = { workspaceId: workspace.id, serverId: server.id };
                pauseGate.pause({ ...scope, reason: "incident" }, "fixture", [server]);
                const [{ revision }] = pauseGate.status(workspace.id).pauses;
                pauseGate.resume({ ...scope, revision }, "fixture");
              };
              if (mode === "pause-during-approval") pauseAndResume();
              if (mode === "revoke" || mode === "pause-after-approval") {
                // Interpose once, after CoWork has accepted the decision and admitted the
                // write, but before MCPServerConnection invokes the real beforeSend check.
                const original = client.callTool;
                client.callTool = function (tool, args, options) {
                  client.callTool = original;
                  assert.equal(tool, "jira.update_issue");
                  assert.equal(approvals.findById(pending.id).status, "approved");
                  if (mode === "revoke") registry.setConnectorsOff([server.id]);
                  else {
                    const check = options.beforeSend;
                    options.beforeSend = async () => {
                      await check();
                      pauseAndResume();
                    };
                  }
                  return original.call(this, tool, args, options);
                };
              }
              if (mode === "interrupt") {
                interrupt = true;
                fs.writeFileSync(reference, JSON.stringify({ taskId: task.id }));
              }
              const result = await daemon.respondToApproval(
                pending.id,
                action === "allow_once",
                action,
                undefined,
                revision,
              );
              assert.equal(result, "handled");
              resolve();
            } catch (error) {
              reject(error);
            }
          });
        });
        win.webContents.send("fixture-approval", pending);
        for (let index = 0; index < 100; index++) {
          if (await inspect("!!document.querySelector('.session-approval-btn-allow')")) break;
          await delay();
        }
        const text = await inspect("document.body.innerText");
        console.log("Dialog text", text);
        assert.match(text, closureMode ? /Described by Salesforce/ : /Described by Jira/);
        assert.ok(text.includes(request.id));
        assert.ok(text.includes(closureMode ? request.fields.Status : request.fields.summary));
        if (closureMode) assert.match(text, /fresh customer confirmation/);
        assert.equal(
          await inspect(
            "document.querySelector('.session-approval-btn-allow').getClientRects().length > 0",
          ),
          true,
        );
        await inspect(
          "document.querySelector('.session-approval-btn-" +
            (mode === "deny" ? "deny" : "allow") +
            "').click()",
        );
        await decision;
        const { result, error } = await settled;
        console.log("Outcome", mode, result, error?.message, calls.slice(before));
        if (closureMode) {
          assert.equal(approvals.findById(pending.id).status, "approved");
          const [attempt] = ledger.listForTask(task.id);
          console.log("Case approval", mode, attempt.status, closureChecks);
          if (mode === "case-blocked") {
            assert.deepEqual(calls.slice(before), ["GET"]);
            assert.deepEqual(closureChecks, ["Id,Closure__c"]);
            assert.equal(patched, false);
            assert.equal(attempt.status, "failed");
            assert.equal(result?.success, false);
            assert.equal(result?.status, "blocked");
            assert.equal(result.structuredContent.dispatched, false);
          } else {
            assert.deepEqual(calls.slice(before), ["GET", "PATCH", "GET", "GET"]);
            assert.deepEqual(closureChecks, ["Id,Closure__c", "Id,Status", "Id,Closure__c"]);

            if (mode === "case-safe") {
              assert.ifError(error);
              assert.equal(attempt.status, "completed");
            } else {
              assert.equal(error?.name, "ToolOutcomeUnknownError");
              assert.equal(attempt.status, "unknown");
            }
          }
          const gate = fromBuild("mcp/connector-pause").connectorPauseStore();
          const active = gate.status(workspace.id).pauses;
          if (mode === "case-recurrence") {
            assert.equal(active.length, 1);
            const [pause] = active;
            assert.equal(pause.serverId, undefined);
            assert.equal(pause.trigger.kind, "closure_contradiction");
            const incident = await gate.incident({ workspaceId: workspace.id });
            assert.equal(incident.entries[0].taskId, task.id);
            assert.equal(incident.entries[0].member, pause.trigger.member);
            assert.equal(incident.entries[0].attemptId, attempt.id);
            const stopped = await client.callTool("jira.update_issue", input, {
              workspaceId: workspace.id, taskId: "another-agent", idempotencyKey: "must-not-send",
            }).catch(error => error);
            assert.match(stopped.message ?? JSON.stringify(stopped), /paused/i);
            assert.deepEqual(calls.slice(before), ["GET", "PATCH", "GET", "GET"]);
            // This fixture continues with a different case. The pause drill covers native consent.
            gate.resume(pause, "fixture");
            console.log("PASS automatic closure pause linked the approved task and held a different connector");
          } else {
            assert.equal(active.length, 0, "A refusal or verified result must not trigger containment");
          }
          const entry = { taskId: task.id, mode };
          checkReceipt(entry);
          closureTasks.push(entry);
          const report = fromBuild("database/pilot-report").readPilotReport(
            db,
            task.workspaceId,
            Date.now() - 86400000,
            Date.now(),
          );
          const counts = report.workflows.find((row) => row.tool === "salesforce.update_record");
          assert.equal(counts.cases, closureTasks.length > 3 ? 2 : 1);
          assert.equal(counts.closures, [0, 1, 0, 1, 1][closureTasks.length - 1]);
          console.log(
            "Salesforce tasks / cases / closures",
            closureTasks.length,
            counts.cases,
            counts.closures,
          );
          console.log("PASS", mode, calls.slice(before));
        } else if (mode === "allow") {
          assert.ifError(error);
          assert.deepEqual(calls.slice(before), ["PUT", "GET"]);
          assert.equal(ledger.openForTask(task.id).length, 0);
          const [attempt] = ledger.listForTask(task.id);
          assert.equal(attempt.status, "completed");
          acknowledgedKey = attempt.idempotencyKey;
          assert.equal(
            (typeof result === "string" ? JSON.parse(result) : result).receipt.status,
            "verified",
          );
          const directory = require("node:crypto")
            .createHash("sha256")
            .update(server.id)
            .digest("hex");
          assert.ok(fs.existsSync(path.join(root, "connector-updates", directory, "jira.sqlite")));
        } else {
          assert.match(
            error?.message ?? result?.error,
            mode === "deny" ? /denied/i : mode === "revoke" ? /turned off/i : /writes paused/i,
          );
          assert.equal(calls.length, before);
          if (mode.startsWith("pause-")) {
            assert.equal(approvals.findById(pending.id).status, "approved");
            assert.equal(ledger.openForTask(task.id).length, 0);
            console.log("PASS stale approval refused", mode, "0 HTTP requests");
          }
        }
        await daemon.cancelTask(task.id);
      }
      throw new Error("Interrupted request was not observed");
    })
    .then(() => app.exit(0))
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
