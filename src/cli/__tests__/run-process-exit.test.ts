import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { once } from "node:events";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocketServer } from "ws";
import { build } from "esbuild";

// Use the shipping launcher and an isolated bundle of the current source, even if dist/ is stale.
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "cowork-cli-process-"));
  await mkdir(join(directory, "bin"));
  await copyFile("bin/cowork-cli.js", join(directory, "bin/cowork-cli.js"));
  await build({
    entryPoints: ["src/cli/main.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    outfile: join(directory, "dist/cli/cli/main.js"),
    logLevel: "silent",
  });
}, 30_000);
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

interface Request {
  method: string;
  reply: (payload: unknown) => void;
  event: (payload: unknown) => void;
  disconnect: () => void;
  child: ChildProcess;
}

async function runCli(args: string[], respond: (request: Request) => void) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  let child: ChildProcess | undefined;
  const methods: string[] = [];
  let stdout = "";
  let stderr = "";
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test socket");
    const url = `ws://127.0.0.1:${address.port}`;
    server.on("connection", (ws) => {
      ws.on("message", (data) => {
        const { id, method } = JSON.parse(String(data));
        methods.push(method);
        const reply = (payload: unknown) =>
          ws.send(JSON.stringify({ type: "res", id, ok: true, payload }));
        if (method === "connect") return reply({});
        const event = (payload: unknown) =>
          ws.send(JSON.stringify({ type: "event", event: "task.event", payload }));
        respond({ method, reply, event, disconnect: () => ws.close(), child: child! });
      });
    });
    child = spawn(
      process.execPath,
      ["bin/cowork-cli.js", ...args, "--remote", "--url", url, "--token", "fixture"],
      {
        cwd: directory,
        env: {
          PATH: process.env.PATH,
          HOME: directory,
          COWORK_CLI_CONFIG_DIR: directory,
          NODE_PATH: resolve("node_modules"),
        },
        timeout: 12_000,
        killSignal: "SIGKILL",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout!.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr!.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const [exitCode, signal] = await once(child, "close");
    expect(signal, stderr).toBeNull();
    expect(stderr).toBe("");
    return { exitCode, methods, stdout };
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    for (const ws of server.clients) ws.terminate();
    await new Promise<void>((done) => server.close(() => done()));
  }
}

