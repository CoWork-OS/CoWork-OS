import { codexComputerUseAppConsent, isCodexComputerUseServer } from "../codex-computer-use";
/**
 * MCPServerConnection - Manages connection to a single MCP server
 *
 * Handles connection lifecycle, MCP protocol handshake, tool discovery,
 * and tool execution for a single MCP server.
 */

import { EventEmitter } from "events";
import type { Comparison } from "../coverage-facts";
import { connectorPauseStore } from "../connector-pause";
import { resolveMcpToolPolicy } from "../resolve-tool-policy";
import { mcpReadReviewRoute } from "../configuration-authority";
import {
  MCPServerConfig,
  MCPServerStatus,
  MCPServerInfo,
  MCPTool,
  MCPResource,
  MCPPrompt,
  MCPCallResult,
  MCPConnectionStatus,
  MCPTransport,
  MCP_ATTEMPT_META_KEY,
  MCP_IDEMPOTENCY_META_KEY,
  MCP_METHODS,
  MCP_PREVIEW_META_KEY,
  MCP_REQUIRE_WRITE_RECEIPT_META_KEY,
  JSONRPCNotification,
  JSONRPCResponse,
  JSONRPCRequest,
  MCPToolCallOptions,
} from "../types";
import { StdioTransport } from "./transports/StdioTransport";
import { checkedUpdate, updateTarget, type TriggerEvidence } from "../incident-trigger";
import { parseWriteReceipt } from "../write-preview";
import { legacyOnlyServers } from "./legacy-only-servers";
import { SSETransport } from "./transports/SSETransport";
import { WebSocketTransport } from "./transports/WebSocketTransport";
import { StreamableHttpTransport } from "./transports/StreamableHttpTransport";
import { paramHeaderBindings, type ParamHeaderBinding } from "./transports/param-headers";
import { redactMcpCallResult, resolveMcpServerSecrets } from "./secret-references";
import { connectorScreensOn, screenCapabilities } from "./screen-capability";
import { screenPageFromResource, type ConnectorScreenPage } from "./screen-page";
import { redactResolvedSecrets } from "../../security/secret-references/known-secret-values";
import {
  CONNECTOR_SCREEN_LIMITS,
  isConnectorScreenUri,
  readToolScreenLink,
} from "../../../shared/connector-screens";
import { createLogger } from "../../utils/logger";
import { isLikelyIntegrationAuthError } from "../../notifications/integration-auth";
import {
  isObjectManifestTool,
  manifestFromToolResult,
  validateObjectManifest,
  type ConnectorObjectManifest,
} from "../object-manifest";

// MCP Protocol version we support
/** Latest MCP revision the client implements; servers may answer with an older one. */
const PROTOCOL_VERSION = "2025-06-18";
const MODERN_PROTOCOL_VERSION = "2026-07-28";
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  MODERN_PROTOCOL_VERSION,
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

// Client info to send during initialize
const CLIENT_INFO = {
  name: "CoWork-OS",
  version: "1.0.0",
};
const logger = createLogger("MCPServerConnection");

/** A connector's screen page is read again after this long. */
const SCREEN_PAGE_TTL_MS = 5 * 60 * 1000;
/** A read object manifest is kept this long; a failed read is retried sooner. */
const OBJECT_MANIFEST_TTL_MS = 6 * 60 * 60 * 1000;
const OBJECT_MANIFEST_RETRY_MS = 60 * 1000;

export interface MCPConnectorEvent {
  serverId: string;
  serverName: string;
  connectorId?: string;
  type: "tool_list_changed" | "resource_list_changed" | "resource_updated" | "prompt_list_changed";
  resourceUri?: string;
  timestamp: number;
  payload?: Record<string, Any>;
}

function legacyOnlyServerKey(config: MCPServerConfig): string {
  return JSON.stringify([
    config.id,
    config.transport,
    config.command ?? null,
    config.args ?? null,
    config.url ?? null,
  ]);
}

/**
 * Request `_meta` for a tool call: the attempt's idempotency key and id, only when the caller
 * has them (calls that cannot change anything carry none), and the preview flag when CoWork
 * asks a tool to describe a write instead of doing it.
 */
function toolCallMeta(options: MCPToolCallOptions): Record<string, string | boolean> | undefined {
  const key = options.idempotencyKey?.trim();
  if (!key && !options.preview) return undefined;
  return {
    ...(key ? { [MCP_IDEMPOTENCY_META_KEY]: key } : {}),
    ...(key && options.attemptId?.trim()
      ? { [MCP_ATTEMPT_META_KEY]: options.attemptId.trim() }
      : {}),
    ...(options.preview ? { [MCP_PREVIEW_META_KEY]: true } : {}),
  };
}

