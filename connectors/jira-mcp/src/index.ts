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

// ==================== Jira Client ====================

type JiraConfig = {
  baseUrl?: string;
  apiVersion: string;
  accessToken?: string;
  email?: string;
  apiToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
};

type RateLimitInfo = {
  limit: number;
  remaining: number;
  resetAt?: string;
};

type RequestMeta = {
  durationMs: number;
  rateLimit?: RateLimitInfo;
  vendorRequestId?: string;
  apiVersion: string;
  baseUrl?: string;
};

type RequestResult = {
  data: any;
  meta: RequestMeta;
  nextCursor?: string;
};

class UnconfirmedUpdateError extends Error {}

class JiraClient {
  private config: JiraConfig;

  constructor(config: JiraConfig) {
    this.config = config;
  }

  async health(): Promise<RequestResult> {
    return this.requestJson("GET", "myself");
  }

  async listProjects(startAt?: number, maxResults?: number): Promise<RequestResult> {
    const params = new URLSearchParams();
    if (startAt !== undefined) params.set("startAt", String(startAt));
    if (maxResults !== undefined) params.set("maxResults", String(maxResults));
    const query = params.toString();
    return this.requestJson("GET", `project/search${query ? `?${query}` : ""}`);
  }

  async getIssue(
    issueIdOrKey: string,
    fields?: string[],
    signal?: AbortSignal,
  ): Promise<RequestResult> {
    const params = new URLSearchParams();
    if (fields && fields.length > 0) params.set("fields", fields.join(","));
    const query = params.toString();
    return this.requestJson(
      "GET",
      `issue/${encodeURIComponent(issueIdOrKey)}${query ? `?${query}` : ""}`,
      undefined,
      0,
      signal,
    );
  }

  async searchIssues(
    jql: string,
    cursor?: string,
    maxResults?: number,
    fields?: string[],
  ): Promise<RequestResult> {
    const payload: Record<string, any> = { jql };
    if (maxResults !== undefined) payload.maxResults = maxResults;
    if (fields && fields.length > 0) payload.fields = fields;
    if (this.isCloud()) {
      // Jira Cloud removed "search". Its replacement returns only issue ids unless asked for more.
      payload.fields ??= ["*navigable"];
      if (cursor) payload.nextPageToken = cursor;
      return this.requestJson("POST", "search/jql", payload);
    }
    const startAt = parseCursor(cursor);
    if (startAt !== undefined) payload.startAt = startAt;
    return this.requestJson("POST", "search", payload);
  }

  /** Self-hosted Jira has no version 3 API and still searches with "search". */
  private isCloud(): boolean {
    return (
      this.config.apiVersion === "3" ||
      /^https:\/\/([^/]+\.atlassian\.net|api\.atlassian\.com)(\/|$)/i.test(
        this.config.baseUrl ?? "",
      )
    );
  }

  async createIssue(payload: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("POST", "issue", payload);
  }

  async updateIssue(issueIdOrKey: string, payload: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("PUT", `issue/${encodeURIComponent(issueIdOrKey)}`, payload);
  }

