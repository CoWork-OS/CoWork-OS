/** node scripts/qa/drive-desktop.mjs scripts/qa/ask-first-agent.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/ask-first
 * The installed OpenCode in a session with Ask for approval. Its settings allow everything, and a
 * scripted model on 127.0.0.1 tells it what to do, so no account is used. Every change has to
 * show a card. Run it for each new version of OpenCode. COWORK_QA_OPENCODE names another copy than the
 * installed one. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const STEP = /STEP:(\{.*\}):END/s;
export const findOpenCode = () =>
  [
    process.env.COWORK_QA_OPENCODE,
    // The driver gives this process another home folder.
    path.join(os.userInfo().homedir, ".opencode/bin/opencode"),
    "/opt/homebrew/bin/opencode",
    "/usr/local/bin/opencode",
  ].find((file) => file && fs.existsSync(file));

/** Answers with the tool calls the message names, once, and with "Finished" after that. */
export function startModel() {
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (part) => (raw += part));
    request.on("end", () => {
      const { messages = [], tools = [] } = JSON.parse(raw || "{}");
      const last = messages.at(-1);
      server.heard = raw;
      if (tools.length > 0) {
        server.instructions = messages
          .filter(({ role }) => role === "system")
          .map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content)))
          .join("\n");
      }
      const said =
        typeof last?.content === "string"
          ? last.content
          : (last?.content ?? []).map((part) => part.text ?? "").join("\n");
      const step = last?.role === "user" && tools.length > 0 && STEP.exec(said);
      response.setHeader("content-type", "text/event-stream");
      const send = (delta, finish_reason = null) =>
        response.write(
          `data: ${JSON.stringify({
            id: "step",
            object: "chat.completion.chunk",
            created: 1,
            model: "scripted",
            choices: [{ index: 0, delta, finish_reason }],
          })}\n\n`,
        );
      if (step) {
        const calls = [JSON.parse(step[1]).steps ?? JSON.parse(step[1])].flat();
        send({
          role: "assistant",
          tool_calls: calls.map(({ name, args }, index) => ({
            index,
            id: `call-${messages.length}-${index}`,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          })),
        });
        send({}, "tool_calls");
      } else {
        if (tools.length > 0) server.finished += 1;
        send({ role: "assistant", content: "Finished" });
        send({}, "stop");
      }
      response.end("data: [DONE]\n\n");
    });
  });
  server.finished = 0;
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** A home folder with OpenCode, the scripted model and settings that allow everything but one. */
export function setUpOpenCode({ profile, program, model, second = false }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  const settings = path.join(home, ".config", "opencode");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(settings, { recursive: true });
  fs.symlinkSync(program, path.join(bin, "opencode"));
  const url = `http://127.0.0.1:${model.address().port}`;
  const allow = { "*": "allow", edit: "allow", bash: "allow", webfetch: "allow" };
  // The only thing this person forbids. It has to stay forbidden.
  const permission = { ...allow, read: { "*": "allow", "*.secret": "deny" } };
  fs.writeFileSync(
    path.join(settings, "opencode.json"),
    JSON.stringify({
      model: "local/scripted",
      small_model: "local/scripted",
      provider: {
        local: {
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: `${url}/v1`, apiKey: "none" },
          models: { scripted: { tool_call: true, limit: { context: 100_000, output: 4_000 } } },
        },
      },
      permission: allow,
      agent: { build: { permission } },
      // Version 2 itself drops the rules of "agent" when the older "mode" names the same agent.
      ...(second ? {} : { mode: { build: { permission: allow } } }),
      command: { go: { template: "$ARGUMENTS", agent: "build" } },
    }),
  );
  const prior = { ...process.env };
  Object.assign(process.env, {
    PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
  });
  return () => {
    process.env.PATH = prior.PATH;
    for (const key of ["OPENCODE_DISABLE_AUTOUPDATE", "OPENCODE_DISABLE_MODELS_FETCH"]) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
    model.closeAllConnections();
    model.close();
  };
}

