import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MCPServerConnection } from "../MCPServerConnection";
import { encodeHeaderValue, paramHeaderBindings, paramHeaders } from "../transports/param-headers";

afterEach(() => vi.restoreAllMocks());

const annotated = (header: string, type = "string") => ({ type, "x-mcp-header": header });

describe("x-mcp-header bindings", () => {
  it("rejects annotations the transport forbids", () => {
    const object = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      type: "object",
      properties,
      ...extra,
    });
    expect(paramHeaderBindings({ type: "object", "x-mcp-header": "Root" })).toBeNull();
    expect(paramHeaderBindings(object({ n: annotated("N", "number") }))).toBeNull();
    expect(paramHeaderBindings(object({ a: annotated("Has Space") }))).toBeNull();
    expect(paramHeaderBindings(object({ a: annotated("Same"), b: annotated("same") }))).toBeNull();
    expect(
      paramHeaderBindings(object({ tags: { type: "array", items: annotated("Tag") } })),
    ).toBeNull();
    expect(paramHeaderBindings(object({}, { anyOf: [object({ a: annotated("A") })] }))).toBeNull();
    expect(
      paramHeaderBindings(object({ filter: object({ label: annotated("Label", "integer") }) })),
    ).toEqual([{ path: ["filter", "label"], header: "Label" }]);
  });

  it("encodes values the way the transport describes", () => {
    expect(encodeHeaderValue("us-west1")).toBe("us-west1");
    expect(encodeHeaderValue(" padded ")).toBe(
      `=?base64?${Buffer.from(" padded ").toString("base64")}?=`,
    );
    expect(encodeHeaderValue("=?base64?x?=")).toBe(
      `=?base64?${Buffer.from("=?base64?x?=").toString("base64")}?=`,
    );
    const bindings = [
      { path: ["n"], header: "N" },
      { path: ["b"], header: "B" },
      { path: ["missing"], header: "Missing" },
    ];
    expect(paramHeaders(bindings, { n: 42, b: false })).toEqual({
      "Mcp-Param-N": "42",
      "Mcp-Param-B": "false",
    });
  });
});

describe("Streamable HTTP routing headers", () => {
  const open = async (version = "2026-07-28") => {
    const seen: Array<{ method: string; headers: http.IncomingHttpHeaders }> = [];
    const server = http.createServer((req, res) => {
      if (req.method !== "POST") {
        res.writeHead(req.method === "DELETE" ? 200 : 405).end();
        return;
      }
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const message = JSON.parse(body);
        seen.push({ method: message.method, headers: req.headers });
        if (message.id === undefined) {
          res.writeHead(202).end();
          return;
        }
        const results: Record<string, unknown> = {
          "server/discover": {
            resultType: "complete",
            supportedVersions: [version],
            capabilities: { tools: {}, extensions: { "io.modelcontextprotocol/events": {} } },
          },
          initialize: { protocolVersion: version, capabilities: { tools: {} } },
          "tools/list": {
            tools: [
              {
                name: "查询",
                inputSchema: { type: "object", properties: { region: annotated("Region") } },
              },
              {
                name: "bad_tool",
                inputSchema: { type: "object", properties: { n: annotated("N", "number") } },
              },
            ],
          },
          "tools/call": { content: [{ type: "text", text: "ok" }] },
          "events/list": {
            ...(message.params?.cursor ? {} : { nextCursor: "page-2" }),
            events: [
              {
                name: message.params?.cursor ? "issue.closed" : "issue.opened",
                delivery: ["poll"],
                inputSchema: { type: "object", properties: { repo: annotated("Repo") } },
                payloadSchema: { type: "object" },
              },
              {
                name: "bad.event",
                delivery: ["poll"],
                inputSchema: { type: "object", "x-mcp-header": "Root" },
                payloadSchema: { type: "object" },
              },
            ],
          },
          "events/poll": { events: [], cursor: "c1", hasMore: false },
        };
        const result = results[message.method] ?? {};
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const connection = new MCPServerConnection({
      id: "headers",
      name: "Header server",
      enabled: true,
      transport: "streamable-http",
      url: `http://127.0.0.1:${port}/mcp`,
      connectionTimeout: 5_000,
      requestTimeout: 5_000,
    });
    const close = async () => {
      await connection.disconnect();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    return { connection, seen, close };
  };

  it("sends Mcp-Param headers for tools and events, encodes Mcp-Name, and drops invalid annotations", async () => {
    const { connection, seen, close } = await open();
    try {
      await connection.connect();
      expect(connection.getTools().map((tool) => tool.name)).toEqual(["查询"]);

      await connection.callTool("查询", { region: "us-west1" });
      const call = seen.find((entry) => entry.method === "tools/call");
      expect(call?.headers["mcp-name"]).toBe(
        `=?base64?${Buffer.from("查询").toString("base64")}?=`,
      );
      expect(call?.headers["mcp-param-region"]).toBe("us-west1");

      const listed = await connection.requestEventMethod("events/list");
      expect(listed.events.map((event: { name: string }) => event.name)).toEqual(["issue.opened"]);
      await connection.requestEventMethod("events/poll", {
        name: "issue.opened",
        arguments: { repo: "app" },
        cursor: null,
      });
      const poll = seen.find((entry) => entry.method === "events/poll");
      expect(poll?.headers["mcp-name"]).toBe("issue.opened");
      expect(poll?.headers["mcp-param-repo"]).toBe("app");
    } finally {
      await close();
    }
  });

  it("reads the event catalog once per connection before polling a saved trigger", async () => {
    const { connection, seen, close } = await open();
    const poll = async () => {
      const params = { name: "issue.closed", arguments: { repo: "app" }, cursor: null };
      await connection.requestEventMethod("events/poll", params);
      expect(seen.at(-1)?.headers["mcp-param-repo"]).toBe("app");
      return seen.filter((entry) => entry.method === "events/list").length;
    };
    try {
      await connection.connect();
      expect(await poll()).toBe(2);
      await connection.requestEventMethod("events/list");
      expect(await poll()).toBe(3);
      await connection.disconnect();
      await connection.connect();
      expect(await poll()).toBe(5);
    } finally {
      await close();
    }
  });

  it("keeps annotated tools of servers on older protocol versions", async () => {
    const { connection, close } = await open("2025-06-18");
    try {
      await connection.connect();
      expect(connection.getTools().map((tool) => tool.name)).toEqual(["查询", "bad_tool"]);
    } finally {
      await close();
    }
  });
});
