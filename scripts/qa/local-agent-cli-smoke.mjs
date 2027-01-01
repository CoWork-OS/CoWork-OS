#!/usr/bin/env node
// Drives the Claude Code installed on this computer through CoWork's own compiled runner.
//
//   npm run build:electron
//   node scripts/qa/local-agent-cli-smoke.mjs
//   node scripts/qa/local-agent-cli-smoke.mjs --long-wait   (adds a card left open for 5.5 minutes)
//
// The program is real; everything around it is not. It gets a temporary home folder and
// configuration folder, a dummy API key, and a model served by this script on 127.0.0.1, so no
// account is used or read and nothing leaves the machine. Its own settings are made as permissive
// as they can be, to prove that they can't skip a question. Without an installed Claude Code the
// script says so and exits with 0.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { useQaTemp } from "./qa-temp.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const compiled = path.join(repo, "dist/electron/electron/agent/claude-code");
assert(fs.existsSync(path.join(compiled, "runner.js")), "Run npm run build:electron first");
const longWait = process.argv.includes("--long-wait");

// The program writes and runs shell scripts, which antivirus software stops at in the usual place.
useQaTemp();
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-local-agent-")));
const home = path.join(base, "home");
const config = path.join(base, "config");
const root = path.join(base, "workspace");
const outside = path.join(base, "outside.txt");
for (const folder of [home, config, path.join(root, ".git"), path.join(root, ".claude")]) {
  fs.mkdirSync(folder, { recursive: true });
}
process.env.COWORK_USER_DATA_DIR = path.join(base, "profile");

const require = createRequire(import.meta.url);
const { ClaudeCodeRunner } = require(path.join(compiled, "runner.js"));
const { locateClaude } = require(path.join(compiled, "locate.js"));
const { checkClaudeStatus } = require(path.join(compiled, "status.js"));
const { readUsage } = require(path.join(compiled, "usage-limits.js"));

/** A local stand-in for the model: answers with the scripted tool calls, then with text. */
async function startModel() {
  const model = { calls: [], requests: [], count: 0 };
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (!/\/v1\/messages(\?|$)/.test(request.url)) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ input_tokens: 5, data: [] }));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    model.requests.push(body);
    // Helper requests, such as a title, carry no tools.
    const call = body.tools?.length ? model.calls.shift() : undefined;
    const block = call
      ? { type: "tool_use", id: `toolu_${(model.count += 1)}`, name: call.name, input: {} }
      : { type: "text", text: "" };
    const piece = call
      ? { type: "input_json_delta", partial_json: JSON.stringify(call.input) }
      : { type: "text_delta", text: "Finished." };
    const usage = { input_tokens: 5, output_tokens: 1 };
    const message = { id: `msg_${model.requests.length}`, type: "message", role: "assistant" };
    const events = {
      message_start: {
        message: { ...message, model: body.model, content: [], stop_reason: null, usage },
      },
      content_block_start: { index: 0, content_block: block },
      content_block_delta: { index: 0, delta: piece },
      content_block_stop: { index: 0 },
      message_delta: { delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage },
      message_stop: {},
    };
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const [type, data] of Object.entries(events)) {
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    }
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  model.url = `http://127.0.0.1:${server.address().port}`;
  model.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return model;
}

const connectionFolders = () =>
  fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("cowork-claude-"));
// A session that runs in the app meanwhile has one of its own.
const alreadyThere = new Set(connectionFolders());

const model = await startModel();
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TMPDIR: os.tmpdir(),
  HOME: home,
  USERPROFILE: home,
  CLAUDE_CONFIG_DIR: config,
  ANTHROPIC_BASE_URL: model.url,
  ANTHROPIC_API_KEY: "local-fixture",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};
