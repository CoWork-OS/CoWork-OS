/** node scripts/qa/drive-desktop.mjs scripts/qa/drive-queue-native.mjs --sessions=0 --theme=warm --mode=light --size=1200x820 --shots=output/queue-native
 * The first local model request waits until the driver explicitly releases it.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
async function until(test, label) {
  for (let n = 0; n < 200; n++) {
    if (await test()) return;
    await delay(80);
  }
  throw new Error("Missing " + label);
}
const original = "Use the earlier planting date";
const revised = "Use the final planting date";
const steer = "Mention the spring flowers";
const later = "Summarize the garden plan";
async function held() {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const calls = [],
    suggestions = [];
  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/v1/models") return send(200, { data: [{ id: "scripted-model" }] });
    if (req.url !== "/v1/chat/completions") return send(404, { error: "unknown endpoint" });
    let raw = "";
    for await (const part of req) raw += part;
    const { messages, tools = [] } = JSON.parse(raw);
    const names = tools.map((t) => t.function?.name);
    const first = calls.length === 0;
    const inputs = messages.filter((m) => m.role === "user").map((m) => JSON.stringify(m.content));
    const text = (content) =>
      send(200, {
        model: "scripted-model",
        id: "auxiliary",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      });
    if (
      messages.length === 2 &&
      String(messages[0].content).startsWith("Predict one concise next message the USER")
    ) {
      console.log(
        "Separate input suggestion request, not a conversation turn",
        String(messages[0].content).slice(0, 100),
      );
      suggestions.push(inputs);
      return text("Which season works best?");
    }
    if (JSON.stringify(messages).toLowerCase().includes("create an execution plan")) {
      console.log("Planned one local read");
      return text(
        JSON.stringify({
          description: "Read the project note.",
          steps: [
            {
              id: "1",
              description: "Read garden.txt and report the planting date.",
              kind: "primary",
              status: "pending",
            },
          ],
        }),
      );
    }
    // Providers may combine consecutive user inputs in one block. Count repeated
    // phrases too, and use the actual wire order within each block.
    const markers = new RegExp([original, revised, steer, later].join("|"), "g");
    const received = inputs.flatMap((input) => input.match(markers) ?? []);
    const readGarden = messages.some(
      (m) =>
        m.role === "tool" &&
        JSON.stringify(m.content).includes("Garden: plant the silver maple in spring."),
    );
    console.log(
      "Request",
      calls.length + 1,
      "read_file",
      names.includes("read_file"),
      "last roles",
      messages.map((m) => m.role).slice(-6),
      "user context",
      received,
    );
    calls.push({ inputs, received, tools: names, readGarden });
    if (first) await gate;
    const message =
      first && names.includes("read_file")
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "read_agenda",
                type: "function",
                function: { name: "read_file", arguments: JSON.stringify({ path: "garden.txt" }) },
              },
            ],
          }
        : { role: "assistant", content: "Local response number " + calls.length + "." };
    send(200, {
      model: "scripted-model",
      id: "turn-" + calls.length,
      choices: [{ index: 0, finish_reason: message.tool_calls ? "tool_calls" : "stop", message }],
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    calls,
    suggestions,
    release,
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    async close() {
      release();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
export default async function ({ page, profile, seeded, shot, relaunch, model }, withTool = false) {
  assert.equal(seeded.tasks.length, 0);
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.workspace.path, path.join(profile, "workspace"));
  fs.writeFileSync(
    path.join(seeded.workspace.path, "garden.txt"),
    "Garden: plant the silver maple in spring.",
  );
  const fixture = await held();
  console.log("Held fixture", fixture.baseUrl);
  try {
    page.setDefaultTimeout(7500);
    const api = (method, ...args) =>
      page.evaluate(([method, args]) => window.electronAPI[method](...args), [method, args]);
    await api("saveLLMSettings", {
      providerType: "openai-compatible",
      modelKey: "scripted-model",
      openaiCompatible: {
        baseUrl: fixture.baseUrl,
        model: "scripted-model",
        apiKey: "held-local-fixture",
      },
    });
    const mode = withTool
      ? {
          executionMode: "execute",
          executionModeSource: "user",
          interactionMode: { mode: "smart" },
          qualityPasses: 1,
          reviewPolicy: "off",
          shellAccess: false,
          retainMemory: false,
        }
      : { executionMode: "chat", conversationMode: "chat", interactionMode: { mode: "chat" } };
    const { id } = await api("createTask", {
      title: "Review the planting date",
      prompt: "Read garden.txt and briefly explain when to plant the silver maple.",
      workspaceId: seeded.workspace.id,
      agentConfig: {
        providerType: "openai-compatible",
        modelKey: "scripted-model",
        modelPinned: true,
        ...mode,
      },
    });
    const open = () =>
      page
        .locator('[data-task-id="' + id + '"] .cli-task-select-btn')
        .first()
        .click();
    const queued = () => api("getQueuedTaskInputs", id);
    const task = () => api("getTask", id);
    const main = page.locator(".main-content");
    const queue = main.getByRole("region", { name: "Queued messages" });
    const input = main.getByRole("textbox", { name: "Message", exact: true });
    const alternate = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
    await until(() => fixture.calls.length, "active local model request");
    await open();
    const submit = async (text, key) => {
      await input.fill(text);
      await input.press(key);
      await queue.getByText(text, { exact: true }).waitFor();
    };
    await submit(original, alternate);
    const [before] = await queued();
    assert.ok(before.waitsForTurn && before.canSteerNext);
    assert.equal(await queue.getByRole("button", { name: "Send now", exact: true }).count(), 0);
    const deliver = (item, delivery) =>
      api("sendQueuedInputNow", {
        taskId: id,
        id: item.id,
        expectedRevision: item.revision,
        ...(delivery ? { delivery } : {}),
      });
    await input.press("ArrowUp");
    const editor = queue.getByRole("textbox", { name: "Edit queued message" });
    await editor.fill(revised);
    await editor.press(alternate);
    await queue.getByText(revised, { exact: true }).waitFor();
    const [updated] = await queued();
    await assert.rejects(deliver(before, "next_step"), /changed in another window/);
    await assert.rejects(deliver(updated), /stays in the queue/);
    await shot("01-queued-edit");
    await queue.getByRole("button", { name: "Steer next step", exact: true }).press("Enter");
    await queue.getByText("At the next step", { exact: true }).waitFor();
    await assert.rejects(deliver(updated, "next_step"), /cannot|can’t|changed/);
    const [promoted] = await queued();
    assert.equal(promoted.id, before.id);
    assert.equal(promoted.revision, before.revision + 2);
    assert.equal(promoted.steers, true);
    if (withTool) await submit(later, alternate);
    await submit(steer, "Enter");
    if (!withTool) await submit(later, alternate);
    const rows = await queued();
    console.log(
      "Held queue",
      rows.map(({ message, steers, waitsForTurn }) => ({ message, steers, waitsForTurn })),
    );
    assert.deepEqual(
      rows.map((r) => r.message),
      withTool ? [revised, later, steer] : [revised, steer, later],
    );
    assert.ok(
      rows.find((r) => r.message === steer).steers &&
        rows.find((r) => r.message === later).waitsForTurn,
    );
    assert.equal(fixture.calls.length, 1);
    await shot("02-held-order");
    fixture.release();
    await until(
      async () => !(await queued()).length && (await task()).status === "completed",
      "follow-ups completed",
    );
    const receipts = async () => {
      const read = async () =>
        (await api("getTaskEvents", id)).filter(
          (e) =>
            (e.legacyType || e.payload?.legacyType || e.type) === "user_message" &&
            e.payload.deliveryMode === "follow_up" &&
            e.payload.deliveryStatus === "accepted" &&
            e.payload.providerDispatchStatus === "completed",
        );
      await until(async () => (await read()).length >= 3, "three completed provider receipts");
      const rows = await read();
      const all = (await api("getTaskEvents", id)).filter(
        (e) =>
          (e.legacyType || e.payload?.legacyType || e.type) === "user_message" &&
          e.payload.deliveryMode === "follow_up",
      );
      assert.equal(all.length, 3, "one durable user receipt per correction");
      const transcript = page.locator(".main-content .user-message");
      for (const phrase of [revised, steer, later]) {
        await until(
          async () => (await transcript.filter({ hasText: phrase }).count()) === 1,
          "one visible copy of " + phrase,
        );
      }
      assert.equal(await transcript.filter({ hasText: original }).count(), 0);
      // The message that waited for the run stands below that run's answer.
      const shown = await page.locator(".main-content").innerText();
      const answers = shown.lastIndexOf("Local response number", shown.indexOf(later));
      assert.ok(answers > shown.indexOf(steer), "Messages stand where they were read");
      assert.ok(!/(Queued|Started) a follow-up/.test(shown), "No row repeats a message");
      assert.equal(new Set(rows.map((e) => e.payload.messageId)).size, 3);
      console.log(
        "Receipts",
        rows.map((e) => [
          e.payload.message,
          e.payload.deliveryStatus,
          e.payload.providerDispatchStatus,
        ]),
      );
      assert.deepEqual(rows.map((e) => e.payload.message).sort(), [revised, steer, later].sort());
      assert.ok(
        rows.every(
          (e) =>
            e.payload.deliveryStatus === "accepted" &&
            e.payload.providerDispatchStatus === "completed",
        ),
      );
    };
    await receipts();
    await shot("03-completed");
    const count = fixture.calls.length;
    ({ page } = await relaunch());
    await open();
    await receipts();
    assert.deepEqual(await queued(), []);
    await delay(600);
    assert.equal(fixture.calls.length, count);
    assert.equal(model.requests.length, 0);
    assert.ok(!JSON.stringify([fixture.calls, fixture.suggestions]).includes(original));
    // History is present in later requests. Count only the new user input on each.
    if (withTool) {
      assert.ok(fixture.calls[0].tools.includes("read_file"));
      assert.ok(fixture.calls[1].readGarden, "The model received the real garden.txt contents");
      assert.deepEqual(
        fixture.calls.filter((call) => call.received.length > 0).map((call) => call.received),
        [
          [revised, steer],
          [revised, steer, later],
        ],
      );
    } else {
      assert.deepEqual(
        fixture.calls.map((call) => call.received),
        [[], [revised], [revised, steer], [revised, steer, later]],
      );
    }
    await shot("04-restart");
    console.log("PASS native next step and queue order, accepted once per ID, no restart replay.");
  } finally {
    await fixture.close();
  }
}
