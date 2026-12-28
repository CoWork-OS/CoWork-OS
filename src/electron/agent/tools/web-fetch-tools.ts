import { rooms } from "../../control-plane/room-bridge";
import { looksBinary } from "./looks-binary";
import { Workspace } from "../../../shared/types";
import type { DeclaredAgentSettings } from "../../../shared/browser-settings";
import { getCoworkVersion } from "../../gateway/router-helpers";
import { getAgentSigningKey } from "../../identity/agent-signing-keys";
import {
  agentRequestIdentity,
  isAgentIdentityHeader,
  type AgentRequestIdentity,
} from "../../security/agent-request-identity";
import { BrowserSettingsManager } from "../../settings/browser-settings-manager";
import { AgentDaemon } from "../daemon";
import { LLMTool } from "../llm/types";
import { parseRetryAfterMs } from "../llm/provider-error-classifier";
import type { NetworkPolicyDecision } from "../../security/network-policy";
import {
  assertPolicyAllowsUrl,
  fetchWithPolicyCheckedRedirects,
} from "../../security/policy-checked-fetch";
import { readBoundedResponse } from "../../security/bounded-response";
import {
  DEFAULT_PDF_PARSE_LIMITS,
  PdfParseLimitError,
  parsePdfBufferBounded,
} from "../../utils/bounded-pdf-parser";

import { ProtectedCredentialService } from "../../security/protected-credential-service";
import { recordUntrustedContentRead } from "../security/untrusted-content-source";

const MAX_HTTP_RESPONSE_BYTES = 5 * 1024 * 1024;
// A truncated PDF cannot be parsed, so PDFs get their own (still bounded) limit and are never cut.
const MAX_PDF_RESPONSE_BYTES = 20 * 1024 * 1024;

const GENERIC_BINARY_MIME_TYPES = new Set([
  "application/octet-stream",
  "binary/octet-stream",
  "application/download",
  "application/force-download",
  "application/x-download",
]);
const OFFICE_DOCUMENT_MIME_PATTERN =
  /^application\/(msword|vnd\.openxmlformats-officedocument\.|vnd\.ms-(excel|powerpoint)|vnd\.oasis\.opendocument\.)/;
const ARCHIVE_OR_PROGRAM_MIME_PATTERN =
  /^application\/(zip|gzip|x-gzip|x-tar|x-bzip2|x-xz|zstd|x-7z-compressed|x-rar-compressed|vnd\.rar|java-archive|wasm|x-msdownload|x-msi|vnd\.android\.package-archive|x-apple-diskimage|x-sqlite3|vnd\.sqlite3)$/;
const SAVE_TO_WORKSPACE_HINT =
  "Save it into the workspace (for example with run_command and curl -o)";

/** Content types web_fetch cannot render as text, with what to do instead. */
function describeUnreadableContentType(mimeType: string): string | null {
  if (mimeType.startsWith("image/") && mimeType !== "image/svg+xml") {
    return `The URL returned an image (${mimeType}); web_fetch only returns text. ${SAVE_TO_WORKSPACE_HINT} and call analyze_image on the saved file.`;
  }
  if (OFFICE_DOCUMENT_MIME_PATTERN.test(mimeType)) {
    return `The URL returned a document (${mimeType}) that web_fetch cannot extract. ${SAVE_TO_WORKSPACE_HINT} and read it with read_file or parse_document.`;
  }
  if (/^(audio|video|font)\//.test(mimeType) || ARCHIVE_OR_PROGRAM_MIME_PATTERN.test(mimeType)) {
    return `The URL returned binary content (${mimeType}) that web_fetch cannot read as text. ${SAVE_TO_WORKSPACE_HINT} and use a tool that understands the format.`;
  }
  return null;
}

function hasPdfSignature(body: Uint8Array): boolean {
  // The PDF header may follow up to 1 KB of leading bytes.
  return Buffer.from(body.buffer, body.byteOffset, Math.min(body.byteLength, 1024)).includes(
    "%PDF-",
  );
}

/**
 * Decode a text body: byte order mark first, then the Content-Type charset, then (for HTML) a
 * <meta charset> or http-equiv declaration near the top. Unknown labels fall back to UTF-8.
 */
