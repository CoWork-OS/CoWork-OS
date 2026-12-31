/** node scripts/qa/drive-desktop.mjs scripts/qa/branch-review-steps.mjs --sessions=0 --theme=calm --shots=/tmp/branch-review */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { branchFixture } from "./branch-review-fixture.mjs";

export default async function run(context) {
  const { relaunch, shot } = context;
  const { page: initial, ws, sessions, git, file, runTest } = await branchFixture(context);
  let page = initial;
  const [a, b] = sessions;
  const start = git(ws.path, "rev-parse", "HEAD");
  const dialog = () => page.getByRole("dialog", { name: "Review branches" });
  const main = () => dialog().locator(".br-main");
  const btn = (name) => main().getByRole("button", { name, exact: typeof name === "string" });
  const waitText = async (text) => main().getByText(text, { exact: true }).first().waitFor();
  const open = async (s) => {
    await page
      .locator('[data-task-id="' + s.id + '"]')
      .first()
      .click();
    await page.getByRole("button", { name: "Review changes on " + s.branch, exact: true }).click();
    await main().locator(".br-file").first().waitFor();
  };
  const get = async (s) =>
    page.evaluate(
      async ([id, t]) =>
        (await window.electronAPI.getMergeReview(id)).groups
          .flatMap((g) => g.tasks)
          .find((r) => r.taskId === t),
      [ws.id, s.id],
    );
  const merge = async (s, c) =>
    page.evaluate(
      ([id, revision]) => window.electronAPI.mergeWorktree(id, revision),
      [s.id, c.revision],
    );
  const check = async (s, allow, expectPassed) => {
    const run = btn(/^Run checks( again)?$/);
    await run.click();
    const card = main().locator(".br-permission");
    await card.locator(".input-request-card").waitFor();
    assert.match(await card.innerText(), /node --test export.test.mjs/);
    await shot(allow ? "check-permission" : "decline-permission");
    await card.getByRole("button", { name: allow ? /^Allow once$/i : /^Deny( once)?$/i }).click();
    await main().locator(".br-operation button:enabled").first().waitFor();
    const row = await get(s);
    console.log("New decision", row.branch, row.candidate.state, row.candidate.history[0]?.message);
    assert.equal(row.candidate.state, expectPassed ? "passed" : "failed");
    assert.equal(row.candidate.history[0]?.passed, expectPassed);
    assert.equal(row.candidate.history[0]?.head, git(s.wt, "rev-parse", "HEAD"));
    if (expectPassed) assert.equal(row.candidate.history[0]?.exitCode, 0);
    assert.equal(row.status, "completed");
    await waitText(expectPassed ? "Check passed" : "Check failed");
    return row.candidate;
  };
  const refresh = async () => {
    await dialog().getByRole("button", { name: "Refresh branches" }).click();
    await dialog().locator('button[aria-label="Refresh branches"]:enabled').waitFor();
  };
  await open(a);
  await waitText("Not checked");
  assert.ok(await btn("Merge").isDisabled());
  assert.equal((await merge(a, (await get(a)).candidate)).success, false);
  await btn("Split").click();
  assert.ok(await main().locator(".br-split").isVisible());
  await btn("Unified").click();
  await shot("01-unchecked");
  await btn("Compare approaches").click();
  const pair = main().getByRole("region", { name: "Compare approaches", exact: true });
  await pair.getByText(/Same starting commit/).waitFor();
  await pair
    .getByLabel("Changes for Approach A")
    .getByText(/new Set/)
    .first()
    .waitFor();
  await pair
    .getByLabel("Changes for Approach B")
    .getByText(/ids.filter/)
    .first()
    .waitFor();
  assert.equal(await pair.locator(".br-only-file").innerText(), "export.mjs");
  assert.match(await pair.locator(".br-differences").innerText(), /1 only in A · 1 only in B/);
  const heights = await pair
    .locator(".br-aligned > .br-code")
    .evaluateAll((els) =>
      els.map((el) => [...el.children].map((row) => Math.round(row.getBoundingClientRect().y))),
    );
  assert.deepEqual(heights[0], heights[1], "matching lines share a row");
  assert.ok(await btn("Use A").isDisabled(), "an unchecked approach cannot be used");
  assert.equal(
    await dialog().locator('.br-sidebar button[aria-current="true"]').innerText(),
    "Compare A and B",
  );
  const columns = await pair
    .locator(".br-pair-files .br-code")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));
  assert.ok(columns[1] > columns[0], "two distinct columns");
  await dialog().getByRole("button", { name: "Expand review" }).click();
  await shot("01a-compare-approaches");
  await dialog().getByRole("button", { name: "Restore review size" }).click();
  await btn("Review B").click();
  await main().locator(".br-route b").filter({ hasText: b.branch }).waitFor();
  await main().getByLabel("Difference in export.mjs").waitFor();
  assert.equal(await main().getByLabel("Changed file").inputValue(), "export.mjs");
  await page.keyboard.press("Alt+ArrowUp");
  await main().locator(".br-route b").filter({ hasText: a.branch }).waitFor();
  console.log(
    "Both proposals visible on one base. Review B opened at export.mjs. Keyboard return to A.",
  );
  await check(a, false, false);
  assert.ok(await btn("Merge").isDisabled());
  // The checked file changes while the approval card is waiting. The new contents
  // must never execute, even when the owner approves the original command.
  const testPath = path.join(a.wt, "export.test.mjs");
  const testOriginal = fs.readFileSync(testPath, "utf8");
  await btn(/^Run checks( again)?$/).click();
  const prompt = main().locator(".br-permission .input-request-card");
  await prompt.waitFor();
  file(
    a.wt,
    "export.test.mjs",
    testOriginal +
      '\nimport {writeFileSync} from "node:fs";\nwriteFileSync("test-ran.txt","ran");\n',
  );
  await prompt.getByRole("button", { name: /^Allow once$/i }).click();
  await waitText("Changed after check");
  await main().locator(".br-operation button:enabled").first().waitFor();
  const changed = (await get(a)).candidate;
  assert.equal(changed.history[0].passed, false);
  assert.ok(changed.history[0].exitCode == null, "No process should have returned an exit code");
  assert.match(changed.history[0].message, /Changed after check/);
  assert.ok(!fs.existsSync(path.join(a.wt, "test-ran.txt")));
  console.log("The changed check was stopped at dispatch after approval, with no side effect.");
  await shot("01b-changed-during-approval");
  file(a.wt, "export.test.mjs", testOriginal);
  await refresh();
  const proof = await check(a, true, true);
  await shot("02-tested");
  assert.ok(await btn("Merge").isEnabled());
  await btn("Merge").click();
  // Change the candidate AFTER the confirmation appeared.
  file(a.wt, "export.mjs", "export const rows = ids => ids.slice(1);\n");
  file(a.wt, "unreviewed.md", "Unrelated draft.\n");
  assert.equal(runTest(a.wt), 1);
  await btn("Merge " + proof.head.slice(0, 8)).click();
  await waitText("Changed after check");
  assert.ok(await btn("Merge").isDisabled());
  assert.equal((await merge(a, proof)).success, false);
  assert.equal(git(ws.path, "rev-parse", "HEAD"), start);
  assert.equal(git(a.wt, "rev-parse", "HEAD"), a.head);
  assert.deepEqual((await get(a)).candidate.untracked, ["unreviewed.md"]);
  await main().locator(".br-file summary").filter({ hasText: "unreviewed.md" }).waitFor();
  await shot("03-late-change-blocked");
  await btn("Compare approaches").click();
  await btn("Pending edits").click();
  await btn("Next file in comparison").click();
  assert.equal(await main().getByLabel("Compare file").inputValue(), "unreviewed.md");
  assert.match(await main().getByLabel("Changes for Approach B").innerText(), /No changes/);
  await shot("03b-compare-pending");
  await btn("Review A").click();
  console.log(
    "Late tracked edit and additional untracked path stayed out of main and outside any commit",
  );
  await btn("Prepare new candidate").click();
  await btn("Commit listed files").click();
  await waitText("Changed after check");
  await main().locator(".br-operation button:enabled").first().waitFor();
  assert.notEqual(git(a.wt, "rev-parse", "HEAD"), a.head);
  const failed = await check(a, true, false);
  assert.equal(failed.history[0].exitCode, 1);
  assert.equal(git(ws.path, "rev-parse", "HEAD"), start);
  await shot("04-check-failed");
  await dialog()
    .getByRole("button", { name: /review\/filter/ })
    .click();
  await waitText("Not checked");
  const clean = await check(b, true, true);
  file(ws.path, "other.txt", "another person's work\n");
  const started = Date.now();
  await main()
    .getByText(/Project folder has 1 pending/)
    .first()
    .waitFor();
  assert.ok(await btn("Merge").isDisabled());
  console.log(
    "New local work blocked the button without any user refresh in",
    Date.now() - started,
    "ms",
  );
  assert.equal((await merge(b, clean)).success, false);
  assert.equal(git(ws.path, "rev-parse", "HEAD"), start);
  git(ws.path, "add", "other.txt");
  git(ws.path, "commit", "-m", "Independent target change");
  assert.equal((await merge(b, clean)).success, false);
  await refresh();
  await waitText("Target advanced");
  await shot("05-target-advanced");
  await btn("Update from main").click();
  await btn("Update task branch").click();
  await main().locator(".br-operation button:enabled").first().waitFor();
  const updated = await check(b, true, true);
  assert.notEqual(updated.head, clean.head);
  assert.equal(updated.target, git(ws.path, "rev-parse", "HEAD"));
  ({ page } = await relaunch());
  await open(b);
  await waitText("Check passed");
  const restored = (await get(b)).candidate;
  assert.equal(restored.revision, updated.revision);
  assert.equal(restored.history[0].checkedAt, updated.history[0].checkedAt);
  assert.equal((await get(a)).candidate.state, "behind");
  await shot("06-ready-after-restart");
  await btn("Merge").click();
  await btn("Merge " + restored.head.slice(0, 8)).click();
  await main()
    .getByText(/Merged review\/filter/)
    .waitFor();
  assert.equal(git(ws.path, "rev-parse", "HEAD"), restored.head);
  assert.equal((await merge(b, restored)).success, false);
  assert.equal(runTest(ws.path), 0);
  assert.equal(fs.existsSync(path.join(ws.path, "unreviewed.md")), false);
  assert.equal(fs.readFileSync(path.join(ws.path, "other.txt"), "utf8"), "another person's work\n");
  assert.equal(fs.existsSync(path.join(a.wt, "unreviewed.md")), true);
  await shot("07-merged-once");
  console.log(
    "Clean candidate and advanced target verified after restart. Exactly one merge. No unwanted edits.",
  );
}
