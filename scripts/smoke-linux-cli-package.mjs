#!/usr/bin/env node

/**
 * Checks the Linux CLI package: extracts it, then has the packaged `cowork` finish a small task
 * against a scripted model server on 127.0.0.1. Needs no network, Node.js or npm of its own: run
 * it with the package's runtime/bin/node to check a machine that has neither.
 *
 * Usage: node scripts/smoke-linux-cli-package.mjs [tarball]
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { useQaTemp } from "./qa/qa-temp.mjs";

useQaTemp();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RELEASE_DIR = path.join(ROOT, "release");
const TASK_TIMEOUT_MS = 180_000;
const MODEL = "fixture-model";
const API_KEY = "fixture-key";
const FILE_CONTENT = "HELLO_FROM_FIXTURE";
const COMMAND_OUTPUT = "COMMAND_FROM_FIXTURE";
/**
 * The oldest glibc 2.x that each native module needs, as documented in docs/cli.md. These load
 * their native file on import. SQLite does so when the CLI opens its database.
 */
const NATIVE_MODULES = { "@napi-rs/canvas": 34, "@pydantic/monty": 38 };
const REQUIRED_FILES = [
  "INSTALL.md",
  "LICENSE",
  "bin/cowork",
  "bin/cowork-cli.js",
  "dist/cli/cli/direct-run.js",
  "docs/cli.md",
  "node_modules/better-sqlite3/package.json",
  "resources/plugin-packs",
  "resources/skills",
  "runtime/LICENSE",
  "runtime/bin/node",
];

async function findTarball() {
  if (process.argv[2]) return path.resolve(process.argv[2]);
  const names = (await fs.readdir(RELEASE_DIR)).filter((name) =>
    /^cowork-os-cli-linux-x64-v.+\.tar\.gz$/.test(name),
  );
  if (names.length !== 1) {
    throw new Error(`Expected one Linux CLI tarball in ${RELEASE_DIR}, found ${names.length}.`);
  }
  return path.join(RELEASE_DIR, names[0]);
}

/** A Chat Completions server that writes a file, runs a command, then answers. */
async function startModelServer() {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    response.setHeader("Content-Type", "application/json");
    if (request.method !== "POST") {
      response.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    const json = JSON.parse(body);
    requests.push({ authorization: request.headers.authorization, ...json });
    const call = (name, args) => ({
      content: `Calling ${name}.`,
      reasoning_content: `Thinking about ${name}.`,
      tool_calls: [
        {
          id: `call_${requests.length}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    });
    const results = json.messages.filter((message) => message.role === "tool").length;
    const reply = !json.tools?.length
      ? { content: "MET" }
      : results === 0
        ? call("write_file", { path: "hello.txt", content: `${FILE_CONTENT}\n` })
        : results === 1
          ? call("run_command", { command: `echo ${COMMAND_OUTPUT}` })
          : { content: `Created hello.txt with ${FILE_CONTENT}.` };
    response.end(
      JSON.stringify({
        id: `reply_${requests.length}`,
        model: MODEL,
        choices: [
          {
            index: 0,
            message: { role: "assistant", ...reply },
            finish_reason: reply.tool_calls ? "tool_calls" : "stop",
          },
        ],
        usage: { prompt_tokens: 1_000, completion_tokens: 50 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { requests, server, baseUrl: `http://127.0.0.1:${server.address().port}/v1` };
}

/** Runs the CLI without blocking this process, which also serves the model. */
function runCli(launcher, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(launcher, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), TASK_TIMEOUT_MS + 30_000);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      reject(
        new Error(
          `cowork ${args[0]} ended with ${signal ?? `exit code ${code}`}\n${stdout}\n${stderr}`,
        ),
      );
    });
  });
}

