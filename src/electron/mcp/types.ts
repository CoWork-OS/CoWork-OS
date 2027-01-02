/**
 * MCP (Model Context Protocol) Types
 *
 * These types define the core data structures for MCP server connections,
 * tool definitions, and protocol messages.
 */

// Transport types supported by MCP
export type MCPTransportType = "stdio" | "sse" | "websocket" | "streamable-http";

export type MCPToolApprovalMode = "auto" | "prompt" | "writes" | "approve";

// Connection status for MCP servers
export type MCPConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

// Authentication types
export interface MCPAuthConfig {
  type: "none" | "bearer" | "api-key" | "basic";
  token?: string; // Encrypted when stored
  apiKey?: string; // Encrypted when stored
  username?: string;
  password?: string; // Encrypted when stored
  headerName?: string; // Custom header name for API key auth
  /**
   * SSE only, for legacy servers that cannot read headers: also send the token as a
   * `token`/`api_key` query parameter on the stream request. Off by default because
   * URLs are recorded by proxies and server logs.
   */
  sendTokenInQuery?: boolean;

  // Optional OAuth refresh metadata. The access token still travels as a
  // bearer token; these fields let HTTP transports renew it when needed.
  refreshToken?: string; // Encrypted when stored
  clientId?: string;
  clientSecret?: string; // Encrypted when stored
  tokenUrl?: string;
  expiresAt?: number;
  /** When the refresh token stops working, if the provider says. */
  refreshExpiresAt?: number;
  /** PEM private key for JWT bearer (ambient) identities. Encrypted when stored. */
  privateKey?: string;
  /** OAuth 2.1 settings for remote servers that sign in (see mcp/oauth/mcp-oauth.ts). */
  oauth?: MCPOAuthSettings;
}

export interface MCPOAuthSettings {
  /**
   * authorization_code: a person signs in once (PKCE); refresh tokens renew it.
   * jwt_bearer: the agent signs a JWT with its own key (RFC 7523); no person needed.
   */
  grant: "authorization_code" | "jwt_bearer";
  authorizationUrl?: string;
  /** Registered loopback redirect, e.g. http://127.0.0.1:18768/oauth/callback. */
  redirectUri?: string;
  scopes?: string[];
  /**
   * `scopes` came from the server (its challenge or resource metadata), not from the
   * person: the next sign-in asks the server again, so a changed challenge is honored.
   */
  scopesDiscovered?: boolean;
  /** RFC 8707 resource indicator. */
  resource?: string;
  tokenAuthMethod?: "client_secret_post" | "client_secret_basic" | "none";
  /** Who must have answered a sign-in with a client that the app found itself (RFC 9207). */
  expectedIssuer?: { issuer: string; required?: boolean };
  jwt?: { subject: string; audience?: string; keyId?: string; algorithm?: "RS256" | "ES256" };
  preset?: { kind: "workday"; region: string; tenant: string };
  /**
   * Nobody entered a client ID: discover the endpoints and find the client on the first
   * sign-in, by registering one (RFC 7591) or with the app's public document
   * (mcp/oauth/client-document.ts). It is then stored in clientId/clientSecret.
   */
  dynamicClientRegistration?: boolean;
}

/**
 * The Workday admin API client ("Register API Client") a Workday preset server
 * uses for in-app agent setup through the Agent System of Record API. Separate
 * from auth: it never signs the MCP server in, and editing it does not sign the
 * server out. See mcp/oauth/workday-agent-setup.ts.
 */
export interface WorkdayAdminConnection {
  /** Tenant UI host, e.g. impl.wd5.myworkday.com. */
  tenantHost: string;
  /** Tenant services host; derived from tenantHost when absent. */
  servicesHost?: string;
  clientId: string;
  clientSecret?: string; // Encrypted when stored
  /** Send a PKCE challenge, for admin clients registered with PKCE. */
  usePkce?: boolean;
}

