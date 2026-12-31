import { MCPClientManager } from "./client/MCPClientManager";
import { MCPSettingsManager } from "./settings";
import { connectorBlockedMessage, findBlockedConnectorId } from "./connector-policy";
import { resolveMcpToolPolicy, type MCPToolPolicy } from "./resolve-tool-policy";
export { resolveMcpToolPolicy, type MCPToolPolicy };

/** Resolve authority from the connected catalog and saved settings, never tool arguments. */
export function getConfiguredMcpToolPolicy(toolName: string): MCPToolPolicy | undefined {
  try {
    const settings = MCPSettingsManager.loadSettings();
    const prefix = settings.toolNamePrefix || "mcp_";
    if (!toolName.startsWith(prefix)) return undefined;
    const rawName = toolName.slice(prefix.length);
    const manager = MCPClientManager.getInstance();
    const serverId = manager.getServerIdForTool(rawName);
    const server = settings.servers.find((entry) => entry.id === serverId);
    const tool =
      manager.getAllTools().find((entry) => entry.name === rawName) ??
      manager.findScreenOnlyTool?.(rawName);
    if (!server || !tool) return undefined;
    const policy = resolveMcpToolPolicy(tool, server);
    if (
      policy.reviewedReadOnly &&
      !manager.hasConnectedReadReviewRoute(rawName, server.reviewedReadOnlyRoute)
    ) {
      delete policy.reviewedReadOnly;
      policy.readOnly = tool.annotations?.readOnlyHint === true;
    }
    const blockedId = findBlockedConnectorId(server);
    return blockedId
      ? { ...policy, blockedReason: connectorBlockedMessage(server, blockedId) }
      : policy;
  } catch {
    return undefined;
  }
}
