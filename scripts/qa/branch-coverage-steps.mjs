/**
 * QA_BRANCH_COUNT=40 node scripts/qa/drive-desktop.mjs scripts/qa/branch-coverage-steps.mjs --sessions=0 --theme=calm --shots=/private/tmp/review-40
 * The first and last of N independent worktrees conflict in one file. Rows 2 and 3
 * explicitly form alternatives. The displayed title is identical on every task.
 */
import assert from "node:assert/strict";
import { branchFixture } from "./branch-review-fixture.mjs";

export default async function cover(context) {
  const count = Number(process.env.QA_BRANCH_COUNT || 9);
  assert.ok([2, 8, 9, 40].includes(count));
  const { sessions, page, git, ws } = await branchFixture(context, { coverage: count });
  const base = git(ws.path, "rev-parse", "HEAD");
  const { shot } = context;
  await page
    .locator('[data-task-id="' + sessions[0].id + '"]')
    .first()
    .click();
  const started = Date.now();
  await page
    .getByRole("button", { name: "Review changes on " + sessions[0].branch, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Review branches" });
  const sidebar = dialog.locator(".br-sidebar");
  const coverage = sidebar.locator("details.br-coverage");
  const first = dialog.locator(".br-main .br-file").first();
  await first.waitFor({ timeout: 60_000 });
  const initial = Date.now() - started;
  const initialCount = await sidebar.locator("section button:not(.br-compare-entry)").count();
  assert.equal(initialCount, count);
  const showingPartial = await sidebar.getByText(/^Inspecting \d+ branches/).isVisible();
  console.log(
    "First patch visible",
    initial,
    "ms, navigable branches",
    initialCount,
    "remaining checks visibly pending",
    showingPartial,
  );
  if (count > 8) {
    const filter = sidebar.getByRole("searchbox");
    await filter.fill(sessions.at(-1).branch);
    assert.equal(await sidebar.locator("section button").count(), 1);
    await filter.clear();
    await shot("01-progress");
  }
  await coverage.waitFor({ timeout: 180_000 });
  const finished = Date.now() - started;
  const pairs = (count * (count - 1)) / 2 - (count > 3 ? 1 : 0);
  const expected = Math.min(40, pairs);
  const body = await coverage.innerText();
  assert.ok(body.includes(count + " of " + count + " inspected"), body);
  assert.ok(body.includes(expected + " of " + pairs + " independent pairs checked"), body);
  assert.ok(body.includes("1 shared path"), body);
  assert.ok(body.includes("1 conflict"), body);
  assert.ok(body.includes("Conflict in export.mjs"), body);
  assert.ok(body.includes(sessions.at(-1).branch) && body.includes(sessions[0].branch), body);
  assert.equal(await sidebar.locator("section").count(), count - (count > 3 ? 1 : 0));
  if (count > 8) {
    await sidebar.getByRole("searchbox").fill(sessions.at(-1).branch);
    await sidebar.locator("section button").click();
    await dialog
      .locator(".br-main .br-route b")
      .filter({ hasText: sessions.at(-1).branch })
      .waitFor();
    await dialog
      .locator(".br-main .br-file")
      .getByText(/ids.filter/)
      .first()
      .waitFor();
  }
  await coverage.scrollIntoViewIfNeeded();
  await shot("02-last-overlap");
  if (pairs > 40) {
    await coverage.getByRole("button", { name: "Check next 40 pairs" }).click();
    await coverage
      .locator("summary")
      .filter({ hasText: "80 of " + pairs + " independent pairs checked" })
      .waitFor({ timeout: 60_000 });
    assert.ok((await coverage.innerText()).includes("Conflict in export.mjs"));
    console.log("Additional batch completed, preserving the original conflict.");
    if (process.env.QA_CHECK_ALL_PAIRS === "1") {
      for (let checked = 80; checked < pairs; checked += 40) {
        await coverage.getByRole("button", { name: /^Check next/ }).click();
        await coverage
          .locator("summary")
          .filter({
            hasText: Math.min(pairs, checked + 40) + " of " + pairs + " independent pairs checked",
          })
          .waitFor({ timeout: 60_000 });
      }
      assert.equal(await coverage.getByRole("button", { name: /^Check next/ }).count(), 0);
      assert.ok((await coverage.innerText()).includes("Conflict in export.mjs"));
      console.log(
        "Every independent pair checked, first conflict still visible",
        Date.now() - started,
        "ms",
      );
    }
    await shot("02b-continued");
  }
  assert.equal(git(ws.path, "rev-parse", "HEAD"), base);
  console.log("Initial coverage", finished, "ms", body.replaceAll("\n", " "));
  await dialog.getByLabel("Close branch review").click();
  if (count < 9) return;
  const build = page.getByText("Build", { exact: true }).filter({ visible: true }).first();
  if (!(await build.count())) await page.locator('.sidebar-rail-btn[aria-label="More"]').click();
  await build.click();
  const list = page.getByRole("region", { name: "Merge review", exact: true });
  await list.waitFor({ timeout: 60_000 });
  const next = list.getByRole("button", { name: "Next", exact: true });
  const read = new Set();
  for (let n = 0; n < Math.ceil(count / 8); n++) {
    const names = await list
      .locator("[data-task-branch]")
      .evaluateAll((rows) => rows.map((r) => r.dataset.taskBranch));
    assert.ok(names.length <= 8 && names.length > 0);
    for (const name of names) read.add(name);
    if (await next.isEnabled()) await next.click();
  }
  assert.equal(read.size, count);
  await list.locator("details.br-coverage").waitFor({ timeout: 180_000 });
  await list.locator("details.br-coverage").scrollIntoViewIfNeeded();
  await shot("03-build-last-page");
  console.log(
    "Every branch reachable from Build across",
    Math.ceil(count / 8),
    "pages. No unreviewed changes merged.",
  );
}
