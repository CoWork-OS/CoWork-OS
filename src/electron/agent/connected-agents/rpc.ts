/**
 * JSON-RPC 2.0 over the standard input and output of an agent, one message per line. Everything
 * the agent sends is untrusted: lines and totals are bounded, and an unreadable line is skipped.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

const MAX_LINE_CHARS = 32 * 1024 * 1024;
/** Requests of the agent that wait for an answer at the same time. */
const MAX_OPEN_REQUESTS = 100;

export type RpcParams = Record<string, unknown>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The agent answered a request with an error. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

/** The connection ended before the answer came. */
export class RpcClosedError extends Error {
  constructor(readonly tooMuchOutput = false) {
    super("The agent's connection closed.");
    this.name = "RpcClosedError";
  }
}

export class RpcTimeoutError extends Error {
  constructor(readonly method: string) {
    super(`The agent did not answer ${method} in time.`);
    this.name = "RpcTimeoutError";
  }
}

export const METHOD_NOT_FOUND = -32601;
export const AUTH_REQUIRED = -32000;

export interface RpcHandlers {
  /** Answers a request of the agent. Throw an RpcError to refuse it. */
  onRequest: (method: string, params: RpcParams) => Promise<unknown>;
  onNotification: (method: string, params: RpcParams) => void;
  /** Anything at all arrived. */
  onActivity?: () => void;
}

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

export class RpcConnection {
  private nextId = 0;
  private openRequests = 0;
  private closed: RpcClosedError | undefined;
  private readonly waiting = new Map<number, Waiting>();

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly handlers: RpcHandlers,
    /** The agent sent a line that is too long, so it can't be followed any more. */
    private readonly onOverflow: () => void = () => {},
  ) {
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.closed) return;
      handlers.onActivity?.();
      const pieces = decoder.write(chunk).split("\n");
      for (const [index, piece] of pieces.entries()) {
        buffer += piece;
        if (buffer.length > MAX_LINE_CHARS) {
          buffer = "";
          this.close(true);
          this.onOverflow();
          return;
        }
        if (index === pieces.length - 1) break;
        const line = buffer;
        buffer = "";
        this.receive(line);
      }
    });
    child.once("error", () => this.close());
    child.once("close", () => this.close());
  }

  get isClosed(): boolean {
    return this.closed !== undefined;
  }

  request(method: string, params: RpcParams, timeoutMs?: number): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const id = (this.nextId += 1);
    return new Promise((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            this.waiting.delete(id);
            reject(new RpcTimeoutError(method));
          }, timeoutMs)
        : undefined;
      this.waiting.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: RpcParams): void {
    if (!this.closed) this.send({ method, params });
  }

  private send(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private close(tooMuchOutput = false): void {
    if (this.closed) return;
    this.closed = new RpcClosedError(tooMuchOutput);
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(this.closed);
    }
    this.waiting.clear();
  }

  private receive(line: string): void {
    if (!line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // Some programs print a stray line of their own.
    }
    if (!isRecord(message)) return;
    const { id, method } = message;
    if (typeof method === "string") {
      const params = isRecord(message.params) ? message.params : {};
      if (typeof id === "string" || typeof id === "number") {
        void this.answer(id, method, params);
      } else {
        this.handlers.onNotification(method, params);
      }
      return;
    }
    const waiting = typeof id === "number" ? this.waiting.get(id) : undefined;
    if (!waiting) return;
    this.waiting.delete(id as number);
    clearTimeout(waiting.timer);
    if (isRecord(message.error)) {
      const { code, message: detail } = message.error;
      waiting.reject(new RpcError(typeof code === "number" ? code : 0, text(detail)));
    } else {
      waiting.resolve(message.result);
    }
  }

  private async answer(id: string | number, method: string, params: RpcParams): Promise<void> {
    this.openRequests += 1;
    try {
      if (this.openRequests > MAX_OPEN_REQUESTS) throw new RpcError(-32603, "Too many requests.");
      const result = await this.handlers.onRequest(method, params);
      if (!this.closed) this.send({ id, result });
    } catch (error) {
      const known = error instanceof RpcError;
      if (!this.closed) {
        this.send({
          id,
          error: {
            code: known ? error.code : -32603,
            message: known ? error.message : "CoWork OS could not answer this request.",
          },
        });
      }
    } finally {
      this.openRequests -= 1;
    }
  }
}

/** What the rest of CoWork uses of a connection. codex-rpc.ts is another one, for Codex. */
export type AgentRpc = Pick<RpcConnection, "isClosed" | "request" | "notify">;
