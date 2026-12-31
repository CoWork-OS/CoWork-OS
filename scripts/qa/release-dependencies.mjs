// node scripts/qa/drive-desktop.mjs scripts/qa/release-dependencies.mjs --sessions=0 --theme=calm --shots=/private/tmp/cowork-release-deps
// Add QA_RELEASE_KEYS=1 before node and --size=1200x800 to exercise keyboard review at 100% and 120%.
// Only the driver's disposable profile and two synthetic, local Git projects are used.
// The driver, API and counter bind to 127.0.0.1. No push, delivery or remote status request.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { runRelatedFixture } from "./related-branches.mjs";

const req = createRequire(import.meta.url);
const { SecureSettingsRepository } = req(
  "../../dist/electron/electron/database/SecureSettingsRepository.js",
);
const { DEFAULT_RELEASE_CRITERIA } = req("../../dist/electron/shared/release-review.js");
const step = { route: "/count", gesture: "Click Add one", expected: "The count changes to 1" };
const recipeId = randomUUID();
import { keys, enter, tabTo, fits, enlarge } from "./branch-review-input.mjs";
const preview = `
const http=require("node:http");
http.createServer((request,response)=>{
  response.setHeader("Content-Type","text/html");
  response.end('<title>Original count</title><style>body{margin:0}button{width:128px;height:64px}</style><button onclick="this.textContent=1;document.title=1">Add one</button>');
}).listen(Number(process.env.PORT),"127.0.0.1");`;

function seed({ db, sessions }) {
  // Seed the portable requirements, never a proof, check, approval or permission.
  const command = "node --test local.test.cjs";
  new SecureSettingsRepository(db).save("release-review-recipes", {
    items: [
      {
        id: recipeId,
        name: "Counter release",
        criteria: DEFAULT_RELEASE_CRITERIA,
        command,
        commandHash: createHash("sha256").update(command).digest("hex"),
        dependencies: [{ workspaceId: sessions[1].workspaceId, project: "Counter API" }],
        visualSteps: [step],
      },
    ],
  });
}

