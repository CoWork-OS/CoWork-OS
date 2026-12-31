/** node scripts/qa/drive-desktop.mjs scripts/qa/smoke-draft-windows.mjs --sessions=1 --theme=warm --mode=dark --size=1200x840 --shots=out/draft-windows
 * Two real Electron windows on one disposable profile. The second uses the same local
 * renderer and preload as the primary. All task calls go through the public desktop UI.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { startLocalOllama } from "./local-ollama-fixture.mjs";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);

export default async function ({ relaunch, seeded, profile, model, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.tasks.length, 1, "Use --sessions=1");
  const local = await startLocalOllama();
  let secondary;
  try {
    const { app, page: first } = await relaunch({
      whileClosed: async () => {
        const manager = new DatabaseManager();
        try {
          const settings = new SecureSettingsRepository(manager.getDatabase());
          const saved = settings.load("llm");
          assert.equal(new URL(saved.openaiCompatible.baseUrl).hostname, "127.0.0.1");
          settings.save("llm", {
            ...saved,
            ...local.settings,
            cachedOpenAICompatibleModels: [
              {
                key: "scripted-model",
                displayName: "Review A",
                description: "Scripted local model",
              },
            ],
          });
        } finally {
          manager.close();
        }
      },
    });
    const opened = app.waitForEvent("window");
    const ids = await app.evaluate(async ({ BrowserWindow }, preload) => {
      const owner = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("/renderer/index.html"),
      );
      if (!owner || !owner.webContents.getURL().startsWith("file:"))
        throw new Error("Missing local renderer");
      // The desktop preload uses Node built-ins. Mirror main.ts browser preferences exactly.
      const other = new BrowserWindow({
        show: false,
        width: 1200,
        height: 840,
        webPreferences: {
          preload,
          sandbox: false,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: true,
        },
      });
      await other.loadURL(owner.webContents.getURL());
      return [owner.webContents.id, other.webContents.id];
    }, req.resolve("./dist/electron/electron/preload.js"));
    assert.notEqual(ids[0], ids[1]);
    secondary = await opened;
    assert.equal(first.url(), secondary.url());
    const pages = [first, secondary];
    const errors = [];
    secondary.on("pageerror", (error) => errors.push(String(error)));
    const editor = (page) => page.locator(".welcome-input").first();
    const picker = (page) =>
      page
        .locator(".welcome-input-container")
        .getByRole("button", { name: /Change model source/ })
        .first();
    const text = ["Give one fact about cherry trees", "Give one fact about maple trees"];
    const labels = ["Review A", local.label];
    await Promise.all(
      pages.map(async (page) => {
        page.setDefaultTimeout(12000);
        await page
          .locator('[data-task-id="' + seeded.task.id + '"]')
          .first()
          .click();
        await page.locator(".title-bar-panel-toggle").waitFor();
        await page.getByRole("button", { name: "New session", exact: true }).first().click();
        await editor(page).waitFor();
      }),
    );
    await Promise.all(
      pages.map(async (page, index) => {
        await picker(page).press("ArrowDown");
        await page
          .getByRole("button", { name: /Choose model or agent|Open custom model picker/ })
          .first()
          .press("Enter");
        if (index) await page.getByRole("tab", { name: /Ollama/ }).press("Enter");
        await page
          .getByRole("option", { name: new RegExp(labels[index]) })
          .first()
          .press("Enter");
      }),
    );
    await Promise.all(pages.map((page, index) => editor(page).fill(text[index])));
    await first.waitForTimeout(1000);
    const verify = async (i) => {
      const page = pages[i];
      assert.equal(await editor(page).evaluate((node) => node.value ?? node.innerText), text[i]);
      assert.ok((await picker(page).getAttribute("aria-label")).includes(labels[i]));
    };
    await Promise.all([verify(0), verify(1)]);
    await shot("two-windows-before");
    const shots = process.argv.find((arg) => arg.startsWith("--shots="))?.slice("--shots=".length);
    if (shots) {
      await secondary.screenshot({
        path: path.join(shots, "two-windows-second.png"),
        animations: "disabled",
      });
    }
    model.reply = () => "The synthetic response has arrived.";
    const forPrompt = (i) =>
      [...model.requests, ...local.requests].filter(
        (r) => r.tools?.length && JSON.stringify(r.messages).includes(text[i]),
      );
    for (const i of [1, 0]) {
      await verify(i);
      await editor(pages[i]).press("Enter");
      for (let n = 0; n < 100 && !forPrompt(i).length; n++) await first.waitForTimeout(125);
      assert.ok(forPrompt(i).length > 0, "No turn for window " + i);
      assert.ok(forPrompt(i).every((r) => r.model === (i ? local.modelKey : "scripted-model")));
      if (i === 1) await shot("two-windows-after-other-send");
    }
    const origins = await first.evaluate(async (markers) => {
      const tasks = await window.electronAPI.listTasks();
      const rows = await Promise.all(tasks.map((t) => window.electronAPI.getTask(t.id)));
      return markers.map((marker) =>
        rows
          .filter((t) => t.prompt === marker)
          .map((t) => [t.workspaceId, t.agentConfig?.providerType, t.agentConfig?.modelKey]),
      );
    }, text);
    assert.deepEqual(origins, [
      [[seeded.workspace.id, "openai-compatible", "scripted-model"]],
      [[seeded.workspace.id, "ollama", local.modelKey]],
    ]);
    assert.deepEqual(errors, []);
    await shot("two-windows-after-both");
    console.log(
      "Two renderer windows kept their draft choices and sent each prompt to exactly one selected provider in the same project.",
    );
  } finally {
    if (secondary && !secondary.isClosed()) await secondary.close();
    await local.close();
  }
}
