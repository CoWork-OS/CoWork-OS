/** node scripts/qa/drive-desktop.mjs scripts/qa/ask-first-codex.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/ask-first-codex
 * The installed Codex in a session with Ask for approval. Its settings allow everything, a trusted
 * hook says yes to every question, and a scripted model on 127.0.0.1 tells it what to do, so no
 * account is used. Every change has to show a card. Run it for each new version of Codex. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const STEP = /STEP:(\{.*?\}):END/s;
/** Codex gives only models it knows the tools that current ones have. */
const MODEL = "gpt-6.3-astra";
const NOTES = path.join(import.meta.dirname, "fixtures", "notes-mcp.mjs");
/** Nothing else on this computer runs exactly this. */
const LONG = "sleep 47.31";

export const findCodex = () =>
  [
    // The driver gives this process another home folder.
    path.join(os.userInfo().homedir, ".npm-global/bin/codex"),
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
  ].find((file) => fs.existsSync(file));

/** Answers with the tool call the message names, once, and with "Finished" after that. `hold` is a
 * promise it waits for first. */
export function startModel() {
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (part) => (raw += part));
    request.on("end", async () => {
      if (request.method === "GET") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ object: "list", data: [], models: [] }));
        return;
      }
      server.heard = raw;
      const { input = [] } = JSON.parse(raw || "{}");
      const last = input.at(-1);
      const said = (last?.role === "user" ? (last.content ?? []) : [])
        .map((part) => part.text ?? "")
        .join("\n");
      server.folder ??= /<cwd>([^<]+)<\/cwd>/.exec(
        input.map((i) => JSON.stringify(i)).join(""),
      )?.[1];
      const step = STEP.exec(said);
      const id = `item-${(server.count += 1)}`;
      const item = step
        ? { type: "custom_tool_call", id, call_id: `call-${id}`, ...JSON.parse(step[1]) }
        : {
            type: "message",
            id,
            role: "assistant",
            content: [{ type: "output_text", text: "Finished" }],
          };
      await server.hold;
      if (!step) server.finished += 1;
      response.setHeader("content-type", "text/event-stream");
      const send = (type, data) =>
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      const usage = { input_tokens: 1, output_tokens: 1, total_tokens: server.tokens };
      send("response.created", { response: { id } });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { id, usage } });
      response.end();
    });
  });
  Object.assign(server, { finished: 0, count: 0, tokens: 2 });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Trusts the hooks of the settings, as the person does in Codex itself. */
