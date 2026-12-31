/** node scripts/qa/drive-desktop.mjs scripts/qa/smoke-outside-chats.mjs --sessions=1 --theme=calm --mode=light --size=1280x900 --shots=out/outside-chats
 * Goes on with chats of a stand-in Claude Code and a stand-in Hermes Agent that began outside CoWork.
 * It uses no real program, account or record of the person. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { CLAUDE_CODE_DISCLOSURE_VERSION } = req("./dist/electron/shared/claude-code-runtime.js");
const FAKE_CLAUDE = fileURLToPath(new URL("./fixtures/outside-chat-claude.mjs", import.meta.url));
const FAKE_AGENT = fileURLToPath(
  new URL("../../src/electron/agent/connected-agents/__tests__/fake-agent.mjs", import.meta.url),
);
const TERMINAL_CHAT = "0b9bd2a6-3f0c-4d5e-8a55-6f7c1f3a2b10";
const OPEN_CHAT = "1b9bd2a6-3f0c-4d5e-8a55-6f7c1f3a2b10";
const SCRIPT_RUN = "2b9bd2a6-3f0c-4d5e-8a55-6f7c1f3a2b10";
const chunk = (sessionUpdate, text) => ({ sessionUpdate, content: { type: "text", text } });

const until = async (read, what) => {
  for (let tries = 0; tries < 150; tries += 1) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Missing: ${what}`);
};
const jsonLines = (file) =>
  fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse) : [];

export default async function ({ profile, relaunch, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  const claudeDir = path.join(home, ".claude");
  const agentLog = path.join(home, "agent.jsonl");
  fs.mkdirSync(bin, { recursive: true });
  // Chats of temporary folders are left out, and the disposable home is in one.
  fs.mkdirSync(path.join(process.cwd(), "out"), { recursive: true });
  const work = fs.realpathSync(
    fs.mkdtempSync(path.join(process.cwd(), "out", "outside-chats-work-")),
  );
  const shop = path.join(work, "orchard-shop");
  const blog = path.join(work, "orchard-blog");
  fs.mkdirSync(shop);
  fs.mkdirSync(blog);

  const record = (id, folder, said, { entrypoint = "cli", daysAgo = 1 } = {}) => {
    const dir = path.join(claudeDir, "projects", folder.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jsonl`);
    const start = Date.now() - daysAgo * 86_400_000;
    const line = ([role, text], index) => ({
      parentUuid: index ? `${id}-${index - 1}` : null,
      isSidechain: false,
      type: role,
      message: { role, content: role === "user" ? text : [{ type: "text", text }] },
      uuid: `${id}-${index}`,
      timestamp: new Date(start + index * 60_000).toISOString(),
      cwd: folder,
      sessionId: id,
      entrypoint,
    });
    const lines = said.map((entry, index) => JSON.stringify(line(entry, index)));
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
    fs.utimesSync(file, start / 1000, start / 1000);
  };
  record(TERMINAL_CHAT, shop, [
    ["user", "Make the pear counter add up on the checkout page"],
    ["assistant", "The counter skipped the **last pear**. It now adds all of them."],
    ["user", "Does it also work for an empty basket?"],
    ["assistant", "Yes. An empty basket shows `0`."],
  ]);
  record(
    OPEN_CHAT,
    blog,
    [
      ["user", "Draft the quince harvest post"],
      ["assistant", "The draft is ready."],
    ],
    { daysAgo: 3 },
  );
  record(
    SCRIPT_RUN,
    shop,
    [
      ["user", "Nightly plum report"],
      ["assistant", "Done."],
    ],
    { entrypoint: "sdk-cli" },
  );
  fs.mkdirSync(path.join(claudeDir, "sessions"));
  fs.writeFileSync(
    path.join(claudeDir, "sessions", `${process.pid}.json`),
    JSON.stringify({ sessionId: OPEN_CHAT }),
  );
  fs.mkdirSync(path.join(home, ".codex", "sessions"), { recursive: true });

  const plan = {
    load: true,
    sessionCapabilities: { list: {} },
    sessions: [
      [{ sessionId: "agent-chat", cwd: blog, title: "Plan the fig tasting", updatedAt: new Date() }],
    ],
    replay: [
      chunk("user_message_chunk", "Plan the fig tasting for spring"),
      chunk("agent_message_chunk", "Three tables, "),
      chunk("agent_message_chunk", "one kind of fig on each."),
    ],
    turns: [[{ update: chunk("agent_message_chunk", "The stand-in agent went on with it.") }]],
  };
  const launcher = (name, script, env = "") =>
    fs.writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\n${env}exec '${process.execPath}' '${script}' "$@"\n`,
      { mode: 0o755 },
    );
  launcher("claude", FAKE_CLAUDE);
  launcher("hermes", FAKE_AGENT, `export FAKE_LOG='${agentLog}' FAKE_AGENT='${JSON.stringify(plan)}'\n`);

  const prior = { ...process.env };
  process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
  try {
    const { page } = await relaunch();
    page.setDefaultTimeout(12_000);
    const dialog = page.getByRole("dialog", { name: "Continue a chat" });
    const program = (name) => dialog.getByRole("button", { name, exact: true });
    const row = (title) => dialog.getByRole("option", { name: title });
    const openList = async () => {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      await page.getByRole("combobox").last().fill("continue a chat");
      await page.getByRole("option", { name: /^Continue a chat from/ }).click();
      await dialog.waitFor();
    };
    const send = async (text) => {
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press("Enter");
    };

    // Nothing is read or started for a program that is off, and the reason leads to Settings.
    await openList();
    await dialog.getByText("Turn on Claude Code in Settings").waitFor();
    await program("Codex").click();
    await dialog.getByText("Add Codex in Settings to continue its chats here.").waitFor();
    await shot("codex-not-added");
    await program("Claude Code").click();
    await dialog.getByRole("button", { name: "Open Settings" }).click();
    await page.getByText("What CoWork OS reads, asks and refuses").first().waitFor();
    await page.evaluate(async (version) => {
      const api = window.electronAPI;
      await api.setClaudeCodeEnabled({ enabled: true, acceptedDisclosureVersion: version });
      await api.addConnectedAgent({ program: "hermes" });
    }, CLAUDE_CODE_DISCLOSURE_VERSION);

    // The list, without the run of a script.
    await openList();
    await row("pear counter").waitFor();
    assert.equal(await dialog.getByRole("option").count(), 2);
    assert.equal(await dialog.getByText("plum report").count(), 0);
    await row("quince harvest").getByText("Open in another window").waitFor();
    await shot("claude-list");
    await page.keyboard.press("ArrowDown");
    await dialog.getByText("Close it there before you write here").waitFor();
    await dialog.getByRole("combobox").fill("shop pear");
    assert.equal(await dialog.getByRole("option").count(), 1);
    await page.keyboard.press("Enter");

    // It opens with what was said, and sends nothing before the person writes.
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("An empty basket shows").waitFor();
    assert.equal(await page.getByText("Does it also work for an empty basket?").count(), 1);
    await shot("claude-session");
    assert.deepEqual(jsonLines(path.join(home, "claude.jsonl")), []);
    await send("And for a basket with only pears?");
    await page.getByText("The stand-in went on with the terminal chat.").first().waitFor();
    const [turn] = jsonLines(path.join(home, "claude.jsonl"));
    assert.equal(turn.resumed, TERMINAL_CHAT);
    assert.equal(fs.realpathSync(turn.cwd), shop);
    assert.ok(turn.message.includes("only pears") && !turn.message.includes("empty basket"));
    await shot("claude-continued");

    // Now it has a session here, which the list opens again.
    const tasks = () => page.evaluate(() => window.electronAPI.listTasks());
    const before = (await tasks()).length;
    await openList();
    await row("pear counter").getByText("In CoWork OS").waitFor();
    await row("pear counter").click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await tasks()).length, before);

    // An added agent lists its own chats, and needs Full access before it repeats one.
    await openList();
    await program("Hermes Agent").click();
    await row("fig tasting").click();
    await page.getByRole("heading", { name: "Turn on Full access?" }).waitFor();
    assert.ok(!jsonLines(agentLog).some(({ method }) => method === "session/load"));
    await shot("agent-access");
    await page.getByRole("button", { name: "Confirm" }).first().press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Three tables, one kind of fig on each.").waitFor();
    assert.ok(!jsonLines(agentLog).some(({ method }) => method === "session/prompt"));
    await send("Add a fourth table");
    await page.getByText("The stand-in agent went on with it.").first().waitFor();
    const prompt = await until(
      () => jsonLines(agentLog).find(({ method }) => method === "session/prompt"),
      "the agent's turn",
    );
    assert.equal(prompt.params.sessionId, "agent-chat");
    await shot("agent-continued");

    // A project's menu shows only its own chats.
    const menu = page.getByRole("button", { name: "Project actions for orchard-shop" });
    await menu.hover();
    await menu.click();
    await page.getByRole("menuitem", { name: "Continue a chat…" }).click();
    await row("pear counter").waitFor();
    assert.equal(await dialog.getByRole("option").count(), 1);
    await shot("project-list");
    await dialog.getByRole("button", { name: /Show all/ }).click();
    await row("quince harvest").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    // So does the model menu of a new session, for the program that is picked there.
    await page.getByRole("button", { name: "New session" }).first().click();
    const model = page.getByRole("button", { name: /^Change model source/ }).last();
    await model.click();
    const earlier = page.getByRole("button", { name: "Continue a Claude Code chat" });
    await page.getByRole("button", { name: /Open custom model picker/ }).click();
    await page.getByRole("tab", { name: "Claude Code" }).click();
    await page.getByRole("listbox", { name: "Claude Code models" }).getByRole("option").first().click();
    if (!(await earlier.isVisible())) await model.click();
    await earlier.waitFor();
    await shot("model-menu");
    await earlier.click();
    await row("quince harvest").waitFor();
    assert.equal(await program("Claude Code").getAttribute("aria-pressed"), "true");
  } finally {
    process.env.PATH = prior.PATH;
    for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) {
      if (prior[name] !== undefined) process.env[name] = prior[name];
    }
    fs.rmSync(work, { recursive: true, force: true });
  }
}
