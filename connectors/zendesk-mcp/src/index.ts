import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import * as readline from "readline";

// ==================== MCP Types ====================

type JSONRPCId = string | number;

type JSONRPCRequest = {
  jsonrpc: "2.0";
  id: JSONRPCId;
  method: string;
  params?: Record<string, any>;
};

type JSONRPCNotification = {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, any>;
};

type JSONRPCResponse = {
  jsonrpc: "2.0";
  id: JSONRPCId;
  result?: any;
  error?: { code: number; message: string; data?: any };
};

type MCPToolProperty = {
  type: string;
  description?: string;
  enum?: string[];
  default?: any;
  items?: MCPToolProperty;
  properties?: Record<string, MCPToolProperty>;
  required?: string[];
};

type MCPTool = {
  name: string;
  description?: string;
  /** `cowork.objectManifest: true`: the tool returns this connector's object manifest. */
  _meta?: Record<string, any>;
  inputSchema: {
    type: "object";
    properties?: Record<string, MCPToolProperty>;
    required?: string[];
    additionalProperties?: boolean;
  };
};

type MCPServerInfo = {
  name: string;
  version: string;
  protocolVersion?: string;
  capabilities?: {
    tools?: { listChanged?: boolean };
  };
};

const PROTOCOL_VERSION = "2024-11-05";

const MCP_METHODS = {
  INITIALIZE: "initialize",
  INITIALIZED: "notifications/initialized",
  SHUTDOWN: "shutdown",
  TOOLS_LIST: "tools/list",
  TOOLS_CALL: "tools/call",
} as const;

const MCP_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  SERVER_NOT_INITIALIZED: -32002,
} as const;

// ==================== Zendesk Client ====================

type ZendeskConfig = {
  baseUrl: string;
  accessToken?: string;
  email?: string;
  apiToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
};

type RequestMeta = {
  durationMs: number;
  vendorRequestId?: string;
  baseUrl: string;
};

type RequestResult = {
  data: any;
  meta: RequestMeta;
};

/**
 * Zendesk's search also returns users, organizations and groups. `search_tickets` reads tickets
 * only, so any `type:` term the query has is dropped and `type:ticket` goes in front.
 */
function ticketSearchQuery(query: string): string {
  const text = String(query ?? "")
    .split(/\s+/)
    .filter((term) => term && !/^-?type:/i.test(term))
    .join(" ");
  return text ? `type:ticket ${text}` : "type:ticket";
}

class UnconfirmedUpdateError extends Error {}

class ZendeskClient {
  constructor(private config: ZendeskConfig) {}

  async health(): Promise<RequestResult> {
    return this.requestJson("GET", "api/v2/users/me.json");
  }

  async searchTickets(query: string): Promise<RequestResult> {
    const params = new URLSearchParams({ query: ticketSearchQuery(query) });
    return this.requestJson("GET", `api/v2/search.json?${params.toString()}`);
  }

  async getTicket(ticketId: string, signal?: AbortSignal): Promise<RequestResult> {
    return this.requestJson(
      "GET",
      `api/v2/tickets/${encodeURIComponent(ticketId)}.json`,
      undefined,
      0,
      signal,
    );
  }

  async getAudit(ticketId: string, auditId: string, signal: AbortSignal): Promise<RequestResult> {
    return this.requestJson(
      "GET",
      `api/v2/tickets/${encodeURIComponent(ticketId)}/audits/${encodeURIComponent(auditId)}.json`,
      undefined,
      0,
      signal,
    );
  }

  async createTicket(payload: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("POST", "api/v2/tickets.json", payload);
  }

  async updateTicket(ticketId: string, payload: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("PUT", `api/v2/tickets/${encodeURIComponent(ticketId)}.json`, payload);
  }

  private getBaseUrl(): string {
    if (!this.config.baseUrl) {
      throw new Error("ZENDESK_BASE_URL or ZENDESK_SUBDOMAIN is required");
    }
    return this.config.baseUrl.replace(/\/$/, "");
  }

