/**
 * Remote Gateway Client
 *
 * WebSocket client for connecting to a remote Control Plane server.
 * Supports SSH tunnel, Tailscale, or direct network connections.
 */

import WebSocket from "ws";
import crypto from "crypto";
import tls from "tls";
import type {
  RemoteGatewayConfig,
  RemoteGatewayStatus,
  RemoteGatewayConnectionState,
} from "../../shared/types";
import {
  CONTROL_PLANE_PROTOCOL_VERSION,
  ErrorCodes,
  parseFrame,
  serializeFrame,
  FrameType,
  Methods,
  type RequestFrame,
  type ResponseFrame,
  type EventFrame,
  type ErrorShape,
} from "./protocol";
import { remoteConnectionStopAdvice } from "../../shared/remote-connection";
import { ConnectionStoppedError, Reconnector } from "./reconnector";

const HEARTBEAT_INTERVAL_MS = 30_000;
/** Pings in a row that nothing at all came back for; after this many the connection is dead. */
const MAX_SILENT_PINGS = 2;
const CONNECT_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 10_000;

/**
 * Create a request frame with numeric ID for tracking
 */
function createRequest(id: number, method: string, params?: unknown): RequestFrame {
  return {
    type: FrameType.Request,
    id: String(id),
    method,
    params,
  };
}

/**
 * Remote gateway client options
 */
export interface RemoteGatewayClientOptions extends RemoteGatewayConfig {
  /** Callback for connection state changes */
  onStateChange?: (state: RemoteGatewayConnectionState, error?: string) => void;
  /** Callback for events from the remote gateway */
  onEvent?: (event: string, payload: unknown) => void;
  /** Callback for responses to requests */
  onResponse?: (id: number, result: unknown, error?: { code: string; message: string }) => void;
}

/**
 * Build a `checkServerIdentity` callback that pins the peer certificate to
 * `expectedFingerprint` (SHA-256, with or without colons, any case).
 *
 * Node's contract for this callback is: return an Error to REJECT, and
 * undefined to ACCEPT. Returning a boolean inverts both outcomes — `false` is
 * falsy and reads as success, so a mismatched certificate would be accepted.
 *
 * Supplying this option also replaces Node's default hostname/SAN check
 * entirely, so we must invoke `tls.checkServerIdentity` ourselves first.
 * Otherwise enabling pinning would *weaken* verification rather than add to it.
 */
export function pinnedServerIdentity(
  expectedFingerprint: string,
): (hostname: string, cert: tls.PeerCertificate) => Error | undefined {
  const expected = expectedFingerprint.toLowerCase().replace(/:/g, "");
  return (hostname, cert) => {
    const hostnameError = tls.checkServerIdentity(hostname, cert);
    if (hostnameError) return hostnameError;

    const actual = String(cert?.fingerprint256 || "")
      .toLowerCase()
      .replace(/:/g, "");
    if (!actual) {
      return new ConnectionStoppedError(
        "certificate",
        "Control Plane certificate has no SHA-256 fingerprint to pin against",
      );
    }
    if (actual !== expected) {
      return new ConnectionStoppedError(
        "certificate",
        "Control Plane certificate fingerprint does not match the pinned value. " +
          "Update the pinned fingerprint if the server certificate was rotated.",
      );
    }
    return undefined;
  };
}

/**
 * Bridge our tls-correct callback onto ws's option type.
 *
 * `@types/ws` declares `checkServerIdentity?(servername: string, cert: CertMeta): boolean`,
 * but ws does not call this itself — it forwards the whole options object to
 * `tls.connect`, where the parameter is a `PeerCertificate` and the contract is
 * "return an Error to reject, undefined to accept". Following the declared
 * boolean signature is what made the original pinning logic accept every
 * mismatched certificate, so the cast is deliberate: the runtime contract wins
 * over the (incorrect) type declaration.
 */
function asWsCheckServerIdentity(
  callback: (hostname: string, cert: tls.PeerCertificate) => Error | undefined,
): NonNullable<WebSocket.ClientOptions["checkServerIdentity"]> {
  return callback as unknown as NonNullable<WebSocket.ClientOptions["checkServerIdentity"]>;
}

