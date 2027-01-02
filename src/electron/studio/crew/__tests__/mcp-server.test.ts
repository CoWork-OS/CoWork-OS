import { type ChildProcess, spawn } from "node:child_process";
import * as http from "node:http";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioToolCall, StudioToolResult } from "../../contracts";
import { STUDIO_TOOL_NAMES } from "../../tools";
import type { StudioMcpAccess } from "../bridge";
import { type StudioMcpDeps, StudioMcpServer } from "../mcp-server";

const SHIM = path.join(__dirname, "..", "mcp-stdio-shim.ts");
let server: StudioMcpServer;
let calls: StudioToolCall[];
let answer: (call: StudioToolCall) => Promise<StudioToolResult>;
let access: StudioMcpAccess;
let endTurn: () => void;

async function start(options: Partial<StudioMcpDeps> = {}) {
  server = new StudioMcpServer({
    call: (call) => {
      calls.push(call);
      return answer(call);
    },
    execPath: process.execPath,
    shimPath: SHIM,
    ...options,
  });
  access = await server.accessFor("seat-1");
  endTurn = server.openTurn("seat-1", () => undefined);
}

beforeEach(async () => {
  calls = [];
  answer = async () => ({ ok: true, text: "fine" });
  await start();
});
afterEach(() => server.close());

/** Plain http, because fetch does not let a test choose Host. */
function send(
  body: unknown,
  options: {
    token?: string;
    headers?: http.OutgoingHttpHeaders;
    method?: string;
    path?: string;
    onText?: (text: string) => void;
  } = {},
): Promise<{ status: number; text: string; type: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      access.http.url.replace("/mcp", options.path ?? "/mcp"),
      {
        method: options.method ?? "POST",
        agent: false,
        headers: {
          authorization: `Bearer ${options.token ?? access.http.token}`,
          ...options.headers,
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (chunk: string) => {
          text += chunk;
          options.onText?.(text);
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            text,
            type: response.headers["content-type"] ?? "",
          }),
        );
      },
    );
    request.on("error", reject);
    request.end(typeof body === "string" ? body : JSON.stringify(body));
  });
}
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const lastEvent = (text: string) =>
  JSON.parse(
    text
      .trim()
      .split("\n")
      .at(-1)!
      .replace(/^data: /, ""),
  );