export class MCPServerConnection extends EventEmitter {
  private config: MCPServerConfig;
  private transport: MCPTransport | null = null;
  /** `config` with vault references resolved, for the current connection only. */
  private transportConfig: MCPServerConfig | null = null;
  private pauseServers: () => MCPServerConfig[];
  private currentConfig: () => MCPServerConfig | undefined;
  private connectedReadReviewRoute?: string;
  private status: MCPConnectionStatus = "disconnected";
  private serverInfo: MCPServerInfo | null = null;
  private modernProtocol = false;
  /** Every tool the server lists, its object manifest tool included. */
  private tools: MCPTool[] = [];
  /** The tools offered to callers: the object manifest tool is CoWork's, not the model's. */
  private exposedTools: MCPTool[] = [];
  /** Tools the server keeps for its own screens; the model never sees them. */
  private screenOnlyTools: MCPTool[] = [];
  private screenPages = new Map<string, { page: Promise<ConnectorScreenPage>; at: number }>();
  private objectManifest: { value: ConnectorObjectManifest | null; at: number } | null = null;
  private objectManifestRequest: Promise<ConnectorObjectManifest | null> | null = null;
  /** Bumped whenever the tool list changes, so an older manifest read is not kept. */
  private toolsGeneration = 0;
  private eventParamBindings = new Map<string, ParamHeaderBinding[]>();
  /** This connection's one full event catalog read, which fills `eventParamBindings`. */
  private eventCatalogRead: Promise<void> | null = null;
  private resources: MCPResource[] = [];
  private prompts: MCPPrompt[] = [];
  private reconnectAttempts = 0;
  private maxReconnectAttempts: number;
  private reconnectDelayMs: number;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** The connection was lost and is being restored: an attempt is waiting or under way. */
  private recovering = false;
  /** Bumped by every attempt and disconnect, so an attempt can tell that it was overtaken. */
  private connectGeneration = 0;
  private connectedAt: number | null = null;
  private intentionalDisconnect = false;
  private subscribedResourceUris = new Set<string>();
  private toolCallQueue: Promise<void> = Promise.resolve();
  private activeToolCall: (MCPToolCallOptions & { name: string }) | null = null;

  constructor(
    config: MCPServerConfig,
    options: {
      pauseServers?: () => MCPServerConfig[];
      currentConfig?: () => MCPServerConfig | undefined;
      maxReconnectAttempts?: number;
      reconnectDelayMs?: number;
    } = {},
  ) {
    super();
    this.config = config;
    this.pauseServers = options.pauseServers ?? (() => [this.config]);
    this.currentConfig = options.currentConfig ?? (() => this.config);
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 5;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 1000;
  }

  /**
   * Get current connection status
   */
  getStatus(): MCPServerStatus {
    return {
      id: this.config.id,
      name: this.config.name,
      status: this.status,
      error: this.config.lastError,
      tools: this.exposedTools,
      resources: this.resources,
      prompts: this.prompts,
      serverInfo: this.serverInfo || undefined,
      lastPing: this.config.lastConnectedAt,
      uptime: this.connectedAt ? Date.now() - this.connectedAt : undefined,
    };
  }

  /**
   * Get available tools from this server
   */
  getTools(): MCPTool[] {
    return this.exposedTools;
  }

  /** Tools only the server's own screens may call (`_meta.ui.visibility: ["app"]`). */
  getScreenOnlyTools(): MCPTool[] {
    return this.screenOnlyTools;
  }

  /**
   * The page a tool names for showing its result, read with `resources/read` and kept for a few
   * minutes. Rejects when the server has no such page or screens are off for it.
   */
  async readScreenPage(
    uri: string,
    options: Pick<MCPToolCallOptions, "beforeSend"> = {},
  ): Promise<ConnectorScreenPage> {
    if (!isConnectorScreenUri(uri)) throw new Error("Not a screen address");
    if (!connectorScreensOn(this.currentConfig() ?? this.config))
      throw new Error("Screens are off for this connector");
    if (this.status !== "connected" || !this.transport)
      throw new Error(`Server ${this.config.name} is not connected`);
    const kept = this.screenPages.get(uri);
    if (kept && Date.now() - kept.at < SCREEN_PAGE_TTL_MS) return kept.page;
    const page = this.transport
      .sendRequest(
        MCP_METHODS.RESOURCES_READ,
        { uri },
        {
          beforeSend: options.beforeSend,
          signal: AbortSignal.timeout(CONNECTOR_SCREEN_LIMITS.readPageTimeoutMs),
        },
      )
      .then((result) => {
        const read = screenPageFromResource(result, uri, this.resources);
        return { ...read, html: redactResolvedSecrets(read.html) };
      });
    const entry = { page, at: Date.now() };
    this.screenPages.set(uri, entry);
    page.catch(() => {
      if (this.screenPages.get(uri) === entry) this.screenPages.delete(uri);
    });
    return page;
  }

  hasReadReviewRoute(route?: string): boolean {
    return this.status === "connected" && !!route && route === this.connectedReadReviewRoute;
  }

  /**
   * The connector's object manifest, read through the tool it marks with
   * `_meta["cowork.objectManifest"]`. Read once per tool list and kept for six hours; a failed
   * or invalid read gives null and is retried after a minute. Null when the server has no such
   * tool. The call carries no arguments, so remote servers are asked too.
   */
  async getObjectManifest(
    options: Pick<MCPToolCallOptions, "beforeSend"> = {},
  ): Promise<ConnectorObjectManifest | null> {
    if (this.status !== "connected") return null;
    const tool = this.tools.find((entry) => isObjectManifestTool(entry));
    if (!tool) return null;
    const cached = this.objectManifest;
    const ttl = cached?.value ? OBJECT_MANIFEST_TTL_MS : OBJECT_MANIFEST_RETRY_MS;
    if (cached && Date.now() - cached.at < ttl) return cached.value;
    if (!this.objectManifestRequest) {
      const request = this.readObjectManifest(
        tool.name,
        this.exposedTools,
        this.toolsGeneration,
        options,
      );
      this.objectManifestRequest = request;
      void request.finally(() => {
        if (this.objectManifestRequest === request) this.objectManifestRequest = null;
      });
    }
    return this.objectManifestRequest;
  }

