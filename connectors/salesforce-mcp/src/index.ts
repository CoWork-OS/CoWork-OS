import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDecipheriv, createHash } from "node:crypto";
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
  annotations?: { readOnlyHint: boolean };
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

// ==================== Salesforce Client ====================

type SalesforceConfig = {
  instanceUrl?: string;
  accessToken?: string;
  apiVersion: string;
  loginUrl: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
};

type RateLimitInfo = {
  used: number;
  limit: number;
  remaining: number;
};

type RequestMeta = {
  durationMs: number;
  rateLimit?: RateLimitInfo;
  vendorRequestId?: string;
  apiVersion: string;
  instanceUrl?: string;
};

type RequestResult = {
  data: any;
  meta: RequestMeta;
  nextCursor?: string;
};

class UnconfirmedUpdateError extends Error {}
class InvalidFieldError extends Error {}

const desktopChannel = process.send && process.env.COWORK_SF_CHANNEL;

function desktopAccess(key: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      process.off("message", receive);
      reject(new Error("Salesforce session expired. Sign in again in Settings."));
    };
    const timer = setTimeout(fail, 18000);
    function receive(message: { salesforceAccess?: string }) {
      clearTimeout(timer);
      try {
        const bytes = Buffer.from(message.salesforceAccess || "", "base64");
        const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), bytes.subarray(0, 12));
        decipher.setAuthTag(bytes.subarray(12, 28));
        resolve(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
      } catch {
        fail();
      }
    }
    process.once("message", receive);
    process.send!("salesforce.refresh", (error: Error | null) => {
      if (error) fail();
    });
  });
}

class SalesforceClient {
  private refreshing?: Promise<void>;
  private config: SalesforceConfig;

  constructor(config: SalesforceConfig) {
    this.config = config;
  }

  async health(): Promise<RequestResult> {
    return this.requestJson("GET", "limits");
  }

  async listObjects(): Promise<RequestResult> {
    return this.requestJson("GET", "sobjects");
  }

  async describeObject(objectName: string, signal?: AbortSignal): Promise<RequestResult> {
    return this.requestJson(
      "GET",
      `sobjects/${encodeURIComponent(objectName)}/describe`,
      undefined,
      false,
      0,
      signal,
    );
  }

  async getRecord(
    objectName: string,
    recordId: string,
    fields?: string[],
    signal?: AbortSignal,
  ): Promise<RequestResult> {
    const query =
      fields && fields.length > 0 ? `?fields=${encodeURIComponent(fields.join(","))}` : "";
    return this.requestJson(
      "GET",
      `sobjects/${encodeURIComponent(objectName)}/${encodeURIComponent(recordId)}${query}`,
      undefined,
      false,
      0,
      signal,
    );
  }

  async search(params: URLSearchParams) {
    return this.requestJson("GET", "parameterizedSearch/?" + params.toString());
  }

  async query(soql: string, cursor?: string): Promise<RequestResult> {
    if (cursor) {
      return this.requestJson("GET", cursor, undefined, true);
    }

    const encoded = encodeURIComponent(soql);
    return this.requestJson("GET", `query?q=${encoded}`);
  }

  async createRecord(objectName: string, fields: Record<string, any>): Promise<RequestResult> {
    return this.requestJson("POST", `sobjects/${encodeURIComponent(objectName)}`, fields);
  }

  async updateRecord(
    objectName: string,
    recordId: string,
    fields: Record<string, any>,
  ): Promise<RequestResult> {
    return this.requestJson(
      "PATCH",
      `sobjects/${encodeURIComponent(objectName)}/${encodeURIComponent(recordId)}`,
      fields,
    );
  }

  private getBaseUrl(): string {
    if (!this.config.instanceUrl) {
      throw new Error("SALESFORCE_INSTANCE_URL is required");
    }
    return `${this.config.instanceUrl.replace(/\/$/, "")}/services/data/v${this.config.apiVersion}`;
  }