/** The answer to the sign-in request, when it was not "yes". */
function connectRejection(error: ErrorShape | undefined): Error {
  const message = error?.message || "Authentication failed";
  // The host blocks an address for a while after several wrong tokens. That passes by itself.
  if (error?.code === ErrorCodes.UNAUTHORIZED && !/too many/i.test(message)) {
    return new ConnectionStoppedError("token", remoteConnectionStopAdvice("token"));
  }
  // A host that does not know the sign-in request speaks another protocol.
  if (error?.code === ErrorCodes.UNKNOWN_METHOD || error?.code === ErrorCodes.INVALID_PARAMS) {
    return new ConnectionStoppedError("version", remoteConnectionStopAdvice("version"));
  }
  return new Error(message);
}

/**
 * The WebSocket could not be opened. Only an answer that names the protocol itself is final:
 * a hotel or office network can answer 403, 404 or a redirect for a computer that is simply out
 * of reach, and a proxy says 502 while the host restarts.
 */
function openFailure(error: Error): Error {
  return /Unexpected server response: (?:426|505)\b/.test(error.message)
    ? new ConnectionStoppedError("version", remoteConnectionStopAdvice("version"))
    : error;
}

/**
 * Remote Gateway Client
 * Connects to a Control Plane server hosted elsewhere
 */
export class RemoteGatewayClient {
  private ws: WebSocket | null = null;
  private config: RemoteGatewayClientOptions;
  private state: RemoteGatewayConnectionState = "disconnected";
  private clientId: string | null = null;
  private scopes: string[] = [];
  private connectedAt: number | null = null;
  private lastActivityAt: number | null = null;
  private lastError: string | null = null;
  private readonly reconnector: Reconnector;
  /** Ends the running try, so that `disconnect()` does not leave its caller waiting. */
  private abortTry: ((error: Error) => void) | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private requestId = 0;
  private pendingRequests: Map<
    number,
    {
      resolve: (result: unknown) => void;
      reject: (error: Error) => void;
      timeout: NodeJS.Timeout;
    }
  > = new Map();

  constructor(options: RemoteGatewayClientOptions) {
    this.config = {
      autoReconnect: true,
      reconnectIntervalMs: 5000,
      deviceName: "CoWork OS Remote Client",
      ...options,
    };
    this.reconnector = new Reconnector({
      connect: () => this.doConnect(),
      baseDelayMs: this.config.reconnectIntervalMs,
      onWaiting: (delayMs, attempt) => {
        console.log(
          `[RemoteGateway] Reconnecting in ${Math.round(delayMs / 1000)}s (attempt ${attempt})`,
        );
        this.setState("reconnecting");
      },
    });
  }

  /**
   * Get current connection status
   */
  getStatus(): RemoteGatewayStatus {
    return {
      state: this.state,
      url: this.config.url,
      connectedAt: this.connectedAt ?? undefined,
      clientId: this.clientId ?? undefined,
      scopes: this.scopes.length > 0 ? this.scopes : undefined,
      error: this.state === "error" ? (this.lastError ?? "Connection failed") : undefined,
      reconnectAttempts: this.reconnector.isRetrying ? this.reconnector.attempts : undefined,
      lastActivityAt: this.lastActivityAt ?? undefined,
    };
  }

  /**
   * Connect to the remote gateway. With `autoReconnect` a lost or failed connection is tried
   * again until `disconnect()`, unless trying again cannot help.
   */
  async connect(): Promise<void> {
    if (
      this.state === "connected" ||
      this.state === "connecting" ||
      this.state === "authenticating"
    ) {
      console.log("[RemoteGateway] Already connected or connecting");
      return;
    }

    this.setState("connecting");
    this.lastError = null;

    return this.config.autoReconnect ? this.reconnector.start() : this.doConnect();
  }

  /**
   * Ask the remote for a sign of life, for example after this computer slept. A connection that
   * stays silent is dropped, which reports it as lost.
   */
  async checkAlive(timeoutMs = 5000): Promise<boolean> {
    if (this.state !== "connected") return false;
    const ws = this.ws;
    try {
      await this.request(Methods.PING, undefined, timeoutMs);
      return true;
    } catch {
      if (ws && this.ws === ws) this.handleDisconnect(1006, "No answer");
      return false;
    }
  }

