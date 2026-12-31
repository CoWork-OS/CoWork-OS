/**
 * WebSocket Control Plane Server
 *
 * The main WebSocket server that handles client connections, authentication,
 * and message routing for the control plane.
 */

import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import crypto from "crypto";
import {
  CONTROL_PLANE_PROTOCOL_VERSION,
  Frame as _Frame,
  RequestFrame,
  FrameType,
  parseFrame,
  serializeFrame as _serializeFrame,
  createResponseFrame,
  createErrorResponse,
  createEventFrame,
  ErrorCodes,
  Events,
  Methods,
} from "./protocol";
import { AGENT_CARD_PATH } from "../agent-card/agent-card";
import { ControlPlaneClient, ClientRegistry, type ClientScope } from "./client";
import {
  ControlPlaneSettingsManager,
  type ControlPlaneSettings as _ControlPlaneSettings,
} from "./settings";
import {
  startTailscaleExposure,
  stopTailscaleExposure as _stopTailscaleExposure,
  getExposureStatus,
  type TailscaleExposureResult,
} from "../tailscale";
import { getControlPlaneWebUIHtml } from "./web-ui";
import { WebApplication, type WebApplicationMount } from "../../host/web/WebApplication";
import { WEB_API_PATH } from "../../shared/host-api/contracts";

/**
 * Control plane server configuration
 */
export interface ControlPlaneConfig {
  /** Port to listen on (default: 18789) */
  port?: number;
  /** Host to bind to (default: 127.0.0.1) */
  host?: string;
  /**
   * Whether to trust proxy headers like X-Forwarded-For when determining a client's remote address.
   *
   * Default: false (safer). Enable only when you run the Control Plane behind a trusted reverse proxy
   * (and you control header injection).
   */
  trustProxy?: boolean;
  /** Authentication token */
  token: string;
  /** Handshake timeout in milliseconds (default: 10000) */
  handshakeTimeoutMs?: number;
  /** Heartbeat interval in milliseconds (default: 30000) */
  heartbeatIntervalMs?: number;
  /** Cleanup interval in milliseconds for disconnected clients (default: 60000) */
  cleanupIntervalMs?: number;
  /** Maximum payload size in bytes (default: 10MB) */
  maxPayloadBytes?: number;
  /** Explicit browser origins allowed to connect over WebSocket */
  allowedOrigins?: string[];
  /** Maximum failed auth attempts before temporary ban (default: 5) */
  maxAuthAttempts?: number;
  /** Auth ban duration in milliseconds (default: 300000 = 5 minutes) */
  authBanDurationMs?: number;
  /** Event handler for server events */
  onEvent?: (event: ControlPlaneServerEvent) => void;
  /** Optional explicit browser app host. Omission keeps the browser API disabled. */
  webApplication?: WebApplication;
  /**
   * CoWork's agent card for `/.well-known/agent-card.json` (WP16); null or omitted answers 404.
   * Called per request, so turning publishing off takes effect at once.
   */
  getAgentCard?: () => Promise<unknown | null> | unknown | null;
}

/**
 * Server events emitted for monitoring
 */
export interface ControlPlaneServerEvent {
  action:
    | "started"
    | "stopped"
    | "client_connected"
    | "client_disconnected"
    | "client_authenticated"
    | "request"
    | "error";
  timestamp: number;
  clientId?: string;
  method?: string;
  error?: string;
  details?: unknown;
}

function isLoopbackBindHost(host: string): boolean {
  const normalizedHost = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  return (
    normalizedHost === "localhost" || normalizedHost === "127.0.0.1" || normalizedHost === "::1"
  );
}

/**
 * Method handler function signature
 */
export type MethodHandler = (client: ControlPlaneClient, params?: unknown) => Promise<unknown>;

/**
 * WebSocket Control Plane Server
 */
