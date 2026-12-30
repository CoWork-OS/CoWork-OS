import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCPClientManager } from "../client/MCPClientManager";
import { MCPSettingsManager } from "../settings";
import { getConfiguredMcpToolPolicy } from "../tool-policy";

const tool = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  serverToolName: name,
  inputSchema: { type: "object" },
  ...extra,
});
const forScreens = { _meta: { ui: { visibility: ["app"] } } };
const forAgent = { _meta: { ui: { visibility: ["model"] } } };

let manager: MCPClientManager;
let callTool: ReturnType<typeof vi.fn>;
let servers: Any[];

beforeEach(() => {
  servers = ["tickets", "other"].map((id) => ({ id, name: id, enabled: true, transport: "stdio" }));
  vi.spyOn(MCPSettingsManager, "loadSettings").mockImplementation(
    () => ({ toolNamePrefix: "mcp_", servers }) as Any,
  );
  vi.spyOn(MCPSettingsManager, "getServer").mockImplementation(
    (id) => servers.find((server) => server.id === id) as Any,
  );
  callTool = vi.fn(async () => ({ content: [] }));
  const connection = (tools: Any[], screenOnly: Any[]) => ({
    getTools: () => tools,
    getScreenOnlyTools: () => screenOnly,
    getStatus: () => ({ status: "connected", tools }),
    callTool,
  });
  // @ts-expect-error - a fresh singleton
  MCPClientManager.instance = null;
  manager = MCPClientManager.getInstance();
  (manager as Any).connections = new Map([
    [
      "tickets",
      connection(
        [tool("show_board"), tool("purge_board", forAgent)],
        [
          tool("close_ticket", { ...forScreens, annotations: { readOnlyHint: false } }),
          tool("list", { ...forScreens, annotations: { readOnlyHint: true } }),
        ],
      ),
    ],
    ["other", connection([tool("list")], [])],
  ]);
  (manager as Any).rebuildToolMapImmediate();
});
afterEach(() => {
  // @ts-expect-error - leave none behind
  MCPClientManager.instance = null;
  vi.restoreAllMocks();
});

describe("tools a connector keeps for its screens", () => {
  it("are not in the catalog, and a call that is not from a screen finds none", async () => {
    const offered = manager.getAllTools().map((entry) => entry.name);
    expect(offered).not.toContain("close_ticket");
    expect(manager.hasTool("close_ticket")).toBe(false);
    await expect(manager.callTool("close_ticket", { id: "T-1" })).rejects.toThrow();
    expect(callTool).not.toHaveBeenCalled();

    expect(manager.hasTool("close_ticket", { fromScreen: true })).toBe(true);
    await manager.callTool("close_ticket", { id: "T-1" }, { fromScreen: true });
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it("are listed for their own connector's screens, without the agent's own tools", () => {
    expect(manager.listScreenTools("tickets").map((entry) => entry.serverToolName)).toEqual([
      "show_board",
      "close_ticket",
      "list",
    ]);
    expect(manager.listScreenTools("other").map((entry) => entry.serverToolName)).toEqual(["list"]);
  });

  it("keep the name apart from another connector's tool of the same name", () => {
    const [own] = manager
      .listScreenTools("tickets")
      .filter((entry) => entry.serverToolName === "list");
    expect(manager.getServerIdForTool(own.name)).toBe("tickets");
    expect(manager.hasTool(own.name)).toBe(false);
    const [others] = manager.listScreenTools("other");
    expect(others.name).not.toBe(own.name);
    expect(manager.hasTool(others.name)).toBe(true);
  });

  it("fall under the same policy as any other tool of the connector", () => {
    expect(getConfiguredMcpToolPolicy("mcp_close_ticket")).toMatchObject({ readOnly: false });
    servers[0].toolApprovals = { close_ticket: "prompt" };
    expect(getConfiguredMcpToolPolicy("mcp_close_ticket")).toMatchObject({
      approvalMode: "prompt",
    });
  });
});
