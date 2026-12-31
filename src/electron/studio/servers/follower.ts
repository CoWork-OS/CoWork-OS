/**
 * Keeps one connection to a server for all turns that run there, and opens it again when it
 * breaks. What was read is kept by the caller, turn by turn; this only asks for the lines after
 * it, so a lost connection, a closed laptop or a restart of CoWork loses nothing.
 */
import { randomBytes } from "crypto";
import { PassThrough, type Readable } from "stream";
import { z } from "zod";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { machineScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { createLogger } from "../../utils/logger";
import { FOLLOWER_SCRIPT } from "./follower-script";
import { REPLY_MARK, RUN_PYTHON } from "./turn-script";

const log = createLogger("StudioServers");

/** Longest message the script can send; anything longer is noise. */
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
/** A connection that worked for this long was a good one, so the next attempt comes soon. */
const STEADY_MS = 20_000;

export interface FollowedTurn {
  turnId: string;
  seatId: string;
  jobId: string;
  /** A delayed launch must see the stop before a missing job frees the seat. */
  cancelIfMissing?: boolean;
}

export interface TurnEnd {
  state: "ended" | "lost" | "missing";
  exitCode?: number;
  /** CoWork had asked it to stop. */
  stopped: boolean;
  /** It ran into its time limit. */
  timedOut: boolean;
  /** Lines of output there are in all. */
  lines: number;
  stderr: string;
  /** Requests whose answer the program never read. */
  unread?: string[];
}

export interface FollowerListener {
  /** Lines the caller has stored; the connection goes on behind them. */
  linesRead(turnId: string): number;
  onLines(turnId: string, from: number, lines: string[]): Promise<void>;
  onRunning(turnId: string): Promise<void>;
  onRequest(turnId: string, name: string, raw: string): void;
  /** The answer lies on the server, so the request can't come again. */
  onAnswered(turnId: string, name: string): void;
  /** The command that made the request was ended before it got its answer. */
  onGone(turnId: string, name: string): void;
  onEnd(turnId: string, end: TurnEnd): Promise<void>;
  onConnection(connected: boolean, problem?: string): void;
}

export interface FollowerTiming {
  /** Waits between attempts; the last one repeats. */
  backoffMs: readonly number[];
  pollSeconds: number;
  pingMs: number;
  /** Silence after which either side gives the connection up. */
  silenceMs: number;
  /** A connection is renewed after this time. */
  connectionMs: number;
}

export const FOLLOWER_TIMING: FollowerTiming = {
  backoffMs: [1_000, 2_000, 5_000, 10_000, 30_000, 60_000],
  pollSeconds: 0.4,
  pingMs: 5_000,
  silenceMs: 45_000,
  connectionMs: 6 * 60 * 60_000,
};

const id = z.string().min(1).max(80);
const optionalNumber = z.number().nullish();
const messageSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello") }),
  z.object({ t: z.literal("beat") }),
  z.object({ t: z.literal("fatal"), problem: z.string().max(80) }),
  z.object({ t: z.literal("running"), turn: id }),
  z.object({
    t: z.literal("lines"),
    turn: id,
    from: z.number().int().min(0),
    lines: z.array(z.string()).max(1_000),
  }),
  z.object({ t: z.literal("request"), turn: id, name: id, raw: z.string() }),
  z.object({ t: z.literal("answered"), turn: id, name: id }),
  z.object({ t: z.literal("gone"), turn: id, name: id }),
  z.object({
    t: z.literal("end"),
    turn: id,
    state: z.enum(["ended", "lost", "missing"]),
    exit: optionalNumber,
    stopped: z.boolean(),
    elapsed: optionalNumber,
    limit: optionalNumber,
    lines: z.number().int().min(0),
    stderr: z.string().max(20_000),
    unread: z.array(id).max(1_000).nullable(),
  }),
]);
type Message = z.infer<typeof messageSchema>;

