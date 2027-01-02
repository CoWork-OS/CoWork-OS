import * as http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startApprovalServer, type ApprovalServer, type DecideRequest } from "../approval-server";

interface Reply {
  status: number;
  body: string;
}

function send(
  server: ApprovalServer,
  body: unknown,
  options: {
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    onText?: (text: string) => void;
  } = {},
): Promise<Reply> {
  const url = new URL(server.url);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: url.hostname,
        port: url.port,
        path: options.path ?? url.pathname,
        method: options.method ?? "POST",
        headers: { authorization: `Bearer ${server.token}`, ...options.headers },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
          options.onText?.(text);
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text }));
      },
    );
    request.on("error", reject);
    request.end(typeof body === "string" ? body : JSON.stringify(body));
  });
}

const call = (args: unknown, name = "approve") => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name, arguments: args },
});

function decisionOf(reply: Reply): unknown {
  const data = reply.body.split("\n").find((line) => line.startsWith("data: "))!;
  return JSON.parse(JSON.parse(data.slice(6)).result.content[0].text);
}

describe("Claude Code approval server", () => {
  let server: ApprovalServer;
  let decide: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    decide = vi.fn(async ({ input }) => ({ behavior: "allow", updatedInput: input }));
    server = await startApprovalServer(decide as unknown as DecideRequest, { keepaliveMs: 5 });
  });
  afterEach(() => server.close());

  it("listens on loopback with a fresh token each time", async () => {
    const other = await startApprovalServer(decide as unknown as DecideRequest);
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(server.token).toMatch(/^[0-9a-f]{64}$/);
    expect(other.token).not.toBe(server.token);
    await other.close();
  });

  it("passes a request on and returns the decision", async () => {
    const reply = await send(
      server,
      call({ tool_name: "Bash", input: { command: "ls" }, tool_use_id: "t1" }),
    );
    expect(reply.status).toBe(200);
    expect(decisionOf(reply)).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
    expect(decide).toHaveBeenCalledWith({
      tool: "Bash",
      input: { command: "ls" },
      toolUseId: "t1",
    });
  });

  it("keeps the connection alive while the person decides", async () => {
    // The person answers only once the caller has seen three signs of life, however slow they are.
    let enough = () => {};
    const seen = new Promise<void>((resolve) => (enough = resolve));
    const onText = (text: string) => {
      if (text.split(": waiting").length > 3) enough();
    };
    decide.mockImplementation(async () => {
      await seen;
      return { behavior: "deny", message: "no" };
    });
    const reply = await send(server, call({ tool_name: "Bash", input: {} }), { onText });
    expect(decisionOf(reply)).toEqual({ behavior: "deny", message: "no" });
  });

  it.each([
    ["no token", 401, { headers: { authorization: "" } }],
    ["a wrong token", 401, { headers: { authorization: `Bearer ${"0".repeat(64)}` } }],
    ["another Host", 403, { headers: { host: "evil.example" } }],
    ["a web page's Origin", 403, { headers: { origin: "http://127.0.0.1" } }],
    ["another path", 404, { path: "/" }],
    ["GET", 405, { method: "GET" }],
  ])("refuses %s", async (_name, status, options) => {
    const reply = await send(server, call({ tool_name: "Bash", input: {} }), options).catch(
      () => null,
    );
    if (reply) expect(reply.status).toBe(status);
    expect(decide).not.toHaveBeenCalled();
  });

  it("refuses a body that is too large or not JSON", async () => {
    const large = await send(server, "x".repeat(17 * 1024 * 1024)).catch(() => null);
    if (large) expect(large.status).toBe(413);
    expect((await send(server, "not json")).status).toBe(400);
    expect(decide).not.toHaveBeenCalled();
  });

  it("denies a malformed call and any failure to decide", async () => {
    for (const body of [call({}), call(null), call({ tool_name: "Bash", input: {} }, "other")]) {
      expect(decisionOf(await send(server, body))).toMatchObject({ behavior: "deny" });
    }
    expect(decide).not.toHaveBeenCalled();
    decide.mockRejectedValue(new Error("broken"));
    expect(decisionOf(await send(server, call({ tool_name: "Bash", input: {} })))).toMatchObject({
      behavior: "deny",
    });
  });

  it("answers the hook of auto mode only when asked to, and refuses when it can't decide", async () => {
    const event = {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    };
    expect(
      (await send(server, event, { path: "/hook" }).catch(() => ({ status: 404 }))).status,
    ).toBe(404);
    const onHook = vi.fn();
    const other = await startApprovalServer(decide as unknown as DecideRequest, { onHook });
    const answer = async (more = {}) =>
      JSON.parse((await send(other, { ...event, ...more }, { path: "/hook" })).body);
    onHook.mockResolvedValue({ decision: null });
    expect(await answer()).toEqual({});
    onHook.mockResolvedValue({ decision: "deny", reason: "no" });
    expect(await answer()).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "no" },
    });
    expect(await answer({ hook_event_name: "UserPromptSubmit" })).toEqual({});
    onHook.mockRejectedValue(new Error("broken"));
    expect(await answer()).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    const headers = { authorization: "Bearer x" };
    const stranger = await send(other, event, { path: "/hook", headers }).catch(() => null);
    if (stranger) expect(stranger.status).toBe(401);
    expect(onHook).toHaveBeenCalledTimes(4);
    await other.close();
  });

  it("answers nothing after it is closed", async () => {
    await server.close();
    await expect(send(server, call({}))).rejects.toThrow();
  });
});
