/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-conversation-steering.mjs --sessions=1 --size=1200x820 --theme=warm --shots=output/playwright/triage-steering-warm
 * Both the desktop driver and the held model listen only on 127.0.0.1. No external model.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
async function until(check, label) {
  for (let n = 0; n < 180; n++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Missing " + label);
}
async function heldModel() {
  const requests = [],
    waiting = [];
  let hold = true;
  const reply = (res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        model: "scripted-model",
        id: "local-fixture",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: "Local fixture finished." },
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      }),
    );
  };
  const server = createServer(async (req, res) => {
    if (req.url.endsWith("/models")) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ data: [{ id: "scripted-model" }] }));
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw || "{}"));
    if (hold) waiting.push(res);
    else reply(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    release() {
      hold = false;
      for (const res of waiting.splice(0)) if (!res.destroyed) reply(res);
    },
    async close() {
      this.release();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export default async function ({ page, app, seeded, profile, shot: defaultShot, model }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.workspace.path, path.join(profile, "workspace"));
  assert.equal(seeded.tasks.length, 1);
  page.setDefaultTimeout(10000);
  const mac = process.platform === "darwin";
  const shortcut = mac ? "Meta+Enter" : "Control+Enter";
  const folder = process.argv.find((arg) => arg.startsWith("--shots="))?.slice("--shots=".length);
  assert.ok(folder);
  // Playwright's page capture clips a zoomed desktop window to its smaller CSS pixel size.
  const shot = async (label) => {
    if (label === "01-visible") return defaultShot(label);
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const animation of document.getAnimations())
        if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
    });
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes("/renderer/index.html"),
      );
      if (Math.abs(main.webContents.getZoomFactor() - 1.2) > 0.001) throw new Error("Missing zoom");
      return (await main.webContents.capturePage()).toPNG();
    });
    const file = path.join(folder, label + ".png");
    fs.writeFileSync(file, png);
    console.log("Saved full window", file);
  };
  const inViewport = async (...controls) => {
    for (const control of controls) {
      await control.waitFor();
      const bounds = await control.evaluate((element) => {
        const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
        return {
          top,
          bottom,
          left,
          right,
          width,
          height,
          outerWidth: innerWidth,
          outerHeight: innerHeight,
        };
      });
      assert.ok(
        bounds.width > 0 &&
          bounds.height > 0 &&
          bounds.top >= -1 &&
          bounds.left >= -1 &&
          bounds.right <= bounds.outerWidth + 1 &&
          bounds.bottom <= bounds.outerHeight + 1,
        control.toString() + " outside the window " + JSON.stringify(bounds),
      );
    }
  };
  const api = (method, ...args) =>
    page.evaluate(([method, args]) => window.electronAPI[method](...args), [method, args]);
  const open = (id) =>
    page
      .locator('[data-task-id="' + id + '"] .cli-task-select-btn')
      .first()
      .click();
  const button = (container, name) => container.getByRole("button", { name, exact: true });
  const press = async (locator) => {
    await locator.focus();
    await page.keyboard.press("Enter");
  };
  const main = page.locator(".main-content");
  const input = main.getByRole("textbox", { name: "Message", exact: true });
  const focused = async (locator) =>
    until(
      async () =>
        (await locator.count()) > 0 &&
        (await locator.evaluate((el) => document.activeElement === el)),
      "keyboard focus on " + locator,
    );
  await open(seeded.task.id);
  const latest = page.locator(".chat-message.assistant-message").last();
  const actions = latest.locator(".message-actions").last();
  const tools = button(actions, "More answer actions");
  await tools.waitFor();
  await page.mouse.move(2, 2);
  const checkFit = async () => {
    assert.ok(
      await actions.evaluate((node) => {
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return (
          style.visibility === "visible" &&
          Number(style.opacity) === 1 &&
          node.scrollWidth <= node.clientWidth + 1 &&
          [...node.querySelectorAll("button.message-steering-action")].every((button) => {
            const r = button.getBoundingClientRect();
            return r.left >= rect.left - 1 && r.right <= rect.right + 1 && button.tabIndex >= 0;
          })
        );
      }),
      "routing actions visible and inside the transcript without hover",
    );
  };
  await checkFit();
  await shot("01-visible");
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes("/renderer/index.html"))
      .webContents.setZoomFactor(1.2);
  });
  await page.waitForFunction(() => window.innerWidth < 1100);
  await checkFit();
  await inViewport(button(actions, "Reply"), button(actions, "Fork from this message"), input);
  await input.press("ArrowUp");
  await focused(button(actions, "Reply"));
  await page.keyboard.press("Escape");
  await focused(input);
  await shot("02-larger-text");
  const quoted = main.locator(".composer-quoted-assistant");
  await press(button(actions, "Reply"));
  await quoted.waitFor();
  assert.match(await quoted.innerText(), /draft/i);
  await press(button(main, "Remove quoted message"));
  await press(tools);
  await checkFit();
  await press(button(actions, "Select text"));
  const dialog = page.getByRole("dialog", { name: "Select a passage" });
  await dialog.waitFor();
  const passage = dialog.getByRole("textbox", { name: "Answer text" });
  assert.ok(await passage.evaluate((el) => document.activeElement === el));
  for (let i = 0; i < 9; i++) await page.keyboard.press("Shift+ArrowRight");
  assert.deepEqual(await passage.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, 9]);
  await page.keyboard.press("Shift+ArrowLeft");
  assert.deepEqual(await passage.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, 8]);
  await page.keyboard.press("Shift+ArrowRight");
  assert.deepEqual(await passage.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, 9]);
  await page.waitForFunction(
    () => !!document.querySelector("dialog[open] button:last-child:enabled"),
  );
  await shot("03-select-passage");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.ok(
    await button(dialog, "Reply to selection").evaluate((el) => document.activeElement === el),
  );
  await page.keyboard.press("Enter");
  await quoted.waitFor();
  assert.match(await quoted.innerText(), /Here is a/);
  assert.doesNotMatch(await quoted.innerText(), /draft:/);
  await press(button(main, "Remove quoted message"));
  const popup = page.locator(".selection-reply-popover");
  await latest
    .locator(".chat-bubble-content p")
    .first()
    .evaluate((el) => {
      window.getSelection().selectAllChildren(el);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    });
  await popup.waitFor();
  await page.keyboard.press("Tab");
  assert.ok(
    await button(popup, "Ask in side chat").evaluate((el) => document.activeElement === el),
  );
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await popup.locator("textarea").waitFor();
  await shot("04-selection-reply");
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  await press(button(actions, "Ask aside"));
  const side = page.getByRole("textbox", { name: "Ask a side question" });
  await side.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Ask a side question",
  );
  assert.match(await side.inputValue(), /^> Here is a draft/);
  await shot("05-aside");
  await press(button(page, "Close side conversation"));
  const fork = button(actions, "Fork from this message");
  await input.press("ArrowUp");
  await focused(button(actions, "Reply"));
  // Reply, Copy, Fork: the labelled actions wait behind "…".
  for (let i = 0; i < 2; i++) await page.keyboard.press("Tab");
  await focused(fork);
  // A true keyboard activation plus a second activation in the same IPC round-trip.
  await fork.evaluate((el) => el.addEventListener("click", () => el.click(), { once: true }));
  await page.keyboard.press("Enter");
  const forks = async () =>
    (await api("listTasks", { limit: 30 })).filter(
      (t) => t.branchFromTaskId === seeded.task.id && t.branchLabel === "fork",
    );
  await until(async () => (await forks()).length >= 1, "fork recorded");
  await delay(400);
  const branches = await forks();
  assert.equal(branches.length, 1);
  assert.ok(branches[0].branchFromEventId);
  assert.equal(model.requests.length, 0);
  await focused(input);
  await inViewport(input);
  await shot("06-fork");
  console.log(
    "Steering routes passed. Reply, passage selection, native selection, aside draft, double activation produces one fork. No model calls.",
  );
  const fixture = await heldModel();
  console.log("Held model", fixture.baseUrl);
  try {
    await api("saveLLMSettings", {
      providerType: "openai-compatible",
      modelKey: "scripted-model",
      openaiCompatible: {
        baseUrl: fixture.baseUrl,
        model: "scripted-model",
        apiKey: "held-local-fixture",
      },
    });
    const active = await api("createTask", {
      title: "Draft the agenda",
      prompt: "Reply briefly to the sample agenda.",
      workspaceId: seeded.workspace.id,
      agentConfig: {
        providerType: "openai-compatible",
        modelKey: "scripted-model",
        modelPinned: true,
        executionMode: "chat",
        conversationMode: "chat",
        interactionMode: { mode: "chat" },
      },
    });
    await until(() => fixture.requests.length > 0, "local model has an active turn");
    await open(active.id);
    const source = main.locator(".main-footer button[data-session-source]");
    await input.focus();
    for (let i = 0; i < 6 && !(await source.evaluate((el) => document.activeElement === el)); i++) {
      await page.keyboard.press("Tab");
    }
    await focused(source);
    const identity = main.locator(".main-footer .session-source-detail");
    await inViewport(
      source,
      source.locator(".model-label-text"),
      identity,
      input,
      button(main, "Stop task"),
    );
    assert.match(await identity.innerText(), /Access · \S+/);
    assert.match(await identity.innerText(), /scripted-model|Review A/i);
    assert.match(await source.getAttribute("aria-description"), /Access · \S+/);
    assert.ok(await input.evaluate((el) => el.clientWidth > 180));
    await shot("06a-source-and-access");
    await input.fill("Use the workshop date");
    await main.locator(".running-send-hint").waitFor();
    assert.equal(await main.locator(".input-row .running-send-hint").count(), 0);
    assert.ok(await input.evaluate((el) => el.clientWidth > 180));
    await input.press("ArrowUp");
    await focused(input);
    assert.match(
      await main.locator(".running-send-hint").innerText(),
      /Steer next step.*Queue after run.*New session/,
    );
    await inViewport(input, main.locator(".running-send-hint"), button(main, "Stop task"));
    await shot("07-routing");
    await input.press(shortcut);
    const queue = main.getByRole("region", { name: "Queued messages" });
    await queue.getByText("Use the workshop date", { exact: true }).waitFor();
    const queued = () => api("getQueuedTaskInputs", active.id);
    const [original] = await queued();
    assert.equal(original.waitsForTurn, true);
    assert.equal(await button(queue, "Send now").count(), 0, "ordinary runs stay ineligible");
    const edit = button(queue, "Edit").first();
    await input.press("ArrowUp");
    const editor = queue.getByRole("textbox", { name: "Edit queued message" });
    await focused(editor);
    await editor.fill("Changed text for cancel");
    await editor.press("Escape");
    assert.ok(await edit.evaluate((el) => el === document.activeElement));
    assert.equal((await queued())[0].message, "Use the workshop date");
    await page.keyboard.press("Escape");
    await focused(input);
    await page.keyboard.press("ArrowUp");
    await focused(editor);
    await editor.fill("Use the final date");
    await inViewport(
      editor,
      button(queue, "Cancel edit"),
      button(queue, "Save queued message"),
      input,
    );
    await shot("08-edit");
    await editor.press(shortcut);
    await queue.getByText("Use the final date", { exact: true }).waitFor();
    await focused(edit);
    await page.keyboard.press("ArrowDown");
    await focused(input);
    const [revised] = await queued();
    assert.equal(revised.message, "Use the final date");
    assert.equal(revised.revision, original.revision + 1);
    await until(
      async () =>
        (await main.locator(".user-message-unread").count()) === 0 &&
        (await main.getByText("Use the final date", { exact: true }).count()) === 1,
      "only the live queue presents the pending correction",
    );
    // Simulate a delayed click from another window using the genuine desktop bridge.
    // Never start Claude Code. The revision guard runs before admission to a running agent.
    const sendNow = (item) =>
      api("sendQueuedInputNow", {
        taskId: active.id,
        id: item.id,
        expectedRevision: item.revision,
      });
    await assert.rejects(sendNow(original), /changed in another window/i);
    await assert.rejects(sendNow(revised), /stays in the queue/i);
    assert.deepEqual(await queued(), [revised]);
    console.log(
      "Send now rejected the stale revision and the ineligible current turn. No dispatch.",
    );
    await inViewport(input, button(main, "Stop task"), edit, button(queue, "Delete"));
    await shot("09-queued");
    await press(button(queue, "Delete").first());
    await queue.waitFor({ state: "detached" });
    await focused(input);
    assert.equal((await queued()).length, 0);
    fixture.release();
    await until(
      async () => ["completed", "failed"].includes((await api("getTask", active.id)).status),
      "local turn finished",
    );
    assert.equal((await api("getTask", active.id)).status, "completed");
    assert.ok(!JSON.stringify(fixture.requests).includes("Use the workshop date"));
    assert.ok(!JSON.stringify(fixture.requests).includes("Use the final date"));
    console.log(
      "Queue passed. Alternate send actually queued. Esc preserved original, Cmd/Ctrl+Enter saved, deletion removed the message before the held local model resumed.",
    );
  } finally {
    await fixture.close();
  }
}
