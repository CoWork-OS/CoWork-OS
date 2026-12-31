/**
 * Build Electron and React first. No command-line import or live devices.
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-receive-handoff.mjs --sessions=0 --size=1200x820 --shots=output/playwright/receive
 *
 * Two disposable profiles, independent Git repositories and a scripted model on 127.0.0.1.
 * Only the answers to this particular native confirmation are automated in the test profile.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makeCheckoutHandoff } from "./drive-checkout-handoff.mjs";

async function until(check, label) {
  for (let turn = 0; turn < 150; turn++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out waiting for " + label);
}

export default async function (context) {
  const { model, profile, relaunch, shot } = context;
  assert.equal(new URL(model.baseUrl).hostname, "127.0.0.1");
  const source = await makeCheckoutHandoff(context);
  const { manifest, packageDir, root, local, file, base, otherGit, setupWorkspace } = source;
  const marker = "I inspected checkout.txt on the continuation branch.";
  let requested = false;
  let observed = false;
  model.reply = ({ messages, tools }) => {
    if (!requested && tools.includes("read_file")) {
      requested = true;
      assert.doesNotMatch(JSON.stringify(messages), /second edit on disk/);
      return {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "inspect_selected_file",
            type: "function",
            function: { name: "read_file", arguments: JSON.stringify({ path: "checkout.txt" }) },
          },
        ],
      };
    }
    if (
      messages.some(
        (message) =>
          message.role === "tool" && String(message.content).includes("second edit on disk"),
      )
    )
      observed = true;
    return observed
      ? marker + " Both edits are present. No tests were run."
      : "Inspect the selected checkout file before reporting the result. No edits are needed.";
  };
  const home = path.join(profile, "qa-standby");
  let { page, app } = await relaunch({ standby: true });
  const target = (await page.evaluate(() => window.electronAPI.listWorkspaces())).find(
    (workspace) => workspace.name === "Sample project",
  );
  assert(target && target.id !== manifest.source.workspaceId);
  const workspace = target.path;
  assert.equal(fs.realpathSync(workspace), fs.realpathSync(path.join(home, "workspace")));
  const restored = path.join(workspace, "checkout.txt");
  const destination = path.join(workspace, ".cowork", "handoffs", manifest.packageId);
  // Only move the newly generated empty project for this test profile while the app is closed.
  ({ page, app } = await relaunch({
    standby: true,
    whileClosed: () => {
      const saved = path.join(home, "seeded-project");
      fs.renameSync(workspace, saved);
      setupWorkspace({ home, workspace });
      for (const name of fs.readdirSync(saved)) {
        assert(!fs.existsSync(path.join(workspace, name)));
        fs.renameSync(path.join(saved, name), path.join(workspace, name));
      }
    },
  }));
  const { agentId, environmentId } = await page.evaluate(async (workspaceId) => {
    const { agent } = await window.electronAPI.createManagedAgent({
      name: "Fixture reader",
      systemPrompt: "Inspect checkout.txt with read_file. Report the result and do not edit files.",
      executionMode: "solo",
      runtimeDefaults: { webSearchMode: "disabled", maxTurns: 6 },
    });
    const environment = await window.electronAPI.createManagedEnvironment({
      name: "Second desktop",
      config: { workspaceId, enableShell: false, enableBrowser: false, enableComputerUse: false },
    });
    return { agentId: agent.id, environmentId: environment.id };
  }, target.id);

  await app.evaluate(({ dialog }) => {
    const real = dialog.showMessageBox;
    globalThis.receiveFixture = [];
    dialog.showMessageBox = async (...args) => {
      const options = args.at(-1);
      if (options?.message !== "Receive this handoff and start a local session?")
        return real(...args);
      globalThis.receiveFixture.push(options);
      return { response: globalThis.receiveFixture.length === 1 ? 0 : 1 };
    };
  });

  async function choose() {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name: "Work", exact: true })
      .click();
    const open = page.getByRole("button", { name: "Receive handoff", exact: true });
    await open.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Destination environment").selectOption(environmentId);
    await dialog.getByLabel("Agent on this computer").selectOption(agentId);
    const folder = await dialog.locator(".handoff-inbox-path").innerText();
    assert.equal(folder, path.join(fs.realpathSync.native(workspace), ".cowork", "handoffs"));
    return dialog;
  }
  const button = (dialog, name) => dialog.getByRole("button", { name, exact: true });
  const d = await choose();
  assert.match(await d.innerText(), /0 found/);
  await shot("03-desktop-inbox");
  fs.cpSync(packageDir, destination, { recursive: true, errorOnExist: true, force: false });
  await button(d, "Refresh packages").click();
  await d.getByRole("combobox", { name: /^Package/ }).selectOption(manifest.packageId);

  async function preview() {
    await button(d, "Review package").click();
    const changes = d.getByLabel("Changes on destination");
    await changes.waitFor({ timeout: 8000 });
    assert.match(await changes.innerText(), /\+second edit on disk/);
    assert.equal(await d.locator(".handoff-manifest-checksum").innerText(), manifest.checksum);
    assert.match(await d.innerText(), /review\/a → continuation/);
    assert.ok(await button(d, "Receive and start").isDisabled());
    assert.ok(await d.evaluate((node) => node.scrollWidth <= node.clientWidth));
  }
  async function approve() {
    await d.getByRole("checkbox").focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.ok(
      await button(d, "Receive and start").evaluate((node) => document.activeElement === node),
    );
    await page.keyboard.press("Enter");
  }
  await preview();
  await shot("04-destination-diff");
  await approve();
  await d.getByText("Canceled. Nothing was imported.").waitFor();
  assert.equal(fs.readFileSync(restored, "utf8"), "checkout-file-main\n");
  assert.equal(model.requests.length, 0);

  await preview();
  otherGit(workspace, "switch", "-c", "wrong-branch");
  await approve();
  await d.getByRole("alert").waitFor();
  assert.match(await d.getByRole("alert").innerText(), /branch/i);
  assert.equal(fs.readFileSync(restored, "utf8"), "checkout-file-main\n");
  assert.equal(model.requests.length, 0);
  await shot("05-stale-branch");
  otherGit(workspace, "switch", "continuation");
  await preview();
  await d.getByRole("checkbox").scrollIntoViewIfNeeded();
  await shot("06-scope");
  await approve();
  await d.getByText("Received on this computer", { exact: true }).waitFor({ timeout: 10000 });
  const confirmations = await app.evaluate(() => globalThis.receiveFixture);
  assert.equal(confirmations.length, 3);
  assert(
    confirmations.every(
      (options) =>
        options.defaultId === 0 &&
        options.cancelId === 0 &&
        options.detail.includes("continuation") &&
        options.detail.includes(manifest.checksum),
    ),
  );
  assert.equal(fs.readFileSync(restored, "utf8"), local);
  assert.equal(fs.readFileSync(file, "utf8"), local);
  assert.equal(fs.readFileSync(path.join(root, "checkout.txt"), "utf8"), "checkout-file-main\n");
  assert.equal(
    fs.readFileSync(path.join(home, "target-repo", "checkout.txt"), "utf8"),
    "checkout-file-main\n",
  );
  assert.equal(fs.existsSync(path.join(workspace, "personal.txt")), false);
  assert.equal(otherGit(workspace, "rev-parse", "HEAD"), base);
  assert.equal(otherGit(workspace, "status", "--short"), "M checkout.txt");
  const sessions = () =>
    page.evaluate(
      (workspaceId) => window.electronAPI.listManagedSessions({ workspaceId }),
      target.id,
    );
  const resumed = await sessions();
  assert.equal(resumed.length, 1);
  const events = await page.evaluate(
    (sessionId) => window.electronAPI.listManagedSessionEvents(sessionId),
    resumed[0].id,
  );
  const audit = events.filter((event) => event.type === "handoff.imported");
  assert.equal(audit.length, 1);
  const { receipt, review } = audit[0].payload;
  assert.equal(receipt.reviewDigest, review.reviewDigest);
  assert.equal(receipt.manifestChecksum, manifest.checksum);
  assert.equal(receipt.taskId, resumed[0].backingTaskId);
  assert.equal(review.checkout.targetBranch, "continuation");
  assert.equal(review.verification, "rerun-required");
  assert.doesNotMatch(JSON.stringify(audit), /second edit on disk/);
  await d.getByText("Package and review details", { exact: true }).click();
  assert((await d.innerText()).includes(receipt.reviewDigest));
  await shot("07-receipt");
  await until(
    () =>
      model.requests.some((request) =>
        JSON.stringify(request.messages).includes("Rerun the relevant checks here"),
      ),
    "new verification prompt",
  );
  const getTask = () => page.evaluate((id) => window.electronAPI.getTask(id), receipt.taskId);
  try {
    await until(async () => {
      const current = await getTask();
      if (current.status === "failed") throw new Error(current.error || "Destination task failed");
      return current.status === "completed";
    }, "destination task completion");
    assert.ok(
      observed,
      "The destination model did not inspect the selected edits through read_file.",
    );
  } catch (error) {
    const trace = await page.evaluate(
      async (id) =>
        (await window.electronAPI.getTaskEvents(id)).slice(-15).map((event) => ({
          time: event.timestamp,
          type: event.type,
          message: String(
            event.payload?.error || event.payload?.message || event.payload?.reason || "",
          ).slice(0, 200),
        })),
      receipt.taskId,
    );
    console.log(new Date().toISOString(), "Destination status", (await getTask()).status, {
      requested,
      observed,
      requests: model.requests.length,
      trace,
    });
    throw error;
  }
  const task = await getTask();
  assert.equal(task.agentConfig.worktreeMode, "local");
  assert.equal(task.workspaceId, target.id);
  assert(!task.worktreePath);
  const before = model.requests.length;
  ({ page, app } = await relaunch({ standby: true }));
  const again = await choose();
  await button(again, "Review package").click();
  await again.getByText("Already received here", { exact: true }).waitFor();
  assert.equal(await button(again, "Receive and start").count(), 0);
  await shot("08-recovered-receipt");
  await button(again, "Close").click();
  fs.renameSync(destination, path.join(home, "removed-package"));
  const recent = await choose();
  await recent.getByText(/Recent receipts in this workspace/).click();
  await recent.getByRole("button").filter({ hasText: manifest.packageId }).click();
  await recent.getByText("Already received here", { exact: true }).waitFor();
  assert.equal(await recent.locator(".handoff-manifest-checksum").innerText(), manifest.checksum);
  await shot("09-archived-package");
  assert.equal((await sessions()).length, 1);
  assert.equal(model.requests.length, before);
  assert.equal(fs.readFileSync(restored, "utf8"), local);
  await button(recent, "Open session").click();
  await recent.waitFor({ state: "hidden" });
  await page.getByText(marker, { exact: false }).first().waitFor();
  const opening = page.locator(".handoff-opening");
  await opening.waitFor();
  assert.match(await opening.innerText(), /review\/a → continuation/);
  assert.match(await opening.innerText(), /Source unverified/);
  assert.doesNotMatch(await opening.innerText(), /BEGIN HANDOFF PACKAGE/);
  await shot("10-resumed-task");
  await opening.getByRole("button", { name: "View receipt and original message" }).click();
  const details = page.getByRole("dialog", { name: "Handoff details" });
  assert.equal(await details.locator(".handoff-manifest-checksum").innerText(), manifest.checksum);
  await details.getByText("Original message", { exact: true }).click();
  assert.match(await details.locator("pre").innerText(), /BEGIN HANDOFF PACKAGE/);
  await details.locator("pre").scrollIntoViewIfNeeded();
  await shot("11-original-context");
  await page.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  console.log(
    new Date().toISOString(),
    "Desktop receive passed. Two profiles, linked checkout, explicit scope, cancel, stale branch, fresh approval, one receipt and session after restart, both originals intact. Model on",
    model.baseUrl,
  );
}
