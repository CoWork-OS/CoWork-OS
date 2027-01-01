/**
 * Runs one model at a time in llama.cpp's server. It listens on this computer only, on a free
 * port and with a key made for each start. It starts when a request needs it, is started again
 * after a crash, and leaves memory after an idle time or with CoWork.
 */
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as net from "node:net";
import { LOCAL_MODEL_IDLE_MINUTES } from "../../shared/local-models";
import { createLogger } from "../utils/logger";
import { serverFetch } from "./server-fetch";
import { dismissWatcher, startServer } from "./server-process";

const logger = createLogger("LocalModelEngine");

export interface EngineModel {
  id: string;
  file: string;
  contextTokens: number;
  /** Memory for prompts of other conversations, so that coming back to one is quick. */
  promptCacheMb: number;
  /** Extra options from the catalogue, never from the window. */
  args?: readonly string[];
}

export interface EngineConnection {
  baseUrl: string;
  apiKey: string;
  /** Call once the request is over; the idle time counts from there. */
  release: () => void;
  /** Whether the server ended by itself since `use`, so that a new one may answer. */
  crashed: () => Promise<boolean>;
}

export interface EngineOptions {
  /** Path of the installed program. */
  program: () => string;
  onChange?: () => void;
  idleMs?: number;
  /** How long loading may take. Large models on a slow disk need minutes. */
  startTimeoutMs?: number;
  now?: () => number;
  start?: typeof startServer;
}