  private canRefresh(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret && this.config.refreshToken);
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.config.accessToken) {
      return this.config.accessToken;
    }
    if (!this.canRefresh()) {
      throw new Error(
        "Missing Zendesk credentials (ZENDESK_ACCESS_TOKEN or ZENDESK_EMAIL + ZENDESK_API_TOKEN)",
      );
    }
    await this.refreshAccessToken();
    if (!this.config.accessToken) {
      throw new Error("Failed to refresh Zendesk access token");
    }
    return this.config.accessToken;
  }

  private async getAuthHeader(): Promise<string> {
    if (this.config.accessToken || this.canRefresh()) {
      const token = await this.ensureAccessToken();
      return `Bearer ${token}`;
    }
    if (this.config.email && this.config.apiToken) {
      const basic = Buffer.from(`${this.config.email}/token:${this.config.apiToken}`).toString(
        "base64",
      );
      return `Basic ${basic}`;
    }
    throw new Error(
      "Missing Zendesk credentials (ZENDESK_ACCESS_TOKEN or ZENDESK_EMAIL + ZENDESK_API_TOKEN)",
    );
  }

  private async requestJson(
    method: string,
    path: string,
    body?: any,
    refreshAttempt = 0,
    signal?: AbortSignal,
  ): Promise<RequestResult> {
    const start = Date.now();
    const url = `${this.getBaseUrl()}/${path.replace(/^\//, "")}`;

    const res = await fetch(url, {
      method,
      headers: {
        Authorization: await this.getAuthHeader(),
        "Content-Type": "application/json",
        "User-Agent": "CoWork-Zendesk-Connector/0.1.0",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    const durationMs = Date.now() - start;
    const vendorRequestId = res.headers.get("x-request-id") || undefined;

    if (res.status === 401 && this.canRefresh() && refreshAttempt < 1) {
      await this.refreshAccessToken();
      return this.requestJson(method, path, body, refreshAttempt + 1, signal);
    }

    // A queued request can still run later, even if a GET already shows the requested values.
    if (method === "PUT" && res.status === 202) {
      throw new UnconfirmedUpdateError("Update queued without final confirmation.");
    }
    if (!res.ok) {
      if (method === "PUT" && (res.status === 408 || res.status >= 500)) {
        throw new UnconfirmedUpdateError("Update response was inconclusive.");
      }
      const message = await res.text();
      if (method === "PUT") throw new RejectedUpdateError(message || "Update rejected.");
      throw new Error(message || `Zendesk API error (${res.status})`);
    }

    let data: any = null;
    if (res.status !== 204) {
      try {
        data = await res.json();
      } catch (error) {
        if (method === "PUT") throw new UnconfirmedUpdateError("Unreadable update response.");
        throw error;
      }
    }

    return {
      data,
      meta: {
        durationMs,
        vendorRequestId,
        baseUrl: this.config.baseUrl,
      },
    };
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.canRefresh()) {
      throw new Error("Missing Zendesk refresh credentials");
    }

    const res = await fetch(`${this.getBaseUrl()}/oauth/tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        refresh_token: this.config.refreshToken,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Zendesk OAuth refresh failed: ${text}`);
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error("Zendesk OAuth refresh returned no access_token");
    }

    this.config.accessToken = data.access_token;
    if (data.refresh_token) {
      this.config.refreshToken = data.refresh_token;
    }
  }
}

// ==================== MCP Stdio Server ====================

type ToolProvider = {
  getTools(): MCPTool[];
  executeTool(name: string, args: Record<string, any>, context?: CallContext): Promise<any>;
};

// ==================== Idempotency ====================
//
// CoWork sends one key per tool attempt in the request's `_meta` ("cowork.idempotencyKey"), and a
// retry of the same call carries the same key. Write tools report a `status`:
//   created         the write ran now;
//   already_exists  an earlier attempt with this key made the change, so it was not made again;
//   unknown         the API call ended without a response: the change may or may not exist.
// Reservations survive connector and desktop restarts.

const IDEMPOTENCY_META_KEY = "cowork.idempotencyKey";
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const PREVIEW_META_KEY = "cowork.preview";

type CallContext = { idempotencyKey?: string; preview?: boolean };
type WriteStatus = "created" | "already_exists" | "unknown";
type WriteOutcome = { status: WriteStatus; result?: RequestResult; message?: string };

/** The idempotency key CoWork sent with this call, when well formed, and the preview flag. */
function readIdempotency(params: { _meta?: Record<string, unknown> }): CallContext {
  const key = params?._meta?.[IDEMPOTENCY_META_KEY];
  return {
    ...(typeof key === "string" && IDEMPOTENCY_KEY_PATTERN.test(key)
      ? { idempotencyKey: key }
      : {}),
    ...(params?._meta?.[PREVIEW_META_KEY] === true ? { preview: true } : {}),
  };
}

/** A key the caller passed as a tool argument wins over the one in `_meta`. */
function idempotencyKeyFor(
  args: Record<string, unknown>,
  context: CallContext,
): string | undefined {
  const explicit = typeof args.idempotencyKey === "string" ? args.idempotencyKey.trim() : "";
  return explicit ? explicit.slice(0, 256) : context.idempotencyKey;
}

// Durable update reservations. Keep this block identical in the five standalone servers.
// A committed NULL reference means "possibly dispatched". Never expire or steal that key.
class RejectedUpdateError extends Error {}