async function beforeLink({ page, app, api, client, shot, select, row, approve, button }) {
  const panel = page.locator(".release-review");
  const board = () =>
    page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), client.id);
  // Open the API's own branch review to get its own one-time permission and local check.
  await page.evaluate(({ workspaceId, id }) => {
    window.dispatchEvent(
      new CustomEvent("cowork:open-branch-review", {
        detail: { workspaceId, taskId: id, view: "patch" },
      }),
    );
  }, api);
  await button("Run checks").click();
  await approve(page.locator(".br-permission"));
  await page.locator(".br-main").getByText("Check passed", { exact: true }).waitFor();
  assert.equal((await row(api)).candidate.state, "passed");
  await button("Close branch review").click();
  await select(client);
  const local = await page.evaluate(
    ({ workspaceId, id }) =>
      window.electronAPI.startLocalPreview({ taskId: id, workspaceId, templateId: "npm-dev" }),
    client,
  );
  try {
    assert.equal(local.status, "ready", local.lastError);
    assert.equal(local.host, "127.0.0.1");
    assert.equal(local.branch, client.branch);
    await button("Review changes on " + client.branch).click();
    await enter(page, button("Release review"));
    await enter(page, panel.locator(".rr-row-title").filter({ hasText: "Saved reviews" }));
    const before = await board();
    const dry = panel.getByLabel("Dry run a saved review");
    if (keys) await enter(page, dry, "c");
    else await dry.selectOption(recipeId);
    await panel
      .getByText("Counter release · 2 branch requirements open", { exact: true })
      .waitFor();
    assert.equal((await board()).version, before.version);
    assert.equal((await board()).recipe, undefined);
    if (keys) {
      await tabTo(page, button("Record step"));
      await fits(panel);
      await shot("01a-keyboard-original");
      await enlarge(app, page);
      await fits(panel);
      await button("Record step").scrollIntoViewIfNeeded();
    }
    await shot("01-missing-screens-and-api");
    await enter(page, button("Stage requirements"));
    assert.ok(await button("Link project").isDisabled());
    assert.ok(await button("Record step").isDisabled());
    assert.equal((await board()).version, before.version);
    await enter(page, button("Save release details"));
    await button("Save release details").waitFor({ state: "detached" });
    assert.equal((await board()).recipe.id, recipeId);
    assert.equal(await button("Link project").count(), 1);
    await enter(page, panel.locator(".rr-row-title").filter({ hasText: "Code and tests" }));
    await enter(page, button("Record step"));
    await page.locator(".visual-checks").waitFor();
    assert.equal(await page.getByPlaceholder("Click Add one").inputValue(), step.gesture);
    assert.equal(await page.getByPlaceholder("The count changes to 1").inputValue(), step.expected);
    assert.equal((await board()).visual.length, 0);
    assert.ok(await button("Save starting screen").isDisabled());
    if (keys)
      assert.ok(await button("Open task preview").evaluate((el) => el === document.activeElement));
    await enter(page, button("Open task preview"));
    await button("Open start").waitFor();
    assert.ok(await button("Save starting screen").isDisabled());
    await fits(page.locator(".visual-checks"));
    await shot("02-unconfirmed-start");
    await enter(page, button("Open start"));
    await page
      .locator('.visual-check-source[data-state="confirmed"]')
      .filter({ hasText: "/count" })
      .waitFor();
    await enter(page, button("Save starting screen"));
    await button("Mark passed").waitFor();
    await app.evaluate(({ webContents }, url) => {
      const current = webContents
        .getAllWebContents()
        .find((view) => view.getURL() === url && view.getTitle() === "Original count");
      if (!current) throw Error("The verified counter fixture did not open.");
      for (const type of ["mouseDown", "mouseUp"])
        current.sendInputEvent({ type, x: 64, y: 32, button: "left", clickCount: 1 });
    }, new URL(step.route, local.url).href);
    await page.waitForTimeout(300);
    assert.ok(
      await app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .some((view) => view.getURL() === url && view.getTitle() === "1"),
        new URL(step.route, local.url).href,
      ),
    );
    await enter(page, button("Mark passed"));
    await page.getByText("Your review · passed", { exact: true }).waitFor();
    await button("Review changes on " + client.branch).click();
    await enter(page, button("Release review"));
    await enter(page, button("View screens"));
    await panel.locator('img[alt="Result screen"]').waitFor();
    await fits(panel);
    const images = await panel.locator("img").evaluateAll((nodes) => nodes.map((node) => node.src));
    assert.equal(images.length, 2);
    assert.notEqual(images[0], images[1]);
    const current = await board();
    assert.equal(current.visual[0].status, "passed");
    assert.equal(current.visual[0].route, step.route);
    assert.equal(current.visual[0].currentRevision, current.patch.revision);
    assert.match(current.codeProblem, /Link the required project/);
    await shot("03-inspect-recorded-proof");
    await enter(page, panel.locator(".rr-row-title").filter({ hasText: "Saved reviews" }));
    await enter(page, button("Link project"));
    await page.getByLabel("API branch").waitFor();
    console.log(
      "Dry run exposed both gaps. Recorded one explicit visual step and opened its exact API linking action.",
    );
  } finally {
    await page.evaluate((id) => window.electronAPI.stopLocalPreview(id), local.id);
  }
}

