/** node scripts/qa/drive-desktop.mjs scripts/qa/show-sent-message.mjs --sessions=1 --theme=calm --shots=<folder>
 * Sending from far up in a long session goes to the message and follows its answer. A message that
 * waits for the running turn leaves the reader where they are, and so does scrolling up afterwards.
 */
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const SENT = "Which of these was planted first?";
const ANSWER = "The apple tree was planted first.";
const RUNNING = "List every tool in the shed";
const WAITING = "Then sort them by age";
const LONG = Array.from(
  { length: 30 },
  (_, n) => `${n + 1}. Bed ${n + 1} holds a mix of perennials that were planted in different years.`,
).join("\n\n");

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
  model.reply = async ({ messages }) => {
    const last = JSON.stringify(messages.filter(({ role }) => role === "user").at(-1)?.content);
    if (last.includes(SENT)) return { role: "assistant", content: ANSWER };
    if (last.includes(RUNNING)) await new Promise((resolve) => (open = resolve));
    return { role: "assistant", content: LONG };
  };
  const { id } = await api("createTask", {
    title: "Garden",
    prompt: "Describe the garden",
    workspaceId: seeded.workspace.id,
    agentConfig: {
      executionMode: "chat",
      conversationMode: "chat",
      interactionMode: { mode: "chat" },
    },
  });
  await page.locator(`[data-task-id="${id}"] .cli-task-select-btn`).first().click();
  const main = page.locator(".main-content");
  const body = main.locator(".main-body");
  const input = main.getByRole("textbox", { name: "Message", exact: true });
  const busy = async () =>
    ["executing", "planning", "queued"].includes((await api("getTask", id)).status);
  const idle = () => until(async () => !(await busy()), "the run to end");
  const fromEnd = () =>
    body.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  const top = () => body.evaluate((el) => Math.round(el.scrollTop));
  const scrollUp = async () => {
    const box = await body.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await until(async () => {
      await page.mouse.wheel(0, -3000);
      return (await top()) < 5;
    }, "the top of the session");
    await delay(600);
  };

  await idle();
  for (let n = 2; n <= 4; n++) {
    await input.fill(`Describe part ${n}`);
    await input.press("Enter");
    await main.getByText(`Describe part ${n}`, { exact: true }).first().waitFor();
    await until(async () => !(await busy()) && (await fromEnd()) < 5, `part ${n}`);
    await delay(300);
  }

  await scrollUp();
  const before = await fromEnd();
  assert(before > 1500, `the session is too short: ${before}`);
  await input.fill(SENT);
  await shot("before-sending");
  await input.press("Enter");
  await idle();
  await delay(1200);
  await shot("after-sending");
  assert((await fromEnd()) < 5, `the view stayed ${await fromEnd()} px above the end`);
  await main.getByText(ANSWER).waitFor();

  // Sending from an opened search result leaves it.
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const menu = page.getByRole("dialog", { name: "Command menu" });
  await menu.getByRole("tab", { name: "Messages", exact: true }).click();
  await menu.getByRole("combobox").fill("Describe part 2");
  await menu.locator('[role="option"]:not([aria-expanded])').first().click();
  await main.locator("[data-transcript-search-hit]").waitFor();
  await delay(500);
  assert((await fromEnd()) > 1000, "the search result is at the end");
  await input.fill(SENT + " Again");
  await input.press("Enter");
  await idle();
  await delay(1200);
  assert((await fromEnd()) < 5, `the search result held the view at ${await fromEnd()} px`);

  // A reply to selected text does the same.
  await scrollUp();
  await main.getByText("Bed 3 holds").first().click({ clickCount: 3 });
  await page.getByRole("button", { name: "Quote", exact: true }).click();
  const reply = page.getByRole("textbox", { name: /^Reply to/ });
  await reply.fill(SENT + " And this one?");
  await reply.press("Enter");
  await reply.waitFor({ state: "detached" });
  await idle();
  await delay(1200);
  assert((await fromEnd()) < 5, `a reply to a selection left the view at ${await fromEnd()} px`);

  // A message that waits for the running turn isn't in the conversation yet.
  await input.fill(RUNNING);
  await input.press("Enter");
  await until(busy, "a running turn");
  await main.getByText(RUNNING, { exact: true }).first().waitFor();
  await scrollUp();
  await input.fill(WAITING);
  await input.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await main
    .getByRole("region", { name: "Queued messages" })
    .getByText(WAITING, { exact: true })
    .waitFor();
  await delay(800);
  await shot("waiting-message");
  assert((await top()) < 5, `a waiting message moved the view to ${await top()}`);
  open();
  await idle();
  await delay(800);
  assert((await fromEnd()) > 1000, "the answers pulled a reader away from what they read");
  console.log("ok: a sent message is shown, a waiting one and later answers leave the reader alone");
}
