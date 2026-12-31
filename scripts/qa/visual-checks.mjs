// node scripts/qa/drive-desktop.mjs scripts/qa/visual-checks.mjs --sessions=0 --theme=calm --shots=/private/tmp/cowork-visual
// All three disposable fixtures listen on 127.0.0.1. No browser actions outside them.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { makeCheckoutFixture } from "./checkout-fixture.mjs";

const previewScript = `
const fs = require("node:fs");
const http = require("node:http");
const marker = fs.readFileSync("checkout.txt","utf8").trim();
http.createServer((_request,response)=>{
  response.setHeader("Content-Type","text/html; charset=utf-8");
  response.end(\`<!doctype html><title>Count 0 · \${marker}</title>
<style>body{margin:0;padding:16px;background:#F7F9FF;color:#163048;font:14px system-ui}button{width:128px;height:40px;border:none;background:#1447AD;color:white;border-radius:8px;font:inherit}output{font:bold 40px system-ui;display:block;margin:16px 0}</style>
<button onclick="increment()">Add one</button>
<output>0</output><strong>\${marker}</strong>
<script>function increment(){const output=document.querySelector("output");output.textContent=String(Number(output.textContent)+1);document.title="Count "+output.textContent;}</script>\`);
}).listen(Number(process.env.PORT),"127.0.0.1");
`;

