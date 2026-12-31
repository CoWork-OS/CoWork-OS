#!/usr/bin/env node
/** Stands in for Claude Code in smoke-outside-chats: it answers from the conversation it was told
 * to go on with. No tools, network, credentials or access to the person's own program. */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const home = process.env.HOME;
if (!home || !path.basename(path.dirname(home)).startsWith("cowork-drive-")) process.exit(72);
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const send = (data) => process.stdout.write(`${JSON.stringify(data)}\n`);
const note = (data) =>
  fs.appendFileSync(path.join(home, "claude.jsonl"), `${JSON.stringify(data)}\n`);

if (args.join(" ") === "--version") console.log("2.1.358 (Claude Code)");
else if (args.join(" ") === "auth status --json") {
  send({ loggedIn: true, authMethod: "claude.ai", email: "fixture@example.invalid" });
} else if (args.includes("/usage")) {
  send({ type: "system", subtype: "init" });
  send({
    type: "assistant",
    message: { content: [] },
    usage_report: { rate_limits: { limits: [] } },
  });
  send({ type: "result", subtype: "success", is_error: false, num_turns: 0 });
} else if (args.includes("-p") && args.includes("--permission-prompt-tool")) {
  const input = readline.createInterface({ input: process.stdin });
  const closed = new Promise((resolve) => input.once("close", resolve));
  const { value } = await input[Symbol.asyncIterator]().next();
  const { message, uuid } = JSON.parse(value);
  const resumed = option("--resume");
  note({ resumed, cwd: process.cwd(), message: JSON.stringify(message) });
  const text = resumed
    ? "The stand-in went on with the terminal chat."
    : "The stand-in began a new chat.";
  send({
    type: "system",
    subtype: "init",
    session_id: resumed ?? "11111111-2222-4333-8444-555555555555",
    claude_code_version: "2.1.358",
    permissionMode: "default",
    mcp_servers: [{ name: "cowork", status: "connected" }],
    tools: ["Read"],
  });
  send({ type: "user", isReplay: true, uuid, message });
  send({ type: "assistant", message: { content: [{ type: "text", text }] } });
  send({ type: "result", subtype: "success", is_error: false, result: text });
  await closed;
} else process.exit(73);