  private getBaseUrl(): string {
    if (!this.config.baseUrl) {
      throw new Error("JIRA_BASE_URL is required");
    }
    return `${this.config.baseUrl.replace(/\/$/, "")}/rest/api/${this.config.apiVersion}`;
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
        "Missing Jira credentials (provide JIRA_ACCESS_TOKEN or JIRA_EMAIL + JIRA_API_TOKEN)",
      );
    }
    await this.refreshAccessToken();
    if (!this.config.accessToken) {
      throw new Error("Failed to refresh Jira access token");
    }
    return this.config.accessToken;
  }

  private async getAuthHeader(): Promise<string> {
    if (this.config.accessToken || this.canRefresh()) {
      const token = await this.ensureAccessToken();
      return `Bearer ${token}`;
    }
    if (this.config.email && this.config.apiToken) {
      const basic = Buffer.from(`${this.config.email}:${this.config.apiToken}`).toString("base64");
      return `Basic ${basic}`;
    }
    throw new Error(
      "Missing Jira credentials (provide JIRA_ACCESS_TOKEN or JIRA_EMAIL + JIRA_API_TOKEN)",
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
        "User-Agent": "CoWork-Jira-Connector/0.1.0",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    const durationMs = Date.now() - start;
    const rateLimit = parseRateLimit(res.headers);
    const vendorRequestId =
      res.headers.get("x-arequestid") || res.headers.get("x-request-id") || undefined;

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
      const message = await this.extractErrorMessage(res);
      if (method === "PUT") throw new RejectedUpdateError(message || "Update rejected.");
      throw new Error(message);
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

    const nextCursor = deriveNextCursor(data);

    return {
      data,
      meta: {
        durationMs,
        rateLimit,
        vendorRequestId,
        apiVersion: this.config.apiVersion,
        baseUrl: this.config.baseUrl,
      },
      nextCursor,
    };
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.canRefresh()) {
      throw new Error("Missing Jira refresh credentials");
    }

    const res = await fetch("https://auth.atlassian.com/oauth/token", {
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
      throw new Error(`Jira OAuth refresh failed: ${text}`);
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error("Jira OAuth refresh returned no access_token");
    }

    this.config.accessToken = data.access_token;
  }

  private async extractErrorMessage(res: Response): Promise<string> {
    const text = await res.text();
    if (!text) {
      return `Jira API error (status ${res.status})`;
    }

    try {
      const parsed = JSON.parse(text);
      if (
        parsed.errorMessages &&
        Array.isArray(parsed.errorMessages) &&
        parsed.errorMessages.length > 0
      ) {
        return parsed.errorMessages.join("; ");
      }
      if (parsed.errors && typeof parsed.errors === "object") {
        const messages = Object.entries(parsed.errors).map(([field, msg]) => `${field}: ${msg}`);
        return messages.join("; ");
      }
      if (parsed.message) {
        return parsed.message;
      }
      return JSON.stringify(parsed);
    } catch {
      return text;
    }
  }
}

function parseRateLimit(headers: Headers): RateLimitInfo | undefined {
  const limit = numberHeader(headers.get("x-ratelimit-limit"));
  const remaining = numberHeader(headers.get("x-ratelimit-remaining"));
  const reset = headers.get("x-ratelimit-reset");
  if (limit === undefined || remaining === undefined) {
    return undefined;
  }
  return {
    limit,
    remaining,
    resetAt: reset || undefined,
  };
}

function numberHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function deriveNextCursor(data: any): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  if (typeof data.nextPageToken === "string" && data.isLast !== true) return data.nextPageToken;
  if (
    typeof data.startAt === "number" &&
    typeof data.maxResults === "number" &&
    typeof data.total === "number"
  ) {
    const next = data.startAt + data.maxResults;
    if (next < data.total) {
      return String(next);
    }
  }
  return undefined;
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
    } catch (error) {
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

const CONNECTOR_PREFIX = "jira";
const DEFAULT_API_VERSION = "3";

// ==================== Object manifest ====================
//
// `jira.describe_objects` lists the objects this connector reads and writes, their fields and
// status values, and which tools act on them with what risk. CoWork calls it itself, never shows
// it to the model, and it makes no API call. An issue's fields sit under `fields`; nested values
// are named by path (`status.name`). Statuses differ per workflow, so the status field is the
// workflow-independent status category.

const OBJECT_MANIFEST_TOOL_META = { "cowork.objectManifest": true };

/** An issue's page, when the site's https base URL is configured (not the OAuth API gateway). */
function issueUrlTemplate(): string | undefined {
  try {
    const url = new URL(config.baseUrl ?? "");
    if (url.protocol !== "https:" || url.hostname === "api.atlassian.com") return undefined;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}/browse/{id}`;
  } catch {
    return undefined;
  }
}

function objectManifest(): Record<string, any> {
  const urlTemplate = issueUrlTemplate();
  return {
    version: 1,
    connector: CONNECTOR_PREFIX,
    objects: [
      {
        type: "issue",
        label: "Issue",
        entityType: "issue",
        keyField: "key",
        titleField: "summary",
        fieldsPath: "fields",
        ...(urlTemplate ? { urlTemplate } : {}),
        fields: [
          { name: "summary", type: "string", label: "Summary" },
          { name: "description", type: "text", label: "Description", pii: true },
          { name: "status.name", type: "string", label: "Status" },
          // The category key is the same in every workflow and language; its name is not.
          {
            name: "status.statusCategory.key",
            type: "enum",
            label: "Status category",
            enum: ["new", "indeterminate", "done"],
          },
          {
            name: "priority.name",
            type: "enum",
            label: "Priority",
            enum: ["Highest", "High", "Medium", "Low", "Lowest"],
          },
          { name: "issuetype.name", type: "string", label: "Issue type" },
          { name: "labels", type: "json", label: "Labels" },
          { name: "assignee.accountId", type: "reference", label: "Assignee" },
          { name: "reporter.accountId", type: "reference", label: "Reporter" },
          { name: "parent.key", type: "reference", label: "Parent issue" },
          { name: "project.key", type: "reference", label: "Project" },
          { name: "duedate", type: "date", label: "Due date" },
          { name: "created", type: "datetime", label: "Created" },
          { name: "updated", type: "datetime", label: "Updated" },
          { name: "resolutiondate", type: "datetime", label: "Resolved" },
        ],
        statusField: {
          name: "status.statusCategory.key",
          values: ["new", "indeterminate", "done"],
          closed: ["done"],
        },
        relations: [
          { field: "parent.key", targetType: "issue", edgeType: "child_of" },
          { field: "project.key", targetType: "project", edgeType: "part_of" },
        ],
      },
      {
        type: "project",
        label: "Project",
        entityType: "project",
        keyField: "key",
        titleField: "name",
        fields: [
          { name: "id", type: "id", label: "Project ID" },
          { name: "key", type: "string", label: "Key" },
          { name: "name", type: "string", label: "Name" },
          {
            name: "projectTypeKey",
            type: "enum",
            label: "Project type",
            enum: ["software", "service_desk", "business"],
          },
        ],
      },
    ],
    tools: [
      {
        name: `${CONNECTOR_PREFIX}.list_projects`,
        effect: "read",
        risk: "read",
        objects: ["project"],
        resultPath: "data.values",
      },
      {
        name: `${CONNECTOR_PREFIX}.get_issue`,
        effect: "read",
        risk: "read",
        objects: ["issue"],
        recordIdArg: "id",
        resultPath: "data",
      },
      {
        name: `${CONNECTOR_PREFIX}.search_issues`,
        effect: "read",
        risk: "read",
        objects: ["issue"],
        resultPath: "data.issues",
      },
      {
        name: `${CONNECTOR_PREFIX}.create_issue`,
        effect: "create",
        risk: "external_write",
        objects: ["issue"],
        preview: true,
        receipt: true,
      },
      {
        name: `${CONNECTOR_PREFIX}.update_issue`,
        effect: "update",
        preview: true,
        receipt: true,
        risk: "external_write",
        objects: ["issue"],
        recordIdArg: "id",
      },
    ],
  };
}

const tools: MCPTool[] = [
  {
    name: `${CONNECTOR_PREFIX}.health`,
    description: "Check connector health and authentication status",
    inputSchema: {
      type: "object",
      properties: {
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.list_projects`,
    description: "List Jira projects",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max results per page" },
        cursor: { type: "string", description: "Pagination cursor (startAt number)" },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.get_issue`,
    description: "Fetch a Jira issue by id or key",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Issue id or key (e.g., PROJ-123)" },
        fields: {
          type: "array",
          description: "Optional list of fields to include",
          items: { type: "string" },
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.search_issues`,
    description: "Run a JQL query",
    inputSchema: {
      type: "object",
      properties: {
        jql: { type: "string", description: "JQL query to execute" },
        fields: {
          type: "array",
          description: "Optional list of fields to include",
          items: { type: "string" },
        },
        limit: { type: "number", description: "Max results per page" },
        cursor: { type: "string", description: "Cursor from the previous page" },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["jql"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.create_issue`,
    _meta: PREVIEW_TOOL_META,
    description: "Create a Jira issue",
    inputSchema: {
      type: "object",
      properties: {
        projectKey: { type: "string", description: "Project key (e.g., PROJ)" },
        issueType: { type: "string", description: "Issue type (e.g., Task, Bug)" },
        fields: { type: "object", description: "Additional Jira fields to include" },
        idempotencyKey: { type: "string", description: "Optional idempotency key (best-effort)" },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["projectKey", "issueType", "fields"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.update_issue`,
    _meta: { ...PREVIEW_TOOL_META, "cowork.requireWriteReceipt": true },
    description: "Update a Jira issue",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Issue id or key (e.g., PROJ-123)" },
        fields: { type: "object", description: "Field map for update" },
        idempotencyKey: {
          type: "string",
          description: "Stable update key when the host does not supply one",
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["id", "fields"],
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

const config: JiraConfig = {
  baseUrl: process.env.JIRA_BASE_URL,
  apiVersion: process.env.JIRA_API_VERSION || DEFAULT_API_VERSION,
  accessToken: process.env.JIRA_ACCESS_TOKEN,
  email: process.env.JIRA_EMAIL,
  apiToken: process.env.JIRA_API_TOKEN,
  clientId: process.env.JIRA_CLIENT_ID,
  clientSecret: process.env.JIRA_CLIENT_SECRET,
  refreshToken: process.env.JIRA_REFRESH_TOKEN,
};

const client = new JiraClient(config);

/** Only the independent GET can verify an update. Field values stay out of task evidence. */
async function updateReceipt(id: string, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  let pilotIssueId: string | undefined;
  const receipt = (status: "verified" | "contradicted" | "unavailable", claim: string) => ({
    status,
    summary: `Jira issue ${id}: ${claim}`,
    checkedAt: Date.now(),
    evidence: [{ source: `jira:issue:${id}`, claim }],
    ...(pilotIssueId
      ? {
          result: {
            kind: "record",
            summary: claim,
            resources: [],
            unmetCriteria: [],
            data: { pilotIssueId },
          },
        }
      : {}),
  });
  const readBack = async (signal: AbortSignal) => {
    const { data } = await client.getIssue(id, keys, signal);
    const identity = /^\d+$/.test(id) ? data?.id : data?.key;
    return { identity, issueId: data?.id, values: data?.fields };
  };
  const observed = await readBack(AbortSignal.timeout(10_000)).catch(() => null);
  const identity = observed?.identity;
  if (!(typeof identity === "string" && identity.length) && !Number.isSafeInteger(identity)) {
    return receipt("unavailable", "Read-back did not identify the record.");
  }
  if (String(identity) !== id)
    return receipt("contradicted", "Read-back identified a different record.");
  const immutable = observed?.issueId;
  if (
    (typeof immutable === "string" || Number.isSafeInteger(immutable)) &&
    /^\d{1,32}$/.test(String(immutable))
  ) {
    pilotIssueId = String(immutable);
  }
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
    // Jira expands references (priority, assignee, etc.) with display metadata.
    // Compare an ID-only selector by its exact ID. Never drop other requested keys.
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      const selector = Object.keys(expected);
      if (selector.length === 1 && ["id", "accountId"].includes(selector[0])) {
        const requested = (expected as Record<string, unknown>)[selector[0]];
        if (typeof requested === "string" && requested && actual?.[selector[0]] === requested)
          continue;
      }
    }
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
  if (!(object === "issue" && Boolean(closureField))) return false;
  const entries = Object.entries(fields);
  if (closureField && entries.some(([key]) => closureLabel(key) === closureLabel(closureField)))
    throw new RejectedUpdateError("Closure evidence is read-only.");
  const closed = new Set([
    "done",
    "resolved",
    "closed",
    ...(process.env.COWORK_CASE_CLOSED_VALUES || "").split(",").map(closureLabel).filter(Boolean),
  ]);
  return entries.some(
    ([name, value]) =>
      closureLabel(name) === "status" &&
      ((typeof value === "object" && value !== null) || closed.has(closureLabel(value))),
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
    const { data } = await client.getIssue(id, [closureField], signal);
    const identity = /^\d+$/.test(id) ? data?.id : data?.key;
    if (typeof identity !== "string" || identity !== id) return unavailable;
    const raw = data.fields?.[closureField];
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
        ...technical.result?.data,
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
  [`${CONNECTOR_PREFIX}.health`]: async (args) => {
    const result = await client.health();
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.list_projects`]: async (args) => {
    const startAt = parseCursor(args.cursor);
    const result = await client.listProjects(startAt, args.limit);
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.get_issue`]: async (args) => {
    const result = await client.getIssue(args.id, args.fields);
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.search_issues`]: async (args) => {
    const result = await client.searchIssues(args.jql, args.cursor, args.limit, args.fields);
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.create_issue`]: async (args, context) => {
    const payload = buildCreatePayload(args.projectKey, args.issueType, args.fields);
    const summary = typeof args.fields?.summary === "string" ? args.fields.summary : "";
    if (closureRequested("issue", args.fields ?? {}))
      throw new RejectedUpdateError(
        "Create an open case first. Closure requires independent evidence.",
      );
    if (context.preview) {
      return previewResult(`Create a ${args.issueType} in Jira project ${args.projectKey}`, [
        { label: "Project", value: String(args.projectKey ?? "") },
        { label: "Type", value: String(args.issueType ?? "") },
        { label: "Summary", value: summary },
        ...fieldsOf(args.fields, ["summary"]),
      ]);
    }
    const outcome = await ledger.run(
      idempotencyKeyFor(args, context),
      () => client.createIssue(payload),
      // Jira has no idempotency key: an issue in this project with the same summary created in
      // the last day is taken to be the one the unanswered attempt made.
      summary
        ? async () => {
            const quoted = (value: string) => `"${value.replace(/["\\]/g, "\\$&")}"`;
            const found = await client.searchIssues(
              `project = ${quoted(String(args.projectKey))} AND summary ~ ${quoted(`"${summary}"`)} AND created >= -1d ORDER BY created DESC`,
              undefined,
              10,
              ["summary"],
            );
            const issue = (found.data?.issues ?? []).find(
              (candidate: any) => candidate?.fields?.summary === summary,
            );
            return issue ? { data: { id: issue.id, key: issue.key }, meta: found.meta } : undefined;
          }
        : undefined,
    );
    const created = outcome.status === "created" ? outcome.result?.data : undefined;
    const receipt = created?.key
      ? await receiptFor(
          `Created Jira issue ${created.key}`,
          `jira:issue:${created.key}`,
          async () => {
            const read = await client.getIssue(String(created.key), ["summary"]);
            const readSummary = read.data?.fields?.summary;
            return typeof readSummary === "string"
              ? `Issue ${created.key} exists with summary "${readSummary}"`
              : undefined;
          },
        )
      : undefined;
    return writeResult(outcome, (result) => buildEnvelope(result, args.requestId), receipt);
  },
  [`${CONNECTOR_PREFIX}.update_issue`]: async (args, context) => {
    const object = "issue";
    const id = args.id;
    const fields = args.fields;
    if (
      typeof id !== "string" ||
      !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,254}$/.test(id) ||
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !Object.keys(fields).length ||
      Object.keys(fields).some((key) => !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) || key === "id")
    ) {
      throw new Error("Expected a valid Jira target and nonempty field map.");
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
        `Update Jira ${object} ${id} (${keys.length} ${keys.length === 1 ? "field" : "fields"})` +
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
      return client.updateIssue(id, { fields });
    });
    // Duplicate receipts must reflect the current record, even if it has drifted.
    const technical = outcome.status === "unknown" ? undefined : await updateReceipt(id, fields);
    const receipt = closing && technical ? await closureReceipt(technical, object, id) : technical;
    return writeResult(
      outcome,
      (result) => (result ? buildEnvelope(result, args.requestId) : { ok: true }),
      receipt,
    );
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
  name: "Jira Connector",
  version: "0.1.0",
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {
    tools: { listChanged: false },
  },
};

export function startJiraMcpServer(): void {
  new StdioMCPServer(toolProvider, serverInfo).start();
}

/** Test hook: one `tools/call` request through the server, `_meta` included. */
export async function callJiraToolForTest(params: any): Promise<any> {
  return (new StdioMCPServer(toolProvider, serverInfo) as any).handleToolsCall(params);
}

/** Test hook: the tools `tools/list` returns. */
export function listJiraToolsForTest(): MCPTool[] {
  return toolProvider.getTools();
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  startJiraMcpServer();
}

function buildEnvelope(result: RequestResult, requestId?: string, warnings: string[] = []): any {
  return {
    ok: true,
    data: result.data,
    meta: {
      requestId,
      durationMs: result.meta.durationMs,
      rateLimit: result.meta.rateLimit,
      vendorRequestId: result.meta.vendorRequestId,
      apiVersion: result.meta.apiVersion,
      baseUrl: result.meta.baseUrl,
    },
    nextCursor: result.nextCursor,
    warnings,
  };
}

function parseCursor(cursor?: string): number | undefined {
  if (!cursor) return undefined;
  const value = Number(cursor);
  return Number.isFinite(value) ? value : undefined;
}

function buildCreatePayload(
  projectKey: string,
  issueType: string,
  fields: Record<string, any>,
): Record<string, any> {
  return {
    fields: {
      ...fields,
      project: { key: projectKey },
      issuetype: { name: issueType },
    },
  };
}