async function runUpdate(
  key: string | undefined,
  binding: string,
  write: () => Promise<RequestResult & { verificationRef?: string }>,
): Promise<WriteOutcome & { verificationRef?: string }> {
  if (!key) throw new Error("Update requires a stable idempotency key.");
  const digest = createHash("sha256").update(key).digest("hex");
  const directory =
    process.env.COWORK_UPDATE_LEDGER_DIR ||
    join(process.env.COWORK_USER_DATA_DIR || join(homedir(), ".cowork"), "connector-updates");
  const unknown = {
    status: "unknown" as const,
    message: "Update unconfirmed. Check the original record before retrying.",
  };
  let db: DatabaseSync | undefined;
  try {
    if (!isAbsolute(directory)) throw new Error("Expected an absolute ledger directory");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(join(directory, CONNECTOR_PREFIX + ".sqlite"));
    db.prepare("PRAGMA busy_timeout = 2000").get();
    db.prepare("PRAGMA synchronous = FULL").run();
    if (db.prepare("PRAGMA synchronous").get()?.synchronous !== 2)
      throw new Error("Durable commits unavailable");
    db.prepare(`CREATE TABLE IF NOT EXISTS updates (
      digest TEXT PRIMARY KEY, binding TEXT NOT NULL, reference TEXT
    ) WITHOUT ROWID`).run();
    // Each statement commits separately. No database lock is held during network IO.
    const claim = db
      .prepare("INSERT INTO updates (digest,binding) VALUES (?,?) ON CONFLICT(digest) DO NOTHING")
      .run(digest, binding);
    if (!claim.changes) {
      const row = db.prepare("SELECT binding,reference FROM updates WHERE digest=?").get(digest);
      if (!row || row.binding !== binding) {
        throw new RejectedUpdateError("This key belongs to a different update.");
      }
      return typeof row.reference === "string"
        ? { status: "already_exists", verificationRef: row.reference }
        : unknown;
    }
    let result;
    try {
      result = await write();
    } catch (error) {
      // Only a definitive rejection can release a reservation. Connection loss,
      // cancellation and process death must leave the pending row in place.
      if (error instanceof RejectedUpdateError) {
        db.prepare("DELETE FROM updates WHERE digest=? AND reference IS NULL").run(digest);
        throw error;
      }
      return unknown;
    }
    const reference = result.verificationRef ?? "";
    const ack = db
      .prepare("UPDATE updates SET reference=? WHERE digest=? AND binding=? AND reference IS NULL")
      .run(reference, digest, binding);
    if (ack.changes !== 1) return unknown;
    return { status: "created", result, verificationRef: reference };
  } catch (error) {
    if (error instanceof RejectedUpdateError) throw error;
    return {
      ...unknown,
      message: "Could not confirm the durable update state. Check the record before retrying.",
    };
  } finally {
    db?.close();
  }
}
// End durable update reservations.

const PREVIEW_TOOL_META = { [PREVIEW_META_KEY]: true };

type PreviewField = { label: string; value: string };

/** The answer to a preview call: what the write would do. Nothing is changed. */
function previewResult(summary: string, fields: PreviewField[], references: string[] = []) {
  return {
    ok: true,
    status: "preview",
    prepared: {
      kind: "preview",
      summary: summary.slice(0, 8000),
      references: references.slice(0, 32),
      payload: {
        fields: fields
          .filter((field) => field.value !== "")
          .slice(0, 40)
          .map((field) => ({ label: field.label, value: field.value.slice(0, 1000) })),
      },
    },
  };
}

/** A write tool's result: the usual envelope plus its `status`, and its receipt. */
function writeResult(outcome: WriteOutcome, receipt?: Awaited<ReturnType<typeof updateReceipt>>) {
  if (outcome.status === "unknown") {
    return { ok: false, status: "unknown", message: outcome.message };
  }
  return {
    ...(outcome.result ? buildEnvelope(outcome.result) : { ok: true }),
    status: outcome.status,
    ...(receipt ? { receipt } : {}),
    ...(outcome.status === "already_exists"
      ? {
          message:
            "An earlier attempt of this call already made this change; it was not made again.",
        }
      : {}),
  };
}

/** `structuredContent` for a write status, so the client can act on it without parsing text. */
function writeStatusContent(result: Record<string, unknown>) {
  const status = result && typeof result === "object" ? result.status : undefined;
  if (status === "preview") return { structuredContent: { status, prepared: result.prepared } };
  if (status !== "created" && status !== "already_exists" && status !== "unknown") return {};
  return {
    structuredContent: {
      status,
      ...(typeof result.message === "string" ? { message: result.message } : {}),
      ...(result.receipt ? { receipt: result.receipt } : {}),
    },
    ...(status === "unknown" ? { isError: true } : {}),
  };
}

class StdioMCPServer {
  private initialized = false;
  private rl: readline.Interface | null = null;

  constructor(
    private toolProvider: ToolProvider,
    private serverInfo: MCPServerInfo,
  ) {}

