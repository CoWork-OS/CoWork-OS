import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../admin/policies", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../admin/policies")>()),
  loadPolicies: vi.fn(() => ({ connectors: { blocked: [] } })),
}));

import { ToolRegistry } from "../registry";
import { MCPClientManager } from "../../../mcp/client/MCPClientManager";
import { McpAuthorizationRequiredError } from "../../../mcp/oauth/mcp-oauth";
import { MCPSettingsManager } from "../../../mcp/settings";

const linear = {
  id: "server-linear",
  name: "Linear",
  enabled: true,
  transport: "http",
  auth: { type: "bearer", oauth: { grant: "authorization_code" } },
};

function setup(options: {
  status?: string;
  error?: string;
  task?: Any;
  callTool?: () => Promise<unknown>;
  outcome?: "connected" | "declined" | "unavailable";
}) {
  vi.spyOn(MCPSettingsManager, "loadSettings").mockReturnValue({
    toolNamePrefix: "mcp_",
    servers: [linear],
  } as Any);
  vi.spyOn(MCPClientManager, "getInstance").mockReturnValue({
    hasTool: (name: string) => name === "linear.list_issues",
    getServerIdForTool: () => linear.id,
    getAllTools: () => [{ name: "linear.list_issues", inputSchema: { type: "object" } }],
    getStatus: () => [{ id: linear.id, status: options.status ?? "error", error: options.error }],
    callTool: options.callTool ?? (async () => ({ content: [] })),
  } as Any);
  const requestConnectorConnect = vi.fn(async () => options.outcome ?? "connected");
  const registry = Object.create(ToolRegistry.prototype) as Any;
  Object.assign(registry, {
    taskId: "task-1",
    daemon: {
      getTask: () => options.task ?? { id: "task-1", source: "manual" },
      requestConnectorConnect,
    },
    workspace: {
      id: "ws",
      path: "/tmp/ws",
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    },
    evaluateMcpEndpointNetworkPolicy: () => null,
    getMcpServerName: () => linear.name,
  });
  return { registry, requestConnectorConnect };
}

describe("connect_integration", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is offered, naming the signed-out integration, only where a person can sign in", () => {
    const { registry } = setup({ error: 'MCP server "Linear" needs authorization' });
    const tool = registry.getConnectIntegrationToolDefinition({ id: "task-1", source: "manual" });
    expect(tool?.name).toBe("connect_integration");
    expect(tool?.input_schema.properties.integration.enum).toEqual(["Linear"]);
    expect(registry.getConnectIntegrationToolDefinition({ id: "t", source: "cron" })).toBeNull();

    const healthy = setup({ status: "connected" }).registry;
    expect(
      healthy.getConnectIntegrationToolDefinition({ id: "task-1", source: "manual" }),
    ).toBeNull();
    const otherError = setup({ error: "spawn ENOENT" }).registry;
    expect(
      otherError.getConnectIntegrationToolDefinition({ id: "task-1", source: "manual" }),
    ).toBeNull();
  });

  it("shows the card and reports the integration's tools once connected", async () => {
    const { registry, requestConnectorConnect } = setup({ error: "needs authorization" });
    const result = await registry.connectIntegration({ integration: "linear" });
    expect(requestConnectorConnect).toHaveBeenCalledWith(
      "task-1",
      { serverId: linear.id, serverName: "Linear", signIn: "oauth", reason: "requested" },
      undefined,
    );
    expect(result).toMatchObject({ success: true, tools: ["mcp_linear.list_issues"] });
  });

  it("goes on without it when declined, and does not ask again in the task", async () => {
    const { registry, requestConnectorConnect } = setup({
      error: "needs authorization",
      outcome: "declined",
    });
    const first = await registry.connectIntegration({ integration: "Linear" });
    expect(first).toMatchObject({ success: true, connected: false });
    expect(String(first.message)).toContain("chose not to sign in to Linear");
    // Declined in this task: no longer offered, and a call by name gets the same answer
    // without another card.
    const second = await registry.connectIntegration({ integration: "Linear" });
    expect(second).toMatchObject({ success: true, connected: false });
    expect(requestConnectorConnect).toHaveBeenCalledTimes(1);
    expect(
      registry.getConnectIntegrationToolDefinition({ id: "task-1", source: "manual" }),
    ).toBeNull();
  });

  it("refuses names that are not signed-out integrations, and sessions no one can answer", async () => {
    const { registry, requestConnectorConnect } = setup({ error: "needs authorization" });
    expect(await registry.connectIntegration({ integration: "Slack" })).toMatchObject({
      success: false,
    });
    const automated = setup({ error: "needs authorization", task: { id: "t", source: "cron" } });
    expect(await automated.registry.connectIntegration({ integration: "Linear" })).toMatchObject({
      success: false,
    });
    expect(requestConnectorConnect).not.toHaveBeenCalled();
  });

  it("points the agent at connect_integration when a call fails on sign-in", async () => {
    const { registry } = setup({
      status: "connected",
      callTool: async () => {
        throw new McpAuthorizationRequiredError('MCP server "Linear" needs authorization');
      },
    });
    const error = await registry
      .tryExecuteMCPTool("mcp_linear.list_issues", {}, {})
      .catch((caught: unknown) => caught as Error);
    expect(error.message).toContain('call connect_integration with integration "Linear"');
    // The server still shows as connected, but its failed call makes it offered.
    const tool = registry.getConnectIntegrationToolDefinition({ id: "task-1", source: "manual" });
    expect(tool?.input_schema.properties.integration.enum).toEqual(["Linear"]);

    const automated = setup({
      status: "connected",
      task: { id: "t", source: "cron" },
      callTool: async () => {
        throw Object.assign(new Error("unauthorized"), { status: 401 });
      },
    });
    const plain = await automated.registry
      .tryExecuteMCPTool("mcp_linear.list_issues", {}, {})
      .catch((caught: unknown) => caught as Error);
    expect(plain.message).not.toContain("connect_integration");
  });
});
