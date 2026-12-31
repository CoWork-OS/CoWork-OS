/**
 * Connector screens: interactive pages an MCP server attaches to a tool (the MCP Apps
 * extension, `io.modelcontextprotocol/ui`). The page is untrusted. It runs in a sandboxed
 * frame without an origin and reaches CoWork only over the messages in
 * `src/renderer/utils/connector-screen-bridge.ts`.
 */

export const CONNECTOR_SCREEN_EXTENSION = "io.modelcontextprotocol/ui";
export const CONNECTOR_SCREEN_MIME_TYPE = "text/html;profile=mcp-app";
/** The version of the extension this app speaks, answered to `ui/initialize`. */
export const CONNECTOR_SCREEN_PROTOCOL_VERSION = "2026-01-26";

export const CONNECTOR_SCREEN_LIMITS = {
  /** A page is one HTML file with its scripts inside, often a bundled chart or map library. */
  pageBytes: 5 * 1024 * 1024,
  inputBytes: 256 * 1024,
  resultBytes: 4 * 1024 * 1024,
  /** The standard asks for at least 64 KB. */
  viewStateBytes: 64 * 1024,
  modelContextChars: 8_000,
  toolArgumentBytes: 256 * 1024,
  /** Stored screens per conversation; the oldest go first. */
  perTask: 100,
  callsPerMinute: 60,
  callsAtOnce: 4,
  /** A question about a call that nobody answers counts as a no. */
  answerWithinMs: 5 * 60 * 1000,
  readPageTimeoutMs: 15_000,
} as const;

export const CONNECTOR_SCREEN_IPC_CHANNELS = {
  LOAD: "connectorScreens:load",
  CALL_TOOL: "connectorScreens:callTool",
  ANSWER_CALL: "connectorScreens:answerCall",
  LIST_TOOLS: "connectorScreens:listTools",
  SAVE_VIEW_STATE: "connectorScreens:saveViewState",
  SAVE_MODEL_CONTEXT: "connectorScreens:saveModelContext",
} as const;

/** A tool result as the MCP server sent it (after secrets were taken out). */
export interface ConnectorScreenToolResult {
  content: unknown[];
  structuredContent?: unknown;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export interface ConnectorScreenTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: Record<string, unknown>;
}

/** Payload of the `connector_screen_created` task event. */
export interface ConnectorScreenEventPayload {
  screenId: string;
  serverId: string;
  serverName: string;
  /** What the tool is called for people. */
  title: string;
  resourceUri: string;
}

/** Everything the conversation needs to draw one screen. */
export interface ConnectorScreenView {
  id: string;
  serverId: string;
  serverName: string;
  title: string;
  /** Where the sandboxed frame loads the page from. */
  url: string;
  /** Internet addresses the page may reach; empty means it runs offline. */
  hosts: string[];
  /** Addresses the connector asked for that this conversation does not allow. */
  blockedHosts: string[];
  prefersBorder?: boolean;
  tool: ConnectorScreenTool;
  input: Record<string, unknown>;
  result: ConnectorScreenToolResult;
  viewState?: unknown;
  /** False in a branch of the conversation, which shows the screen but leaves it as it was. */
  own: boolean;
  /** Whether the connector can take calls from the screen now. */
  connected: boolean;
}

/** What a call from a screen came to: an answer for the page, or a question for the person. */
export type ConnectorScreenCallOutcome =
  | { status: "done"; result: ConnectorScreenToolResult }
  | { status: "refused"; message: string }
  | {
      status: "ask";
      requestId: string;
      title: string;
      preview?: { label: string; text: string };
    };

export interface ConnectorToolScreenLink {
  resourceUri?: string;
  /** The agent may see and call the tool. */
  forModel: boolean;
  /** A screen of the same server may call the tool. */
  forScreen: boolean;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function isConnectorScreenUri(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2_000 && /^ui:\/\/\S+$/.test(value);
}

/** Reads a tool's `_meta.ui`: which page shows its result, and who may call it. */
export function readToolScreenLink(meta: unknown): ConnectorToolScreenLink {
  const ui = record(record(meta)?.ui);
  // The flat key is the extension's older spelling; servers still send it.
  const uri = ui?.resourceUri ?? record(meta)?.["ui/resourceUri"];
  const visibility = Array.isArray(ui?.visibility) ? (ui.visibility as unknown[]) : undefined;
  return {
    ...(isConnectorScreenUri(uri) ? { resourceUri: uri } : {}),
    forModel: visibility ? visibility.includes("model") : true,
    forScreen: visibility ? visibility.includes("app") : true,
  };
}

/** `text/html;profile=mcp-app`, whatever its spacing and case. */
export function isConnectorScreenMimeType(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const [type, ...parameters] = value.split(";").map((part) => part.trim().toLowerCase());
  return (
    type === "text/html" &&
    parameters.some((part) => /^profile\s*=\s*"?mcp-app"?$/.test(part.trim()))
  );
}

/** The page's declared needs (`_meta.ui` of the resource); anything malformed is left out. */
export interface ConnectorScreenPageMeta {
  connectDomains: string[];
  resourceDomains: string[];
  prefersBorder?: boolean;
}

export function readScreenPageMeta(meta: unknown): ConnectorScreenPageMeta {
  const ui = record(record(meta)?.ui);
  const csp = record(ui?.csp);
  const list = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string").slice(0, 50)
      : [];
  return {
    connectDomains: list(csp?.connectDomains),
    resourceDomains: list(csp?.resourceDomains),
    ...(typeof ui?.prefersBorder === "boolean" ? { prefersBorder: ui.prefersBorder } : {}),
  };
}

/** The tool's name for people: its title, else its name with the separators taken out. */
export function connectorToolTitle(tool: {
  name: string;
  title?: unknown;
  annotations?: { title?: unknown };
}): string {
  for (const title of [tool.title, tool.annotations?.title]) {
    if (typeof title === "string" && title.trim()) return title.trim().slice(0, 120);
  }
  const words = tool.name.replace(/[_\-./]+/g, " ").trim();
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 120) || tool.name;
}

const EVENT_TYPES = new Set(["connector_screen_created", "connector_screen_call"]);

export function isConnectorScreenEventType(type: string | undefined): boolean {
  return typeof type === "string" && EVENT_TYPES.has(type);
}
