import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MCPServerConnection } from "../MCPServerConnection";
import type { MCPConnectionStatus } from "../../types";

type Reply = { status: number; body?: string } | "hang";

/** A Streamable HTTP server on loopback that can forget its sessions, stop and start again. */
class FixtureServer {
  port = 0;
  stateful = true;
  sessions = new Set<string>();
  methods: string[] = [];
  /** Overrides the reply to the next request for a method. */
  next = new Map<string, Reply>();
  private issued = 0;
  private server: http.Server | null = null;

  get url(): string {
    return `http://127.0.0.1:${this.port}/mcp`;
  }

  count(method: string): number {
    return this.methods.filter((name) => name === method).length;
  }

  async start(): Promise<void> {
    const server = http.createServer((req, res) => void this.handle(req, res));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, "127.0.0.1", resolve);
    });
    this.port = (server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "DELETE") return void res.writeHead(200).end();
    const message = JSON.parse(raw);
    this.methods.push(message.method);

    const override = this.next.get(message.method);
    this.next.delete(message.method);
    if (override === "hang") return;
    if (override) return void res.writeHead(override.status).end(override.body);

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const reply = (payload: Record<string, unknown>) =>
      res
        .writeHead(200, headers)
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }));

    if (message.method === "server/discover")
      return void reply({ error: { code: -32601, message: "Method not found" } });
    if (message.method === "initialize") {
      if (this.stateful) {
        const session = `session-${++this.issued}`;
        this.sessions.add(session);
        headers["Mcp-Session-Id"] = session;
      }
      return void reply({
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "fixture", version: "1.0.0" },
        },
      });
    }
    if (this.stateful) {
      const session = req.headers["mcp-session-id"];
      if (!session) return void res.writeHead(400).end("Missing session");
      if (!this.sessions.has(String(session)))
        return void res.writeHead(404).end("Session not found");
    }
    if (message.id === undefined) return void res.writeHead(202).end();
    if (message.method === "tools/list")
      return void reply({
        result: { tools: [{ name: "echo", inputSchema: { type: "object", properties: {} } }] },
      });
    reply({ result: { content: [{ type: "text", text: "ok" }] } });
  }
}

