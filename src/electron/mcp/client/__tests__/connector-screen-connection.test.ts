import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONNECTOR_SCREEN_LIMITS } from "../../../../shared/connector-screens";
import type { MCPServerConfig } from "../../types";
import { MCPServerConnection } from "../MCPServerConnection";
import { setConnectorScreensDrawable } from "../screen-capability";
import { screenPageFromResource } from "../screen-page";

const PAGE = "ui://tickets/board.html";
const EXTENSION = "io.modelcontextprotocol/ui";

describe("a connector with screens, over stdio", () => {
  let connection: MCPServerConnection | null = null;
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "connector-screen-"));
  });
  afterEach(async () => {
    setConnectorScreensDrawable(false);
    await connection?.disconnect();
    connection = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const received = (method: string) =>
    fs
      .readFileSync(path.join(dir, "lines.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((message) => message.method === method);

  async function connect(overrides: Partial<MCPServerConfig> = {}) {
    connection = new MCPServerConnection(
      {
        id: "tickets",
        name: "Tickets",
        enabled: true,
        transport: "stdio",
        command: process.execPath,
        args: [
          path.resolve(process.cwd(), "scripts/qa/fixtures/connector-screen-mcp.mjs"),
          path.join(dir, "lines.log"),
        ],
        requestTimeout: 3_000,
        ...overrides,
      },
      { maxReconnectAttempts: 0, reconnectDelayMs: 100 },
    );
    await connection.connect();
    return connection;
  }

  it("offers screens, keeps their tools from the agent and reads the page once", async () => {
    setConnectorScreensDrawable(true);
    const tickets = await connect();
    expect(received("initialize")[0].params.capabilities.extensions).toEqual({
      [EXTENSION]: { mimeTypes: ["text/html;profile=mcp-app"] },
    });
    expect(tickets.getTools().map((tool) => tool.name)).toEqual(["show_board", "purge_board"]);
    expect(tickets.getStatus().tools.map((tool) => tool.name)).not.toContain("close_ticket");
    expect(tickets.getScreenOnlyTools().map((tool) => tool.name)).toEqual([
      "refresh_board",
      "close_ticket",
    ]);

    const page = await tickets.readScreenPage(PAGE);
    expect(page.html).toContain("Workshop tickets");
    expect(page.meta.connectDomains).toContain("https://api.tickets.example.com");
    await tickets.readScreenPage(PAGE);
    expect(received("resources/read")).toHaveLength(1);
    await expect(tickets.readScreenPage("https://example.com/x")).rejects.toThrow("Not a screen");
  });

  it("offers nothing where no screen can be drawn, or when the person turned them off", async () => {
    // The daemon and the CLI never say they can draw one.
    const headless = await connect();
    expect(received("initialize")[0].params.capabilities).not.toHaveProperty("extensions");
    await expect(headless.readScreenPage(PAGE)).rejects.toThrow("Screens are off");
    await headless.disconnect();

    setConnectorScreensDrawable(true);
    const off = await connect({ showScreens: false });
    expect(received("initialize").at(-1).params.capabilities).not.toHaveProperty("extensions");
    await expect(off.readScreenPage(PAGE)).rejects.toThrow("Screens are off");
    expect(received("resources/read")).toEqual([]);
  });
});

describe("the page in a resource", () => {
  const entry = (overrides: Record<string, unknown> = {}) => ({
    uri: PAGE,
    mimeType: "text/html;profile=mcp-app",
    text: "<p>x",
    ...overrides,
  });

  it("must be the page that was asked for, of the right kind and size", () => {
    expect(screenPageFromResource({ contents: [entry()] }, PAGE).html).toBe("<p>x");
    const blob = Buffer.from("<p>é").toString("base64");
    expect(
      screenPageFromResource({ contents: [entry({ text: undefined, blob })] }, PAGE).html,
    ).toBe("<p>é");
    for (const contents of [
      [],
      [entry({ uri: "ui://tickets/other.html" })],
      [entry({ mimeType: "text/html" })],
      [entry({ text: "  " })],
      [entry({ text: "x".repeat(CONNECTOR_SCREEN_LIMITS.pageBytes + 1) })],
    ]) {
      expect(() => screenPageFromResource({ contents } as Any, PAGE)).toThrow();
    }
  });

  it("takes its needs from the page, else from the resource list", () => {
    const needs = (host: string) => ({ ui: { csp: { connectDomains: [host] } } });
    const listed = [{ uri: PAGE, name: "Board", _meta: needs("https://listed.example") }];
    const read = (contents: Any[]) =>
      screenPageFromResource({ contents }, PAGE, listed).meta.connectDomains;
    expect(read([entry({ _meta: needs("https://own.example") })])).toEqual(["https://own.example"]);
    expect(read([entry()])).toEqual(["https://listed.example"]);
  });
});
