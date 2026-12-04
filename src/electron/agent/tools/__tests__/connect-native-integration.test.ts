import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../admin/policies", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../admin/policies")>()),
  loadPolicies: vi.fn(() => ({ connectors: { blocked: [] } })),
}));

// What Settings holds for each built-in integration in these tests.
const state: Record<string, { enabled: boolean; signedIn: boolean }> = {};
vi.mock("../../../mcp/connect/native-integration-connect", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../mcp/connect/native-integration-connect")>();
  return {
    ...actual,
    listNativeIntegrationsNeedingSignIn: (failed: ReadonlySet<string>) =>
      Object.entries(state)
        .filter(([id, s]) => s.enabled && (failed.has(id) || !s.signedIn))
        .map(([id]) => ({
          kind: "native" as const,
          serverId: id,
          serverName: id === "googleworkspace" ? "Google Workspace" : "Notion",
          signIn: "settings" as const,
        })),
  };
});

import { ToolRegistry } from "../registry";
import { MCPClientManager } from "../../../mcp/client/MCPClientManager";
import { MCPSettingsManager } from "../../../mcp/settings";

function setup(options: {
  task?: Any;
  outcome?: "connected" | "declined" | "unavailable";
  mcpServers?: Any[];
}) {
  vi.spyOn(MCPSettingsManager, "loadSettings").mockReturnValue({
    toolNamePrefix: "mcp_",
    servers: options.mcpServers ?? [],
  } as Any);
  vi.spyOn(MCPClientManager, "getInstance").mockReturnValue({
    getStatus: () => [],
    getAllTools: () => [],
  } as Any);
  const requestConnectorConnect = vi.fn(async () => options.outcome ?? "connected");
  const registry = Object.create(ToolRegistry.prototype) as Any;
  Object.assign(registry, {
    taskId: "task-1",
    daemon: {
      getTask: () => options.task ?? { id: "task-1", source: "manual" },
      requestConnectorConnect,
    },
  });
  return { registry, requestConnectorConnect };
}

const person = { id: "task-1", source: "manual" };

describe("connect_integration for built-in integrations", () => {
  beforeEach(() => {
    for (const key of Object.keys(state)) delete state[key];
  });
  afterEach(() => vi.restoreAllMocks());

  it("is offered for one turned on but signed out, never for one turned off", () => {
    state.googleworkspace = { enabled: true, signedIn: false };
    state.notion = { enabled: false, signedIn: false };
    const { registry } = setup({});
    const tool = registry.getConnectIntegrationToolDefinition(person);
    expect(tool?.input_schema.properties.integration.enum).toEqual(["Google Workspace"]);
  });

  it("turns a sign-in failure into a pointer to connect_integration, and offers it", () => {
    state.notion = { enabled: true, signedIn: true };
    const { registry } = setup({});
    expect(registry.getConnectIntegrationToolDefinition(person)).toBeNull();

    const hinted = registry.withNativeSignInHint(
      "notion",
      Object.assign(new Error("Notion API error 401: API token is invalid."), { status: 401 }),
    ) as Error & { status?: number };
    expect(hinted.message).toBe(
      'Notion API error 401: API token is invalid. Notion needs the user to sign in again: call connect_integration with integration "Notion", then retry this call.',
    );
    expect(hinted.status).toBe(401);
    expect(
      registry.getConnectIntegrationToolDefinition(person)?.input_schema.properties.integration
        .enum,
    ).toEqual(["Notion"]);
  });

  it("passes other errors through, and gives no pointer where no one can sign in", () => {
    state.notion = { enabled: true, signedIn: true };
    const { registry } = setup({});
    const other = new Error("Notion API error 404: Not found");
    expect(registry.withNativeSignInHint("notion", other)).toBe(other);

    const automated = setup({ task: { id: "task-1", source: "cron" } }).registry;
    const failure = new Error("Notion API error 401: unauthorized");
    expect(automated.withNativeSignInHint("notion", failure)).toBe(failure);
  });

  it("shows the card with the integration's own name, then lists its tools", async () => {
    state.notion = { enabled: true, signedIn: true };
    const { registry, requestConnectorConnect } = setup({
      mcpServers: [{ id: "srv", name: "Notion", enabled: true }],
    });
    registry.withNativeSignInHint("notion", new Error("Notion API error 401: unauthorized"));
    // An MCP server has the same name, so the built-in one is "Notion (built-in)" to the agent…
    expect(
      registry.getConnectIntegrationToolDefinition(person)?.input_schema.properties.integration
        .enum,
    ).toEqual(["Notion (built-in)"]);
    const result = await registry.connectIntegration({ integration: "Notion (built-in)" });
    // …but the card says Notion.
    expect(requestConnectorConnect).toHaveBeenCalledWith(
      "task-1",
      {
        kind: "native",
        serverId: "notion",
        serverName: "Notion",
        signIn: "settings",
        reason: "call_failed",
      },
      undefined,
    );
    expect(result).toMatchObject({ success: true, tools: ["notion_action"] });
    // Signed in again: no longer offered.
    expect(registry.getConnectIntegrationToolDefinition(person)).toBeNull();
  });

  it("stops asking after two cards for one integration that keeps failing", async () => {
    state.notion = { enabled: true, signedIn: true };
    const { registry, requestConnectorConnect } = setup({});
    const fail = () =>
      registry.withNativeSignInHint("notion", new Error("Notion API error 401: unauthorized"));
    for (let round = 0; round < 2; round += 1) {
      expect(String((fail() as Error).message)).toContain("call connect_integration");
      expect(await registry.connectIntegration({ integration: "Notion" })).toMatchObject({
        success: true,
        tools: ["notion_action"],
      });
    }
    // A third failure gets no pointer and no card: it is left to the person.
    expect(String((fail() as Error).message)).not.toContain("connect_integration");
    expect(await registry.connectIntegration({ integration: "Notion" })).toMatchObject({
      success: false,
      error: expect.stringContaining("hasn't fixed it"),
    });
    expect(requestConnectorConnect).toHaveBeenCalledTimes(2);
    expect(registry.getConnectIntegrationToolDefinition(person)).toBeNull();
  });

  it("does not ask again in the task once declined, apart from an MCP server's answer", async () => {
    state.googleworkspace = { enabled: true, signedIn: false };
    const { registry, requestConnectorConnect } = setup({ outcome: "declined" });
    expect(await registry.connectIntegration({ integration: "Google Workspace" })).toMatchObject({
      success: true,
      connected: false,
    });
    await registry.connectIntegration({ integration: "Google Workspace" });
    expect(requestConnectorConnect).toHaveBeenCalledTimes(1);
    expect(registry.getConnectIntegrationToolDefinition(person)).toBeNull();
    expect(registry.declinedConnectServerIds.has("native:googleworkspace")).toBe(true);
    expect(registry.declinedConnectServerIds.has("googleworkspace")).toBe(false);
  });
});