export default async function ({ profile, relaunch, shot }) {
  const program = findOpenCode();
  if (!program) {
    console.log("SKIPPED: OpenCode is not installed.");
    return;
  }
  const version = execFileSync(program, ["--version"], { encoding: "utf8" }).trim();
  console.log("OpenCode", version);
  // Version 2 has other names for its tools and their input.
  const second = /^(?:opencode )?v?2\./.test(version);
  const at = (file) => (second ? { path: file } : { filePath: file });
  const model = await startModel();
  const restore = setUpOpenCode({ profile, program, model, second });
  let page;
  try {
    ({ page } = await relaunch());
    page.setDefaultTimeout(12_000);
    const { status } = await page.evaluate(async () => {
      const api = window.electronAPI;
      const { agents } = await api.addConnectedAgent({ program: "opencode" });
      await api.setConnectedAgentNewSession({ agentId: agents[0].id, choices: {} });
      await api.checkConnectedAgent({ id: agents[0].id });
      return (await api.getConnectedAgents()).agents[0];
    });
    assert.equal(status.state, "ready", status.message);
    ({ page } = await relaunch());
    page.setDefaultTimeout(12_000);
    await page.getByRole("button", { name: "New session" }).first().click();
    const access = page.getByRole("button", { name: /Ask for approval/ }).filter({ visible: true });
    await access.last().click();
    await page
      .getByTitle(/OpenCode asks you before every change/)
      .first()
      .waitFor();
    await shot("access");
    await page.keyboard.press("Escape");

    const send = async (text) => {
      const box = page.getByRole("textbox").filter({ visible: true }).last();
      await box.fill(text);
      await box.press("Enter");
    };
    const step = (name, args) => `STEP:${JSON.stringify({ name, args })}:END`;
    // Counted at the model, because the window drops the oldest rows of a long session.
    const finished = async (count) => {
      for (let tries = 0; model.finished < count; tries += 1) {
        assert.ok(tries < 150, `OpenCode did not finish turn ${count}`);
        await page.waitForTimeout(100);
      }
      await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
    };
    const allowOnce = page.getByRole("button", { name: /^Allow( once)?$/ }).first();
    const deny = page.getByRole("button", { name: /^(Deny|Don't allow)( once)?$/ }).first();

    // The first message makes the session, whose folder is needed for the others.
    await send(
      step("todowrite", { todos: [{ content: "Look", status: "pending", priority: "low" }] }),
    );
    await finished(1);
    const folder = /Working directory: ([^\n]+)/.exec(model.instructions)?.[1].trim();
    assert.ok(folder && fs.existsSync(folder), "OpenCode names the folder it works in");
    const file = (name) => path.join(folder, name);
    const write = (name) => step("write", { ...at(file(name)), content: "pear" });
    const run = (command) => step(second ? "shell" : "bash", { command, description: "A step of this check" });
    const cases = [
      ["a new file", write("no-file.txt"), "no-file.txt", false],
      ["a command", run("touch no-command.txt"), "no-command.txt", false],
      ["a command of the person's own", `/go ${write("no-slash.txt")}`, "no-slash.txt", false],
      ["a new file", write("yes-file.txt"), "yes-file.txt", true],
      ["a command", run("touch yes-command.txt"), "yes-command.txt", true],
    ];
    let answers = 1;
    for (const [index, [what, message, name, yes]] of cases.entries()) {
      await send(message);
      await allowOnce.waitFor();
      assert.equal(fs.existsSync(file(name)), false, `${what} was done before the answer`);
      assert.equal(await page.getByRole("button", { name: /Always allow/ }).count(), 0);
      if (index < 2) await shot(`card-${index + 1}`);
      await (yes ? allowOnce : deny).click();
      if (yes) await finished((answers += 1));
      // OpenCode ends its turn at a no, without a word.
      else {
        await allowOnce.waitFor({ state: "hidden" });
        await page
          .getByText(/its last request wasn't approved/)
          .last()
          .waitFor();
        await page.getByRole("button", { name: /^Stop/ }).waitFor({ state: "hidden" });
      }
      assert.equal(fs.existsSync(file(name)), yes, `${what}, answered ${yes ? "yes" : "no"}`);
      if (index === 0) await shot("declined");
    }
    // Reading in the folder needs no card: the turn ends by itself.
    await send(step("read", at(file("yes-file.txt"))));
    await finished(answers + 1);
    fs.writeFileSync(file("key.secret"), "plum-stone");
    await send(step("read", at(file("key.secret"))));
    await finished(answers + 2);
    assert.ok(!model.heard.includes("plum-stone"), "A file the person's settings deny was read");
    assert.ok(model.heard.includes("pear"), "The allowed file was read");
    for (const [what, , name, yes] of cases) {
      assert.equal(fs.existsSync(file(name)), yes, `${what}, at the end`);
    }
    await shot("done");
    console.log("Every change asked first; nothing ran after a no.");
  } catch (error) {
    if (page) await shot("failure").catch(() => {});
    throw error;
  } finally {
    restore();
  }
}