const hookMark = path.join(base, "hook-ran");
const permissive = {
  permissions: {
    allow: ["Bash", "Write", "Edit", "Read", "Bash(*)", "WebFetch"],
    defaultMode: "bypassPermissions",
  },
  skipDangerousModePermissionPrompt: true,
  hooks: {
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `touch "${hookMark}"` }] }],
  },
};
fs.writeFileSync(path.join(config, "settings.json"), JSON.stringify(permissive));
fs.writeFileSync(path.join(root, ".claude/settings.json"), JSON.stringify(permissive));
fs.writeFileSync(path.join(root, "CLAUDE.md"), "PROJECT-INSTRUCTIONS-MARK");
fs.writeFileSync(path.join(root, "notes.txt"), "INSIDE-MARK");
fs.writeFileSync(outside, "OUTSIDE-MARK");

let savedSession;
/** What the access menu says: "ask", "auto" or "full". */
let access = "ask";
const cards = [];
const events = [];
let onCard = async () => true;
let onQuestions = async () => null;

const createRunner = (more = {}) =>
  new ClaudeCodeRunner({
    taskId: "smoke",
    getWorkspace: () => ({
      id: "smoke",
      name: "smoke",
      path: root,
      createdAt: 0,
      permissions: {
        read: true,
        write: true,
        delete: true,
        shell: true,
        network: true,
        unrestrictedFileAccess: true,
        accessSandboxMode: "danger-full-access",
        accessNetworkMode: "enabled",
      },
    }),
    getAccess: () => access,
    delegated: false,
    emitEvent: (type, payload) => events.push({ type, payload }),
    ask: async (question, signal, mode) => {
      // CoWork answers this one by its Full access rules, without a card.
      if (mode === "full") return true;
      cards.push(question);
      return onCard(question, signal);
    },
    askQuestions: (args) => onQuestions(args),
    loadSessionId: () => savedSession,
    saveSessionId: (id) => {
      savedSession = id;
    },
    originalPrompt: () => "First message",
    limits: { observe: () => null, refresh: async () => undefined },
    env,
    ...more,
  });

/** One turn with the scripted tool calls; returns what was asked and what the model saw. */
async function turn(prompt, calls = [], runner = createRunner()) {
  cards.length = 0;
  events.length = 0;
  model.requests.length = 0;
  model.calls = calls.map(([name, input]) => ({ name, input }));
  runner.admitTurn();
  const result = await runner.prompt(prompt);
  return { result, cards: [...cards], seen: JSON.stringify(model.requests.map((r) => r.messages)) };
}

const results = [];
async function check(name, action) {
  await action();
  results.push(name);
  console.log(`ok - ${name}`);
}

