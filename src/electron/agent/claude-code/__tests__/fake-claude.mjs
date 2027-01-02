// Stands in for the installed program in runner.test.ts. It plays the steps in FAKE_STEPS and
// writes what it was started with to FAKE_LOG. It never contacts anything but the approval and hook URLs.
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(`${process.env.FAKE_VERSION || "2.1.358"} (Claude Code)`);
  process.exit(0);
}

const value = (flag) => args[args.indexOf(flag) + 1];
const configPath = value("--mcp-config");
const promptFile = args.includes("--append-system-prompt-file")
  ? value("--append-system-prompt-file")
  : undefined;
const config = JSON.parse(fs.readFileSync(configPath, "utf8")).mcpServers.cowork;
const input = readline.createInterface({ input: process.stdin });
const closed = new Promise((resolve) => input.once("close", resolve));
const lines = input[Symbol.asyncIterator]();
const nextMessage = async () => {
  const { value: line } = await lines.next();
  return line === undefined ? undefined : JSON.parse(line);
};
const stdin = await nextMessage();
let added;
let begun = false;
fs.appendFileSync(
  process.env.FAKE_LOG,
  `${JSON.stringify({
    args,
    stdin,
    cwd: process.cwd(),
    pid: process.pid,
    configPath,
    ...(promptFile
      ? {
          promptFile,
          promptText: fs.readFileSync(promptFile, "utf8"),
          promptMode: fs.statSync(promptFile).mode & 0o777,
        }
      : {}),
    configMode: fs.statSync(configPath).mode & 0o777,
    timeout: config.timeout,
    env: Object.keys(process.env),
  })}\n`,
);

const session = "11111111-2222-4333-8444-555555555555";
const init = {
  type: "system",
  subtype: "init",
  session_id: session,
  claude_code_version: "2.1.358",
  permissionMode: "default",
  mcp_servers: [{ name: "cowork", status: "connected" }],
  tools: ["Bash", "Read", "Write"],
};
const print = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function ask(method, params) {
  const response = await fetch(config.url, {
    method: "POST",
    headers: { ...config.headers, "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });
  const reply = await response.text();
  const data = reply.split("\n").find((line) => line.startsWith("data: "));
  return JSON.parse(data ? data.slice(6) : reply).result;
}

async function approve(request) {
  const { content } = await ask("tools/call", { name: "approve", arguments: request });
  return JSON.parse(content[0].text);
}

const resumed = args.includes("--resume");
const steps = JSON.parse(process.env.FAKE_STEPS);
for (const step of resumed && process.env.FAKE_RESUME_STEPS
  ? JSON.parse(process.env.FAKE_RESUME_STEPS)
  : steps) {
  // A command that a restart cut off gets a short turn of its own, before the message is read.
  if (step.leftover) {
    print(init);
    print({ type: "result", subtype: "success", is_error: false, result: "" });
  }
  if (step.init) {
    print({ ...init, ...step.init });
    if (!begun) print({ type: "user", isReplay: true, uuid: stdin.uuid, message: stdin.message });
    begun = true;
  }
  if (step.raw) process.stdout.write(step.raw);
  if (step.print) print(step.print);
  // A message added during the turn: "read" says so, as the program does with every message.
  if (step.message) {
    added = await nextMessage();
    fs.appendFileSync(`${process.env.FAKE_LOG}.added`, `${JSON.stringify(added)}\n`);
  }
  if (step.read) print({ type: "user", isReplay: true, uuid: added.uuid, message: added.message });
  if (step.stderr) process.stderr.write(step.stderr);
  if (step.approve) {
    const { tool_use_id: id, tool_name: name, input } = step.approve;
    print({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
    const decision = await approve(step.approve);
    const allowed = decision.behavior === "allow";
    // The real program writes only after the yes.
    if (allowed && step.write) fs.writeFileSync(input.file_path, step.write);
    if (allowed && step.remove) fs.rmSync(step.remove);
    print({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            is_error: !allowed,
            content: allowed ? "done" : decision.message,
          },
        ],
      },
    });
  }
  // A call of a tool of the connection itself, after what "tools/list" says about it.
  if (step.connected) {
    const { name, input } = step.connected;
    const { tools } = await ask("tools/list", {});
    const id = `connected-${name}`;
    const tool = { type: "tool_use", id, name: `mcp__cowork__${name}`, input };
    print({ type: "assistant", message: { content: [tool] } });
    const answer = await ask("tools/call", { name, arguments: input });
    const entry = { listed: tools.map((offered) => offered.name), answer };
    fs.appendFileSync(`${process.env.FAKE_LOG}.connected`, `${JSON.stringify(entry)}\n`);
    const { content, isError } = answer;
    const block = { type: "tool_result", tool_use_id: id, is_error: isError === true, content };
    print({ type: "user", message: { content: [block] } });
  }
  if (step.hook) {
    const { hooks } = JSON.parse(fs.readFileSync(value("--settings"), "utf8"));
    const [{ url, headers }] = hooks[step.hook.hook_event_name][0].hooks;
    const response = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(step.hook),
    });
    fs.appendFileSync(`${process.env.FAKE_LOG}.hooks`, `${await response.text()}\n`);
  }
  if (step.leaveRunning) {
    const left = spawn("sleep", ["30"], { stdio: ["ignore", "inherit", "inherit"] });
    fs.writeFileSync(`${process.env.FAKE_LOG}.pid`, String(left.pid));
    left.unref();
  }
  if (step.wait) await new Promise((resolve) => setTimeout(resolve, step.wait));
  if (step.hang) await new Promise((resolve) => setTimeout(resolve, 60_000));
  if (step.exit !== undefined) process.exit(step.exit);
}
// Like the program, it stays until its input is closed, unless it gave no answer at all.
if (steps.some((step) => step.print?.type === "result")) await closed;
process.exit(0);