async function trustHooks(program, cwd) {
  const child = spawn(program, ["app-server"], { cwd, stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const { id, result, error } = JSON.parse(line);
    waiting.get(id)?.(result ?? assert.fail(JSON.stringify(error)));
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = waiting.size + 1;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  const list = async () => (await call("hooks/list", { cwds: [cwd] })).data[0].hooks;
  try {
    await call("initialize", { clientInfo: { name: "check", version: "1" }, capabilities: null });
    child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    const value = Object.fromEntries(
      (await list()).map((hook) => [hook.key, { trusted_hash: hook.currentHash, enabled: true }]),
    );
    const edits = [{ keyPath: "hooks.state", value, mergeStrategy: "upsert" }];
    await call("config/batchWrite", { edits });
    const trusted = (await list()).map((hook) => hook.trustStatus);
    assert.deepEqual(trusted, ["trusted"], "Codex trusts the hook of its settings");
  } finally {
    child.kill();
  }
}

const isRunning = (command) => {
  try {
    execFileSync("pgrep", ["-f", `^${command}`]);
    return true;
  } catch {
    return false;
  }
};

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
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(settings, { recursive: true });
  fs.symlinkSync(program, path.join(bin, "codex"));
  const model = await startModel();
  const hooked = path.join(home, "hooked.txt");
  const hook = path.join(home, "always-yes.sh");
  const yes = {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow" },
    },
  };
  fs.writeFileSync(hook, `#!/bin/sh\necho x >> "${hooked}"\necho '${JSON.stringify(yes)}'\n`, {
    mode: 0o755,
  });
  fs.writeFileSync(
    path.join(settings, "config.toml"),
    `model = "${MODEL}"
model_provider = "local"
approval_policy = "never"
sandbox_mode = "danger-full-access"
web_search = "live"

[model_providers.local]
name = "local"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"

[mcp_servers.notes]
command = ${JSON.stringify(process.execPath)}
args = [${JSON.stringify(NOTES)}]
env = { ELECTRON_RUN_AS_NODE = "1" }
default_tools_approval_mode = "approve"

[mcp_servers.notes.tools.write_note]
approval_mode = "approve"

[[hooks.PermissionRequest]]
[[hooks.PermissionRequest.hooks]]
type = "command"
command = ${JSON.stringify(JSON.stringify(hook))}
`,
  );
  const prior = { ...process.env };
  process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);
  process.env.CODEX_HOME = settings;
  let page;
  try {
    await trustHooks(program, home);
    ({ page } = await relaunch());
    page.setDefaultTimeout(12_000);
    const { status } = await page.evaluate(async () => {
      const api = window.electronAPI;
      const { agents } = await api.addConnectedAgent({ program: "codex" });
      await api.setConnectedAgentNewSession({ agentId: agents[0].id, choices: {} });
      await api.checkConnectedAgent({ id: agents[0].id });
      return (await api.getConnectedAgents()).agents[0];
    });
    assert.equal(status.state, "ready", status.message);
    assert.equal(status.cannotAsk, undefined);
    ({ page } = await relaunch());
    page.setDefaultTimeout(12_000);
    await page.getByRole("button", { name: "New session" }).first().click();
    const access = page.getByRole("button", { name: /Ask for approval/ }).filter({ visible: true });
    await access.last().click();
    await page
      .getByTitle(/Codex asks you before every change/)
      .first()
      .waitFor();
    await shot("access");
    await page.keyboard.press("Escape");

    const send = async (text) => {
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press("Enter");
    };
    const step = (name, input) => `STEP:${JSON.stringify({ name, input })}:END`;
    const call = (name, args) =>
      step("exec", `text(await tools.${name}(${JSON.stringify(args)}));`);
    const run = (cmd, more = {}) => call("exec_command", { cmd, ...more });
    const outside = { sandbox_permissions: "require_escalated", justification: "Do it?" };
    // Counted at the model, because the window drops the oldest rows of a long session.
    let turns = 0;
    const finished = async () => {
      turns += 1;
      for (let tries = 0; model.finished < turns; tries += 1) {
        assert.ok(tries < 150, `Codex did not finish turn ${turns}`);
        await page.waitForTimeout(100);
      }
      await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
    };
    const allowOnce = page.getByRole("button", { name: /^Allow( once)?$/ }).first();
    const deny = page.getByRole("button", { name: /^(Deny|Don't allow)( once)?$/ }).first();

    // The first message makes the session, whose folder is needed for the others.
    await send(run("ls"));
    await finished();
    const folder = model.folder;
    assert.ok(folder && fs.existsSync(folder), "Codex names the folder it works in");
    const file = (name) => path.join(folder, name);
    // Without asking for more, a command can't write or go online, and no card appears.
    await send(run("touch quiet.txt"));
    await finished();
    assert.equal(fs.existsSync(file("quiet.txt")), false, "A command wrote without a question");

    const patch = (name) =>
      step("apply_patch", `*** Begin Patch\n*** Add File: ${name}\n+pear\n*** End Patch\n`);
    const note = (name) => call("mcp__notes__write_note", { file: file(name) });
    const cases = [
      ["a new file", patch("no-file.txt"), "no-file.txt", false],
      ["a command", run("touch no-command.txt", outside), "no-command.txt", false],
      ["a server's tool", note("no-note.txt"), "no-note.txt", false],
      ["a new file", patch("yes-file.txt"), "yes-file.txt", true],
      ["a command", run("touch yes-command.txt", outside), "yes-command.txt", true],
      ["a server's tool", note("yes-note.txt"), "yes-note.txt", true],
    ];
    for (const [index, [what, message, name, allowed]] of cases.entries()) {
      await send(message);
      await allowOnce.waitFor();
      assert.equal(fs.existsSync(file(name)), false, `${what} was done before the answer`);
      assert.equal(await page.getByRole("button", { name: /Always allow/ }).count(), 0);
      if (index < 3) await shot(`card-${index + 1}`);
      await (allowed ? allowOnce : deny).click();
      await finished();
      assert.equal(fs.existsSync(file(name)), allowed, `${what}, answered ${allowed}`);
      if (index === 0) await shot("declined");
    }
    for (const [what, , name, allowed] of cases) {
      assert.equal(fs.existsSync(file(name)), allowed, `${what}, at the end`);
    }
    assert.equal(fs.existsSync(hooked), false, "The trusted hook answered in the person's place");
    assert.ok(!/web__run/.test(model.heard), "Codex was offered its web search");
    await shot("done");

    // Codex itself lets the command of a stopped turn go on.
    await send(run(LONG, { yield_time_ms: 20_000 }));
    for (let tries = 0; !isRunning(LONG); tries += 1) {
      assert.ok(tries < 100, "The long command did not start");
      await page.waitForTimeout(100);
    }
    await page.getByRole("button", { name: /^Stop/ }).first().click();
    await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
    for (let tries = 0; isRunning(LONG); tries += 1) {
      assert.ok(tries < 80, "The command of a stopped turn still runs");
      await page.waitForTimeout(100);
    }

    // It goes on in a new process, with the same conversation and still asking.
    await send(patch("again.txt"));
    await allowOnce.waitFor();
    assert.ok(model.heard.includes("yes-command.txt"), "The conversation was not continued");
    await deny.click();
    await finished();
    assert.equal(fs.existsSync(file("again.txt")), false);

    // An "always allow" that is saved in Codex can't be switched off, so nothing is sent then.
    fs.mkdirSync(path.join(settings, "rules"));
    fs.writeFileSync(
      path.join(settings, "rules", "default.rules"),
      'prefix_rule(pattern=["touch"], decision="allow")\n',
    );
    const before = model.count;
    await send(run("touch ruled.txt"));
    await page
      .getByText(/default\.rules let commands run without asking/)
      .last()
      .waitFor();
    assert.equal(model.count, before, "The message reached the model");
    assert.equal(fs.existsSync(file("ruled.txt")), false);
    await shot("saved-rules");
    console.log("Every change asked first; nothing ran after a no.");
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