  private async requestJson(
    method: string,
    path: string,
    body?: any,
    absolutePath = false,
    refreshAttempt = 0,
    signal?: AbortSignal,
  ): Promise<RequestResult> {
    const start = Date.now();

    const token = await this.ensureAccessToken();
    const url = absolutePath
      ? this.buildAbsoluteUrl(path)
      : `${this.getBaseUrl()}/${path.replace(/^\//, "")}`;

    const res = await fetch(url, {
      redirect: "error",
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "CoWork-Salesforce-Connector/0.1.0",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    if (res.status === 401 && this.canRefresh() && refreshAttempt < 1) {
      if (this.config.accessToken === token) await this.refreshAccessToken();
      return this.requestJson(method, path, body, absolutePath, refreshAttempt + 1, signal);
    }

    const durationMs = Date.now() - start;
    const rateLimit = parseRateLimit(res.headers.get("sforce-limit-info"));
    const vendorRequestId = res.headers.get("sforce-request-id") || undefined;

    // A queued request can still run later, even if a GET already shows the requested values.
    if (method === "PATCH" && res.status === 202) {
      throw new UnconfirmedUpdateError("Update queued without final confirmation.");
    }
    if (!res.ok) {
      if (method === "PATCH" && (res.status === 408 || res.status >= 500)) {
        throw new UnconfirmedUpdateError(
          `Salesforce did not confirm the update (HTTP ${res.status}).`,
        );
      }
      const error = await this.responseError(res);
      if (method === "PATCH") throw new RejectedUpdateError(error.message || "Update rejected.");
      throw error;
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

    const nextCursor = data?.nextRecordsUrl;

    return {
      data,
      meta: {
        durationMs,
        rateLimit,
        vendorRequestId,
        apiVersion: this.config.apiVersion,
        instanceUrl: this.config.instanceUrl,
      },
      nextCursor,
    };
  }

  private buildAbsoluteUrl(path: string): string {
    const trimmed = path.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      // A cursor (nextRecordsUrl) is model-supplied via search_records, and
      // requestJson attaches the live OAuth bearer token to whatever URL comes
      // back from here. Without an origin check, injected content telling the
      // agent to "continue pagination from https://attacker.tld/c" exfiltrates
      // the org's access token — and a 401 from that host triggers a refresh
      // and replays a freshly minted one. Confine it to the Salesforce
      // instance's own REST API.
      if (!this.config.instanceUrl) {
        throw new Error("SALESFORCE_INSTANCE_URL is required");
      }
      let target: URL;
      let instance: URL;
      try {
        target = new URL(trimmed);
        instance = new URL(this.config.instanceUrl);
      } catch {
        throw new Error("Invalid Salesforce URL");
      }
      if (target.origin !== instance.origin) {
        throw new Error(
          `Refusing to request ${target.origin}: Salesforce pagination cursors must stay on ${instance.origin}`,
        );
      }
      if (!target.pathname.startsWith("/services/data/")) {
        throw new Error(
          "Refusing to request a non-REST Salesforce path; cursors must target /services/data/",
        );
      }
      return target.toString();
    }
    if (!this.config.instanceUrl) {
      throw new Error("SALESFORCE_INSTANCE_URL is required");
    }
    return `${this.config.instanceUrl.replace(/\/$/, "")}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
  }

  private async responseError(res: Response): Promise<Error> {
    const text = await res.text();
    if (!text) {
      return new Error(`Salesforce API error (status ${res.status})`);
    }

    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const first = parsed[0];
        const code = first.errorCode ? ` (${first.errorCode})` : "";
        const message = `${first.message || "Salesforce API error"}${code}`;
        if (res.status === 400 && parsed.every((e) => e?.errorCode === "INVALID_FIELD")) {
          return new InvalidFieldError(message);
        }
        return new Error(message);
      }
      if (parsed.error && parsed.error_description) {
        return new Error(`${parsed.error_description} (${parsed.error})`);
      }
      if (parsed.message) {
        return new Error(parsed.message);
      }
      return new Error(JSON.stringify(parsed));
    } catch {
      return new Error(text);
    }
  }

  private canRefresh(): boolean {
    if (desktopChannel) return true;
    return Boolean(
      this.config.clientId &&
      this.config.refreshToken &&
      this.config.loginUrl,
    );
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.config.accessToken) {
      return this.config.accessToken;
    }
    if (!this.canRefresh()) {
      throw new Error("SALESFORCE_ACCESS_TOKEN is required (or provide refresh credentials)");
    }
    await this.refreshAccessToken();
    if (!this.config.accessToken) {
      throw new Error("Failed to obtain Salesforce access token");
    }
    return this.config.accessToken;
  }

  private refreshAccessToken(): Promise<void> {
    this.refreshing ??= this.exchangeToken().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async exchangeToken(): Promise<void> {
    if (desktopChannel) {
      this.config.accessToken = await desktopAccess(desktopChannel);
      return;
    }
    if (!this.canRefresh()) {
      throw new Error("Missing refresh credentials");
    }

    const params = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.config.clientId as string,
      refresh_token: this.config.refreshToken as string,
    });
    if (this.config.clientSecret) params.set("client_secret", this.config.clientSecret);

    const url = `${this.config.loginUrl.replace(/\/$/, "")}/services/oauth2/token`;
    const res = await fetch(url, {
      redirect: "error",
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!res.ok) {
      throw new Error(
        `Salesforce OAuth refresh failed (HTTP ${res.status}). Reconnect Salesforce.`,
      );
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error("Salesforce OAuth refresh returned no access_token");
    }

    if (data.refresh_token) this.config.refreshToken = data.refresh_token;
    this.config.accessToken = data.access_token;
    if (data.instance_url) {
      this.config.instanceUrl = data.instance_url;
    }
  }
}

function parseRateLimit(header: string | null): RateLimitInfo | undefined {
  if (!header) return undefined;
  const match = header.match(/api-usage=(\d+)\/(\d+)/i);
  if (!match) return undefined;
  const used = Number(match[1]);
  const limit = Number(match[2]);
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
    return undefined;
  }
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
  };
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

const CONNECTOR_PREFIX = "salesforce";
const DEFAULT_API_VERSION = "60.0";
/** On `describe_objects`: CoWork reads the object manifest from it; the model never sees it. */
const OBJECT_MANIFEST_TOOL_META = { "cowork.objectManifest": true };

// Fixed projections keep guided reads small and omit message bodies and contact details.
const crmFields = {
  Account: ["Id", "Name", "Industry", "Type"],
  Contact: ["Id", "Name", "Title", "AccountId"],
  Lead: ["Id", "Name", "Company", "Status"],
  Opportunity: ["Id", "Name", "AccountId", "StageName", "Amount", "CloseDate", "NextStep"],
  Case: ["Id", "CaseNumber", "Subject", "AccountId", "Priority", "Status", "IsEscalated"],
  Task: ["Id", "Subject", "WhatId", "ActivityDate", "Priority", "Status"],
} as const;
type CrmObject = keyof typeof crmFields;
const crmObjects = Object.keys(crmFields) as CrmObject[];
const access = process.env.SALESFORCE_ACCESS_MODE ?? "write"; // Preserve existing installations.
const guided = access !== "read" && access !== "write";
const selected = process.env.SALESFORCE_GUIDED_OBJECTS?.split(",").map((name) => name.trim());
const enabledObjects = crmObjects.filter((name) => !guided || !selected || selected.includes(name));
// Keep this validation identical in the standalone server and desktop setup.
function parseSalesforceMappings(input: string) {
  if (input.length > 500) throw new Error("Keep custom object settings within 500 characters.");
  const mappings = new Map<string, string[]>();
  const valid = /^[A-Za-z][A-Za-z0-9_]{0,70}__c$/;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [name, columns, ...extra] = line.split(":").map((part) => part.trim());
    const fields = columns?.split(",").map((field) => field.trim()) ?? [];
    const names = [...mappings.keys(), name].map((key) => key.toLowerCase());
    if (
      !valid.test(name) ||
      extra.length ||
      fields.length > 4 ||
      !fields.every((field) => valid.test(field)) ||
      new Set(fields.map((field) => field.toLowerCase())).size !== fields.length ||
      names.length > 4 ||
      new Set(names).size !== names.length
    )
      throw new Error("Use up to four unique __c objects, each with up to four unique __c fields.");
    mappings.set(name, ["Id", "Name", ...fields]);
  }
  return mappings;
}

const customObjects = parseSalesforceMappings(
  guided ? (process.env.SALESFORCE_CUSTOM_OBJECTS ?? "") : "",
);
const searchFields = new Map<string, readonly string[]>([
  ...enabledObjects.map((name) => [name, crmFields[name]] as const),
  ...customObjects,
]);

const queues = {
  pipeline: {
    object: "Opportunity",
    filter: "IsClosed = false AND CloseDate = THIS_QUARTER",
    order: "CloseDate ASC",
  },
  escalations: {
    object: "Case",
    filter: "IsClosed = false AND IsEscalated = true",
    order: "LastModifiedDate DESC",
  },
  overdue: {
    object: "Task",
    filter: "IsClosed = false AND ActivityDate < TODAY",
    order: "ActivityDate ASC",
  },
  leads: { object: "Lead", filter: "IsConverted = false", order: "CreatedDate DESC" },
} as const;
const availableQueues = (Object.keys(queues) as Array<keyof typeof queues>).filter((key) =>
  enabledObjects.includes(queues[key].object),
);

function crmLimit(value: unknown, fallback = 10) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 25)
    throw new Error("Choose a limit from 1 to 25.");
  return value;
}

function crmId(value: unknown, prefix: string) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(value) ||
    !value.startsWith(prefix)
  )
    throw new Error("Expected a valid Salesforce record ID for this field.");
  return value;
}

async function crmRead(object: CrmObject, filter: string, order: string, limit: number) {
  if (!enabledObjects.includes(object)) throw new Error("Object unavailable in this connection.");
  const fields = [...crmFields[object], "OwnerId", "LastModifiedDate"];
  const query = `SELECT ${fields.join(", ")}, Owner.Name FROM ${object} WHERE ${filter} ORDER BY ${order}, Id ASC LIMIT ${limit + 1}`;
  const result = await client.query(query);
  const rows: unknown = result.data?.records;
  if (!Array.isArray(rows)) throw new Error("Salesforce returned an invalid record list.");
  const base = salesforceRecordPageBase();
  const records = rows.slice(0, limit).map((row) => {
    const id = crmId(row?.Id, "");
    return {
      ...Object.fromEntries(
        fields.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]),
      ),
      Id: id,
      ...(typeof row.Owner?.Name === "string" ? { ownerName: row.Owner.Name } : {}),
      ...(base ? { url: base + "/lightning/r/" + object + "/" + id + "/view" } : {}),
    };
  });
  return {
    meta: result.meta,
    data: { object, records, hasMore: rows.length > limit || result.data.done === false },
  };
}

async function findCrmRecords(args: Record<string, unknown>) {
  const { object, term } = args;
  if (typeof object === "string" && customObjects.has(object))
    throw new Error("Use search_crm with this custom object in the objects list and the same name as term.");
  if (!enabledObjects.includes(object as CrmObject))
    throw new Error("Choose an available CRM object.");
  if (typeof term !== "string" || !term.trim() || term.length > 100 || /[\x00-\x1f\x7f]/.test(term))
    throw new Error("Enter a name, subject or case number up to 100 characters.");
  // Escape SOQL string literals before escaping LIKE wildcards, including literal underscores.
  const text = term.trim().replace(/['\\]/g, (ch) => "\\" + ch);
  const prefix = text.replace(/[%_]/g, (ch) => "\\" + ch);
  const filter =
    object === "Case"
      ? "CaseNumber = '" + text + "'"
      : (object === "Task" ? "Subject" : "Name") + " LIKE '" + prefix + "%'";
  return crmRead(object as CrmObject, filter, "LastModifiedDate DESC", crmLimit(args.limit));
}

async function crmQueue(args: Record<string, unknown>) {
  const key = args.queue as keyof typeof queues;
  if (!availableQueues.includes(key)) throw new Error("Choose an available work queue.");
  const { object, filter, order } = queues[key];
  const owner =
    args.ownerId === undefined ? "" : " AND OwnerId = '" + crmId(args.ownerId, "") + "'";
  const result = await crmRead(object, filter + owner, order, crmLimit(args.limit));
  return {
    ...result,
    data: { ...result.data, queue: key, scope: owner ? "owner" : "all visible records" },
  };
}

async function accountBrief(args: Record<string, unknown>) {
  const id = crmId(args.accountId, "001");
  const limit = crmLimit(args.limit, 5);
  const account = await crmRead("Account", "Id = '" + id + "'", "LastModifiedDate DESC", 1);
  const actual = account.data.records[0]?.Id;
  if (typeof actual !== "string" || !(actual === id || (id.length === 15 && actual.startsWith(id))))
    throw new Error("Account unavailable or not visible.");
  const related = ["Contact", "Opportunity", "Case", "Task"] as const;
  const sections = await Promise.all(
    related.map(async (object) => {
      if (!enabledObjects.includes(object)) return { object, status: "excluded" };
      const filter =
        "AccountId = '" + id + "'" + (object === "Contact" ? "" : " AND IsClosed = false");
      const order =
        object === "Opportunity"
          ? "CloseDate ASC"
          : object === "Task"
            ? "ActivityDate ASC NULLS LAST"
            : "LastModifiedDate DESC";
      try {
        const result = await crmRead(object, filter, order, limit);
        return { status: "ok", ...result.data };
      } catch {
        // A denied or failed query is different from a successful empty result.
        return { object, status: "unavailable" };
      }
    }),
  );
  return { meta: account.meta, data: { account: account.data.records[0], sections } };
}

async function searchCrm(args: Record<string, unknown>) {
  const { term, objects = [...searchFields.keys()] } = args;
  if (
    typeof term !== "string" ||
    term.trim().length < 2 ||
    term.length > 100 ||
    /[\x00-\x1f\x7f*?]/.test(term)
  )
    throw new Error("Enter 2 to 100 characters without wildcards.");
  if (
    !Array.isArray(objects) ||
    !objects.length ||
    objects.length > searchFields.size ||
    !objects.every((name) => searchFields.has(name)) ||
    new Set(objects).size !== objects.length
  )
    throw new Error("Choose available CRM objects.");
  const limit = crmLimit(args.limit, 3);
  const params = new URLSearchParams({
    q: term.trim(),
    in: "NAME",
    defaultLimit: String(limit + 1),
  });
  for (const name of objects) {
    params.append("sobject", name);
    params.set(name + ".fields", searchFields.get(name)!.join(","));
  }
  // Salesforce rejects the entire search when even one mapped field becomes
  // unreadable. Retry once with fewer fields and exactly the same object scope.
  const omitted = new Map<string, string[]>();
  const result = await client.search(params).catch((error: unknown) => {
    if (!(error instanceof InvalidFieldError)) throw error;
    for (const object of objects) {
      const fields = customObjects.get(object);
      if (!fields || fields.length <= 2) continue;
      omitted.set(object, fields.slice(2));
      params.set(object + ".fields", "Id,Name");
    }
    if (!omitted.size) throw error;
    return client.search(params);
  });
  const rows: unknown = result.data?.searchRecords;
  if (!Array.isArray(rows)) throw new Error("Salesforce returned an invalid search result.");
  const base = salesforceRecordPageBase();
  const sections = objects.map((object: string) => {
    const matches = rows.filter((row) => row?.attributes?.type === object);
    const records = matches.slice(0, limit).map((row) => {
      const id = crmId(row.Id, "");
      const projection = omitted.has(object) ? ["Id", "Name"] : searchFields.get(object)!;
      const fields = projection
        .filter(
          (key) =>
            Object.hasOwn(row, key) &&
            (row[key] === null || ["string", "number", "boolean"].includes(typeof row[key])),
        );
      return {
        ...Object.fromEntries(fields.map((key) => [key, row[key]])),
        Id: id,
        ...(base ? { url: base + "/lightning/r/" + object + "/" + id + "/view" } : {}),
      };
    });
    const section = { object, records, hasMore: matches.length > limit };
    if (!omitted.has(object)) return section;
    return {
      ...section,
      status: "partial",
      omittedFields: omitted.get(object),
      reason: "Salesforce rejected a field. Check the custom field API names and read access.",
    };
  });
  return { meta: result.meta, data: { sections } };
}

const attention = {
  escalations: queues.escalations,
  overdue: queues.overdue,
  missing_next_step: {
    object: "Opportunity",
    filter:
      "IsClosed = false AND NextStep = null AND (CloseDate <= TODAY OR CloseDate = NEXT_N_DAYS:14)",
    order: "CloseDate ASC",
  },
} as const;

async function attentionReview(args: Record<string, unknown>) {
  const start = Date.now();
  const limit = crmLimit(args.limit, 5);
  const owner =
    args.ownerId === undefined ? "" : " AND OwnerId = '" + crmId(args.ownerId, "") + "'";
  const sections = await Promise.all(
    Object.entries(attention).map(async ([reason, { object, filter, order }]) => {
      if (!enabledObjects.includes(object)) return { reason, object, status: "excluded" };
      try {
        const result = await crmRead(object, filter + owner, order, limit);
        return { reason, status: "ok", ...result.data };
      } catch {
        return { reason, object, status: "unavailable" };
      }
    }),
  );
  return {
    meta: {
      durationMs: Date.now() - start,
      apiVersion: config.apiVersion,
      instanceUrl: config.instanceUrl,
    },
    data: { scope: owner ? "owner" : "all visible records", sections },
  };
}

function availableTool(name: string) {
  switch (name) {
    case "salesforce.create_record":
    case "salesforce.update_record":
      return access === "write";
    case "salesforce.search_crm":
      return searchFields.size > 0;
    case "salesforce.attention":
      return Object.values(attention).some(({ object }) => enabledObjects.includes(object));
    case "salesforce.find_records":
      return enabledObjects.length > 0;
    case "salesforce.account_brief":
      return enabledObjects.includes("Account");
    case "salesforce.work_queue":
      return availableQueues.length > 0;
    case "salesforce.health":
    case "salesforce.describe_objects":
      return true;
    default:
      return !guided;
  }
}

const limitProperty = { type: "integer", description: "1–25 records per section." };
const crmTools: MCPTool[] = [
  {
    name: "salesforce.search_crm",
    description:
      "Search visible Salesforce names across selected CRM objects. Use names, not record IDs. Report partial sections and omitted fields. New records may take time to appear. Use find_records for exact Case numbers. Resolve ambiguous matches before continuing. Cite record URLs. Empty results cannot prove absence. Try a shorter shared name for missing results. Confirm relationships with IDs. Name matches alone do not prove a shared Account or owner. Quote custom status codes literally and do not infer payment history, cause or account linkage from them.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string" },
        objects: { type: "array", items: { type: "string", enum: [...searchFields.keys()] } },
        limit: limitProperty,
      },
      required: ["term"],
      additionalProperties: false,
    },
  },
  {
    name: "salesforce.attention",
    description:
      "For a daily review, list open escalations, overdue tasks and open deals due through the next 14 days with no next step. Covers all visible records unless filtered by ownerId. Report gaps and cite URLs.",
    inputSchema: {
      type: "object",
      properties: { ownerId: { type: "string" }, limit: limitProperty },
      additionalProperties: false,
    },
  },
  {
    name: "salesforce.find_records",
    description:
      "Find standard CRM records by name prefix, Task subject prefix or exact Case number. Keep leading zeros. Use search_crm for mapped custom objects. Use the resulting Account ID for account_brief. LastModifiedDate is an edit timestamp and does not establish creation time.",
    inputSchema: {
      type: "object",
      properties: {
        object: { type: "string", enum: enabledObjects },
        term: { type: "string" },
        limit: limitProperty,
      },
      required: ["object", "term"],
      additionalProperties: false,
    },
  },
  {
    name: "salesforce.account_brief",
    description:
      "Prepare a customer meeting with an Account, contacts, open opportunities, cases and tasks. Report unavailable, excluded and truncated sections. Cite record URLs.",
    inputSchema: {
      type: "object",
      properties: {
        accountId: {
          type: "string",
          description: "Exact 15 or 18 character Salesforce Account ID.",
        },
        limit: limitProperty,
      },
      required: ["accountId"],
      additionalProperties: false,
    },
  },
  {
    name: "salesforce.work_queue",
    description:
      "Review open opportunities closing this quarter (pipeline), escalated open cases (escalations), overdue open tasks (overdue), or recent unconverted leads (leads). All visible owners unless filtered. Never treat a limited page as a total.",
    inputSchema: {
      type: "object",
      properties: {
        queue: { type: "string", enum: availableQueues },
        ownerId: { type: "string", description: "Optional exact Salesforce owner ID." },
        limit: limitProperty,
      },
      required: ["queue"],
      additionalProperties: false,
    },
  },
];

const tools: MCPTool[] = [
  ...crmTools,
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
    name: `${CONNECTOR_PREFIX}.list_objects`,
    description:
      "List available Salesforce objects. Prefer namePrefix for a known object or namespace to keep the catalog small.",
    inputSchema: {
      type: "object",
      properties: {
        namePrefix: {
          type: "string",
          description: "Optional case-insensitive API name prefix, such as Account or acme__.",
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.describe_object`,
    description:
      "Describe a Salesforce object. Prefer fields for focused field metadata. Omit for the full schema.",
    inputSchema: {
      type: "object",
      properties: {
        object: { type: "string", description: "Salesforce object name (e.g., Account)" },
        fields: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional 1–25 field API names. Returns the object name, label and matching field definitions.",
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["object"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.get_record`,
    description: "Fetch a Salesforce record by id",
    inputSchema: {
      type: "object",
      properties: {
        object: { type: "string", description: "Salesforce object name (e.g., Account)" },
        id: { type: "string", description: "Salesforce record id" },
        fields: {
          type: "array",
          description: "Optional list of fields to include",
          items: { type: "string" },
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["object", "id"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.search_records`,
    description: "Run a SOQL query",
    inputSchema: {
      type: "object",
      properties: {
        soql: {
          type: "string",
          description: "SOQL query to execute (required if cursor is not provided)",
        },
        limit: { type: "number", description: "Optional LIMIT to append if not present" },
        cursor: {
          type: "string",
          description: "Pagination cursor (nextRecordsUrl); if provided, soql is optional",
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.create_record`,
    _meta: PREVIEW_TOOL_META,
    description: "Create a Salesforce record",
    inputSchema: {
      type: "object",
      properties: {
        object: { type: "string", description: "Salesforce object name (e.g., Account)" },
        fields: { type: "object", description: "Field map for creation" },
        idempotencyKey: { type: "string", description: "Optional idempotency key (best-effort)" },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["object", "fields"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.update_record`,
    _meta: { ...PREVIEW_TOOL_META, "cowork.requireWriteReceipt": true },
    description: "Update a Salesforce record and check the requested fields by reading it back",
    inputSchema: {
      type: "object",
      properties: {
        object: { type: "string", description: "Salesforce object name (e.g., Account)" },
        id: { type: "string", description: "Salesforce record id" },
        fields: { type: "object", description: "Field map for update" },
        idempotencyKey: {
          type: "string",
          description: "Stable update key when the host does not supply one",
        },
        requestId: { type: "string", description: "Optional request id for tracing" },
      },
      required: ["object", "id", "fields"],
      additionalProperties: false,
    },
  },
  {
    name: `${CONNECTOR_PREFIX}.describe_objects`,
    _meta: OBJECT_MANIFEST_TOOL_META,
    description:
      "Describe the business objects this connector holds, their fields and which tools read or write them. CoWork OS reads this itself.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const config: SalesforceConfig = {
  instanceUrl: process.env.SALESFORCE_INSTANCE_URL,
  accessToken: process.env.SALESFORCE_ACCESS_TOKEN,
  apiVersion: process.env.SALESFORCE_API_VERSION || DEFAULT_API_VERSION,
  loginUrl: process.env.SALESFORCE_LOGIN_URL || "https://login.salesforce.com",
  clientId: process.env.SALESFORCE_CLIENT_ID,
  clientSecret: process.env.SALESFORCE_CLIENT_SECRET,
  refreshToken: process.env.SALESFORCE_REFRESH_TOKEN,
};

const client = new SalesforceClient(config);
const orgLabel = process.env.SALESFORCE_ORG_LABEL ?? "";
const orgSuffix = /^[a-zA-Z0-9][a-zA-Z0-9 -]{0,31}$/.test(orgLabel) ? " · " + orgLabel : "";

// ==================== Object manifest ====================
//
// `salesforce.describe_objects` tells CoWork which business objects this connector holds, their
// fields, status values and relations, and which tools read or write them. CoWork calls it
// itself; the model never sees it. The manifest starts from the standard objects declared below
// and, when the org is configured, takes labels, active picklist values and custom fields from
// each object's describe. An object whose describe fails stays as declared, a live read that
// takes longer than 12 seconds gives the declared objects, and the tool never fails. It only
// reads.

type ManifestFieldType =
  | "id"
  | "string"
  | "text"
  | "number"
  | "currency"
  | "percent"
  | "boolean"
  | "date"
  | "datetime"
  | "enum"
  | "reference"
  | "email"
  | "phone"
  | "url"
  | "json";

type ManifestField = {
  name: string;
  type: ManifestFieldType;
  label?: string;
  enum?: string[];
  pii?: boolean;
};

type ManifestObject = {
  type: string;
  label: string;
  entityType: string;
  keyField: string;
  titleField?: string;
  urlTemplate?: string;
  fields: ManifestField[];
  statusField?: { name: string; values: string[]; closed?: string[] };
  relations?: Array<{ field: string; targetType: string; edgeType: string }>;
};

type ManifestTool = {
  name: string;
  effect: "read" | "create" | "update" | "delete";
  risk: "read" | "external_write" | "data_export";
  objects?: string[];
  objectArg?: string;
  recordIdArg?: string;
  resultPath?: string;
  preview?: boolean;
  receipt?: boolean;
};

type ObjectManifest = {
  version: 1;
  connector: string;
  objects: ManifestObject[];
  tools: ManifestTool[];
};

const MANIFEST_MAX_FIELDS = 120;
const MANIFEST_MAX_ENUM_VALUES = 64;
/** Kept under CoWork's 256 KB limit for one manifest. */
const MANIFEST_MAX_BYTES = 240 * 1024;
/**
 * The whole live read gets this long. CoWork runs one call at a time per connector, so a slow
 * org would hold up the model's own calls; past the deadline the declared manifest goes back.
 */
const LIVE_MANIFEST_DEADLINE_MS = 12_000;
const MANIFEST_FIELD_NAME = /^[A-Za-z_$][A-Za-z0-9_.$:-]{0,119}$/;
/** On a person object, a live field whose name looks personal is marked pii as well. */
const PERSONAL_FIELD_NAME =
  /name|e_?mail|phone|mobile|fax|street|address|city|zip|postal|birth|photo|avatar/i;

const OPPORTUNITY_STAGES = [
  "Prospecting",
  "Qualification",
  "Needs Analysis",
  "Value Proposition",
  "Id. Decision Makers",
  "Perception Analysis",
  "Proposal/Price Quote",
  "Negotiation/Review",
  "Closed Won",
  "Closed Lost",
];
const CASE_STATUSES = ["New", "Working", "Escalated", "Closed"];
const LEAD_STATUSES = [
  "Open - Not Contacted",
  "Working - Contacted",
  "Closed - Converted",
  "Closed - Not Converted",
];
const TASK_STATUSES = [
  "Not Started",
  "In Progress",
  "Completed",
  "Waiting on someone else",
  "Deferred",
];

const SALESFORCE_AUDIT_FIELDS: ManifestField[] = [
  { name: "OwnerId", type: "reference", label: "Owner ID" },
  { name: "CreatedDate", type: "datetime", label: "Created Date" },
  { name: "LastModifiedDate", type: "datetime", label: "Last Modified Date" },
];

const SALESFORCE_OBJECTS: ManifestObject[] = [
  {
    type: "Account",
    label: "Account",
    entityType: "organization",
    keyField: "Id",
    titleField: "Name",
    fields: [
      { name: "Id", type: "id", label: "Account ID" },
      { name: "Name", type: "string", label: "Account Name" },
      { name: "Type", type: "enum", label: "Account Type" },
      { name: "Industry", type: "enum", label: "Industry" },
      { name: "Website", type: "url", label: "Website" },
      { name: "Phone", type: "phone", label: "Account Phone", pii: true },
      { name: "BillingAddress", type: "json", label: "Billing Address", pii: true },
      { name: "AnnualRevenue", type: "currency", label: "Annual Revenue" },
      { name: "NumberOfEmployees", type: "number", label: "Employees" },
      { name: "Description", type: "text", label: "Account Description", pii: true },
      { name: "ParentId", type: "reference", label: "Parent Account ID" },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    relations: [{ field: "ParentId", targetType: "Account", edgeType: "child_of" }],
  },
  {
    type: "Contact",
    label: "Contact",
    entityType: "person",
    keyField: "Id",
    titleField: "Name",
    fields: [
      { name: "Id", type: "id", label: "Contact ID" },
      { name: "Name", type: "string", label: "Full Name", pii: true },
      { name: "FirstName", type: "string", label: "First Name", pii: true },
      { name: "LastName", type: "string", label: "Last Name", pii: true },
      { name: "Email", type: "email", label: "Email", pii: true },
      { name: "Phone", type: "phone", label: "Business Phone", pii: true },
      { name: "MobilePhone", type: "phone", label: "Mobile Phone", pii: true },
      { name: "MailingAddress", type: "json", label: "Mailing Address", pii: true },
      { name: "Birthdate", type: "date", label: "Birthdate", pii: true },
      { name: "Title", type: "string", label: "Title" },
      { name: "Department", type: "string", label: "Department" },
      { name: "AccountId", type: "reference", label: "Account ID" },
      { name: "LeadSource", type: "enum", label: "Lead Source" },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    relations: [{ field: "AccountId", targetType: "Account", edgeType: "works_at" }],
  },
  {
    type: "Lead",
    label: "Lead",
    entityType: "person",
    keyField: "Id",
    titleField: "Name",
    fields: [
      { name: "Id", type: "id", label: "Lead ID" },
      { name: "Name", type: "string", label: "Full Name", pii: true },
      { name: "FirstName", type: "string", label: "First Name", pii: true },
      { name: "LastName", type: "string", label: "Last Name", pii: true },
      { name: "Email", type: "email", label: "Email", pii: true },
      { name: "Phone", type: "phone", label: "Phone", pii: true },
      { name: "MobilePhone", type: "phone", label: "Mobile Phone", pii: true },
      { name: "Address", type: "json", label: "Address", pii: true },
      { name: "Company", type: "string", label: "Company" },
      { name: "Title", type: "string", label: "Title" },
      { name: "Status", type: "enum", label: "Lead Status", enum: LEAD_STATUSES },
      { name: "LeadSource", type: "enum", label: "Lead Source" },
      { name: "Industry", type: "enum", label: "Industry" },
      { name: "Rating", type: "enum", label: "Rating", enum: ["Hot", "Warm", "Cold"] },
      { name: "IsConverted", type: "boolean", label: "Converted" },
      { name: "ConvertedAccountId", type: "reference", label: "Converted Account ID" },
      { name: "ConvertedContactId", type: "reference", label: "Converted Contact ID" },
      { name: "ConvertedOpportunityId", type: "reference", label: "Converted Opportunity ID" },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    statusField: {
      name: "Status",
      values: LEAD_STATUSES,
      closed: ["Closed - Converted", "Closed - Not Converted"],
    },
    relations: [
      { field: "ConvertedAccountId", targetType: "Account", edgeType: "related_to" },
      { field: "ConvertedContactId", targetType: "Contact", edgeType: "related_to" },
      { field: "ConvertedOpportunityId", targetType: "Opportunity", edgeType: "related_to" },
    ],
  },
  {
    type: "Opportunity",
    label: "Opportunity",
    entityType: "deal",
    keyField: "Id",
    titleField: "Name",
    fields: [
      { name: "Id", type: "id", label: "Opportunity ID" },
      { name: "Name", type: "string", label: "Name" },
      { name: "AccountId", type: "reference", label: "Account ID" },
      { name: "StageName", type: "enum", label: "Stage", enum: OPPORTUNITY_STAGES },
      { name: "Amount", type: "currency", label: "Amount" },
      { name: "Probability", type: "percent", label: "Probability (%)" },
      { name: "CloseDate", type: "date", label: "Close Date" },
      { name: "Type", type: "enum", label: "Opportunity Type" },
      { name: "LeadSource", type: "enum", label: "Lead Source" },
      { name: "ForecastCategoryName", type: "enum", label: "Forecast Category" },
      { name: "NextStep", type: "string", label: "Next Step" },
      { name: "IsClosed", type: "boolean", label: "Closed" },
      { name: "IsWon", type: "boolean", label: "Won" },
      { name: "Description", type: "text", label: "Description", pii: true },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    statusField: {
      name: "StageName",
      values: OPPORTUNITY_STAGES,
      closed: ["Closed Won", "Closed Lost"],
    },
    relations: [{ field: "AccountId", targetType: "Account", edgeType: "belongs_to" }],
  },
  {
    type: "Case",
    label: "Case",
    entityType: "ticket",
    keyField: "Id",
    titleField: "Subject",
    fields: [
      { name: "Id", type: "id", label: "Case ID" },
      { name: "CaseNumber", type: "string", label: "Case Number" },
      { name: "IsEscalated", type: "boolean", label: "Escalated" },
      { name: "Subject", type: "string", label: "Subject" },
      { name: "Description", type: "text", label: "Description", pii: true },
      { name: "Status", type: "enum", label: "Status", enum: CASE_STATUSES },
      { name: "Priority", type: "enum", label: "Priority", enum: ["High", "Medium", "Low"] },
      { name: "Origin", type: "enum", label: "Case Origin", enum: ["Phone", "Email", "Web"] },
      { name: "Type", type: "enum", label: "Case Type" },
      { name: "Reason", type: "enum", label: "Case Reason" },
      { name: "AccountId", type: "reference", label: "Account ID" },
      { name: "ContactId", type: "reference", label: "Contact ID" },
      { name: "SuppliedName", type: "string", label: "Web Name", pii: true },
      { name: "SuppliedEmail", type: "email", label: "Web Email", pii: true },
      { name: "SuppliedPhone", type: "phone", label: "Web Phone", pii: true },
      { name: "IsClosed", type: "boolean", label: "Closed" },
      { name: "ClosedDate", type: "datetime", label: "Closed Date" },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    statusField: { name: "Status", values: CASE_STATUSES, closed: ["Closed"] },
    relations: [
      { field: "AccountId", targetType: "Account", edgeType: "belongs_to" },
      { field: "ContactId", targetType: "Contact", edgeType: "reported_by" },
    ],
  },
  {
    type: "Task",
    label: "Task",
    entityType: "activity",
    keyField: "Id",
    titleField: "Subject",
    fields: [
      { name: "Id", type: "id", label: "Activity ID" },
      { name: "Subject", type: "string", label: "Subject" },
      { name: "Status", type: "enum", label: "Status", enum: TASK_STATUSES },
      { name: "Priority", type: "enum", label: "Priority", enum: ["High", "Normal", "Low"] },
      { name: "ActivityDate", type: "date", label: "Due Date" },
      // Logged emails and call notes land here.
      { name: "Description", type: "text", label: "Comments", pii: true },
      { name: "TaskSubtype", type: "enum", label: "Task Subtype" },
      { name: "WhatId", type: "reference", label: "Related To ID" },
      { name: "WhoId", type: "reference", label: "Name ID" },
      { name: "AccountId", type: "reference", label: "Account ID" },
      { name: "IsClosed", type: "boolean", label: "Closed" },
      ...SALESFORCE_AUDIT_FIELDS,
    ],
    statusField: { name: "Status", values: TASK_STATUSES, closed: ["Completed"] },
    // WhatId and WhoId point at several object types, so they carry no relation.
    relations: [{ field: "AccountId", targetType: "Account", edgeType: "related_to" }],
  },
];

const SALESFORCE_MANIFEST_TOOLS: ManifestTool[] = [
  {
    name: "salesforce.search_crm",
    effect: "read",
    risk: "read",
    objects: [...searchFields.keys()],
  },
  {
    name: "salesforce.attention",
    effect: "read",
    risk: "read",
    objects: Object.values(attention)
      .map(({ object }) => object)
      .filter((object) => enabledObjects.includes(object)),
  },
  {
    name: "salesforce.find_records",
    effect: "read",
    risk: "read",
    objectArg: "object",
    resultPath: "data.records",
  },
  {
    name: "salesforce.work_queue",
    effect: "read",
    risk: "read",
    objects: availableQueues.map((key) => queues[key].object),
    resultPath: "data.records",
  },
  {
    name: "salesforce.account_brief",
    effect: "read",
    risk: "read",
    objects: ["Account"],
    recordIdArg: "accountId",
    resultPath: "data.account",
  },
  {
    name: `${CONNECTOR_PREFIX}.get_record`,
    effect: "read",
    risk: "read",
    objectArg: "object",
    recordIdArg: "id",
    resultPath: "data",
  },
  {
    name: `${CONNECTOR_PREFIX}.search_records`,
    effect: "read",
    risk: "read",
    resultPath: "data.records",
  },
  {
    name: `${CONNECTOR_PREFIX}.create_record`,
    effect: "create",
    risk: "external_write",
    objectArg: "object",
    preview: true,
    receipt: true,
  },
  {
    name: `${CONNECTOR_PREFIX}.update_record`,
    effect: "update",
    risk: "external_write",
    objectArg: "object",
    recordIdArg: "id",
    preview: true,
    receipt: true,
  },
];

/** Salesforce describe field types as manifest types; anything else reads as a string. */
const SALESFORCE_FIELD_TYPES: Record<string, ManifestFieldType> = {
  id: "id",
  string: "string",
  textarea: "text",
  picklist: "enum",
  multipicklist: "enum",
  currency: "currency",
  double: "number",
  int: "number",
  long: "number",
  percent: "percent",
  boolean: "boolean",
  date: "date",
  datetime: "datetime",
  reference: "reference",
  email: "email",
  phone: "phone",
  url: "url",
  address: "json",
};
/**
 * Describe types that hold personal data on any object. `textarea` covers long and rich text
 * areas too (they differ only in `extraTypeInfo`): free text often quotes people.
 */
const SALESFORCE_PII_TYPES = new Set(["email", "phone", "address", "textarea"]);

function manifestLabel(value: unknown): string | undefined {
  const label = typeof value === "string" ? value.trim().slice(0, 120).trim() : "";
  return label || undefined;
}

/** Distinct values the manifest accepts, in order, at most 64. */
function manifestEnum(values: unknown[]): string[] {
  const out = new Set<string>();
  for (const value of values) {
    if (out.size >= MANIFEST_MAX_ENUM_VALUES) break;
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= 120) out.add(trimmed);
  }
  return [...out];
}

/** A describe field as a manifest field; `declared` is the built-in field it updates. */
function salesforceManifestField(
  object: ManifestObject,
  raw: any,
  declared?: ManifestField,
): ManifestField {
  const type = SALESFORCE_FIELD_TYPES[String(raw.type)] ?? "string";
  const field: ManifestField = { name: String(raw.name), type };
  const label = manifestLabel(raw.label) ?? declared?.label;
  if (label) field.label = label;
  if (type === "enum") {
    const picklist: any[] = Array.isArray(raw.picklistValues) ? raw.picklistValues : [];
    const live = manifestEnum(
      picklist.filter((entry) => entry?.active !== false).map((entry) => entry?.value),
    );
    const values = live.length > 0 ? live : declared?.enum;
    if (values) field.enum = values;
  }
  const personal =
    !declared && object.entityType === "person" && PERSONAL_FIELD_NAME.test(field.name);
  if (declared?.pii || personal || SALESFORCE_PII_TYPES.has(String(raw.type))) field.pii = true;
  return field;
}

/** The status field with the live values; closed values the org no longer has drop out. */
function liveStatusField(
  object: ManifestObject,
  fields: ManifestField[],
): ManifestObject["statusField"] {
  const status = object.statusField;
  const values = status && fields.find((field) => field.name === status.name)?.enum;
  if (!status || !values || values.length === 0) return status;
  const closed = (status.closed ?? []).filter((value) => values.includes(value));
  return { name: status.name, values, ...(closed.length > 0 ? { closed } : {}) };
}

/** A declared object updated from its describe; custom fields follow the declared ones. */
function enrichSalesforceObject(object: ManifestObject, describe: any): ManifestObject {
  const live = new Map<string, any>();
  for (const raw of Array.isArray(describe?.fields) ? describe.fields : []) {
    if (typeof raw?.name === "string" && MANIFEST_FIELD_NAME.test(raw.name)) {
      live.set(raw.name, raw);
    }
  }
  if (live.size === 0) return object;
  const declared = new Set(object.fields.map((field) => field.name));
  const fields = object.fields.map((field) => {
    const raw = live.get(field.name);
    return raw ? salesforceManifestField(object, raw, field) : field;
  });
  for (const raw of live.values()) {
    if (fields.length >= MANIFEST_MAX_FIELDS) break;
    if (raw.custom === true && !raw.deprecatedAndHidden && !declared.has(raw.name)) {
      fields.push(salesforceManifestField(object, raw));
    }
  }
  const statusField = liveStatusField(object, fields);
  return { ...object, fields, ...(statusField ? { statusField } : {}) };
}

/** Custom fields without their picklist values, for an org whose manifest is too large. */
function withoutCustomEnums(objects: ManifestObject[]): ManifestObject[] {
  return objects.map((object) => {
    const declared = SALESFORCE_OBJECTS.find((entry) => entry.type === object.type);
    const names = new Set(declared?.fields.map((field) => field.name));
    const fields = object.fields.map((field) => {
      if (names.has(field.name) || !field.enum) return field;
      const { enum: _values, ...rest } = field;
      return rest;
    });
    return { ...object, fields };
  });
}

/** The instance's https origin for record links; none when the instance is not https. */
function salesforceRecordPageBase(): string | undefined {
  try {
    const url = new URL(String(config.instanceUrl ?? ""));
    return url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function salesforceManifest(objects: ManifestObject[]): ObjectManifest {
  const base = salesforceRecordPageBase();
  return {
    version: 1,
    connector: CONNECTOR_PREFIX,
    objects: objects.map((object) =>
      base ? { ...object, urlTemplate: `${base}/lightning/r/${object.type}/{id}/view` } : object,
    ),
    tools: SALESFORCE_MANIFEST_TOOLS.filter((tool) => availableTool(tool.name)),
  };
}

function manifestBytes(manifest: ObjectManifest): number {
  return Buffer.byteLength(JSON.stringify(manifest), "utf8");
}

/** Whether the org can be asked at all: an instance plus a token or refresh credentials. */
function salesforceConfigured(): boolean {
  return Boolean(
    config.instanceUrl &&
    (desktopChannel || config.accessToken || (config.clientId && config.refreshToken)),
  );
}

/**
 * `work`'s value, or `fallback` once `ms` pass first. Past the deadline `work`'s signal is
 * aborted, so its requests stop rather than run on beside the model's calls; the timer never
 * outlives the race.
 */
async function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(fallback);
    }, ms);
    (timer as { unref?: () => unknown }).unref?.();
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** The declared objects updated from their describes; a failed describe leaves one as is. */
async function liveSalesforceObjects(signal: AbortSignal): Promise<ManifestObject[]> {
  const enrich = async (object: ManifestObject): Promise<ManifestObject> => {
    try {
      return enrichSalesforceObject(
        object,
        (await client.describeObject(object.type, signal)).data,
      );
    } catch {
      return object;
    }
  };
  // One describe first, so a token refresh happens once rather than once per object.
  const [first, ...rest] = SALESFORCE_OBJECTS;
  return [await enrich(first), ...(await Promise.all(rest.map(enrich)))];
}

async function describeSalesforceObjects(): Promise<ObjectManifest> {
  if (guided) {
    // Don't fetch metadata for excluded objects or advertise unselected fields and relations.
    return salesforceManifest([
      ...Array.from(customObjects, ([type, fields]): ManifestObject => ({
        type,
        label: type,
        entityType: "record",
        keyField: "Id",
        titleField: "Name",
        fields: fields.map((name) => ({
          name,
          type: name === "Id" ? "id" : "string",
          pii: name !== "Id",
        })),
      })),
      ...SALESFORCE_OBJECTS.filter((object) =>
        enabledObjects.includes(object.type as CrmObject),
      ).map((object) => {
        const fields = new Set<string>([
          ...crmFields[object.type as CrmObject],
          "OwnerId",
          "LastModifiedDate",
        ]);
        return {
          ...object,
          fields: object.fields.filter((field) => fields.has(field.name)),
          relations: object.relations?.filter(
            (r) => fields.has(r.field) && enabledObjects.includes(r.targetType as CrmObject),
          ),
        };
      }),
    ]);
  }
  try {
    let objects = SALESFORCE_OBJECTS;
    if (salesforceConfigured()) {
      objects = await withDeadline(
        liveSalesforceObjects,
        LIVE_MANIFEST_DEADLINE_MS,
        SALESFORCE_OBJECTS,
      );
    }
    for (const candidate of [objects, withoutCustomEnums(objects)]) {
      const manifest = salesforceManifest(candidate);
      if (manifestBytes(manifest) <= MANIFEST_MAX_BYTES) return manifest;
    }
  } catch {
    // Fall back to the declared objects below.
  }
  return salesforceManifest(SALESFORCE_OBJECTS);
}

/** Check only the requested fields. Do not copy customer values into task evidence. */
async function updateReceipt(object: string, id: string, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  const receipt = (status: "verified" | "contradicted" | "unavailable", claim: string) => ({
    status,
    summary: `Salesforce ${object} ${id}: ${claim}`,
    checkedAt: Date.now(),
    evidence: [{ source: `salesforce:${object}:${id}`, claim }],
  });
  let record: Record<string, unknown> | null;
  try {
    const read = await client.getRecord(object, id, ["Id", ...keys], AbortSignal.timeout(10_000));
    record = read.data;
  } catch {
    return receipt("unavailable", "Update acknowledged but read-back failed.");
  }
  if (!record || typeof record.Id !== "string" || !record.Id) {
    return receipt("unavailable", "Read-back did not identify the record.");
  }
  // Salesforce may expand a case-sensitive 15-character ID to its 18-character form.
  if (
    record.Id !== id &&
    !(id.length === 15 && record.Id.length === 18 && record.Id.startsWith(id))
  ) {
    return receipt("contradicted", "Read-back identified a different record.");
  }
  let missing = false;
  for (const key of keys) {
    if (!Object.hasOwn(record, key)) missing = true;
    else if (!isDeepStrictEqual(record[key], fields[key])) {
      return receipt("contradicted", "Read-back differs from the requested fields.");
    }
  }
  if (missing) {
    return receipt("unavailable", "Read-back omitted requested fields.");
  }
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
  if (!(closureLabel(object) === "case")) return false;
  const entries = Object.entries(fields);
  if (closureField && entries.some(([key]) => closureLabel(key) === closureLabel(closureField)))
    throw new RejectedUpdateError("Closure evidence is read-only.");
  const closed = new Set([
    "closed",
    "resolved",
    ...(process.env.COWORK_CASE_CLOSED_VALUES || "").split(",").map(closureLabel).filter(Boolean),
  ]);
  return entries.some(
    ([name, value]) =>
      (closureLabel(name) === "status" && closed.has(closureLabel(value))) ||
      (closureLabel(name) === "isclosed" && closureLabel(value) === "true"),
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
    const { data } = await client.getRecord(object, id, ["Id", closureField], signal);
    const identity = data?.Id;
    if (
      typeof identity !== "string" ||
      (identity !== id && !(id.length === 15 && identity.length === 18 && identity.startsWith(id)))
    )
      return unavailable;
    const raw = data[closureField];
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
  "salesforce.search_crm": async (args) => {
    const result = await searchCrm(args);
    // Search semantics belong in the tool description. Warnings describe gaps
    // observed in this response, even if other sections succeeded.
    const warnings: string[] = [];
    for (const section of result.data.sections) {
      if ("omittedFields" in section) {
        warnings.push(`${section.object} omitted fields: ${section.omittedFields!.join(", ")}.`);
      }
      if (section.hasMore) warnings.push(`${section.object} has more matches than the requested limit.`);
    }
    return buildEnvelope(result, undefined, warnings);
  },
  "salesforce.attention": async (args) => buildEnvelope(await attentionReview(args)),
  "salesforce.find_records": async (args) => buildEnvelope(await findCrmRecords(args)),
  "salesforce.work_queue": async (args) => buildEnvelope(await crmQueue(args)),
  "salesforce.account_brief": async (args) => buildEnvelope(await accountBrief(args)),
  [`${CONNECTOR_PREFIX}.health`]: async (args) => {
    const result = await client.health();
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.list_objects`]: async (args) => {
    const prefix = args.namePrefix;
    if (prefix !== undefined && (typeof prefix !== "string" || !/^[A-Za-z]\w{0,254}$/.test(prefix)))
      throw new Error("Expected an object API name prefix.");
    const result = await client.listObjects();
    if (prefix) {
      const lower = prefix.toLowerCase();
      result.data = {
        namePrefix: prefix,
        sobjects: result.data.sobjects.filter((entry: { name: string }) =>
          entry.name.toLowerCase().startsWith(lower),
        ),
      };
    }
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.describe_object`]: async (args) => {
    const fields = args.fields;
    if (
      fields !== undefined &&
      (!Array.isArray(fields) ||
        !fields.length ||
        fields.length > 25 ||
        fields.some(
          (name: unknown) => typeof name !== "string" || !/^[A-Za-z]\w{0,254}$/.test(name),
        ))
    )
      throw new Error("Expected 1–25 field API names.");
    const result = await client.describeObject(args.object);
    if (fields) {
      const { name, label, fields: definitions } = result.data;
      const requested = new Set(fields.map((key: string) => key.toLowerCase()));
      const matches = definitions.filter((field: { name: string }) =>
        requested.has(field.name.toLowerCase()),
      );
      const found = new Set(matches.map((field: { name: string }) => field.name.toLowerCase()));
      const missing = fields.filter((key: string) => !found.has(key.toLowerCase()));
      result.data = { name, label, fields: matches };
      return buildEnvelope(
        result,
        args.requestId,
        missing.length ? ["Fields not returned: " + missing.join(", ")] : [],
      );
    }
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.get_record`]: async (args) => {
    const result = await client.getRecord(args.object, args.id, args.fields);
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.search_records`]: async (args) => {
    // SOQL can update recently viewed records. Only permit plain queries and query locators.
    let next: string | undefined;
    if (args.cursor) {
      if (!config.instanceUrl) throw new Error("Missing Salesforce instance URL.");
      const cursor = new URL(args.cursor, config.instanceUrl);
      if (
        cursor.origin !== new URL(config.instanceUrl).origin ||
        !/^\/services\/data\/v[0-9]+\.[0-9]+\/query\/[a-zA-Z0-9_-]+$/.test(cursor.pathname) ||
        cursor.search ||
        cursor.hash
      )
        throw new Error("Expected a Salesforce query continuation URL.");
      next = cursor.pathname;
    } else if (
      typeof args.soql !== "string" ||
      !/^\s*SELECT\s/i.test(args.soql) ||
      /\bFOR\s+(VIEW|REFERENCE|UPDATE)\b|\bUPDATE\s+(TRACKING|VIEWSTAT)\b/i.test(args.soql)
    ) {
      throw new Error("Expected a read-only Salesforce SELECT query.");
    }
    const soql = args.soql ? normalizeSoql(args.soql, args.limit) : "";
    const result = await client.query(soql, next);
    return buildEnvelope(result, args.requestId);
  },
  [`${CONNECTOR_PREFIX}.create_record`]: async (args, context) => {
    const fields: Record<string, any> = args.fields || {};
    if (closureRequested(args.object, fields ?? {}))
      throw new RejectedUpdateError(
        "Create an open case first. Closure requires independent evidence.",
      );
    if (context.preview) {
      return previewResult(`Create ${args.object} record in Salesforce${orgSuffix}`, [
        { label: "Object", value: String(args.object ?? "") },
        ...fieldsOf(fields),
      ]);
    }
    const outcome = await ledger.run(
      idempotencyKeyFor(args, context),
      () => client.createRecord(args.object, fields),
      // Salesforce has no idempotency key: a record of this object with the same Name created
      // in the last day is taken to be the one the unanswered attempt made.
      typeof fields.Name === "string" && /^[A-Za-z0-9_]+$/.test(String(args.object))
        ? async () => {
            const name = fields.Name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
            const found = await client.query(
              `SELECT Id FROM ${args.object} WHERE Name = '${name}' AND CreatedDate = LAST_N_DAYS:1 ORDER BY CreatedDate DESC LIMIT 1`,
            );
            const id = found.data?.records?.[0]?.Id;
            return id ? { data: { id, success: true }, meta: found.meta } : undefined;
          }
        : undefined,
    );
    const createdId = outcome.status === "created" ? outcome.result?.data?.id : undefined;
    const receipt = createdId
      ? await receiptFor(
          `Created Salesforce ${args.object} ${createdId}`,
          `salesforce:${args.object}:${createdId}`,
          async () => {
            const read = await client.getRecord(String(args.object), String(createdId), ["Id"]);
            return read.data?.Id ? `${args.object} ${read.data.Id} exists` : undefined;
          },
        )
      : undefined;
    return writeResult(outcome, (result) => buildEnvelope(result, args.requestId), receipt);
  },
  [`${CONNECTOR_PREFIX}.update_record`]: async (args, context) => {
    const { object, id, fields } = args;
    if (
      typeof object !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_]{0,254}$/.test(object) ||
      typeof id !== "string" ||
      !/^[A-Za-z0-9]{1,18}$/.test(id) ||
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !Object.keys(fields).length ||
      Object.keys(fields).some((key) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || /^id$/i.test(key))
    ) {
      throw new Error("Expected a Salesforce object, record ID and nonempty field map.");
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
        `Update Salesforce ${object} ${id} (${keys.length} ${keys.length === 1 ? "field" : "fields"})` +
          orgSuffix +
          (closing ? " — " + closureNotice : "") +
          (limited ? " — partial preview. Review the full arguments before approving." : ""),
        lines,
      );
    }
    // Bind explicit keys too, without retaining customer field values in the ledger.
    const binding = createHash("sha256")
      .update(
        JSON.stringify([
          config.instanceUrl,
          object,
          id,
          keys.sort().map((key) => [key, fields[key]]),
        ]),
      )
      .digest("hex");
    const outcome = await runUpdate(idempotencyKeyFor(args, context), binding, async () => {
      if (closing) await requireClosure(object, id);
      return client.updateRecord(object, id, fields);
    });
    // Re-check acknowledged duplicates too. A failed read must never become
    // a successful task just because the next call returned already_exists.
    const technical =
      outcome.status === "unknown" ? undefined : await updateReceipt(object, id, fields);
    const receipt = closing && technical ? await closureReceipt(technical, object, id) : technical;
    return writeResult(
      outcome,
      (result) => (result ? buildEnvelope(result, args.requestId) : { ok: true }),
      receipt,
    );
  },
  [`${CONNECTOR_PREFIX}.describe_objects`]: async () => {
    const manifest = await describeSalesforceObjects();
    return {
      content: [{ type: "text", text: JSON.stringify(manifest) }],
      structuredContent: manifest,
    };
  },
};

const toolProvider: ToolProvider = {
  getTools: () =>
    tools
      .filter((tool) => availableTool(tool.name))
      .map((tool) => ({
        ...tool,
        ...(orgSuffix ? { description: "Salesforce" + orgSuffix + ". " + tool.description } : {}),
        annotations: {
          readOnlyHint:
            [
              "salesforce.health",
              "salesforce.list_objects",
              "salesforce.describe_object",
              "salesforce.describe_objects",
            ].includes(tool.name) ||
            SALESFORCE_MANIFEST_TOOLS.some(
              (entry) => entry.name === tool.name && entry.effect === "read",
            ),
        },
      })),
  executeTool: async (name, args, context = {}) => {
    const handler = handlers[name];
    if (typeof name !== "string" || !Object.hasOwn(handlers, name) || !availableTool(name)) {
      throw new Error(`Unknown tool: ${name}`);
    }
    return handler(args, context);
  },
};

const serverInfo: MCPServerInfo = {
  name: "Salesforce Connector",
  version: "0.1.0",
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {
    tools: { listChanged: false },
  },
};

export function startSalesforceMcpServer(): void {
  new StdioMCPServer(toolProvider, serverInfo).start();
}

/** Test hook: one `tools/call` request through the server, `_meta` included. */
export async function callSalesforceToolForTest(params: any): Promise<any> {
  return (new StdioMCPServer(toolProvider, serverInfo) as any).handleToolsCall(params);
}

/** Test hook: the tools `tools/list` returns. */
export function listSalesforceToolsForTest(): MCPTool[] {
  return toolProvider.getTools();
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  startSalesforceMcpServer();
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
      instanceUrl: result.meta.instanceUrl,
    },
    nextCursor: result.nextCursor,
    warnings,
  };
}

function normalizeSoql(soql: string, limit?: number): string {
  if (!limit || !Number.isFinite(limit) || limit <= 0) {
    return soql;
  }
  const hasLimit = /\blimit\b/i.test(soql);
  if (hasLimit) {
    return soql;
  }
  return `${soql} LIMIT ${Math.floor(limit)}`;
}
