/** Run via drive-desktop.mjs --sessions=0. Uses two real local worktrees and the loopback model.
 * All customer files, approvals and review findings belong to the disposable fixture.
 * The remote step requires named checks but never contacts GitHub. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { branchFixture } from "./branch-review-fixture.mjs";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { TaskStore, ArtifactStore } = req("./dist/electron/electron/database/repositories.js");

export default async function run(context) {
  const { model, relaunch, shot, profile } = context;
  const { sessions, git, file, ws } = await branchFixture(context);
  const [a, b] = sessions;
  const sample = "id,amount\nA,123\nB,234\n";
  const exportPath = path.join(profile, "notes", "orders.csv");
  const inputPath = path.join(profile, "notes", "source.csv");
  const { page } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const tasks = new TaskStore(db);
        const note = tasks.findById(
          db.prepare("SELECT id FROM tasks WHERE title=?").get("Prepare customer update").id,
        );
        assert.ok(
          tasks.transition(note, {
            status: "completed",
            terminalStatus: "ok",
            completedAt: Date.now(),
          }),
        );
        const artifacts = new ArtifactStore(db);
        for (const [name, data] of [
          [inputPath, sample + "A,123\n"],
          [exportPath, sample],
        ]) {
          fs.writeFileSync(name, data);
          artifacts.create({
            taskId: note.id,
            path: name,
            mimeType: "text/csv",
            createdAt: Date.now(),
            size: Buffer.byteLength(data),
            sha256: createHash("sha256").update(data).digest("hex"),
          });
        }
      } finally {
        manager.close();
      }
    },
  });
  page.setDefaultTimeout(14000);
  const work = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Work", exact: true });
  const dialog = page.getByRole("dialog", { name: "Review branches" });
  const main = dialog.locator(".br-main");
  const buttons = (name) => main.getByRole("button", { name, exact: typeof name === "string" });
  const close = async () => {
    await dialog.getByRole("button", { name: "Close branch review" }).click();
    await dialog.waitFor({ state: "detached" });
  };
  const notices = page.locator(".work-view-review-link");
  const notice = (kind) => page.locator('.work-view-review-link[data-kind="' + kind + '"]');
  const obligation = (section) =>
    page.locator('.work-view-review-link[data-section="' + section + '"]');
  const shortcut = () =>
    page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+u" : "Control+Shift+u");
  const detail = page.getByRole("complementary", { name: "Selected work" });
  const focused = async (target, action) => {
    await target.waitFor();
    await page.waitForFunction(
      (key) =>
        document.activeElement?.dataset.reviewKey === key &&
        document.activeElement.getAttribute("aria-current") === "true",
      await target.getAttribute("data-review-key"),
    );
    assert.match(await detail.innerText(), /review\/filter/);
    assert.equal(await detail.locator(".work-view-actions .primary").innerText(), action);
  };
  const attention = () =>
    page.evaluate((taskIds) => window.electronAPI.getReviewAttention({ taskIds }), [a.id, b.id]);
  const check = async (branch) => {
    await dialog.getByRole("button", { name: new RegExp(branch) }).click();
    await buttons("Run checks").click();
    const card = main.locator(".br-permission");
    await card.locator(".input-request-card").waitFor();
    assert.match(await card.innerText(), /node --test export.test.mjs/);
    await card.getByRole("button", { name: /^Allow once$/i }).click();
    await main.getByText("Check passed", { exact: true }).first().waitFor();
  };
  const layout = async () => {
    const overflow = await page
      .locator(".work-view-list, .work-view-review-link, .work-view-detail")
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.className),
      );
    assert.deepEqual(overflow, []);
  };
  try {
    await page
      .locator('[data-task-id="' + a.id + '"]')
      .first()
      .click();
    await page.getByRole("button", { name: "Review changes on " + a.branch, exact: true }).click();
    await check(a.branch);
    await check(b.branch);
    await close();
    file(a.wt, "export.mjs", "export const rows = ids => ids.slice(1);\n");
    await work.click();
    await notice("changed").waitFor();
    await notice("ready").waitFor();
    assert.match(await notice("changed").innerText(), /Changed after check/);
    assert.match(await notice("ready").innerText(), new RegExp(b.head.slice(0, 8)));
    const items = await attention();
    assert.deepEqual(items.map((i) => i.kind).sort(), ["changed", "ready"]);
    for (const item of items)
      assert.deepEqual(Object.keys(item).sort(), ["action", "at", "kind", "summary", "taskId"]);
    await layout();
    await shot("01-changed-and-checked");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+u" : "Control+Shift+u");
    await main.getByText("Changed after check", { exact: true }).first().waitFor();
    assert.match(await main.locator(".br-route").innerText(), /review\/set/);
    assert.ok(await buttons("Merge").isDisabled());
    await close();
    const search = page.getByRole("searchbox", { name: "Search work" });
    await search.fill("review/filter");
    await search.press("ArrowDown");
    await page.waitForSelector(".work-view-row:focus");
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector(".work-view-actions .primary:focus");
    assert.equal(await page.locator(".work-view-actions .primary").innerText(), "Review patch");
    await page.keyboard.press("Enter");
    await main.getByText("Check passed", { exact: true }).first().waitFor();
    await close();
    await page.waitForSelector(".work-view-actions .primary:focus");
    assert.equal(await search.inputValue(), "review/filter");
    await search.fill("");
    await notice("ready").focus();
    await page.keyboard.press("Enter");
    await main.getByText("Check passed", { exact: true }).first().waitFor();
    assert.match(await main.locator(".br-route").innerText(), /review\/filter/);
    await buttons("Second opinion").click();
    await main.getByLabel("Independent reviewer").selectOption({ label: "Review B" });
    model.reply = () =>
      "Verdict: Would change\nSummary: Test edge cases.\n\n1. [sure] `export.mjs:1` Test empty input too.\n2. [unsure] Check for missing IDs.";
    await buttons("Request read-only review").click();
    await main.locator(".br-findings input").first().waitFor({ timeout: 24000 });
    const firstId = await main.locator(".br-findings").getAttribute("data-review-id");
    assert.ok(firstId);
    await buttons("Ask another reviewer").click();
    await main.getByLabel("Independent reviewer").selectOption({ label: "Review A" });
    model.reply = () =>
      "Verdict: Would change\nSummary: Inspect precision.\n\n1. [sure] Check fractional IDs.";
    await buttons("Request read-only review").click();
    await main.getByText("Inspect precision.", { exact: true }).waitFor({ timeout: 24000 });
    const secondId = await main.locator(".br-findings").getAttribute("data-review-id");
    assert.ok(secondId && secondId !== firstId);
    await close();
    const firstOpinion = page.locator('.work-view-review-link[data-review-id="' + firstId + '"]');
    const secondOpinion = page.locator('.work-view-review-link[data-review-id="' + secondId + '"]');
    await firstOpinion.waitFor();
    await secondOpinion.waitFor();
    assert.equal(await notice("opinion").count(), 2);
    assert.match(await firstOpinion.innerText(), /2 findings/);
    assert.match(await secondOpinion.innerText(), /1 finding/);
    await layout();
    await shot("02-unresolved-review");
    await firstOpinion.click();
    await main.locator(".br-findings input").first().waitFor();
    assert.equal(await main.locator(".br-findings").getAttribute("data-review-id"), firstId);
    assert.equal(await main.locator(".br-findings input:enabled").count(), 2);
    assert.ok(await buttons(/Return selected/).isDisabled());
    assert.match(await main.innerText(), /1 file included/);
    assert.match(await main.innerText(), /0 findings selected/);
    await main.locator(".br-findings input").first().check();
    await buttons("Inspect export.mjs:1").click();
    await main.locator(".br-line[data-focus=true]").waitFor();
    await buttons("Second opinion").click();
    assert.equal(await main.locator(".br-findings").getAttribute("data-review-id"), firstId);
    assert.ok(await main.locator(".br-findings input").first().isChecked());
    await main.getByLabel("Review findings").selectOption(secondId);
    assert.ok(await buttons(/Return selected/).isDisabled());
    await main.getByLabel("Review findings").selectOption(firstId);
    assert.match(await main.innerText(), /1 finding selected/);
    await shot("03-select-findings");
    await close();
    await focused(firstOpinion, "Select findings");
    await shortcut();
    await main.locator('.br-findings[data-review-id="' + secondId + '"]').waitFor();
    await close();
    await focused(secondOpinion, "Select findings");
    assert.equal(model.requests.filter((r) => r.model === "second-model").length, 1);
    console.log(
      "PASS two exact review IDs, isolated selections, finding jump, comparison sibling and keyboard focus",
    );
    const files = await page.evaluate(
      (taskId) => window.electronAPI.findReleaseFiles({ taskId }),
      b.id,
    );
    let board = await page.evaluate(
      (taskId) => window.electronAPI.getReleaseBoard({ taskId }),
      b.id,
    );
    const apply = async (action) => {
      board = await page.evaluate((input) => window.electronAPI.applyReleaseDecision(input), {
        taskId: b.id,
        version: board.version,
        action,
      });
    };
    await apply({
      kind: "configure",
      draft: {
        ...board.draft,
        inputId: files.find((f) => f.name === "source.csv").artifactId,
        outputId: files.find((f) => f.name === "orders.csv").artifactId,
        destination: "Fixture customer",
        note: "Your export is ready.",
      },
    });
    await apply({
      kind: "accept",
      hunks: board.patch.hunks.map((h) => h.id),
      response: "Record missing and empty ID tests as a follow-up.",
    });
    await apply({ kind: "check" });
    assert.equal(board.comparison.passed, true);
    await apply({ kind: "approve" });
    assert.equal(board.localReady, true);
    fs.writeFileSync(exportPath, sample.replace("234", "345"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await notice("release").filter({ hasText: "Inspect total" }).waitFor();
    await layout();
    await shot("04-changed-file");
    await notice("release").click();
    await main
      .getByText(/Draft approval withdrawn/)
      .first()
      .waitFor();
    await main.locator("#rr-exports").waitFor();
    await shot("05-withdrawn");
    await close();
    board = await page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), b.id);
    assert.ok(board.note.withdrawn);
    assert.equal(board.comparisonCurrent, false);
    await apply({
      kind: "configure",
      draft: {
        ...board.draft,
        criteria: { ...board.draft.criteria, remote: "merged", requiredChecks: ["tests"] },
      },
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await notice("remote").waitFor();
    await notice("release").filter({ hasText: "Inspect total" }).waitFor();
    const obligations = (await attention()).filter((item) => item.taskId === b.id);
    assert.deepEqual(obligations.map((item) => item.section).sort(), ["exports", "remote"]);
    await layout();
    await shot("06-required-checks");
    await notice("remote").click();
    await main.locator("#rr-remote").waitFor();
    assert.match(await main.innerText(), /unknown|unconfirmed/i);
    await shot("07-unconfirmed");
    await close();
    await notice("release").click();
    await main.locator("#rr-exports").waitFor();
    await close();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+u" : "Control+Shift+u");
    await main.locator("#rr-remote").waitFor();
    await close();

    // A reviewer can request a change while a different release obligation is open.
    // This fixture issues and answers an offline packet locally. Nothing is sent outside CoWork.
    board = await page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), b.id);
    const packet = await page.evaluate(
      (input) => window.electronAPI.prepareReleaseReviewPacket(input),
      {
        taskId: b.id,
        version: board.version,
        scope: "patch",
        by: "Fixture reviewer",
        hunks: [board.patch.hunks[0].id],
        issue: true,
      },
    );
    board = await page.evaluate((taskId) => window.electronAPI.getReleaseBoard({ taskId }), b.id);
    await apply({
      kind: "reply",
      invitationId: packet.invitation.id,
      binding: packet.invitation.binding,
      text: "Explain the first occurrence rule.",
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await obligation("limited").waitFor();
    await obligation("exports").waitFor();
    assert.equal(await notice("release").count(), 2);
    await layout();
    await shot("08-two-release-decisions");
    await obligation("exports").click();
    await main.locator("#rr-exports").waitFor();
    await close();
    await focused(obligation("exports"), "Inspect total");
    await shortcut();
    await main.locator("#rr-limited").waitFor();
    await buttons("Mark request resolved").click();
    await buttons("Mark request resolved").waitFor({ state: "detached" });
    await close();
    await obligation("limited").waitFor({ state: "detached" });
    await focused(obligation("remote"), "Review GitHub status");
    assert.equal(await obligation("exports").count(), 1);
    await layout();
    await shot("09-next-decision-focused");
    await shortcut();
    await main.locator("#rr-remote").waitFor();
    await close();
    assert.equal(
      (await attention()).some((row) => row.section === "limited"),
      false,
    );
    console.log(
      "PASS both release actions, keyboard reveal, resolution, next focus and exact retry",
    );
    assert.equal(git(ws.path, "remote"), "");
    assert.equal(git(a.wt, "rev-parse", "HEAD"), a.head);
    assert.equal(git(b.wt, "rev-parse", "HEAD"), b.head);
    console.log(
      "PASS changed sample, withdrawn draft, required PR checks unknown, exact release views and no Git remotes",
    );
  } catch (error) {
    console.error(
      "Visible Work:",
      await page
        .locator(".work-view")
        .first()
        .innerText({ timeout: 500 })
        .catch(() => "not open"),
    );
    console.error("Branch summary:", await attention().catch((err) => String(err)));
    console.error("Dialog:", await main.innerText({ timeout: 500 }).catch(() => "closed"));
    console.error("Alert count:", await notices.count());
    await shot("unexpected");
    throw error;
  }

  // Keep the two genuine worktrees and their evidence, then place 21 harmless merged
  // sessions ahead of them. A fresh visit must acknowledge its partial review coverage.
  const { page: resumed } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const tasks = new TaskStore(db);
        for (let index = 0; index < 21; index++) {
          const task = tasks.create({
            workspaceId: ws.id,
            title: "Completed local change " + (index + 1),
            prompt: "Check the local fixture.",
            status: "executing",
            source: "local",
          });
          const at = Date.now() + index;
          assert.ok(
            tasks.transition(task, {
              status: "completed",
              terminalStatus: "ok",
              completedAt: at,
              resultSummary: "Fixture recorded.",
            }),
          );
          db.prepare(
            "UPDATE tasks SET updated_at=?,created_at=?,worktree_branch=?,worktree_status='merged' WHERE id=?",
          ).run(at, at, "recent/" + (index + 1), task.id);
        }
      } finally {
        manager.close();
      }
    },
  });
  resumed.setDefaultTimeout(16000);
  await resumed
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Work", exact: true })
    .click();
  const coverage = resumed.locator(".work-view-coverage");
  const next = coverage.getByRole("button", { name: "Scan next 3" });
  await next.waitFor();
  assert.match(await coverage.innerText(), /20 of 23 loaded branch sessions/);
  const older = resumed.locator('.work-view-review-link[data-section="exports"]');
  assert.equal(await older.count(), 0);
  assert.match(await resumed.getByRole("button", { name: /^Needs you/ }).innerText(), /0 so far/);
  await resumed.getByRole("button", { name: /^Needs you/ }).click();
  await resumed.getByText("No matches in the scanned work yet.", { exact: false }).waitFor();
  await shot("10-bounded-scan");
  await next.focus();
  await resumed.keyboard.press("Enter");
  await older.waitFor();
  assert.match(await coverage.innerText(), /23 of 23 loaded branch sessions/);
  await resumed.waitForSelector(".work-view-coverage:focus");
  assert.doesNotMatch(
    await resumed.getByRole("button", { name: /^Needs you/ }).innerText(),
    /so far/,
  );
  await shot("11-older-blocker");
  await resumed.evaluate(() => window.dispatchEvent(new Event("focus")));
  await next.waitFor();
  assert.match(await coverage.innerText(), /20 of 23 loaded branch sessions/);
  assert.equal(await older.count(), 1);
  await resumed.keyboard.press(process.platform === "darwin" ? "Meta+Shift+u" : "Control+Shift+u");
  const reopened = resumed.getByRole("dialog", { name: "Review branches" });
  await reopened.waitFor();
  await reopened.getByRole("button", { name: "Close branch review" }).click();
  await reopened.waitFor({ state: "detached" });
  await resumed.waitForSelector('.work-view-review-link[aria-current="true"]:focus');
  await shot("12-known-blocker-after-focus");
  assert.equal(git(ws.path, "remote"), "");
  console.log(
    "PASS 23 sessions, visible incomplete coverage, next 3 discovered the older real decision, priority after refocus and shortcut recovery",
  );
}
