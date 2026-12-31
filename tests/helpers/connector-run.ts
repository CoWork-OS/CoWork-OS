import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSync } from "esbuild";
import { afterEach } from "vitest";

export interface Sent {
  method: string;
  url: string;
  body?: unknown;
}

let folder: string | undefined;

afterEach(() => {
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** Runs the real connector and returns what it sent and answered. Nothing reaches the network. */
export function run(
  connector: string,
  calls: Array<[tool: string, args: Record<string, unknown>]>,
  options: {
    env?: Record<string, string>;
    args?: string[];
    /** The answer to every request that `replies` has no answer for. */
    reply?: unknown;
    /** Answers by a part of the address; the first match counts. */
    replies?: Array<[addressPart: string, reply: unknown]>;
  } = {},
) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-connector-")));
  folder = root;
  const server = buildSync({
    entryPoints: [`connectors/${connector}-mcp/src/index.ts`],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
  }).outputFiles[0].text;
  const fetch = `globalThis.fetch = async (url, init = {}) => {
    const sent = { method: init.method ?? "GET", url: String(url), body: init.body && JSON.parse(init.body) };
    const headers = Object.fromEntries(new Headers(init.headers));
    require("node:fs").appendFileSync(__dirname + "/sent", JSON.stringify({ sent, headers }) + "\\n");
    const match = ${JSON.stringify(options.replies ?? [])}.find(([part]) => String(url).includes(part));
    return Response.json(match ? match[1] : ${JSON.stringify(options.reply ?? {})});
  };\n`;
  const file = path.join(root, "server.cjs");
  fs.writeFileSync(file, fetch + server);
  fs.writeFileSync(path.join(root, "sent"), "");

  const messages = [
    { method: "notifications/initialized" },
    { id: 0, method: "tools/list" },
    ...calls.map(([name, args], id) => ({
      id: id + 1,
      method: "tools/call",
      params: { name, arguments: args },
    })),
  ];
  const { stdout } = spawnSync(
    process.execPath,
    // Leave time for the answers: the connector exits as soon as its input ends.
    ["-e", FEED, file, ...(options.args ?? [])],
    {
      input: messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n"),
      env: {
        PATH: process.env.PATH,
        HOME: root,
        COWORK_USER_DATA_DIR: root,
        COWORK_WORKSPACE_ROOT: root,
        ...options.env,
      },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  const lines = (text: string) => text.split("\n").filter(Boolean);
  // Files in the connector's folder read as "./name", since the folder differs on every run.
  const requests = lines(fs.readFileSync(path.join(root, "sent"), "utf8")).map(
    (line) =>
      JSON.parse(line, (_key, value) =>
        typeof value === "string" && value.startsWith(root + path.sep)
          ? `./${path.relative(root, value)}`
          : value,
      ) as { sent: Sent; headers: Record<string, string> },
  );
  const answers = lines(stdout).map((line) => JSON.parse(line));
  return {
    sent: requests.map(({ sent }) => sent).sort((a, b) => (a.url < b.url ? -1 : 1)),
    headers: requests.map(({ headers }) => headers),
    answers: answers.filter(({ id }) => id !== 0).map(({ result }) => result),
    tools: (answers.find(({ id }) => id === 0)?.result.tools ?? []).map(
      ({ name }: { name: string }) => name,
    ) as string[],
  };
}

/** Starts the connector, passes the messages on and stops it once each request has an answer. */
const FEED = `
  const [file, ...args] = process.argv.slice(1);
  const input = require("node:fs").readFileSync(0, "utf8");
  const child = require("node:child_process").spawn(process.execPath, [file, ...args], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
    if (output.split("\\n").length > input.split("\\n").length - 1) child.kill();
  });
  child.on("close", () => process.stdout.write(output));
  child.stdin.write(input + "\\n");
`;
