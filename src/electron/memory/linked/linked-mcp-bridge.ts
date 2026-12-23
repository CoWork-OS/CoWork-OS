/**
 * The production bridge between linked MCP sources and the MCP client.
 *
 * Policy (AGENTS.md "Security boundaries"): recall itself runs inside the `memory_recall` tool
 * call, which `evaluateToolPolicyPipeline` checks. The MCP tool a linked source calls is not a
 * separate agent tool call, so the per-MCP-tool approval step does not run for it. Instead
 * this bridge applies the same saved state that step and the MCP client read:
 *  - the administrator's connector block (`findBlockedConnectorId`, the check
 *    `MCPClientManager.callServerTool` repeats right before sending),
 *  - the server's own switch (`enabled`) and its connection,
 *  - tools turned off in Settings (`disabledTools`, also refused by `callServerTool`),
 *  - the tool's approval mode from `resolveMcpToolPolicy`: a tool set to ask before each call,
 *    or to ask before writes when it is not known to be read-only, is never called (recall
 *    cannot ask); a connector with the person's own rules counts as asking first unless the
 *    tool was reviewed read-only, because those rules are shown with each call that can
 *    change something;
 *  - the tool must be read-only under that policy (`readOnly`: the server's `readOnlyHint`,
 *    or the user's "Reviewed tools for Plan and Analyze" list, kept only while the reviewed
 *    launch route is the one connected, as `getConfiguredMcpToolPolicy` does). This is the
 *    same mark Plan and Analyze require of MCP tools, and it is read from the live tool list
 *    before every call, so a tool that loses it is refused.
 * Calls go through `MCPClientManager.callServerTool`, the path background synchronizers use,
 * so the selected server stays part of the boundary. Only the two tools the user mapped are
 * ever named; `McpLinkedSource` and the IPC handler also refuse write-like tools.
 */
import { MCPClientManager } from "../../mcp/client/MCPClientManager";
import { connectorBlockedMessage, findBlockedConnectorId } from "../../mcp/connector-policy";
import { MCPSettingsManager } from "../../mcp/settings";
import { resolveMcpToolPolicy } from "../../mcp/tool-policy";
import type { MCPServerConfig, MCPTool } from "../../mcp/types";
import type { McpLinkedBridge, McpLinkedServerView, McpLinkedToolView } from "./McpLinkedSource";

/** The agent-facing name of a server's tool (they differ only for namespaced collisions). */
function exposedToolName(manager: MCPClientManager, serverId: string, name: string): string | null {
  for (const tool of manager.getAllTools()) {
    if ((tool.serverToolName ?? tool.name) !== name) continue;
    if (manager.getServerIdForTool(tool.name) === serverId) return tool.name;
  }
  return null;
}

function toolView(
  tool: MCPTool,
  config: MCPServerConfig,
  manager: MCPClientManager,
): McpLinkedToolView {
  const name = tool.serverToolName ?? tool.name;
  const policy = resolveMcpToolPolicy(tool, config);
  let readOnly = policy.readOnly;
  if (policy.reviewedReadOnly) {
    // A review counts only while the reviewed launch route is the connected one.
    const exposed = exposedToolName(manager, config.id, name);
    const routeOk =
      !!exposed && manager.hasConnectedReadReviewRoute(exposed, config.reviewedReadOnlyRoute);
    if (!routeOk) readOnly = tool.annotations?.readOnlyHint === true;
  }
  const reviewed = policy.reviewedReadOnly === true && readOnly;
  const asksFirst =
    policy.approvalMode === "prompt" ||
    policy.approvalMode === "approve" ||
    (policy.approvalMode === "writes" && !readOnly) ||
    (!!policy.rules && !reviewed);
  return {
    name,
    ...(tool.description ? { description: tool.description } : {}),
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
    inputSchema: tool.inputSchema,
    disabled: config.disabledTools?.includes(name) === true,
    asksFirst,
    readOnly,
  };
}

/** A configured server's state and tools (live when connected, else the cached list). */
export function mcpLinkedServerView(serverId: string): McpLinkedServerView | null {
  const config = MCPSettingsManager.getServer(serverId);
  if (!config) return null;
  const manager = MCPClientManager.getInstance();
  const connected = manager.getServerStatus(serverId)?.status === "connected";
  const tools = connected ? manager.getServerTools(serverId) : (config.tools ?? []);
  const blockedId = findBlockedConnectorId(config);
  return {
    id: config.id,
    name: config.name || config.id,
    enabled: config.enabled !== false,
    connected,
    ...(blockedId ? { blockedReason: connectorBlockedMessage(config, blockedId) } : {}),
    tools: tools.map((tool) => toolView(tool, config, manager)),
  };
}

export function defaultMcpLinkedBridge(): McpLinkedBridge {
  return {
    server: (serverId) => mcpLinkedServerView(serverId),
    call: (serverId, toolName, args) =>
      MCPClientManager.getInstance().callServerTool(serverId, toolName, args),
  };
}

/** Every configured server's state and tools, for the add form. */
export function mcpLinkedServerViews(): McpLinkedServerView[] {
  return MCPSettingsManager.loadSettings()
    .servers.map((server) => mcpLinkedServerView(server.id))
    .filter((view): view is McpLinkedServerView => view !== null);
}
