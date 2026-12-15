import WebSocket from "ws";
import { createLogger, type ComponentLogger } from "../../utils/logger";
import { LiveAdapterError, sanitizeProviderText, validateSessionConfig } from "./shared";
import type {
  LiveAdapterCapabilities,
  LiveAdapterEvent,
  LiveFrame,
  LiveModelAdapter,
  LiveProviderId,
  LiveRealtimeAdapterDeps,
  LiveSessionConfig,
  WebSocketLike,
} from "./types";

/** Frames are ~100 KB JPEGs, so allow far larger messages than phone voice does. */
export const LIVE_WS_MAX_PAYLOAD = 8 * 1024 * 1024;
/** Above this many unsent bytes, frames are dropped (audio still flows). */
export const FRAME_BACKPRESSURE_BYTES = 4 * 1024 * 1024;
/** Above this many unsent bytes the connection is not draining; it is closed. */
export const HARD_BACKPRESSURE_BYTES = 12 * 1024 * 1024;
export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const SOCKET_OPEN = 1;

/**
 * Host-owned provider socket. Keys travel only in headers (or in the URL where the
 * provider requires it); the URL and headers are never logged. Redirects are
 * refused so a key can't be replayed to another host.
 */
export function createNodeSocket(url: string, headers: Record<string, string>): WebSocketLike {
  const socket = new WebSocket(url, {
    headers,
    maxPayload: LIVE_WS_MAX_PAYLOAD,
    handshakeTimeout: 10_000,
    followRedirects: false,
    perMessageDeflate: false,
  });
  return {
    get readyState() {
      return socket.readyState;
    },
    get bufferedAmount() {
      return socket.bufferedAmount;
    },
    send: (data) => socket.send(data),
    close: (code, reason) => {
      // terminate() also tears down a socket that is still handshaking.
      if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
      else socket.close(code, reason);
    },
    on: (event: string, listener: (...args: never[]) => void) =>
      socket.on(event, listener as (...args: unknown[]) => void),
  } as WebSocketLike;
}

/** Decode one provider frame (text or binary) into a JSON object, or throw. */
export function decodeJsonMessage(data: unknown): Record<string, unknown> {
  let text: string;
  if (typeof data === "string") text = data;
  else if (Buffer.isBuffer(data)) text = data.toString("utf8");
  else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString("utf8");
  else if (Array.isArray(data) && data.every((part) => Buffer.isBuffer(part)))
    text = Buffer.concat(data as Buffer[]).toString("utf8");
  else throw new LiveAdapterError("protocol_error", "Unsupported provider frame");
  if (text.length > LIVE_WS_MAX_PAYLOAD * 2)
    throw new LiveAdapterError("protocol_error", "Provider frame too large");
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new LiveAdapterError("protocol_error", "Provider frame is not an object");
  return parsed as Record<string, unknown>;
}

type Phase = "idle" | "connecting" | "ready" | "closed";
export type SendKind = "control" | "audio" | "frame";

/**
 * Shared lifecycle for socket adapters: one connect per instance, a bounded
 * handshake, backpressure, sanitized errors and exactly one "closed" event.
 */
export abstract class SocketLiveAdapter implements LiveModelAdapter {
  abstract readonly provider: LiveProviderId;
  abstract get capabilities(): LiveAdapterCapabilities;

  protected config?: LiveSessionConfig;
  protected phase: Phase = "idle";
  protected readonly now: () => number;
  protected readonly log: ComponentLogger;
  private socket?: WebSocketLike;
  private listener?: (event: LiveAdapterEvent) => void;
  private waiter?: { resolve: () => void; reject: (error: Error) => void };
  private connectTimer?: ReturnType<typeof setTimeout>;
  private openedAt?: number;

  constructor(
    protected readonly deps: LiveRealtimeAdapterDeps,
    logComponent: string,
  ) {
    if (typeof deps.apiKey !== "string" || !deps.apiKey.trim())
      throw new LiveAdapterError("missing_api_key", "An API key is required");
    if (typeof deps.model !== "string" || !deps.model.trim())
      throw new LiveAdapterError("invalid_config", "A model is required");
    this.now = deps.now ?? Date.now;
    this.log = createLogger(logComponent);
  }

  /** Provider URL and headers. Never logged. */
  protected abstract connection(config: LiveSessionConfig): {
    url: string;
    headers: Record<string, string>;
  };
  /** Send the provider's session setup. */
  protected abstract onSocketOpen(): void;
  protected abstract onProviderMessage(message: Record<string, unknown>): void;
  /** Adapter-specific teardown (timers, buffers). */
  protected onClosed(): void {}

  abstract sendAudio(pcm16: Buffer): void;
  abstract sendFrame(frame: LiveFrame): void;
  abstract sendToolResult(callId: string, result: unknown, opts?: { frame?: LiveFrame }): void;
  abstract addContext(text: string, frame?: LiveFrame): void;
  abstract releaseResponse(): void;
  abstract discardTurn(): void;
  abstract interrupt(playedMs?: number): void;

