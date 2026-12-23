/**
 * The loopback memory endpoint: bearer tokens from MemoryHostTokenStore (hashed, constant-time
 * check), loopback Host/Origin, per-token scope. The server binds only to 127.0.0.1 (port 0).
 */
import * as http from "node:http";
import { connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const timing = vi.hoisted(() => ({ calls: 0 }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    timingSafeEqual: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
      timing.calls += 1;
      return actual.timingSafeEqual(a, b);
    },
  };
});
import {
  MemoryHostTokenStore,
  hashMemoryHostToken,
  memoryHostTokenBackingInMemory,
} from "../../../settings/memory-host-tokens";
import { MEMORY_HOST_REQUEST_TIMEOUT_MS, MemoryHostHttpServer } from "../MemoryHostHttpServer";
import { createMemoryHostEndpoint, shutdownMemoryHostEndpoint } from "../memory-host-endpoint";
import type { MemoryHostRpcProvider } from "../memory-host-protocol";
import type { MemoryHostTokenView } from "../../../../shared/memory-host-types";

function post(
  port: number,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Any }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }),
        );
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

describe("MemoryHostTokenStore", () => {
  it("stores only the hash, returns the secret once and never lists hash or secret", () => {
    const backing = memoryHostTokenBackingInMemory();
    const store = new MemoryHostTokenStore(backing, () => 1000);
    const { token, secret } = store.create({
      name: "Editor",
      workspaceId: "ws-1",
      includeHistory: true,
    });
    expect(secret).toMatch(/^cwm_[A-Za-z0-9_-]{43}$/);
    const raw = JSON.stringify(backing.raw());
    expect(raw).not.toContain(secret);
    expect(raw).toContain(hashMemoryHostToken(secret));
    const listed = JSON.stringify(store.list());
    expect(listed).not.toContain(secret);
    expect(listed).not.toContain(hashMemoryHostToken(secret));
    expect(store.list()).toEqual([
      {
        id: token.id,
        name: "Editor",
        workspaceId: "ws-1",
        includeHistory: true,
        createdAt: 1000,
        lastUsedAt: null,
      },
    ]);
  });

  it("verifies the right token, refuses wrong, missing and revoked ones", () => {
    const store = new MemoryHostTokenStore(memoryHostTokenBackingInMemory());
    const a = store.create({ name: "A", workspaceId: null, includeHistory: false });
    const b = store.create({ name: "B", workspaceId: null, includeHistory: false });
    expect(store.verify(a.secret)?.id).toBe(a.token.id);
    expect(store.verify(b.secret)?.id).toBe(b.token.id);
    expect(store.verify(`${a.secret}x`)).toBeNull();
    expect(store.verify("cwm_wrong")).toBeNull();
    expect(store.verify(null)).toBeNull();
    expect(store.verify(hashMemoryHostToken(a.secret))).toBeNull();
    expect(store.revoke(a.token.id)).toBe(true);
    expect(store.verify(a.secret)).toBeNull();
    expect(store.verify(b.secret)?.id).toBe(b.token.id);
    expect(store.revoke(a.token.id)).toBe(false);
  });

  it("compares every stored hash with timingSafeEqual", () => {
    const store = new MemoryHostTokenStore(memoryHostTokenBackingInMemory());
    const { secret } = store.create({ name: "A", workspaceId: null, includeHistory: false });
    store.create({ name: "B", workspaceId: null, includeHistory: false });
    timing.calls = 0;
    expect(store.verify(secret)).not.toBeNull();
    expect(timing.calls).toBe(2);
  });

  it("records last use, throttled", () => {
    let now = 10_000;
    const store = new MemoryHostTokenStore(memoryHostTokenBackingInMemory(), () => now);
    const { token } = store.create({ name: "A", workspaceId: null, includeHistory: false });
    store.touch(token.id);
    expect(store.list()[0].lastUsedAt).toBe(10_000);
    now += 1000;
    store.touch(token.id);
    expect(store.list()[0].lastUsedAt).toBe(10_000);
    now += 120_000;
    store.touch(token.id);
    expect(store.list()[0].lastUsedAt).toBe(now);
  });
});

