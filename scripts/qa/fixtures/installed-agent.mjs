#!/usr/bin/env node
/** A synthetic sign-in and text-only runtime for a disposable drive-desktop home.
 * Receives no credentials. Never reads the approval configuration or invokes any tools.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const bin = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.HOME;
if (
  !home ||
  bin !== fs.realpathSync(path.join(home, ".local", "bin")) ||
  !path.basename(path.dirname(home)).startsWith("cowork-drive-")
)
  process.exit(72);
const log = (event) => fs.appendFileSync(path.join(home, "installed-events.txt"), event + "\n");
const args = process.argv.slice(2);
const command = path.basename(process.argv[1]);
if (command === "codex" && args.join(" ") === "login status") {
  log("checked codex");
  console.log("Logged in using ChatGPT");
} else if (command === "claude" && args.join(" ") === "--version") {
  log("checked version");
  console.log("2.1.358 (Claude Code)");
} else if (command === "claude" && args.join(" ") === "auth status --json") {
  log("checked claude");
  console.log(
    JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "fixture@example.invalid" }),
  );
} else if (
  command === "claude" &&
  args.includes("/usage") &&
  args.includes("--strict-mcp-config") &&
  args.includes("--no-session-persistence") &&
  args[args.indexOf("--tools") + 1] === ""
) {
  log("reported usage");
  const limits = [
    {
      kind: "session",
      percent: 89,
      severity: "warning",
      resets_at: new Date(Date.now() + 3600000).toISOString(),
    },
  ];
  console.log(JSON.stringify({ type: "system", subtype: "init" }));
  console.log(
    JSON.stringify({
      type: "assistant",
      message: { content: [] },
      usage_report: { rate_limits: { limits } },
    }),
  );
  console.log(
    JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0 }),
  );
} else if (
  command === "claude" &&
  args.includes("-p") &&
  args.includes("--strict-mcp-config") &&
  args.includes("--permission-prompt-tool") &&
  args[args.indexOf("--permission-mode") + 1] === "manual"
) {
  const input = readline.createInterface({ input: process.stdin });
  const closed = new Promise((resolve) => input.once("close", resolve));
  const lines = input[Symbol.asyncIterator]();
  const first = await lines.next();
  const request = JSON.parse(first.value);
  if (!JSON.stringify(request.message).includes("silver maple")) process.exit(73);
  log("received approved turn");
  const print = (value) => process.stdout.write(JSON.stringify(value) + "\n");
  print({
    type: "system",
    subtype: "init",
    session_id: randomUUID(),
    claude_code_version: "2.1.358",
    permissionMode: "default",
    mcp_servers: [{ name: "cowork", status: "connected" }],
    tools: ["Read"],
  });
  print({ type: "user", isReplay: true, uuid: request.uuid, message: request.message });
  if (fs.existsSync(path.join(home, "queue-check"))) {
    // Hold each read until the driver has inspected the live delivery receipt. Only
    // known synthetic text is logged. Reject unknown or repeated inputs.
    const { setTimeout: delay } = await import("node:timers/promises");
    const expected = ["Mention the spring flowers", "Use the final planting date"];
    const receivedIds = new Set([request.uuid]);
    log("waiting for corrections");
    for (const [index, marker] of expected.entries()) {
      const line = await lines.next();
      if (line.done) process.exit(74);
      const correction = JSON.parse(line.value);
      if (
        correction.type !== "user" ||
        !correction.uuid ||
        receivedIds.has(correction.uuid) ||
        correction.message?.role !== "user" ||
        correction.message.content?.length !== 1 ||
        correction.message.content[0]?.text !== marker
      ) {
        log("unexpected correction");
        process.exit(75);
      }
      receivedIds.add(correction.uuid);
      log("received " + marker);
      for (let i = 0; !fs.existsSync(path.join(home, "ack-" + index)); i++) {
        if (i > 400) process.exit(76);
        await delay(50);
      }
      print({ type: "user", isReplay: true, uuid: correction.uuid, message: correction.message });
      log("ack " + index);
    }
    // Any other user message in the pipe, including a duplicate, is a failure.
    const extra = lines.next().then((line) => {
      if (!line.done) log("unexpected correction");
    });
    await Promise.race([extra, delay(350)]);
  }
  print({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed_warning",
      rateLimitType: "five_hour",
      resetsAt: Math.floor(Date.now() / 1000) + 3600,
    },
  });
  const text = "A silver maple grows quickly beside a stream.";
  print({ type: "assistant", message: { content: [{ type: "text", text }] } });
  print({ type: "result", subtype: "success", is_error: false, result: text });
  await closed;
} else {
  // Unknown program invocations are never delegated to a real binary.
  log("unsupported command");
  process.exitCode = 64;
}
