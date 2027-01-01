/** node scripts/qa/drive-desktop.mjs scripts/qa/queue-edit-hold.mjs --sessions=1 --theme=calm --shots=<folder>
 * A waiting message is not sent while its editor is open, also when the run ends meanwhile.
 * Saving sends the new text, canceling the old one, and what was written after it keeps its place.
 */
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const OLD = "Plant the tulips in March";
const NEW = "Plant the tulips in October";
const LATER = "Then list the tools";
const KEPT = "Name one more flower";

async function until(test, label) {
  for (let n = 0; n < 150; n++) {
    if (await test()) return;
    await delay(80);
  }
  throw new Error("Missing: " + label);
}

export default async function ({ page, seeded, model, shot }) {
  page.setDefaultTimeout(8000);
  const api = (method, ...args) =>
    page.evaluate(([name, args]) => window.electronAPI[name](...args), [method, args]);
  let open = () => {};
  const received = [];
  const gate = () => new Promise((resolve) => (open = resolve));
  let wait = gate();
  model.reply = async ({ messages }) => {
    const last = JSON.stringify(messages.filter(({ role }) => role === "user").at(-1)?.content);
    const known = [OLD, NEW, LATER, KEPT].find((text) => last.includes(text));
    if (known) received.push(known);
    else if (last.includes("Plan a small garden")) await wait;
    if (known === LATER) await wait;
    return { role: "assistant", content: "Noted." };
  };
  const { id } = await api("createTask", {
    title: "Garden",
    prompt: "Plan a small garden",
    workspaceId: seeded.workspace.id,
    agentConfig: {
      executionMode: "chat",
      conversationMode: "chat",
      interactionMode: { mode: "chat" },
    },
  });
  await page.locator(`[data-task-id="${id}"] .cli-task-select-btn`).first().click();
  const main = page.locator(".main-content");
  const queue = main.getByRole("region", { name: "Queued messages" });
  const input = main.getByRole("textbox", { name: "Message", exact: true });
  const editor = queue.getByRole("textbox", { name: "Edit queued message" });
  const save = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
  const send = async (text) => {
    await input.fill(text);
    await input.press(save);
    await queue.getByText(text, { exact: true }).waitFor();
  };
  const idle = () =>
    until(async () => {
      const { status } = await api("getTask", id);
      return !["executing", "planning", "queued"].includes(status);
    }, "the run to end");

  await send(OLD);
  await send(LATER);
  await queue.getByRole("button", { name: /Edit/ }).first().click();
  await editor.fill(NEW);
  open();
  await idle();
  await delay(1500);
  await shot("editing-after-the-run");
  assert.deepEqual(received, [], "a message left the queue while it was being edited");
  await queue.getByText(/Not sent while you edit/).waitFor();

  wait = gate();
  await editor.press(save);
  await until(() => received.length === 2, "both messages");
  assert.deepEqual(received, [NEW, LATER], "the new text goes first");

  await send(KEPT);
  await queue.getByRole("button", { name: /Edit/ }).click();
  await editor.fill("Never mind");
  open();
  await idle();
  await delay(800);
  assert.equal(received.length, 2);
  await editor.press("Escape");
  await until(() => received.length === 3, "the message after a canceled edit");
  assert.equal(received[2], KEPT);
  await until(async () => !(await api("getQueuedTaskInputs", id)).length, "an empty queue");
  await shot("sent");
  console.log("ok: held while edited, new text sent once in order, canceling sends the old text");
}