  /**
   * One manifest read, checked against the tool list it was asked for. It waits its turn like
   * any call on a stdio server; the transport's request timeout bounds it, and the bundled
   * connectors bound their own live reads.
   */
  private async readObjectManifest(
    toolName: string,
    tools: MCPTool[],
    generation: number,
    options: Pick<MCPToolCallOptions, "beforeSend">,
  ): Promise<ConnectorObjectManifest | null> {
    let value: ConnectorObjectManifest | null = null;
    try {
      const result = await this.callTool(toolName, {}, { beforeSend: options.beforeSend });
      const parsed = validateObjectManifest(manifestFromToolResult(result), tools);
      if (parsed.ok) {
        value = parsed.manifest;
        for (const warning of parsed.warnings.slice(0, 10))
          logger.debug(`Object manifest from ${this.config.name}: ${warning}`);
      } else {
        logger.warn(`Ignoring the object manifest from ${this.config.name}: ${parsed.error}`);
      }
    } catch (error) {
      logger.warn(`Could not read the object manifest from ${this.config.name}:`, error);
    }
    if (generation === this.toolsGeneration) this.objectManifest = { value, at: Date.now() };
    return value;
  }

  /**
   * On Streamable HTTP, drop listed tools or event types whose `x-mcp-header`
   * annotations are invalid (SEP-2243, SEP-3415), and give the transport the
   * bindings of the rest so it can send their `Mcp-Param-{Name}` headers.
   */
  private withParamHeaders<T extends { name: string; inputSchema?: unknown }>(
    kind: "tool" | "event",
    items: T[],
    bindings: Map<string, ParamHeaderBinding[]>,
  ): T[] {
    // Older protocol versions give `x-mcp-header` no meaning.
    if (!this.modernProtocol || !(this.transport instanceof StreamableHttpTransport)) return items;
    const kept = items.filter((item) => {
      const found = paramHeaderBindings(item.inputSchema);
      if (found === null) {
        logger.warn(
          `Skipping ${kind} ${JSON.stringify(item.name)} from ${this.config.name}: invalid x-mcp-header annotation`,
        );
        bindings.delete(item.name);
        return false;
      }
      bindings.set(item.name, found);
      return true;
    });
    this.transport.setParamHeaderBindings(kind, bindings);
    return kept;
  }

  /** Replace the tool list; a cached object manifest belongs to the old one. */
  private setTools(tools: MCPTool[]): void {
    this.tools = Array.isArray(tools)
      ? this.withParamHeaders("tool", tools, new Map()).map((tool) => ({
          ...tool,
          serverToolName: tool.name,
        }))
      : [];
    const offered = this.tools.filter((tool) => !isObjectManifestTool(tool));
    this.exposedTools = offered.filter((tool) => readToolScreenLink(tool._meta).forModel);
    this.screenOnlyTools = offered.filter((tool) => {
      const link = readToolScreenLink(tool._meta);
      return !link.forModel && link.forScreen;
    });
    this.screenPages.clear();
    this.objectManifest = null;
    this.objectManifestRequest = null;
    this.toolsGeneration += 1;
  }

  getResources(): MCPResource[] {
    return this.resources;
  }

  getPrompts(): MCPPrompt[] {
    return this.prompts;
  }

  /** Protocol-level event methods are never exposed as model tools. */
  async requestEventMethod(method: string, params?: Record<string, Any>): Promise<Any> {
    if (!this.modernProtocol || this.status !== "connected" || !this.transport) {
      throw new Error(`MCP Events require a connected 2026-07-28 server: ${this.config.name}`);
    }
    if (!method.startsWith("events/")) throw new Error("Unsupported MCP Events method");
    const transport = this.transport;
    if (method !== "events/list" && transport instanceof StreamableHttpTransport) {
      await (this.eventCatalogRead ??= this.readEventCatalog(transport));
    }
    const result = await transport.sendRequest(method, params);
    if (method !== "events/list" || !Array.isArray(result?.events)) return result;
    return {
      ...result,
      events: this.withParamHeaders("event", result.events, this.eventParamBindings),
    };
  }

  /** Saved triggers call `events/*` without listing first. A failed read is retried on the next call. */
  private async readEventCatalog(transport: MCPTransport): Promise<void> {
    const seen = new Set<string | undefined>();
    let cursor: string | undefined;
    try {
      do {
        seen.add(cursor);
        const page = await this.requestEventMethod("events/list", cursor ? { cursor } : undefined);
        cursor = typeof page?.nextCursor === "string" ? page.nextCursor : undefined;
      } while (cursor && !seen.has(cursor) && seen.size < 1000);
    } catch (error) {
      logger.warn(`Could not read the event catalog from ${this.config.name}:`, error);
      if (this.transport === transport) this.eventCatalogRead = null;
    }
  }

  /** Whether a lost connection is still being restored. */
  isRecovering(): boolean {
    return this.recovering;
  }

