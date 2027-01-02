/** node scripts/qa/drive-desktop.mjs scripts/qa/undo-claude-deletes.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/undo-claude-deletes
 * The installed Claude Code deletes files with `rm` in Full access, which shows no card, and Undo
 * puts them back. A scripted model on 127.0.0.1 tells it what to do and no account is used. Skips
 * itself without Claude Code. Run it for each new version of it. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { findClaude, startModel } from "./plan-first.mjs";

const { CLAUDE_CODE_DISCLOSURE_VERSION } = createRequire(import.meta.url)(
  path.join(process.cwd(), "dist/electron/shared/claude-code-runtime.js"),
);
const bash = (command) => ({ name: "Bash", input: { command, description: "Cleans up" } });

export default async function undoClaudeDeletes({ profile, relaunch, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const program = findClaude();
  if (!program) {
    console.log("SKIPPED: Claude Code is not installed.");
    return;
  }
  console.log(execFileSync(program, ["--version"], { encoding: "utf8" }).trim());
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  const model = await startModel();
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/bin/sh
export ANTHROPIC_BASE_URL='${model.url}'
export ANTHROPIC_API_KEY='local-fixture'
export CLAUDE_CONFIG_DIR='${path.join(home, ".claude")}'
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1'
exec '${program}' "$@"
`,
    { mode: 0o755 },
  );
  const prior = process.env.PATH;
  process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);
  let page;
  try {
    ({ page } = await relaunch());
    await page.evaluate(async (version) => {
      const api = window.electronAPI;
      await api.setClaudeCodeEnabled({ enabled: true, acceptedDisclosureVersion: version });
      await api.checkClaudeCode();
      await api.setClaudeCodeNewSession({ chosen: true });
    }, CLAUDE_CODE_DISCLOSURE_VERSION);
    ({ page } = await relaunch());
    page.setDefaultTimeout(30_000);
    await page.getByRole("button", { name: "New session" }).first().click();
    const access = page.getByRole("button", { name: /access|approval/i });
    await access.filter({ visible: true }).last().click();
    await page.getByRole("menuitemradio", { name: /Full access/ }).click();
    const sure = page.getByRole("button", { name: "Confirm" }).first();
    await sure.waitFor({ timeout: 4_000 }).then(
      () => sure.press("Enter"),
      () => {},
    );
    const send = async (text, done, ...steps) => {
      model.steps.push(...steps, { text: done });
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press("Enter");
      await page.getByText(done).last().waitFor();
      await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
      assert.equal(model.steps.length, 0, "It went through all steps");
      assert.equal(await page.getByRole("button", { name: /^Allow/ }).count(), 0, "No card");
    };

    await send("Say hello.", "Hello there.");
    const folder = await page.evaluate(async () => {
      const api = window.electronAPI;
      const [task] = (await api.listTasks()).toSorted((a, b) => b.createdAt - a.createdAt);
      return (await api.selectWorkspace(task.workspaceId)).path;
    });
    const files = {
      "notes.txt": "never committed\n",
      "old/plan 1.md": "one\n",
      "old/deep/plan 2.md": "two\n",
      "a.log": "a\n",
      "by-script.txt": "gone for good\n",
    };
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), text);
    }
    const there = () => Object.keys(files).filter((name) => fs.existsSync(path.join(folder, name)));

    await send(
      "Clean up.",
      "All clean.",
      bash("rm notes.txt && rm -rf old *.log"),
      bash("echo x > probe.txt && rm probe.txt"),
      bash("find . -name by-script.txt -delete"),
    );
    assert.deepEqual(there(), [], "Claude Code deleted them");
    await shot("1-deleted");
    await page.locator(".turn-outputs-undo").last().click();
    await page.locator(".turn-undo-confirm-note").getByText("Only the files listed here").waitFor();
    assert.equal(await page.locator(".turn-undo-file").count(), 4);
    await shot("2-confirm");
    await page.getByRole("button", { name: "Undo changes" }).click();
    await page.locator(".turn-outputs-undone").last().waitFor();
    await shot("3-undone");
    // What a program deletes without `rm` is not seen.
    assert.deepEqual(there(), Object.keys(files).slice(0, 4));
    for (const name of there()) {
      assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), files[name]);
    }

    await send("Thanks.", "You are welcome.");
    assert.match(model.heard, /Files the user put back/, "The next message says what was undone");
    console.log("Undo put back every file that rm named.");
  } catch (error) {
    if (page) await shot("failure").catch(() => {});
    throw error;
  } finally {
    process.env.PATH = prior;
    model.close();
  }
}
