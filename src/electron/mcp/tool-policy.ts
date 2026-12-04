import { MCPClientManager } from "./client/MCPClientManager";
import { MCPSettingsManager } from "./settings";
import { connectorBlockedMessage, findBlockedConnectorId } from "./connector-policy";
import { mcpReadReviewRoute } from "./configuration-authority";
import { supportsWritePreview } from "./write-preview";
import { isCodexComputerUseServer } from "./codex-computer-use";
import type { MCPServerConfig, MCPTool, MCPToolApprovalMode } from "./types";
import { normalizeConnectorRules } from "../../shared/connector-rules";

export interface MCPToolPolicy {
  serverName: string;
  approvalMode: MCPToolApprovalMode;
  readOnly: boolean;
  reviewedReadOnly?: boolean;
  enabled: boolean;
  endpoint?: string;
  /** Set when admin policy `connectors.blocked` blocks the server; a hard deny. */
  blockedReason?: string;
  /** The person's own rules for this connector; a call that can change something then asks. */
  rules?: string;
}

export function resolveMcpToolPolicy(tool: MCPTool, server: MCPServerConfig): MCPToolPolicy {
  // Approvals are saved per server under the server's own tool name.
  const toolName = tool.serverToolName ?? tool.name;
  const mode = server.toolApprovals?.[toolName] ?? server.defaultToolsApprovalMode;
  const enabled = server.enabled !== false && !server.disabledTools?.includes(toolName);
  const desktopControl =
    (toolName === "js" || toolName === "js_reset") && isCodexComputerUseServer(server);
  const reviewedReadOnly =
    enabled &&
    server.reviewedReadOnlyTools?.includes(toolName) === true &&
    server.reviewedReadOnlyRoute === mcpReadReviewRoute(server) &&
    toolName !== "x402_fetch" &&
    !desktopControl &&
    tool.annotations?.readOnlyHint !== false &&
    tool.annotations?.destructiveHint !== true &&
    !supportsWritePreview(tool);
  const rules = normalizeConnectorRules(server.rules);
  return {
    serverName: server.name,
    approvalMode: mode === "prompt" || mode === "writes" || mode === "approve" ? mode : "auto",
    // Tool names are not evidence of read-only behavior. MCP annotations are
    // hints from a user-configured server; explicit rules and hard policy win.
    readOnly: !desktopControl && (reviewedReadOnly || tool.annotations?.readOnlyHint === true),
    ...(reviewedReadOnly ? { reviewedReadOnly: true } : {}),
    enabled,
    ...(server.url ? { endpoint: server.url } : {}),
    ...(rules ? { rules } : {}),
  };
}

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
    const tool = manager.getAllTools().find((entry) => entry.name === rawName);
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