// MCP Server Configuration
export interface MCPServerConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  transport: MCPTransportType;

  // stdio transport config
  command?: string; // e.g., "npx", "python", "/path/to/binary"
  args?: string[]; // e.g., ["-m", "mcp_server", "--port", "8080"]
  env?: Record<string, string>; // Environment variables
  cwd?: string; // Working directory

  // HTTP-based transport config (SSE/WebSocket/Streamable HTTP)
  url?: string; // e.g., "http://localhost:8080/mcp"
  headers?: Record<string, string>; // Custom headers

  // Registry identity for built-in/managed remote connectors
  registryId?: string;

  // Authentication
  auth?: MCPAuthConfig;

  /** Workday preset servers only: admin client for in-app agent setup. */
  workdayAdmin?: WorkdayAdminConnection;

  // Timeouts (in ms)
  connectionTimeout?: number; // Default: 30000
  requestTimeout?: number; // Default: 60000

  // User-configured approval policy, separate from server-provided annotations.
  defaultToolsApprovalMode?: MCPToolApprovalMode;
  toolApprovals?: Record<string, MCPToolApprovalMode>;
  /** Exact server tool names reviewed locally for use in Plan and Analyze. */
  reviewedReadOnlyTools?: string[];
  /** Host-generated binding to the reviewed launch configuration. */
  reviewedReadOnlyRoute?: string;
  /**
   * Tools the person turned off, by the server's own tool name: never offered to the agent
   * and refused if called. The server still lists them in Settings so they can be turned on.
   */
  disabledTools?: string[];
  /**
   * The person's own rules for this connector ("Never delete tickets"). Shown to the model with
   * each of its tools; a call that can change something asks for approval with them shown.
   */
  rules?: string;
  /**
   * False when the person turned this connector's screens off (Settings > Integrations): its
   * tools then answer in text only.
   */
  showScreens?: boolean;

  // Metadata
  version?: string;
  author?: string;
  homepage?: string;
  repository?: string;
  license?: string;

  // State tracking
  installedAt?: number;
  lastConnectedAt?: number;
  lastError?: string;

  // Cached tools (populated after connection)
  tools?: MCPTool[];
}

// MCP Tool Definition (follows MCP spec)
export interface MCPTool {
  name: string;
  /** Host-derived raw catalog name used for routing and per-tool approval policy. */
  serverToolName?: string;
  description?: string;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  /** Tool metadata; `cowork.preview: true` means the tool can describe a write first (WP13). */
  _meta?: Record<string, unknown>;
  inputSchema: {
    type: "object";
    properties?: Record<string, MCPToolProperty>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

// Tool property schema
export interface MCPToolProperty {
  type: string;
  description?: string;
  enum?: string[];
  default?: Any;
  items?: MCPToolProperty; // For array types
  properties?: Record<string, MCPToolProperty>; // For nested objects
  required?: string[];
}

// MCP Resource (for servers that provide resources)
export interface MCPResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
  _meta?: Record<string, unknown>;
}

// MCP Prompt (for servers that provide prompts)
export interface MCPPrompt {
  name: string;
  description?: string;
  arguments?: Array<{
    name: string;
    description?: string;
    required?: boolean;
  }>;
}

/** Event catalog entry from the experimental MCP Events extension. */
export interface MCPEventDefinition {
  name: string;
  description?: string;
  delivery: Array<"webhook" | "poll" | "push">;
  inputSchema: Record<string, Any>;
  payloadSchema: Record<string, Any>;
}

// MCP Server Capabilities
export interface MCPServerCapabilities {
  /** Experimental MCP Events extension, advertised by compatible servers. */
  events?: { listChanged?: boolean };
  tools?: {
    listChanged?: boolean;
  };
  resources?: {
    subscribe?: boolean;
    listChanged?: boolean;
  };
  prompts?: {
    listChanged?: boolean;
  };
  logging?: Record<string, never>;
}

// MCP Server Info (returned by initialize)
export interface MCPServerInfo {
  name: string;
  version: string;
  protocolVersion?: string;
  capabilities?: MCPServerCapabilities;
}

// Tool call result content types
export interface MCPTextContent {
  type: "text";
  text: string;
}

export interface MCPImageContent {
  type: "image";
  data: string; // Base64 encoded
  mimeType: string;
}

export interface MCPResourceContent {
  type: "resource";
  resource: {
    uri: string;
    text?: string;
    blob?: string; // Base64 encoded
    mimeType?: string;
  };
}

export interface MCPResourceReadResult {
  contents: Array<{
    uri: string;
    text?: string;
    blob?: string;
    mimeType?: string;
    _meta?: Record<string, unknown>;
  }>;
}

/** MCP 2025-06-18: a link to a resource the client can fetch. */
export interface MCPResourceLinkContent {
  type: "resource_link";
  uri: string;
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export type MCPContent =
  | MCPTextContent
  | MCPImageContent
  | MCPResourceContent
  | MCPResourceLinkContent;

// Tool call result
export interface MCPCallResult {
  content: MCPContent[];
  /** MCP 2025-06-18: machine-readable result matching the tool's outputSchema. */
  structuredContent?: unknown;
  isError?: boolean;
  /** For the client, not the model: a connector's screen reads it with the result. */
  _meta?: Record<string, unknown>;
}

/** Configuration and connection state displayed by the task composer. */
export type { MCPConnectorChoice } from "../../shared/connectors-off";

// Server status for UI
export interface MCPServerStatus {
  id: string;
  name: string;
  status: MCPConnectionStatus;
  error?: string;
  tools: MCPTool[];
  resources?: MCPResource[];
  prompts?: MCPPrompt[];
  serverInfo?: MCPServerInfo;
  lastPing?: number;
  uptime?: number; // Time since connected (ms)
  /** Admin policy `connectors.blocked` blocks this server; `error` carries the reason. */
  blockedByPolicy?: boolean;
}

// MCP Settings
export interface MCPSettings {
  // Server configurations
  servers: MCPServerConfig[];