export default async function ({ relaunch, seeded, profile, shot }) {
  let { app, page, sessions, git, ws } = await makeCheckoutFixture(
    { relaunch, seeded, profile },
    { previewScript },
  );
  const [, a, b] = sessions;
  const running = new Set();
  const select = async (s) =>
    page
      .locator('[data-task-id="' + s.id + '"]')
      .first()
      .click();
  const start = async (s, fromPanel = false) => {
    let preview;
    if (fromPanel) {
      await page.locator(".title-bar-more-btn").click();
      await page.locator(".title-bar-more-item").filter({ hasText: "Files" }).first().click();
      await page.locator(".session-dashboard-preview-trigger").click();
      const tools = page.locator(".session-dashboard-preview");
      assert.ok((await tools.textContent()).includes(s.branch));
      await tools.getByRole("button", { name: "Start", exact: true }).click();
      await tools.getByRole("button", { name: "Open", exact: true }).waitFor();
      preview = (
        await page.evaluate(
          (workspaceId) => window.electronAPI.listLocalPreviews(workspaceId),
          ws.id,
        )
      ).find((item) => item.taskId === s.id && item.status === "ready");
      await shot("visual-check-preview");
    } else {
      preview = await page.evaluate(
        ([workspaceId, taskId]) =>
          window.electronAPI.startLocalPreview({ taskId, workspaceId, templateId: "npm-dev" }),
        [ws.id, s.id],
      );
    }
    running.add(preview.id);
    assert.equal(preview.status, "ready", preview.lastError || preview.status);
    assert.equal(preview.host, "127.0.0.1");
    assert.equal(preview.branch, s.branch);
    assert.equal(fs.realpathSync(preview.workingDirectory), s.wt);
    assert.equal(git(preview.workingDirectory, "branch", "--show-current"), s.branch);
    const response = await fetch(preview.url);
    assert.ok((await response.text()).includes("checkout-file-" + s.branch));
    console.log("Verified preview server", s.branch, preview.url);
    return preview;
  };
  const stop = async () => {
    for (const id of running) {
      await page.evaluate((id) => window.electronAPI.stopLocalPreview(id), id);
      running.delete(id);
    }
  };
  const open = async (preview, fromPanel = false) => {
    if (fromPanel) {
      await page
        .locator(".session-dashboard-preview")
        .getByRole("button", { name: "Open", exact: true })
        .click();
    } else {
      await page.evaluate((id) => window.electronAPI.openLocalPreview(id), preview.id);
    }
    const trigger = page.getByRole("button", { name: "Visual checks", exact: true });
    await trigger.waitFor();
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    await source("confirmed");
    assert.ok((await page.locator(".visual-check-source").innerText()).includes(a.branch));
  };
  const source = async (state) => {
    try {
      await page
        .locator('.visual-check-source[data-state="' + state + '"]')
        .waitFor({ timeout: 7500 });
    } catch (error) {
      console.error(
        "Expected preview source",
        state,
        "but received",
        await page.locator(".visual-checks").allInnerTexts(),
      );
      throw error;
    }
  };
  const records = async (s) =>
    page.evaluate(
      async (taskId) => (await window.electronAPI.listVisualChecks({ taskId })).checks,
      s.id,
    );
  const read = async (id) =>
    page.evaluate(([taskId, id]) => window.electronAPI.readVisualCheck({ taskId, id }), [a.id, id]);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const navigate = async (url) => {
    assert.equal(new URL(url).hostname, "127.0.0.1");
    const address = page.getByLabel("Browser URL", { exact: true });
    await address.click();
    await address.fill(url);
    await address.press("Enter");
  };
  const manualClick = async (url) => {
    assert.equal(new URL(url).hostname, "127.0.0.1");
    await app.evaluate(({ webContents }, url) => {
      const tab = webContents.getAllWebContents().find((view) => view.getURL() === url);
      if (!tab || !tab.getTitle().includes("Count 0 · checkout-file-review/a"))
        throw Error("Unexpected preview page");
      for (const type of ["mouseDown", "mouseUp"])
        tab.sendInputEvent({ type, x: 64, y: 32, button: "left", clickCount: 1 });
    }, url);
    for (let i = 0; i < 25; i++) {
      const changed = await app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .some((view) => view.getURL() === url && view.getTitle() === "Count 1"),
        url,
      );
      if (changed) return;
      await page.waitForTimeout(100);
    }
    throw Error("Fixture gesture did not change the count.");
  };
  const unmanaged = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end("<p>Independent local counter</p>");
  });
  await new Promise((resolve, reject) =>
    unmanaged.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  try {
    await select(a);
    const emptyFolder = path.join(a.wt, "no-manifest");
    fs.mkdirSync(emptyFolder);
    await assert.rejects(
      page.evaluate(
        ([taskId, workspaceId, workingDirectory]) =>
          window.electronAPI.startLocalPreview({
            taskId,
            workspaceId,
            templateId: "npm-dev",
            workingDirectory,
          }),
        [a.id, ws.id, emptyFolder],
      ),
      /dev script/,
    );
    const primary = await start(a, true);
    const second = await start(b);
    const manifest = path.join(b.wt, "package.json");
    const original = fs.readFileSync(manifest, "utf8");
    try {
      fs.writeFileSync(manifest, JSON.stringify({ private: true }));
      await assert.rejects(
        page.evaluate((id) => window.electronAPI.restartLocalPreview(id), second.id),
        /dev script/,
      );
    } finally {
      fs.writeFileSync(manifest, original);
    }
    console.log("Verified start and restart cannot inherit a dev script from an ancestor");
    await open(primary, true);
    await page.getByPlaceholder("Click Add one").fill("Click Add one");
    await page.getByPlaceholder("The count changes to 1").fill("The count changes to 1");
    await shot("visual-check-start");
    await button("Save starting screen").click();
    await button("Mark passed").waitFor();
    const [saved] = await records(a);
    assert.equal(saved.status, "pending");
    assert.equal(saved.head, git(a.wt, "rev-parse", "HEAD"));
    assert.equal(saved.branch, a.branch);
    assert.equal(saved.revision, saved.currentRevision);
    assert.equal(saved.route, "/");
    assert.equal((await records(b)).length, 0);
    await manualClick(primary.url);
    await page.waitForTimeout(150);
    await button("Mark passed").click();
    await page.getByText("Your review · passed", { exact: true }).waitFor();
    const proof = await read(saved.id);
    assert.equal(proof.status, "passed");
    assert.match(proof.start.dataUrl, /^data:image\/jpeg;base64,/);
    assert.notEqual(proof.result.dataUrl, proof.start.dataUrl);
    // The driver's page screenshot excludes the child BrowserView. Save the two
    // actual JPEGs the user can enlarge in the drawer alongside the window shots.
    const shots = process.argv.find((arg) => arg.startsWith("--shots="))?.slice("--shots=".length);
    if (shots) {
      for (const [label, screen] of [
        ["before", proof.start],
        ["after", proof.result],
      ]) {
        assert.match(screen.dataUrl, /^data:image\/jpeg;base64,/);
        fs.writeFileSync(
          path.join(shots, "visual-check-" + label + ".jpg"),
          Buffer.from(screen.dataUrl.split(",")[1], "base64"),
        );
      }
    }
    await shot("visual-check-passed");
    console.log("Verified user-reviewed before and after screens", proof.branch, proof.head);
    await navigate(second.url);
    await source("mismatch");
    await button("Repeat check").click();
    assert.ok(await button("Save starting screen").isDisabled());
    await shot("visual-check-wrong-checkout");
    await navigate("http://127.0.0.1:" + unmanaged.address().port + "/");
    await source("unknown");
    await button("Save reference").click();
    await page.getByText(/Reference only/).waitFor();
    assert.equal((await records(a))[0].status, "unverified");
    assert.equal(await button("Mark passed").count(), 0);
    await shot("visual-check-unknown");
    console.log("Verified wrong checkout refusal and unknown-source reference only");
    await stop();
    ({ page, app } = await relaunch());
    await select(a);
    const persisted = await read(saved.id);
    assert.equal(persisted.status, "passed");
    assert.equal(persisted.start.dataUrl, proof.start.dataUrl);
    assert.equal(persisted.result.dataUrl, proof.result.dataUrl);
    const reopened = await start(a);
    await open(reopened);
    await page.getByLabel("Saved visual checks").selectOption(saved.id);
    await page.getByText("Your review · passed", { exact: true }).waitFor();
    await button("Repeat check").click();
    assert.equal(await page.getByPlaceholder("Click Add one").inputValue(), saved.gesture);
    assert.equal(
      await page.getByPlaceholder("The count changes to 1").inputValue(),
      saved.expected,
    );
    await button("Save starting screen").click();
    await button("Mark failed").click();
    await page.getByText("Your review · failed", { exact: true }).waitFor();
    assert.equal((await records(a))[0].status, "failed");
    fs.appendFileSync(path.join(a.wt, "checkout.txt"), "edited after review\n");
    await button("Refresh visual checks").click();
    await source("stale");
    const history = await read(saved.id);
    assert.equal(history.status, "stale");
    assert.equal(history.verdict, "passed");
    assert.equal(history.currentRevision, undefined);
    assert.equal((await records(a))[0].status, "stale");
    await shot("visual-check-stale");
    console.log(
      "Verified persisted screens, repeat, explicit failure, and stale evidence after a real edit",
    );
  } catch (error) {
    console.error(
      "Visual check panel",
      await page
        .locator(".visual-checks")
        .allInnerTexts()
        .catch(() => []),
    );
    throw error;
  } finally {
    await new Promise((resolve) => unmanaged.close(resolve));
    await stop();
  }
}
