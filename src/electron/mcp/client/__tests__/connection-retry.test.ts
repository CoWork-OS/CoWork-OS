import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { MCPClientManager } from "../MCPClientManager";
import { MCPServerConnection } from "../MCPServerConnection";
import { MCPSettingsManager } from "../../settings";
import { DEFAULT_MCP_SETTINGS } from "../../types";
import type { MCPClientEvent, MCPConnectionStatus, MCPServerConfig } from "../../types";

/** A WebSocket MCP server on loopback that can go down and come back on the same port. */
class FixtureServer {
  port = 0;
  /** Answers `initialize` with this error instead of a result. */
  refuse: string | null = null;
  initializes = 0;
  private server: WebSocketServer | null = null;

  get url(): string {
    return `ws://127.0.0.1:${this.port}`;
  }

  get clients(): number {
    return this.server?.clients.size ?? 0;
  }

  async start(): Promise<void> {
    const server = new WebSocketServer({ host: "127.0.0.1", port: this.port });
    this.server = server;
    server.on("connection", (socket) => {
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString());
        if (message.id === undefined) return;
        const reply = (payload: Record<string, unknown>) =>
          socket.send(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }));
        if (message.method === "initialize") {
          this.initializes++;
          if (this.refuse) return reply({ error: { code: -32000, message: this.refuse } });
          return reply({
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "fixture", version: "1.0.0" },
            },
          });
        }
        reply({ result: { tools: [{ name: "echo", inputSchema: { type: "object" } }] } });
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    this.port = (server.address() as AddressInfo).port;
  }

  dropClients(): void {
    for (const client of this.server?.clients ?? []) client.terminate();
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    this.dropClients();
    this.server = null;
    await closed;
  }
}

describe("MCP connection retries", () => {
  let server: FixtureServer;
  let connection: MCPServerConnection;
  let statuses: MCPConnectionStatus[];

  const create = (maxReconnectAttempts = 3, reconnectDelayMs = 20) => {
    connection = new MCPServerConnection(
      {
        id: "retry-fixture",
        name: "Retry fixture",
        enabled: true,
        transport: "websocket",
        url: server.url,
        connectionTimeout: 3_000,
      },
      { maxReconnectAttempts, reconnectDelayMs },
    );
    statuses = [];
    connection.on("status_changed", (status) => statuses.push(status));
    connection.on("error", () => {});
  };
  const open = async (maxReconnectAttempts?: number, reconnectDelayMs?: number) => {
    create(maxReconnectAttempts, reconnectDelayMs);
    await connection.connect();
    statuses.length = 0;
  };
  const count = (status: MCPConnectionStatus) => statuses.filter((s) => s === status).length;
  /** Longer than all three delays together (20, 40 and 80 ms, and jitter). */
  const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(async () => {
    server = new FixtureServer();
    await server.start();
  });

  afterEach(async () => {
    await connection?.disconnect();
    await server.stop();
  });

  it("keeps trying when the server is still down for the first attempt", async () => {
    await open(5, 50);
    await server.stop();
    await expect.poll(() => count("reconnecting")).toBe(2);
    await server.start();

    await expect.poll(() => connection.getStatus().status, { timeout: 3_000 }).toBe("connected");
    expect(statuses).not.toContain("error");
    expect(connection.getTools().map((tool) => tool.name)).toEqual(["echo"]);
  });

  it("ends in error after the last allowed attempt", async () => {
    await open();
    await server.stop();

    await expect.poll(() => connection.getStatus().status).toBe("error");
    await settle();
    expect(statuses).toEqual([
      "reconnecting",
      "connecting",
      "reconnecting",
      "connecting",
      "reconnecting",
      "connecting",
      "error",
    ]);
    expect(connection.getStatus().error).toContain("ECONNREFUSED");
  });

  it("gives a later outage the full number of attempts again", async () => {
    await open(2, 200);
    for (let outage = 0; outage < 2; outage++) {
      statuses.length = 0;
      await server.stop();
      await expect.poll(() => count("reconnecting")).toBe(2);
      await server.start();
      await expect.poll(() => connection.getStatus().status).toBe("connected");
    }
  });

  it("stops at an authorization error", async () => {
    await open();
    server.refuse = "invalid_grant";
    server.dropClients();

    await expect.poll(() => connection.getStatus().status).toBe("error");
    await settle();
    expect(statuses).toEqual(["reconnecting", "connecting", "error"]);
    expect(server.initializes).toBe(2);
  });

  it("does not retry a connection that the person started", async () => {
    await server.stop();
    create();
    await expect(connection.connect()).rejects.toThrow("ECONNREFUSED");
    await settle();
    expect(statuses).toEqual(["connecting", "error"]);
  });

  it("stops when the person disconnects during the backoff", async () => {
    await open(3, 100);
    await server.stop();
    await expect.poll(() => count("reconnecting")).toBe(2);
    await connection.disconnect();
    const seen = statuses.length;
    await server.start();

    await settle(600);
    expect(statuses).toHaveLength(seen);
    expect(statuses.at(-1)).toBe("disconnected");
    expect(server.initializes).toBe(1);
  });

  it("stops when the person disconnects while an attempt is under way", async () => {
    await open();
    await server.stop();
    // Accepts the socket but never answers the WebSocket handshake.
    const sockets = new Set<net.Socket>();
    const silent = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
      socket.resume();
    });
    await new Promise<void>((resolve) => silent.listen(server.port, "127.0.0.1", resolve));
    try {
      await expect.poll(() => sockets.size).toBe(1);
      await connection.disconnect();
      await expect.poll(() => sockets.size).toBe(0);
      await settle();
      expect(statuses.at(-1)).toBe("disconnected");
      expect(count("disconnected")).toBe(1);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => silent.close(() => resolve()));
    }
  });

  it("connects once when the person connects during the backoff", async () => {
    await open(3, 300);
    server.dropClients();
    await expect.poll(() => count("reconnecting")).toBe(1);
    await connection.connect();

    await settle(600);
    expect(statuses).toEqual(["reconnecting", "connecting", "connected"]);
    expect(server.clients).toBe(1);
  });
});