/** Splits a stream into lines without joining a long one again and again. */
async function* linesOf(stream: Readable): AsyncGenerator<string> {
  let parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    let data = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    for (let at = data.indexOf(10); at >= 0; at = data.indexOf(10)) {
      parts.push(data.subarray(0, at));
      size += at;
      if (size <= MAX_MESSAGE_BYTES) yield Buffer.concat(parts).toString("utf8");
      parts = [];
      size = 0;
      data = data.subarray(at + 1);
    }
    size += data.length;
    if (size <= MAX_MESSAGE_BYTES) parts.push(data);
    else parts = [];
  }
}

export class MachineFollower {
  private turns = new Map<string, FollowedTurn>();
  private input: PassThrough | null = null;
  private connected = false;
  /** When the present or last connection began to work. */
  private connectedAt: number | null = null;
  private loop: Promise<void> | null = null;
  private closing = new AbortController();
  private wake: (() => void) | null = null;

  constructor(
    private readonly deps: {
      run: RemoteRunner;
      /** Read again for every connection: address and trusted key can change. */
      machine: () => GpuMachine | undefined;
      /** Tells this CoWork from another one that uses the same server. */
      clientId: string;
      listener: FollowerListener;
      timing: FollowerTiming;
      now: () => number;
    },
  ) {}