  start(): void {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false,
    });

    this.rl.on("line", (line) => this.handleLine(line));
    this.rl.on("close", () => this.stop());

    process.on("SIGINT", () => this.stop());
    process.on("SIGTERM", () => this.stop());
  }

  stop(): void {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
    process.exit(0);
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;

    try {
      const message = JSON.parse(trimmed);
      this.handleMessage(message);
    } catch {
      this.sendError(0, MCP_ERROR_CODES.PARSE_ERROR, "Parse error");
    }
  }

  private async handleMessage(message: any): Promise<void> {
    if ("id" in message && message.id !== null) {
      await this.handleRequest(message as JSONRPCRequest);
      return;
    }

    if ("method" in message) {
      await this.handleNotification(message as JSONRPCNotification);
    }
  }

  private async handleRequest(request: JSONRPCRequest): Promise<void> {
    const { id, method, params } = request;

    try {
      let result: any;

      switch (method) {
        case MCP_METHODS.INITIALIZE:
          result = this.handleInitialize(params);
          break;
        case MCP_METHODS.TOOLS_LIST:
          this.requireInitialized();
          result = this.handleToolsList();
          break;
        case MCP_METHODS.TOOLS_CALL:
          this.requireInitialized();
          result = await this.handleToolsCall(params);
          break;
        case MCP_METHODS.SHUTDOWN:
          result = this.handleShutdown();
          break;
        default:
          throw this.createError(MCP_ERROR_CODES.METHOD_NOT_FOUND, `Method not found: ${method}`);
      }

      this.sendResult(id, result);
    } catch (error: any) {
      if (error.code !== undefined) {
        this.sendError(id, error.code, error.message, error.data);
      } else {
        this.sendError(id, MCP_ERROR_CODES.INTERNAL_ERROR, error?.message || "Internal error");
      }
    }
  }

  private async handleNotification(notification: JSONRPCNotification): Promise<void> {
    const { method } = notification;

    if (method === MCP_METHODS.INITIALIZED) {
      this.initialized = true;
    }
  }

  private handleInitialize(_params: any): {
    protocolVersion: string;
    capabilities: MCPServerInfo["capabilities"];
    serverInfo: MCPServerInfo;
  } {
    if (this.initialized) {
      throw this.createError(MCP_ERROR_CODES.INVALID_REQUEST, "Already initialized");
    }

    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: this.serverInfo.capabilities,
      serverInfo: this.serverInfo,
    };
  }

  private handleToolsList(): { tools: MCPTool[] } {
    return { tools: this.toolProvider.getTools() };
  }

  private async handleToolsCall(params: any): Promise<any> {
    const { name, arguments: args } = params || {};
    if (!name) {
      throw this.createError(MCP_ERROR_CODES.INVALID_PARAMS, "Tool name is required");
    }

    try {
      const result = await this.toolProvider.executeTool(name, args || {}, readIdempotency(params));

      if (typeof result === "string") {
        return { content: [{ type: "text", text: result }] };
      }

      if (result && typeof result === "object") {
        if (result.content && Array.isArray(result.content)) {
          return result;
        }
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          ...writeStatusContent(result),
        };
      }

      return { content: [{ type: "text", text: String(result) }] };
    } catch (error: any) {
      if (error instanceof ClosureReview)
        return {
          isError: true,
          content: [{ type: "text", text: error.message }],
          structuredContent: {
            status: "blocked",
            dispatched: false,
            message: error.message,
            businessOutcome: {
              contract: "case-closure.v1",
              status: error.decision.status,
              unmetCriteria: error.decision.unmet,
            },
          },
        };
      return {
        content: [{ type: "text", text: `Error: ${error?.message || "Tool failed"}` }],
        isError: true,
      };
    }
  }

  private handleShutdown(): Record<string, never> {
    setImmediate(() => this.stop());
    return {};
  }

  private sendResult(id: JSONRPCId, result: any): void {
    const response: JSONRPCResponse = { jsonrpc: "2.0", id, result };
    this.sendMessage(response);
  }

  private sendError(id: JSONRPCId, code: number, message: string, data?: any): void {
    const response: JSONRPCResponse = {
      jsonrpc: "2.0",
      id,
      error: { code, message, data },
    };
    this.sendMessage(response);
  }

  private sendMessage(message: JSONRPCResponse | JSONRPCNotification): void {
    process.stdout.write(JSON.stringify(message) + "\n");
  }

  private requireInitialized(): void {
    if (!this.initialized) {
      throw this.createError(MCP_ERROR_CODES.SERVER_NOT_INITIALIZED, "Server not initialized");
    }
  }

  private createError(
    code: number,
    message: string,
    data?: any,
  ): { code: number; message: string; data?: any } {
    return { code, message, data };
  }
}

// ==================== Tool Definitions ====================

const CONNECTOR_PREFIX = "zendesk";

const baseUrl = process.env.ZENDESK_BASE_URL
  ? process.env.ZENDESK_BASE_URL
  : process.env.ZENDESK_SUBDOMAIN
    ? `https://${process.env.ZENDESK_SUBDOMAIN}.zendesk.com`
    : "";

