// Run with drive-desktop.mjs in an isolated profile. The model server is scripted; the app, its
// scheduler, the saved task and the request each run sends are real.
import assert from "node:assert/strict";

const PROMPT = "Write one line about the tide tables.";
const SMALL = "small-model";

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
  console.log("A scheduled task ran on its own model, stopped without it, and went back to the default.");
}
