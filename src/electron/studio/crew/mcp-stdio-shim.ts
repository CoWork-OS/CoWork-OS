/**
 * For agents that speak MCP only over standard input and output: a small program of its own that
 * passes each JSON-RPC line on to the Studio's address on this computer and writes the answer
 * back. The agent starts it, so it uses nothing but Node and knows nothing about the Studio.
 *
 * Standard output belongs to the protocol. Problems become JSON-RPC errors, and neither the
 * address nor the token is ever written anywhere.
 */
import * as http from "node:http";
import { createInterface } from "node:readline";

const url = process.env.COWORK_STUDIO_MCP_URL ?? "";
const token = process.env.COWORK_STUDIO_MCP_TOKEN ?? "";
// Nothing that this program may start or print later needs them.
delete process.env.COWORK_STUDIO_MCP_TOKEN;

const MAX_LINE = 512 * 1024;
const MAX_ANSWER = 4 * 1024 * 1024;
const open = new Set<http.ClientRequest>();
let inputEnded = false;

type Id = string | number | null;

function write(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function fail(id: Id | undefined, message: string): void {
  if (id === undefined) return;
  write({ jsonrpc: "2.0", id, error: { code: -32000, message } });
}

function describe(status: number): string {
  if (status === 401)
    return "CoWork OS no longer knows this agent. Start its turn again in CoWork OS.";
  if (status === 413) return "This is too long for the Studio.";
  if (status === 429 || status === 503) return "Too many calls to the Studio. Wait a minute.";
  return `The Studio answered with status ${status}.`;
}

/** Writes the JSON of one event of a stream; comments that keep it open have none. */
function writeEvent(event: string): boolean {
  const data = event
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data) return false;
  const message = JSON.parse(data) as Record<string, unknown>;
  write(message);
  return "result" in message || "error" in message;
}

function forward(line: string): void {
  let message: { id?: Id; method?: unknown };
  try {
    message = JSON.parse(line) as typeof message;
    if (!message || typeof message !== "object") throw new Error();
  } catch {
    write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const { id } = message;
  if (Buffer.byteLength(line) > MAX_LINE) return fail(id, describe(413));

  let answered = false;
  const finish = (problem?: string) => {
    if (!answered && problem) fail(id, problem);
    answered = true;
  };
  const request = http.request(
    url,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(line),
        accept: "application/json, text/event-stream",
      },
    },
    (response) => {
      const status = response.statusCode ?? 0;
      if (status !== 200) {
        response.resume();
        // 202 is the answer to a notification.
        finish(status === 202 ? undefined : describe(status));
        return;
      }
      const streams = (response.headers["content-type"] ?? "").includes("text/event-stream");
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        text += chunk;
        if (text.length > MAX_ANSWER) {
          request.destroy();
          return;
        }
        if (!streams) return;
        text = text.replace(/\r\n/g, "\n");
        for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
          const event = text.slice(0, end);
          text = text.slice(end + 2);
          try {
            if (writeEvent(event)) answered = true;
          } catch {
            finish("The Studio's answer could not be read.");
          }
        }
      });
      response.on("end", () => {
        if (streams) return finish("The Studio ended the call without an answer.");
        try {
          write(JSON.parse(text));
          answered = true;
        } catch {
          finish("The Studio's answer could not be read.");
        }
      });
      // The stream can break after its headers, for example when CoWork is closed.
      response.on("error", () => finish("The connection to CoWork OS was lost."));
    },
  );
  open.add(request);
  request.on("error", () => finish("CoWork OS cannot be reached. It may be closed."));
  request.on("close", () => {
    finish("The connection to CoWork OS was lost.");
    open.delete(request);
    if (inputEnded && open.size === 0) process.exit(0);
  });
  request.end(line);
}

function run(): void {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(url) || !token) {
    process.stderr.write("This program is started by an agent that works in CoWork OS Studio.\n");
    process.exit(2);
  }
  // The agent is gone: its calls end, and a wait inside CoWork ends with them.
  const quit = () => {
    for (const request of open) request.destroy();
    process.exit(0);
  };
  process.stdout.on("error", quit);
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (line.trim()) forward(line);
  });
  lines.on("close", () => {
    inputEnded = true;
    if (open.size === 0) process.exit(0);
    // Short calls may still finish; a long wait has nobody to answer to.
    setTimeout(quit, 2_000).unref();
  });
}

run();