const config: ZendeskConfig = {
  baseUrl,
  accessToken: process.env.ZENDESK_ACCESS_TOKEN,
  email: process.env.ZENDESK_EMAIL,
  apiToken: process.env.ZENDESK_API_TOKEN,
  clientId: process.env.ZENDESK_CLIENT_ID,
  clientSecret: process.env.ZENDESK_CLIENT_SECRET,
  refreshToken: process.env.ZENDESK_REFRESH_TOKEN,
};

const client = new ZendeskClient(config);

// ==================== Object manifest ====================
//
// `zendesk.describe_objects` lists the objects this connector reads and writes, their fields and
// status values, and which tools act on them with what risk. CoWork calls it itself, never shows
// it to the model, and it makes no API call. Users and organizations have no tools of their own;
// they are declared so tickets can point at them.

const OBJECT_MANIFEST_TOOL_META = { "cowork.objectManifest": true };

/** A ticket's agent page, when the account's https base URL is configured. */
function ticketUrlTemplate(): string | undefined {
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" ? `${url.origin}/agent/tickets/{id}` : undefined;
  } catch {
    return undefined;
  }
}

function objectManifest(): Record<string, any> {
  const urlTemplate = ticketUrlTemplate();
  const timestamps = [
    { name: "created_at", type: "datetime", label: "Created" },
    { name: "updated_at", type: "datetime", label: "Updated" },
  ];
  return {
    version: 1,
    connector: CONNECTOR_PREFIX,
    objects: [
      {
        type: "ticket",
        label: "Ticket",
        entityType: "ticket",
        keyField: "id",
        titleField: "subject",
        ...(urlTemplate ? { urlTemplate } : {}),
        fields: [
          { name: "id", type: "id", label: "Ticket ID" },
          { name: "subject", type: "string", label: "Subject" },
          { name: "description", type: "text", label: "Description", pii: true },
          {
            name: "status",
            type: "enum",
            label: "Status",
            enum: ["new", "open", "pending", "hold", "solved", "closed"],
          },
          {
            name: "priority",
            type: "enum",
            label: "Priority",
            enum: ["low", "normal", "high", "urgent"],
          },
          {
            name: "type",
            type: "enum",
            label: "Type",
            enum: ["problem", "incident", "question", "task"],
          },
          { name: "requester_id", type: "reference", label: "Requester" },
          { name: "assignee_id", type: "reference", label: "Assignee" },
          { name: "group_id", type: "reference", label: "Group" },
          { name: "organization_id", type: "reference", label: "Organization" },
          { name: "tags", type: "json", label: "Tags" },
          { name: "due_at", type: "datetime", label: "Due" },
          ...timestamps,
        ],
        statusField: {
          name: "status",
          values: ["new", "open", "pending", "hold", "solved", "closed"],
          closed: ["solved", "closed"],
        },
        relations: [
          { field: "requester_id", targetType: "user", edgeType: "reported_by" },
          { field: "assignee_id", targetType: "user", edgeType: "assigned_to" },
          { field: "organization_id", targetType: "organization", edgeType: "belongs_to" },
        ],
      },
      {
        type: "user",
        label: "User",
        entityType: "person",
        keyField: "id",
        titleField: "name",
        fields: [
          { name: "id", type: "id", label: "User ID" },
          { name: "name", type: "string", label: "Name", pii: true },
          { name: "email", type: "email", label: "Email", pii: true },
          { name: "phone", type: "phone", label: "Phone", pii: true },
          { name: "role", type: "enum", label: "Role", enum: ["end-user", "agent", "admin"] },
          { name: "organization_id", type: "reference", label: "Organization" },
          ...timestamps,
        ],
        relations: [{ field: "organization_id", targetType: "organization", edgeType: "works_at" }],
      },
      {
        type: "organization",
        label: "Organization",
        entityType: "organization",
        keyField: "id",
        titleField: "name",
        fields: [
          { name: "id", type: "id", label: "Organization ID" },
          { name: "name", type: "string", label: "Name" },
          { name: "domain_names", type: "json", label: "Domains" },
          { name: "tags", type: "json", label: "Tags" },
          ...timestamps,
        ],
      },
    ],
    tools: [
      {
        name: `${CONNECTOR_PREFIX}.search_tickets`,
        effect: "read",
        risk: "read",
        objects: ["ticket"],
        resultPath: "data.results",
      },
      {
        name: `${CONNECTOR_PREFIX}.get_ticket`,
        effect: "read",
        risk: "read",
        objects: ["ticket"],
        recordIdArg: "id",
        resultPath: "data.ticket",
      },
      {
        name: `${CONNECTOR_PREFIX}.create_ticket`,
        effect: "create",
        risk: "external_write",
        objects: ["ticket"],
      },
      {
        name: `${CONNECTOR_PREFIX}.update_ticket`,
        effect: "update",
        preview: true,
        receipt: true,
        risk: "external_write",
        objects: ["ticket"],
        recordIdArg: "id",
      },
    ],
  };
}