function decodeTextBody(body: Uint8Array, contentType: string, isHtml: boolean): string {
  let label: string | undefined;
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) label = "utf-8";
  else if (body[0] === 0xff && body[1] === 0xfe) label = "utf-16le";
  else if (body[0] === 0xfe && body[1] === 0xff) label = "utf-16be";
  label ??= /;\s*charset\s*=\s*("?)([^";\s]+)\1/i.exec(contentType)?.[2];
  if (!label && isHtml) {
    const head = Buffer.from(body.buffer, body.byteOffset, Math.min(body.byteLength, 4096));
    label = /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w.:+-]+)/i.exec(head.toString("latin1"))?.[1];
    // A <meta> tag readable as ASCII cannot be in UTF-16, so browsers read such pages as UTF-8.
    if (label && /^utf-?16/i.test(label)) label = "utf-8";
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label ?? "utf-8");
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(body);
}

function isTextLikeMimeType(mimeType: string): boolean {
  return (
    mimeType.startsWith("text/") ||
    mimeType.includes("json") ||
    mimeType.includes("xml") ||
    mimeType.includes("html") ||
    mimeType.includes("javascript")
  );
}

const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MAX_PROTECTED_CREDENTIAL_PREFIX_LENGTH = 256;

const PUBLIC_REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

function redactSecret(value: string, secret?: string): string {
  if (!secret) return value;
  return value.split(secret).join("[REDACTED]");
}

/**
 * WebFetchTools provides lightweight URL fetching without browser automation.
 * This is faster and more efficient than browser tools for reading web content.
 * Converts HTML to readable markdown format.
 * Also includes curl-like http_request tool for raw HTTP requests.
 */
/** Signature headers and Host: set by CoWork on a request it signs, never by the caller. */
function isIdentityOwnedHeader(name: string): boolean {
  return isAgentIdentityHeader(name) || name.toLowerCase() === "host";
}

function withoutIdentityOwnedHeaders(headers: RequestInit["headers"]): Record<string, string> {
  const kept: Record<string, string> = {};
  new Headers(headers).forEach((value, name) => {
    if (!isIdentityOwnedHeader(name)) kept[name] = value;
  });
  return kept;
}

