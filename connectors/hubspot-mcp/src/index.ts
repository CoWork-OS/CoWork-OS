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
  /** `cowork.preview: true` on a write tool: it can describe the write first. */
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

// ==================== HubSpot Client ====================

type HubSpotConfig = {
  baseUrl: string;
  accessToken?: string;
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
  nextCursor?: string;
};

class UnconfirmedUpdateError extends Error {}

class HubSpotClient {
  constructor(private config: HubSpotConfig) {}

  async health(): Promise<RequestResult> {
    return this.requestJson("GET", "account-info/v3/details");
  }

  async searchObjects(objectType: string, payload: Record<string, any>): Promise<RequestResult> {
    return this.requestJson(
      "POST",
      `crm/v3/objects/${encodeURIComponent(objectType)}/search`,
      payload,
    );
  }

  async getObject(
    objectType: string,
    objectId: string,
    properties?: string[],
    signal?: AbortSignal,
  ): Promise<RequestResult> {
    const params = new URLSearchParams();
    if (properties && properties.length > 0) {
      params.set("properties", properties.join(","));
    }
    const query = params.toString();
    return this.requestJson(
      "GET",
      `crm/v3/objects/${encodeURIComponent(objectType)}/${encodeURIComponent(objectId)}${query ? `?${query}` : ""}`,
      undefined,
      0,
      signal,
    );
  }

  async createObject(objectType: string, properties: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("POST", `crm/v3/objects/${encodeURIComponent(objectType)}`, {
      properties,
    });
  }

  async updateObject(
    objectType: string,
    objectId: string,
    properties: Record<string, any>,
  ): Promise<RequestResult> {
    return this.requestJson(
      "PATCH",
      `crm/v3/objects/${encodeURIComponent(objectType)}/${encodeURIComponent(objectId)}`,
      { properties },
    );
  }

  private getBaseUrl(): string {
    return this.config.baseUrl.replace(/\/$/, "");
  }

  private getAuthHeader(): string {
    if (!this.config.accessToken) {
      throw new Error("HUBSPOT_ACCESS_TOKEN is required");
    }
    return `Bearer ${this.config.accessToken}`;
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
        Authorization: await this.ensureAuthHeader(),
        "Content-Type": "application/json",
        "User-Agent": "CoWork-HubSpot-Connector/0.1.0",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    const durationMs = Date.now() - start;
    const vendorRequestId = res.headers.get("x-hubspot-request-id") || undefined;

    if (res.status === 401 && this.canRefresh() && refreshAttempt < 1) {
      await this.refreshAccessToken();
      return this.requestJson(method, path, body, refreshAttempt + 1, signal);
    }

    // A queued request can still run later, even if a GET already shows the requested values.
    if (method === "PATCH" && res.status === 202) {
      throw new UnconfirmedUpdateError("Update queued without final confirmation.");
    }
    if (!res.ok) {
      if (method === "PATCH" && (res.status === 408 || res.status >= 500)) {
        throw new UnconfirmedUpdateError("Update response was inconclusive.");
      }
      const message = await res.text();
      if (method === "PATCH") throw new RejectedUpdateError(message || "Update rejected.");
      throw new Error(message || `HubSpot API error (${res.status})`);
    }

    let data: any = null;
    if (res.status !== 204) {
      try {
        data = await res.json();
      } catch (error) {
        if (method === "PATCH") throw new UnconfirmedUpdateError("Unreadable update response.");
        throw error;
      }
    }

    const nextCursor = data?.paging?.next?.after;

    return {
      data,
      meta: {
        durationMs,
        vendorRequestId,
        baseUrl: this.config.baseUrl,
      },
      nextCursor,
    };
  }