describe("the Studio's MCP server", () => {
  it("presents the matching catalog on each connection and rejects film actions for a research project", async () => {
    const other = await server.accessFor("seat-r", "research");
    server.openTurn("seat-r", () => undefined);
    const options = { token: other.http.token };
    const list = lastEvent((await send(rpc("tools/list"), options)).text).result.tools;
    expect(JSON.stringify(list)).toContain("studio_item_update");
    expect(JSON.stringify(list)).not.toMatch(/studio_shot_update|frames_dir|send_code|first_frame/);
    expect(JSON.stringify(lastEvent((await send(rpc("tools/list"))).text))).toContain(
      "studio_shot_update",
    );
    const blocked = lastEvent(
      (
        await send(
          rpc("tools/call", { name: "studio_shot_update", arguments: { shot: "s1" } }),
          options,
        )
      ).text,
    );
    expect(blocked.result?.isError || !!blocked.error).toBe(true);
    expect(calls).toEqual([]);
  });
  it("listens on this computer only and knows agents by their token", async () => {
    expect(access.http.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const other = await server.accessFor("seat-2");
    server.openTurn("seat-2", () => undefined);
    // The name differs too, so no other server can be taken for this one.
    expect(other.name).toMatch(/^studio_[0-9a-f]{8}$/);
    expect(other.name).not.toBe(access.name);
    expect(other.http.url).toBe(access.http.url);
    expect((await server.accessFor("seat-1")).http.token).toBe(access.http.token);
    const call = rpc("tools/call", { name: "studio_status", arguments: { seatId: "seat-1" } });
    await send(call, { token: other.http.token });
    expect(calls).toEqual([expect.objectContaining({ seatId: "seat-2", tool: "studio_status" })]);
  });

  it("refuses strangers, web pages and other addresses before it reads anything", async () => {
    expect((await send("{}", { token: "wrong" })).status).toBe(401);
    expect((await send("{}", { token: "wrong", path: "/nothing" })).status).toBe(401);
    expect((await send("{}", { headers: { host: "evil.test" } })).status).toBe(403);
    expect((await send("{}", { headers: { origin: "http://127.0.0.1" } })).status).toBe(403);
    expect((await send("{}", { path: "/hook" })).status).toBe(404);
    expect((await send("", { method: "GET" })).status).toBe(405);
    expect((await send("not json")).status).toBe(400);
    expect((await send("[]")).status).toBe(400);
    expect((await send("x".repeat(600 * 1024))).status).toBe(413);
    expect(calls).toEqual([]);
  });

  it("takes calls only during a turn, and asks the session before each of them", async () => {
    const call = async () =>
      lastEvent((await send(rpc("tools/call", { name: "studio_status" }))).text).result;
    endTurn();
    expect(await call()).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("turn is over") }],
    });
    // A program may still look at the tools while it starts.
    expect((await send(rpc("tools/list"))).status).toBe(200);
    let full = true;
    const end = server.openTurn("seat-1", () => {
      if (!full) throw new Error("secret reason");
    });
    expect((await call()).isError).toBe(false);
    full = false;
    const refused = await call();
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).not.toContain("secret");
    expect(calls).toHaveLength(1);

    full = true;
    let ended = false;
    answer = (request) =>
      new Promise((resolve) =>
        request.signal!.addEventListener("abort", () => {
          ended = true;
          resolve({ ok: false, text: "" });
        }),
      );
    const open = send(rpc("tools/call", { name: "studio_wait", arguments: { seconds: 20 } }));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    end();
    await open;
    expect(ended).toBe(true);
  });

  it("ends a wait before programs give up on it", async () => {
    const { tools } = JSON.parse((await send(rpc("tools/list"))).text).result;
    const wait = tools.find((tool: { name: string }) => tool.name === "studio_wait");
    expect(wait.inputSchema.properties.seconds.maximum).toBe(50);
    expect(wait.description).not.toContain("300");
    for (const seconds of [300, "300", 20]) {
      await send(rpc("tools/call", { name: "studio_wait", arguments: { seconds } }));
    }
    expect(calls.map(({ input }) => input)).toEqual([
      { seconds: 50 },
      { seconds: 50 },
      { seconds: 20 },
    ]);
  });

  it("speaks the protocol", async () => {
    const hello = await send(rpc("initialize", { protocolVersion: "2025-03-26" }));
    expect(JSON.parse(hello.text).result).toMatchObject({
      protocolVersion: "2025-03-26",
      serverInfo: { name: "studio" },
    });
    expect((await send({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect(JSON.parse((await send(rpc("ping"))).text).result).toEqual({});
    const { tools } = JSON.parse((await send(rpc("tools/list"))).text).result;
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual([...STUDIO_TOOL_NAMES]);
    expect(JSON.parse((await send(rpc("resources/list"))).text).error.code).toBe(-32601);
  });

  it("answers a call as a stream or as plain JSON, and hides what broke", async () => {
    const call = rpc("tools/call", { name: "studio_inbox" });
    const stream = await send(call);
    expect(stream.type).toBe("text/event-stream");
    expect(lastEvent(stream.text).result).toEqual({
      content: [{ type: "text", text: "fine" }],
      isError: false,
    });
    const plain = await send(call, { headers: { accept: "application/json" } });
    expect(JSON.parse(plain.text).result.content[0].text).toBe("fine");
    answer = async () => {
      throw new Error("secret detail");
    };
    const broken = lastEvent((await send(call)).text).result;
    expect(broken.isError).toBe(true);
    expect(broken.content[0].text).not.toContain("secret");
    const unknown = lastEvent((await send(rpc("tools/call", { name: "approve" }))).text).result;
    expect(unknown.isError).toBe(true);
  });

  it("keeps a long wait open and reports progress to programs that ask for it", async () => {
    await server.close();
    await start({ keepaliveMs: 10 });
    // The tool answers only once the program has seen enough signs of life, however slow they are.
    const waitFor = (sign: string, times: number) => {
      let enough = () => {};
      const seen = new Promise<void>((resolve) => (enough = resolve));
      answer = async () => {
        await seen;
        return { ok: true, text: "came" };
      };
      return (text: string) => {
        if (text.split(sign).length > times) enough();
      };
    };
    const quiet = await send(rpc("tools/call", { name: "studio_wait" }), {
      onText: waitFor(": working", 3),
    });
    expect(lastEvent(quiet.text).result.content[0].text).toBe("came");
    const params = { name: "studio_wait", _meta: { progressToken: "p" } };
    const loud = await send(rpc("tools/call", params), {
      onText: waitFor('"method":"notifications/progress"', 1),
    });
    expect(lastEvent(loud.text).result.content[0].text).toBe("came");
  });

  it("ends a call when the program cancels it, goes away, or loses its seat", async () => {
    const ended: string[] = [];
    answer = (call) =>
      new Promise((resolve) =>
        call.signal!.addEventListener("abort", () => {
          ended.push(call.seatId);
          resolve({ ok: false, text: "ended" });
        }),
      );
    const open = send(rpc("tools/call", { name: "studio_wait" }, 7));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } });
    await open;
    expect(ended).toHaveLength(1);

    const gone = http.request(access.http.url, {
      method: "POST",
      agent: false,
      headers: { authorization: `Bearer ${access.http.token}` },
    });
    gone.on("error", () => {});
    gone.end(JSON.stringify(rpc("tools/call", { name: "studio_wait" })));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    gone.destroy();
    await vi.waitFor(() => expect(ended).toHaveLength(2));

    const last = send(rpc("tools/call", { name: "studio_wait" }));
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    server.revoke("seat-1");
    await last;
    expect(ended).toHaveLength(3);
    expect((await send(rpc("ping"))).status).toBe(401);
  });

  it("limits calls per minute and open calls per agent, not for the others", async () => {
    await server.close();
    let now = 0;
    await start({ now: () => now, rateLimit: { max: 2, windowMs: 1_000 } });
    const other = (await server.accessFor("seat-2")).http.token;
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await send(rpc("ping"))).status);
    expect(statuses).toEqual([200, 200, 429]);
    expect((await send(rpc("ping"), { token: other })).status).toBe(200);
    now = 1_001;
    expect((await send(rpc("ping"))).status).toBe(200);

    await server.close();
    await start();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    answer = () => gate.then(() => ({ ok: true, text: "" }));
    calls = [];
    const waiting = Array.from({ length: 16 }, (_, id) =>
      send(rpc("tools/call", { name: "studio_wait" }, id)),
    );
    await vi.waitFor(() => expect(calls).toHaveLength(16));
    expect((await send(rpc("ping"))).status).toBe(503);
    release();
    await Promise.all(waiting);
  });
});

