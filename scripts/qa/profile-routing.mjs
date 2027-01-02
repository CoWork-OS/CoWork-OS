// Run with drive-desktop.mjs in an isolated profile. The model server is scripted; the setting, the
// session and the requests it sends are real.
import assert from "node:assert/strict";

const STRONG = "strong-model";
const CHEAP = "cheap-model";

async function until(what, check) {
  for (let tries = 0; tries < 300; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gave up waiting until ${what}`);
}

const isPlanning = (request) =>
  JSON.stringify(request.messages).toLowerCase().includes("create an execution plan");

export default async function run({ model, page, seeded, shot }) {
  const main = model.names[0];
  model.names.push(STRONG, CHEAP);
  model.reply = () => "High tide is at noon, low tide at six.";
  model.plan = ["Work out when the tide is high.", "Work out when the tide is low."];
  await page.evaluate(
    (baseUrl) => window.electronAPI.getOpenAICompatibleModels(baseUrl, "local-fixture"),
    model.baseUrl,
  );
  const status = () => page.evaluate(() => window.electronAPI.getLLMConfigStatus());
  /** The models a new session planned with and worked with. */
  const session = async (title, agentConfig) => {
    const from = model.requests.length;
    const task = await page.evaluate((input) => window.electronAPI.createTask(input), {
      title,
      prompt: "Work out today's high tide and low tide from the harbour numbers, then compare them.",
      workspaceId: seeded.workspace.id,
      agentConfig: { executionMode: "execute", ...agentConfig },
    });
    await until(
      `${title} is done`,
      async () =>
        (await page.evaluate((id) => window.electronAPI.getTask(id), task.id))?.status ===
        "completed",
    );
    const sent = model.requests.slice(from);
    const used = (requests) => [...new Set(requests.map((request) => request.model))];
    return {
      task,
      plan: used(sent.filter(isPlanning)),
      work: used(sent.filter((request) => !isPlanning(request) && request.tools?.length)),
    };
  };

  const openModels = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.locator('.settings-sidebar [data-tab="aimodels"]').click();
  };
  const choice = (name) =>
    page
      .locator(".settings-subsection", { has: page.getByText(name, { exact: true }) })
      .last()
      .locator("select");
  const save = () => page.getByRole("button", { name: /^Save/ }).first().click();

  await openModels();
  await page.getByLabel("Enable profile-based routing").check();
  await choice("Strong / Planning Model").selectOption(STRONG);
  await choice("Cheap / Execution Model").selectOption(CHEAP);
  await choice("Cheap / Execution Model").scrollIntoViewIfNeeded();
  await shot("01-setting");
  await save();
  await until("the setting is saved", async () =>
    JSON.stringify(
      await page.evaluate(() => window.electronAPI.getLLMSettings()),
    ).includes(CHEAP),
  );
  await page.keyboard.press("Escape");

  const routed = await session("Tides with two models");
  await page.getByText("Tides with two models").first().click();
  const picker = page.locator(".input-actions .model-selector button, .model-label-subtle").last();
  await picker.waitFor();
  await shot("02-session");
  await picker.click();
  await shot("03-menu");
  await page.keyboard.press("Escape");
  console.log("routed", JSON.stringify({ plan: routed.plan, work: routed.work }));
  assert.deepEqual(routed.plan, [STRONG], "The strong model plans");
  assert.deepEqual(routed.work, [CHEAP], "The cheap model carries out the steps");
  assert.match(await picker.innerText(), new RegExp(`${STRONG} \\+ ${CHEAP}`));

  await picker.click();
  await page.getByText(/changing the effort uses only strong-model/).waitFor();
  await page.keyboard.press("Escape");

  const own = await session("Tides with one model", {
    providerType: "openai-compatible",
    modelKey: main,
    modelPinned: true,
  });
  assert.deepEqual([own.plan, own.work], [[main], [main]], "Its own model does everything");

  // The same model twice leaves nothing to route: the selected one does the work.
  await openModels();
  await choice("Cheap / Execution Model").selectOption(STRONG);
  await save();
  await until("routing has one model", async () =>
    (await status()).providers.every((entry) => !entry.routedModels),
  );
  const same = await session("Tides with the selected model");
  assert.deepEqual([same.plan, same.work], [[main], [main]]);
  console.log("The strong model planned and the cheap one worked; a session's own model and one model for both stayed alone.");
}