export class WebFetchTools {
  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
    private protectedCredentialService?: ProtectedCredentialService,
  ) {}

  /**
   * Update the workspace for this tool
   */
  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  private ensureDomainAllowed(url: string): void {
    this.ensureNetworkAllowed(url, "web_fetch");
  }

  private networkPolicyOptions(toolName: string) {
    return {
      toolName,
      publicHeaders: PUBLIC_REQUEST_HEADERS,
      networkContext: {
        networkEnabled: this.workspace.permissions?.network,
        accessNetworkMode: this.workspace.permissions?.accessNetworkMode,
        profileDomainRules: this.workspace.permissions?.accessDomainRules,
      },
      onDecision: (decision: NetworkPolicyDecision) =>
        this.daemon.logEvent(this.taskId, "network_policy_decision", decision),
    };
  }

  private ensureNetworkAllowed(url: string, toolName: string): void {
    assertPolicyAllowsUrl(url, this.networkPolicyOptions(toolName));
  }

  private async fetchWithPolicyCheckedRedirects(
    url: string,
    init: RequestInit,
    toolName: string,
    followRedirects = true,
  ): Promise<{ response: Response; finalUrl: string }> {
    const identity = this.declaredIdentitySource();
    let lastIdentity: AgentRequestIdentity | undefined;
    const signedHops: AgentRequestIdentity[] = [];
    // With declared identity on, CoWork owns the signature headers and the authority they cover:
    // a caller's Signature, Signature-Input, Signature-Agent or Host header is dropped.
    const requestInit = identity
      ? { ...init, headers: withoutIdentityOwnedHeaders(init.headers) }
      : init;
    let result: Awaited<ReturnType<typeof fetchWithPolicyCheckedRedirects>>;
    try {
      result = await fetchWithPolicyCheckedRedirects(url, requestInit, {
        ...this.networkPolicyOptions(toolName),
        followRedirects,
        ...(identity
          ? {
              hopHeaders: (hopUrl: URL) => {
                lastIdentity = agentRequestIdentity(hopUrl, identity);
                if (lastIdentity?.signature) signedHops.push(lastIdentity);
                return lastIdentity?.headers;
              },
            }
          : {}),
      });
    } finally {
      // Audit what was signed, never the request itself, once the hops have gone out.
      for (const hop of signedHops) {
        this.daemon.logEvent(this.taskId, "log", {
          metric: "agent_identity_signed",
          tool: toolName,
          ...hop.signature,
          userAgentMode: hop.userAgentMode,
        });
      }
    }
    const { response, finalUrl } = result;
    if (identity) {
      // Status by user-agent mode, so the default can later be decided from block rates.
      this.daemon.logEvent(this.taskId, "log", {
        metric: "agent_identity_response",
        tool: toolName,
        authority: new URL(finalUrl).host,
        status: response.status,
        userAgentMode: lastIdentity?.userAgentMode ?? "declared",
        signed: Boolean(lastIdentity?.signature),
      });
    }
    return result;
  }

  /** Declared agent identity settings and key, or undefined when it is off (the default). */
  private declaredIdentitySource() {
    let settings: DeclaredAgentSettings;
    try {
      settings = BrowserSettingsManager.loadSettings().declaredAgent;
    } catch {
      return undefined;
    }
    if (!settings.enabled) return undefined;
    return {
      settings,
      version: getCoworkVersion(),
      getKey: () => {
        try {
          return getAgentSigningKey();
        } catch {
          // Without a key the request still goes out, honestly labelled but unsigned.
          return undefined;
        }
      },
    };
  }

  private resolveProtectedCredential(
    credentialId: unknown,
    destination: string,
    credentialHeader: unknown,
    credentialPrefix: unknown,
  ): { used: false } | { used: true; secret: string; headerName: string; prefix: string } {
    if (credentialId === undefined || credentialId === null || credentialId === "") {
      return { used: false };
    }
    if (typeof credentialId !== "string" || !credentialId.trim()) {
      throw new Error("credentialId must be a non-empty protected credential id.");
    }
    // A room grant is already bound to this task and HTTPS host. It still
    // uses the normal credential approval, network policy and redaction path.
    if (credentialId.trim().startsWith("room:")) {
      if (credentialHeader !== undefined || credentialPrefix !== undefined)
        throw new Error("Room grants require the default bearer header.");
      return {
        used: true,
        secret: rooms().credential(this.taskId, credentialId.trim(), destination),
        headerName: "Authorization",
        prefix: "Bearer ",
      };
    }
    if (!this.protectedCredentialService) {
      throw new Error("Protected credential support is unavailable in this runtime.");
    }

    const headerName = credentialHeader === undefined ? "Authorization" : credentialHeader;
    if (typeof headerName !== "string" || !HTTP_HEADER_NAME_PATTERN.test(headerName.trim())) {
      throw new Error("credentialHeader must be a valid HTTP header name.");
    }
    if (isIdentityOwnedHeader(headerName.trim())) {
      throw new Error("credentialHeader cannot be Host or a request signature header.");
    }
    const prefix = credentialPrefix === undefined ? "Bearer " : credentialPrefix;
    if (
      typeof prefix !== "string" ||
      prefix.length > MAX_PROTECTED_CREDENTIAL_PREFIX_LENGTH ||
      /[\r\n]/.test(prefix)
    ) {
      throw new Error("credentialPrefix must be a short value without line breaks.");
    }

    return {
      used: true,
      secret: this.protectedCredentialService.resolveForDestination(
        credentialId.trim(),
        destination,
      ),
      headerName: headerName.trim(),
      prefix,
    };
  }

  private applyProtectedCredentialHeader(
    headers: Record<string, string>,
    credential:
      | { used: false }
      | { used: true; secret: string; headerName: string; prefix: string },
  ): void {
    if (!credential.used) return;
    const normalizedHeaderName = credential.headerName.toLowerCase();
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === normalizedHeaderName) delete headers[key];
    }
    headers[credential.headerName] = `${credential.prefix}${credential.secret}`;
  }

  /**
   * Get tool definitions for WebFetch tools
   */
  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "web_fetch",
        description:
          "Fetch and read content from a SPECIFIC URL. PREFERRED for reading a known page. Returns the page content as readable text/markdown; for PDFs it returns the extracted text (images and other binary files are refused with guidance). " +
          "Use this when you have an exact URL to read (from search results, user-provided, or known documentation). " +
          "For RESEARCH/DISCOVERY tasks (finding information on a topic), use web_search FIRST instead. " +
          "Much faster than browser tools. Use browser_navigate only for interactive pages or JavaScript-heavy content.",
        input_schema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The URL to fetch content from",
            },
            selector: {
              type: "string",
              description:
                'Optional CSS selector to extract specific content (e.g., "article", "main", ".content")',
            },
            includeLinks: {
              type: "boolean",
              description: "Whether to include links in the output (default: true)",
            },
            maxLength: {
              type: "number",
              description:
                "Maximum content length to return per call (default: 50000 characters). Longer content is returned in parts; see startChar.",
            },
            startChar: {
              type: "number",
              description:
                "Character offset into the extracted content to start from (default: 0). When a result has truncated: true, call web_fetch again with the same url, selector and includeLinks and startChar set to the returned nextStartChar.",
            },
            credentialId: {
              type: "string",
              description:
                "Optional protected credential id. The secret is resolved only in the main process and is never returned to the agent.",
            },
            credentialHeader: {
              type: "string",
              description: "Header name for the protected credential (default: Authorization).",
            },
            credentialPrefix: {
              type: "string",
              description:
                "Prefix placed before the protected credential (default: 'Bearer '). Use an empty string for a raw key.",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "http_request",
        description:
          "Make HTTP requests like curl. Supports all HTTP methods, custom headers, and request bodies. " +
          "Returns raw response without HTML-to-markdown conversion. " +
          "Use this for APIs, raw file downloads, or when you need full control over the HTTP request. " +
          "For reading web pages as markdown, prefer web_fetch instead. For research/discovery, prefer web_search first and then web_fetch specific source URLs instead of hand-building search engine requests.",
        input_schema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The URL to make the request to",
            },
            method: {
              type: "string",
              enum: ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"],
              description: "HTTP method (default: GET)",
            },
            headers: {
              type: "object",
              description:
                'Custom headers as key-value pairs (e.g., {"Authorization": "Bearer token", "Content-Type": "application/json"})',
              additionalProperties: { type: "string" },
            },
            body: {
              type: "string",
              description:
                "Request body for POST/PUT/PATCH requests. For JSON, stringify the object first.",
            },
            timeout: {
              type: "number",
              description: "Request timeout in milliseconds (default: 30000)",
            },
            followRedirects: {
              type: "boolean",
              description: "Whether to follow redirects (default: true)",
            },
            maxLength: {
              type: "number",
              description: "Maximum response length to return (default: 100000 characters)",
            },
            credentialId: {
              type: "string",
              description:
                "Optional protected credential id. The secret is resolved only in the main process and is never returned to the agent.",
            },
            credentialHeader: {
              type: "string",
              description: "Header name for the protected credential (default: Authorization).",
            },
            credentialPrefix: {
              type: "string",
              description:
                "Prefix placed before the protected credential (default: 'Bearer '). Use an empty string for a raw key.",
            },
          },
          required: ["url"],
        },
      },
    ];
  }

  /**
   * Fetch content from a URL and convert to readable format
   */
  async webFetch(input: {
    url: string;
    selector?: string;
    includeLinks?: boolean;
    maxLength?: number;
    startChar?: number;
    credentialId?: string;
    credentialHeader?: string;
    credentialPrefix?: string;
  }): Promise<{
    success: boolean;
    url: string;
    title?: string;
    content: string;
    contentLength: number;
    /** Length of the whole extracted content; content is the window starting at startChar. */
    totalLength?: number;
    startChar?: number;
    truncated?: boolean;
    nextStartChar?: number;
    error?: string;
    status?: number;
    responseOrigin?: string;
    retryAfterMs?: number;
  }> {
    const {
      url,
      selector,
      includeLinks = true,
      credentialId,
      credentialHeader,
      credentialPrefix,
    } = input;
    const requestedMaxLength = Number(input.maxLength);
    const maxLength =
      Number.isFinite(requestedMaxLength) && requestedMaxLength >= 1
        ? Math.floor(requestedMaxLength)
        : 50000;
    const requestedStartChar = Number(input.startChar);
    const startChar =
      Number.isFinite(requestedStartChar) && requestedStartChar > 0
        ? Math.floor(requestedStartChar)
        : 0;
    let credentialSecret: string | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let httpFailure: { status: number; responseOrigin: string; retryAfterMs?: number } | undefined;

    this.daemon.logEvent(this.taskId, "log", {
      message: `Fetching: ${url}`,
    });

    try {
      // Validate URL
      const parsedUrl = new URL(url);
      if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        throw new Error("Only HTTP and HTTPS URLs are supported");
      }
      const credential = this.resolveProtectedCredential(
        credentialId,
        parsedUrl.toString(),
        credentialHeader,
        credentialPrefix,
      );
      if (credential.used) credentialSecret = credential.secret;
      const requestHeaders: Record<string, string> = {
        ...PUBLIC_REQUEST_HEADERS,
      };
      this.applyProtectedCredentialHeader(requestHeaders, credential);

      // Fetch with timeout
      const controller = new AbortController();
      deadline = setTimeout(() => controller.abort(), 30000);

      const { response, finalUrl } = await this.fetchWithPolicyCheckedRedirects(
        url,
        {
          signal: controller.signal,
          headers: requestHeaders,
        },
        "web_fetch",
        !credential.used,
      );

      if (!response.ok) {
        httpFailure = {
          status: response.status,
          responseOrigin: new URL(finalUrl).origin,
          retryAfterMs: parseRetryAfterMs(response.headers),
        };
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const contentType = response.headers.get("content-type") || "";
      const mimeType = contentType.split(";")[0].trim().toLowerCase();
      const unreadable = describeUnreadableContentType(mimeType);
      if (unreadable) {
        await response.body?.cancel();
        throw new Error(unreadable);
      }
      const declaredPdf = mimeType === "application/pdf" || mimeType === "application/x-pdf";
      const mayBePdf =
        declaredPdf ||
        ((mimeType === "" || GENERIC_BINARY_MIME_TYPES.has(mimeType)) &&
          /\.pdf$/i.test(parsedUrl.pathname));
      let body: Uint8Array;
      try {
        body = await readBoundedResponse(
          response,
          mayBePdf ? MAX_PDF_RESPONSE_BYTES : MAX_HTTP_RESPONSE_BYTES,
          "HTTP response",
          controller.signal,
          { truncate: !mayBePdf },
        );
      } catch (error: Any) {
        if (mayBePdf && /exceeds the \d+-byte limit/.test(String(error?.message))) {
          throw new Error(
            `The PDF is larger than ${MAX_PDF_RESPONSE_BYTES / (1024 * 1024)} MB, the web_fetch limit. ${SAVE_TO_WORKSPACE_HINT} and read it with read_file or parse_document.`,
          );
        }
        throw error;
      }
      let content: string;
      let title: string | undefined;

      if (declaredPdf || hasPdfSignature(body)) {
        ({ content, title } = await this.extractPdfContent(body));
      } else if (!isTextLikeMimeType(mimeType) && looksBinary(body)) {
        throw new Error(
          `The URL returned binary content (${mimeType || "no content type"}) that web_fetch cannot read as text. ${SAVE_TO_WORKSPACE_HINT} and use a tool that understands the format.`,
        );
      } else if (contentType.includes("application/json")) {
        // JSON response - format nicely, with fallback to raw text
        const rawText = decodeTextBody(body, contentType, false);
        try {
          const json = JSON.parse(rawText);
          content = JSON.stringify(json, null, 2);
        } catch {
          // Invalid JSON - return raw text
          content = rawText;
        }
        title = "JSON Response";
      } else if (contentType.includes("text/plain")) {
        // Plain text
        content = decodeTextBody(body, contentType, false);
        title = "Plain Text";
      } else {
        // HTML - convert to markdown
        const html = decodeTextBody(body, contentType, true);
        const result = this.htmlToMarkdown(html, selector, includeLinks);
        content = result.content;
        title = result.title;
      }

      // Redact before cutting the window so a secret split across two windows never leaks in part.
      content = redactSecret(content, credentialSecret);
      title = title ? redactSecret(title, credentialSecret) : title;
      const totalLength = content.length;
      if (startChar > totalLength) {
        throw new Error(
          `startChar ${startChar} is past the end of the content (${totalLength} characters).`,
        );
      }
      const end = Math.min(totalLength, startChar + maxLength);
      const truncated = end < totalLength;
      content = content.slice(startChar, end);
      if (truncated) {
        content += `\n\n... [Content truncated] Continue with startChar=${end} (${totalLength} chars total).`;
      }

      // Web content is untrusted: a later agent memory write goes to the inbox (design §7.3).
      recordUntrustedContentRead(this.daemon, this.taskId, "web", url, "web_fetch");

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "web_fetch",
        result: {
          url,
          title,
          contentLength: content.length,
          totalLength,
          startChar,
          truncated,
        },
      });

      return {
        success: true,
        url,
        title,
        content,
        contentLength: content.length,
        totalLength,
        ...(startChar > 0 ? { startChar } : {}),
        truncated,
        ...(truncated ? { nextStartChar: end } : {}),
      };
    } catch (error: Any) {
      const errorMessage = redactSecret(
        error.name === "AbortError" ? "Request timed out" : error.message,
        credentialSecret,
      );

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "web_fetch",
        error: errorMessage,
      });

      return {
        success: false,
        url,
        content: "",
        contentLength: 0,
        error: errorMessage,
        ...httpFailure,
      };
    } finally {
      if (deadline !== undefined) clearTimeout(deadline);
    }
  }

  /**
   * Make an HTTP request like curl - returns raw response
   */
  async httpRequest(input: {
    url: string;
    method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS";
    headers?: Record<string, string>;
    body?: string;
    timeout?: number;
    followRedirects?: boolean;
    maxLength?: number;
    credentialId?: string;
    credentialHeader?: string;
    credentialPrefix?: string;
  }): Promise<{
    success: boolean;
    url: string;
    status: number;
    statusText: string;
    responseOrigin?: string;
    headers: Record<string, string>;
    body: string;
    contentLength: number;
    error?: string;
  }> {
    const {
      url,
      method = "GET",
      headers = {},
      body,
      timeout = 30000,
      followRedirects = true,
      maxLength = 100000,
      credentialId,
      credentialHeader,
      credentialPrefix,
    } = input;
    let credentialSecret: string | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    this.daemon.logEvent(this.taskId, "log", {
      message: `HTTP ${method}: ${url}`,
    });

    try {
      // JSON tool inputs are not guaranteed to conform to the TypeScript
      // signature. Native fetch can coerce arrays into mutating HTTP methods.
      if (typeof method !== "string") {
        throw new Error("HTTP method must be a string.");
      }
      const normalizedUrl = this.normalizeHttpRequestUrl(url);

      // Validate URL
      const parsedUrl = new URL(normalizedUrl);
      if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        throw new Error("Only HTTP and HTTPS URLs are supported");
      }
      const credential = this.resolveProtectedCredential(
        credentialId,
        parsedUrl.toString(),
        credentialHeader,
        credentialPrefix,
      );
      if (credential.used) credentialSecret = credential.secret;

      // Setup abort controller for timeout
      const controller = new AbortController();
      deadline = setTimeout(
        () => controller.abort(),
        Math.min(Math.max(Number(timeout) || 30000, 1), 120000),
      );

      // Default headers
      const requestHeaders: Record<string, string> = {
        ...PUBLIC_REQUEST_HEADERS,
        ...headers,
      };
      this.applyProtectedCredentialHeader(requestHeaders, credential);

      // Make the request
      const { response, finalUrl } = await this.fetchWithPolicyCheckedRedirects(
        normalizedUrl,
        {
          method,
          headers: requestHeaders,
          body: ["POST", "PUT", "PATCH"].includes(method) ? body : undefined,
          signal: controller.signal,
        },
        "http_request",
        followRedirects && !credential.used,
      );

      // Extract response headers
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = redactSecret(value, credentialSecret);
      });

      // Get response body
      let responseBody: string;
      const contentType = response.headers.get("content-type") || "";

      if (method === "HEAD") {
        responseBody = ""; // HEAD requests don't have a body
      } else if (contentType.includes("application/json")) {
        // Try to parse as JSON, fallback to raw text if parsing fails
        const rawText = Buffer.from(
          await readBoundedResponse(
            response,
            MAX_HTTP_RESPONSE_BYTES,
            "HTTP response",
            controller.signal,
          ),
        ).toString("utf8");
        try {
          const json = JSON.parse(rawText);
          responseBody = JSON.stringify(json, null, 2);
        } catch {
          // Invalid JSON - return raw text
          responseBody = rawText;
        }
      } else {
        responseBody = Buffer.from(
          await readBoundedResponse(
            response,
            MAX_HTTP_RESPONSE_BYTES,
            "HTTP response",
            controller.signal,
          ),
        ).toString("utf8");
      }

      // Redact the complete value before cutting a window through an echo.
      responseBody = redactSecret(responseBody, credentialSecret);
      const truncated = responseBody.length > maxLength;
      if (truncated) {
        responseBody = responseBody.substring(0, maxLength) + "\n\n... [Response truncated]";
      }
      if (responseBody) {
        recordUntrustedContentRead(this.daemon, this.taskId, "web", url, "http_request");
      }

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "http_request",
        result: {
          url,
          normalizedUrl: normalizedUrl !== url ? normalizedUrl : undefined,
          method,
          status: response.status,
          contentLength: responseBody.length,
          truncated,
        },
      });

      return {
        success: response.ok,
        url,
        ...(!response.ok ? { responseOrigin: new URL(finalUrl).origin } : {}),
        status: response.status,
        statusText: redactSecret(response.statusText, credentialSecret),
        headers: responseHeaders,
        body: responseBody,
        contentLength: responseBody.length,
      };
    } catch (error: Any) {
      const errorMessage = redactSecret(
        error.name === "AbortError" ? "Request timed out" : error.message,
        credentialSecret,
      );

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "http_request",
        error: errorMessage,
      });

      return {
        success: false,
        url,
        status: 0,
        statusText: "Error",
        headers: {},
        body: "",
        contentLength: 0,
        error: errorMessage,
      };
    } finally {
      if (deadline !== undefined) clearTimeout(deadline);
    }
  }

  private normalizeHttpRequestUrl(rawUrl: string): string {
    const url = String(rawUrl || "").trim();
    for (const prefix of [
      "https://r.jina.ai/http://r.jina.ai/http://",
      "http://r.jina.ai/http://r.jina.ai/http://",
    ]) {
      if (url.startsWith(prefix)) {
        const scheme = prefix.startsWith("http://") ? "http" : "https";
        return `${scheme}://r.jina.ai/http://${url.slice(prefix.length)}`;
      }
    }

    for (const prefix of ["https://r.jina.ai/http://", "http://r.jina.ai/http://"]) {
      if (!url.startsWith(prefix)) continue;
      const proxiedTarget = url.slice(prefix.length);
      if (/^https?:\/\//i.test(proxiedTarget)) {
        throw new Error(
          "Malformed proxied URL: nested absolute target after r.jina.ai/http://. Use a single proxied target host/path.",
        );
      }
    }

    return url;
  }

  /**
   * Extract a fetched PDF's text layer with the same parser read_file uses. Scanned PDFs have no
   * text layer; read_file/parse_document can OCR them once saved, so point there instead. The
   * bytes are untrusted, so they are parsed in a worker under a deadline, heap and text limit.
   */
  private async extractPdfContent(body: Uint8Array): Promise<{ content: string; title: string }> {
    let parsed: Awaited<ReturnType<typeof parsePdfBufferBounded>>;
    try {
      parsed = await parsePdfBufferBounded(body);
    } catch (error: Any) {
      const reason =
        error instanceof PdfParseLimitError
          ? `The PDF is too large or complex for web_fetch to extract (${error.message}).`
          : `The URL returned a PDF whose text could not be extracted (${error?.message || "unknown error"}).`;
      throw new Error(
        `${reason} ${SAVE_TO_WORKSPACE_HINT} and read it with read_file or parse_document.`,
      );
    }
    const pageCount = parsed.numpages
      ? `${parsed.numpages} page${parsed.numpages === 1 ? "" : "s"}`
      : "unknown page count";
    const text = (parsed.text || "")
      .replace(/\r\n/g, "\n")
      .replace(/\u0000/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!text) {
      throw new Error(
        `The PDF (${pageCount}) has no extractable text layer; it may be scanned. ${SAVE_TO_WORKSPACE_HINT} and read it with read_file or parse_document, which can run OCR.`,
      );
    }
    const cut = parsed.textTruncated
      ? `, text cut at ${DEFAULT_PDF_PARSE_LIMITS.maxTextChars} characters (read_file or parse_document on a saved copy reads the rest)`
      : "";
    return {
      content: `[PDF, ${pageCount}${cut}]\n\n${text}`,
      title: parsed.title?.trim() || "PDF Document",
    };
  }

  /**
   * Convert HTML to readable markdown format
   */
  private htmlToMarkdown(
    html: string,
    selector?: string,
    includeLinks: boolean = true,
  ): { content: string; title?: string } {
    // Extract title
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? this.decodeHtmlEntities(titleMatch[1].trim()) : undefined;

    // If selector provided, try to extract that section
    let targetHtml = html;
    if (selector) {
      // Simple selector matching for common patterns
      const selectorPatterns: Record<string, RegExp> = {
        article: /<article[^>]*>([\s\S]*?)<\/article>/gi,
        main: /<main[^>]*>([\s\S]*?)<\/main>/gi,
        ".content": /<[^>]+class="[^"]*content[^"]*"[^>]*>([\s\S]*?)<\/\w+>/gi,
        ".post": /<[^>]+class="[^"]*post[^"]*"[^>]*>([\s\S]*?)<\/\w+>/gi,
        ".article": /<[^>]+class="[^"]*article[^"]*"[^>]*>([\s\S]*?)<\/\w+>/gi,
        "#content": /<[^>]+id="content"[^>]*>([\s\S]*?)<\/\w+>/gi,
        "#main": /<[^>]+id="main"[^>]*>([\s\S]*?)<\/\w+>/gi,
      };

      const pattern = selectorPatterns[selector.toLowerCase()];
      if (pattern) {
        const match = pattern.exec(html);
        if (match) {
          targetHtml = match[1] || match[0];
        }
      }
    }

    // Remove unwanted elements
    targetHtml = targetHtml
      // Remove script tags
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
      // Remove style tags
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
      // Remove noscript tags
      .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, "")
      // Remove nav elements
      .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, "")
      // Remove footer elements
      .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, "")
      // Remove header elements (but keep h1-h6)
      .replace(/<header\b[^<]*(?:(?!<\/header>)<[^<]*)*<\/header>/gi, "")
      // Remove aside elements
      .replace(/<aside\b[^<]*(?:(?!<\/aside>)<[^<]*)*<\/aside>/gi, "")
      // Remove HTML comments
      .replace(/<!--[\s\S]*?-->/g, "")
      // Remove SVG elements
      .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "");

    // Convert HTML to markdown-like text
    let content = targetHtml
      // Headers
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "\n# $1\n")
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "\n## $1\n")
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "\n### $1\n")
      .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, "\n#### $1\n")
      .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, "\n##### $1\n")
      .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, "\n###### $1\n")
      // Paragraphs
      .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, "\n$1\n")
      // Line breaks
      .replace(/<br\s*\/?>/gi, "\n")
      // Bold
      .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
      // Italic
      .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
      // Code blocks
      .replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, "\n```\n$1\n```\n")
      .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "\n```\n$1\n```\n")
      // Inline code
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
      // Blockquotes
      .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, "\n> $1\n")
      // Lists
      .replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, "\n$1\n")
      .replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, "\n$1\n")
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
      // Tables (simplified)
      .replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, "\n$1\n")
      .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, "$1\n")
      .replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, "| $1 ")
      // Horizontal rules
      .replace(/<hr\s*\/?>/gi, "\n---\n")
      // Divs and spans (just extract content)
      .replace(/<div[^>]*>([\s\S]*?)<\/div>/gi, "\n$1\n")
      .replace(/<span[^>]*>([\s\S]*?)<\/span>/gi, "$1");

    // Handle links
    if (includeLinks) {
      content = content.replace(/<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");
    } else {
      content = content.replace(/<a[^>]*>([\s\S]*?)<\/a>/gi, "$1");
    }

    // Handle images (as markdown)
    content = content.replace(/<img[^>]+alt="([^"]*)"[^>]+src="([^"]*)"[^>]*>/gi, "![$1]($2)");
    content = content.replace(/<img[^>]+src="([^"]*)"[^>]+alt="([^"]*)"[^>]*>/gi, "![$2]($1)");
    content = content.replace(/<img[^>]+src="([^"]*)"[^>]*>/gi, "![image]($1)");

    // Remove remaining HTML tags
    content = content.replace(/<[^>]+>/g, "");

    // Decode HTML entities
    content = this.decodeHtmlEntities(content);

    // Clean up whitespace
    content = content
      // Multiple newlines to double newline
      .replace(/\n{3,}/g, "\n\n")
      // Multiple spaces to single space
      .replace(/ {2,}/g, " ")
      // Trim lines
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      // Remove empty lines at start/end
      .trim();

    return { content, title };
  }

  /**
   * Decode HTML entities
   */
  private decodeHtmlEntities(text: string): string {
    const entities: Record<string, string> = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&#39;": "'",
      "&apos;": "'",
      "&nbsp;": " ",
      "&mdash;": "—",
      "&ndash;": "–",
      "&hellip;": "...",
      "&copy;": "(c)",
      "&reg;": "(R)",
      "&trade;": "(TM)",
      "&bull;": "*",
      "&rarr;": "->",
      "&larr;": "<-",
      "&laquo;": "<<",
      "&raquo;": ">>",
    };

    let result = text;
    for (const [entity, char] of Object.entries(entities)) {
      result = result.replace(new RegExp(entity, "g"), char);
    }

    // Handle numeric entities
    result = result.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));
    result = result.replace(/&#x([a-fA-F0-9]+);/g, (_, code) =>
      String.fromCharCode(parseInt(code, 16)),
    );

    return result;
  }
}