describe("MemoryHostHttpServer", () => {
  let store: MemoryHostTokenStore;
  let server: MemoryHostHttpServer;
  let port: number;
  const seen: MemoryHostTokenView[] = [];

  const provider = (token: MemoryHostTokenView): MemoryHostRpcProvider => ({
    getTools: () => [
      {
        name: "memory_search",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object" },
      },
    ],
    executeTool: async () => ({ scope: token.workspaceId }),
    getResources: () => [],
    readResource: async () => ({ contents: [] }),
  });

  beforeEach(async () => {
    seen.length = 0;
    store = new MemoryHostTokenStore(memoryHostTokenBackingInMemory());
    server = new MemoryHostHttpServer({
      verifyToken: (token) => store.verify(token),
      touchToken: (id) => store.touch(id),
      providerFor: (token) => {
        seen.push(token);
        return provider(token);
      },
    });
    expect(await server.start(0)).toBe(true);
    port = server.getPort() as number;
  });

  afterEach(async () => {
    await server.stop();
  });

  const call = (headers: Record<string, string>) =>
    post(
      port,
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "memory_search", arguments: { query: "x" } },
      },
      headers,
    );

  it("accepts a valid token and applies that token's scope", async () => {
    const acme = store.create({ name: "Acme", workspaceId: "ws-1", includeHistory: false });
    const global = store.create({ name: "Global", workspaceId: null, includeHistory: false });
    const first = await call({ authorization: `Bearer ${acme.secret}` });
    expect(first.status).toBe(200);
    expect(first.json.result.structuredContent).toEqual({ scope: "ws-1" });
    const second = await call({ authorization: `Bearer ${global.secret}` });
    expect(second.json.result.structuredContent).toEqual({ scope: null });
    expect(seen.map((token) => token.name)).toEqual(["Acme", "Global"]);
    expect(store.list().find((t) => t.id === acme.token.id)?.lastUsedAt).not.toBeNull();
  });

  it("rejects missing, wrong and revoked tokens", async () => {
    const { token, secret } = store.create({ name: "A", workspaceId: null, includeHistory: false });
    expect((await call({})).status).toBe(401);
    expect((await call({ authorization: "Bearer cwm_nope" })).status).toBe(401);
    expect((await call({ authorization: `Basic ${secret}` })).status).toBe(401);
    expect((await call({ authorization: `Bearer ${secret}` })).status).toBe(200);
    store.revoke(token.id);
    expect((await call({ authorization: `Bearer ${secret}` })).status).toBe(401);
    expect(seen).toHaveLength(1);
  });

  it("stops at once while a client is stalled mid-request", async () => {
    const { secret } = store.create({ name: "A", workspaceId: null, includeHistory: false });
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => {});
    socket.resume();
    await new Promise<void>((resolve) => socket.once("connect", resolve));
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    // The body never arrives, so the request stays open.
    socket.write(
      "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\n" +
        `Authorization: Bearer ${secret}\r\nContent-Length: 10\r\n\r\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const started = Date.now();
    await server.stop();
    await closed;
    // The request timeout (5 s) would otherwise be what ends the connection.
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(server.isRunning()).toBe(false);
  });

  it("shuts the app's endpoint down for good on quit", async () => {
    store.create({ name: "A", workspaceId: null, includeHistory: false });
    const endpoint = createMemoryHostEndpoint({
      db: () => {
        throw new Error("not used");
      },
      store: () => store,
      port: 0,
    });
    await endpoint.sync(true);
    expect(endpoint.status().running).toBe(true);
    await shutdownMemoryHostEndpoint();
    expect(endpoint.status().running).toBe(false);
    // A settings change that arrives while quitting does not open it again.
    await endpoint.sync(true);
    expect(endpoint.status().running).toBe(false);
  });

  it("rejects non-loopback Host and Origin headers", async () => {
    const { secret } = store.create({ name: "A", workspaceId: null, includeHistory: false });
    const auth = { authorization: `Bearer ${secret}` };
    expect((await call({ ...auth, host: "evil.example" })).status).toBe(403);
    expect((await call({ ...auth, origin: "https://evil.example" })).status).toBe(403);
    expect((await call({ ...auth, origin: "http://localhost:3000" })).status).toBe(200);
  });

  it("answers 429 once a token is over its rate limit, per token, until the window passes", async () => {
    await server.stop();
    let now = 1_000_000;
    server = new MemoryHostHttpServer({
      verifyToken: (token) => store.verify(token),
      providerFor: provider,
      rateLimit: { max: 3, windowMs: 60_000 },
      now: () => now,
    });
    expect(await server.start(0)).toBe(true);
    port = server.getPort() as number;
    const a = store.create({ name: "A", workspaceId: null, includeHistory: false });
    const b = store.create({ name: "B", workspaceId: null, includeHistory: false });
    const asA = { authorization: `Bearer ${a.secret}` };
    for (let i = 0; i < 3; i += 1) expect((await call(asA)).status).toBe(200);
    const limited = await call(asA);
    expect(limited.status).toBe(429);
    expect(limited.json.error.message).toBe("Too many requests");
    // Another token has its own budget.
    expect((await call({ authorization: `Bearer ${b.secret}` })).status).toBe(200);
    now += 60_000;
    expect((await call(asA)).status).toBe(200);
  });

  it("closes requests that stall", async () => {
    const raw = (server as unknown as { server: http.Server }).server;
    expect(raw.requestTimeout).toBe(MEMORY_HOST_REQUEST_TIMEOUT_MS);
    expect(raw.headersTimeout).toBe(MEMORY_HOST_REQUEST_TIMEOUT_MS);
    expect(MEMORY_HOST_REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("listens on 127.0.0.1 only and reports a port in use", async () => {
    const other = new MemoryHostHttpServer({
      verifyToken: () => null,
      providerFor: provider,
    });
    expect(await other.start(port)).toBe(false);
    expect(other.getLastError()).toMatch(/in use/);
    expect(other.isRunning()).toBe(false);
  });
});
