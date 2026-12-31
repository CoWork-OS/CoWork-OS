/**
 * Build Electron, React and CLI first.
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-checkout-handoff.mjs --sessions=0 --size=1200x820 --shots=output/playwright/checkout-handoff
 * Both Electron profiles are disposable. All listeners use 127.0.0.1. No Git transport.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { makeCheckoutFixture } from "./checkout-fixture.mjs";

const require = createRequire(import.meta.url);
const { DatabaseManager } = require("../../dist/electron/electron/database/schema.js");
const { TaskStore } = require("../../dist/electron/electron/database/repositories.js");
const {
  WorkSessionContractService,
} = require("../../dist/electron/electron/sessions/WorkSessionContractService.js");

export async function makeCheckoutHandoff(context) {
  const { shot, model, profile } = context;
  const { sessions, page, git, root } = await makeCheckoutFixture({
    ...context,
    relaunch: (options) =>
      context.relaunch({
        whileClosed: async () => {
          await options.whileClosed();
          const manager = new DatabaseManager();
          try {
            const db = manager.getDatabase();
            const { id } = db
              .prepare("SELECT id FROM tasks WHERE worktree_branch = ?")
              .get("review/a");
            const task = new TaskStore(db).findById(id);
            new WorkSessionContractService(db).ensureForTask(task);
            // Drain the fixture task's queued event conversion before closing its temporary DB.
            await new Promise((resolve) => setImmediate(resolve));
          } finally {
            manager.close();
          }
        },
      }),
  });
  const task = sessions[1],
    file = path.join(task.wt, "checkout.txt");
  const base = git(root, "rev-parse", "HEAD");
  const date = git(root, "show", "-s", "--format=%aI", base);
  const local = "checkout-file-review/a\nsecond edit on disk\n";
  git(task.wt, "-c", "commit.gpgsign=false", "commit", "-am", "First edit on branch");
  fs.writeFileSync(file, local);
  fs.writeFileSync(path.join(task.wt, "personal.txt"), "unselected content\n");
  fs.mkdirSync(path.join(task.wt, ".cowork"));
  fs.writeFileSync(path.join(task.wt, ".cowork", "private.txt"), "ignored content\n");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Work", exact: true })
    .click();
  const search = page.getByRole("searchbox", { name: "Search work" });
  await search.fill("review/a");
  const row = page.locator(".work-view-row").filter({ hasText: "review/a" }).first();
  await row.waitFor({ timeout: 8000 });
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await page.locator(".work-view-detail").getByRole("button", { name: "Export handoff" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Include selected code changes", { exact: true }).click();
  const entry = dialog.getByRole("textbox");
  const review = dialog.getByRole("button", { name: "Review changes" });
  await entry.fill("personal.txt");
  await review.click();
  await dialog.getByRole("alert").waitFor();
  assert.match(await dialog.getByRole("alert").innerText(), /tracked/);
  await entry.fill("checkout.txt");
  await review.click();
  const save = dialog.getByRole("button", { name: "Save with selected changes" });
  await save.waitFor();
  await save.scrollIntoViewIfNeeded();
  await shot("01-review-changes");
  assert.match(
    await dialog.locator("pre").innerText(),
    /-checkout-file-main\n\+checkout-file-review\/a\n\+second edit on disk/,
  );
  fs.writeFileSync(file, local + "stale\n");
  await save.click();
  await dialog.getByRole("alert").waitFor();
  assert.match(await dialog.getByRole("alert").innerText(), /source changed/);
  fs.writeFileSync(file, local);
  await review.click();
  await save.click();
  await dialog.getByLabel("Saved checkout changes").waitFor();
  await shot("02-package");
  const packageDir = await dialog.locator(".session-handoff-folder code").innerText();
  assert.equal(
    fs.realpathSync(path.dirname(packageDir)),
    fs.realpathSync(path.join(root, ".cowork", "handoffs")),
  );
  const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, "manifest.json"), "utf8"));
  assert.equal(manifest.checkout.base, base);
  assert.equal(manifest.checkout.head, git(task.wt, "rev-parse", "HEAD"));
  assert.equal(manifest.checkout.branch, "review/a");
  assert.equal(manifest.checkout.files.length, 1);
  assert.deepEqual(fs.readdirSync(packageDir).sort(), [".gitignore", "manifest.json"]);
  assert.doesNotMatch(JSON.stringify(manifest), /ignored content|unselected content|stale/);
  assert.equal(manifest.artifacts.length, 0);
  assert.equal(manifest.checkout.files[0].insert, local);
  assert.equal(model.requests.length, 0);

  const otherGit = (folder, ...args) => {
    assert.ok(fs.realpathSync(folder).startsWith(fs.realpathSync(profile) + path.sep));
    return execFileSync("git", ["-C", folder, "-c", "core.hooksPath=/dev/null", ...args], {
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  };
  // Independently recreate an identical base on host B without cloning, fetching or copying Git state.
  const setupWorkspace = ({ home, workspace }) => {
    const repo = path.join(home, "target-repo");
    fs.mkdirSync(repo);
    otherGit(repo, "init", "-b", "main");
    otherGit(repo, "config", "user.name", "Local checkout fixture");
    otherGit(repo, "config", "user.email", "fixture@example.invalid");
    fs.writeFileSync(path.join(repo, ".gitignore"), ".cowork-worktrees/\n.cowork/\n");
    fs.writeFileSync(path.join(repo, "checkout.txt"), "checkout-file-main\n");
    otherGit(repo, "add", ".gitignore", "checkout.txt");
    otherGit(repo, "commit", "-m", "Initial checkout");
    assert.equal(otherGit(repo, "rev-parse", "HEAD"), base);
    otherGit(repo, "worktree", "add", "-b", "continuation", workspace, base);
  };
  return { manifest, packageDir, root, local, file, base, otherGit, setupWorkspace };
}

export default async function (context) {
  const { driveHandoffDestination } = await import("./drive-session-handoff.mjs");
  const { model } = context;
  const { manifest, packageDir, root, local, file, base, otherGit, setupWorkspace } =
    await makeCheckoutHandoff(context);
  await driveHandoffDestination(
    context,
    { manifest, packageDir },
    {
      setupWorkspace,
      verify: async ({ cli, workspace, target, client, url, until }) => {
        const restored = path.join(workspace, "checkout.txt");
        const preview = await cli("--dry-run");
        assert.equal(preview.review.manifestChecksum, manifest.checksum);
        assert.equal(preview.review.destination.workspaceId, target.id);
        assert.equal(preview.review.checkout.targetBranch, "continuation");
        assert.equal(preview.review.checkout.base, base);
        assert.match(preview.checkoutDiff, /\+second edit on disk/);
        assert.equal(preview.receipt, undefined);
        assert.equal(fs.readFileSync(restored, "utf8"), "checkout-file-main\n");
        const digest = preview.review.reviewDigest;
        const accept = () => cli("--expect-review", digest, "--apply-checkout", "continuation");
        await assert.rejects(cli("--expect-review", digest), /apply-checkout/);
        await assert.rejects(cli("--expect-review", digest, "--apply-checkout", "main"), /branch/);
        otherGit(workspace, "switch", "-c", "other-topic");
        await assert.rejects(accept(), /branch/);
        await assert.rejects(
          cli("--expect-review", digest, "--apply-checkout", "other-topic"),
          /changed|new dry run/,
        );
        otherGit(workspace, "switch", "continuation");
        fs.writeFileSync(restored, "preserve this edit");
        await assert.rejects(accept(), /local changes/);
        assert.equal(fs.readFileSync(restored, "utf8"), "preserve this edit");
        fs.writeFileSync(restored, "checkout-file-main\n");
        assert.equal(model.requests.length, 0);
        const imported = await accept();
        assert.equal(imported.review.verification, "rerun-required");
        assert.equal(imported.originVerified, false);
        assert.equal(imported.receipt.status, "received");
        assert.equal(imported.receipt.reviewDigest, digest);
        assert.equal(imported.receipt.manifestChecksum, manifest.checksum);
        assert.equal(imported.receipt.taskId, imported.session.backingTaskId);
        assert.equal(fs.readFileSync(restored, "utf8"), local);
        assert.equal(fs.readFileSync(file, "utf8"), local);
        assert.equal(
          fs.readFileSync(path.join(root, "checkout.txt"), "utf8"),
          "checkout-file-main\n",
        );
        assert.equal(
          fs.readFileSync(
            path.join(path.dirname(workspace), "target-repo", "checkout.txt"),
            "utf8",
          ),
          "checkout-file-main\n",
        );
        assert.equal(fs.existsSync(path.join(workspace, "personal.txt")), false);
        assert.equal(otherGit(workspace, "rev-parse", "HEAD"), base);
        assert.equal(otherGit(workspace, "status", "--short"), "M checkout.txt");
        const { events } = await client.request("managedSession.events.list", {
          sessionId: imported.session.id,
        });
        const audit = events.find((event) => event.type === "handoff.imported")?.payload;
        assert.equal(audit?.receipt?.reviewDigest, digest);
        assert.equal(audit.review.checkout.targetBranch, "continuation");
        assert.doesNotMatch(JSON.stringify(audit), /second edit on disk/);
        await until(
          () =>
            model.requests.some((request) =>
              JSON.stringify(request.messages).includes("Rerun the relevant checks here"),
            ),
          "destination verification prompt",
        );
        assert.doesNotMatch(JSON.stringify(model.requests), /second edit on disk/);
        const { task: resumed } = await client.request("task.get", {
          taskId: imported.receipt.taskId,
        });
        assert.equal(resumed.workspaceId, target.id);
        assert.equal(resumed.agentConfig.worktreeMode, "local");
        assert.ok(!resumed.worktreePath);
        await assert.rejects(accept(), /already received/);
        assert.equal(fs.readFileSync(restored, "utf8"), local);
        console.log(
          "Checkout handoff passed at " +
            url +
            ". Two independent repositories, explicit selection, stale source and destination refusal, exact branch and digest, one durable receipt, retained originals and fresh verification.",
        );
      },
    },
  );
}
