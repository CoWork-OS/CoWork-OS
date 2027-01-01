// node scripts/qa/drive-desktop.mjs scripts/qa/usage-limit-early.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-usage-limit-early
//
// Two sessions stop at the same plan's limit, and one waits for the reset. The plan works again
// long before that time: as soon as the other session gets an answer, the waiting one goes on,
// once. "Try now" asks right away, and a refusal leaves the wait as it was.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const refusal = {
  status: 429,
  body: {
    error: {
      code: "usage_limit_reached",
      type: "usage_limit_reached",
      message: "You have hit your usage limit. Try again in ~94 min.",
    },
  },
};

async function until(read, explain) {
  for (let i = 0; i < 300; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

export default async function usageLimitEarly({ page, model, seeded, shot }) {
  const [other, waiting] = seeded.tasks;
  const waitOf = async (id) =>
    (await page.evaluate(() => window.electronAPI.getUsageLimits())).waits.find(
      (wait) => wait.taskId === id,
    );
  const open = async (id) => {
    const show = page.getByRole("button", { name: "Show sidebar" });
    if (await show.isVisible()) await show.click();
    await page.locator(`[data-task-id="${id}"]`).first().click();
  };
  const send = async (id, text) => {
    await open(id);
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await box.fill(text);
    await box.press("Enter");
  };
  const requests = (text) =>
    model.requests.filter(
      (request) => request.tools?.length && JSON.stringify(request.messages).includes(text),
    ).length;
  const card = () => page.getByRole("group", { name: "Usage limit" });

  model.refuse = refusal;
  await send(other.id, "List the late orders.");
  await until(() => waitOf(other.id), "the other session to be refused");
  await send(waiting.id, "Summarize the open orders.");
  await card().getByRole("button", { name: "Continue when it resets" }).click();
  await card()
    .getByText(/^Continues at /)
    .waitFor();
  await shot("1-waiting");
  const before = await waitOf(waiting.id);

  const tryNow = card().getByRole("button", { name: "Try now" });
  if (await tryNow.count()) {
    await tryNow.click();
    await until(async () => (await waitOf(waiting.id))?.hitAt > before.hitAt, "a second refusal");
    const after = await waitOf(waiting.id);
    assert.equal(after.next?.how, "continue", "A refused try must keep the wait");
    assert.ok(after.next.at > Date.now() + 60 * 60_000);
  }
  assert.equal(requests("usage limit is over"), 0);

  model.refuse = null;
  model.reply = () => "There are 12 open orders. Three are more than a week old.";
  await send(other.id, "List the late orders again.");
  await until(async () => !(await waitOf(other.id)), "the other session to be answered");
  await until(
    () => requests("usage limit is over") > 0,
    "the waiting session to continue: the plan works again",
  );
  await until(async () => !(await waitOf(waiting.id)), "the wait to end");
  await open(waiting.id);
  await page.getByText("There are 12 open orders").first().waitFor();
  assert.equal(await card().count(), 0);
  await shot("2-continued");
  const sent = (
    await page.evaluate((id) => window.electronAPI.getTaskEvents(id), waiting.id)
  ).filter((event) => JSON.stringify(event).includes("usage limit is over"));
  assert.ok(sent.length > 0);
  console.log("ok: the waiting session went on as soon as the plan worked again");
}
