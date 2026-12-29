// node scripts/qa/drive-desktop.mjs scripts/qa/usage-limit.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-usage-limit
//
// The model refuses because a plan is used up. The session offers to continue after the reset,
// keeps that wait through a crash, and goes on once by itself. Without a reset time it offers
// times to pick, and never one of its own. Only the waiting service's clock is moved.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const refusal = (message) => ({
  status: 429,
  body: { error: { code: "usage_limit_reached", type: "usage_limit_reached", message } },
});

async function until(read, explain) {
  for (let i = 0; i < 120; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

/** Holds the service's timer, so a step decides when it looks at the clock. */
const install = (app) =>
  app.evaluate(() => {
    const qa = { look: null, skew: 0 };
    globalThis.__usageLimitQa = qa;
    const { setTimeout: realTimeout } = globalThis;
    globalThis.setTimeout = (callback, ms, ...rest) => {
      if (!new Error().stack.includes("UsageLimitService.schedule"))
        return realTimeout(callback, ms, ...rest);
      qa.look = callback;
      return realTimeout(() => {}, 1);
    };
    const now = Date.now;
    Date.now = () => now() + qa.skew;
  });

export default async function usageLimit(context) {
  const { model, relaunch, seeded, shot } = context;
  let { page } = context;
  // A second model to move to. Asking for the list is what makes the picker show it.
  const second = "second-model";
  model.names.push(second);
  await page.evaluate(
    (baseUrl) => window.electronAPI.getOpenAICompatibleModels(baseUrl, "local-fixture"),
    model.baseUrl,
  );
  const [other, task] = seeded.tasks;
  const limits = () => page.evaluate(() => window.electronAPI.getUsageLimits());
  const waitOf = async (id) => (await limits()).waits.find((wait) => wait.taskId === id);
  const statusOf = async (id) =>
    (await page.evaluate((taskId) => window.electronAPI.getTask(taskId), id)).status;
  const open = async (id) => {
    // Below 900px wide the sidebar opens over the page and closes again after a choice.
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
  const continued = () =>
    model.requests.filter((request) =>
      JSON.stringify(request.messages).includes("usage limit is over"),
    ).length;

  model.refuse = refusal("You have hit your usage limit. Try again in ~94 min.");
  await send(task.id, "Summarize the open orders.");
  const card = () => page.getByRole("group", { name: "Usage limit" });
  await card().getByText(/usage limit reached$/).waitFor();
  assert.equal(continued(), 0);
  assert.equal((await waitOf(task.id)).next, undefined, "Nothing is scheduled without the person");
  await shot("1-limit");

  await card().getByRole("button", { name: "Choose another model" }).click();
  await page.getByRole("dialog").or(page.getByRole("listbox")).first().waitFor();
  await shot("2-models");
  await page.keyboard.press("Escape");

  await card().getByRole("button", { name: "Continue when it resets" }).click();
  await card().getByText(/^Continues at /).waitFor();
  await shot("3-waiting");

  // A crash loses neither the wait nor its time.
  const before = await waitOf(task.id);
  let app;
  ({ app, page } = await relaunch({ crash: true }));
  assert.deepEqual(await waitOf(task.id), before);
  await page.getByRole("button", { name: "Work", exact: true }).first().click();
  await page.getByText(/^Continues at /).first().waitFor();
  await shot("4-work");

  await install(app);
  // Asking again sets the timer once more, this time through the step's clock.
  await page.evaluate((id) => window.electronAPI.waitForUsageLimit(id), task.id);
  const look = (minutes) =>
    app.evaluate((_, ms) => {
      globalThis.__usageLimitQa.skew += ms;
      return globalThis.__usageLimitQa.look();
    }, minutes * 60_000);
  model.refuse = null;
  model.reply = () => "There are 12 open orders. Three are more than a week old.";
  await look(60);
  assert.equal(continued(), 0, "It must not continue before the reset");
  await look(40);
  await until(() => continued() > 0, "the session to continue");
  await until(async () => (await statusOf(task.id)) === "completed", "the session to finish");
  assert.equal(await waitOf(task.id), undefined, "An answer ends the wait");
  await open(task.id);
  await page.getByText("There are 12 open orders").first().waitFor();
  assert.equal(await card().count(), 0);
  await shot("5-continued");

  // The provider doesn't say when: the person picks a time.
  model.refuse = refusal("You have hit your usage limit.");
  await send(other.id, "List the late orders.");
  await card().getByText(/didn't say when the limit resets/).waitFor();
  await card().getByLabel("Continue later").waitFor();
  await shot("6-no-reset");
  await card().getByLabel("Continue later").selectOption({ label: "In 5 hours" });
  await card().getByText(/^Continues /).waitFor();
  await card().getByRole("button", { name: "Don't continue" }).click();
  await card().getByLabel("Continue later").waitFor();
  assert.equal((await waitOf(other.id)).next, undefined);

  // Another model goes on right away, and only when the person says so.
  await card().getByRole("button", { name: "Choose another model" }).click();
  await page.getByRole("option", { name: second }).click();
  await card().getByText(/^This session now uses /).waitFor();
  await shot("7-switched");
  model.refuse = null;
  // Requests with tools are the conversation's; the icon strip also asks the model for icons.
  const turns = () => model.requests.filter((request) => request.tools?.length);
  const asked = turns().length;
  await delay(500);
  assert.equal(turns().length, asked, "Choosing a model must not send anything");
  await card().getByRole("button", { name: "Continue now" }).click();
  await until(
    () => turns().slice(asked).some((request) => request.model === second),
    "the second model to be asked",
  );
  await until(async () => (await statusOf(other.id)) === "completed", "that session to finish");
  assert.equal(await waitOf(other.id), undefined);

  // A later failure for another reason is what the person sees, not the old limit.
  model.refuse = refusal("You have hit your usage limit.");
  await send(other.id, "Which one is the oldest?");
  await card().waitFor();
  model.refuse = { status: 401, body: { error: { message: "Invalid API key" } } };
  await send(other.id, "Try once more.");
  await until(async () => !(await waitOf(other.id)), "the old limit to make way");
  await page.getByText(/API key/).first().waitFor();
  assert.equal(await card().count(), 0);

  // The general choice is in Settings, off until the person turns it on.
  assert.equal((await limits()).always, false);
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "llm" } })),
  );
  const always = page.getByLabel("Continue sessions after a usage limit resets");
  await always.scrollIntoViewIfNeeded();
  await always.check();
  await until(async () => (await limits()).always, "the setting to be saved");
  await shot("8-setting");
  console.log("Stopped at the limit, waited through a crash, continued once, and never guessed.");
}
