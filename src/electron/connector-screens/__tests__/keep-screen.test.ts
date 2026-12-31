import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONNECTOR_SCREEN_LIMITS } from "../../../shared/connector-screens";
import { setConnectorScreensDrawable } from "../../mcp/client/screen-capability";
import type { MCPServerConfig, MCPTool } from "../../mcp/types";
import { ConnectorScreenStore } from "../ConnectorScreenStore";
import { keepConnectorScreen } from "../keep-screen";

const server = { id: "tickets", name: "Tickets", enabled: true, transport: "stdio" } as const;
const tool = {
  name: "tickets__show_board",
  serverToolName: "show_board",
  description: "Shows the board",
  inputSchema: { type: "object" },
  annotations: { title: "Show the ticket board" },
  _meta: { ui: { resourceUri: "ui://tickets/board.html" } },
} as unknown as MCPTool;
const page = { html: "<p>board", meta: { connectDomains: [], resourceDomains: [] } };

function keep(overrides: Record<string, unknown> = {}) {
  const readPage = vi.fn(async () => page);
  const logEvent = vi.fn();
  const kept = keepConnectorScreen({
    taskId: "task-1",
    server: server as MCPServerConfig,
    tool,
    input: { q: "open" },
    result: { content: [{ type: "text", text: "1 open" }] },
    readPage,
    logEvent,
    ...overrides,
  });
  return { kept, readPage, logEvent };
}

let insert: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  setConnectorScreensDrawable(true);
  insert = vi.spyOn(ConnectorScreenStore, "insert").mockResolvedValue(true);
});
afterEach(() => {
  setConnectorScreensDrawable(false);
  vi.restoreAllMocks();
});

describe("keeping a screen for a finished tool call", () => {
  it("keeps the page with the call and tells the conversation", async () => {
    const { kept, readPage, logEvent } = keep();
    expect(await kept).toBe(true);
    expect(readPage).toHaveBeenCalledWith("ui://tickets/board.html");
    const [record, html] = insert.mock.calls[0] as Any[];
    expect(html).toBe("<p>board");
    expect(record).toMatchObject({
      taskId: "task-1",
      serverId: "tickets",
      title: "Show the ticket board",
      tool: { name: "show_board" },
      input: { q: "open" },
    });
    expect(record.tool).not.toHaveProperty("_meta");
    expect(logEvent).toHaveBeenCalledWith("task-1", "connector_screen_created", {
      screenId: record.id,
      serverId: "tickets",
      serverName: "Tickets",
      title: "Show the ticket board",
      resourceUri: "ui://tickets/board.html",
    });
  });

  it("shows nothing for a tool without a page, a failed call, or with screens off", async () => {
    for (const overrides of [
      { tool: { ...tool, _meta: undefined } },
      { result: { content: [], isError: true } },
      { server: { ...server, showScreens: false } },
    ]) {
      const { kept, readPage } = keep(overrides);
      expect(await kept).toBe(false);
      expect(readPage).not.toHaveBeenCalled();
    }
    setConnectorScreensDrawable(false);
    expect(await keep().kept).toBe(false);
    expect(insert).not.toHaveBeenCalled();
  });

  it("leaves the tool's answer alone when the page can't be read or the result is too large", async () => {
    const failing = keep({ readPage: async () => Promise.reject(new Error("no such page")) });
    expect(await failing.kept).toBe(false);
    const large = "x".repeat(CONNECTOR_SCREEN_LIMITS.resultBytes);
    expect(await keep({ result: { content: [{ type: "text", text: large }] } }).kept).toBe(false);
    insert.mockResolvedValue(false);
    const gone = keep();
    expect(await gone.kept).toBe(false);
    expect(gone.logEvent).not.toHaveBeenCalled();
  });

  it("does not wait for ever for a page", async () => {
    vi.useFakeTimers();
    try {
      const { kept } = keep({ readPage: () => new Promise(() => {}) });
      await vi.advanceTimersByTimeAsync(CONNECTOR_SCREEN_LIMITS.readPageTimeoutMs);
      expect(await kept).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
