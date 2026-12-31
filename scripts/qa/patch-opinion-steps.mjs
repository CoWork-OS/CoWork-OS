/** Run via drive-desktop.mjs in a disposable profile with --sessions=0. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { branchFixture } from "./branch-review-fixture.mjs";

export default async function run(context) {
  const { relaunch, shot, model } = context;
  const { page: initial, sessions, git, file } = await branchFixture(context);
  let page = initial;
  const [a] = sessions;
  file(a.wt, "design-notes.txt", "OMITTED_LOCAL_NOTES_41\n");
  file(a.wt, ".env", "OMITTED_LOCAL_CONFIG_32\n");
  git(a.wt, "add", "design-notes.txt", ".env");
  git(a.wt, "commit", "-m", "Add project notes");
  const latest = git(a.wt, "rev-parse", "HEAD");
  const dialog = () => page.getByRole("dialog", { name: "Review branches" });
  const main = () => dialog().locator(".br-main");
  const btn = (name) => main().getByRole("button", { name, exact: typeof name === "string" });
  const list = () =>
    page.evaluate((taskId) => window.electronAPI.listSecondOpinions({ taskId }), a.id);
  const open = async (focused = false) => {
    await page
      .locator('[data-task-id="' + a.id + '"]')
      .first()
      .click();
    await page.getByRole("button", { name: "Review changes on " + a.branch, exact: true }).click();
    if (focused) {
      await main().locator(".br-file").first().waitFor();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
      const input = main().getByRole("searchbox", { name: "Find text or path" });
      await input.fill("new Set");
      await input.press("Enter");
      assert.equal(await main().locator(".br-file").count(), 1);
      assert.equal(await main().locator(".br-file mark").first().innerText(), "new Set");
      assert.equal(await main().getByLabel("Changed file").inputValue(), "export.mjs");
      await shot("00-focused-patch");
      await btn("Review only export.mjs").click();
    } else await btn("Second opinion").click();
    await main().locator(".br-opinion").waitFor();
  };
  await open(true);
  const review = main().getByLabel("Independent reviewer");
  try {
    await review.selectOption({ label: "Review B" }, { timeout: 8000 });
    assert.equal(await main().getByLabel("Include design-notes.txt").isChecked(), false);
    assert.equal(await main().getByLabel("Include export.mjs").isChecked(), true);
    assert.equal(await main().getByLabel("Include .env").count(), 0);
    await main().getByLabel("Question").fill("Does this preserve the original order of the IDs?");
    await shot("01-review-preview");
    const result =
      "Verdict: Would change\nSummary: One edge case needs a test.\n\n1. [sure] `export.mjs:1` Test empty input too.\n2. [unsure] Check for missing IDs.";
    model.reply = () => result;
    model.requests.splice(0);
    await btn("Request read-only review").click();
    await main().locator(".br-findings input").first().waitFor({ timeout: 22000 });
  } catch (error) {
    console.log(
      "Review UI",
      await main().innerText(),
      "requests",
      model.requests.map((r) => [r.model, r.tools?.length]),
    );
    await shot("review-ui-error");
    throw error;
  }
  await shot("02-review-findings");
  await main().locator(".br-findings input").first().check();
  await btn("Inspect export.mjs:1").click();
  assert.match(await main().locator(".br-line[data-focus=true]").innerText(), /new Set/);
  assert.equal(await main().locator(".br-file").count(), 1);
  await shot("02b-finding-line");
  await btn("Second opinion").click();
  assert.ok(await main().locator(".br-findings input").first().isChecked());
  console.log(
    "The reviewer opened on a single file. Inspecting its line preserved the selected finding.",
  );
  const requests = model.requests.filter((r) =>
    JSON.stringify(r.messages).includes("SELECTED PATCH"),
  );
  console.log(
    "Actual reviewer calls",
    requests.map((r) => ({
      model: r.model,
      tools: r.tools?.map((t) => t.function?.name),
      bytes: JSON.stringify(r.messages).length,
    })),
  );
  assert.ok(requests.length > 0);
  assert.ok(requests.every((r) => r.model === "second-model" && !r.tools?.length));
  // The original thread may separately ask its own model for a suggested next message.
  const packet = JSON.stringify(model.requests.filter((r) => r.model === "second-model"));
  assert.doesNotMatch(JSON.stringify(model.requests), /OMITTED_LOCAL/);
  assert.equal(model.requests.filter((r) => r.model === "second-model").length, 1);
  assert.equal(requests[0].messages.length, 2);
  assert.ok(!packet.includes(a.wt) && !packet.includes(context.profile));
  assert.match(packet, /new Set/);
  assert.match(packet, /preserve the original order/);
  assert.doesNotMatch(packet, /OMITTED_LOCAL|design-notes.txt|order preservation test passed/);
  const [opinion] = await list();
  assert.equal(opinion.stale, false);
  assert.equal(opinion.patch.head, latest);
  assert.deepEqual(opinion.patch.paths, ["export.mjs"]);
  assert.equal(opinion.patch.omitted, 2);
  assert.equal(opinion.result.points.length, 2);
  assert.equal(git(a.wt, "status", "--porcelain"), "");
  file(a.wt, "late.md", "This extra file was never reviewed.");
  assert.equal((await list())[0].stale, true);
  const send = () =>
    page.evaluate((id) => window.electronAPI.sendSecondOpinion({ id, points: [1] }), opinion.id);
  await assert.rejects(send, /branch changed/i);
  assert.deepEqual((await list())[0].sent, []);
  await dialog().getByRole("button", { name: "Refresh branches" }).click();
  await main()
    .getByText(/Historical review/)
    .waitFor({ timeout: 6000 });
  await shot("03-review-withdrawn");
  fs.unlinkSync(path.join(a.wt, "late.md"));
  ({ page } = await relaunch());
  await open();
  await main().locator(".br-findings input").first().check();
  model.requests.splice(0);
  model.reply = () => "I will consider the empty input case.";
  await btn(/Return selected/).click();
  await page.waitForFunction(
    async (taskId) =>
      (await window.electronAPI.listSecondOpinions({ taskId }))[0]?.sent?.includes(1),
    a.id,
    { polling: 600, timeout: 12000 },
  );
  assert.deepEqual((await list())[0].sent, [1]);
  await assert.rejects(send, /already sent/i);
  if (await dialog().isVisible())
    await dialog().getByRole("button", { name: "Close branch review" }).click();
  await page
    .getByText(/Test empty input too/)
    .first()
    .waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Check for missing IDs/);
  await shot("04-returned");
  console.log(
    "PASS selected patch only, no tools or unrelated transcript, stale blocked, restart, single return.",
  );
}