  connect(config: LiveSessionConfig, onEvent: (event: LiveAdapterEvent) => void): Promise<void> {
    if (this.phase !== "idle")
      return Promise.reject(new LiveAdapterError("already_connected", "Adapter already used"));
    try {
      validateSessionConfig(config, this.deps.model);
      this.validateProviderConfig(config);
    } catch (error) {
      return Promise.reject(error);
    }
    this.config = config;
    this.listener = onEvent;
    this.phase = "connecting";
    return new Promise<void>((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.connectTimer = setTimeout(
        () => this.failConnect("connect_timeout", "Provider did not confirm the session in time"),
        this.deps.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
      );
      let socket: WebSocketLike;
      try {
        const target = this.connection(config);
        socket = (this.deps.createSocket ?? createNodeSocket)(target.url, target.headers);
      } catch (error) {
        const code = error instanceof LiveAdapterError ? error.code : "connect_failed";
        this.failConnect(
          code,
          error instanceof LiveAdapterError ? error.message : "Connect failed",
        );
        return;
      }
      this.socket = socket;
      socket.on("open", () => {
        if (this.phase !== "connecting") return;
        this.openedAt = this.now();
        try {
          this.onSocketOpen();
        } catch {
          this.failConnect("setup_failed", "Could not send the session setup");
        }
      });
      socket.on("message", (data) => this.receive(data));
      // Never log provider errors: they can include handshake details.
      socket.on("error", () => this.fatal("transport_error", "Live connection failed"));
      socket.on("close", (code, reason) => this.remoteClosed(code, reason));
    });
  }

  /** Provider-specific config limits; throw LiveAdapterError("invalid_config"). */
  protected validateProviderConfig(_config: LiveSessionConfig): void {}

  protected get isReady(): boolean {
    return this.phase === "ready";
  }

  /** Call once the provider confirmed the session. */
  protected markReady(): void {
    if (this.phase !== "connecting") return;
    this.phase = "ready";
    clearTimeout(this.connectTimer);
    this.emit({ type: "ready", capabilities: this.capabilities });
    const waiter = this.waiter;
    this.waiter = undefined;
    waiter?.resolve();
  }

  protected failConnect(code: string, message: string): void {
    if (this.phase !== "connecting") return;
    const waiter = this.waiter;
    this.waiter = undefined;
    this.log.warn(`Live session setup failed (${code})`);
    waiter?.reject(new LiveAdapterError(code, message));
    this.close(message);
  }

  protected emit(event: LiveAdapterEvent): void {
    try {
      this.listener?.(event);
    } catch {
      this.log.warn(`Live session listener threw on ${event.type}`);
    }
  }

  protected emitError(code: string, message: string, fatal = false): void {
    this.emit({ type: "error", code, message, fatal });
  }

  /** Unrecoverable failure: reject a pending connect or report and close. */
  protected fatal(code: string, message: string): void {
    if (this.phase === "closed") return;
    if (this.phase === "connecting" || this.phase === "idle") {
      this.failConnect(code, message);
      return;
    }
    this.log.warn(`Live session failed (${code})`);
    this.emitError(code, message, true);
    this.close(message);
  }

  /**
   * Send one JSON message. Frames are dropped (returns false) above the frame
   * backpressure mark; anything above the hard mark closes the session.
   */
  protected sendJson(payload: Record<string, unknown>, kind: SendKind = "control"): boolean {
    const socket = this.socket;
    if (!socket || this.phase === "closed" || socket.readyState !== SOCKET_OPEN) return false;
    const buffered = socket.bufferedAmount;
    if (kind === "frame" && buffered > FRAME_BACKPRESSURE_BYTES) return false;
    if (buffered > HARD_BACKPRESSURE_BYTES) {
      this.fatal("backpressure", "Live connection is not draining");
      return false;
    }
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch {
      this.fatal("transport_error", "Live connection failed");
      return false;
    }
  }

  private receive(data: unknown): void {
    if (this.phase === "closed" || this.phase === "idle") return;
    let message: Record<string, unknown>;
    try {
      message = decodeJsonMessage(data);
    } catch {
      this.fatal("protocol_error", "Provider sent a malformed message");
      return;
    }
    try {
      this.onProviderMessage(message);
    } catch {
      this.fatal("protocol_error", "Provider message could not be handled");
    }
  }

  private remoteClosed(code: unknown, reason: unknown): void {
    if (this.phase === "closed") return;
    const detail = typeof code === "number" ? ` (code ${code})` : "";
    const why =
      Buffer.isBuffer(reason) || typeof reason === "string"
        ? sanitizeProviderText(reason.toString(), "")
        : "";
    const message = `Provider closed the connection${detail}${why ? `: ${why}` : ""}`;
    if (this.phase === "connecting") {
      this.failConnect("closed_during_setup", message);
      return;
    }
    this.close(message);
  }

  close(reason = "Live session closed"): void {
    if (this.phase === "closed") return;
    this.phase = "closed";
    clearTimeout(this.connectTimer);
    const waiter = this.waiter;
    this.waiter = undefined;
    waiter?.reject(new LiveAdapterError("closed", reason));
    try {
      this.onClosed();
    } catch {
      /* Teardown must not throw. */
    }
    try {
      this.socket?.close(1000, "client closed");
    } catch {
      /* Teardown must not leak provider errors. */
    }
    const connectedMs =
      this.openedAt === undefined ? undefined : Math.max(0, this.now() - this.openedAt);
    this.emit({ type: "closed", reason, connectedMs });
  }
}
