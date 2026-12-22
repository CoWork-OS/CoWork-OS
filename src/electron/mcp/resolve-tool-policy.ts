import { mcpReadReviewRoute } from "./configuration-authority";
import { MCP_REQUIRE_WRITE_RECEIPT_META_KEY } from "./types";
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
    tool._meta?.[MCP_REQUIRE_WRITE_RECEIPT_META_KEY] !== true &&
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