const START_TIMEOUT_MS = 5 * 60_000;
const STOP_GRACE_MS = 5_000;
/** More crashes than this in the window below, and it is not started again by itself. */
const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 10 * 60_000;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Only what the server needs: CoWork's own environment can hold keys. */
function serverEnvironment(apiKey: string): Record<string, string> {
  const env: Record<string, string> = { LLAMA_API_KEY: apiKey };
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG", "SystemRoot", "TEMP"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

export function serverArguments(model: EngineModel, port: number): string[] {
  return [
    "--model",
    model.file,
    "--alias",
    model.id,
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--ctx-size",
    String(model.contextTokens),
    // One request at a time gets the whole context; CoWork queues the others.
    "--parallel",
    "1",
    "--gpu-layers",
    "all",
    "--cache-ram",
    String(model.promptCacheMb),
    "--jinja",
    // Nothing is fetched, no web page is served and no state is shown to other programs.
    "--offline",
    "--no-ui",
    "--no-slots",
    ...(model.args ?? []),
  ];
}

interface Running {
  model: EngineModel;
  child: ChildProcess;
  port: number;
  apiKey: string;
  isReady: boolean;
  exited: Promise<void>;
  hasExited: boolean;
  /** Requests it is answering, and who waits for the last of them. */
  users: number;
  whenUnused: Array<() => void>;
  /** Its last lines, for the log when it ends by itself. */
  output: string;
  stopping: boolean;
}

export class LocalModelEngine {
  private running: Running | null = null;
  /** Starts, stops and changes of model happen one after the other. */
  private queue: Promise<unknown> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | undefined;
  private crashes: number[] = [];
  private closed = false;

  constructor(private readonly options: EngineOptions) {}

  /** The model in memory, once it answers. */
  get loadedId(): string | null {
    return this.running?.isReady ? this.running.model.id : null;
  }

  /** The model that is in memory or on its way there. */
  get currentId(): string | null {
    return this.running?.model.id ?? null;
  }

  /** Starts the model if needed and keeps it until `release`. */
  async use(model: EngineModel, signal?: AbortSignal): Promise<EngineConnection> {
    signal?.throwIfAborted();
    const starting = this.inOrder(async () => {
      const running = await this.ensure(model);
      running.users += 1;
      clearTimeout(this.idle);
      return running;
    });
    const running = await untilAborted(starting, signal).catch((error: unknown) => {
      // The caller is gone, but the model may still arrive.
      void starting.then((late) => this.leave(late)).catch(() => undefined);
      throw error;
    });
    let released = false;
    return {
      baseUrl: `http://127.0.0.1:${running.port}/v1`,
      apiKey: running.apiKey,
      crashed: async () => {
        // The broken connection is noticed a moment before the end of the server is.
        await Promise.race([running.exited, new Promise((resolve) => setTimeout(resolve, 500))]);
        return running.hasExited && !running.stopping;
      },
      release: () => {
        if (released) return;
        released = true;
        this.leave(running);
      },
    };
  }

  /** Ends the server now, also during a request, and waits until it is gone. */
  stop(): Promise<void> {
    clearTimeout(this.idle);
    // Not in order: what is waiting for its answer, or for it to load, would hold this up, and
    // the model that starts after it belongs to another task.
    return this.end();
  }

  /** For quitting: nothing starts after this. */
  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
    // Also one that was just about to start.
    await this.inOrder(() => this.end());
  }

  /** Forgets earlier crashes, because a person asked for another try. */
  forgive(): void {
    this.crashes = [];
  }

  private leave(running: Running): void {
    running.users -= 1;
    if (running.users > 0) return;
    for (const done of running.whenUnused.splice(0)) done();
    if (this.running !== running) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(
      () => {
        void this.inOrder(async () => {
          if (this.running === running && running.users === 0) await this.end();
        });
      },
      this.options.idleMs ?? LOCAL_MODEL_IDLE_MINUTES * 60_000,
    );
    this.idle.unref?.();
  }

  private inOrder<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action, action);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async ensure(model: EngineModel): Promise<Running> {
    if (this.closed) throw new Error("CoWork OS is closing.");
    const current = this.running;
    if (
      current &&
      !current.hasExited &&
      current.model.id === model.id &&
      current.model.contextTokens === model.contextTokens
    ) {
      return current;
    }
    // Another model waits until this one has answered.
    if (current && !current.hasExited && current.users > 0) {
      await Promise.race([
        current.exited,
        new Promise<void>((resolve) => current.whenUnused.push(resolve)),
      ]);
    }
    await this.end();
    const since = this.now() - CRASH_WINDOW_MS;
    this.crashes = this.crashes.filter((at) => at > since);
    if (this.crashes.length >= MAX_CRASHES) {
      throw new Error(
        "The model stopped several times in a row, usually because memory ran out. Close other apps or choose a smaller model in Settings > AI & Models, then try again.",
      );
    }
    return this.launch(model);
  }

  private async launch(model: EngineModel): Promise<Running> {
    const port = await freePort();
    const apiKey = randomBytes(32).toString("hex");
    const child = (this.options.start ?? startServer)(
      this.options.program(),
      serverArguments(model, port),
      serverEnvironment(apiKey),
    );
    const running: Running = {
      model,
      child,
      port,
      apiKey,
      isReady: false,
      exited: Promise.resolve(),
      hasExited: false,
      users: 0,
      whenUnused: [],
      output: "",
      stopping: false,
    };
    const keep = (chunk: Buffer) => {
      running.output = (running.output + chunk.toString()).slice(-4_000);
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    running.exited = new Promise((resolve) => {
      const over = (reason: string) => {
        if (running.hasExited) return;
        running.hasExited = true;
        running.isReady = false;
        dismissWatcher(child);
        if (this.running === running) this.running = null;
        if (!running.stopping) {
          this.crashes.push(this.now());
          logger.warn(`${model.id} ended by itself (${reason}). Its last output:`, running.output);
        }
        this.options.onChange?.();
        resolve();
      };
      child.once("exit", (code, signal) => over(signal ?? `code ${code}`));
      child.once("error", (error) => over(error.message));
    });
    this.running = running;
    try {
      await this.untilReady(running);
    } catch (error) {
      await this.end();
      throw error;
    }
    running.isReady = true;
    this.options.onChange?.();
    return running;
  }

  /** `/health` answers 200 once the model is loaded, and 503 while it loads. */
  private async untilReady(running: Running): Promise<void> {
    const deadline = this.now() + (this.options.startTimeoutMs ?? START_TIMEOUT_MS);
    while (this.now() < deadline) {
      if (running.hasExited) {
        throw new Error(
          "The model could not start. It may need more memory than is free: close other apps, then try again.",
        );
      }
      try {
        const response = await serverFetch(`http://127.0.0.1:${running.port}/health`, {
          signal: AbortSignal.timeout(2_000),
        });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // Not listening yet.
      }
      await Promise.race([running.exited, new Promise((resolve) => setTimeout(resolve, 250))]);
    }
    throw new Error("The model took too long to start.");
  }

  private async end(): Promise<void> {
    const running = this.running;
    if (!running) return;
    this.kill(running, "SIGTERM");
    const force = setTimeout(() => this.kill(running, "SIGKILL"), STOP_GRACE_MS);
    await running.exited;
    clearTimeout(force);
  }

  private kill(running: Running, signal: NodeJS.Signals): void {
    running.stopping = true;
    if (!running.hasExited) running.child.kill(signal);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

/** A cancelled task stops waiting; the model goes on loading for the next one. */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