  // Client settings
  autoConnect: boolean; // Auto-connect enabled servers on startup
  toolNamePrefix: string; // Prefix for MCP tools (default: "mcp_")
  maxReconnectAttempts: number; // Max reconnection attempts (default: 5)
  reconnectDelayMs: number; // Initial reconnect delay (default: 1000)

  // Registry settings
  registryEnabled: boolean;
  registryUrl: string; // Default MCP registry URL

  // Host settings
  hostEnabled: boolean;
  hostPort?: number; // For HTTP-based host
}

// Default settings
export const DEFAULT_MCP_SETTINGS: MCPSettings = {
  servers: [],
  autoConnect: true,
  toolNamePrefix: "mcp_",
  maxReconnectAttempts: 5,
  reconnectDelayMs: 1000,
  registryEnabled: true,
  registryUrl: "https://registry.modelcontextprotocol.io/servers.json",
  hostEnabled: false,
};

// JSON-RPC types for MCP protocol
export interface JSONRPCRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: Record<string, Any>;
}

export interface JSONRPCResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: Any;
  error?: JSONRPCError;
}

export interface JSONRPCError {
  code: number;
  message: string;
  data?: Any;
}

export interface JSONRPCNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, Any>;
}

/** Approval-only form elicitation. Data collection and URL forms fail closed. */
export interface MCPElicitationRequest {
  computerUseApp?: { id: string; name: string };
  message: string;
  mode?: "form";
  requestedSchema: { type: "object"; properties: Record<string, never> };
}

export interface MCPElicitationResult {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, never>;
}

export interface MCPToolCallOptions {
  /** Host-only provenance, never copied from tool arguments or exposed in _meta. */
  workspaceId?: string;
  taskId?: string;
  pauseRevision?: number;
  /** Trusted caller gate after queueing, immediately before transport submission. */
  beforeSend?: () => Promise<void>;
  /**
   * The tool attempt's idempotency key, stable across retries of the same call. Sent in the
   * request's `_meta` so a server can return the first result instead of acting twice.
   */
  idempotencyKey?: string;
  /** The tool attempt this call belongs to; sent in `_meta` with the key. */
  attemptId?: string;
  /**
   * Ask the tool to describe the write instead of doing it (`_meta["cowork.preview"]`). Only
   * for tools that advertise it; the answer is `structuredContent.status === "preview"`.
   */
  preview?: boolean;
  /** A connector's own screen makes the call: the only way to a tool meant for screens alone. */
  fromScreen?: boolean;
  onElicitation?: (request: MCPElicitationRequest) => Promise<MCPElicitationResult>;
  signal?: AbortSignal;
}

export type MCPTransportRequestOptions = Pick<MCPToolCallOptions, "beforeSend" | "signal"> & {
  /** Wrap the synchronous transport handoff, including retries and redirects. */
  dispatch?: <T>(send: () => T) => T;
};

/** `_meta` keys CoWork sends on `tools/call`; a connector reads them to deduplicate writes. */
export const MCP_IDEMPOTENCY_META_KEY = "cowork.idempotencyKey";
export const MCP_ATTEMPT_META_KEY = "cowork.attemptId";
/** On a tool definition: the tool can describe a write. On a call: describe, do not act. */
export const MCP_PREVIEW_META_KEY = "cowork.preview";
/** A successful non-preview call must include a structured verification receipt. */
export const MCP_REQUIRE_WRITE_RECEIPT_META_KEY = "cowork.requireWriteReceipt";
/** On a tool definition: the tool returns the connector's object manifest (`object-manifest.ts`). */
export const MCP_OBJECT_MANIFEST_META_KEY = "cowork.objectManifest";

// MCP Protocol Methods
export const MCP_METHODS = {
  // Lifecycle
  INITIALIZE: "initialize",
  INITIALIZED: "notifications/initialized",
  SHUTDOWN: "shutdown",

  // Tools
  TOOLS_LIST: "tools/list",
  TOOLS_CALL: "tools/call",

  // Resources
  RESOURCES_LIST: "resources/list",
  RESOURCES_READ: "resources/read",
  RESOURCES_SUBSCRIBE: "resources/subscribe",
  RESOURCES_UNSUBSCRIBE: "resources/unsubscribe",

  // Prompts
  PROMPTS_LIST: "prompts/list",
  PROMPTS_GET: "prompts/get",

  // Logging
  LOGGING_SET_LEVEL: "logging/setLevel",

  // Notifications
  TOOLS_LIST_CHANGED: "notifications/tools/list_changed",
  RESOURCES_LIST_CHANGED: "notifications/resources/list_changed",
  RESOURCES_UPDATED: "notifications/resources/updated",
  PROMPTS_LIST_CHANGED: "notifications/prompts/list_changed",
  CANCELLED: "notifications/cancelled",
  PROGRESS: "notifications/progress",
  MESSAGE: "notifications/message",
} as const;

