/** node scripts/qa/drive-desktop.mjs scripts/qa/smoke-installed-agent.mjs --sessions=0 --theme=warm --mode=light --size=1200x840 --shots=out/installed-agent
 * Only synthetic programs in the disposable profile are permitted. No external account is used.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);

export default async function ({ profile, relaunch, seeded, model, shot }) {
  assert.equal(seeded.tasks.length, 0, "Use --sessions=0");
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  assert.equal(home, process.env.HOME);
  const bin = path.join(home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(
    new URL("./fixtures/installed-agent.mjs", import.meta.url),
    path.join(bin, "fixture.mjs"),
  );
  fs.chmodSync(path.join(bin, "fixture.mjs"), 0o700);
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  for (const name of ["codex", "claude"]) fs.symlinkSync("fixture.mjs", path.join(bin, name));
  const priorPath = process.env.PATH;
  const history = () => fs.readFileSync(path.join(home, "installed-events.txt"), "utf8");
  try {
    process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
    const { page } = await relaunch({
      whileClosed: async () => {
        const manager = new DatabaseManager();
        try {
          const settings = new SecureSettingsRepository(manager.getDatabase());
          const saved = settings.load("llm");
          assert.equal(new URL(saved.openaiCompatible.baseUrl).hostname, "127.0.0.1");
          settings.save("llm", {
            ...saved,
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
    page.setDefaultTimeout(12000);
    await page.evaluate(() =>
      window.electronAPI.saveAppearanceSettings({ onboardingCompleted: false }),
    );
    await page.reload();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const draft = page.getByRole("textbox", { name: "Your first task" });
    await draft.waitFor();
    await button("Use Claude Code").waitFor();
    await button("Connect ChatGPT").waitFor();
    await page.getByText("Installed helpers", { exact: true }).waitFor();
    assert.match(history(), /checked codex/);
    assert.match(history(), /checked claude/);
    assert.doesNotMatch(history(), /received approved turn/);
    const fits = await page
      .locator(".welcome-start")
      .evaluate((node) => node.getBoundingClientRect().bottom <= window.innerHeight);
    assert.ok(fits, "Start must be visible without scrolling on the tested desktop");
    await shot("agent-found");
    await button("Use Claude Code").press("Enter");
    assert.equal(await button("Turn on").isDisabled(), true);
    await page.getByRole("checkbox", { name: /I have read/ }).check();
    await button("Turn on").press("Enter");
    await page.getByText(/Claude Code · Ask for approval/).waitFor();
    const marker = "Give one fact about a silver maple";
    await draft.fill(marker);
    await shot("agent-ready");
    assert.equal((await page.evaluate(() => window.electronAPI.listTasks())).length, 0);
    await button("Start task").press("Enter");
    await page
      .getByText(/A silver maple grows quickly/)
      .first()
      .waitFor();
    assert.match(history(), /received approved turn/);
    const runtimes = await page.evaluate(async () => {
      const tasks = await window.electronAPI.listTasks();
      return Promise.all(
        tasks.map(async (task) => {
          const runtime = (await window.electronAPI.getTask(task.id)).agentConfig?.externalRuntime;
          return [runtime?.kind, runtime?.agent];
        }),
      );
    });
    assert.deepEqual(runtimes, [["acpx", "claude"]]);
    assert.equal(
      model.requests.filter((r) => r.tools?.length && JSON.stringify(r.messages).includes(marker))
        .length,
      0,
    );
    await shot("agent-replied");
    const program = page
      .getByRole("button", { name: /Change model source, currently Claude Code/ })
      .first();
    await program.getByText("Plan limit").waitFor();
    assert.ok(
      await program.evaluate((button) => {
        const label = button.querySelector(".picker-limit");
        const bounds = button.getBoundingClientRect();
        const text = label.getBoundingClientRect();
        return (
          text.left >= bounds.left - 1 &&
          text.right <= bounds.right + 1 &&
          label.scrollWidth <= label.clientWidth + 1
        );
      }),
      "The composer clipped the plan warning",
    );
    await program.press("ArrowDown");
    const details = page.locator(".picker-capacity");
    await details.waitFor();
    assert.match(await details.innerText(), /almost reached|89% used/);
    await shot("agent-limit");
    await details.getByRole("button", { name: /Review backup.*Review A/ }).press("Enter");
    const option = page.getByRole("option", { name: /Review A/ }).first();
    await option.waitFor();
    await button("Save favorite Review A").press("Enter");
    await button("Remove favorite Review A").waitFor();
    await shot("agent-backup");
    await option.press("Enter");
    const handoff = page.getByRole("dialog", { name: "Continue with another agent" });
    await handoff.waitFor();
    const permission = handoff.getByRole("checkbox", { name: /I approve/ });
    assert.equal(await permission.isChecked(), false);
    assert.equal(await button("Create handoff").isDisabled(), true);
    await shot("agent-explicit-access");
    await button("Cancel").press("Enter");
    await handoff.waitFor({ state: "hidden" });
    await program.waitFor();
    await program.press("ArrowDown");
    const favorite = page.getByRole("button", { name: /Use favorite .*Review A/ });
    await favorite.waitFor();
    await shot("agent-model-favorite");
    await favorite.press("Enter");
    await handoff.waitFor();
    assert.equal(await permission.isChecked(), false);
    assert.equal(await button("Create handoff").isDisabled(), true);
    await shot("agent-favorite-review");
    await button("Cancel").press("Enter");
    await handoff.waitFor({ state: "hidden" });
    await program.waitFor();
    assert.equal((await page.evaluate(() => window.electronAPI.listTasks())).length, 1);
    assert.equal(
      model.requests.filter((r) => r.tools?.length && JSON.stringify(r.messages).includes(marker))
        .length,
      0,
    );
    assert.equal(history().split("received approved turn").length, 2);
    console.log(
      "Synthetic Claude Code and Codex discovery, required permission disclosure, admitted Claude Code turn, plan warning, backup and favorite approval checks passed. Cancel preserved the original.",
    );
  } finally {
    process.env.PATH = priorPath;
    if (fs.existsSync(path.join(home, "installed-events.txt"))) console.log(history().trim());
  }
}