const attach = ["tasks", "attach", "task", "--json"];
describe("CLI process outcomes", () => {
  it.each([true, false])(
    "only acknowledges a detached task with a receipt (ready=%s)",
    async (ready) => {
      const root = join(directory, "detached-" + ready);
      await mkdir(join(root, "bin"), { recursive: true });
      await mkdir(join(root, "dist/cli/cli"), { recursive: true });
      await mkdir(join(root, "node_modules/electron"), { recursive: true });
      await copyFile(join(directory, "bin/cowork-cli.js"), join(root, "bin/cowork-cli.js"));
      await copyFile(join(directory, "dist/cli/cli/main.js"), join(root, "dist/cli/cli/main.js"));
      await writeFile(join(root, "node_modules/electron/index.js"), "module.exports = null;");
      await writeFile(
        join(root, "dist/cli/cli/direct-run.js"),
        ready
          ? `const fs = require("node:fs");
       const file = process.argv[process.argv.indexOf("--ready-file") + 1];
       fs.writeFileSync(file, '{"taskId":');
       setTimeout(() => fs.appendFileSync(file, '"created"}'), 300);`
          : "process.exit(1);",
      );
      const result = spawnSync(
        process.execPath,
        ["bin/cowork-cli.js", "run", "Write a draft", "--detach", "--json"],
        {
          cwd: root,
          env: {
            PATH: process.env.PATH,
            HOME: root,
            TMPDIR: root,
            NODE_PATH: resolve("node_modules"),
            COWORK_CLI_CONFIG_DIR: root,
          },
          encoding: "utf8",
          timeout: 12_000,
        },
      );
      expect(result.status, result.stderr).toBe(ready ? 0 : 1);
      expect(result.stdout.trim().split("\n")).toHaveLength(1);
      expect(JSON.parse(result.stdout)).toMatchObject(
        ready
          ? { type: "detached_task", taskId: "created" }
          : { type: "error", code: "submission_unconfirmed", exitCode: 1 },
      );
    },
  );

  it("does not acknowledge a remote submission without a task id", async () => {
    const { exitCode, stdout, methods } = await runCli(
      ["run", "Write a draft", "--workspace-id", "fixture", "--json"],
      ({ reply }) => reply({ task: { status: "queued" } }),
    );
    expect(methods).toEqual(["connect", "task.create"]);
    expect(exitCode).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({
      type: "error",
      code: "submission_unconfirmed",
      exitCode: 1,
    });
  });

  it("includes the current answer when limited remote history has no answer event", async () => {
    const { exitCode, stdout } = await runCli([...attach, "--limit", "1"], ({ method, reply }) =>
      method === "task.events"
        ? reply({
            events: [
              {
                id: "status",
                type: "task_status",
                taskId: "task",
                payload: { status: "completed" },
              },
            ],
          })
        : reply({
            task: {
              id: "task",
              runId: "current",
              status: "completed",
              terminalStatus: "ok",
              resultSummary: "Saved.",
            },
          }),
    );
    const rows = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(exitCode).toBe(0);
    expect(rows.map((row) => row.type)).toEqual(["task_status", "result_summary", "task_outcome"]);
    expect(rows[1]).toMatchObject({ taskId: "task", runId: "current", message: "Saved." });
  });
  it("writes one JSON line for remote submission even when it first creates a workspace", async () => {
    const created = { taskId: "created", task: { id: "created", status: "queued" } };
    const { exitCode, stdout, methods } = await runCli(
      ["run", "Write a draft", "--json"],
      ({ method, reply }) => {
        if (method === "workspace.list") return reply({ workspaces: [] });
        if (method === "workspace.create") return reply({ workspace: { id: "fixture" } });
        return reply(created);
      },
    );
    expect(methods).toEqual(["connect", "workspace.list", "workspace.create", "task.create"]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe(JSON.stringify(created) + "\n");
  });

  it("keeps first-run build messages off the JSON output stream", async () => {
    const root = join(directory, "first-run");
    await mkdir(join(root, "bin"), { recursive: true });
    await copyFile("bin/cowork-cli.js", join(root, "bin/cowork-cli.js"));
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ private: true, scripts: { "build:cli": "node build.cjs" } }),
    );
    await writeFile(
      join(root, "build.cjs"),
      `const fs = require("node:fs");
       console.log("compiling fixture");
       fs.mkdirSync("dist/cli/cli", { recursive: true });
       fs.copyFileSync("result.cjs", "dist/cli/cli/main.js");`,
    );
    await writeFile(
      join(root, "result.cjs"),
      'exports.main = () => console.log(JSON.stringify({ type: "task_outcome", exitCode: 0 }));',
    );
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["bin/cowork-cli.js", "--json"],
      {
        cwd: root,
        env: {
          ...process.env,
          HOME: root,
          npm_config_cache: join(root, "cache"),
          npm_config_offline: "true",
        },
        encoding: "utf8",
        timeout: 12_000,
      },
    );
    expect(status, stderr).toBe(0);
    expect(stdout.trim()).toBe('{"type":"task_outcome","exitCode":0}');
    expect(stderr).toContain("compiling fixture");
  }, 15_000);

  it.each([
    { terminalStatus: "ok", expected: "verified", code: 0 },
    { terminalStatus: "partial_success", expected: "partial", code: 1 },
    { terminalStatus: "needs_user_action", expected: "needs_action", code: 3 },
    { terminalStatus: undefined, expected: "legacy", code: 0 },
  ])(
    "exits with the JSON record for $expected",
    async ({ terminalStatus, expected, code }) => {
      const { stdout, exitCode } = await runCli(attach, ({ method, reply }) => {
        if (method === "task.events") return reply({ events: [] });
        reply({
          task: {
            id: "task",
            status: "completed",
            terminalStatus,
            runId: "current",
            runRevision: 7,
          },
        });
      });
      expect(exitCode).toBe(code);
      expect(JSON.parse(stdout)).toMatchObject({
        type: "task_outcome",
        outcome: expected,
        successful: expected === "verified",
        exitCode: code,
        runId: "current",
        runRevision: 7,
      });
    },
    15_000,
  );

  it("reconnects without resubmitting and ignores a stale in-flight success", async () => {
    let reads = 0;
    const stale = {
      taskId: "task",
      type: "task_completed",
      eventId: "only-once",
      payload: { runId: "old", runRevision: 3 },
    };
    const { stdout, exitCode, methods } = await runCli(
      attach,
      ({ method, reply, event, disconnect }) => {
        if (method === "task.events") {
          event(stale);
          return reply({ events: [stale] });
        }
        reads++;
        if (reads === 1) return disconnect();
        if (reads === 2) {
          event({
            taskId: "task",
            type: "task_resumed",
            payload: { newRunStarted: true, runId: "new", runRevision: 4 },
          });
          return reply({
            task: {
              id: "task",
              status: "completed",
              terminalStatus: "ok",
              runId: "old",
              runRevision: 3,
            },
          });
        }
        reply({
          task: {
            id: "task",
            status: "completed",
            terminalStatus: "partial_success",
            runId: "new",
            runRevision: 5,
          },
        });
      },
    );
    expect(exitCode).toBe(1);
    expect(stdout.match(/only-once/g)).toHaveLength(1);
    expect(JSON.parse(stdout.trim().split("\n").at(-1)!)).toMatchObject({
      outcome: "partial",
      runId: "new",
      runRevision: 5,
    });
    expect(methods).toEqual([
      "connect",
      "task.events",
      "task.get",
      "connect",
      "task.events",
      "task.get",
      "task.get",
    ]);
  }, 15_000);

  it.skipIf(process.platform === "win32")(
    "returns 130 on SIGINT during a snapshot read without cancelling the task",
    async () => {
      const { stdout, exitCode, methods } = await runCli(attach, ({ method, reply, child }) => {
        if (method === "task.events") return reply({ events: [] });
        child.kill("SIGINT");
      });
      expect(exitCode).toBe(130);
      expect(JSON.parse(stdout)).toMatchObject({ outcome: "client_interrupted", exitCode: 130 });
      expect(methods).toEqual(["connect", "task.events", "task.get"]);
    },
    15_000,
  );
});
