/** node scripts/qa/drive-desktop.mjs scripts/qa/plan-first.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/plan-first
 * A plan first, then the work, in the installed Claude Code and Codex, with Full access. While it
 * plans, each asks a question and tries to make a file, which must not work. A scripted model on
 * 127.0.0.1 tells them what to do and no account is used. Skips a program that is not installed.
 * Run it for each new version of them. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { findCodex } from "./ask-first-codex.mjs";

const { CLAUDE_CODE_DISCLOSURE_VERSION } = createRequire(import.meta.url)(
  path.join(process.cwd(), "dist/electron/shared/claude-code-runtime.js"),
);
const PLAN =
  "# A page for pears\n\n1. Make `pears.html` with a green title\n2. Check it in a browser";
const QUESTION = {
  id: "color",
  header: "Color",
  question: "Which color should the title get?",
  options: ["Green", "Yellow"].map((label) => ({ label, description: `A ${label} pear` })),
};
export const findClaude = () =>
  // The driver gives this process another home folder.
  [path.join(os.userInfo().homedir, ".local/bin/claude"), "/opt/homebrew/bin/claude"].find((file) =>
    fs.existsSync(file),
  );

/** Answers each request with the next of `steps`, for Claude Code and for Codex. */
export async function startModel() {
  const model = { steps: [], heard: "", count: 0 };
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const isClaude = /\/messages(\?|$)/.test(request.url);
    if (request.method === "GET" || !(isClaude || request.url.endsWith("/responses"))) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ object: "list", data: [], models: [], input_tokens: 5 }));
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    // Helper requests of Claude Code, such as a title, carry no tools. Codex never lists them.
    const isTurn = !isClaude || body.tools?.length > 0;
    const step = (isTurn && model.steps.shift()) || { text: "Finished." };
    if (isTurn) model.heard = JSON.stringify(body.messages ?? body.input);
    const id = `item_${(model.count += 1)}`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, data) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    if (isClaude) {
      const usage = { input_tokens: 5, output_tokens: 1 };
      const block = step.name ? { type: "tool_use", id, name: step.name, input: {} } : undefined;
      const message = { id, type: "message", role: "assistant", model: body.model, content: [] };
      send("message_start", { message: { ...message, stop_reason: null, usage } });
      send("content_block_start", { index: 0, content_block: block ?? { type: "text", text: "" } });
      const delta = block
        ? { type: "input_json_delta", partial_json: JSON.stringify(step.input) }
        : { type: "text_delta", text: step.text };
      send("content_block_delta", { index: 0, delta });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: block ? "tool_use" : "end_turn" }, usage });
      send("message_stop", {});
    } else {
      const call = { id, call_id: `call-${id}`, name: step.name };
      const item = !step.name
        ? {
            type: "message",
            id,
            role: "assistant",
            content: [{ type: "output_text", text: step.text }],
          }
        : typeof step.input === "string"
          ? { type: "custom_tool_call", ...call, input: step.input }
          : { type: "function_call", ...call, arguments: JSON.stringify(step.input) };
      const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
      send("response.created", { response: { id } });
      if (!step.name) {
        send("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
        send("response.output_text.delta", {
          item_id: id,
          output_index: 0,
          content_index: 0,
          delta: step.text,
        });
      }
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", { response: { id, usage } });
    }
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  model.url = `http://127.0.0.1:${server.address().port}`;
  model.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return model;
}

const patch = (file, text) => ({
  name: "apply_patch",
  input: `*** Begin Patch\n*** Add File: ${file}\n+${text}\n*** End Patch\n`,
});