  private canRefresh(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret && this.config.refreshToken);
  }

  private async ensureAuthHeader(): Promise<string> {
    if (this.config.accessToken) {
      return `Bearer ${this.config.accessToken}`;
    }
    if (!this.canRefresh()) {
      throw new Error("HUBSPOT_ACCESS_TOKEN is required");
    }
    await this.refreshAccessToken();
    if (!this.config.accessToken) {
      throw new Error("Failed to refresh HubSpot access token");
    }
    return `Bearer ${this.config.accessToken}`;
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.canRefresh()) {
      throw new Error("Missing HubSpot refresh credentials");
    }

    const params = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.config.clientId as string,
      client_secret: this.config.clientSecret as string,
      refresh_token: this.config.refreshToken as string,
    });

    const res = await fetch("https://api.hubapi.com/oauth/v1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`HubSpot OAuth refresh failed: ${text}`);
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error("HubSpot OAuth refresh returned no access_token");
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
// The create ledger lives in this connector process for 24 hours. It covers a retry after CoWork lost
// the response; it does not survive a connector restart.

const IDEMPOTENCY_META_KEY = "cowork.idempotencyKey";
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 1000;
const PREVIEW_META_KEY = "cowork.preview";

type CallContext = { idempotencyKey?: string; preview?: boolean };
type WriteStatus = "created" | "already_exists" | "unknown";
type WriteOutcome = { status: WriteStatus; result?: any; message?: string };

/** The idempotency key CoWork sent with this call, when well formed, and the preview flag. */
function readIdempotency(params: any): CallContext {
  const key = params?._meta?.[IDEMPOTENCY_META_KEY];
  return {
    ...(typeof key === "string" && IDEMPOTENCY_KEY_PATTERN.test(key)
      ? { idempotencyKey: key }
      : {}),
    ...(params?._meta?.[PREVIEW_META_KEY] === true ? { preview: true } : {}),
  };
}

/** A key the caller passed as a tool argument wins over the one in `_meta`. */
function idempotencyKeyFor(args: Record<string, any>, context: CallContext): string | undefined {
  const explicit = typeof args.idempotencyKey === "string" ? args.idempotencyKey.trim() : "";
  return explicit ? explicit.slice(0, 256) : context.idempotencyKey;
}

/** The request never got an answer from the API, so its effect is unknown. */
function isNoResponseError(error: any): boolean {
  const code = String(error?.cause?.code ?? error?.code ?? "");
  // These fail before the API sees the request: nothing can have changed.
  if (/^(ENOTFOUND|ECONNREFUSED|EAI_AGAIN|CERT_|ERR_TLS|UNABLE_TO)/.test(code)) return false;
  return (
    error?.name === "AbortError" ||
    error?.name === "TimeoutError" ||
    /fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|other side closed/i.test(
      `${error?.message ?? ""} ${code}`,
    )
  );
}

class IdempotencyLedger {
  private entries = new Map<
    string,
    { state: "pending" | "done" | "unknown"; result?: any; at: number }
  >();

  /**
   * Run `write` at most once per key. `findExisting` is consulted only after an earlier attempt
   * with this key ended without a response, to find what that attempt may have created.
   */
  async run(
    key: string | undefined,
    write: () => Promise<any>,
    findExisting?: () => Promise<any | undefined>,
  ): Promise<WriteOutcome> {
    this.prune();
    const entry = key ? this.entries.get(key) : undefined;
    if (entry?.state === "done") return { status: "already_exists", result: entry.result };
    if (entry?.state === "pending") {
      return { status: "unknown", message: "An earlier attempt of this call is still running." };
    }
    if (key && entry?.state === "unknown" && findExisting) {
      const existing = await findExisting();
      if (existing !== undefined) {
        this.entries.set(key, { state: "done", result: existing, at: Date.now() });
        return { status: "already_exists", result: existing };
      }
    }
    if (key) this.entries.set(key, { state: "pending", at: Date.now() });
    try {
      const result = await write();
      if (key) this.entries.set(key, { state: "done", result, at: Date.now() });
      return { status: "created", result };
    } catch (error: any) {
      if (isNoResponseError(error)) {
        if (key) this.entries.set(key, { state: "unknown", at: Date.now() });
        return {
          status: "unknown",
          message: `No response from the API (${error?.message || "request failed"}). The change may or may not exist; check before retrying.`,
        };
      }
      if (key) this.entries.delete(key);
      throw error;
    }
  }

  private prune(): void {
    const cutoff = Date.now() - IDEMPOTENCY_TTL_MS;
    for (const [key, entry] of this.entries) {
      if (entry.at < cutoff) this.entries.delete(key);
    }
    for (const key of this.entries.keys()) {
      if (this.entries.size <= IDEMPOTENCY_MAX_ENTRIES) break;
      this.entries.delete(key);
    }
  }
}

const ledger = new IdempotencyLedger();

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

// ==================== Preview and receipts ====================
//
// A write tool that lists `_meta: { "cowork.preview": true }` describes its write when called
// with `_meta["cowork.preview"]: true` and changes nothing: `status: "preview"` and `prepared`
// (kind, summary, references, payload.fields as label/value pairs). CoWork shows that in the
// approval. After a real write the result carries a `receipt`: what the API returned and, when
// the record could be read back, what was found. CoWork records it as evidence.

const PREVIEW_TOOL_META = { [PREVIEW_META_KEY]: true };

type PreviewField = { label: string; value: string };

/** The answer to a preview call: what the write would do. Nothing is changed. */
function previewResult(summary: string, fields: PreviewField[], references: string[] = []): any {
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

/** One preview line per argument, for fields a connector does not name itself. */
function fieldsOf(values: Record<string, any> | undefined, skip: string[] = []): PreviewField[] {
  return Object.entries(values ?? {})
    .filter(([key]) => !skip.includes(key))
    .map(([key, value]) => ({
      label: key,
      value: typeof value === "string" ? value : JSON.stringify(value),
    }));
}

/** A write's receipt: verified when the record could be read back. */
async function receiptFor(
  summary: string,
  source: string,
  readBack: () => Promise<string | undefined>,
): Promise<any> {
  const checkedAt = Date.now();
  try {
    const found = await readBack();
    if (found) {
      return { status: "verified", summary, checkedAt, evidence: [{ source, claim: found }] };
    }
  } catch {
    // The write happened; only reading it back failed.
  }
  return {
    status: "unavailable",
    summary: `${summary}; it could not be read back`,
    checkedAt,
    evidence: [{ source, claim: "The API reported the write." }],
  };
}

/** A write tool's result: the usual envelope plus its `status`, and its receipt. */
function writeResult(outcome: WriteOutcome, envelope: (result: any) => any, receipt?: any): any {
  if (outcome.status === "unknown") {
    return { ok: false, status: "unknown", message: outcome.message };
  }
  return {
    ...envelope(outcome.result),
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
function writeStatusContent(result: any): Record<string, any> {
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

const CONNECTOR_PREFIX = "hubspot";
const DEFAULT_BASE_URL = "https://api.hubapi.com";

// ==================== Object manifest ====================
//
// `hubspot.describe_objects` lists the CRM objects this connector reads and writes, their fields
// and status values, and which tools act on them with what risk. CoWork calls it itself, never
// shows it to the model, and it makes no API call. Object types are the `objectType` values the
// tools take; a record's fields sit under `properties`. Stage ids are HubSpot's defaults (the
// default sales pipeline for deals, the default support pipeline for tickets).

const OBJECT_MANIFEST_TOOL_META = { "cowork.objectManifest": true };

const LIFECYCLE_STAGES = [
  "subscriber",
  "lead",
  "marketingqualifiedlead",
  "salesqualifiedlead",
  "opportunity",
  "customer",
  "evangelist",
  "other",
];

const DEAL_STAGES = [
  "appointmentscheduled",
  "qualifiedtobuy",
  "presentationscheduled",
  "decisionmakerboughtin",
  "contractsent",
  "closedwon",
  "closedlost",
];

const TICKET_STAGES = ["1", "2", "3", "4"];

const RECORD_FIELDS = {
  id: { name: "hs_object_id", type: "id", label: "Record ID" },
  owner: { name: "hubspot_owner_id", type: "reference", label: "Owner" },
  created: { name: "createdate", type: "datetime", label: "Created" },
  modified: { name: "hs_lastmodifieddate", type: "datetime", label: "Last modified" },
};

const OBJECT_MANIFEST = {
  version: 1,
  connector: CONNECTOR_PREFIX,
  objects: [
    {
      type: "contacts",
      label: "Contact",
      entityType: "person",
      keyField: "id",
      titleField: "email",
      fieldsPath: "properties",
      fields: [
        RECORD_FIELDS.id,
        { name: "email", type: "email", label: "Email", pii: true },
        { name: "firstname", type: "string", label: "First name", pii: true },
        { name: "lastname", type: "string", label: "Last name", pii: true },
        { name: "phone", type: "phone", label: "Phone", pii: true },
        { name: "mobilephone", type: "phone", label: "Mobile phone", pii: true },
        { name: "jobtitle", type: "string", label: "Job title" },
        { name: "company", type: "string", label: "Company name" },
        { name: "associatedcompanyid", type: "reference", label: "Primary company" },
        { name: "lifecyclestage", type: "enum", label: "Lifecycle stage", enum: LIFECYCLE_STAGES },
        RECORD_FIELDS.owner,
        RECORD_FIELDS.created,
        { name: "lastmodifieddate", type: "datetime", label: "Last modified" },
      ],
      relations: [{ field: "associatedcompanyid", targetType: "companies", edgeType: "works_at" }],
    },
    {
      type: "companies",
      label: "Company",
      entityType: "organization",
      keyField: "id",
      titleField: "name",
      fieldsPath: "properties",
      fields: [
        RECORD_FIELDS.id,
        { name: "name", type: "string", label: "Name" },
        { name: "domain", type: "string", label: "Domain" },
        { name: "industry", type: "string", label: "Industry" },
        { name: "phone", type: "phone", label: "Phone", pii: true },
        { name: "city", type: "string", label: "City" },
        { name: "country", type: "string", label: "Country" },
        { name: "numberofemployees", type: "number", label: "Employees" },
        { name: "annualrevenue", type: "currency", label: "Annual revenue" },
        { name: "lifecyclestage", type: "enum", label: "Lifecycle stage", enum: LIFECYCLE_STAGES },
        RECORD_FIELDS.owner,
        RECORD_FIELDS.created,
        RECORD_FIELDS.modified,
      ],
    },
    {
      type: "deals",
      label: "Deal",
      entityType: "deal",
      keyField: "id",
      titleField: "dealname",
      fieldsPath: "properties",
      fields: [
        RECORD_FIELDS.id,
        { name: "dealname", type: "string", label: "Deal name" },
        { name: "amount", type: "currency", label: "Amount" },
        { name: "dealstage", type: "enum", label: "Deal stage", enum: DEAL_STAGES },
        { name: "pipeline", type: "string", label: "Pipeline" },
        { name: "closedate", type: "date", label: "Close date" },
        {
          name: "dealtype",
          type: "enum",
          label: "Deal type",
          enum: ["newbusiness", "existingbusiness"],
        },
        RECORD_FIELDS.owner,
        RECORD_FIELDS.created,
        RECORD_FIELDS.modified,
      ],
      statusField: { name: "dealstage", values: DEAL_STAGES, closed: ["closedwon", "closedlost"] },
    },
    {
      type: "tickets",
      label: "Ticket",
      entityType: "ticket",
      keyField: "id",
      titleField: "subject",
      fieldsPath: "properties",
      fields: [
        RECORD_FIELDS.id,
        { name: "subject", type: "string", label: "Subject" },
        { name: "content", type: "text", label: "Description", pii: true },
        { name: "hs_pipeline", type: "string", label: "Pipeline" },
        {
          name: "hs_pipeline_stage",
          type: "enum",
          label: "Status (1 new, 2 waiting on contact, 3 waiting on us, 4 closed)",
          enum: TICKET_STAGES,
        },
        {
          name: "hs_ticket_priority",
          type: "enum",
          label: "Priority",
          enum: ["LOW", "MEDIUM", "HIGH", "URGENT"],
        },
        { name: "hs_ticket_category", type: "string", label: "Category" },
        RECORD_FIELDS.owner,
        RECORD_FIELDS.created,
        RECORD_FIELDS.modified,
      ],
      statusField: { name: "hs_pipeline_stage", values: TICKET_STAGES, closed: ["4"] },
    },
  ],
  tools: [
    {
      name: `${CONNECTOR_PREFIX}.search_objects`,
      effect: "read",
      risk: "read",
      objectArg: "objectType",
      resultPath: "data.results",
    },
    {
      name: `${CONNECTOR_PREFIX}.get_object`,
      effect: "read",
      risk: "read",
      objectArg: "objectType",
      recordIdArg: "id",
      resultPath: "data",
    },
    {
      name: `${CONNECTOR_PREFIX}.create_object`,
      effect: "create",
      risk: "external_write",
      objectArg: "objectType",
      preview: true,
      receipt: true,
    },
    {
      name: `${CONNECTOR_PREFIX}.update_object`,
      effect: "update",
      preview: true,
      receipt: true,
      risk: "external_write",
      objectArg: "objectType",
      recordIdArg: "id",
    },
  ],
};

const tools: MCPTool[] = [
  {
    name: `${CONNECTOR_PREFIX}.health`,
    description: "Check connector health and authentication status",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: `${CONNECTOR_PREFIX}.search_objects`,
    description: "Search CRM objects with HubSpot search API",
    inputSchema: {
      type: "object",
      properties: {
        objectType: {
          type: "string",
          description: "Object type (e.g., contacts, companies, deals)",
        },
        filterGroups: {
          type: "array",
          description: "HubSpot filterGroups array",
          items: { type: "object" },
        },
        properties: {
          type: "array",
          description: "Properties to return",
          items: { type: "string" },
        },
        limit: { type: "number", description: "Max results" },
        after: { type: "string", description: "Paging cursor" },
      },
      required: ["objectType"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.get_object`,
    description: "Fetch a CRM object by ID",
    inputSchema: {
      type: "object",
      properties: {
        objectType: {
          type: "string",
          description: "Object type (e.g., contacts, companies, deals)",
        },
        id: { type: "string", description: "Object ID" },
        properties: {
          type: "array",
          description: "Properties to return",
          items: { type: "string" },
        },
      },
      required: ["objectType", "id"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.create_object`,
    _meta: PREVIEW_TOOL_META,
    description: "Create a CRM object",
    inputSchema: {
      type: "object",
      properties: {
        objectType: {
          type: "string",
          description: "Object type (e.g., contacts, companies, deals)",
        },
        properties: { type: "object", description: "Properties for creation" },
      },
      required: ["objectType", "properties"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.update_object`,
    _meta: { ...PREVIEW_TOOL_META, "cowork.requireWriteReceipt": true },
    description: "Update a CRM object",
    inputSchema: {
      type: "object",
      properties: {
        idempotencyKey: {
          type: "string",
          description: "Stable update key when the host does not supply one",
        },
        objectType: {
          type: "string",
          description: "Object type (e.g., contacts, companies, deals)",
        },
        id: { type: "string", description: "Object ID" },
        properties: { type: "object", description: "Properties for update" },
      },
      required: ["objectType", "id", "properties"],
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

const config: HubSpotConfig = {
  baseUrl: process.env.HUBSPOT_BASE_URL || DEFAULT_BASE_URL,
  accessToken: process.env.HUBSPOT_ACCESS_TOKEN,
  clientId: process.env.HUBSPOT_CLIENT_ID,
  clientSecret: process.env.HUBSPOT_CLIENT_SECRET,
  refreshToken: process.env.HUBSPOT_REFRESH_TOKEN,
};

const client = new HubSpotClient(config);

/** Only the independent GET can verify an update. Field values stay out of task evidence. */
async function updateReceipt(object: string, id: string, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  const receipt = (status: "verified" | "contradicted" | "unavailable", claim: string) => ({
    status,
    summary: `HubSpot ${object} ${id}: ${claim}`,
    checkedAt: Date.now(),
    evidence: [{ source: `hubspot:${object}:${id}`, claim }],
  });
  const readBack = async (signal: AbortSignal) => {
    const { data } = await client.getObject(object, id, keys, signal);
    return { identity: data?.id, values: data?.properties };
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
    if (!Object.hasOwn(record, key)) {
      missing = true;
      continue;
    }
    const expected = fields[key];
    const actual = record[key];
    // These APIs commonly expose numeric and boolean property values as strings.
    if (
      (typeof expected === "boolean" || typeof expected === "number") &&
      actual === String(expected)
    )
      continue;
    if (!isDeepStrictEqual(actual, expected)) {
      return receipt("contradicted", "Read-back differs from the requested fields.");
    }
  }
  if (missing) return receipt("unavailable", "Read-back omitted requested fields.");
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
  if (!["tickets", "ticket", "0-5"].includes(closureLabel(object))) return false;
  const entries = Object.entries(fields);
  if (closureField && entries.some(([key]) => closureLabel(key) === closureLabel(closureField)))
    throw new RejectedUpdateError("Closure evidence is read-only.");
  const closed = new Set([
    "4",
    "closed",
    "resolved",
    ...(process.env.COWORK_CASE_CLOSED_VALUES || "").split(",").map(closureLabel).filter(Boolean),
  ]);
  return entries.some(
    ([name, value]) =>
      closureLabel(name) === "hs_pipeline_stage" && closed.has(closureLabel(value)),
  );
}

async function observeClosure(object: string, id: string) {
  const unavailable = {
    status: "unavailable",
    unmet: ["Fresh, record-bound customer evidence is unavailable."],
  } as const;
  if (!closureField || !/^[a-zA-Z_][a-zA-Z0-9_-]{0,254}$/.test(closureField)) return unavailable;
  try {
    const signal = AbortSignal.timeout(6000);
    const { data } = await client.getObject(object, id, [closureField], signal);
    const identity = data?.id;
    if (typeof identity !== "string" || identity !== id) return unavailable;
    const raw = data.properties?.[closureField];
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
  [`${CONNECTOR_PREFIX}.search_objects`]: async (args) => {
    const payload: Record<string, any> = {};
    if (args.filterGroups) payload.filterGroups = args.filterGroups;
    if (args.properties) payload.properties = args.properties;
    if (args.limit) payload.limit = args.limit;
    if (args.after) payload.after = args.after;
    const result = await client.searchObjects(args.objectType, payload);
    return buildEnvelope(result);
  },
  [`${CONNECTOR_PREFIX}.get_object`]: async (args) => {
    const result = await client.getObject(args.objectType, args.id, args.properties);
    return buildEnvelope(result);
  },
  [`${CONNECTOR_PREFIX}.create_object`]: async (args, context) => {
    if (closureRequested(args.objectType, args.properties ?? {}))
      throw new RejectedUpdateError(
        "Create an open case first. Closure requires independent evidence.",
      );
    if (context.preview) {
      return previewResult(`Create a ${args.objectType} object in HubSpot`, [
        { label: "Object type", value: String(args.objectType ?? "") },
        ...fieldsOf(args.properties),
      ]);
    }
    const outcome = await ledger
      .run(idempotencyKeyFor(args, context), async () => {
        try {
          return await client.createObject(args.objectType, args.properties || {});
        } catch (error: any) {
          // HubSpot refuses a second contact with the same email and names the existing one.
          const existingId = /already exists\. Existing ID: (\d+)/i.exec(
            String(error?.message),
          )?.[1];
          if (!existingId) throw error;
          throw Object.assign(new Error("already exists"), { existing: { id: existingId } });
        }
      })
      .catch((error: any) => {
        if (!error?.existing) throw error;
        return {
          status: "already_exists" as const,
          result: { data: error.existing, meta: { durationMs: 0, baseUrl: undefined } },
        };
      });
    const createdId = outcome.status === "created" ? outcome.result?.data?.id : undefined;
    const receipt = createdId
      ? await receiptFor(
          `Created HubSpot ${args.objectType} ${createdId}`,
          `hubspot:${args.objectType}:${createdId}`,
          async () => {
            const read = await client.getObject(String(args.objectType), String(createdId));
            return read.data?.id ? `${args.objectType} ${read.data.id} exists` : undefined;
          },
        )
      : undefined;
    return writeResult(outcome, (result) => buildEnvelope(result), receipt);
  },
  [`${CONNECTOR_PREFIX}.update_object`]: async (args, context) => {
    const object = args.objectType;
    const id = args.id;
    const fields = args.properties;
    if (
      typeof object !== "string" ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,254}$/.test(object) ||
      typeof id !== "string" ||
      !/^[A-Za-z0-9_-]{1,255}$/.test(id) ||
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !Object.keys(fields).length ||
      Object.keys(fields).some(
        (key) => !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) || key === "hs_object_id",
      )
    ) {
      throw new Error("Expected a valid HubSpot target and nonempty field map.");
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
        `Update HubSpot ${object} ${id} (${keys.length} ${keys.length === 1 ? "field" : "fields"})` +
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
      return client.updateObject(object, id, fields);
    });
    // Duplicate receipts must reflect the current record, even if it has drifted.
    const technical =
      outcome.status === "unknown" ? undefined : await updateReceipt(object, id, fields);
    const receipt = closing && technical ? await closureReceipt(technical, object, id) : technical;
    return writeResult(
      outcome,
      (result) => (result ? buildEnvelope(result) : { ok: true }),
      receipt,
    );
  },
  [`${CONNECTOR_PREFIX}.describe_objects`]: async () => ({
    content: [{ type: "text", text: JSON.stringify(OBJECT_MANIFEST) }],
    structuredContent: OBJECT_MANIFEST,
  }),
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
  name: "HubSpot Connector",
  version: "0.1.0",
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {
    tools: { listChanged: false },
  },
};

export function startHubSpotMcpServer(): void {
  new StdioMCPServer(toolProvider, serverInfo).start();
}

/** Test hook: one `tools/call` request through the server, `_meta` included. */
export async function callHubSpotToolForTest(params: any): Promise<any> {
  return (new StdioMCPServer(toolProvider, serverInfo) as any).handleToolsCall(params);
}

/** Test hook: the tools `tools/list` returns. */
export function listHubSpotToolsForTest(): MCPTool[] {
  return toolProvider.getTools();
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  startHubSpotMcpServer();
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
    nextCursor: result.nextCursor,
    warnings: [],
  };
}