export class ControlPlaneServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private clients: ClientRegistry;
  private config: Required<Omit<ControlPlaneConfig, "webApplication" | "getAgentCard">>;
  private readonly getAgentCard: ControlPlaneConfig["getAgentCard"];
  private methods: Map<string, MethodHandler> = new Map();
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private cleanupInterval: NodeJS.Timeout | null = null;
  private tailscaleCleanup: (() => Promise<void>) | null = null;
  private webApplication?: WebApplication;
  private webApplicationMount: WebApplicationMount | null = null;

  // Rate limiting for auth attempts: Map<remoteAddress, { attempts: number, bannedUntil?: number }>
  private authAttempts: Map<string, { attempts: number; bannedUntil?: number }> = new Map();

  constructor(config: ControlPlaneConfig) {
    this.webApplication = config.webApplication;
    this.getAgentCard = config.getAgentCard;
    this.config = {
      port: config.port ?? 18789,
      host: config.host ?? "127.0.0.1",
      trustProxy: config.trustProxy ?? false,
      token: config.token,
      handshakeTimeoutMs: config.handshakeTimeoutMs ?? 10000,
      heartbeatIntervalMs: config.heartbeatIntervalMs ?? 30000,
      cleanupIntervalMs: config.cleanupIntervalMs ?? 60000,
      maxPayloadBytes: config.maxPayloadBytes ?? 10 * 1024 * 1024,
      allowedOrigins: config.allowedOrigins ?? [],
      maxAuthAttempts: config.maxAuthAttempts ?? 5,
      authBanDurationMs: config.authBanDurationMs ?? 5 * 60 * 1000, // 5 minutes
      onEvent: config.onEvent ?? (() => {}),
    };

    this.clients = new ClientRegistry();
    this.registerBuiltinMethods();
  }

  /**
   * Check if the server is running
   */
  get isRunning(): boolean {
    return this.httpServer !== null && this.wss !== null;
  }

  /** Checkout acceptance belongs to the local CLI, never to a web or proxy session. */
  isLocalCheckoutClient(client: ControlPlaneClient): boolean {
    const host = this.getAddress()?.host;
    return (
      !!host &&
      isLoopbackBindHost(host) &&
      !this.config.trustProxy &&
      !getExposureStatus().active &&
      !client.info.origin &&
      ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(client.info.remoteAddress)
    );
  }

  /**
   * Get server address
   */
  getAddress(): { host: string; port: number; wsUrl: string } | null {
    if (!this.httpServer) return null;
    const addr = this.httpServer.address();
    if (typeof addr === "string" || !addr) return null;

    return {
      host: addr.address,
      port: addr.port,
      wsUrl: `ws://${addr.address}:${addr.port}`,
    };
  }

  /**
   * Start the control plane server
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      console.info("[ControlPlane] Server already running");
      return;
    }

    this.httpServer = http.createServer((req, res) => {
      void (async () => {
        if (this.webApplicationMount && (await this.webApplicationMount.handleRequest(req, res)))
          return;

        // Minimal web UI (headless dashboard)
        if ((req.url === "/" || req.url === "/ui") && req.method === "GET") {
          const html = getControlPlaneWebUIHtml();
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            // Keep this intentionally strict while allowing the single inline script/style used by the UI.
            "Content-Security-Policy": [
              "default-src 'none'",
              "style-src 'unsafe-inline'",
              "script-src 'unsafe-inline'",
              "connect-src 'self' ws: wss:",
              "img-src 'self' data:",
              "base-uri 'none'",
              "form-action 'none'",
              "frame-ancestors 'none'",
            ].join("; "),
          });
          res.end(html);
          return;
        }

        // CoWork's agent card (WP16): public metadata, served only while publishing is on.
        if ((req.url || "").split("?")[0] === AGENT_CARD_PATH) {
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Method not allowed" }));
            return;
          }
          const card = this.getAgentCard ? await this.getAgentCard() : null;
          if (!card) {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Not found" }));
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "max-age=300",
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(req.method === "HEAD" ? undefined : JSON.stringify(card));
          return;
        }

        // Health check endpoint
        if (req.url === "/health" && req.method === "GET") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "ok",
              timestamp: Date.now(),
              clients: this.clients.count,
            }),
          );
          return;
        }

        // Return 404 for other HTTP requests
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
      })().catch((error) => {
        console.error("[ControlPlane] HTTP request failed:", error);
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ error: "Internal server error" }));
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    if (this.webApplication?.enabled) {
      try {
        this.mountWebApplication();
      } catch (error) {
        this.httpServer = null;
        throw error;
      }
    }

    return new Promise((resolve, reject) => {
      const server = this.httpServer!;
      // Create WebSocket server
      this.wss = new WebSocketServer({
        noServer: true,
        maxPayload: this.config.maxPayloadBytes,
      });

      // Handle new connections
      this.wss.on("connection", (socket, request) => {
        this.handleConnection(socket, request);
      });

      this.wss.on("error", (error) => {
        console.error("[ControlPlane] WebSocket server error:", error);
        this.emitEvent({ action: "error", timestamp: Date.now(), error: String(error) });
      });

      server.on("upgrade", (request, socket, head) => {
        let pathname: string;
        try {
          pathname = new URL(request.url || "/", "http://control-plane.invalid").pathname;
        } catch {
          socket.destroy();
          return;
        }

        // The browser app's sockets: its API and computers' live screens.
        if (pathname.startsWith(`${WEB_API_PATH}/`)) {
          const mount = this.webApplicationMount;
          if (!mount) {
            rejectUpgrade(socket, 404, "Browser application is disabled");
            return;
          }
          void mount
            .handleUpgrade(request, socket, head)
            .then((handled) => {
              if (!handled) rejectUpgrade(socket, 404, "Not Found");
            })
            .catch((error) => {
              console.error("[ControlPlane] Browser WebSocket upgrade failed:", error);
              socket.destroy();
            });
          return;
        }

        // Keep the existing native Control Plane WebSocket handshake and protocol on its root listener.
        const nativeWss = this.wss;
        if (!nativeWss) {
          socket.destroy();
          return;
        }
        nativeWss.handleUpgrade(request, socket, head, (webSocket) => {
          nativeWss.emit("connection", webSocket, request);
        });
      });

      let listening = false;
      let retriedWithDynamicLoopbackPort = false;
      const onListening = () => {
        listening = true;
        const address = this.httpServer?.address();
        if (address && typeof address !== "string") {
          this.config.port = address.port;
        }
        console.info(
          `[ControlPlane] Server listening on ws://${this.config.host}:${this.config.port}`,
        );
        this.emitEvent({ action: "started", timestamp: Date.now() });

        // Start heartbeat interval
        this.startHeartbeat();

        // Start cleanup interval
        this.startCleanup();

        resolve();
      };
      server.on("error", (error: NodeJS.ErrnoException) => {
        if (
          !listening &&
          !retriedWithDynamicLoopbackPort &&
          error.code === "EADDRINUSE" &&
          this.config.port > 0 &&
          isLoopbackBindHost(this.config.host)
        ) {
          retriedWithDynamicLoopbackPort = true;
          const requestedPort = this.config.port;
          this.config.port = 0;
          console.warn(
            `[ControlPlane] Loopback port ${requestedPort} is already in use; retrying on an OS-assigned port`,
          );
          // The first listen() already registered onListening for the
          // "listening" event; passing it again would run it twice.
          server.listen(this.config.port, this.config.host);
          return;
        }

        console.error("[ControlPlane] HTTP server error:", error);
        this.emitEvent({ action: "error", timestamp: Date.now(), error: String(error) });
        if (!listening) {
          reject(error);
          this.httpServer = null;
          const failedWss = this.wss;
          this.wss = null;
          if (failedWss) failedWss.close();
          const failedMount = this.webApplicationMount;
          this.webApplicationMount = null;
          if (failedMount) void failedMount.close();
        }
      });

      // Bind the configured port first. If another local service owns it, the
      // loopback-only fallback below asks the OS for an unused port atomically.
      server.listen(this.config.port, this.config.host, onListening);
    });
  }

  /** Enable or disable the browser app after Control Plane startup. */
  async setWebApplication(webApplication?: WebApplication): Promise<void> {
    if (this.webApplicationMount) await this.webApplicationMount.close();
    this.webApplicationMount = null;
    this.webApplication = webApplication;
    this.mountWebApplication();
  }

  private mountWebApplication(): void {
    const server = this.httpServer;
    if (!server || !this.webApplication?.enabled) return;
    this.webApplicationMount = this.webApplication.mount({
      audience: "control-plane",
      listenerHost: this.config.host,
      getListenerPort: () => {
        const address = server.address();
        return address && typeof address !== "string" ? address.port : undefined;
      },
    });
  }

  /**
   * Start with Tailscale exposure
   */
  async startWithTailscale(): Promise<TailscaleExposureResult | null> {
    const settings = ControlPlaneSettingsManager.loadSettings();

    // Start the WebSocket server first
    await this.start();

    // If Tailscale is configured, start exposure
    if (settings.tailscale.mode !== "off") {
      const result = await startTailscaleExposure({
        mode: settings.tailscale.mode,
        port: this.config.port,
        resetOnExit: settings.tailscale.resetOnExit,
        log: (msg) => console.log(msg),
        warn: (msg) => console.warn(msg),
      });

      if (result.cleanup) {
        this.tailscaleCleanup = result.cleanup;
      }

      return result;
    }

    return null;
  }

  /**
   * Stop the control plane server
   */
  async stop(): Promise<void> {
    // Stop heartbeat
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    // Stop cleanup
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    // Cleanup Tailscale
    if (this.tailscaleCleanup) {
      await this.tailscaleCleanup();
      this.tailscaleCleanup = null;
    }

    // Broadcast shutdown event
    this.clients.broadcast(Events.SHUTDOWN, { reason: "Server stopping" });

    // Close all client connections
    this.clients.closeAll(1001, "Server shutting down");

    if (this.webApplicationMount) {
      await this.webApplicationMount.close();
      this.webApplicationMount = null;
    }

    // Close WebSocket server
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }

    // Close HTTP server
    if (this.httpServer) {
      return new Promise((resolve) => {
        this.httpServer!.close(() => {
          console.info("[ControlPlane] Server stopped");
          this.emitEvent({ action: "stopped", timestamp: Date.now() });
          this.httpServer = null;
          resolve();
        });
      });
    }
  }

  /**
   * Register a method handler
   */
  registerMethod(method: string, handler: MethodHandler): void {
    this.methods.set(method, handler);
  }

  /**
   * Get server status
   */
  getStatus(): {
    running: boolean;
    address: ReturnType<ControlPlaneServer["getAddress"]>;
    clients: ReturnType<ClientRegistry["getStatus"]>;
    tailscale: ReturnType<typeof getExposureStatus>;
  } {
    return {
      running: this.isRunning,
      address: this.getAddress(),
      clients: this.clients.getStatus(),
      tailscale: getExposureStatus(),
    };
  }

  /**
   * Broadcast an event to all authenticated clients
   */
  broadcast(event: string, payload?: unknown): number {
    return this.clients.broadcast(event, payload);
  }

  /**
   * Broadcast an event to all authenticated operator clients.
   */
  broadcastToOperators(event: string, payload?: unknown): number {
    return this.clients.broadcastToOperators(event, payload);
  }

  // ===== Private Methods =====

  /**
   * Handle a new WebSocket connection
   */
  private handleConnection(socket: WebSocket, request: http.IncomingMessage): void {
    const origin = request.headers["origin"];
    const originValue =
      typeof origin === "string" ? origin : Array.isArray(origin) ? origin[0] : undefined;
    if (!this.isOriginAllowed(originValue, request.headers.host)) {
      console.warn(`[ControlPlane] Rejected WebSocket origin: ${originValue || "none"}`);
      socket.close(1008, "Origin not allowed");
      return;
    }

    const remoteAddress = (() => {
      if (this.config.trustProxy) {
        const xff = request.headers["x-forwarded-for"];
        const raw = typeof xff === "string" ? xff : Array.isArray(xff) ? xff[0] : undefined;
        const parsed = raw?.split(",")[0]?.trim();
        if (parsed) return parsed;
      }
      return request.socket.remoteAddress || "unknown";
    })();
    const userAgent = request.headers["user-agent"];

    const client = new ControlPlaneClient(socket, remoteAddress, userAgent, originValue);
    this.clients.add(client);

    console.info(`[ControlPlane] Client connected: ${client.id} from ${remoteAddress}`);
    this.emitEvent({
      action: "client_connected",
      timestamp: Date.now(),
      clientId: client.id,
    });

    // Send challenge
    client.sendChallenge();

    // Set handshake timeout
    const handshakeTimeout = setTimeout(() => {
      if (!client.isAuthenticated) {
        console.warn(`[ControlPlane] Handshake timeout for client ${client.id}`);
        client.close(4008, "Handshake timeout");
      }
    }, this.config.handshakeTimeoutMs);

    // Handle messages
    socket.on("message", async (data) => {
      try {
        const message = data.toString();
        await this.handleMessage(client, message);
      } catch (error) {
        console.error(`[ControlPlane] Message handling error:`, error);
      }
    });

    // Handle close
    socket.on("close", (code, reason) => {
      clearTimeout(handshakeTimeout);

      console.info(`[ControlPlane] Client disconnected: ${client.id} (code: ${code})`);

      this.clients.remove(client.id);
      this.emitEvent({
        action: "client_disconnected",
        timestamp: Date.now(),
        clientId: client.id,
        details: { code, reason: reason.toString() },
      });
    });

    // Handle error
    socket.on("error", (error) => {
      console.error(`[ControlPlane] Client error (${client.id}):`, error);
    });
  }

  /**
   * Handle an incoming message from a client
   */
  private async handleMessage(client: ControlPlaneClient, message: string): Promise<void> {
    const frame = parseFrame(message);

    if (!frame) {
      console.warn(`[ControlPlane] Invalid frame from ${client.id}`);
      return;
    }

    client.updateActivity();

    // Only handle request frames
    if (frame.type !== FrameType.Request) {
      return;
    }

    const request = frame as RequestFrame;

    // Handle connect method (authentication)
    if (request.method === Methods.CONNECT) {
      await this.handleConnect(client, request);
      return;
    }

    // All other methods require authentication
    if (!client.isAuthenticated) {
      client.send(
        createErrorResponse(request.id, ErrorCodes.UNAUTHORIZED, "Authentication required"),
      );
      return;
    }

    // Route to method handler
    await this.handleRequest(client, request);
  }

  private isOriginAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
    if (!origin) return true;
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      return false;
    }

    const normalizedOrigin = `${parsedOrigin.protocol}//${parsedOrigin.host}`;
    const configured = this.config.allowedOrigins
      .map((entry) => {
        try {
          const parsed = new URL(entry);
          return `${parsed.protocol}//${parsed.host}`;
        } catch {
          return "";
        }
      })
      .filter(Boolean);
    if (configured.includes(normalizedOrigin)) return true;

    const normalizedHost = String(hostHeader || "")
      .trim()
      .toLowerCase();
    if (!normalizedHost) return false;
    return parsedOrigin.host.toLowerCase() === normalizedHost;
  }

  /**
   * Handle connect/authentication request
   */
  private async handleConnect(client: ControlPlaneClient, request: RequestFrame): Promise<void> {
    const remoteAddress = client.info.remoteAddress;

    // Check if IP is banned due to too many failed attempts
    const authRecord = this.authAttempts.get(remoteAddress);
    if (authRecord?.bannedUntil && authRecord.bannedUntil > Date.now()) {
      const remainingMs = authRecord.bannedUntil - Date.now();
      console.warn(
        `[ControlPlane] Auth blocked for ${remoteAddress}: banned for ${Math.ceil(remainingMs / 1000)}s`,
      );
      client.send(
        createErrorResponse(
          request.id,
          ErrorCodes.UNAUTHORIZED,
          `Too many failed attempts. Try again in ${Math.ceil(remainingMs / 1000)} seconds.`,
        ),
      );
      client.close(4029, "Rate limited");
      return;
    }

    const params = request.params as
      | {
          token?: string;
          deviceName?: string;
          nonce?: string;
          role?: string;
        }
      | undefined;

    const requestedRole = params?.role;
    if (requestedRole === "node") {
      // Older mobile companion apps connect with the retired "node" role.
      client.reject();
      client.send(
        createErrorResponse(
          request.id,
          ErrorCodes.UNAUTHORIZED,
          "Mobile companions have been discontinued in CoWork OS",
        ),
      );
      client.close(4001, "Mobile companions discontinued");
      return;
    }
    if (requestedRole !== undefined && requestedRole !== "operator") {
      this.recordFailedAuth(remoteAddress);
      client.reject();
      client.send(createErrorResponse(request.id, ErrorCodes.UNAUTHORIZED, "Invalid role"));
      client.close(4001, "Authentication failed");
      return;
    }

    const providedToken = params?.token || "";
    if (!this.verifyToken(providedToken, this.config.token)) {
      // Track failed attempt
      this.recordFailedAuth(remoteAddress);

      client.reject();
      client.send(createErrorResponse(request.id, ErrorCodes.UNAUTHORIZED, "Invalid token"));
      client.close(4001, "Authentication failed");
      return;
    }

    // Clear auth attempts on success
    this.authAttempts.delete(remoteAddress);

    // Authenticate as operator with admin scope
    const scopes: ClientScope[] = ["admin"];
    client.authenticate(scopes, params?.deviceName);

    console.info(
      `[ControlPlane] Client authenticated: ${client.id} (${params?.deviceName || "unnamed"})`,
    );
    this.emitEvent({
      action: "client_authenticated",
      timestamp: Date.now(),
      clientId: client.id,
      details: { deviceName: params?.deviceName, role: "operator" },
    });

    // Send success response
    client.send(
      createResponseFrame(request.id, {
        clientId: client.id,
        role: "operator",
        scopes,
        protocolVersion: CONTROL_PLANE_PROTOCOL_VERSION,
      }),
    );

    // Send connect success event
    client.sendEvent(Events.CONNECT_SUCCESS, {
      clientId: client.id,
      serverVersion: "1.0.0",
    });
  }

  /**
   * Record a failed authentication attempt for rate limiting
   */
  private recordFailedAuth(remoteAddress: string): void {
    const record = this.authAttempts.get(remoteAddress) || { attempts: 0 };
    record.attempts++;

    if (record.attempts >= this.config.maxAuthAttempts) {
      record.bannedUntil = Date.now() + this.config.authBanDurationMs;
      console.warn(
        `[ControlPlane] IP ${remoteAddress} banned for ${this.config.authBanDurationMs / 1000}s after ${record.attempts} failed attempts`,
      );
    }

    this.authAttempts.set(remoteAddress, record);
  }

  /**
   * Handle an authenticated request
   */
  private async handleRequest(client: ControlPlaneClient, request: RequestFrame): Promise<void> {
    const handler = this.methods.get(request.method);

    this.emitEvent({
      action: "request",
      timestamp: Date.now(),
      clientId: client.id,
      method: request.method,
    });

    if (!handler) {
      client.send(
        createErrorResponse(
          request.id,
          ErrorCodes.UNKNOWN_METHOD,
          `Unknown method: ${request.method}`,
        ),
      );
      return;
    }

    try {
      const result = await handler(client, request.params);
      client.send(createResponseFrame(request.id, result));
    } catch (error: Any) {
      console.error(`[ControlPlane] Method error (${request.method}):`, error);
      const code =
        typeof error?.code === "string" &&
        (Object.values(ErrorCodes) as string[]).includes(error.code)
          ? (error.code as Any)
          : ErrorCodes.METHOD_FAILED;
      client.send(
        createErrorResponse(
          request.id,
          code,
          error?.message || "Method execution failed",
          error.details,
        ),
      );
    }
  }

  /**
   * Verify authentication token
   */
  private verifyToken(provided: string, expectedToken: string): boolean {
    if (!expectedToken || !provided) return false;

    const expected = Buffer.from(expectedToken);
    const actual = Buffer.from(provided);
    if (expected.length !== actual.length) return false;

    return crypto.timingSafeEqual(expected, actual);
  }

  /**
   * Register built-in method handlers
   */
  private registerBuiltinMethods(): void {
    // Ping/health check
    this.registerMethod(Methods.PING, async () => ({
      pong: true,
      timestamp: Date.now(),
    }));

    this.registerMethod(Methods.HEALTH, async () => ({
      status: "ok",
      timestamp: Date.now(),
      uptime: process.uptime(),
    }));

    // Status
    this.registerMethod(Methods.STATUS, async (client) => {
      this.requireScope(client, "read");
      return this.getStatus();
    });
  }

  private requireScope(client: ControlPlaneClient, scope: ClientScope): void {
    if (!client.hasScope(scope)) {
      throw {
        code: ErrorCodes.UNAUTHORIZED,
        message: `Missing required scope: ${scope}`,
      };
    }
  }

  /**
   * Start heartbeat interval
   */
  private startHeartbeat(): void {
    this.heartbeatInterval = setInterval(() => {
      const event = createEventFrame(Events.HEARTBEAT, {
        timestamp: Date.now(),
        clients: this.clients.count,
      });

      for (const client of this.clients.getAuthenticated()) {
        client.send(event);
        client.updateHeartbeat();
      }
    }, this.config.heartbeatIntervalMs);
  }

  /**
   * Start cleanup interval
   */
  private startCleanup(): void {
    this.cleanupInterval = setInterval(() => {
      const removed = this.clients.cleanup();
      if (removed > 0) {
        console.info(`[ControlPlane] Cleaned up ${removed} disconnected clients`);
      }

      // Also clean up expired auth bans
      const now = Date.now();
      for (const [ip, record] of this.authAttempts) {
        if (record.bannedUntil && record.bannedUntil < now) {
          this.authAttempts.delete(ip);
        }
      }
    }, this.config.cleanupIntervalMs);
  }

  /**
   * Emit a server event
   */
  private emitEvent(event: ControlPlaneServerEvent): void {
    if (this.config.onEvent) {
      try {
        this.config.onEvent(event);
      } catch (error) {
        console.error("[ControlPlane] Event handler error:", error);
      }
    }
  }
}

function rejectUpgrade(socket: import("stream").Duplex, statusCode: number, message: string): void {
  if (socket.destroyed) return;
  const safeMessage = message.replace(/[\r\n]/g, " ");
  socket.end(
    `HTTP/1.1 ${statusCode} ${http.STATUS_CODES[statusCode] || "Error"}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(safeMessage)}\r\n\r\n${safeMessage}`,
  );
}
