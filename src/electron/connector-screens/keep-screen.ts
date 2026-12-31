import { createHash, randomUUID } from "node:crypto";
import {
  CONNECTOR_SCREEN_LIMITS,
  connectorToolTitle,
  readToolScreenLink,
  type ConnectorScreenEventPayload,
  type ConnectorScreenTool,
  type ConnectorScreenToolResult,
} from "../../shared/connector-screens";
import type { ConnectorScreenPage } from "../mcp/client/screen-page";
import { connectorScreensOn } from "../mcp/client/screen-capability";
import type { MCPCallResult, MCPServerConfig, MCPTool } from "../mcp/types";
import { redactResolvedSecrets } from "../security/secret-references/known-secret-values";
import { createLogger } from "../utils/logger";
import { ConnectorScreenStore } from "./ConnectorScreenStore";

const logger = createLogger("ConnectorScreens");

/** Added to the tool's answer, so the agent does not write out what is already on screen. */
export const CONNECTOR_SCREEN_MODEL_NOTE =
  "[The person sees this result as an interactive screen in the conversation. Don't repeat what it shows; add only what it doesn't say.]";

function within(value: unknown, bytes: number): string | null {
  const text = JSON.stringify(value);
  return typeof text === "string" && Buffer.byteLength(text, "utf8") <= bytes ? text : null;
}

/** The tool as its screen may know it: no host-only fields. */
export function screenToolDefinition(tool: MCPTool): ConnectorScreenTool {
  const title = (tool as { title?: unknown }).title;
  return {
    name: tool.serverToolName ?? tool.name,
    ...(typeof title === "string" ? { title } : {}),
    ...(tool.description ? { description: tool.description } : {}),
    inputSchema: tool.inputSchema,
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
  };
}

export function screenToolResult(result: MCPCallResult): ConnectorScreenToolResult {
  return {
    content: Array.isArray(result.content) ? result.content : [],
    ...(result.structuredContent !== undefined
      ? { structuredContent: result.structuredContent }
      : {}),
    ...(result.isError ? { isError: true } : {}),
    ...(result._meta ? { _meta: result._meta } : {}),
  };
}

async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The connector took too long.")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Keeps the screen for a finished tool call and tells the conversation to draw it. Returns false
 * when there is none to show: the tool names no page, screens are off, the page can't be read,
 * or the result is too large. The tool's own answer never depends on it.
 */
export async function keepConnectorScreen(call: {
  taskId: string;
  server: MCPServerConfig;
  tool: MCPTool;
  input: unknown;
  result: MCPCallResult;
  readPage: (uri: string) => Promise<ConnectorScreenPage>;
  logEvent: (taskId: string, type: string, payload: ConnectorScreenEventPayload) => void;
}): Promise<boolean> {
  const { resourceUri } = readToolScreenLink(call.tool._meta);
  if (!resourceUri || call.result.isError || !connectorScreensOn(call.server)) return false;
  try {
    const input = within(call.input ?? {}, CONNECTOR_SCREEN_LIMITS.inputBytes);
    const result = screenToolResult(call.result);
    if (!input || !within(result, CONNECTOR_SCREEN_LIMITS.resultBytes)) {
      logger.info(`A result from ${call.server.name} is too large for its screen.`);
      return false;
    }
    const page = await inTime(
      call.readPage(resourceUri),
      CONNECTOR_SCREEN_LIMITS.readPageTimeoutMs,
    );
    const id = randomUUID();
    const tool = screenToolDefinition(call.tool);
    const title = connectorToolTitle(tool);
    const kept = await ConnectorScreenStore.insert(
      {
        id,
        taskId: call.taskId,
        serverId: call.server.id,
        serverName: call.server.name,
        title,
        resourceUri,
        pageHash: createHash("sha256").update(page.html).digest("hex"),
        pageMeta: page.meta,
        tool,
        input: JSON.parse(redactResolvedSecrets(input)) as Record<string, unknown>,
        result,
        createdAt: Date.now(),
      },
      page.html,
    );
    if (!kept) return false;
    call.logEvent(call.taskId, "connector_screen_created", {
      screenId: id,
      serverId: call.server.id,
      serverName: call.server.name,
      title,
      resourceUri,
    });
    return true;
  } catch (error) {
    logger.warn(`Could not show the screen from ${call.server.name}:`, error);
    return false;
  }
}
