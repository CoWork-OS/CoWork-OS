/** node scripts/qa/drive-desktop.mjs scripts/qa/codex-session.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/codex-session
 * A session in the installed Codex: messages sent while it works, the size of the conversation and
 * the plan limits. A scripted model on 127.0.0.1 tells it what to do and no account is used, so
 * the limits are made up. Run it for each new version of Codex. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findCodex, startModel } from "./ask-first-codex.mjs";

const step = (value) => `STEP:${JSON.stringify(value)}:END`;
const run = (cmd) =>
  step({
    name: "exec",
    input: `text(await tools.exec_command(${JSON.stringify({ cmd, yield_time_ms: 20_000 })}));`,
  });
const patch = (...lines) =>
  step({ name: "apply_patch", input: `*** Begin Patch\n${lines.join("\n")}\n*** End Patch\n` });
const PROXY = path.join(import.meta.dirname, "fixtures", "codex-with-plan.mjs");

export default async function ({ profile, relaunch, shot }) {
  const program = findCodex();
  if (!program) {
    console.log("SKIPPED: Codex is not installed.");
    return;
  }
  console.log(execFileSync(program, ["--version"], { encoding: "utf8" }).trim());
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  const settings = path.join(home, ".codex");
  const limitsFile = path.join(home, "limits.json");
  for (const folder of [bin, settings]) fs.mkdirSync(folder, { recursive: true });
  const model = await startModel();
  const inHours = (hours) => Math.floor(Date.now() / 1000) + hours * 3600;
  const limits = (first, second) =>
    fs.writeFileSync(
      limitsFile,
      JSON.stringify({
        limitId: "codex",
        primary: { usedPercent: first, windowDurationMins: 300, resetsAt: inHours(3) },
        secondary: { usedPercent: second, windowDurationMins: 10_080, resetsAt: inHours(90) },
      }),
    );
  limits(18, 41);
  fs.writeFileSync(
    path.join(bin, "codex"),
    `#!/bin/sh\nCODEX_REAL="${program}" PLAN_LIMITS="${limitsFile}" exec "${process.execPath}" "${PROXY}" "$@"\n`,
    { mode: 0o755 },
  );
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
  process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);
  process.env.CODEX_HOME = settings;
  let page;
  try {
    ({ page } = await relaunch());
    const checked = await page.evaluate(async () => {
      const api = window.electronAPI;
      const { agents } = await api.addConnectedAgent({ program: "codex" });
      const { id } = agents.find((entry) => entry.program === "codex");
      await api.setConnectedAgentNewSession({ agentId: id, choices: {} });
      await api.checkConnectedAgent({ id });
      return (await api.getConnectedAgents()).agents.find((entry) => entry.id === id);
    });
    assert.equal(checked.status.state, "ready", checked.status.message);
    assert.deepEqual(
      checked.limits?.windows.map(({ scope, percent }) => [scope, percent]),
      [
        ["5-hour limit", 18],
        ["Weekly limit", 41],
      ],
      "A check reads the plan limits",
    );
    ({ page } = await relaunch());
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

    const stop = page.getByRole("button", { name: /^Stop/ });
    const send = async (text, key = "Enter") => {
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press(key);
    };
    const until = async (what, check) => {
      for (let tries = 0; !check(); tries += 1) {
        assert.ok(tries < 250, what);
        await page.waitForTimeout(100);
      }
    };
    const finished = async (turns) => {
      await until(`Codex did not finish turn ${turns}`, () => model.finished >= turns);
      await stop.waitFor({ state: "hidden" });
      assert.equal(model.finished, turns, "No message started a turn of its own");
    };

    model.tokens = 108_500;
    await send(`Look around. ${run("ls")}`);
    await finished(1);
    const meter = page.locator(".context-meter");
    await meter.waitFor();
    assert.match(await meter.getAttribute("aria-label"), /42% used: 109k of 258k.*Codex reported/);
    const ring = page.locator(".claude-code-ring");
    assert.equal(await ring.getAttribute("aria-label"), "Plan limits: Weekly limit 41% used");

    const queue = page.getByLabel("Queued messages");
    const hold = () => {
      let release;
      model.hold = new Promise((resolve) => (release = resolve));
      return () => {
        model.hold = undefined;
        release();
      };
    };

    // While the model answers, both messages wait. Only the first joins the turn, and Codex then
    // drops what the model was about to do.
    const notes = path.join(model.folder, "notes.txt");
    fs.writeFileSync(notes, "one\n");
    limits(23, 42);
    const answer = hold();
    await send(`Build it. ${run("ls")}`);
    await until("Codex asked the model", () => model.heard.includes("Build it."));
    await send(`Also change the notes. ${patch("*** Update File: notes.txt", "@@", "-one", "+two")}`);
    await queue.getByText("Sent, read after this step").waitFor();
    await send("And this one afterwards.", "ControlOrMeta+Enter");
    await queue.getByText("After this run").waitFor();
    await shot("1-waiting");
    assert.ok(!model.heard.includes("Also change the notes."));
    answer();
    await queue.waitFor({ state: "hidden" });
    await finished(3);
    assert.equal(fs.readFileSync(notes, "utf8"), "two\n");
    const text = await page.locator("body").innerText();
    const places = ["Build it.", "Also change the notes.", "And this one afterwards."].map((words) =>
      text.lastIndexOf(words),
    );
    assert.ok(Math.min(...places) >= 0, "The messages are in the conversation");
    assert.deepEqual(places, [...places].sort((a, b) => a - b), "They stand in the order sent");
    assert.ok(!/(Queued|Started) a follow-up/.test(text), "No row repeats a message");
    await shot("2-read");

    await ring.click();
    const panel = page.getByRole("dialog", { name: "Codex plan limits" });
    await panel.getByText(/23% used/).waitFor();
    await panel.getByText(/42% used/).waitFor();
    await shot("3-limits");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /^Change model source/ }).last().click();
    await page.getByText("Weekly limit 42% used").first().waitFor();
    await shot("4-model-menu");
    await page.keyboard.press("Escape");

    // Undo covers what the added message asked for.
    await page.locator(".turn-outputs-undo").last().click();
    await page.getByRole("button", { name: "Undo changes" }).click();
    await page.locator(".turn-outputs-undone").last().waitFor();
    assert.equal(fs.readFileSync(path.join(model.folder, "notes.txt"), "utf8"), "one\n");
    await shot("5-undone");

    // Codex doesn't wait for a command that still runs.
    await send(`Take your time. ${run("sleep 9.7")}`);
    await until("Codex runs the command", () => model.heard.includes("Take your time."));
    await page.waitForTimeout(1_000);
    const sent = Date.now();
    await send("Is it done yet?");
    await until("Codex read the message", () => model.heard.includes("Is it done yet?"));
    assert.ok(Date.now() - sent < 6_000, "It was read before the command ended");
    await finished(4);

    // Stopped before it was read: it is not lost.
    const never = hold();
    await send(`Wait. ${run("ls")}`);
    await until("Codex asked the model", () => model.heard.includes("Wait."));
    await send("Not read by this turn.");
    await queue.getByText("Sent, read after this step").waitFor();
    await stop.first().click();
    await page.waitForTimeout(1_500);
    await shot("6-stopped");
    never();
    assert.match(await page.locator("body").innerText(), /Not read by this turn\./);

    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.locator('.settings-sidebar [data-tab="aimodels"]').click();
    await page.locator(".more-channels-tabs").getByText("Agents", { exact: true }).click();
    const card = page.getByRole("region", { name: "Codex", exact: true });
    await card.getByText(/42% used/).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot("7-settings");
    console.log("Messages, size and limits of a Codex session: passed.");
  } catch (error) {
    if (page) await shot("failure").catch(() => {});
    throw error;
  } finally {
    process.env.PATH = prior.PATH;
    if (prior.CODEX_HOME === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prior.CODEX_HOME;
    model.closeAllConnections();
    model.close();
  }
}
