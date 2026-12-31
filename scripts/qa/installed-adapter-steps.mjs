/** Owner actions for smoke-installed-comparison in adapters and experimental modes.
 * The application launches each fixture, commits new files and checks each revision. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const adapterLabels = { "codex-acp": "Codex ACP", agy: "Antigravity", muse: "Muse Code" };

export const sharedTest = `import { test } from "node:test";
import assert from "node:assert/strict";
import { rows } from "./orders.mjs";
test("first occurrence of each order", () => {
  assert.deepEqual(rows([2, 4, 2, 1, 4]), [2, 4, 1]);
  assert.deepEqual(rows([]), []);
});
`;

function assertFixedCommands(events) {
  const calls = events().filter((event) => event.event === "initialize");
  assert.deepEqual(new Set(calls.map((event) => event.name)), new Set(Object.keys(adapterLabels)));
  for (const call of calls) assert.deepEqual(call.args, call.name === "codex-acp" ? [] : ["acp"]);
  assert.equal(
    events().some((event) => event.event === "unsupported"),
    false,
  );
  return calls;
}

export async function setupAcpPrograms({ page, events, shot }) {
  page.setDefaultTimeout(12500);
  await page.evaluate(() =>
    window.electronAPI.saveAppearanceSettings({ onboardingCompleted: false }),
  );
  await page.reload();
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const panel = page.locator(".installed-agents");
  for (const [label, needs] of [
    ["Muse Code", /Experimental.*muse acp/],
    ["Antigravity", /agy acp/],
    ["Codex ACP", /separate codex-acp adapter/],
  ]) {
    await button("Use " + label).press("Enter");
    assert.match(await panel.innerText(), needs);
    assert.match(await panel.innerText(), /only in sessions with Full access/);
    if (label !== "Codex ACP") await button("Not now").press("Enter");
  }
  assert.equal(
    events().some((event) => event.event === "initialize"),
    false,
  );
  await shot("discovery");
  await button("Turn on").press("Enter");
  await panel
    .getByRole("listitem")
    .filter({ hasText: /Codex ACP[^]*Ready/ })
    .waitFor();
  await page.getByText(/Codex ACP needs Full access/).waitFor();
  await button("Open workspace").waitFor();
  assert.ok(events().some((event) => event.name === "codex-acp" && event.event === "initialize"));
  await shot("onboarding");
  await button("Open workspace").press("Enter");
  await button("Settings").click();
  await page.locator('.settings-sidebar [data-tab="aimodels"]').click();
  await page.locator(".more-channels-tabs").getByText("Agents", { exact: true }).click();
  await button("Refresh programs").click();
  for (const name of ["Antigravity", "Muse Code"]) {
    await button("Add " + name).click();
    await page
      .getByRole("region", { name, exact: true })
      .getByRole("status")
      .filter({ hasText: /is ready/ })
      .waitFor();
  }
  assert.equal(await page.locator(".connected-agent-variables").count(), 0);
  const state = await page.evaluate(() => window.electronAPI.getConnectedAgents());
  assert.equal(state.agents.length, 3);
  for (const agent of state.agents) {
    assert.equal(agent.name, adapterLabels[agent.program]);
    assert.equal(agent.status.state, "ready");
  }
  assert.equal(
    events().some((event) => event.event === "turn"),
    false,
  );
  const calls = assertFixedCommands(events);
  console.log(
    "Explicit setup with no tasks sent",
    calls.map((call) => [call.name, ...call.args]),
  );
  await page.locator(".connected-agent").first().scrollIntoViewIfNeeded();
  await shot("settings");
  return { connected: state };
}

export async function verifyAcpBranches({
  page,
  shot,
  rows,
  routes,
  git,
  ws,
  base,
  check,
  events,
}) {
  const calls = assertFixedCommands(events);
  const patterns = { "codex-acp": /new Set/, agy: /ids\.filter/, muse: /found\.includes/ };
  for (const [index, row] of rows.entries()) {
    const cwd = fs.realpathSync(row.worktreePath);
    assert.equal(path.dirname(cwd), path.join(fs.realpathSync(ws.path), ".cowork-worktrees"));
    assert.equal(git(cwd, "rev-parse", "HEAD^"), base);
    assert.equal(git(cwd, "status", "--short"), "");
    assert.equal(git(cwd, "diff", "--name-only", base, "HEAD"), "orders.mjs");
    assert.match(fs.readFileSync(path.join(cwd, "orders.mjs"), "utf8"), patterns[routes[index]]);
    assert.equal(fs.readFileSync(path.join(cwd, "orders.test.mjs"), "utf8"), sharedTest);
    assert.ok(calls.filter((call) => call.name === routes[index]).length >= 2);
  }
  const [a] = rows;
  await page
    .locator('[data-task-id="' + a.id + '"]')
    .first()
    .click();
  await page
    .getByRole("button", { name: "Review changes on " + a.worktreeBranch, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Review branches" });
  const main = dialog.locator(".br-main");
  const button = (name) => main.getByRole("button", { name, exact: typeof name === "string" });
  await main.locator(".br-file").first().waitFor();
  await button("Compare approaches").click();
  const pair = main.getByRole("region", { name: "Compare approaches", exact: true });
  await pair.getByText(/Same starting commit/).waitFor();
  for (const [index, label] of ["A", "B"].entries()) {
    await pair
      .getByLabel("Changes for Approach " + label)
      .getByText(patterns[routes[index]])
      .first()
      .waitFor();
  }
  await dialog.getByRole("button", { name: "Expand review" }).click();
  await shot("solutions");
  await dialog.getByRole("button", { name: "Restore review size" }).click();
  for (const [index, label] of ["A", "B"].entries()) {
    const row = rows[index];
    if (index) await button("Compare approaches").click();
    await button("Review " + label).click();
    await main.locator(".br-route b").filter({ hasText: row.worktreeBranch }).waitFor();
    await button(/^Run checks( again)?$/).click();
    const card = main.locator(".br-permission .input-request-card");
    // The owner explicitly chose Full access and clicked Run checks. Additional
    // approval appears only when the installed workspace policy requires it.
    await card
      .or(main.getByText(/^Check (passed|failed)$/))
      .first()
      // It prepares a checkout first, which takes over 10 seconds on a busy computer.
      .waitFor({ timeout: 30000 });
    if (await card.isVisible()) {
      assert.ok((await card.innerText()).includes(check));
      await shot("approval-" + label);
      await card.getByRole("button", { name: /^Allow once$/i }).click();
    }
    await main.locator(".br-operation button:enabled").first().waitFor({ timeout: 30000 });
    const review = await page.evaluate((id) => window.electronAPI.getMergeReview(id), ws.id);
    const candidate = review.groups
      .flatMap((group) => group.tasks)
      .find((entry) => entry.taskId === row.id)?.candidate;
    console.log(
      "Revision check",
      routes[index],
      candidate?.state,
      candidate?.history[0]?.head,
      candidate?.history[0]?.message,
    );
    assert.equal(candidate?.state, "passed");
    assert.equal(candidate.history[0].head, git(row.worktreePath, "rev-parse", "HEAD"));
    assert.equal(candidate.history[0].exitCode, 0);
    assert.equal(candidate.history[0].passed, true);
    await main.getByText("Check passed", { exact: true }).first().waitFor();
    await shot("passed-" + label);
  }
  assert.equal(git(ws.path, "status", "--short"), "M orders.txt");
  assert.equal(fs.existsSync(path.join(ws.path, "orders.mjs")), false);
  assert.equal(
    fs.readFileSync(path.join(ws.path, "orders.txt"), "utf8"),
    "original order\nlocal edit to keep\n",
  );
  assert.equal(events().filter((event) => event.event === "turn").length, 2);
}