/** `extraEnv` is for trying the check on a layout other than the Linux package. */
export async function checkCli({ launcher, version, workRoot, extraEnv = {} }) {
  const project = path.join(workRoot, "project");
  const home = path.join(workRoot, "home");
  const trajectoryPath = path.join(workRoot, "logs", "trajectory.json");
  await fs.mkdir(project, { recursive: true });
  await fs.mkdir(home, { recursive: true });
  // A clean environment, so nothing installed for this script helps the package.
  const options = {
    cwd: project,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: home,
      COWORK_USER_DATA_DIR: path.join(home, "cowork"),
      OPENAI_COMPATIBLE_API_KEY: API_KEY,
      ...extraEnv,
    },
  };

  const versionOutput = await runCli(launcher, ["--version"], options);
  assert.ok(versionOutput.includes(version), `cowork --version printed ${versionOutput}`);

  const { requests, server, baseUrl } = await startModelServer();
  try {
    const provider = "openai-compatible";
    await runCli(
      launcher,
      ["providers", "configure", provider, "--base-url", baseUrl, "--model", MODEL],
      options,
    );
    await runCli(
      launcher,
      [
        "run",
        `Create hello.txt containing ${FILE_CONTENT}.`,
        "--title",
        "Package check",
        "--provider",
        provider,
        "--model",
        MODEL,
        "--effort",
        "low",
        "--context-window",
        "262144",
        "--max-output-tokens",
        "65536",
        "--replay-reasoning",
        "--trajectory",
        trajectoryPath,
        "--access-profile",
        "full_access",
        "--exit-on-input",
        "--timeout-ms",
        String(TASK_TIMEOUT_MS),
        "--json",
      ],
      options,
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }

  assert.equal(await fs.readFile(path.join(project, "hello.txt"), "utf8"), `${FILE_CONTENT}\n`);

  // A shorter planning request can come before the three replies above, and a review of the
  // finished answer after them. The review offers no tools.
  const turns = requests.filter((request) => request.tools?.length).slice(-3);
  assert.equal(turns.length, 3, `the model got ${requests.length} requests`);
  for (const request of turns) {
    assert.equal(request.authorization, `Bearer ${API_KEY}`);
    assert.equal(request.reasoning_effort, "low");
    assert.equal(request.max_tokens ?? request.max_completion_tokens, 65_536);
  }
  assert.ok(
    turns[1].messages.some((message) => message.reasoning_content),
    "the second reply was asked for without the earlier reasoning",
  );

  const trajectory = JSON.parse(await fs.readFile(trajectoryPath, "utf8"));
  assert.equal(trajectory.schema_version, "ATIF-v1.7");
  assert.equal(trajectory.agent.version, version);
  const calls = trajectory.steps.flatMap((step) => step.tool_calls ?? []);
  assert.deepEqual(
    calls.map((call) => call.function_name),
    ["write_file", "run_command"],
  );
  const commandOutput = trajectory.steps
    .flatMap((step) => step.observation?.results ?? [])
    .find((result) => result.source_call_id === calls[1].tool_call_id)?.content;
  assert.ok(commandOutput?.includes(COMMAND_OUTPUT), `run_command returned ${commandOutput}`);
}

async function main() {
  if (process.platform !== "linux" || process.arch !== "x64") {
    console.log("[linux-cli-smoke] Skipping: the smoke test requires linux x64.");
    return;
  }

  const tarballPath = await findTarball();
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-linux-cli-smoke-"));
  try {
    const extracted = spawnSync("tar", ["-xzf", tarballPath, "-C", tempRoot], {
      stdio: "inherit",
    });
    if (extracted.error) throw extracted.error;
    assert.equal(extracted.status, 0, "tar could not extract the package");
    const [packageName, ...others] = await fs.readdir(tempRoot);
    assert.deepEqual(others, [], "the package must hold one top folder");
    const packageRoot = path.join(tempRoot, packageName);
    for (const relativePath of REQUIRED_FILES)
      await fs.access(path.join(packageRoot, relativePath));
    await assert.rejects(fs.access(path.join(packageRoot, "node_modules", "electron")));

    // The task below does not use these.
    const glibc = Number(process.report.getReport().header.glibcVersionRuntime.split(".")[1]);
    const loadable = Object.keys(NATIVE_MODULES).filter((name) => NATIVE_MODULES[name] <= glibc);
    await runCli(
      path.join(packageRoot, "runtime/bin/node"),
      ["--input-type=module", "--eval", loadable.map((name) => `import "${name}";`).join("")],
      { cwd: packageRoot },
    );
    console.log(`[linux-cli-smoke] glibc 2.${glibc} loads ${loadable.join(" and ")}`);

    // People link the command from a folder on their PATH.
    const launcher = path.join(tempRoot, "cowork");
    await fs.symlink(path.join(packageRoot, "bin", "cowork"), launcher);
    const { version } = JSON.parse(
      await fs.readFile(path.join(packageRoot, "package.json"), "utf8"),
    );
    await checkCli({ launcher, version, workRoot: path.join(tempRoot, "work") });
    console.log(`[linux-cli-smoke] ${path.basename(tarballPath)} finished a task`);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `[linux-cli-smoke] ${error instanceof Error ? error.stack || error.message : String(error)}`,
    );
    process.exit(1);
  });
}
