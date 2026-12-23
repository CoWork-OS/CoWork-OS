import {
  resolveDefaultRuntimeToolSchedulerSpec,
  isReadOnlyHttpRequest,
} from "./runtime-tool-scheduler-spec";
import { TOOL_GROUPS, type ToolAttemptEffect } from "../../../shared/types";
import { getConfiguredMcpToolPolicy } from "../../mcp/tool-policy";
import { isMutatingTool } from "../tool-policy-engine";

const MCP_TOOL_PREFIX = "mcp_";
const OBSERVATIONS = new Set<string>([
  ...TOOL_GROUPS["group:read"],
  "browser_snapshot",
  "browser_get_content",
  "browser_get_text",
  "browser_tabs",
  "browser_console",
  "browser_network",
  "browser_history_search",
  "browser_wait",
  "memory_search",
  "memory_get",
  "web_search",
  "x_search",
  "gmail_search_emails",
  "gmail_search_email_ids",
  "gmail_batch_read_email",
  "gmail_read_email_thread",
  "gmail_list_drafts",
  "analyze_image",
  "read_pdf_visual",
  "read_clipboard",
  "get_current_location",
  "tool_search",
  "wait_for_agent",
  "get_agent_status",
  "skill_list",
  "skill_get",
  "skill_search",
  "scraping_status",
  "ask_user_question",
  "request_user_input",
]);

/**
 * Whether a call can change something outside the conversation. Uses the same taxonomy as the
 * permission engine (`isMutatingTool`, which consults TOOL_GROUPS first); MCP tools are reads
 * only when their server marks them `readOnlyHint`, and otherwise their effect is unknown.
 */
export function resolveToolEffect(
  toolName: string,
  options: { input?: unknown; mcpReadOnly?: (toolName: string) => boolean | undefined } = {},
): ToolAttemptEffect {
  if (toolName === "application_operation") {
    // Reconciliation can only observe and verify the original operation. Every nested
    // handler still has its own effect check and the original application lease.
    const action = (options.input as { action?: unknown } | null)?.action;
    return typeof action === "string" &&
      ["capabilities", "get", "list", "reconcile"].includes(action)
      ? "read"
      : "write";
  }
  if (toolName.startsWith(MCP_TOOL_PREFIX)) {
    const readOnly = options.mcpReadOnly
      ? options.mcpReadOnly(toolName)
      : getConfiguredMcpToolPolicy(toolName)?.readOnly;
    return readOnly === true ? "read" : "unknown";
  }
  // Policy gates this tool as potentially publishing. The poll observes the existing
  // operation. Saving each file dispatches its own write_file intent.
  if (toolName === "get_video_generation_job") return "read";
  // Both observe remote state but also persist files on this host.
  if (toolName === "android_phone_observe" || toolName === "channel_download_discord_attachment")
    return "write";
  if (isMutatingTool(toolName)) return "write";
  if (toolName === "http_request") return isReadOnlyHttpRequest(options.input) ? "read" : "write";
  // A new or unclassified handler must declare a read before it can bypass durable intent.
  if (
    OBSERVATIONS.has(toolName) ||
    resolveDefaultRuntimeToolSchedulerSpec({ toolName, input: options.input }).readOnly
  )
    return "read";
  return "unknown";
}

const TARGET_KEYS = [
  "path",
  "filePath",
  "file_path",
  "destPath",
  "destination",
  "outputPath",
  "to",
  "url",
] as const;

/** The file, path or URL a call acts on, when its input names one. */
export function toolCallTarget(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of TARGET_KEYS) {
    const value = record[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const target = value.trim();
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target) || key === "url") {
      try {
        const url = new URL(target);
        // Keep only the origin. Paths can also contain signed tokens and private IDs.
        return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
      } catch {
        return undefined;
      }
    }
    return target.slice(0, 1_000);
  }
  return undefined;
}

/** A read tool that can show whether an unknown write happened. */
export function suggestedReadBackTool(toolName: string, target?: string): string {
  if (toolName === "application_operation") {
    return "application_operation get or reconcile with the original operationId";
  }
  if (toolName.startsWith(MCP_TOOL_PREFIX)) {
    return "the connector's list, search or get tool";
  }
  if (toolName === "run_command" || toolName === "desktop_run") {
    return "a read-only command such as ls or git status";
  }
  if (target && /^https?:\/\//i.test(target)) return `web_fetch on ${target}`;
  if (target) return `read_file or list_directory on ${target}`;
  return "a read tool";
}
