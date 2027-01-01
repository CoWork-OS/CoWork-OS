/** node scripts/qa/drive-desktop.mjs scripts/qa/undo-agents.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/undo-agents
 * The installed OpenCode and Codex change files with Full access, and Undo puts them back. A
 * scripted model on 127.0.0.1 tells them what to do, so no account is used. Only a file that Codex
 * deletes shows a card. Run it for each new version of them. COWORK_QA_AGENT=opencode or codex runs only one. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findOpenCode, setUpOpenCode, startModel } from "./ask-first-agent.mjs";
import { findCodex, startModel as startCodexModel } from "./ask-first-codex.mjs";

const step = (value) => `STEP:${JSON.stringify(value)}:END`;
const codexPatch = (...lines) =>
  step({ name: "apply_patch", input: `*** Begin Patch\n${lines.join("\n")}\n*** End Patch\n` });

const AGENTS = {
  opencode: {
    find: findOpenCode,
    startModel,
    setUp: setUpOpenCode,
    first: step({ name: "todowrite", args: { todos: [] } }),
    folder: (model) => /Working directory: ([^\n]+)/.exec(model.instructions)?.[1].trim(),
    change: (file) =>
      step({
        steps: [
          { name: "write", args: { filePath: file("old.txt"), content: "two\n" } },
          { name: "write", args: { filePath: file("new.txt"), content: "new\n" } },
          {
            name: "bash",
            args: { command: "touch by-command.txt", description: "Makes a file" },
          },
        ],
      }),
    limit: /also ran a command/,
    // OpenCode would wait forever if its helper had to ask.
    helper: (file) =>
      step({
        name: "task",
        args: {
          description: "Write a file",
          subagent_type: "general",
          prompt: step({ name: "write", args: { filePath: file("helper.txt"), content: "x" } }),
        },
      }),
  },
  codex: {
    find: findCodex,
    startModel: startCodexModel,
    setUp({ profile, program, model }) {
      const home = path.join(profile, "home");
      const bin = path.join(home, ".local", "bin");
      const settings = path.join(home, ".codex");
      for (const folder of [bin, settings]) fs.mkdirSync(folder, { recursive: true });
      fs.symlinkSync(program, path.join(bin, "codex"));
      fs.writeFileSync(
        path.join(settings, "config.toml"),
        `model = "gpt-6.3-astra"
model_provider = "local"

[model_providers.local]
name = "local"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
`,
      );
      const prior = { PATH: process.env.PATH, CODEX_HOME: process.env.CODEX_HOME };
      process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(
        path.delimiter,
      );
      process.env.CODEX_HOME = settings;
      return () => {
        process.env.PATH = prior.PATH;
        if (prior.CODEX_HOME === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = prior.CODEX_HOME;
        model.closeAllConnections();
        model.close();
      };
    },
    first: step({ name: "exec", input: 'text(await tools.exec_command({"cmd":"ls"}));' }),
    folder: (model) => model.folder,
    change: () =>
      codexPatch(
        "*** Update File: old.txt",
        "@@",
        "-one",
        "+two",
        "*** Add File: new.txt",
        "+new",
        "*** Delete File: gone.txt",
      ),
    limit: /Changes made by commands or other apps are not undone/,
    remove: () => codexPatch("*** Delete File: gone.txt"),
  },
};

async function check(name, { profile, relaunch, shot }) {
  const agent = AGENTS[name];
  const program = agent.find();
  if (!program) {
    console.log(`SKIPPED: ${name} is not installed.`);
    return;
  }
  console.log(name, execFileSync(program, ["--version"], { encoding: "utf8" }).trim());
  const model = await agent.startModel();
  const restore = agent.setUp({ profile, program, model });
  let page;
  let app;
  try {
    ({ page } = await relaunch());
    const { status } = await page.evaluate(async (id) => {
      const api = window.electronAPI;
      const { agents } = await api.addConnectedAgent({ program: id });
      const added = agents.find((entry) => entry.program === id);
      await api.setConnectedAgentNewSession({ agentId: added.id, choices: {} });
      await api.checkConnectedAgent({ id: added.id });
      return (await api.getConnectedAgents()).agents.find((entry) => entry.id === added.id);
    }, name);
    assert.equal(status.state, "ready", status.message);
    ({ page, app } = await relaunch());
    page.setDefaultTimeout(15_000);
    await page.getByRole("button", { name: "New session" }).first().click();
    const access = page.getByRole("button", { name: /access|approval/i });
    await access.filter({ visible: true }).last().click();
    await page.getByRole("menuitemradio", { name: /Full access/ }).click();
    const sure = page.getByRole("button", { name: "Confirm" }).first();
    await sure.waitFor({ timeout: 4_000 }).then(
      () => sure.press("Enter"),
      () => {},
    );

    let turns = 0;
    const send = async (text, { deletes = false } = {}) => {
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press("Enter");
      turns += 1;
      if (deletes) await page.getByRole("button", { name: "Allow once" }).click();
      // Counted at the model. A card nobody expects would keep the turn from ending.
      for (let tries = 0; model.finished < turns; tries += 1) {
        assert.ok(tries < 200, `${name} did not finish turn ${turns}`);
        await page.waitForTimeout(100);
      }
      await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
    };
    await send(agent.first);
    const folder = agent.folder(model);
    assert.ok(folder && fs.existsSync(folder), `${name} names the folder it works in`);
    // The person's own Trash is not for test files.
    await app.evaluate(({ shell }, root) => {
      const { realpathSync, rmSync } = process.getBuiltinModule("node:fs");
      shell.trashItem = async (target) => {
        if (!realpathSync(target).startsWith(`${realpathSync(root)}/`)) {
          throw new Error(`Outside the test folder: ${target}`);
        }
        rmSync(target);
      };
    }, folder);
    const file = (entry) => path.join(folder, entry);
    const read = (entry) =>
      fs.existsSync(file(entry)) ? fs.readFileSync(file(entry), "utf8") : "";
    fs.writeFileSync(file("old.txt"), "one\n");
    fs.writeFileSync(file("gone.txt"), "bye\n");

    await send(agent.change(file), { deletes: name === "codex" });
    assert.deepEqual([read("old.txt"), read("new.txt")], ["two\n", "new\n"]);
    const undo = page.locator(".turn-outputs-undo").last();
    await undo.waitFor();
    await undo.scrollIntoViewIfNeeded();
    await shot(`${name}-1-line`);
    await undo.click();
    await page.locator(".turn-undo-confirm-note").getByText(agent.limit).waitFor();
    await shot(`${name}-2-confirm`);
    await page.getByRole("button", { name: "Undo changes" }).click();
    await page.locator(".turn-outputs-undone").last().waitFor();
    assert.deepEqual([read("old.txt"), read("new.txt"), read("gone.txt")], ["one\n", "", "bye\n"]);
    if (name === "opencode") assert.ok(fs.existsSync(file("by-command.txt")));
    await shot(`${name}-3-undone`);

    // The agent hears what was put back with the next message.
    if (agent.remove) {
      await send(agent.remove(), { deletes: true });
      assert.equal(read("gone.txt"), "");
      await page.getByText("Deleted 1 file").last().waitFor();
      await shot(`${name}-4-deleted`);
      await page.locator(".turn-outputs-undo").last().click();
      await page.getByRole("button", { name: "Undo changes" }).click();
      await page.locator(".turn-outputs-undone").nth(1).waitFor();
      assert.equal(read("gone.txt"), "bye\n");
    }
    if (agent.helper) {
      // Its helper has a turn of its own at the model.
      turns += 1;
      await send(agent.helper(file));
      assert.equal(read("helper.txt"), "x");
    }
    assert.match(model.heard, /Files the user put back/, "The next message says what was undone");
    console.log(`${name}: Undo put back every file it changed.`);
  } catch (error) {
    if (page) await shot(`${name}-failure`).catch(() => {});
    throw error;
  } finally {
    restore();
  }
}

export default async function (context) {
  const only = process.env.COWORK_QA_AGENT;
  for (const name of Object.keys(AGENTS)) if (!only || only === name) await check(name, context);
}
