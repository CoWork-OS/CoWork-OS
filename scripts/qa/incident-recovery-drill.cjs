// Companion to connector-approval-smoke. Use the same synthetic profile and ledger
// as the approved writes. No corrective operation or additional network service.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "../..");
const built = (file) => path.join(repo, "dist/electron/electron", file);

exports.build = (root) => {
  require("esbuild").buildSync({
    stdin: {
      contents: `
    import {createRoot} from "react-dom/client";
    import {ConnectorWritePause} from "./src/renderer/components/ConnectorWritePause";
    import "./src/renderer/components/settings.css";
    createRoot(document.querySelector("main")).render(<ConnectorWritePause workspaceId={location.hash.slice(1)} onOpenTask={id=>window.openedTask=id}/>);
    `,
      loader: "tsx",
      resolveDir: repo,
    },
    jsx: "automatic",
    bundle: true,
    outfile: path.join(root, "incident.js"),
  });
  fs.writeFileSync(
    path.join(root, "incident.html"),
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\' \'unsafe-inline\'"><link rel="stylesheet" href="incident.css"><main></main><script src="incident.js"></script>',
  );
};

exports.run = async (root, phase, db, workspaceId, prior) => {
  const { BrowserWindow, dialog } = require("electron");
  const { WorkspaceStore } = require(built("database/repositories"));
  const { setupConnectorPauseHandlers } = require(built("ipc/connector-pause-handlers"));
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
    findWorkspace: async (id) => new WorkspaceStore(db).findById(id),
  });
  let approve = false,
    prompts = 0;
  dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, win);
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    assert.equal(options.buttons[1], "Record decision");
    prompts++;
    return { response: approve ? 1 : 0 };
  };
  await win.loadFile(path.join(root, "incident.html"), { hash: workspaceId });
  const inspect = (code) => win.webContents.executeJavaScript(code);
  const wait = async (code) => {
    for (let i = 0; i < 120; i++) {
      if (await inspect(code)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(
      "Missing UI condition " +
        code +
        " " +
        (await inspect("document.body.innerText")).slice(0, 1200),
    );
  };
  const button = (label) =>
    `[...document.querySelectorAll("button")].find(b=>b.textContent===${JSON.stringify(label)}&&!b.disabled)`;
  const click = async (label) => {
    await wait(button(label) + "!=null");
    await inspect(button(label) + ".click()");
  };
  const query = () =>
    inspect("window.electronAPI.getIncidentReport({workspaceId:location.hash.slice(1)})");
  if (phase === "inspect") await click("Pause writes");
  await wait("document.body.innerText.includes('Resume writes')");
  await click("Review incidents");
  await wait("document.querySelectorAll('.incident-entry').length>0");
  const report = await query();
  const sf = report.entries.filter((e) => e.tool === "salesforce.update_record");
  const jira = report.entries.find((e) => e.taskId === prior.taskId);
  assert.equal(sf.length, 5);
  assert.equal(new Set(sf.map((e) => e.record)).size, 2);
  assert.equal(new Set(sf.map((e) => e.taskId)).size, 5);
  assert.equal(new Set(sf.map((e) => e.agent)).size, 2);
  assert.equal(sf.filter((e) => e.outcome === "closures").length, 3);
  assert.equal(sf.filter((e) => e.outcome === "blocked").length, 1);
  const mismatch = sf.find((e) => e.outcome === "mismatched");
  assert.ok(mismatch);
  assert.ok(jira);
  assert.equal(jira.state, "unknown");
  assert.equal(jira.outcome, phase === "inspect" ? "unknown" : "manualObserved");
  assert.ok(!JSON.stringify(report).includes("500000000000042"));
  assert.ok(!JSON.stringify(report).includes("reply-42"));
  const target = `[...document.querySelectorAll(".incident-entry")].find(e=>e.innerText.includes("Evidence contradicted"))`;
  await inspect(target + '.querySelector("button").click()');
  assert.equal(await inspect("window.openedTask"), mismatch.taskId);
  if (phase === "inspect") {
    const flag = target + '.querySelectorAll("button")[1]';
    await inspect(flag + ".click()");
    await wait(flag + "?.disabled===false");
    assert.equal(prompts, 1);
    assert.equal(
      (await query()).entries.find((e) => e.member === mismatch.member).reviews.length,
      0,
    );
    approve = true;
    await inspect(flag + ".click()");
    await wait(target + '.innerText.includes("Correction required ·")');
    assert.equal(prompts, 2);
  } else {
    assert.equal(mismatch.reviews[0].decision, "investigate");
    assert.equal(mismatch.pending, true);
    assert.equal(prompts, 0);
  }
  await inspect(
    `const selector=document.querySelector('[aria-label="Filter by linked case"]');selector.value=${JSON.stringify(mismatch.record)};selector.dispatchEvent(new Event('change',{bubbles:true}))`,
  );
  await wait('document.querySelectorAll(".incident-entry").length===3');
  await inspect(
    `const role=document.querySelector('[aria-label="Filter by agent role"]');role.value=${JSON.stringify(mismatch.agent)};role.dispatchEvent(new Event('change',{bubbles:true}))`,
  );
  await wait('document.querySelectorAll(".incident-entry").length===2');
  await click("Earlier pause");
  await wait('document.querySelector(".incident-review").innerText.includes("Automatic pause")');
  await wait(target + '?.innerText.includes("Triggered this pause")');
  const automatic = await inspect(
    `window.electronAPI.getIncidentReport({workspaceId:location.hash.slice(1),revision:${report.previous}})`,
  );
  assert.equal(automatic.incident.trigger.kind, "closure_contradiction");
  assert.equal(automatic.entries[0].taskId, mismatch.taskId);
  assert.equal(automatic.entries[0].member, automatic.incident.trigger.member);
  assert.equal(automatic.ended.paused, false);
  console.log("PASS automatic incident linked the original contradicted task after restart", phase);
  await click("Earlier pause");
  await wait('document.querySelector(".incident-review").innerText.includes("No calls to show")');
  await click("Back");
  await wait(target + '?.innerText.includes("Triggered this pause")');
  await click("Back");
  await wait(target + '?.innerText.includes("Correction required ·")');
  assert.equal((await query()).ended, undefined);
  console.log(
    "PASS incident review",
    phase,
    "five Salesforce tasks, two roles, two case links, one contradiction, Jira",
    jira.outcome,
  );
};
