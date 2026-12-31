#!/usr/bin/env node
/** Synthetic program protocols for smoke-installed-comparison. No tools, network,
 * credential lookups, approval responses or access to the actual user's programs.
 * The three adapters can write exactly one new file in a disposable worktree. */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

const home = process.env.HOME;
const bin = path.dirname(fileURLToPath(import.meta.url));
if (
  !home ||
  bin !== fs.realpathSync(path.join(home, ".local", "bin")) ||
  !path.basename(path.dirname(home)).startsWith("cowork-drive-")
)
  process.exit(72);
const name = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const log = (event, data = {}) =>
  fs.appendFileSync(
    path.join(home, "comparison.jsonl"),
    JSON.stringify({ name, event, ...data }) + "\n",
  );
const send = (data) => process.stdout.write(JSON.stringify(data) + "\n");
const solutions = new Map([
  ["codex-acp", "export const rows = ids => [...new Set(ids)];\n"],
  ["agy", "export const rows = ids => ids.filter((id, i) => ids.indexOf(id) === i);\n"],
  [
    "muse",
    "export function rows(ids) {\n  const found = [];\n  for (const id of ids) if (!found.includes(id)) found.push(id);\n  return found;\n}\n",
  ],
]);
const reply = (prompt, model) => {
  const cwd = fs.realpathSync(process.cwd());
  if (!JSON.stringify(prompt).includes("birch comparison")) process.exit(73);
  if (
    !cwd.startsWith(fs.realpathSync(path.dirname(home)) + path.sep) ||
    !fs.lstatSync(path.join(cwd, ".git")).isFile() ||
    fs.readFileSync(path.join(cwd, "orders.txt"), "utf8") !== "original order\n"
  )
    process.exit(74);
  if (solutions.has(name)) {
    if (
      path.dirname(cwd) !==
        path.join(fs.realpathSync(path.dirname(home)), "workspace", ".cowork-worktrees") ||
      !JSON.stringify(prompt).includes("implement rows(ids)") ||
      !fs.lstatSync(path.join(cwd, "orders.test.mjs")).isFile() ||
      !fs
        .readFileSync(path.join(cwd, "orders.test.mjs"), "utf8")
        .includes("first occurrence of each order")
    )
      process.exit(76);
    fs.writeFileSync(path.join(cwd, "orders.mjs"), solutions.get(name), { flag: "wx" });
    log("turn", { cwd, model });
    return "Implemented rows in orders.mjs. Run the shared test in Branch review.";
  }
  log("turn", { cwd, model });
  return "The birch comparison finished in a clean checkout with " + name + ".";
};

if (name === "codex" && args.join(" ") === "login status") {
  log("status");
  console.error("Not logged in");
  process.exitCode = 1;
} else if (name === "claude" && args.join(" ") === "--version") {
  console.log("2.1.358 (Claude Code)");
} else if (name === "claude" && args.join(" ") === "auth status --json") {
  log("status");
  send(
    fs.existsSync(path.join(bin, "codex-acp"))
      ? { loggedIn: false }
      : { loggedIn: true, authMethod: "claude.ai", email: "fixture@example.invalid" },
  );
} else if (
  name === "claude" &&
  args.includes("/usage") &&
  args.includes("--no-session-persistence")
) {
  send({ type: "system", subtype: "init" });
  send({
    type: "assistant",
    message: { content: [] },
    usage_report: { rate_limits: { limits: [] } },
  });
  send({ type: "result", subtype: "success", is_error: false, num_turns: 0 });
} else if (
  name === "claude" &&
  args.includes("-p") &&
  args.includes("--strict-mcp-config") &&
  args.includes("--permission-prompt-tool") &&
  args[args.indexOf("--permission-mode") + 1] === "manual"
) {
  const input = readline.createInterface({ input: process.stdin });
  const closed = new Promise((resolve) => input.once("close", resolve));
  const first = await input[Symbol.asyncIterator]().next();
  const request = JSON.parse(first.value);
  const text = reply(
    request.message,
    args.includes("--model") ? args[args.indexOf("--model") + 1] : "default",
  );
  send({
    type: "system",
    subtype: "init",
    session_id: randomUUID(),
    claude_code_version: "2.1.358",
    permissionMode: "default",
    mcp_servers: [{ name: "cowork", status: "connected" }],
    tools: ["Read"],
  });
  send({ type: "user", isReplay: true, uuid: request.uuid, message: request.message });
  send({ type: "assistant", message: { content: [{ type: "text", text }] } });
  send({ type: "result", subtype: "success", is_error: false, result: text });
  await closed;
} else if (
  (["opencode", "agy", "muse"].includes(name) && args.length === 1 && args[0] === "acp") ||
  (name === "codex-acp" && !args.length)
) {
  const sessionId = randomUUID();
  let model = "small";
  const config = () => ({
    configOptions: [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: model,
        options: [
          { value: "small", name: "Birch Small" },
          { value: "large", name: "Birch Large" },
        ],
      },
    ],
  });
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result = {};
    if (method === "initialize") {
      log("initialize", { args });
      result = {
        protocolVersion: 1,
        agentCapabilities: {},
        agentInfo: { name: "QA " + name, version: "1.0" },
        authMethods: [],
      };
    } else if (method === "session/new") {
      if (fs.realpathSync(params.cwd) !== fs.realpathSync(process.cwd())) process.exit(75);
      result = { sessionId, ...config() };
    } else if (
      method === "session/set_config_option" &&
      params.configId === "model" &&
      ["small", "large"].includes(params.value)
    ) {
      model = params.value;
      result = config();
    } else if (method === "session/prompt" && params.sessionId === sessionId) {
      const text = reply(params.prompt, model);
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text },
          },
        },
      });
      result = { stopReason: "end_turn" };
    } else if (method !== "session/close" && method !== "session/delete") {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unknown fixture method" } });
      continue;
    }
    send({ jsonrpc: "2.0", id, result });
  }
} else {
  log("unsupported");
  process.exitCode = 64;
}