  /**
   * Connect to the MCP server. A failure is final: only a connection that was established and
   * then lost is retried.
   */
  async connect(): Promise<void> {
    if (this.status === "connected" || this.status === "connecting") {
      return;
    }

    this.cancelReconnect();
    this.reconnectAttempts = 0;
    await this.establish();
  }

  /** One attempt to connect. While recovering, a failure schedules the next one. */
  private async establish(): Promise<void> {
    const generation = ++this.connectGeneration;
    const overtaken = () => generation !== this.connectGeneration;
    const assertCurrent = () => {
      if (overtaken()) throw new Error("Connection attempt was cancelled");
    };
    let transport: MCPTransport | null = null;

    // Reset intentional disconnect flag for new connection
    this.intentionalDisconnect = false;
    this.setStatus("connecting");

    try {
      // Vault references in env and headers are read here, for this connection only.
      const readReviewRoute = mcpReadReviewRoute(this.config);
      const transportConfig = await resolveMcpServerSecrets(this.config);
      assertCurrent();
      this.transportConfig = transportConfig;
      // Create transport based on config
      transport = this.createTransport();
      this.transport = transport;

      // Set up transport handlers
      this.setupTransportHandlers();

      // Connect transport
      await transport.connect();
      assertCurrent();

      // Perform MCP handshake
      await this.initialize();
      assertCurrent();

      // Discover capabilities
      await this.discoverCapabilities();
      assertCurrent();

      // Mark as connected
      this.connectedReadReviewRoute = readReviewRoute;
      this.connectedAt = Date.now();
      this.reconnectAttempts = 0;
      this.recovering = false;
      this.setStatus("connected");

      logger.debug(`Connected to ${this.config.name}`);
    } catch (error: Any) {
      if (overtaken()) {
        // Whoever overtook this attempt owns the status; only its transport is left to close.
        await transport?.disconnect().catch(() => {});
        throw error;
      }
      logger.error(`Failed to connect to ${this.config.name}:`, error);
      const failed = this.transport;
      void this.cleanup();
      if (
        this.recovering &&
        this.reconnectAttempts < this.maxReconnectAttempts &&
        !isLikelyIntegrationAuthError(error)
      ) {
        this.scheduleReconnect();
      } else {
        this.recovering = false;
        this.setStatus("error", error.message);
      }
      await failed?.disconnect().catch(() => {});
      throw error;
    }
  }

  /**
   * Disconnect from the MCP server
   */
  async disconnect(): Promise<void> {
    // Mark as intentional to prevent reconnection attempts
    this.intentionalDisconnect = true;
    this.connectGeneration++;
    this.cancelReconnect();

    if (this.transport) {
      try {
        // Send shutdown notification if connected
        if (this.status === "connected" && !this.modernProtocol) {
          await this.transport.send({
            jsonrpc: "2.0",
            method: MCP_METHODS.SHUTDOWN,
          });
        }
      } catch {
        // Ignore errors during shutdown
      }

      await this.transport.disconnect();
    }

    await this.cleanup();
    this.setStatus("disconnected");
    logger.debug(`Disconnected from ${this.config.name}`);
  }

  /**
   * Call a tool on this server
   */
  async callTool(
    name: string,
    args: Record<string, Any> = {},
    options: MCPToolCallOptions = {},
  ): Promise<MCPCallResult> {
    // Pin admission before queueing. Prior approvals cannot be revived by a pause/resume.
    options = {
      ...options,
      pauseRevision: options.pauseRevision ?? connectorPauseStore().revision(),
    };
    // Stdio elicitation has no reliable parent request ID. Serialize calls so an
    // approval can only reach the task that owns the currently executing call.
    if (this.config.transport !== "stdio") return this.executeToolCall(name, args, options);
    const previous = this.toolCallQueue;
    let release!: () => void;
    this.toolCallQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    const context = { ...options, name };
    this.activeToolCall = context;
    try {
      if (context.signal?.aborted) throw new Error("MCP tool call cancelled");
      return await this.executeToolCall(name, args, context);
    } finally {
      if (this.activeToolCall === context) this.activeToolCall = null;
      release();
    }
  }

  private async executeToolCall(
    name: string,
    args: Record<string, Any>,
    options: MCPToolCallOptions,
  ): Promise<MCPCallResult> {
    if (this.status !== "connected" || !this.transport) {
      throw new Error(`Server ${this.config.name} is not connected`);
    }

    // Verify tool exists
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) {
      throw new Error(`Tool ${name} not found on server ${this.config.name}`);
    }

    const guard = connectorPauseStore().track(
      {
        workspaceId: options.workspaceId,
        serverId: this.config.id,
        tool: name,
        taskId: options.taskId,
        attemptId: options.attemptId,
        preview: options.preview,
      },
      options.pauseRevision ?? 0,
      () => {
        const server = this.currentConfig();
        const current = this.tools.find((t) => t.name === name);
        if (
          !server ||
          !current ||
          server.id !== this.config.id ||
          !this.hasReadReviewRoute(server.reviewedReadOnlyRoute)
        )
          return undefined;
        return resolveMcpToolPolicy({ ...current, serverToolName: name }, server).reviewedReadOnly
          ? server.reviewedReadOnlyRoute
          : undefined;
      },
    );
    const transport = this.transport;
    const beforeSend = async () => {
      if (options.signal?.aborted) throw new Error("MCP tool call cancelled");
      guard.assertCurrent();
      await options.beforeSend?.();
      if (options.signal?.aborted) throw new Error("MCP tool call cancelled");
      if (
        this.status !== "connected" ||
        this.transport !== transport ||
        !this.tools.some((tool) => tool.name === name)
      )
        throw new Error("MCP connection or tool changed before send");
    };
    await beforeSend();

