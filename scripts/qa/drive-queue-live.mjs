/** node scripts/qa/drive-desktop.mjs scripts/qa/drive-queue-live.mjs --sessions=0 --theme=warm --mode=light --size=1200x820 --shots=output/queue-live
 * Admitted Claude Code runner, artificial pipe peer only. No account, external model or tool.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
async function until(test, label) {
  for (let n = 0; n < 150; n++) {
    if (await test()) return;
    await delay(80);
  }
  throw new Error("Missing " + label);
}
export default async function ({ profile, relaunch, seeded, model, shot }) {
  assert.equal(seeded.tasks.length, 0);
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  assert.equal(home, process.env.HOME);
  assert.equal(new URL(model.baseUrl).hostname, "127.0.0.1");
  const bin = path.join(home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(
    new URL("./fixtures/installed-agent.mjs", import.meta.url),
    path.join(bin, "fixture.mjs"),
  );
  fs.chmodSync(path.join(bin, "fixture.mjs"), 0o700);
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  for (const name of ["codex", "claude"]) fs.symlinkSync("fixture.mjs", path.join(bin, name));
  const history = () => fs.readFileSync(path.join(home, "installed-events.txt"), "utf8");
  const marker = (name) => fs.writeFileSync(path.join(home, name), "yes");
  marker("queue-check");
  const old = process.env.PATH;
  try {
    process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
    let { page } = await relaunch();
    const api = (method, ...args) =>
      page.evaluate(([method, args]) => window.electronAPI[method](...args), [method, args]);
    page.setDefaultTimeout(12000);
    await api("saveAppearanceSettings", { onboardingCompleted: false });
    await page.reload();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Use Claude Code").waitFor();
    assert.match(history(), /checked claude/);
    await button("Use Claude Code").press("Enter");
    assert.equal(await button("Turn on").isDisabled(), true);
    await page.getByRole("checkbox", { name: /I have read/ }).check();
    await button("Turn on").press("Enter");
    await page.getByText(/Claude Code · Ask for approval/).waitFor();
    await page
      .getByRole("textbox", { name: "Your first task" })
      .fill("Give one fact about a silver maple");
    await button("Start task").press("Enter");
    await until(() => history().includes("waiting for corrections"), "synthetic admitted runner");
    const [{ id }] = await api("listTasks");
    const task = () => api("getTask", id);
    assert.equal((await task()).agentConfig.externalRuntime.agent, "claude");
    const queued = () => api("getQueuedTaskInputs", id);
    const sendNow = (item) =>
      api("sendQueuedInputNow", { taskId: id, id: item.id, expectedRevision: item.revision });
    const input = page
      .locator(".main-content")
      .getByRole("textbox", { name: "Message", exact: true });
    const queue = page.getByRole("region", { name: "Queued messages" });
    const alternate = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
    await input.fill("Use the earlier planting date");
    await input.press(alternate);
    const send = queue.getByRole("button", { name: "Send now", exact: true });
    await send.waitFor();
    const [original] = await queued();
    assert.ok(original.canSendNow && original.waitsForTurn);
    await input.press("ArrowUp");
    const editor = queue.getByRole("textbox", { name: "Edit queued message" });
    await editor.fill("Use the final planting date");
    await editor.press(alternate);
    await queue.getByText("Use the final planting date", { exact: true }).waitFor();
    const [updated] = await queued();
    await assert.rejects(sendNow(original), /changed in another window/);
    assert.equal(updated.revision, 1);
    assert.equal(updated.message, "Use the final planting date");
    await shot("01-edited-waiting");
    await input.fill("Mention the spring flowers");
    await input.press("Enter");
    await until(
      () => history().includes("received Mention the spring flowers"),
      "steer on the running pipe",
    );
    assert.doesNotMatch(history(), /received Use/);
    await until(
      async () => (await queued()).some((item) => item.sending),
      "steer waiting for read",
    );
    await shot("02-steer-awaiting-read");
    marker("ack-0");
    await until(async () => (await queued()).length === 1, "first acknowledgement");
    await send.press("Enter");
    await until(
      () => history().includes("received Use the final planting date"),
      "updated queued correction reached pipe",
    );
    assert.equal((await queued())[0].sending, true);
    await sendNow(updated);
    await queue.getByText("Sent, read after this step", { exact: true }).waitFor();
    await shot("03-sent-awaiting-read");
    marker("ack-1");
    await until(async () => !(await queued()).length, "second acknowledgement");
    await until(async () => (await task()).status === "completed", "admitted turn completed");
    await queue.waitFor({ state: "detached" });
    await shot("04-read");
    const events = () => api("getTaskEvents", id);
    const receipts = async () => {
      const all = (await events()).filter(
        (e) => e.payload?.deliveryMode === "follow_up" && e.payload?.message,
      );
      const kind = (e) => e.legacyType || e.payload?.legacyType || e.type;
      const rows = all.filter((e) => kind(e) === "user_message");
      assert.equal(all.filter((e) => kind(e) === "agent_follow_up_scheduled").length, 2);
      console.log(
        "Receipts",
        rows.map((e) => [
          e.payload.message,
          e.payload.deliveryStatus,
          e.payload.providerDispatchStatus,
        ]),
      );
      assert.deepEqual(rows.map((e) => e.payload.message).sort(), [
        "Mention the spring flowers",
        "Use the final planting date",
      ]);
      assert.ok(
        rows.every(
          (e) =>
            e.payload.deliveryStatus === "accepted" &&
            e.payload.providerDispatchStatus === "completed",
        ),
      );
      for (const phrase of ["Mention the spring flowers", "Use the final planting date"]) {
        const messages = page.locator(".main-content .user-message").filter({ hasText: phrase });
        await until(async () => (await messages.count()) === 1, "one visible copy of " + phrase);
      }
      assert.equal(
        await page
          .locator(".main-content .user-message")
          .filter({ hasText: "Use the earlier planting date" })
          .count(),
        0,
      );
    };
    await receipts();
    // Restore the driver's Home setting after temporarily reopening onboarding above.
    await api("saveAppearanceSettings", { onboardingCompleted: true, disclaimerAccepted: true });
    await button("New session").first().click();
    await page.locator(".main-body textarea, .main-body [contenteditable=true]").first().waitFor();
    console.log("Back on Home before restart");
    ({ page } = await relaunch());
    await page
      .locator('[data-task-id="' + id + '"] .cli-task-select-btn')
      .first()
      .click();
    await page
      .getByText(/A silver maple grows quickly/)
      .first()
      .waitFor();
    await receipts();
    assert.deepEqual(await queued(), []);
    await assert.rejects(sendNow(updated), /not running|already started|no longer waiting/);
    await delay(600);
    assert.deepEqual(
      history()
        .split("\n")
        .filter((x) => x.startsWith("received") || x.startsWith("ack")),
      [
        "received approved turn",
        "received Mention the spring flowers",
        "ack 0",
        "received Use the final planting date",
        "ack 1",
      ],
    );
    assert.doesNotMatch(history(), /unexpected correction|unsupported command/);
    await shot("05-after-restart");
    assert.ok(
      !model.requests.some(
        (r) => r.tools?.length && JSON.stringify(r.messages).includes("silver maple"),
      ),
    );
    console.log(
      "PASS admitted synthetic peer received only the automatic steer then the edited Send now once each, including a duplicate bridge click, persisted reads and no restart replay.",
    );
  } finally {
    process.env.PATH = old;
    if (fs.existsSync(path.join(home, "installed-events.txt")))
      console.log("Synthetic events", history());
  }
}
