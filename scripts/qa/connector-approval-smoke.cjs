// Run with Node after compiling Electron and Jira. Everything uses a disposable profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const repo = path.resolve(__dirname, "../..");
const fromBuild = (file) => require(path.join(repo, "dist/electron/electron", file));
const phase = process.argv[2];
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-connector-approval-"));
  try {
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
      let acknowledgedKey;
      const calls = [];
      let interrupt = false;
      const http = require("node:http").createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        calls.push(req.method);
        assert.equal(req.url.split("?")[0].endsWith("/issue/OPS-42"), true);
        if (req.method === "PUT") {
          assert.equal(phase, "write", "Unexpected mutation on restart");
          const { fields } = JSON.parse(body);
          assert.deepEqual(fields, interrupt ? interruptedInput.fields : input.fields);
          fs.writeFileSync(stateFile, JSON.stringify({ key: "OPS-42", fields }));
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
      MCPSettingsManager.saveSettings({
        ...MCPSettingsManager.loadSettings(),
        enabled: true,
        servers: [server],
      });
      await client.connectServer(server.id);
      await daemon.initialize();
      if (phase !== "write") {
        const { taskId, attemptId, operationId } = prior;
        const task = tasks.findById(taskId);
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
      for (const mode of ["deny", "revoke", "allow", "interrupt"]) {
        const task = tasks.create({
          title: "Fixture " + mode,
          prompt: "Synthetic issue",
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
        const settled = registry
          .executeTool("mcp_jira.update_issue", mode === "interrupt" ? interruptedInput : input)
          .then(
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
              if (mode === "revoke") {
                // Interpose once, after CoWork has accepted the decision and admitted the
                // write, but before MCPServerConnection invokes the real beforeSend check.
                const original = client.callTool;
                client.callTool = function (tool, args, options) {
                  client.callTool = original;
                  assert.equal(tool, "jira.update_issue");
                  assert.equal(approvals.findById(pending.id).status, "approved");
                  registry.setConnectorsOff([server.id]);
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
        assert.match(text, /Described by Jira/);
        assert.match(text, /OPS-42/);
        assert.ok(text.includes((mode === "interrupt" ? interruptedInput : input).fields.summary));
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
        if (mode === "allow") {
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
            mode === "deny" ? /denied/i : /turned off/i,
          );
          assert.equal(calls.length, before);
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
