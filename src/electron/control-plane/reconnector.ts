import type { RemoteConnectionStopReason } from "../../shared/remote-connection";

/** The longest wait between two tries. */
export const RECONNECT_MAX_DELAY_MS = 5 * 60_000;
const RECONNECT_BASE_DELAY_MS = 5_000;
/** A connection that held this long starts the next backoff from the beginning. */
const STABLE_CONNECTION_MS = 60_000;

/**
 * A failure that trying again cannot fix: the person has to do something first. The message says
 * what. Any other error counts as temporary.
 */
export class ConnectionStoppedError extends Error {
  constructor(
    readonly reason: RemoteConnectionStopReason,
    message: string,
  ) {
    super(message);
    this.name = "ConnectionStoppedError";
  }
}

/**
 * Wait before try number `attempt` (from 1): doubling up to five minutes, less up to a fifth so
 * that several computers behind one network do not all call at the same moment.
 */
export function reconnectDelayMs(
  attempt: number,
  baseDelayMs = RECONNECT_BASE_DELAY_MS,
  random: () => number = Math.random,
): number {
  const base = baseDelayMs > 0 ? baseDelayMs : RECONNECT_BASE_DELAY_MS;
  const delay = Math.min(base * 2 ** Math.min(attempt - 1, 30), RECONNECT_MAX_DELAY_MS);
  return Math.round(delay * (1 - 0.2 * random()));
}

export interface ReconnectorOptions {
  /** One complete try. Must reject when it fails, and leave nothing open. */
  connect: () => Promise<void>;
  baseDelayMs?: number;
  /** A try failed or the connection was lost, and another try is due in `delayMs`. */
  onWaiting?: (delayMs: number, attempt: number, error?: Error) => void;
  /** Trying again cannot help. */
  onStopped?: (error: ConnectionStoppedError) => void;
}

/**
 * Keeps one connection wanted: tries again without a limit until `stop()` is called or a try
 * fails with a `ConnectionStoppedError`.
 */
export class Reconnector {
  private wanted = false;
  private trying = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private connectedAt: number | null = null;
  /** Outdates a try that is still running when `stop()` or a new `start()` comes. */
  private run = 0;

  constructor(private readonly options: ReconnectorOptions) {}

  /** Tries since the connection was last good; 0 on the first one. */
  get attempts(): number {
    return this.attempt;
  }

  /** True from `start()` until `stop()` or a failure that trying again cannot fix. */
  get isWanted(): boolean {
    return this.wanted;
  }

  /** True while a later try is due or running because an earlier one failed. */
  get isRetrying(): boolean {
    return this.wanted && this.attempt > 0 && (this.trying || this.timer !== null);
  }

  /** Connect now. Rejects with the first failure, but a temporary one is still tried again. */
  start(): Promise<void> {
    this.stop();
    this.wanted = true;
    return this.tryNow();
  }

  /** Take over a connection that is already open: from now on it is tried again when lost. */
  hold(): void {
    this.stop();
    this.wanted = true;
    this.connectedAt = Date.now();
  }

  /** The person disconnected or removed the computer, or the app is quitting. */
  stop(): void {
    this.wanted = false;
    this.trying = false;
    this.run += 1;
    this.attempt = 0;
    this.connectedAt = null;
    this.clearTimer();
  }

  /** The connection was lost without anyone asking for it. */
  lost(error?: Error): void {
    if (!this.wanted || this.trying || this.timer) return;
    if (this.connectedAt !== null && Date.now() - this.connectedAt >= STABLE_CONNECTION_MS) {
      this.attempt = 0;
    }
    this.connectedAt = null;
    this.schedule(error);
  }

  /**
   * Something changed (the network, this computer woke, the person is looking): do not wait for
   * the timer. Does nothing when connected, already trying or stopped.
   */
  retryNow(): void {
    if (!this.wanted || !this.timer) return;
    this.clearTimer();
    // Failing again starts from the short waits, but this is still a retry.
    this.attempt = 1;
    this.tryNow().catch(() => undefined);
  }

  private async tryNow(): Promise<void> {
    const run = this.run;
    this.trying = true;
    try {
      await this.options.connect();
      if (run !== this.run) return;
      this.trying = false;
      this.connectedAt = Date.now();
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      if (run === this.run) {
        this.trying = false;
        if (error instanceof ConnectionStoppedError) {
          this.wanted = false;
          this.options.onStopped?.(error);
        } else {
          this.schedule(error);
        }
      }
      throw error;
    }
  }

  private schedule(error?: Error): void {
    this.attempt += 1;
    const delay = reconnectDelayMs(this.attempt, this.options.baseDelayMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tryNow().catch(() => undefined);
    }, delay);
    this.options.onWaiting?.(delay, this.attempt, error);
  }

  private clearTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}