async function afterPair({ page, api, client, shot, row, button, git, relaunch }) {
  const board = () =>
    page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), client.id);
  const merge = async (s) => {
    const { candidate } = await row(s);
    assert.equal(candidate.state, "passed");
    const result = await page.evaluate(
      ([task, revision]) => window.electronAPI.mergeWorktree(task, revision),
      [s.id, candidate.revision],
    );
    assert.ok(result.success, result.error);
    assert.equal(git(s.root, "rev-parse", "HEAD"), s.head);
  };
  await button("Close branch review").click();
  const current = await board();
  assert.equal(current.codeProblem, undefined, current.codeProblem || current.evidenceError);
  assert.equal(current.integration[0].status, "passed");
  assert.equal(current.visual[0].status, "passed");
  await button("Review changes on " + client.branch).click();
  await enter(page, button("Release review"));
  const panel = page.locator(".release-review");
  await panel.locator(".rr-hunk").first().waitFor();
  for (const hunk of await panel.locator(".rr-hunk").all()) {
    if ((await hunk.getAttribute("open")) === null) await enter(page, hunk.locator("summary"));
    await enter(page, hunk.getByLabel(/Reviewed /), "Space");
    assert.ok(await hunk.getByLabel(/Reviewed /).isChecked());
  }
  await fits(panel);
  await enter(page, panel.getByRole("button", { name: /^Accept patch/ }));
  await panel.getByLabel("Source CSV").waitFor();
  const accepted = (await board()).accepted;
  await button("Close branch review").click();
  await merge(client);
  const one = await board();
  assert.equal(one.patch.mergedLocally, true);
  assert.equal(one.accepted.withdrawn, undefined, one.evidenceError || one.codeProblem);
  assert.equal(one.integration[0].currentRevision, current.patch.revision);
  await merge(api);
  const restarted = await relaunch();
  page = restarted.page;
  if (keys) await enlarge(restarted.app, page);
  const both = await board();
  assert.equal(both.accepted.withdrawn, undefined, both.evidenceError || both.codeProblem);
  assert.equal(both.accepted.binding, accepted.binding);
  assert.equal(both.integration[0].status, "passed");
  assert.equal(both.visual[0].status, "passed");
  assert.equal(both.visual[0].currentRevision, current.patch.revision);
  assert.equal(both.integration[0].revision, current.integration[0].revision);
  console.log(
    "Exact checked API and client merges preserved the reviewed screens and joint result across restart.",
  );
  const open = async () => {
    await page
      .locator('[data-task-id="' + client.id + '"]')
      .first()
      .click();
    await page
      .getByRole("button", { name: "Release review for " + client.branch, exact: true })
      .click();
    const title = page
      .locator(".release-review .rr-row-title")
      .filter({ hasText: "Code and tests" });
    await title.waitFor();
    if ((await title.getAttribute("aria-expanded")) !== "true") await enter(page, title);
  };
  await open();
  await enter(page, page.getByRole("button", { name: "View screens" }));
  await page.locator('.release-review img[alt="Result screen"]').waitFor();
  await fits(page.locator(".release-review"));
  if (keys)
    console.log(
      "Verified accessible keyboard review, native disclosures and no clipped controls at 1200 pixels and 120% zoom.",
    );
  await shot("04-merged-proof-after-restart");
  await page.evaluate(async (workspaceId) => {
    const settings = await window.electronAPI.getWorktreeSettings();
    await window.electronAPI.saveWorktreeSettings({
      ...settings,
      setupRecipes: {
        ...settings.setupRecipes,
        [workspaceId]: { copyFiles: ["local-dev.txt"] },
      },
    });
  }, api.workspaceId);
  const stale = await board();
  assert.equal(stale.integration[0].status, "stale");
  assert.ok(stale.accepted.withdrawn);
  assert.equal(stale.localReady, false);
  await page.getByRole("button", { name: "Refresh evidence" }).click();
  await page
    .locator(".release-review")
    .getByText(/Earlier decision withdrawn/)
    .waitFor();
  await shot("05-setup-change-withdrawn");
  await page.evaluate(
    async ([taskId, id]) => window.electronAPI.removeVisualCheck({ taskId, id }),
    [client.id, both.visual[0].id],
  );
  const removed = await board();
  assert.equal(removed.visual.length, 0);
  assert.match(removed.evidenceError, /screens/);
  console.log(
    "Changing only the linked setup withdrew approval. Removed visual proof did not reappear.",
  );
}

export default async function run(context) {
  let current = context;
  const relaunch = async (options) => (current = await context.relaunch(options));
  const shot = async (label) => {
    if (!keys) return context.shot(label);
    // At 120% Playwright clips screenshots to CSS pixels. Capture the full hidden
    // Electron client area as the user sees it, including the rightmost controls.
    const folder = process.argv.find((arg) => arg.startsWith("--shots="))?.slice("--shots=".length);
    assert.ok(folder);
    await current.page.evaluate(() => document.fonts.ready.then(() => {}));
    const png = await current.app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("/renderer/index.html"),
      );
      return (await main.webContents.capturePage()).toPNG();
    });
    const file = path.join(folder, label + ".png");
    fs.writeFileSync(file, png);
    console.log("Saved", file);
  };
  return runRelatedFixture(
    { ...context, relaunch, shot },
    { seed, preview, beforeLink, afterPair },
  );
}
