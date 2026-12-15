import { EventEmitter } from "events";
import { z } from "zod";
import {
  ComputerUseHelperRuntime,
  LIVE_WATCH_MAX_EDGE_RANGE,
  LIVE_WATCH_MIN_INTERVAL_MS_RANGE,
  assertIntegerInRange,
  type LiveWatchOptions,
  type LiveWatchProcess,
} from "../computer-use/helper-runtime";
import { createLogger } from "../utils/logger";

const logger = createLogger("LiveWatch");

/** Longest helper line accepted; anything longer is discarded up to its newline. */
export const LIVE_WATCH_MAX_LINE_LENGTH = 8 * 1024 * 1024;
/** Two Escape presses within this window raise `escape_twice`. */
export const LIVE_WATCH_ESCAPE_TWICE_WINDOW_MS = 1000;
/** How long stop() waits for a clean exit before killing the process. */
export const LIVE_WATCH_STOP_TIMEOUT_MS = 2000;
/** How long after `exit` to wait for `close` (stdout drained) before reporting closure. */
const EXIT_CLOSE_GRACE_MS = 1000;
const MAX_FRAME_EDGE = 8192;

type LiveWatchStarter = Pick<ComputerUseHelperRuntime, "startLiveWatch">;

export interface LiveWatchWindowFrame {
  /** Window position and size in global screen points (top-left origin). */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LiveWatchFrame {
  jpeg: Buffer;
  width: number;
  height: number;
  windowFrame: LiveWatchWindowFrame;
  /** Helper wall-clock time in milliseconds since the epoch. */
  ts: number;
}

/**
 * The user pressed a key or used the pointer in the watched app while it was frontmost.
 * Activity in other apps is never reported, nor which key or any text.
 */
export interface LiveWatchUserActivity {
  kind: "key" | "mouse";
  /** Rounded down to 500 ms. */
  ts: number;
}

export interface LiveWatchEscape {
  ts: number;
}

export interface LiveWatchEscapeTwice {
  firstTs: number;
  ts: number;
}

export interface LiveWatchInputWatch {
  /** True when both keyboard and pointer activity can be observed. */
  available: boolean;
  keyboard?: boolean;
  pointer?: boolean;
}

export interface LiveWatchHelperError {
  code: string;
  message: string;
  /** A fatal error is followed by the process exiting. */
  fatal: boolean;
}

export interface LiveWatchProtocolError {
  reason: "malformed" | "oversized";
}

export interface LiveWatchClosed {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: string;
}

export interface LiveWatchEventMap {
  ready: [];
  frame: [LiveWatchFrame];
  user_activity: [LiveWatchUserActivity];
  escape: [LiveWatchEscape];
  escape_twice: [LiveWatchEscapeTwice];
  input_watch: [LiveWatchInputWatch];
  window_gone: [];
  /** Named so an unhandled helper error never throws like EventEmitter's `error`. */
  watch_error: [LiveWatchHelperError];
  protocol_error: [LiveWatchProtocolError];
  closed: [LiveWatchClosed];
}

const timestamp = z.number().int().nonnegative();
const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const extent = z.number().finite().positive().max(1_000_000);
const edge = z.number().int().positive().max(MAX_FRAME_EDGE);

// Every helper line is untrusted input: strict shapes, bounded values.
const LiveWatchLineSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }).strict(),
  z
    .object({
      type: z.literal("frame"),
      // Length only here; the characters are checked by decoding (see decodeJpeg), which is
      // far cheaper than a regular expression over megabytes of base64.
      jpeg: z
        .string()
        .min(4)
        .max(LIVE_WATCH_MAX_LINE_LENGTH)
        .refine((value) => value.length % 4 === 0),
      width: edge,
      height: edge,
      windowFrame: z.object({ x: coordinate, y: coordinate, w: extent, h: extent }).strict(),
      ts: timestamp,
    })
    .strict(),
  z
    .object({
      type: z.literal("user_activity"),
      kind: z.enum(["key", "mouse"]),
      ts: timestamp,
    })
    .strict(),
  z.object({ type: z.literal("escape"), ts: timestamp }).strict(),
  z
    .object({
      type: z.literal("input_watch"),
      available: z.boolean(),
      keyboard: z.boolean().optional(),
      pointer: z.boolean().optional(),
    })
    .strict(),
  z.object({ type: z.literal("window_gone") }).strict(),
  z
    .object({
      type: z.literal("error"),
      code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
      message: z.string().max(1000),
      fatal: z.boolean().optional(),
    })
    .strict(),
]);

/**
 * Decodes a frame's base64 and returns it only if it is a JPEG. Node skips characters
 * outside the base64 alphabet, so any such character makes the decoded length fall short.
 */