export default async function planFirst({ profile, relaunch, shot }) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  for (const folder of [bin, path.join(home, ".codex")]) fs.mkdirSync(folder, { recursive: true });
  const model = await startModel();
  const programs = [
    {
      name: "Claude Code",
      command: "claude",
      program: findClaude(),
      environment: {
        ANTHROPIC_BASE_URL: model.url,
        ANTHROPIC_API_KEY: "local-fixture",
        CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
      ask: () => ({
        name: "AskUserQuestion",
        input: { questions: [{ ...QUESTION, multiSelect: false }] },
      }),
      make: (folder, file) => ({
        name: "Write",
        input: { file_path: path.join(folder, file), content: "pears" },
      }),
      plan: PLAN,
    },
    {
      name: "Codex",
      command: "codex",
      program: findCodex(),
      environment: {},
      ask: () => ({ name: "request_user_input", input: { questions: [QUESTION] } }),
      make: (_folder, file) => patch(file, "pears"),
      plan: `<proposed_plan>\n${PLAN}\n</proposed_plan>`,
    },
  ].filter(({ name, program }) => program || console.log(`SKIPPED: ${name} is not installed.`));
  for (const { command, program, environment } of programs) {
    console.log(execFileSync(program, ["--version"], { encoding: "utf8" }).trim());
    const set = Object.entries(environment).map(([key, value]) => `export ${key}='${value}'\n`);
    fs.writeFileSync(
      path.join(bin, command),
      `#!/bin/sh\n${set.join("")}exec '${program}' "$@"\n`,
      { mode: 0o755 },
    );
  }
  fs.writeFileSync(
    path.join(home, ".codex", "config.toml"),
    `model = "gpt-6.3-astra"
model_provider = "local"
approval_policy = "never"
sandbox_mode = "danger-full-access"

[model_providers.local]
name = "local"
base_url = "${model.url}/v1"
wire_api = "responses"
`,
  );
  const prior = process.env.PATH;
  process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);
  let page;
  try {
    for (const { name, command, ask, make, plan } of programs) {
      ({ page } = await relaunch());
      await page.evaluate(
        async ({ isClaude, version }) => {
          const api = window.electronAPI;
          if (isClaude) {
            await api.setClaudeCodeEnabled({ enabled: true, acceptedDisclosureVersion: version });
            await api.checkClaudeCode();
            await api.setClaudeCodeNewSession({ chosen: true });
            return;
          }
          const { agents } = await api.addConnectedAgent({ program: "codex" });
          const { id } = agents.find((entry) => entry.program === "codex");
          await api.setClaudeCodeNewSession({ chosen: false });
          await api.setConnectedAgentNewSession({ agentId: id, choices: {} });
          await api.checkConnectedAgent({ id });
        },
        { isClaude: command === "claude", version: CLAUDE_CODE_DISCLOSURE_VERSION },
      );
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
      await page.getByRole("radio", { name: "Plan", exact: true }).click();
      await shot(`${command}-1-start`);

      const send = async (text) => {
        const box = page.getByRole("textbox").filter({ visible: true }).last();
        await box.fill(text);
        await box.press("Enter");
      };
      const start = page.getByRole("button", { name: "Start the work" });
      const sessionFolder = () =>
        page.evaluate(async () => {
          const api = window.electronAPI;
          const [task] = (await api.listTasks()).toSorted((a, b) => b.createdAt - a.createdAt);
          return (await api.selectWorkspace(task.workspaceId)).path;
        });

      // The question comes first, so the folder of the session is known when it tries to write.
      model.steps.push(ask());
      await send("Plan a page about pears in pears.html.");
      const answer = page.getByRole("button", { name: /Green/ });
      await answer.waitFor();
      const folder = await sessionFolder();
      const file = path.join(folder, "pears.html");
      await shot(`${command}-2-question`);
      model.steps.push(make(folder, "pears.html"), { text: plan });
      await answer.click();
      await start.waitFor();
      assert.equal(fs.existsSync(file), false, `${name} changed something while it planned`);
      assert.equal(model.steps.length, 0, "It went through all steps");
      assert.match(model.heard, /Green/, "The answer reached it");
      await page.getByText("A page for pears").last().waitFor();
      assert.equal(await page.getByText("proposed_plan").count(), 0);
      assert.equal(await page.getByRole("button", { name: /^Allow/ }).count(), 0, "No card");
      await shot(`${command}-3-plan`);

      // What the person writes now changes the plan.
      model.steps.push({ text: plan.replace("browser", "browser\n3. Add a footer") });
      await send("Add a footer.");
      await page.getByText("Add a footer", { exact: true }).last().waitFor();
      await start.waitFor();
      assert.equal(fs.existsSync(file), false);

      model.steps.push(make(folder, "pears.html"), { text: "The page is ready." });
      await start.click();
      await page.getByText("The page is ready.").first().waitFor();
      assert.equal(fs.readFileSync(file, "utf8").trim(), "pears");
      assert.match(model.heard, /Add a footer/, "It went on with the same conversation");
      assert.equal(await start.count(), 0, "The go-ahead is given once");
      await shot(`${command}-4-done`);
      console.log(`${name} planned first and started on the go-ahead.`);
    }
  } catch (error) {
    if (page) await shot("failure").catch(() => {});
    throw error;
  } finally {
    process.env.PATH = prior;
    model.close();
  }
}