/** The parts of an answer that are looked at here. */
interface Answer {
  id: unknown;
  result?: { serverInfo: { name: string }; content: Array<{ text: string }> };
  error?: { code: number; message: string };
}

describe("the shim for programs that speak over standard input", () => {
  let child: ChildProcess | null = null;
  let lines: Answer[];
  let errors: string;

  function run(env = access.stdio.env) {
    lines = [];
    errors = "";
    child = spawn(access.stdio.command, access.stdio.args, {
      env: { PATH: process.env.PATH, ...env },
      stdio: "pipe",
    });
    createInterface({ input: child.stdout! }).on("line", (line) => lines.push(JSON.parse(line)));
    child.stderr!.on("data", (chunk) => (errors += String(chunk)));
    return child;
  }
  const write = (message: unknown) => child!.stdin!.write(`${JSON.stringify(message)}\n`);
  const exited = () => new Promise<number | null>((resolve) => child!.once("exit", resolve));

  afterEach(() => {
    child?.kill("SIGKILL");
    child = null;
  });

  it("passes messages on, one line per answer, and ends with its input", async () => {
    run();
    answer = async () => ({ ok: true, text: "çizgi\nüç" });
    write(rpc("initialize", { protocolVersion: "2025-06-18" }));
    write({ jsonrpc: "2.0", method: "notifications/initialized" });
    write(rpc("tools/call", { name: "studio_inbox", arguments: {} }, "b"));
    child!.stdin!.write("no json\n");
    await vi.waitFor(() => expect(lines).toHaveLength(3), 10_000);
    expect(lines.find((line) => line.id === 1)?.result?.serverInfo.name).toBe("studio");
    expect(lines.find((line) => line.id === "b")?.result?.content[0].text).toBe("çizgi\nüç");
    expect(lines.find((line) => line.id === null)?.error?.code).toBe(-32700);
    expect(calls[0].seatId).toBe("seat-1");
    const end = exited();
    child!.stdin!.end();
    expect(await end).toBe(0);
  });

  it("answers with an error when CoWork does not know it or is gone, and shows no token", async () => {
    run();
    server.revoke("seat-1");
    write(rpc("ping", undefined, 1));
    await vi.waitFor(() => expect(lines).toHaveLength(1), 10_000);
    expect(lines[0].error?.message).toContain("no longer knows");
    await server.close();
    write(rpc("ping", undefined, 2));
    await vi.waitFor(() => expect(lines).toHaveLength(2), 10_000);
    expect(lines[1]).toMatchObject({
      id: 2,
      error: { message: expect.stringContaining("CoWork OS") },
    });
    expect(JSON.stringify(lines) + errors).not.toContain(access.http.token);
  });

  it("ends a wait inside CoWork when the agent is gone", async () => {
    let ended = false;
    answer = (call) =>
      new Promise((resolve) =>
        call.signal!.addEventListener("abort", () => {
          ended = true;
          resolve({ ok: false, text: "" });
        }),
      );
    run();
    write(rpc("tools/call", { name: "studio_wait", arguments: { seconds: 300 } }));
    await vi.waitFor(() => expect(calls).toHaveLength(1), 10_000);
    child!.stdin!.end();
    await vi.waitFor(() => expect(ended).toBe(true), 10_000);
  });

  it("sends nothing to an address that is not on this computer", async () => {
    run({ ...access.stdio.env, COWORK_STUDIO_MCP_URL: "http://example.test/mcp" });
    expect(await exited()).toBe(2);
  });
});
