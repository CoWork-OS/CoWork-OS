/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-work-triage.mjs --sessions=0 --theme=warm --shots=output/playwright/triage-warm
 * Also run with --theme=calm and --size=1200x820. These task rows, branches, agents,
 * output records and verification events are local database fixtures. No agents run.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { WorkSessionContractService } = req(
  "./dist/electron/electron/sessions/WorkSessionContractService.js",
);
const { TaskStore, TaskEventRepository, WorkspaceStore, InputRequestStore, ArtifactStore } = req(
  "./dist/electron/electron/database/repositories.js",
);

export default async function ({ relaunch, seeded, profile, shot, model, checkNavigation }) {
  const workspace = seeded.workspace;
  assert.equal(workspace.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.tasks.length, 0);
  const title = "Keep one row per order";
  const report = "order,amount\nA,123\nB,234\n";
  const reportPath = path.join(workspace.path, "reports", "orders.csv");
  const checksum = createHash("sha256").update(report).digest("hex");
  const question = "Which date should the release note show?";
  let waitingId;
  let outputTaskId;
  let otherTaskId;
  const { page, app } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const db = manager.getDatabase();
        const tasks = new TaskStore(db);
        const events = new TaskEventRepository(db);
        const now = Date.now();
        const notes = path.join(profile, "notes");
        fs.mkdirSync(notes);
        const project = new WorkspaceStore(db).create("Release notes", notes, {
          read: true,
          write: true,
          delete: false,
          shell: false,
          network: false,
        });
        const waiting = tasks.create({
          workspaceId: project.id,
          title: "Prepare customer note",
          prompt: "Write an update about the export.",
          status: "executing",
          source: "local",
        });
        waitingId = waiting.id;
        const request = new InputRequestStore(db).create({
          taskId: waiting.id,
          requestedAt: now - 600000,
          questions: [
            {
              id: "date",
              header: "Date",
              question,
              options: [{ label: "Today" }, { label: "Tomorrow" }],
            },
          ],
        });
        events.create({
          taskId: waiting.id,
          type: "input_request_created",
          timestamp: now - 600000,
          payload: { requestId: request.id, questions: request.questions },
        });
        assert.ok(
          tasks.transition(waiting, { status: "paused", terminalStatus: "needs_user_action" }),
        );
        db.prepare("UPDATE tasks SET updated_at=?,created_at=? WHERE id=?").run(
          now - 600000,
          now - 700000,
          waiting.id,
        );

        for (const [index, branch] of [
          "review/set",
          "review/filter",
          "experiment/map",
          "experiment/reduce",
        ].entries()) {
          const compare = index > 1;
          const t = now - (index + 1) * 60000;
          const task = tasks.create({
            workspaceId: workspace.id,
            title: compare ? "Compare two order exports" : title,
            prompt: "Preserve the order of the first matching ID.",
            status: "executing",
            source: "local",
            agentConfig: {
              ...(compare ? { compareGroupId: "orders", compareVariant: index - 1 } : {}),
              externalRuntime: {
                kind: "acpx",
                agent: index % 2 === 0 ? "codex" : "claude",
                sessionMode: "persistent",
                outputMode: "json",
                permissionMode: "approve-reads",
              },
            },
          });
          const failed = branch === "experiment/reduce";
          const summary = failed
            ? "The check found a duplicate order."
            : "Preserved input order and removed duplicates.";
          if (branch === "review/set") otherTaskId = task.id;
          if (branch === "review/filter") {
            outputTaskId = task.id;
            const contracts = new WorkSessionContractService(db);
            const { session } = contracts.ensureForTask(task);
            fs.mkdirSync(path.dirname(reportPath), { recursive: true });
            fs.writeFileSync(reportPath, report);
            if (checkNavigation) {
              // Library indexes task outputs. Managed handoffs use the linked session revision.
              new ArtifactStore(db).create({
                taskId: task.id,
                path: reportPath,
                mimeType: "text/csv",
                sha256: checksum,
                size: Buffer.byteLength(report),
                createdAt: t + 3,
              });
            }
            contracts.getRepository().createArtifactRevision({
              sessionId: session.id,
              taskId: task.id,
              path: reportPath,
              mimeType: "text/csv",
              sha256: checksum,
              size: Buffer.byteLength(report),
              idempotencyKey: "fixture:orders",
            });
          }
          const fixture = failed
            ? [
                ["step_completed", { message: "Collected duplicate IDs" }],
                ["verification_failed", { message: summary }],
                ["task_failed", { error: summary }],
              ]
            : [
                ["step_completed", { message: "Collected duplicate IDs" }],
                ["file_created", { path: "reports/orders.csv" }],
                ["file_modified", { path: "reports/orders.csv" }],
                ["verification_passed", { message: "Checked the fixture" }],
                ["task_completed", { resultSummary: summary }],
              ];
          fixture.forEach(([type, payload], i) =>
            events.create({
              taskId: task.id,
              type,
              seq: i + 1,
              timestamp: t + i,
              payload: { taskRunId: task.runId, ...payload },
            }),
          );
          assert.ok(
            tasks.transition(task, {
              status: failed ? "failed" : "completed",
              terminalStatus: failed ? "failed" : "ok",
              ...(failed ? { error: "The reduce step ran out of memory." } : {}),
              completedAt: t + 4,
              resultSummary: summary,
            }),
          );
          db.prepare(
            "UPDATE tasks SET updated_at=?,created_at=?,worktree_branch=?,worktree_status='active' WHERE id=?",
          ).run(t + 4, t, branch, task.id);
        }
      } finally {
        manager.close();
      }
    },
  });
  page.setDefaultTimeout(10000);
  const rail = page.getByRole("navigation", { name: "Main" });
  const visit = async (label) => rail.getByRole("button", { name: label, exact: true }).click();
  const menu = async (label) => {
    await visit("More");
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };
  const rows = page.locator(".work-view-row");
  const detail = page.locator(".work-view-detail");
  const selectRow = async (row) => {
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  };
  const layout = async () => {
    const size = await page.locator("main.calm-view").evaluate((el) => ({
      height: el.clientHeight,
      width: el.clientWidth,
      overflow: el.scrollWidth - el.clientWidth,
      scroll: getComputedStyle(el).overflowY,
      token: getComputedStyle(el).getPropertyValue("--calm-text").trim(),
    }));
    assert.ok(
      size.height > 100 &&
        size.width > 300 &&
        size.overflow <= 2 &&
        size.scroll === "auto" &&
        size.token,
      JSON.stringify(size),
    );
  };
  await visit("Work");
  await rows.filter({ hasText: question }).first().waitFor();
  assert.equal(await rows.count(), 4);
  assert.equal(await rows.filter({ hasText: title }).count(), 2);
  assert.match(await rows.first().innerText(), /Prepare customer note/);
  const pending = rows.filter({ hasText: question });
  await selectRow(pending);
  const snooze = detail.getByRole("button", { name: "Snooze 20 min" });
  await snooze.waitFor();
  await layout();
  await shot("01-work");
  await snooze.click();
  await detail.getByRole("button", { name: "Bring back now" }).waitFor();
  assert.ok(!(await rows.first().innerText()).includes("Prepare customer note"));
  await shot("02-later");
  await detail.getByRole("button", { name: "Bring back now" }).click();
  await snooze.waitFor();

  const search = page.getByRole("searchbox", { name: "Search work" });
  await search.fill("review/filter");
  await selectRow(rows.filter({ hasText: "review/filter" }));
  assert.equal(await rows.count(), 1);
  assert.match(await detail.innerText(), /Claude Code/);
  await detail.getByText("Verification passed", { exact: true }).first().waitFor();
  await detail.locator("summary").click();
  await detail.getByText("orders.csv", { exact: true }).waitFor();
  assert.equal(await detail.locator(".work-view-outputs li").count(), 1);
  assert.equal(await detail.locator(".work-view-result").count(), 1);
  assert.ok((await detail.locator(".work-view-history ol li").count()) >= 2);
  await shot("03-history");
  const primary = detail.locator(".work-view-actions .primary");
  await search.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForSelector(".work-view-row:focus");
  await page.keyboard.press("ArrowRight");
  await page.waitForSelector(".work-view-actions .primary:focus");
  await page.keyboard.press("ArrowLeft");
  await page.waitForSelector(".work-view-row:focus");
  await page.keyboard.press("ArrowRight");
  await page.waitForSelector(".work-view-actions .primary:focus");
  await page.keyboard.press("Enter");
  await primary.waitFor({ state: "detached" });
  await page.locator(".task-item-selected").first().waitFor();
  await rail.getByRole("button", { name: "Work", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".work-view-actions .primary:focus");
  assert.equal(await search.inputValue(), "review/filter");
  await detail.locator(".work-view-history[open]").waitFor();
  assert.match(await rows.locator("..").innerText(), /review\/filter/);
  await shot("03b-return");
  if (checkNavigation) {
    await checkNavigation({ app, page, visit, shot, outputTaskId, otherTaskId });
    assert.equal(model.requests.length, 0);
    return;
  }
  const exportButton = detail.getByRole("button", { name: "Export handoff" });
  await exportButton.focus();
  await page.keyboard.press("Enter");
  const exported = page.getByRole("dialog");
  await exported.waitFor();
  assert.match(await exported.innerText(), /Review handoff package/);
  const packageDir = await exported.locator(".session-handoff-folder code").innerText();
  assert.equal(
    fs.realpathSync(path.dirname(packageDir)),
    fs.realpathSync(path.join(workspace.path, ".cowork", "handoffs")),
  );
  const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, "manifest.json"), "utf8"));
  assert.equal(manifest.artifacts.length, 1);
  assert.equal(manifest.artifacts[0].sha256, checksum);
  assert.equal(
    fs.readFileSync(path.join(packageDir, "artifacts/reports/orders.csv"), "utf8"),
    report,
  );
  assert.equal(fs.readFileSync(reportPath, "utf8"), report);
  await exported.locator("summary").filter({ hasText: "artifacts/reports/orders.csv" }).click();
  assert.ok((await exported.innerText()).includes(checksum));
  assert.ok((await exported.innerText()).includes("--dry-run"));
  assert.ok(await exported.evaluate((node) => node.scrollWidth <= node.clientWidth));
  await shot("03c-handoff");
  await page.keyboard.press("Escape");
  await exported.waitFor({ state: "detached" });
  assert.ok(await exportButton.evaluate((node) => node === document.activeElement));

  await search.fill("");
  await selectRow(rows.filter({ hasText: "2 variants" }));
  assert.equal(await detail.locator(".work-view-run-list button").count(), 2);
  assert.match(await detail.innerText(), /experiment\/map/);
  assert.match(await detail.innerText(), /experiment\/reduce/);
  await shot("04-variants");
  const result = page.getByRole("combobox", { name: "Result", exact: true });
  await result.selectOption("failed");
  assert.equal(await rows.count(), 1);
  assert.match(await rows.innerText(), /experiment\/reduce/);
  await selectRow(rows);
  assert.match(await detail.innerText(), /What went wrong\s+The reduce step ran out of memory\./i);
  await result.selectOption("done");
  assert.match(await rows.filter({ hasText: "2 variants" }).innerText(), /experiment\/map/);
  await result.selectOption("all");
  await search.blur();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+U" : "Control+Shift+U");
  await page
    .locator('[data-task-id="' + waitingId + '"].task-item-selected')
    .first()
    .waitFor();
  await shot("05-next");
  await visit("Library");
  await page.locator(".calm-library-card").waitFor();
  await layout();
  await shot("06-library");
  await visit("Build");
  await page.locator(".calm-build-composer").waitFor();
  await layout();
  await shot("07-build");
  await menu("Project plan");
  await page.locator(".project-panel").waitFor();
  await layout();
  await shot("08-project");
  assert.equal(model.requests.length, 0);
  console.log(
    "Desktop triage passed. Four work rows, one request, two independent same-title branches and one comparison. No agent calls.",
  );
  return { packageDir, reportPath, report, manifest };
}