describe("Streamable HTTP connection loss", () => {
  let server: FixtureServer;
  let connection: MCPServerConnection;
  let statuses: MCPConnectionStatus[];
  let errors: Error[];

  const open = async () => {
    connection = new MCPServerConnection(
      {
        id: "http-reconnect-fixture",
        name: "HTTP reconnect fixture",
        enabled: true,
        transport: "streamable-http",
        url: server.url,
        requestTimeout: 3_000,
      },
      { maxReconnectAttempts: 3, reconnectDelayMs: 20 },
    );
    statuses = [];
    errors = [];
    connection.on("status_changed", (status) => statuses.push(status));
    connection.on("error", (error) => errors.push(error));
    await connection.connect();
    statuses.length = 0;
  };
  const reconnected = () =>
    expect.poll(() => statuses).toEqual(["reconnecting", "connecting", "connected"]);
  /** Longer than the longest first reconnect delay (20 ms and jitter). */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  beforeEach(async () => {
    server = new FixtureServer();
    await server.start();
  });

  afterEach(async () => {
    await connection?.disconnect();
    await server.stop();
  });

  it("reconnects when a tool call finds the session expired, without resending the call", async () => {
    await open();
    server.sessions.clear();

    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");
    await reconnected();

    expect(server.count("tools/call")).toBe(1);
    expect(errors).toHaveLength(1);
    await expect(connection.callTool("echo")).resolves.toMatchObject({
      content: [{ type: "text", text: "ok" }],
    });
  });

  it("reconnects once when several calls find the session expired", async () => {
    await open();
    server.sessions.clear();

    const calls = await Promise.allSettled([1, 2, 3].map(() => connection.callTool("echo")));
    expect(calls.map((call) => call.status)).toEqual(["rejected", "rejected", "rejected"]);
    await reconnected();
    await settle();

    expect(statuses).toHaveLength(3);
    expect(server.count("initialize")).toBe(2);
  });

  it("recovers from a server restart that lost its sessions", async () => {
    await open();
    await server.stop();
    await expect(connection.callTool("echo")).rejects.toThrow("fetch failed");
    server.sessions.clear();
    await server.start();

    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");
    await reconnected();
    await expect(connection.callTool("echo")).resolves.toBeTruthy();
  });

  it("keeps trying while the server is still starting", async () => {
    await open();
    server.sessions.clear();
    server.next.set("initialize", { status: 502, body: "starting up" });

    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");
    await expect.poll(() => statuses.at(-1)).toBe("connected");

    expect(statuses.filter((status) => status === "reconnecting")).toHaveLength(2);
    await expect(connection.callTool("echo")).resolves.toBeTruthy();
  });

  it("gives up after the allowed number of attempts", async () => {
    await open();
    server.sessions.clear();
    connection.on("status_changed", (status) => {
      if (status === "connecting") server.next.set("initialize", { status: 502, body: "down" });
    });
    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");

    const attempts = () => statuses.filter((status) => status === "connecting").length;
    await expect.poll(attempts).toBe(3);
    await settle();
    expect(attempts()).toBe(3);
    expect(statuses.at(-1)).toBe("error");
  });

  it.each([
    ["when the server asks to sign in again", 401, undefined],
    ["once a new connection takes its place", 502, () => connection.stopReconnecting()],
  ])("makes no further attempt %s", async (_when, status, onFailure) => {
    await open();
    server.sessions.clear();
    server.next.set("initialize", { status, body: "no" });
    connection.on("status_changed", (next) => {
      if (next === "error") onFailure?.();
    });

    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");
    await expect.poll(() => statuses.at(-1)).toBe("error");
    await settle();
    expect(statuses).toEqual(["reconnecting", "connecting", "error"]);
  });

  it("needs no reconnect after an outage when the server keeps no session", async () => {
    server.stateful = false;
    await open();
    await server.stop();
    await expect(connection.callTool("echo")).rejects.toThrow("fetch failed");
    await settle();
    await server.start();

    await expect(connection.callTool("echo")).resolves.toBeTruthy();
    expect(statuses).toEqual([]);
  });

  it("retries session recovery after a failed attempt", async () => {
    await open();
    server.sessions.clear();
    server.next.set("initialize", { status: 500, body: "starting up" });

    await connection.refreshTools();
    expect(server.count("initialize")).toBe(2);
    await connection.refreshTools();
    expect(server.count("initialize")).toBe(3);

    await expect(connection.callTool("echo")).resolves.toBeTruthy();
    expect(statuses).toEqual([]);
  });

  it("stays connected after a single failed request or an aborted call", async () => {
    await open();
    server.next.set("tools/call", { status: 500, body: "boom" });
    await expect(connection.callTool("echo")).rejects.toThrow("error 500");

    server.next.set("tools/call", "hang");
    const controller = new AbortController();
    const aborted = connection.callTool("echo", {}, { signal: controller.signal });
    const rejected = expect(aborted).rejects.toThrow("cancelled");
    await expect.poll(() => server.count("tools/call")).toBe(2);
    controller.abort();
    await rejected;

    await settle();
    expect(statuses).toEqual([]);
    expect(errors).toEqual([]);
    await expect(connection.callTool("echo")).resolves.toBeTruthy();
  });

  it("does not treat a 404 as a lost session when the server issued none", async () => {
    server.stateful = false;
    await open();
    server.next.set("tools/call", { status: 404 });
    await expect(connection.callTool("echo")).rejects.toThrow("MCP_TOOL_OUTCOME_UNCONFIRMED");
    await settle();
    expect(statuses).toEqual([]);
  });

  it("does not reconnect after an intentional disconnect, even with an expired session", async () => {
    await open();
    server.next.set("tools/call", "hang");
    const call = expect(connection.callTool("echo")).rejects.toThrow();
    await expect.poll(() => server.count("tools/call")).toBe(1);
    server.sessions.clear();
    await connection.disconnect();
    await call;

    await settle();
    expect(statuses).toEqual(["disconnected"]);
    expect(errors).toEqual([]);
  });
});
