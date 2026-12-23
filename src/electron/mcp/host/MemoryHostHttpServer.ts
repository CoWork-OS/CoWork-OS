/**
 * The loopback memory endpoint (docs/linked-memory-design.md §5): `POST /mcp` on 127.0.0.1,
 * beside the CoWork tool host (MCPHostServer) but separate from it, so a memory token can never
 * reach CoWork's tools. Every request needs `Authorization: Bearer <token>` with a token created
 * in Settings > Memory; the token decides the client's name, workspace scope and history
 * opt-in. Tokens are checked against stored hashes in constant time (MemoryHostTokenStore), so a
 * revoked token fails on its next request. Host and Origin must be loopback (DNS rebinding).
 */
import * as http from "node:http";
import { readBearerToken } from "../../utils/webhook-auth";
import { createLogger } from "../../utils/logger";
import { MCP_ERROR_CODES } from "../types";
import type { MemoryHostTokenView } from "../../../shared/memory-host-types";
import {
  MEMORY_HOST_MAX_MESSAGE_BYTES,
  MemoryHostSession,
  type MemoryHostRpcProvider,
} from "./memory-host-protocol";

const logger = createLogger("MemoryHostHttp");

export interface MemoryHostHttpDeps {
  /** The token a bearer value belongs to, or null (missing, wrong or revoked). */
  verifyToken(token: string | null): MemoryHostTokenView | null;
  /** Record that the token was used (throttled by the store). */
  touchToken?(id: string): void;
  /** A provider for the token's client. */
  providerFor(token: MemoryHostTokenView): MemoryHostRpcProvider;
  /** Requests per token per window (tests); defaults to MEMORY_HOST_RATE_LIMIT. */
  rateLimit?: { max: number; windowMs: number };
  now?: () => number;
}

/** A burst of 60 requests a minute per token: plenty for an agent, a cap on a runaway loop. */
export const MEMORY_HOST_RATE_LIMIT = { max: 60, windowMs: 60_000 };
/** Milliseconds a client has to send its headers and body before the socket is closed. */
export const MEMORY_HOST_REQUEST_TIMEOUT_MS = 5_000;

export function isLoopbackHost(hostHeader: string | undefined): boolean {
  // A missing Host header is allowed (some clients omit it); the token is still required.
  if (!hostHeader) return true;
  const host = hostHeader.trim().toLowerCase();
  return (
    host === "localhost" ||
    host.startsWith("localhost:") ||
    host === "127.0.0.1" ||
    host.startsWith("127.0.0.1:") ||
    host === "[::1]" ||
    host.startsWith("[::1]:")
  );
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).host);
  } catch {
    return false;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function rpcError(code: number, message: string): unknown {
  return { jsonrpc: "2.0", id: 0, error: { code, message } };
}

export class MemoryHostHttpServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private lastError: string | null = null;
  /** Request times per token id within the current window. */
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly deps: MemoryHostHttpDeps) {}

  /** Count a request for the token; false when it is over the limit. */
  private allow(tokenId: string): boolean {
    const { max, windowMs } = this.deps.rateLimit ?? MEMORY_HOST_RATE_LIMIT;
    const now = (this.deps.now ?? Date.now)();
    const times = (this.recent.get(tokenId) ?? []).filter((at) => now - at < windowMs);
    if (times.length >= max) {
      this.recent.set(tokenId, times);
      return false;
    }
    times.push(now);
    this.recent.set(tokenId, times);
    return true;
  }

  isRunning(): boolean {
    return this.server !== null;
  }

  getPort(): number | null {
    return this.port;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  /** Listen on 127.0.0.1 only. A port in use is reported, not thrown, so startup goes on. */
  async start(port: number): Promise<boolean> {
    if (this.server) return true;
    const server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    // A slow or stalled client cannot hold a socket open.
    server.requestTimeout = MEMORY_HOST_REQUEST_TIMEOUT_MS;
    server.headersTimeout = MEMORY_HOST_REQUEST_TIMEOUT_MS;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      this.lastError =
        code === "EADDRINUSE"
          ? `Port ${port} is in use by another program.`
          : `Could not listen on port ${port}.`;
      logger.warn(`Memory endpoint did not start: ${this.lastError}`);
      return false;
    }
    const address = server.address();
    this.port = address && typeof address === "object" ? address.port : port;
    this.server = server;
    this.lastError = null;
    logger.info(`Memory endpoint on http://127.0.0.1:${this.port}/mcp`);
    return true;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.port = null;
    this.recent.clear();
    if (!server) return;
    // close() waits for open connections, so they are cut first: a stalled client must not
    // hold up quitting.
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      if (req.method !== "POST" || (req.url ?? "").split("?")[0] !== "/mcp") {
        sendJson(res, 404, { error: "Not found" });
        return;
      }
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
      if (!isLoopbackHost(req.headers.host) || (origin && !isLoopbackOrigin(origin))) {
        sendJson(res, 403, rpcError(MCP_ERROR_CODES.INVALID_REQUEST, "Forbidden"));
        return;
      }
      const token = this.deps.verifyToken(readBearerToken(req.headers.authorization));
      if (!token) {
        res.setHeader("www-authenticate", 'Bearer realm="cowork-memory"');
        sendJson(res, 401, rpcError(MCP_ERROR_CODES.INVALID_REQUEST, "Unauthorized"));
        return;
      }
      if (!this.allow(token.id)) {
        const { windowMs } = this.deps.rateLimit ?? MEMORY_HOST_RATE_LIMIT;
        res.setHeader("retry-after", String(Math.ceil(windowMs / 1000)));
        sendJson(res, 429, rpcError(MCP_ERROR_CODES.INVALID_REQUEST, "Too many requests"));
        return;
      }
      const body = await readBody(req);
      if (body === null) {
        sendJson(res, 413, rpcError(MCP_ERROR_CODES.INVALID_REQUEST, "Message too large"));
        return;
      }
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        sendJson(res, 400, rpcError(MCP_ERROR_CODES.PARSE_ERROR, "Parse error"));
        return;
      }
      this.deps.touchToken?.(token.id);
      const session = new MemoryHostSession(this.deps.providerFor(token), { stateless: true });
      const response = await session.handle(message);
      if (!response) {
        res.writeHead(202).end();
        return;
      }
      sendJson(res, 200, response);
    } catch (error) {
      logger.warn("Memory endpoint request failed:", error);
      if (!res.headersSent) {
        sendJson(res, 500, rpcError(MCP_ERROR_CODES.INTERNAL_ERROR, "Internal error"));
      }
    }
  }
}

function readBody(req: http.IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MEMORY_HOST_MAX_MESSAGE_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(tooLarge ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
