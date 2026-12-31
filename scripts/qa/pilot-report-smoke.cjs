// Run with Node after compiling Electron. No network services, accounts or live profiles.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

require("./qa-temp.mjs").useQaTemp();
const repo = path.resolve(__dirname, "../..");
const built = (file) => path.join(repo, "dist/electron/electron", file);

if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pilot-"));
  try {
    require("esbuild").buildSync({
      stdin: {
        contents: `
      import {createRoot} from "react-dom/client";
      import {UsageInsightsPanel} from "./src/renderer/components/UsageInsightsPanel";
      import "./src/renderer/components/settings.css";
      createRoot(document.querySelector("main")).render(<UsageInsightsPanel/>);
    `,
        resolveDir: repo,
        loader: "tsx",
      },
      bundle: true,
      jsx: "automatic",
      outfile: path.join(root, "test.js"),
    });
    fs.writeFileSync(
      path.join(root, "index.html"),
      `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'">
    <link rel="stylesheet" href="test.css"><main></main><script src="test.js"></script>`,
    );
    const result = spawnSync(require("electron"), [__filename, root], {
      stdio: "inherit",
      timeout: 60000,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        TMPDIR: os.tmpdir(),
        COWORK_USER_DATA_DIR: root,
        COWORK_DB_WORKER: "0",
      },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
    if (process.argv.includes("--sample")) {
      const out = fs.mkdtempSync(path.join(repo, "tmp/pilot-example-"));
      for (const file of ["memo.html", "memo.pdf"])
        fs.copyFileSync(path.join(root, file), path.join(out, file));
      console.log("Synthetic memo", out);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow, ipcMain } = require("electron");
  const root = process.argv[2];
  assert.equal(root, process.env.COWORK_USER_DATA_DIR);
  app.setPath("userData", root);
  app
    .whenReady()
    .then(async () => {
      const { DatabaseManager } = require(built("database/schema"));
      const { TaskStore, WorkspaceStore } = require(built("database/repositories"));
      const { UsageInsightsService } = require(built("reports/UsageInsightsService"));
      const { WorkSessionContractService } = require(built("sessions/WorkSessionContractService"));
      const { setupPilotReportHandlers } = require(built("ipc/pilot-report-handlers"));
      const { IPC_CHANNELS } = require(path.join(repo, "dist/electron/shared/types"));
      const manager = new DatabaseManager({ dbPath: path.join(root, "qa.db") });
      const db = manager.getDatabase();
      const tasks = new TaskStore(db),
        workspaces = new WorkspaceStore(db),
        contracts = new WorkSessionContractService(db);
      const workspace = workspaces.create("Private QA workspace", root, {
        read: true,
        write: true,
      });
      const second = workspaces.create("Empty", path.join(root, "empty"), {
        read: true,
        write: true,
      });
      const now = Date.now() - 10000;
      const ids = [0, 1].map((index) => {
        const task = tasks.create({
          workspaceId: workspace.id,
          title: "PRIVATE TASK",
          prompt: "PRIVATE BODY",
          status: "pending",
        });
        tasks.update(task.id, { status: "completed", terminalStatus: "ok", completedAt: now });
        if (!index) {
          const { contract } = contracts.ensureForTask(tasks.findById(task.id));
          contracts.getRepository().updateOutcomeContract(contract.id, { status: "satisfied" });
        }
        return task.id;
      });
      const cases = [
        ["salesforce.update_record", "completed", "verified"],
        ["jira.update_issue", "completed", "fields"],
        ["servicenow.update_record", "unknown", "contradicted"],
        ["hubspot.update_object", "unknown"],
        ["zendesk.update_ticket", "failed", "blocked"],
        ["jira.update_issue", "checked"],
        ["salesforce.update_record", "completed", "verified"],
      ];
      cases.forEach(([tool, status, check], i) => {
        const taskId = ids[i === 6 ? 1 : i % 2];
        db.prepare(`INSERT INTO tool_attempts (id,task_id,tool_name,args_hash,idempotency_key,effect,status,resolution,started_at,pilot_case_key,pilot_issue_key)
        VALUES (?, ?, ?, 'private', ?, 'external', ?, ?, ?, ?, ?)`).run(
          "id" + i,
          taskId,
          "mcp_" + tool,
          "key" + i,
          status,
          status === "checked" ? "operator_observed" : null,
          now,
          String(i === 6 ? 1 : i + 1).repeat(64),
          check === "fields" ? "a".repeat(64) : null,
        );
        if (!check) return;
        const verified = check === "verified" || check === "fields";
        const receipt = {
          tool,
          attemptId: "id" + i,
          idempotencyKey: "key" + i,
          status: verified ? "verified" : "contradicted",
          checkedAt: now,
          observed: verified,
          summary: "PRIVATE BODY",
          ...(check === "fields"
            ? {}
            : {
                contract: "case-closure.v1",
                technicalStatus: check === "blocked" ? "not_sent" : "verified",
                businessStatus: verified ? "verified" : "contradicted",
                expiresAt: now + 60000,
                unmetCriteria: verified ? [] : ["pending"],
                referenceDigest: "f".repeat(64),
              }),
        };
        db.prepare(
          "INSERT INTO task_events (id,task_id,type,timestamp,payload) VALUES(?,?,'tool_receipt_recorded',?,?)",
        ).run("receipt" + i, taskId, now, JSON.stringify(receipt));
      });
      for (const [i, cost] of [0.2, 0.3, 0.1].entries()) {
        db.prepare(
          `INSERT INTO llm_call_events (id,workspace_id,task_id,timestamp,source_kind,model_key,cost,success) VALUES(?,?,?,?,'task_event','fixture',?,?)`,
        ).run("call" + i, workspace.id, ids[i % 2], now, cost, i === 2 ? 0 : 1);
      }
      const win = new BrowserWindow({
        show: false,
        width: 1050,
        height: 950,
        webPreferences: {
          backgroundThrottling: false,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          preload: built("preload.js"),
        },
      });
      setupPilotReportHandlers({
        db,
        getMainWindow: () => win,
        findWorkspace: async (id) => workspaces.findById(id),
        checkRateLimit: () => {},
      });
      ipcMain.handle(IPC_CHANNELS.WORKSPACE_LIST, () => [workspace, second]);
      ipcMain.handle(IPC_CHANNELS.PLUGIN_PACK_LIST, () => []);
      ipcMain.handle(IPC_CHANNELS.USAGE_INSIGHTS_EARLIEST, () => now);
      ipcMain.handle(IPC_CHANNELS.USAGE_INSIGHTS_GET, (_, id, days, range) =>
        new UsageInsightsService(db).generate(id === "__all__" ? null : id, days, range),
      );
      const inspect = (code) => win.webContents.executeJavaScript(code, true);
      const wait = async (code) => {
        for (let i = 0; i < 150; i++) {
          if (await inspect(code)) return;
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        throw Error(
          "Missing " + code + " in " + (await inspect("document.body.innerText")).slice(0, 600),
        );
      };
      const choose = async (id) => {
        await wait('!!document.querySelector(".insights-workspace-select")');
        await inspect(
          `{const el=document.querySelector(".insights-workspace-select");el.value=${JSON.stringify(id)};el.dispatchEvent(new Event('change',{bubbles:true}))}`,
        );
        await wait('!!document.querySelector(".pilot-open")');
        await inspect('document.querySelector(".pilot-open").click()');
        await wait('!!document.querySelector(".pilot-metrics")');
      };
      await win.loadFile(path.join(root, "index.html"));
      await choose(workspace.id);
      const body = await inspect('document.querySelector(".pilot").innerText');
      assert.match(body, /1 verified by outcome contract · 1 by task status alone/);
      assert.match(body, /7 attempts across 7 logical updates. 6 distinct cases/);
      assert.match(body, /3 model calls including 1 failed/);
      assert.match(body, /\$0.60/);
      assert.equal(await inspect('document.querySelectorAll(".pilot tbody tr").length'), 5);
      assert.equal(
        await inspect('document.querySelector(".pilot .button-primary").disabled'),
        true,
      );
      console.log(
        "PASS five workflow rows, one contract, one status only, $0.60 including a failed call",
      );
      await inspect('document.querySelector(".pilot fieldset button").click()');
      await wait('document.querySelector(".pilot").innerText.includes("Record review · 1s")');
      await inspect('document.querySelector(".pilot fieldset button").click()');
      await wait('document.querySelector(".pilot").innerText.includes("n = 1")');
      const notes = [
        "Synthetic QA only · five update workflows and a simulated review.",
        "Pilot operations lead",
        "An unauthorized closure is observed.",
        "One technical success contradicted the business rule. The timing sample is simulated.",
        "Require a representative four-week sample and a tested emergency pause before expansion.",
      ];
      await inspect(`{
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
      const values=${JSON.stringify(["1000", "75", "4", "2", "45", "250", "", ...notes])};
      document.querySelectorAll(".pilot input").forEach((el,i)=>{set.call(el,values[i]);el.dispatchEvent(new Event("input",{bubbles:true}))});
      const choice=document.querySelector(".pilot select");choice.value="Draft only";choice.dispatchEvent(new Event("change",{bubbles:true}));
    }`);
      await wait('document.querySelector(".pilot").innerText.includes("-$350.00")');
      await wait('!document.querySelector(".pilot .button-primary").disabled');
      const target = path.join(root, "memo.html");
      const downloaded = new Promise((resolve, reject) => {
        win.webContents.session.once("will-download", (_e, item) => {
          item.setSavePath(target);
          item.once("done", (_event, state) =>
            state === "completed" ? resolve() : reject(new Error(state)),
          );
        });
      });
      await inspect('document.querySelector(".pilot .button-primary").click()');
      await downloaded;
      const memo = fs.readFileSync(target, "utf8");
      for (const privateText of [
        "PRIVATE",
        "1".repeat(64),
        "Private QA workspace",
        workspace.id,
        ...ids,
        "<script",
      ])
        assert.ok(!memo.includes(privateText));
      for (const value of ["Draft only", "6 distinct cases", "$400.00", "-$350.00", ...notes])
        assert.ok(memo.includes(value), value);
      const preview = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
      await preview.loadFile(target);
      const pdf = await preview.webContents.printToPDF({
        preferCSSPageSize: true,
        printBackground: true,
      });
      const { PDFDocument } = require("pdf-lib");
      assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
      fs.writeFileSync(path.join(root, "memo.pdf"), pdf);
      preview.destroy();
      console.log("PASS printable one-page memo, no task identifiers, modeled $400 to -$350");
      const loaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
      win.reload();
      await loaded;
      await wait('document.body.innerText.includes("Select one workspace")');
      await choose(workspace.id);
      await wait('document.querySelector(".pilot").innerText.includes("n = 1")');
      await inspect(
        `{const el=document.querySelector(".insights-workspace-select");el.value=${JSON.stringify(second.id)};el.dispatchEvent(new Event("change",{bubbles:true}))}`,
      );
      await wait('document.querySelector(".pilot-open")?.getAttribute("aria-expanded")==="false"');
      await inspect('document.querySelector(".pilot-open").click()');
      await wait('document.querySelector(".pilot").innerText.includes("No timed reviews")');
      assert.match(
        await inspect('document.querySelector(".pilot").innerText'),
        /No matching Salesforce/,
      );
      console.log("PASS review survives reload and stays scoped to the workspace");
      win.destroy();
      manager.close();
      app.exit(0);
    })
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