const tools: MCPTool[] = [
  {
    name: `${CONNECTOR_PREFIX}.health`,
    description: "Check connector health and authentication status",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: `${CONNECTOR_PREFIX}.search_tickets`,
    description:
      "Search Zendesk tickets only (not users, organizations or groups) with a query string. Any type: term is replaced with type:ticket.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (Zendesk search syntax)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.get_ticket`,
    description: "Fetch a ticket by ID",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Ticket ID" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.create_ticket`,
    description: "Create a new ticket",
    inputSchema: {
      type: "object",
      properties: {
        ticket: { type: "object", description: "Zendesk ticket payload (ticket object)" },
      },
      required: ["ticket"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.update_ticket`,
    _meta: { ...PREVIEW_TOOL_META, "cowork.requireWriteReceipt": true },
    description: "Update a ticket",
    inputSchema: {
      type: "object",
      properties: {
        idempotencyKey: {
          type: "string",
          description: "Stable update key when the host does not supply one",
        },
        id: { type: "string", description: "Ticket ID" },
        ticket: { type: "object", description: "Zendesk ticket payload (ticket object)" },
      },
      required: ["id", "ticket"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.describe_objects`,
    description:
      "Describe the business objects this connector holds, their fields and which tools read or write them. CoWork OS reads this itself.",
    _meta: OBJECT_MANIFEST_TOOL_META,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

function auditNumber(value: unknown): string {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return "";
  return /^[1-9]\d{0,31}$/.test(String(value)) ? String(value) : "";
}

// The audit belongs to this PUT. Searching the ticket for matching text could
// accept an earlier comment, or a public answer instead of a private note.
async function checkComment(id: string, expected: unknown, reference?: string) {
  if (
    !reference ||
    !auditNumber(reference) ||
    !expected ||
    typeof expected !== "object" ||
    Array.isArray(expected)
  )
    return "unavailable";
  const request = expected as Record<string, unknown>;
  if (typeof request.body !== "string" && typeof request.html_body !== "string")
    return "unavailable";
  const response = await client
    .getAudit(id, reference, AbortSignal.timeout(10_000))
    .catch(() => null);
  const audit = response?.data?.audit;
  if (!auditNumber(audit?.ticket_id) || !auditNumber(audit?.id)) return "unavailable";
  if (auditNumber(audit.ticket_id) !== id || auditNumber(audit.id) !== reference)
    return "contradicted";
  if (!Array.isArray(audit.events)) return "unavailable";
  const comments = audit.events.filter(
    (event: { type?: unknown } | null) => event?.type === "Comment",
  );
  if (
    comments.length !== 1 ||
    !auditNumber(comments[0].id) ||
    typeof comments[0].public !== "boolean"
  )
    return "unavailable";
  const comment = comments[0];
  for (const [key, value] of Object.entries(request)) {
    if (!["body", "html_body", "public", "author_id"].includes(key) || !Object.hasOwn(comment, key))
      return "unavailable";
    if (!isDeepStrictEqual(comment[key], value)) return "contradicted";
  }
  return "verified";
}

/** Only the independent GET can verify an update. Field values stay out of task evidence. */
async function updateReceipt(id: string, fields: Record<string, unknown>, reference?: string) {
  const keys = Object.keys(fields);
  const receipt = (status: "verified" | "contradicted" | "unavailable", claim: string) => ({
    status,
    summary: `Zendesk ticket ${id}: ${claim}`,
    checkedAt: Date.now(),
    evidence: [{ source: `zendesk:ticket:${id}`, claim }],
  });
  const readBack = async (signal: AbortSignal) => {
    const { data } = await client.getTicket(id, signal);
    return { identity: data?.ticket?.id, values: data?.ticket };
  };
  const observed = await readBack(AbortSignal.timeout(10_000)).catch(() => null);
  const identity = observed?.identity;
  if (!(typeof identity === "string" && identity.length) && !Number.isSafeInteger(identity)) {
    return receipt("unavailable", "Read-back did not identify the record.");
  }
  if (String(identity) !== id)
    return receipt("contradicted", "Read-back identified a different record.");
  const record = observed?.values;
  if (!record || typeof record !== "object" || Array.isArray(record))
    return receipt("unavailable", "Read-back omitted requested fields.");
  let missing = false;
  for (const key of keys) {
    if (key === "comment") {
      const status = await checkComment(id, fields[key], reference);
      if (status === "contradicted")
        return receipt(status, "The ticket audit disagrees with the requested comment.");
      if (status === "unavailable") missing = true;
      continue;
    }
    if (!Object.hasOwn(record, key)) {
      missing = true;
      continue;
    }
    const expected = fields[key];
    const actual = record[key];
    if (!isDeepStrictEqual(actual, expected)) {
      return receipt("contradicted", "Read-back differs from the requested fields.");
    }
  }
  if (missing) return receipt("unavailable", "Could not verify every requested field or comment.");
  if (Object.hasOwn(fields, "comment"))
    return receipt(
      "verified",
      "The ticket and update audit matched the requested changes, including the comment.",
    );
  return receipt(
    "verified",
    `Read-back matched ${keys.length} requested ${keys.length === 1 ? "field" : "fields"}.`,
  );
}

// Case closure contract v1. The source is an operator-managed, read-only record
// field. Never trust a model-supplied verdict, approval text or the proposed status.
const closureField = process.env.COWORK_CASE_CLOSURE_FIELD?.trim();
const closureMaxAgeMs = 15 * 60 * 1000;
const closureNotice =
  "Closure requires fresh customer confirmation, no recurrence and no outstanding work.";
const closureLabel = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

function closureRequested(object: string, fields: Record<string, unknown>) {
  if (!(object === "ticket")) return false;
  const entries = Object.entries(fields);
  if (
    closureField &&
    entries.some(
      ([key, value]) =>
        ["custom_fields", "fields"].includes(closureLabel(key)) &&
        (!Array.isArray(value) || value.some((entry) => String(entry?.id) === closureField)),
    )
  )
    throw new RejectedUpdateError("Closure evidence is read-only.");
  const closed = new Set([
    "solved",
    "closed",
    ...(process.env.COWORK_CASE_CLOSED_VALUES || "").split(",").map(closureLabel).filter(Boolean),
  ]);
  return entries.some(
    ([name, value]) =>
      closureLabel(name) === "custom_status_id" ||
      (closureLabel(name) === "status" && closed.has(closureLabel(value))),
  );
}

async function observeClosure(object: string, id: string) {
  const unavailable = {
    status: "unavailable",
    unmet: ["Fresh, record-bound customer evidence is unavailable."],
  } as const;
  if (!closureField || !/^[1-9]\d{0,31}$/.test(closureField)) return unavailable;
  try {
    const signal = AbortSignal.timeout(6000);
    const { data } = await client.getTicket(id, signal);
    const identity = data?.ticket?.id;
    if (!auditNumber(identity) || String(identity) !== id) return unavailable;
    const custom = data.ticket.custom_fields;
    if (!Array.isArray(custom)) return unavailable;
    const matches = custom.filter(
      (field: { id?: unknown }) => auditNumber(field?.id) === closureField,
    );
    if (matches.length !== 1) return unavailable;
    const raw = matches[0].value;
    const facts = typeof raw === "string" && raw.length <= 4096 ? JSON.parse(raw) : raw;
    if (
      !facts ||
      typeof facts !== "object" ||
      Array.isArray(facts) ||
      facts.recordId !== String(identity) ||
      typeof facts.reference !== "string" ||
      !facts.reference.trim() ||
      facts.reference.length > 256 ||
      !Number.isSafeInteger(facts.checkedAt) ||
      facts.checkedAt > Date.now() ||
      facts.checkedAt + closureMaxAgeMs <= Date.now() ||
      ![facts.confirmed, facts.contradicted, facts.pending].every(
        (flag) => typeof flag === "boolean",
      )
    )
      return unavailable;
    const unmet: string[] = [];
    if (!facts.confirmed) unmet.push("The customer has not confirmed the fix.");
    if (facts.contradicted) unmet.push("A later update contradicts recovery.");
    if (facts.pending) unmet.push("Related work remains open.");
    return {
      status: unmet.length ? ("contradicted" as const) : ("verified" as const),
      unmet,
      expiresAt: facts.checkedAt + closureMaxAgeMs,
      reference: createHash("sha256").update(facts.reference).digest("hex"),
    };
  } catch {
    return unavailable;
  }
}

class ClosureReview extends RejectedUpdateError {
  constructor(readonly decision: Awaited<ReturnType<typeof observeClosure>>) {
    super("Closure blocked before dispatch. " + decision.unmet.join(" "));
  }
}

async function requireClosure(object: string, id: string) {
  const decision = await observeClosure(object, id);
  if (decision.status !== "verified") throw new ClosureReview(decision);
}

// The technical check and business decision remain separately inspectable.
// The outer verdict must never certify a mismatch in either check.
async function closureReceipt(
  technical: Awaited<ReturnType<typeof updateReceipt>>,
  object: string,
  id: string,
) {
  const decision = await observeClosure(object, id);
  const summary =
    decision.status === "verified"
      ? "Customer confirmation is current, with no recurrence or outstanding work."
      : decision.unmet.join(" ");
  const status = technical.status === "verified" ? decision.status : technical.status;
  const claim = "Case closure. Record check " + technical.status + ". " + summary;
  return {
    ...technical,
    status,
    summary: claim,
    checkedAt: Date.now(),
    ...("expiresAt" in decision ? { expiresAt: decision.expiresAt } : {}),
    evidence: [
      ...technical.evidence,
      { source: `${CONNECTOR_PREFIX}:case-closure:${id}`, claim: summary },
    ],
    result: {
      kind: "record",
      summary: claim,
      resources: [],
      unmetCriteria: [...decision.unmet],
      data: {
        contract: "case-closure.v1",
        technicalStatus: technical.status,
        businessStatus: decision.status,
        ...("reference" in decision ? { referenceDigest: decision.reference } : {}),
      },
    },
  };
}
// End case closure contract.

type ToolHandler = (args: Record<string, any>, context: CallContext) => Promise<any>;

const handlers: Record<string, ToolHandler> = {
  [`${CONNECTOR_PREFIX}.health`]: async () => buildEnvelope(await client.health()),
  [`${CONNECTOR_PREFIX}.search_tickets`]: async (args) =>
    buildEnvelope(await client.searchTickets(args.query)),
  [`${CONNECTOR_PREFIX}.get_ticket`]: async (args) =>
    buildEnvelope(await client.getTicket(args.id)),
  [`${CONNECTOR_PREFIX}.create_ticket`]: async (args) => {
    if (closureRequested("ticket", args.ticket ?? {}))
      throw new RejectedUpdateError(
        "Create an open case first. Closure requires independent evidence.",
      );
    return;
    buildEnvelope(await client.createTicket({ ticket: args.ticket }));
  },
  [`${CONNECTOR_PREFIX}.update_ticket`]: async (args, context) => {
    const object = "ticket";
    const id = args.id;
    const fields = args.ticket;
    if (
      typeof id !== "string" ||
      !/^\d{1,32}$/.test(id) ||
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !Object.keys(fields).length ||
      Object.keys(fields).some((key) => !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) || key === "id")
    ) {
      throw new Error("Expected a valid Zendesk target and nonempty field map.");
    }
    const closing = closureRequested(object, fields);
    const keys = Object.keys(fields);
    if (context.preview) {
      const lines = keys.map((label) => ({ label, value: JSON.stringify(fields[label]) }));
      const limited =
        lines.length > 40 ||
        lines.some(({ label, value }) => label.length > 80 || value.length > 1000) ||
        lines.reduce((n, field) => n + field.label.length + field.value.length + 3, 0) > 5500;
      return previewResult(
        `Update Zendesk ${object} ${id} (${keys.length} ${keys.length === 1 ? "field" : "fields"})` +
          (closing ? " — " + closureNotice : "") +
          (limited ? " — partial preview. Review the full arguments before approving." : ""),
        lines,
      );
    }
    const binding = createHash("sha256")
      .update(
        JSON.stringify([config.baseUrl, object, id, keys.sort().map((key) => [key, fields[key]])]),
      )
      .digest("hex");
    const outcome = await runUpdate(idempotencyKeyFor(args, context), binding, async () => {
      if (closing) await requireClosure(object, id);
      const result = await client.updateTicket(id, { ticket: fields });
      const audit = result.data?.audit;
      const verificationRef =
        Object.hasOwn(fields, "comment") && auditNumber(audit?.ticket_id) === id
          ? auditNumber(audit?.id)
          : "";
      return { ...result, verificationRef };
    });
    // Duplicate receipts must reflect the current record, even if it has drifted.
    const technical =
      outcome.status === "unknown"
        ? undefined
        : await updateReceipt(id, fields, outcome.verificationRef);
    const receipt = closing && technical ? await closureReceipt(technical, object, id) : technical;
    return writeResult(outcome, receipt);
  },
  [`${CONNECTOR_PREFIX}.describe_objects`]: async () => {
    const manifest = objectManifest();
    return {
      content: [{ type: "text", text: JSON.stringify(manifest) }],
      structuredContent: manifest,
    };
  },
};

const toolProvider: ToolProvider = {
  getTools: () => tools,
  executeTool: async (name, args, context = {}) => {
    const handler = handlers[name];
    if (!handler) {
      throw new Error(`Unknown tool: ${name}`);
    }
    return handler(args, context);
  },
};

const serverInfo: MCPServerInfo = {
  name: "Zendesk Connector",
  version: "0.1.0",
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {
    tools: { listChanged: false },
  },
};

export function startZendeskMcpServer(): void {
  new StdioMCPServer(toolProvider, serverInfo).start();
}

/** Test hook: one `tools/call` request through the server. */
export async function callZendeskToolForTest(params: any): Promise<any> {
  return (new StdioMCPServer(toolProvider, serverInfo) as any).handleToolsCall(params);
}

/** Test hook: the tools `tools/list` returns. */
export function listZendeskToolsForTest(): MCPTool[] {
  return toolProvider.getTools();
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  startZendeskMcpServer();
}

function buildEnvelope(result: RequestResult): any {
  return {
    ok: true,
    data: result.data,
    meta: {
      durationMs: result.meta.durationMs,
      vendorRequestId: result.meta.vendorRequestId,
      baseUrl: result.meta.baseUrl,
    },
    warnings: [],
  };
}