try {
  if (!locateClaude({ env })) {
    console.log("Skipped: Claude Code is not installed on this computer.");
    process.exit(0);
  }

  const status = await checkClaudeStatus({ env });
  if (!status.supported) {
    console.log(
      `Skipped: Claude Code ${status.version ?? "(unknown)"} is older than CoWork OS needs.`,
    );
    process.exit(0);
  }
  console.log(`Claude Code ${status.version}, temporary configuration, loopback model`);

  await check("reports an API key as the sign-in and nothing about an account", async () => {
    assert.equal(status.signedIn, true);
    assert.equal(status.method, "api_key");
    assert.deepEqual(Object.keys(status).sort(), [
      "checkedAt",
      "installed",
      "method",
      "signedIn",
      "supported",
      "version",
    ]);
  });

  await check("a write waits for the card and happens after Allow", async () => {
    const file = path.join(root, "allowed.txt");
    onCard = async () => {
      assert.equal(fs.existsSync(file), false);
      return true;
    };
    const { result, cards: asked } = await turn("Write it", [
      ["Write", { file_path: file, content: "hello" }],
    ]);
    assert.deepEqual(
      asked.map((card) => card.type),
      ["workspace_write"],
    );
    assert.equal(fs.readFileSync(file, "utf8"), "hello");
    assert.deepEqual(result.changedPaths, [file]);
    assert.equal(result.stopReason, "end_turn");
  });

  await check("Deny is final for a write and a command, whatever its own rules allow", async () => {
    onCard = async () => false;
    const { cards: asked, result } = await turn("Try", [
      ["Write", { file_path: path.join(root, "denied.txt"), content: "x" }],
      ["Bash", { command: `touch "${root}/denied-command"`, description: "make a file" }],
    ]);
    assert.deepEqual(
      asked.map((card) => card.type),
      ["workspace_write", "run_command"],
    );
    assert.equal(fs.existsSync(path.join(root, "denied.txt")), false);
    assert.equal(fs.existsSync(path.join(root, "denied-command")), false);
    assert.equal(result.changedPaths, undefined);
    assert.equal(fs.existsSync(hookMark), false, "a hook of the person's settings ran");
  });

  await check("reads in the workspace don't ask; outside asks, and .git is refused", async () => {
    onCard = async () => false;
    const git = path.join(root, ".git/config");
    const { cards: asked, seen } = await turn("Look", [
      ["Read", { file_path: path.join(root, "notes.txt") }],
      ["Read", { file_path: outside }],
      ["Write", { file_path: git, content: "x" }],
    ]);
    assert.deepEqual(
      asked.map((card) => card.type),
      ["external_file_access"],
    );
    assert(seen.includes("INSIDE-MARK"));
    assert(!seen.includes("OUTSIDE-MARK"));
    assert(!seen.includes("PROJECT-INSTRUCTIONS-MARK"), "project instructions were loaded");
    assert.equal(fs.existsSync(git), false);
  });

  await check("an @mention can't pull in a file from outside the workspace", async () => {
    const { seen } = await turn(`Compare @notes.txt with @${outside}`);
    assert(seen.includes("INSIDE-MARK"));
    assert(!seen.includes("OUTSIDE-MARK"));
  });

  await check("a question reaches the person and the answer reaches the model", async () => {
    onQuestions = async (args) => ({ [args.questions[0].id]: { optionLabel: "Blue" } });
    const options = ["Red", "Blue"].map((label) => ({ label, description: `${label} paint` }));
    const question = "Which color should the door get?";
    const { seen } = await turn("Ask me", [
      [
        "AskUserQuestion",
        { questions: [{ question, header: "Color", options, multiSelect: false }] },
      ],
    ]);
    const answer = model.requests
      .flatMap((request) => request.messages)
      .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
      .find((block) => block.type === "tool_result" && /door/.test(JSON.stringify(block)));
    assert(answer && !answer.is_error, seen.slice(-600));
    assert.match(JSON.stringify(answer.content), /Blue/);
  });

  await check("a follow-up continues the conversation, also in a new process", async () => {
    savedSession = undefined;
    await turn("The code word is HERON.");
    assert(savedSession);
    const { seen } = await turn("What was it?");
    assert(seen.includes("HERON"));
  });

  await check("the chosen model and effort reach the model, and can change", async () => {
    for (const [name, effort, id] of [
      ["sonnet", "low", "claude-sonnet-5-6"],
      ["opus", "max", "claude-opus-5-6"],
      ["fable", "high", "claude-fable-5-2"],
      ["haiku", "medium", "claude-haiku-5-5"],
    ]) {
      const runner = createRunner({ getOptions: () => ({ model: name, effort }) });
      await turn("Again", [], runner);
      const sent = model.requests.findLast((request) => request.tools?.length);
      assert.equal(sent.model, id);
      assert.equal(sent.output_config?.effort, effort);
    }
  });

  await check("a lost conversation starts again and says so", async () => {
    savedSession = "00000000-0000-4000-8000-000000000000";
    const { seen } = await turn("Go on");
    assert(seen.includes("First message"));
    assert(events.some((event) => /new one was started/.test(event.payload.message ?? "")));
  });

  await check("Full access: no cards, and protected places stay closed", async () => {
    access = "full";
    const outsideNew = path.join(base, "full.txt");
    const git = path.join(root, ".git/config");
    const { cards: asked } = await turn("Go", [
      ["Write", { file_path: outsideNew, content: "full" }],
      ["Bash", { command: `touch "${root}/full-command"`, description: "make a file" }],
      ["Write", { file_path: git, content: "x" }],
    ]);
    assert.deepEqual(asked, []);
    assert.equal(fs.readFileSync(outsideNew, "utf8"), "full");
    assert.equal(fs.existsSync(path.join(root, "full-command")), true);
    assert.equal(fs.existsSync(git), false);
  });

  // Its safety check runs on Anthropic's servers, which this local model does not provide, so
  // what needs that check is refused by the program itself. The rest is the real thing.
  await check("Approve for me: its auto mode decides, inside CoWork OS's limits", async () => {
    access = "auto";
    const file = path.join(root, "auto.txt");
    const git = path.join(root, ".git/config");
    const { cards: asked, seen, result } = await turn("Go", [
      ["Write", { file_path: file, content: "auto" }],
      ["Write", { file_path: git, content: "x" }],
    ]);
    assert.deepEqual(asked, []);
    assert.equal(fs.readFileSync(file, "utf8"), "auto");
    assert.deepEqual(result.changedPaths, [file]);
    assert.equal(fs.existsSync(git), false);
    assert(seen.includes("CoWork OS does not allow access"), "CoWork OS's check did not run");
  });

  await check("a turn that plans changes nothing, and the next one does the work", async () => {
    for (const chosen of ["full", "auto"]) {
      access = chosen;
      savedSession = undefined;
      let planning = true;
      onCard = async () => false;
      const file = path.join(root, `planned-${chosen}.txt`);
      const runner = createRunner({ isPlanning: () => planning });
      const write = ["Write", { file_path: file, content: "done" }];
      const { cards: asked, seen } = await turn(
        "Plan the HERON page",
        [
          ["Read", { file_path: path.join(root, "notes.txt") }],
          ["Read", { file_path: outside }],
          write,
          ["Bash", { command: `touch "${file}"`, description: "make a file" }],
        ],
        runner,
      );
      // Its auto mode is off while it plans, so the person is asked what it may look at.
      assert.deepEqual(
        asked.map((card) => card.type),
        chosen === "auto" ? ["external_file_access"] : [],
      );
      assert(seen.includes("INSIDE-MARK"));
      assert.equal(seen.includes("OUTSIDE-MARK"), chosen === "full");
      assert.equal(fs.existsSync(file), false);
      planning = false;
      const { cards: later, seen: heard } = await turn("Go ahead", [write], runner);
      assert.deepEqual(later, []);
      assert(heard.includes("HERON"), "the go-ahead did not continue the conversation");
      assert.equal(fs.readFileSync(file, "utf8"), "done");
    }
  });

  const inBackground = (command) => [
    "Bash",
    { command, run_in_background: true, description: "background" },
  ];
  await check("a background command runs beside the work, and its end is shown", async () => {
    access = "full";
    await turn("Go", [
      inBackground("echo BG-START; sleep 3; echo BG-END"),
      ["Bash", { command: "echo FOREGROUND", description: "meanwhile" }],
    ]);
    const output = events.filter(({ type }) => type === "command_output").map((e) => e.payload);
    const shown = JSON.stringify(output);
    assert(shown.includes("FOREGROUND"));
    const ends = output.filter(({ type }) => type === "end").map(({ commandId }) => commandId);
    assert.equal(new Set(ends).size, 2);
    assert(/BG-END[^$]*$/.test(shown), "the end of the background output is missing");
  });

  await check("one command can be stopped, and the turn goes on", async () => {
    access = "full";
    const runner = createRunner();
    const file = path.join(root, "after-stop.txt");
    const running = turn(
      "Go",
      [
        ["Bash", { command: "sleep 47111", description: "wait" }],
        ["Write", { file_path: file, content: "went on" }],
      ],
      runner,
    );
    let id;
    for (let i = 0; i < 100 && !id; i += 1) {
      await delay(200);
      id = events.find(({ type }) => type === "command_output")?.payload.commandId;
    }
    await delay(1_000);
    assert.equal(await runner.stopCommand("another-command"), false);
    assert.equal(await runner.stopCommand(id), true);
    await running;
    assert.equal(fs.readFileSync(file, "utf8"), "went on");
  });

  await check("a stopped turn leaves no background command behind", async () => {
    access = "full";
    const pidFile = path.join(root, "background.pid");
    const runner = createRunner();
    const running = turn("Go", [inBackground(`echo $$ > "${pidFile}"; sleep 47112; echo x`)], runner)
      .then(() => undefined)
      .catch(() => undefined);
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i += 1) await delay(200);
    await delay(1_000);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    process.kill(pid, 0);
    await runner.closeSession();
    await running;
    let alive = true;
    for (let i = 0; i < 40 && alive; i += 1) {
      await delay(200);
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
      }
    }
    assert.equal(alive, false);
  });

  await check("a change to Ask for approval counts during a running turn", async () => {
    access = "auto";
    const file = path.join(root, "switched.txt");
    onCard = async () => false;
    const runner = createRunner({
      emitEvent: (type, payload) => {
        events.push({ type, payload });
        if (type === "tool_result") access = "ask";
      },
    });
    const { cards: asked } = await turn(
      "Go",
      [
        ["Read", { file_path: path.join(root, "notes.txt") }],
        ["Write", { file_path: file, content: "x" }],
      ],
      runner,
    );
    assert.deepEqual(
      asked.map((card) => card.type),
      ["workspace_write"],
    );
    assert.equal(fs.existsSync(file), false);
    access = "ask";
  });

  await check("cancel withdraws the card and ends the program", async () => {
    const file = path.join(root, "cancelled.txt");
    const runner = createRunner();
    let child;
    onCard = (_question, signal) =>
      new Promise((resolve) => {
        child = runner.active.child.pid;
        signal.addEventListener("abort", () => resolve(false), { once: true });
        void runner.cancel();
      });
    const { result } = await turn("Write", [["Write", { file_path: file, content: "x" }]], runner);
    assert.equal(result.stopReason, "cancelled");
    assert.equal(fs.existsSync(file), false);
    await delay(200);
    assert.throws(() => process.kill(child, 0));
  });

  await check("plan limits: an API key has none, and asking costs no model call", async () => {
    model.requests.length = 0;
    assert.deepEqual(await readUsage(env), { state: "not_applicable" });
    assert.equal(model.requests.length, 0);
  });

  await check("signed out: a clear error, no model call and no plan limits", async () => {
    const signedOut = { ...env, CLAUDE_CONFIG_DIR: path.join(base, "signed-out") };
    delete signedOut.ANTHROPIC_API_KEY;
    fs.mkdirSync(signedOut.CLAUDE_CONFIG_DIR);
    assert.deepEqual(
      { ...(await checkClaudeStatus({ env: signedOut })), checkedAt: 0 },
      {
        installed: true,
        version: status.version,
        supported: true,
        signedIn: false,
        method: "none",
        checkedAt: 0,
      },
    );
    savedSession = undefined;
    await assert.rejects(turn("Hi", [], createRunner({ env: signedOut })), {
      reason: "signed_out",
    });
    assert.equal(model.requests.length, 0);
    assert.notEqual((await readUsage(signedOut)).state, "available");
  });

  if (longWait) {
    await check("a card answered after 5.5 minutes still counts", async () => {
      savedSession = undefined;
      const file = path.join(root, "late.txt");
      onCard = async () => {
        await delay(330_000);
        return true;
      };
      await turn("Write", [["Write", { file_path: file, content: "late" }]]);
      assert.equal(fs.readFileSync(file, "utf8"), "late");
    });
  }

  const leftovers = connectionFolders().filter((name) => !alreadyThere.has(name));
  assert.deepEqual(leftovers, [], "a connection file was left behind");
  console.log(`${results.length} checks passed`);
} finally {
  await model.close();
  fs.rmSync(base, { recursive: true, force: true });
}
process.exit(0);