  /**
   * Disconnect from the remote gateway
   */
  disconnect(): void {
    this.reconnector.stop();
    const abort = this.abortTry;
    this.abortTry = null;
    abort?.(new Error("Disconnected"));
    this.clearHeartbeatTimer();
    this.clearPendingRequests();
    this.releaseSocket();

    this.clientId = null;
    this.scopes = [];
    this.connectedAt = null;
    this.lastError = null;
    this.setState("disconnected");
    console.log("[RemoteGateway] Disconnected");
  }

  /**
   * Send a request to the remote gateway
   */
  async request<T = unknown>(method: string, params?: unknown, timeoutMs = 30000): Promise<T> {
    if (this.state !== "connected") {
      throw new Error("Not connected to remote gateway");
    }

    const id = ++this.requestId;
    const frame = createRequest(id, method, params);

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`Request timeout: ${method}`));
      }, timeoutMs);

      this.pendingRequests.set(id, {
        resolve: resolve as (result: unknown) => void,
        reject,
        timeout,
      });

      this.send(frame);
    });
  }

  /**
   * Test connection to the remote gateway
   */
  async testConnection(): Promise<{ success: boolean; error?: string; latencyMs?: number }> {
    const startTime = Date.now();

    try {
      // Create a temporary connection for testing
      const testOptions: WebSocket.ClientOptions = {
        handshakeTimeout: 10000,
      };

      // Apply TLS fingerprint validation for test connections too
      if (this.config.tlsFingerprint && this.config.url.startsWith("wss://")) {
        testOptions.checkServerIdentity = asWsCheckServerIdentity(
          pinnedServerIdentity(this.config.tlsFingerprint),
        );
      }

      const testWs = new WebSocket(this.config.url, testOptions);

      return await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          testWs.close();
          resolve({ success: false, error: "Connection timeout" });
        }, 15000);

        testWs.on("open", () => {
          try {
            // Send connect request
            const connectFrame = createRequest(1, Methods.CONNECT, {
              token: this.config.token,
              deviceName: `${this.config.deviceName} (test)`,
            });
            testWs.send(serializeFrame(connectFrame));
          } catch (error: Any) {
            clearTimeout(timeout);
            testWs.close();
            resolve({ success: false, error: error.message });
          }
        });

        testWs.on("message", (data) => {
          const frame = parseFrame(data.toString());
          if (!frame) {
            return;
          }

          if (frame.type === FrameType.Event) {
            const event = frame as EventFrame;
            if (event.event === "challenge" || event.event === "connect.challenge") {
              const connectFrame = createRequest(1, Methods.CONNECT, {
                token: this.config.token,
                deviceName: `${this.config.deviceName} (test)`,
              });
              testWs.send(serializeFrame(connectFrame));
            }
            return;
          }

          if (frame.type !== FrameType.Response) {
            return;
          }

          clearTimeout(timeout);
          const response = frame as ResponseFrame;
          testWs.close();

          if (!response.ok || response.error) {
            resolve({
              success: false,
              error: response.error?.message || "Authentication failed",
            });
            return;
          }

          const latencyMs = Date.now() - startTime;
          resolve({ success: true, latencyMs });
        });

        testWs.on("error", (error) => {
          clearTimeout(timeout);
          resolve({ success: false, error: error.message });
        });
      });
    } catch (error: Any) {
      return { success: false, error: error.message };
    }
  }

  // ===== Private Methods =====

  private normalizeErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === "string") {
      return error;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }

  private isReachabilityError(error: unknown): boolean {
    return /(ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|Connection timeout|Opening handshake has timed out|socket hang up)/i.test(
      this.normalizeErrorMessage(error),
    );
  }

  private logConnectionError(prefix: string, error: unknown): void {
    const message = this.normalizeErrorMessage(error);
    if (this.isReachabilityError(error)) {
      console.warn(`${prefix}: ${message}`);
      return;
    }
    console.error(prefix, error);
  }

  /** One try: open the socket and sign in. Rejects once, with nothing left open. */
  private async doConnect(): Promise<void> {
    this.releaseSocket();
    let abort: (error: Error) => void = () => {};
    const aborted = new Promise<never>((_, reject) => {
      abort = reject;
    });
    this.abortTry = abort;
    try {
      await Promise.race([this.openSocket().then(() => this.authenticate()), aborted]);
      this.abortTry = null;
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      // After disconnect() the state and the socket are no longer this try's to change.
      if (this.abortTry === abort) {
        this.abortTry = null;
        this.releaseSocket();
        this.setState("error", error.message);
      }
      throw error;
    }
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.config.tlsFingerprint && !this.config.url.startsWith("wss://")) {
        reject(new ConnectionStoppedError("configuration", "TLS fingerprint requires wss:// URL"));
        return;
      }

      console.log(`[RemoteGateway] Connecting to ${this.config.url}`);
      const wsOptions: WebSocket.ClientOptions = { handshakeTimeout: 10000 };
      // TLS certificate fingerprint pinning for wss:// connections
      if (this.config.tlsFingerprint) {
        wsOptions.checkServerIdentity = asWsCheckServerIdentity(
          pinnedServerIdentity(this.config.tlsFingerprint),
        );
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(this.config.url, wsOptions);
      } catch (error) {
        // ws refuses an address it cannot parse before it opens anything.
        reject(new ConnectionStoppedError("configuration", this.normalizeErrorMessage(error)));
        return;
      }
      this.ws = ws;

      const timeout = setTimeout(() => reject(new Error("Connection timeout")), CONNECT_TIMEOUT_MS);

      ws.on("open", () => {
        clearTimeout(timeout);
        console.log("[RemoteGateway] WebSocket connected, authenticating...");
        this.setState("authenticating");
        resolve();
      });
      ws.on("message", (data) => {
        if (this.ws === ws) this.handleMessage(data.toString());
      });
      ws.on("close", (code, reason) => {
        clearTimeout(timeout);
        reject(new Error(`Connection closed (${code})`));
        if (this.ws !== ws) return;
        console.log(`[RemoteGateway] Connection closed: ${code} - ${reason}`);
        // While signing in, the try itself fails and reports it.
        if (this.state === "connected") this.handleDisconnect(code, reason.toString());
      });
      ws.on("error", (error) => {
        clearTimeout(timeout);
        this.logConnectionError("[RemoteGateway] WebSocket error", error);
        reject(openFailure(error));
      });
    });
  }

  private authenticate(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error("WebSocket not connected"));
        return;
      }

      const finish = (error?: Error) => {
        clearTimeout(authTimeout);
        ws.off("message", handleAuthResponse);
        ws.off("close", handleClose);
        if (error) reject(error);
        else resolve();
      };
      const authTimeout = setTimeout(
        () => finish(new Error("Authentication timeout")),
        AUTH_TIMEOUT_MS,
      );
      const handleClose = (code: number) => finish(new Error(`Connection closed (${code})`));

      // Wait for challenge (or direct auth for simpler servers)
      const handleAuthResponse = (data: WebSocket.Data) => {
        const frame = parseFrame(data.toString());
        if (!frame) return;

        if (frame.type === FrameType.Response) {
          const response = frame as ResponseFrame;
          if (!response.ok || response.error) {
            finish(connectRejection(response.error));
            return;
          }
          const result = response.payload as
            | { clientId?: string; scopes?: string[]; protocolVersion?: unknown }
            | undefined;
          // Hosts from before this field speak version 1.
          const version = result?.protocolVersion ?? CONTROL_PLANE_PROTOCOL_VERSION;
          if (version !== CONTROL_PLANE_PROTOCOL_VERSION) {
            finish(new ConnectionStoppedError("version", remoteConnectionStopAdvice("version")));
            return;
          }
          this.clientId = result?.clientId || crypto.randomUUID();
          this.scopes = result?.scopes || ["admin"];
          this.connectedAt = Date.now();
          this.lastActivityAt = Date.now();
          this.setState("connected");
          this.startHeartbeat();
          console.log(`[RemoteGateway] Authenticated as ${this.clientId}`);
          finish();
        } else if (frame.type === FrameType.Event) {
          // Challenge or other event
          const event = frame as EventFrame;
          if (event.event === "challenge") {
            // Send authentication
            this.sendAuthRequest();
          }
        }
      };

      ws.on("message", handleAuthResponse);
      ws.on("close", handleClose);

      // Send connect request immediately (server may or may not send challenge first)
      this.sendAuthRequest();
    });
  }

  private sendAuthRequest(): void {
    const frame = createRequest(++this.requestId, Methods.CONNECT, {
      token: this.config.token,
      deviceName: this.config.deviceName,
    });
    this.send(frame);
  }

  private handleMessage(message: string): void {
    this.lastActivityAt = Date.now();

    const frame = parseFrame(message);
    if (!frame) {
      console.warn("[RemoteGateway] Invalid frame received");
      return;
    }

    switch (frame.type) {
      case FrameType.Response: {
        const response = frame as ResponseFrame;
        const numericId = parseInt(response.id, 10);
        const pending = this.pendingRequests.get(numericId);
        if (pending) {
          clearTimeout(pending.timeout);
          this.pendingRequests.delete(numericId);

          if (!response.ok || response.error) {
            pending.reject(new Error(response.error?.message || "Request failed"));
            this.config.onResponse?.(numericId, null, response.error);
          } else {
            pending.resolve(response.payload);
            this.config.onResponse?.(numericId, response.payload, undefined);
          }
        }
        break;
      }

      case FrameType.Event: {
        const event = frame as EventFrame;
        console.log(`[RemoteGateway] Event: ${event.event}`);
        this.config.onEvent?.(event.event, event.payload);

        // Handle shutdown event
        if (event.event === "shutdown" && this.state === "connected") {
          console.log("[RemoteGateway] Server shutting down");
          this.handleDisconnect(1001, "Server shutdown");
        }
        break;
      }
    }
  }

  /** A working connection ended and nobody here asked for it. */
  private handleDisconnect(_code: number, reason: string): void {
    this.clearHeartbeatTimer();
    this.clearPendingRequests();
    this.releaseSocket();
    this.clientId = null;
    this.scopes = [];
    this.connectedAt = null;
    if (this.config.autoReconnect) {
      this.reconnector.lost(new Error(reason || "Connection closed"));
    } else {
      this.setState("disconnected");
    }
  }

  /** Close the current socket and stop listening to it, so a late event cannot act on the next. */
  private releaseSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.removeAllListeners();
    // Closing a socket that is still connecting reports an error a moment later.
    ws.on("error", () => {});
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(1000, "Client disconnecting");
    }
  }

  private startHeartbeat(): void {
    this.clearHeartbeatTimer();
    let silentPings = 0;
    this.heartbeatTimer = setInterval(() => {
      if (this.state !== "connected") return;
      const ws = this.ws;
      const sentAt = Date.now();
      this.request(Methods.PING).then(
        () => {
          silentPings = 0;
        },
        (error) => {
          if (this.ws !== ws || this.state !== "connected") return;
          console.warn("[RemoteGateway] Heartbeat failed:", error);
          silentPings = (this.lastActivityAt ?? 0) >= sentAt ? 0 : silentPings + 1;
          // After a network change a socket can look open for many minutes and never answer.
          if (silentPings >= MAX_SILENT_PINGS) this.handleDisconnect(1006, "No answer");
        },
      );
    }, HEARTBEAT_INTERVAL_MS);
  }

  private send(frame: Any): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(serializeFrame(frame));
    }
  }

  private setState(state: RemoteGatewayConnectionState, error?: string): void {
    const stateChanged = this.state !== state;
    const errorChanged = state === "error" && Boolean(error) && error !== this.lastError;

    if (state === "error") {
      this.lastError = error ?? this.lastError;
    } else if (state !== "reconnecting") {
      this.lastError = null;
    }

    if (!stateChanged && !errorChanged) {
      return;
    }

    this.state = state;
    console.log(`[RemoteGateway] State: ${state}${error ? ` (${error})` : ""}`);
    this.config.onStateChange?.(state, error);
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearPendingRequests(): void {
    for (const [_id, pending] of this.pendingRequests) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Connection closed"));
    }
    this.pendingRequests.clear();
  }
}

// Singleton instance for the app
let remoteGatewayClient: RemoteGatewayClient | null = null;

/**
 * Get or create the remote gateway client
 */
export function getRemoteGatewayClient(): RemoteGatewayClient | null {
  return remoteGatewayClient;
}

/**
 * Initialize the remote gateway client with config
 */
export function initRemoteGatewayClient(options: RemoteGatewayClientOptions): RemoteGatewayClient {
  if (remoteGatewayClient) {
    remoteGatewayClient.disconnect();
  }
  remoteGatewayClient = new RemoteGatewayClient(options);
  return remoteGatewayClient;
}

/**
 * Shutdown the remote gateway client
 */
export function shutdownRemoteGatewayClient(): void {
  if (remoteGatewayClient) {
    remoteGatewayClient.disconnect();
    remoteGatewayClient = null;
  }
}