// MCP Error Codes
export const MCP_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  SERVER_ERROR: -32000,
  SERVER_NOT_INITIALIZED: -32002,
  UNKNOWN_ERROR: -32001,
} as const;

// Transport interface for different connection types
export interface MCPTransport {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Select per-request metadata for MCP 2026-07-28 after discovery. */
  setProtocolVersion?(version: string): void;
  send(message: JSONRPCRequest | JSONRPCNotification): Promise<void>;
  /** Present on transports that implement server-to-client approval requests. */
  sendResponse?(message: JSONRPCResponse): Promise<void>;
  sendRequest(
    method: string,
    params?: Record<string, Any>,
    options?: MCPTransportRequestOptions,
  ): Promise<Any>;
  onMessage(handler: (message: JSONRPCResponse | JSONRPCNotification) => void): void;
  onClose(handler: (error?: Error) => void): void;
  onError(handler: (error: Error) => void): void;
  isConnected(): boolean;
}

// Events emitted by MCP client manager
export type MCPClientEvent =
  | { type: "server_connected"; serverId: string; serverInfo: MCPServerInfo }
  | { type: "server_disconnected"; serverId: string; error?: string }
  | { type: "server_error"; serverId: string; error: string }
  | { type: "server_reconnecting"; serverId: string; attempt: number }
  | { type: "tools_changed"; serverId: string; tools: MCPTool[] }
  | { type: "resources_changed"; serverId: string; resources: MCPResource[] }
  | { type: "prompts_changed"; serverId: string; prompts: MCPPrompt[] };

// ==================== MCP Registry Types ====================

// Installation method for MCP servers
export type MCPInstallMethod = "npm" | "pip" | "binary" | "docker" | "manual";

// Registry entry for an MCP server
export interface MCPRegistryEntry {
  id: string; // Unique identifier
  name: string;
  description: string;
  version: string;
  author: string;
  homepage?: string;
  repository?: string;
  license?: string;

  // Installation
  installMethod: MCPInstallMethod;
  installCommand?: string; // e.g., "npx -y @modelcontextprotocol/server-filesystem"
  packageName?: string; // e.g., "@modelcontextprotocol/server-filesystem"

  // Default configuration
  transport: MCPTransportType;
  defaultCommand?: string;
  defaultArgs?: string[];
  defaultEnv?: Record<string, string>;
  defaultUrl?: string;
  /** Stdio only: start the server in its own folder under the app data dir (its default output lands there). */
  useDataDirAsCwd?: boolean;
  /** Approval mode a fresh install starts with (e.g. "writes": reads run, anything else asks). */
  defaultToolsApprovalMode?: MCPToolApprovalMode;
  /** Request timeout a fresh install starts with, for servers whose tools wait on long jobs. */
  defaultRequestTimeout?: number;

  // Tool information
  tools: Array<{
    name: string;
    description: string;
  }>;

  // Categorization
  tags: string[];
  category?: string;

  // Trust indicators
  verified: boolean; // Verified by MCP maintainers
  featured?: boolean; // Featured in registry
  downloads?: number; // Download count

  // Timestamps
  createdAt?: string;
  updatedAt?: string;

  // Connector profile (Claude-style detail view)
  tagline?: string;
  longDescription?: string;
  keyFeatures?: Array<{
    title: string;
    description: string;
  }>;
  examples?: Array<{
    prompt: string;
    resultImageUrl?: string;
    resultLabel?: string;
  }>;
  iconUrl?: string;
  /**
   * Remote servers only: "oauth" installs it to sign in with MCP OAuth (dynamic client
   * registration); "api-key" installs it off, waiting for a key sent in `apiKeyHeader`.
   */
  remoteAuth?: "oauth" | "api-key" | "none";
  /** The header an "api-key" server reads its key from. */
  apiKeyHeader?: string;
}

// Full registry response
export interface MCPRegistry {
  version: string;
  lastUpdated: string;
  servers: MCPRegistryEntry[];
}

// Registry search options
export interface MCPRegistrySearchOptions {
  query?: string;
  tags?: string[];
  category?: string;
  verified?: boolean;
  limit?: number;
  offset?: number;
}

// Update information for installed servers
export interface MCPUpdateInfo {
  serverId: string;
  currentVersion: string;
  latestVersion: string;
  registryEntry: MCPRegistryEntry;
}