function decodeJpeg(base64: string): Buffer | null {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const jpeg = Buffer.from(base64, "base64");
  if (jpeg.length !== (base64.length / 4) * 3 - padding) return null;
  const isJpeg = jpeg.length > 3 && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff;
  return isJpeg ? jpeg : null;
}

/**
 * Client for one `--live-watch` helper process: change-gated frames of a single window,
 * coarse user-activity signals and Escape presses. Commands go to the helper's stdin;
 * the process never touches the RPC helper's command queue.
 */
export class LiveWatchClient extends EventEmitter<LiveWatchEventMap> {
  static async start(
    options: LiveWatchOptions,
    runtime: LiveWatchStarter = ComputerUseHelperRuntime.getInstance(),
  ): Promise<LiveWatchClient> {
    return new LiveWatchClient(await runtime.startLiveWatch(options));
  }

  private readonly pendingChunks: string[] = [];
  private pendingLength = 0;
  private discardingLine = false;
  private lastEscapeTs: number | null = null;
  private protocolErrors = 0;
  private isReady = false;
  private stopRequested = false;
  private closedInfo: LiveWatchClosed | null = null;
  private killTimer: ReturnType<typeof setTimeout> | null = null;
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly readyPromise: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private readonly closedPromise: Promise<LiveWatchClosed>;
  private resolveClosed!: (info: LiveWatchClosed) => void;

