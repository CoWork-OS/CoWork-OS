/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/smoke-offline-first-run.mjs --sessions=0 --theme=warm --size=1200x840 --shots=out/offline-first-run
 * Disposable profile with no model or external account. Try the sample, then reconnect from Home.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);

export default async function ({ relaunch, seeded, profile, model, shot }) {
  assert.equal(seeded.tasks.length, 0, "Use --sessions=0");
  assert.equal(seeded.workspace.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const { page } = await relaunch({
    whileClosed: async () => {
      const manager = new DatabaseManager();
      try {
        const storage = new SecureSettingsRepository(manager.getDatabase());
        const primary = storage.load("llm");
        assert.equal(new URL(primary.openaiCompatible.baseUrl).hostname, "127.0.0.1");
        storage.save("llm", { providerType: "anthropic", modelKey: "opus-5-5" });
      } finally {
        manager.close();
      }
    },
  });
  // The driver waits for Home before handing over the window.
  await page.evaluate(() =>
    window.electronAPI.saveAppearanceSettings({ onboardingCompleted: false }),
  );
  await page.reload();
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const first = page.getByRole("textbox", { name: "Your first task" });
  await first.waitFor();
  await button("Start without AI").waitFor();
  await page
    .getByText(/No AI connected/)
    .first()
    .waitFor();
  const top = await button("Start without AI").boundingBox();
  const height = await page.evaluate(() => window.innerHeight);
  if (height >= 780)
    assert.ok(top && top.y + top.height <= height, "Offline entry is below the fold");
  await shot("offline-start");
  await page.getByText("Try an offline sample", { exact: true }).press("Enter");
  await button("Customer").press("Enter");
  await page.getByText(/We’ve fixed the duplicate rows/).waitFor();
  assert.equal(await first.inputValue(), "");
  await shot("offline-sample");
  await button("Fill the first task with this example").click();
  assert.match(await first.inputValue(), /customers.*staging check is pending/);
  assert.equal(model.requests.length, 0);
  assert.equal(await page.evaluate(async () => (await window.electronAPI.listTasks()).length), 0);
  await first.fill("");
  await button("Start without AI").click();
  const connect = button("Connect AI");
  await connect.waitFor();
  const memo = "Draft a two-sentence status update for a small project";
  const composer = page.locator(".welcome-input").first();
  await composer.fill(memo);
  await button("Connect AI to send").waitFor();
  await shot("offline-home");
  await composer.press("Enter");
  const settings = page.locator(".settings-view, .settings-content, .settings-container").first();
  await settings.waitFor();
  assert.equal(model.requests.length, 0);
  assert.equal(await page.evaluate(async () => (await window.electronAPI.listTasks()).length), 0);
  await page.reload();
  await connect.waitFor();
  await page.waitForFunction((text) => {
    const editor = document.querySelector(".welcome-input");
    return editor && (editor.value ?? editor.innerText).trim() === text;
  }, memo);
  await shot("offline-draft-kept");
  await connect.press("Enter");
  const manager = page.getByRole("button", { name: "Connect or manage model sources" });
  if (await manager.count()) await manager.first().click();
  await settings.waitFor();
  await shot("offline-connect");
  assert.equal(model.requests.length, 0);
  assert.equal(await page.evaluate(async () => (await window.electronAPI.listTasks()).length), 0);
  console.log(
    "Offline Enter and Connect AI opened settings without a task or request. The draft survived a reload.",
  );
}