describe("MCPClientManager while a server is being reconnected", () => {
  const id = "retry-fixture";
  let server: FixtureServer;
  let manager: MCPClientManager;
  let events: string[];
  const status = () => manager.getServerStatus(id)?.status;
  const count = (type: MCPClientEvent["type"]) => events.filter((e) => e === type).length;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

  beforeEach(async () => {
    server = new FixtureServer();
    await server.start();
    const config: MCPServerConfig = {
      id,
      name: "Retry fixture",
      enabled: true,
      transport: "websocket",
      url: server.url,
      connectionTimeout: 3_000,
    };
    vi.spyOn(MCPSettingsManager, "getServer").mockReturnValue(config);
    vi.spyOn(MCPSettingsManager, "loadSettings").mockReturnValue({
      ...DEFAULT_MCP_SETTINGS,
      servers: [config],
      maxReconnectAttempts: 3,
      reconnectDelayMs: 200,
    });
    vi.spyOn(MCPSettingsManager, "updateServerError").mockImplementation(() => {});
    vi.spyOn(MCPSettingsManager, "updateServerTools").mockImplementation(() => {});
    // @ts-expect-error - reset singleton
    MCPClientManager.instance = null;
    manager = MCPClientManager.getInstance();
    events = [];
    manager.on("event", (event: MCPClientEvent) => events.push(event.type));
    await manager.connectServer(id);
    events.length = 0;
  });

  afterEach(async () => {
    await manager.shutdown();
    await server.stop();
    vi.restoreAllMocks();
  });

  it("reports every attempt, no error, and the tools once it is back", async () => {
    await server.stop();
    await expect.poll(() => count("server_reconnecting")).toBe(2);
    expect(manager.getAllTools()).toEqual([]);
    await server.start();

    await expect.poll(status).toBe("connected");
    expect(events).not.toContain("server_error");
    expect(count("server_connected")).toBe(1);
    expect(manager.getAllTools().map((tool) => tool.name)).toEqual(["echo"]);
  });

  it("reports one error when the attempts run out", async () => {
    await server.stop();
    await expect.poll(status, { timeout: 3_000 }).toBe("error");
    expect(count("server_error")).toBe(1);
  });

  it("stops for good when the server is disconnected during the backoff", async () => {
    server.dropClients();
    await expect.poll(status, { interval: 10 }).toBe("reconnecting");
    await manager.disconnectServer(id);
    await settle();
    expect(server.initializes).toBe(1);
    expect(events.at(-1)).toBe("server_disconnected");
  });

  it("opens one connection when the person connects during the backoff", async () => {
    server.dropClients();
    await expect.poll(status, { interval: 10 }).toBe("reconnecting");
    await manager.connectServer(id);
    await settle();
    expect(status()).toBe("connected");
    expect(server.initializes).toBe(2);
    expect(server.clients).toBe(1);
    expect(events.at(-1)).not.toBe("server_disconnected");
    expect(count("server_connected")).toBe(1);
  });
});
