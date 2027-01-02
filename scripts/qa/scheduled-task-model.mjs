// Run with drive-desktop.mjs in an isolated profile. The model server is scripted; the app, its
// scheduler, the saved task and the request each run sends are real.
import assert from "node:assert/strict";

const PROMPT = "Write one line about the tide tables.";
const SMALL = "small-model";

/** Polls from here: page.waitForFunction takes the promise of an async check for a yes. */
async function until(what, check) {
  for (let tries = 0; tries < 300; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gave up waiting until ${what}`);
}

export default async function run({ model, page, shot }) {
  const main = model.names[0];
  model.names.push(SMALL);
  await page.evaluate(
    (baseUrl) => window.electronAPI.getOpenAICompatibleModels(baseUrl, "local-fixture"),
    model.baseUrl,
  );
  model.reply = () => "High tide is at noon.";
  const jobs = () => page.evaluate(() => window.electronAPI.listCronJobs({ includeDisabled: true }));
  const save = () => page.getByRole("button", { name: /^(Create Task|Save Changes)$/ }).click();
  const dialogField = (name) => page.getByLabel(name, { exact: true });
  /** The models that answered a run of the saved task, in order. */
  const usedBy = async (id) => {
    const from = model.requests.length;
    const result = await page.evaluate((job) => window.electronAPI.runCronJob(job, "force"), id);
    const sent = model.requests.slice(from);
    return { result, models: [...new Set(sent.map((request) => request.model))] };
  };

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.locator('.settings-sidebar [data-tab="automations"]').click();
  await page.getByText("Scheduled Tasks", { exact: true }).first().click();
  await page.getByRole("button", { name: "New Scheduled Task", exact: true }).click();
  await page.getByText("Access profile", { exact: true }).waitFor();
  await page.getByText("Access profile", { exact: true }).scrollIntoViewIfNeeded();
  await shot("01-form");

  await page.getByPlaceholder("e.g., Daily AI News Report").fill("Tide tables");
  await page.getByPlaceholder(/^What should the agent do/).fill(PROMPT);
  const provider = dialogField("Model provider");
  assert.equal(await provider.inputValue(), "", "A new task follows the default model");
  await provider.selectOption("openai-compatible");
  await save();
  await page.getByText("Choose a model, or go back to the default model").waitFor();
  assert.equal((await jobs()).length, 0, "Half a choice is not saved");
  await dialogField("Model").selectOption(SMALL);
  await provider.scrollIntoViewIfNeeded();
  await shot("02-chosen");
  await save();
  await page.getByText("Tide tables", { exact: true }).first().waitFor();
  const [job] = await jobs();
  assert.deepEqual(job.model, { providerType: "openai-compatible", modelKey: SMALL });

  const own = await usedBy(job.id);
  assert.equal(own.result.ok, true, JSON.stringify(own.result));
  assert(own.models.includes(SMALL), `The run used ${own.models}, not its own model`);
  assert(!own.models.includes(main), `The run also used the global model: ${own.models}`);
  await page.getByRole("button", { name: "Expand Tide tables" }).click();
  await page.getByText(SMALL, { exact: true }).scrollIntoViewIfNeeded();
  await shot("03-details");

  // A provider that is gone stops the run instead of handing it to another account.
  const patch = (model) =>
    page.evaluate(([id, next]) => window.electronAPI.updateCronJob(id, { model: next }), [job.id, model]);
  assert.equal((await patch({ providerType: "gemini", modelKey: "gemini-flash" })).ok, true);
  const gone = await usedBy(job.id);
  assert.deepEqual(gone.models, [], "Nothing is sent to another model");
  const [stopped] = await jobs();
  assert.equal(stopped.state.lastStatus, "needs_user_action");
  assert.match(stopped.state.lastError, /isn't connected/);
  await page.getByText(/isn't connected/).first().scrollIntoViewIfNeeded();
  await shot("04-not-connected");

  // The form clears the choice, and the task follows the global model again.
  await page.getByTitle("Edit", { exact: true }).click();
  assert.equal(await provider.inputValue(), "gemini");
  await provider.selectOption("");
  await save();
  await provider.waitFor({ state: "detached" });
  assert.equal((await jobs())[0].model, undefined);
  assert.deepEqual((await usedBy(job.id)).models, [main]);

  // The model Settings names for automated tasks applies to one that has none of its own.
  const openSettings = (tab) => page.locator(`.settings-sidebar [data-tab="${tab}"]`).click();
  await openSettings("aimodels");
  await page.getByLabel("Enable profile-based routing").check();
  const automated = page
    .locator(".settings-subsection", { has: page.getByText("Automated Tasks Model", { exact: true }) })
    .last();
  await automated.locator("select").selectOption(SMALL);
  await automated.scrollIntoViewIfNeeded();
  await shot("05-automated-tasks-model");
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await until("the setting is saved", async () =>
    (await page.evaluate(() => window.electronAPI.getLLMConfigStatus())).providers.some(
      (entry) => entry.automatedTaskModelKey === SMALL,
    ),
  );
  const followed = await usedBy(job.id);
  assert.deepEqual(followed.models, [SMALL], JSON.stringify(followed.result));
  const ownSession = model.requests.length;
  const task = await page.evaluate(
    (workspaceId) =>
      window.electronAPI.createTask({ title: "Tides", prompt: "When is high tide?", workspaceId }),
    job.workspaceId,
  );
  await until(
    "the session is done",
    async () =>
      (await page.evaluate((id) => window.electronAPI.getTask(id), task.id))?.status === "completed",
  );
  const sent = new Set(model.requests.slice(ownSession).map((request) => request.model));
  assert.deepEqual([...sent], [main], "A session of the person keeps the selected model");
  console.log("A scheduled task ran on its own model, stopped without it, went back to the default, and followed the Automated Tasks Model.");
}