    guard.assertCurrent();
    let returned = false;
    let trigger: TriggerEvidence | undefined;
    let coverage: Comparison | undefined;
    const requiresReceipt =
      !options.preview && tool._meta?.[MCP_REQUIRE_WRITE_RECEIPT_META_KEY] === true;
    const target = requiresReceipt && options.workspaceId ? updateTarget(name, args) : undefined;
    const connectedRoute = this.connectedReadReviewRoute;
    logger.debug(`Calling tool ${name} on ${this.config.name}`);

    try {
      const meta = toolCallMeta(options);
      const result = await transport.sendRequest(
        MCP_METHODS.TOOLS_CALL,
        {
          name,
          arguments: args,
          ...(meta ? { _meta: meta } : {}),
        },
        { beforeSend, signal: options.signal, dispatch: guard.dispatch },
      );

      const reply = redactMcpCallResult(result as MCPCallResult);
      const receipt = requiresReceipt ? parseWriteReceipt(reply) : undefined;
      // A connector that promises verification cannot fall back to a text-only
      // success. Preserve real negative receipts for the task evidence recorder.
      if (requiresReceipt && !reply?.isError && !receipt) {
        const message =
          "Missing or invalid update receipt. Check the original record before retrying.";
        return {
          isError: true,
          content: [{ type: "text", text: message }],
          structuredContent: { status: "unknown", message },
        };
      }
      // A response (including a refusal) ends transport uncertainty. It never proves a write.
      returned =
        !!reply &&
        (reply.structuredContent as { status?: string } | undefined)?.status !== "unknown";
      if (target) {
        const check = checkedUpdate(target, reply, receipt, guard.dispatchedAt);
        trigger = check?.trigger;
        const content = reply?.structuredContent as
          | { status?: string; dispatched?: boolean }
          | undefined;
        const excluded =
          !!receipt &&
          ((!reply.isError &&
            content?.status === "already_exists" &&
            receipt.evidence[0]?.source === target.record) ||
            (reply.isError === true &&
              content?.status === "blocked" &&
              content.dispatched === false &&
              receipt.result?.data?.technicalStatus === "not_sent"));
        if (connectedRoute && (check || excluded))
          coverage = { pin: connectedRoute, checkedAt: check?.checkedAt, excluded };
      }
      return reply;
    } catch (error: Any) {
      logger.error("Tool call failed:", error);
      throw new Error(`Tool ${name} failed: ${error.message}`);
    } finally {
      let servers: MCPServerConfig[] = [];
      if (trigger) {
        try {
          servers = this.pauseServers();
        } catch {
          // A settings lookup failure must never prevent containment.
          logger.warn(
            "Pausing external writes without read exceptions. Connector settings unavailable.",
          );
        }
      }
      guard.finish(returned, trigger, servers, coverage);
    }
  }

  async subscribeResource(uri: string): Promise<void> {
    if (!uri.trim()) return;
    if (!this.transport || this.status !== "connected") {
      throw new Error(`Server ${this.config.name} is not connected`);
    }
    if (!this.serverInfo?.capabilities?.resources?.subscribe) {
      return;
    }
    if (this.subscribedResourceUris.has(uri)) {
      return;
    }
    await this.transport.sendRequest(MCP_METHODS.RESOURCES_SUBSCRIBE, { uri });
    this.subscribedResourceUris.add(uri);
  }

  async unsubscribeResource(uri: string): Promise<void> {
    if (!uri.trim()) return;
    if (!this.transport || this.status !== "connected") {
      this.subscribedResourceUris.delete(uri);
      return;
    }
    if (!this.serverInfo?.capabilities?.resources?.subscribe) {
      this.subscribedResourceUris.delete(uri);
      return;
    }
    await this.transport.sendRequest(MCP_METHODS.RESOURCES_UNSUBSCRIBE, { uri });
    this.subscribedResourceUris.delete(uri);
  }

  async syncResourceSubscriptions(resourceUris: Iterable<string>): Promise<void> {
    const nextUris = new Set(
      Array.from(resourceUris)
        .map((uri) => String(uri || "").trim())
        .filter(Boolean),
    );
    const toUnsubscribe = Array.from(this.subscribedResourceUris).filter(
      (uri) => !nextUris.has(uri),
    );
    const toSubscribe = Array.from(nextUris).filter((uri) => !this.subscribedResourceUris.has(uri));
    for (const uri of toUnsubscribe) {
      await this.unsubscribeResource(uri);
    }
    for (const uri of toSubscribe) {
      await this.subscribeResource(uri);
    }
  }

  /**
   * Update the server configuration
   */
  updateConfig(config: MCPServerConfig): void {
    this.config = config;
    this.transportConfig = null;
  }

  /**
   * Create the appropriate transport based on config
   */
  private createTransport(): MCPTransport {
    const config = this.transportConfig ?? this.config;
    switch (config.transport) {
      case "stdio":
        return new StdioTransport(config);
      case "sse":
        if (!config.url) {
          throw new Error("URL is required for SSE transport");
        }
        return new SSETransport(config);
      case "websocket":
        if (!config.url) {
          throw new Error("URL is required for WebSocket transport");
        }
        return new WebSocketTransport(config);
      case "streamable-http":
        if (!config.url) {
          throw new Error("URL is required for Streamable HTTP transport");
        }
        return new StreamableHttpTransport(config);
      default:
        throw new Error(`Unknown transport type: ${config.transport}`);
    }
  }

  /**
   * Set up transport event handlers
   */
  private setupTransportHandlers(): void {
    if (!this.transport) return;

    this.transport.onMessage((message) => {
      this.handleMessage(message);
    });

    this.transport.onClose((error) => {
      logger.debug(`Transport closed for ${this.config.name}`, error);
      // Only trigger reconnection for unexpected disconnections
      if (this.status === "connected" && !this.intentionalDisconnect) {
        this.handleDisconnection(error);
      }
    });

    this.transport.onError((error) => {
      logger.error(`Transport error for ${this.config.name}:`, error);
      this.emit("error", error);
    });
  }

  /**
   * Perform MCP initialize handshake
   */
  private async initialize(): Promise<void> {
    if (!this.transport) {
      throw new Error("No transport");
    }

    logger.debug(`Initializing connection to ${this.config.name}`);

    const legacyKey = legacyOnlyServerKey(this.config);
    if (
      (this.config.transport === "stdio" || this.config.transport === "streamable-http") &&
      !legacyOnlyServers.has(legacyKey)
    ) {
      this.transport.setProtocolVersion?.(MODERN_PROTOCOL_VERSION);
      try {
        const discovered = await this.transport.sendRequest("server/discover", undefined, {
          signal: AbortSignal.timeout(this.config.connectionTimeout || 30_000),
        });
        if (
          Array.isArray(discovered?.supportedVersions) &&
          discovered.supportedVersions.includes(MODERN_PROTOCOL_VERSION)
        ) {
          const info = discovered?._meta?.["io.modelcontextprotocol/serverInfo"];
          this.serverInfo = {
            name: info?.name || this.config.name,
            version: info?.version || "unknown",
            protocolVersion: MODERN_PROTOCOL_VERSION,
            capabilities: discovered.capabilities || {},
          };
          this.modernProtocol = true;
          return;
        }
      } catch (error) {
        logger.debug(`Modern MCP discovery unavailable for ${this.config.name}:`, error);
      }
      if (!this.transport.isConnected()) {
        // A strict server (one that requires `initialize` first, as the 2025 spec says)
        // exits on the unknown discovery request. Start it again for the classic handshake,
        // and skip discovery for it from now on.
        legacyOnlyServers.add(legacyKey);
        logger.info(`${this.config.name} closed on MCP discovery; reconnecting with initialize.`);
        await this.transport.disconnect().catch(() => {});
        // Disconnected meanwhile: don't start the server again.
        if (this.intentionalDisconnect) throw new Error("Connection attempt was cancelled");
        this.transport = this.createTransport();
        this.setupTransportHandlers();
        await this.transport.connect();
      }
    }
    this.transport.setProtocolVersion?.(PROTOCOL_VERSION);

    const result = await this.transport!.sendRequest(MCP_METHODS.INITIALIZE, {
      protocolVersion: PROTOCOL_VERSION,
      // Declare approval forms only when the transport can answer server requests.
      // Do not advertise roots: this client does not answer roots/list.
      capabilities: {
        ...(this.transport.sendResponse ? { elicitation: { form: {} } } : {}),
        ...screenCapabilities(this.config),
      },
      clientInfo: CLIENT_INFO,
    });

    if (
      result?.protocolVersion &&
      !SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(String(result.protocolVersion))
    ) {
      logger.warn(
        `${this.config.name} negotiated unsupported MCP protocol ${result.protocolVersion}; continuing, but some features may not work`,
      );
    }

    this.serverInfo = {
      name: result.serverInfo?.name || this.config.name,
      version: result.serverInfo?.version || "unknown",
      protocolVersion: result.protocolVersion,
      capabilities: result.capabilities,
    };

    logger.debug("Server info:", this.serverInfo);

    // Send initialized notification
    await this.transport.send({
      jsonrpc: "2.0",
      method: MCP_METHODS.INITIALIZED,
    });
  }

  /**
   * Discover server capabilities (tools, resources, prompts)
   */
  private async discoverCapabilities(): Promise<void> {
    if (!this.transport) {
      throw new Error("No transport");
    }

    // Discover tools
    if (this.serverInfo?.capabilities?.tools) {
      try {
        await this.requestTools();
        logger.debug(`Discovered ${this.tools.length} tools from ${this.config.name}`);
      } catch (error) {
        logger.warn("Failed to list tools:", error);
      }
    }

    // Discover resources
    if (this.serverInfo?.capabilities?.resources) {
      try {
        const result = await this.transport!.sendRequest(MCP_METHODS.RESOURCES_LIST);
        this.resources = result.resources || [];
        logger.debug(`Discovered ${this.resources.length} resources from ${this.config.name}`);
        this.emit("resources_changed", this.resources);
      } catch (error) {
        logger.warn("Failed to list resources:", error);
      }
    }

    // Discover prompts
    if (this.serverInfo?.capabilities?.prompts) {
      try {
        const result = await this.transport!.sendRequest(MCP_METHODS.PROMPTS_LIST);
        this.prompts = result.prompts || [];
        logger.debug(`Discovered ${this.prompts.length} prompts from ${this.config.name}`);
        this.emit("prompts_changed", this.prompts);
      } catch (error) {
        logger.warn("Failed to list prompts:", error);
      }
    }
  }

  /**
   * Handle incoming messages (notifications)
   */
  private handleMessage(message: JSONRPCResponse | JSONRPCNotification): void {
    if ("method" in message && "id" in message) {
      void this.handleServerRequest(message as JSONRPCRequest).catch((error) => {
        logger.warn("Failed to respond to MCP server request:", error);
      });
      return;
    }
    // Handle notifications
    if ("method" in message && !("id" in message)) {
      this.handleNotification(message as JSONRPCNotification);
    }
  }

  private async handleServerRequest(request: JSONRPCRequest): Promise<void> {
    const transport = this.transport;
    if (!transport?.sendResponse) return;
    if (request.method === "ping") {
      await transport.sendResponse({ jsonrpc: "2.0", id: request.id, result: {} });
      return;
    }
    if (request.method !== "elicitation/create") {
      await transport.sendResponse({
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32601, message: "Unsupported MCP server request" },
      });
      return;
    }
    const context = this.activeToolCall;
    const params = request.params;
    const schema = params?.requestedSchema;
    const isApprovalForm =
      (params?.mode === undefined || params.mode === "form") &&
      typeof params?.message === "string" &&
      params.message.length > 0 &&
      params.message.length <= 4000 &&
      schema?.type === "object" &&
      schema.properties &&
      typeof schema.properties === "object" &&
      !Array.isArray(schema.properties) &&
      Object.keys(schema.properties).length === 0 &&
      (schema.required === undefined ||
        (Array.isArray(schema.required) && schema.required.length === 0));
    let result: { action: "accept" | "decline" | "cancel"; content?: Record<string, never> } = {
      action: "cancel",
    };
    if (isApprovalForm && context?.onElicitation && !context.signal?.aborted) {
      try {
        result = await context.onElicitation({
          message: params!.message,
          ...(isCodexComputerUseServer(this.config)
            ? { computerUseApp: codexComputerUseAppConsent(params?._meta, params!.message) }
            : {}),
          mode: "form",
          requestedSchema: { type: "object", properties: {} },
        });
        // A late approval cannot authorize an expired call or another task.
        if (
          this.activeToolCall !== context ||
          context.signal?.aborted ||
          this.transport !== transport
        ) {
          result = { action: "cancel" };
        } else if (result.action === "accept") {
          const sendResponse = transport.sendResponse.bind(transport);
          const response = connectorPauseStore().authorize(
            { workspaceId: context.workspaceId, serverId: this.config.id, tool: context.name },
            context.pauseRevision ?? 0,
            () =>
              sendResponse({
                jsonrpc: "2.0",
                id: request.id,
                result: { action: "accept", content: {} },
              }),
          );
          return response;
        }
      } catch {
        result = { action: "cancel" };
      }
    }
    if (this.transport === transport) {
      await transport.sendResponse({ jsonrpc: "2.0", id: request.id, result });
    }
  }

  /**
   * Handle MCP notifications
   */
  private handleNotification(notification: JSONRPCNotification): void {
    switch (notification.method) {
      case MCP_METHODS.TOOLS_LIST_CHANGED:
        // Re-fetch tools
        void this.refreshTools();
        this.emitConnectorEvent("tool_list_changed", notification.params);
        break;

      case MCP_METHODS.RESOURCES_LIST_CHANGED:
        // Re-fetch resources
        this.screenPages.clear();
        void this.refreshResources();
        this.emitConnectorEvent("resource_list_changed", notification.params);
        break;

      case MCP_METHODS.RESOURCES_UPDATED:
        this.screenPages.clear();
        this.emitConnectorEvent(
          "resource_updated",
          notification.params,
          typeof notification.params?.uri === "string"
            ? notification.params.uri
            : typeof notification.params?.resource?.uri === "string"
              ? notification.params.resource.uri
              : undefined,
        );
        break;

      case MCP_METHODS.PROMPTS_LIST_CHANGED:
        // Re-fetch prompts
        void this.refreshPrompts();
        this.emitConnectorEvent("prompt_list_changed", notification.params);
        break;

      case MCP_METHODS.CANCELLED:
        // Request was cancelled by the server - this is informational
        // The corresponding pending request will be rejected with an error
        break;

      case MCP_METHODS.PROGRESS:
        // Progress updates for long-running operations - currently ignored
        break;

      case MCP_METHODS.MESSAGE:
        // Server log messages - could be logged at debug level if needed
        break;

      default:
        // Only log truly unknown notifications at debug level
        logger.debug(`Unknown notification: ${notification.method}`);
    }
  }

  private emitConnectorEvent(
    type: MCPConnectorEvent["type"],
    payload?: Record<string, Any>,
    resourceUri?: string,
  ): void {
    this.emit("connector_event", {
      serverId: this.config.id,
      serverName: this.config.name,
      type,
      resourceUri,
      timestamp: Date.now(),
      payload,
    } satisfies MCPConnectorEvent);
  }

  /**
   * Refresh tools list (on the server's list-changed notice, or when the person asks).
   */
  async refreshTools(): Promise<void> {
    if (!this.transport || this.status !== "connected") return;

    try {
      await this.requestTools();
    } catch (error) {
      logger.warn("Failed to refresh tools:", error);
    }
  }

  /** Whether the server still answers, asked with something it said it offers. Throws if not. */
  async checkAnswers(): Promise<void> {
    if (!this.transport || this.status !== "connected") throw new Error("Not connected");
    const offers = this.serverInfo?.capabilities;
    if (offers?.tools) await this.requestTools();
    else if (offers?.resources) await this.transport.sendRequest(MCP_METHODS.RESOURCES_LIST);
    else if (offers?.prompts) await this.transport.sendRequest(MCP_METHODS.PROMPTS_LIST);
  }

  private async requestTools(): Promise<void> {
    if (!this.transport) throw new Error("Not connected");
    const transport = this.transport;
    const generation = this.toolsGeneration;
    const tools: MCPTool[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    // ElevenLabs lists Studio tools several pages in. Publish once, so a failed refresh
    // leaves the previous catalog and its parameter bindings intact.
    do {
      const result = await transport.sendRequest(
        MCP_METHODS.TOOLS_LIST,
        cursor ? { cursor } : undefined,
      );
      if (transport !== this.transport || generation !== this.toolsGeneration) return;
      if (!Array.isArray(result.tools)) throw new Error("Invalid MCP tool list");
      if (tools.length + result.tools.length > 10_000)
        throw new Error("MCP tool catalog too large");
      tools.push(...result.tools);
      cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
      if (cursor && seen.has(cursor)) throw new Error("MCP tool catalog repeated its cursor");
      if (cursor) seen.add(cursor);
      if (seen.size >= 100) throw new Error("MCP tool catalog exceeded 100 pages");
    } while (cursor);
    this.setTools(tools);
    this.emit("tools_changed", this.exposedTools);
  }

  /**
   * Refresh resources list
   */
  private async refreshResources(): Promise<void> {
    if (!this.transport || this.status !== "connected") return;

    try {
      const result = await this.transport!.sendRequest(MCP_METHODS.RESOURCES_LIST);
      this.resources = result.resources || [];
      this.emit("resources_changed", this.resources);
    } catch (error) {
      logger.warn("Failed to refresh resources:", error);
    }
  }

  /**
   * Refresh prompts list
   */
  private async refreshPrompts(): Promise<void> {
    if (!this.transport || this.status !== "connected") return;

    try {
      const result = await this.transport!.sendRequest(MCP_METHODS.PROMPTS_LIST);
      this.prompts = result.prompts || [];
      this.emit("prompts_changed", this.prompts);
    } catch (error) {
      logger.warn("Failed to refresh prompts:", error);
    }
  }

  /**
   * Handle unexpected disconnection
   */
  private handleDisconnection(error?: Error): void {
    this.connectedAt = null;
    this.cleanup();

    if (error && isLikelyIntegrationAuthError(error)) {
      this.setStatus("error", error.message || "Integration authorization failed");
      return;
    }

    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.scheduleReconnect();
    } else {
      this.setStatus("error", error?.message || "Connection lost");
    }
  }

  /**
   * Schedule a reconnection attempt
   */
  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;

    this.recovering = true;
    this.reconnectAttempts++;
    const delay = this.calculateReconnectDelay();

    logger.debug(
      `Scheduling reconnect attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${delay}ms`,
    );
    this.setStatus("reconnecting");

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;

      try {
        await this.establish();
      } catch {
        // establish() logged it and scheduled the next attempt, or ended in error.
      }
    }, delay);
  }

  /**
   * Calculate reconnect delay with exponential backoff
   */
  private calculateReconnectDelay(): number {
    // Exponential backoff: 1s, 2s, 4s, 8s, 16s (capped)
    const baseDelay = this.reconnectDelayMs;
    const delay = Math.min(baseDelay * Math.pow(2, this.reconnectAttempts - 1), 30000);
    // Add some jitter (±20%)
    const jitter = delay * 0.2 * (Math.random() - 0.5);
    return Math.round(delay + jitter);
  }

  /**
   * Cancel any pending reconnection
   */
  private cancelReconnect(): void {
    this.recovering = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * Clean up resources
   */
  private async cleanup(): Promise<void> {
    if (this.transport) {
      this.transport = null;
    }
    this.setTools([]);
    this.eventParamBindings = new Map();
    this.eventCatalogRead = null;
    this.resources = [];
    this.prompts = [];
    this.subscribedResourceUris.clear();
    this.serverInfo = null;
    this.modernProtocol = false;
    this.connectedAt = null;
  }

  /**
   * Set status and emit event
   */
  private setStatus(status: MCPConnectionStatus, error?: string): void {
    this.status = status;
    if (error) {
      this.config.lastError = error;
    } else if (status === "connected") {
      this.config.lastError = undefined;
      this.config.lastConnectedAt = Date.now();
    }
    this.emit("status_changed", status, error);
  }
}