  get size(): number {
    return this.turns.size;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  follow(turn: FollowedTurn): void {
    if (this.closing.signal.aborted) return;
    this.turns.set(turn.turnId, turn);
    if (this.connected) this.sendFollow(turn);
    this.hurry();
    this.start();
  }

  private start(): void {
    this.loop ??= this.keepConnected()
      .catch((error: unknown) => log.error("Following a server failed:", error))
      .finally(() => {
        this.loop = null;
        // A turn can be added at the very moment the loop finds nothing left to do.
        if (this.turns.size > 0 && !this.closing.signal.aborted) this.start();
      });
  }

  /** Starts again behind the lines the caller really has. */
  again(turnId: string): void {
    const turn = this.turns.get(turnId);
    if (turn && this.connected) this.sendFollow(turn);
  }

  /** The turn is over and everything about it was read. */
  drop(turnId: string): void {
    if (!this.turns.delete(turnId)) return;
    this.send({ c: "drop", turn: turnId, close: true });
    if (this.turns.size === 0) this.input?.end();
  }

  answer(turnId: string, name: string, result: { ok: boolean; text: string }): void {
    // Without a connection nothing is lost: the request is shown again on the next one.
    this.send({ c: "answer", turn: turnId, name, ok: result.ok, text: result.text });
  }

  /** Tries now instead of at the end of a wait. */
  hurry(): void {
    this.wake?.();
  }

  /** Ends the connection. The turns go on there. */
  async close(): Promise<void> {
    this.closing.abort();
    this.hurry();
    await this.loop;
  }

  private send(order: Record<string, unknown>): void {
    if (!this.connected || !this.input || this.input.writableEnded) return;
    this.input.write(`${JSON.stringify(order)}\n`);
  }

  private sendFollow(turn: FollowedTurn): void {
    this.send({
      c: "follow",
      seat: turn.seatId,
      turn: turn.turnId,
      job: turn.jobId,
      cancelIfMissing: turn.cancelIfMissing,
      from: this.deps.listener.linesRead(turn.turnId),
    });
  }

  private async keepConnected(): Promise<void> {
    const { backoffMs } = this.deps.timing;
    let failures = 0;
    while (this.turns.size > 0 && !this.closing.signal.aborted) {
      this.connectedAt = null;
      const problem = await this.connectOnce();
      if (this.turns.size === 0 || this.closing.signal.aborted) break;
      // The script ends by itself when nothing is left to follow; new turns need a new one.
      if (problem === null) continue;
      // Counted from its first word: a server that is away can take longer than this to refuse.
      if (this.connectedAt !== null && this.deps.now() - this.connectedAt > STEADY_MS) failures = 0;
      this.deps.listener.onConnection(false, problem);
      const wait = backoffMs[Math.min(failures, backoffMs.length - 1)] ?? 0;
      failures += 1;
      await this.pause(wait);
    }
  }

  private pause(ms: number): Promise<void> {
    if (this.closing.signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  /** One connection from start to end. Null when it ended because nothing was left to do. */
  private async connectOnce(): Promise<string | null> {
    const { run, timing, clientId } = this.deps;
    const machine = this.deps.machine();
    if (!machine) return "The machine is no longer in CoWork OS's list.";
    const input = new PassThrough();
    // Writing to a connection that just broke is no error; the loop deals with its end.
    input.on("error", () => undefined);
    this.input = input;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, this.closing.signal]);
    let heard = this.deps.now();
    let fatal = "";
    let renewed = false;
    let silent = false;
    const pings = setInterval(() => {
      if (this.deps.now() - heard > timing.silenceMs) {
        silent = true;
        return stop.abort();
      }
      this.send({ c: "ping" });
    }, timing.pingMs);
    const renewal = setTimeout(() => {
      renewed = true;
      stop.abort();
    }, timing.connectionMs);
    try {
      const result = await run(
        machine,
        machineScript(machine, RUN_PYTHON, [
          FOLLOWER_SCRIPT,
          "plain",
          clientId,
          randomBytes(8).toString("hex"),
          String(timing.pollSeconds),
          String(timing.silenceMs / 1000),
        ]),
        {
          input,
          // `connectionMs` ends it first; this is the runner's own last resort.
          timeoutMs: timing.connectionMs + 60_000,
          signal,
          onStdout: async (stdout) => {
            for await (const line of linesOf(stdout)) {
              const message = this.parse(line);
              if (!message) continue;
              heard = this.deps.now();
              if (message.t === "fatal") {
                fatal = message.problem;
                return;
              }
              await this.receive(message);
              // Storing took its time, which was not the server's silence.
              heard = this.deps.now();
            }
          },
        },
      );
      if (fatal === "python") return `python3 is not installed on ${machine.name}.`;
      // We ended it ourselves, because for a moment there was nothing to follow.
      if (this.turns.size === 0 || input.writableEnded) return null;
      const reason = result.stderr.trim().split("\n").at(-1)?.slice(0, 200);
      if (reason) log.warn(`The connection to ${machine.name} ended: ${reason}`);
      return `The connection to ${machine.name} ended.`;
    } catch (error) {
      if (renewed) return null;
      if (silent) return `${machine.name} stopped answering.`;
      return error instanceof Error ? error.message : String(error);
    } finally {
      clearInterval(pings);
      clearTimeout(renewal);
      this.connected = false;
      this.input = null;
      input.destroy();
    }
  }

  private parse(line: string): Message | null {
    // A login script on the server may print something of its own.
    if (!line.startsWith(REPLY_MARK)) return null;
    try {
      const parsed = messageSchema.safeParse(JSON.parse(line.slice(REPLY_MARK.length)));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async receive(message: Message): Promise<void> {
    const { listener } = this.deps;
    if (message.t === "hello") {
      this.connected = true;
      this.connectedAt = this.deps.now();
      for (const turn of this.turns.values()) this.sendFollow(turn);
      listener.onConnection(true);
      return;
    }
    if (message.t === "beat" || message.t === "fatal" || !this.turns.has(message.turn)) return;
    switch (message.t) {
      case "running":
        return listener.onRunning(message.turn);
      case "lines":
        return listener.onLines(message.turn, message.from, message.lines);
      case "request":
        return listener.onRequest(message.turn, message.name, message.raw);
      case "answered":
        return listener.onAnswered(message.turn, message.name);
      case "gone":
        return listener.onGone(message.turn, message.name);
      case "end": {
        const { exit, elapsed, limit } = message;
        return listener.onEnd(message.turn, {
          state: message.state,
          ...(exit === null || exit === undefined ? {} : { exitCode: exit }),
          stopped: message.stopped,
          timedOut:
            (exit === 124 || exit === 137) && Boolean(limit) && (elapsed ?? 0) >= (limit ?? 0),
          lines: message.lines,
          stderr: message.stderr,
          ...(message.unread ? { unread: message.unread } : {}),
        });
      }
    }
  }
}