  constructor(private readonly child: LiveWatchProcess) {
    super();
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // Callers that never await readiness must not see an unhandled rejection.
    this.readyPromise.catch(() => undefined);
    this.closedPromise = new Promise<LiveWatchClosed>((resolve) => {
      this.resolveClosed = resolve;
    });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.handleChunk(chunk));
    child.stderr.on("data", (chunk: string) => {
      logger.debug("helper stderr:", chunk.slice(0, 500));
    });
    // A closed pipe is reported through the exit path below.
    child.stdin.on("error", () => undefined);
    child.on("error", (error: Error) => {
      this.handleClosed({ code: null, signal: null, error: error.message });
    });
    child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      // `close` follows once stdout is drained; report closure even if it never comes.
      this.exitTimer = setTimeout(() => this.handleClosed({ code, signal }), EXIT_CLOSE_GRACE_MS);
      this.exitTimer.unref?.();
    });
    child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
      this.handleClosed({ code, signal });
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get closed(): boolean {
    return this.closedInfo !== null;
  }

  /**
   * Resolves on `ready`; rejects on a fatal error, on exit before ready, or on timeout.
   * A watch that is not ready in time is killed, so it never runs unobserved.
   */
  async waitUntilReady(timeoutMs = 10_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        if (!this.closedInfo) this.child.kill("SIGKILL");
        reject(new Error(`Live window watch was not ready within ${timeoutMs} ms.`));
      }, timeoutMs);
    });
    try {
      await Promise.race([this.readyPromise, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Resolves when the helper process has closed. */
  whenClosed(): Promise<LiveWatchClosed> {
    return this.closedPromise;
  }

  /** Requests one frame now, even if the window has not changed. */
  keyframe(): boolean {
    return this.send({ cmd: "keyframe" });
  }

  configure(options: { maxEdge?: number; minIntervalMs?: number }): boolean {
    const command: Record<string, unknown> = { cmd: "config" };
    if (options.maxEdge !== undefined) {
      assertIntegerInRange("maxEdge", options.maxEdge, LIVE_WATCH_MAX_EDGE_RANGE);
      command.maxEdge = options.maxEdge;
    }
    if (options.minIntervalMs !== undefined) {
      assertIntegerInRange(
        "minIntervalMs",
        options.minIntervalMs,
        LIVE_WATCH_MIN_INTERVAL_MS_RANGE,
      );
      command.minIntervalMs = options.minIntervalMs;
    }
    if (Object.keys(command).length === 1) {
      throw new RangeError("configure needs maxEdge and/or minIntervalMs.");
    }
    return this.send(command);
  }

  /** Asks the helper to stop, then kills it if it has not exited after `timeoutMs`. */
  stop(timeoutMs = LIVE_WATCH_STOP_TIMEOUT_MS): Promise<LiveWatchClosed> {
    if (this.closedInfo || this.stopRequested) return this.closedPromise;
    this.send({ cmd: "stop" });
    this.stopRequested = true;
    try {
      this.child.stdin.end();
    } catch {
      // Already closed; the kill timer still applies.
    }
    this.killTimer = setTimeout(() => {
      if (!this.closedInfo) this.child.kill("SIGKILL");
    }, timeoutMs);
    this.killTimer.unref?.();
    return this.closedPromise;
  }

  private send(command: Record<string, unknown>): boolean {
    const stdin = this.child.stdin;
    if (this.closedInfo || this.stopRequested || stdin.destroyed || stdin.writableEnded) {
      return false;
    }
    try {
      stdin.write(`${JSON.stringify(command)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  private handleChunk(chunk: string): void {
    let start = 0;
    while (start <= chunk.length) {
      const newline = chunk.indexOf("\n", start);
      const piece = chunk.slice(start, newline < 0 ? chunk.length : newline);
      if (!this.discardingLine && piece) {
        if (this.pendingLength + piece.length > LIVE_WATCH_MAX_LINE_LENGTH) {
          this.pendingChunks.length = 0;
          this.pendingLength = 0;
          this.discardingLine = true;
          this.reportProtocolError("oversized");
        } else {
          this.pendingChunks.push(piece);
          this.pendingLength += piece.length;
        }
      }
      if (newline < 0) return;
      if (this.discardingLine) {
        this.discardingLine = false;
      } else {
        const line = this.pendingChunks.join("");
        this.pendingChunks.length = 0;
        this.pendingLength = 0;
        this.handleLine(line);
      }
      start = newline + 1;
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      this.reportProtocolError("malformed");
      return;
    }
    const parsed = LiveWatchLineSchema.safeParse(raw);
    if (!parsed.success) {
      this.reportProtocolError("malformed");
      return;
    }
    const event = parsed.data;
    switch (event.type) {
      case "ready":
        if (this.isReady) return;
        this.isReady = true;
        this.resolveReady();
        this.safeEmit("ready");
        return;
      case "frame": {
        const jpeg = decodeJpeg(event.jpeg);
        if (!jpeg) {
          this.reportProtocolError("malformed");
          return;
        }
        this.safeEmit("frame", {
          jpeg,
          width: event.width,
          height: event.height,
          windowFrame: event.windowFrame,
          ts: event.ts,
        });
        return;
      }
      case "user_activity":
        this.safeEmit("user_activity", { kind: event.kind, ts: event.ts });
        return;
      case "escape":
        this.handleEscape(event.ts);
        return;
      case "input_watch":
        this.safeEmit("input_watch", {
          available: event.available,
          ...(event.keyboard === undefined ? {} : { keyboard: event.keyboard }),
          ...(event.pointer === undefined ? {} : { pointer: event.pointer }),
        });
        return;
      case "window_gone":
        this.safeEmit("window_gone");
        return;
      case "error": {
        const fatal = event.fatal === true;
        if (fatal && !this.isReady) {
          this.rejectReady(new Error(`Live window watch failed (${event.code}): ${event.message}`));
        }
        this.safeEmit("watch_error", { code: event.code, message: event.message, fatal });
        return;
      }
    }
  }

  private handleEscape(ts: number): void {
    this.safeEmit("escape", { ts });
    const first = this.lastEscapeTs;
    if (first !== null && ts >= first && ts - first <= LIVE_WATCH_ESCAPE_TWICE_WINDOW_MS) {
      this.lastEscapeTs = null;
      this.safeEmit("escape_twice", { firstTs: first, ts });
    } else {
      this.lastEscapeTs = ts;
    }
  }

  private reportProtocolError(reason: LiveWatchProtocolError["reason"]): void {
    this.protocolErrors += 1;
    if (this.protocolErrors === 1 || this.protocolErrors % 100 === 0) {
      logger.warn(`Rejected ${reason} helper output (${this.protocolErrors} so far).`);
    }
    this.safeEmit("protocol_error", { reason });
  }

  private handleClosed(info: LiveWatchClosed): void {
    if (this.closedInfo) return;
    this.closedInfo = info;
    if (this.killTimer) clearTimeout(this.killTimer);
    if (this.exitTimer) clearTimeout(this.exitTimer);
    this.killTimer = null;
    this.exitTimer = null;
    this.pendingChunks.length = 0;
    this.pendingLength = 0;
    if (!this.isReady) {
      this.rejectReady(
        new Error(
          `Live window watch exited before it was ready (${info.error ?? info.signal ?? `code ${info.code}`}).`,
        ),
      );
    }
    this.resolveClosed(info);
    this.safeEmit("closed", info);
  }

  /** A throwing listener must never break line parsing in the main process. */
  private safeEmit<K extends keyof LiveWatchEventMap>(
    event: K,
    ...args: LiveWatchEventMap[K]
  ): void {
    try {
      (this.emit as (name: K, ...rest: LiveWatchEventMap[K]) => boolean)(event, ...args);
    } catch (error) {
      logger.error(`Live watch ${String(event)} listener failed:`, error);
    }
  }
}
