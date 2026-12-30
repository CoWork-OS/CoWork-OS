import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../admin/policies", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../admin/policies")>()),
  loadPolicies: vi.fn(() => ({ connectors: { blocked: [] } })),
}));
const { keep } = vi.hoisted(() => ({ keep: vi.fn(async () => true) }));
vi.mock("../../../connector-screens/keep-screen", () => ({
  CONNECTOR_SCREEN_MODEL_NOTE: "[on screen]",
  keepConnectorScreen: keep,
}));

import { MCPClientManager } from "../../../mcp/client/MCPClientManager";
import { MCPSettingsManager } from "../../../mcp/settings";
import { ToolRegistry } from "../registry";

const server = { id: "tickets", name: "Tickets", enabled: true, transport: "stdio" };
const result = {
  content: [{ type: "text", text: "2 open" }],
  structuredContent: { open: 2 },
  _meta: { note: "page only" },
};

function setup(serverId = server.id, task: Record<string, unknown> = {}) {
  vi.spyOn(MCPSettingsManager, "loadSettings").mockReturnValue({
    toolNamePrefix: "mcp_",
    servers: [server],
  } as Any);
  const callTool = vi.fn(async (_name: string, _input: unknown, options: Any) => {
    await options.beforeSend();
    return result;
  });
  vi.spyOn(MCPClientManager, "getInstance").mockReturnValue({
    hasTool: (name: string, options?: { fromScreen?: boolean }) =>
      name === "show_board" || (name === "close_ticket" && options?.fromScreen === true),
    getServerIdForTool: () => serverId,
    getAllTools: () => [{ name: "show_board", inputSchema: { type: "object" } }],
    findScreenOnlyTool: (name: string) =>
      name === "close_ticket" ? { name, inputSchema: { type: "object" } } : undefined,
    readScreenPage: vi.fn(),
    callTool,
  } as Any);
  const registry = Object.create(ToolRegistry.prototype) as Any;
  Object.assign(registry, {
    taskId: "task-1",
    daemon: { logEvent: vi.fn(), getTaskById: async () => ({ id: "task-1", ...task }) },
    workspace: {
      id: "fixture-workspace",
      path: "/tmp/fixture-workspace",
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    },
    evaluateMcpEndpointNetworkPolicy: () => null,
    getMcpServerName: () => server.name,
  });
  return { registry, callTool };
}

afterEach(() => {
  vi.restoreAllMocks();
  keep.mockClear();
});

describe("a connector's screen and the agent's tool call", () => {
  it("tells the agent the person already sees the result, and nothing the page alone gets", async () => {
    const { registry } = setup();
    const shown = await registry.tryExecuteMCPTool("mcp_show_board", { q: "open" }, {});
    expect(shown).toMatch(/\[on screen\]$/);
    expect(shown).not.toContain("page only");
    expect(keep.mock.calls[0]).toMatchObject([
      { taskId: "task-1", server, tool: { name: "show_board" }, input: { q: "open" }, result },
    ]);

    keep.mockResolvedValueOnce(false);
    expect(await registry.tryExecuteMCPTool("mcp_show_board", {}, {})).not.toContain("[on screen]");
  });

  it("leaves the answer whole where nobody sees the screen", async () => {
    for (const task of [
      { agentConfig: { gatewayContext: "private" } },
      { parentTaskId: "main" },
      { source: "cron" },
      { agentConfig: { cli: { owner: "cowork-run" } } },
    ]) {
      const { registry } = setup(server.id, task);
      const text = await registry.tryExecuteMCPTool("mcp_show_board", {}, {});
      expect(text).toContain("2 open");
      expect(text).not.toContain("[on screen]");
    }
    expect(keep).not.toHaveBeenCalled();
  });

  it("does not know a tool kept for screens", async () => {
    const { registry, callTool } = setup();
    expect(await registry.tryExecuteMCPTool("mcp_close_ticket", { id: "T-1" }, {})).toBeNull();
    expect(callTool).not.toHaveBeenCalled();
  });
});

describe("a call from the screen", () => {
  it("runs a screen's tool and hands the server's own result to the page only", async () => {
    const { registry, callTool } = setup();
    const onResult = vi.fn();
    const onSending = vi.fn();
    registry.setScreenCaller({ serverId: server.id, onSending, onResult });
    const answer = await registry.tryExecuteMCPTool("mcp_close_ticket", { id: "T-1" }, {});
    expect(callTool.mock.calls[0]).toMatchObject([
      "close_ticket",
      { id: "T-1" },
      { fromScreen: true },
    ]);
    expect(onSending.mock.calls).toEqual([[false], [true]]);
    expect(onResult).toHaveBeenCalledWith(result);
    expect(answer).toEqual({ success: true });
    // A screen's call never opens another screen.
    expect(keep).not.toHaveBeenCalled();
  });

  it("can't reach another connector", async () => {
    const { registry, callTool } = setup("other");
    registry.setScreenCaller({ serverId: server.id, onSending: vi.fn(), onResult: vi.fn() });
    await expect(registry.tryExecuteMCPTool("mcp_close_ticket", {}, {})).rejects.toThrow(
      "own connector",
    );
    expect(callTool).not.toHaveBeenCalled();
  });
});
