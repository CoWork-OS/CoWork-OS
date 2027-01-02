/** Agents that are inside `studio_wait` right now: one open wait per seat. */
import type { UnreadMessage } from "../contracts";

export type WaitOutcome =
  | { kind: "messages"; messages: UnreadMessage[]; more: number; text: string }
  | { kind: "held"; reason: "paused" | "hops" }
  | { kind: "time" }
  /** A message was put into the agent's session itself, which it reads only after this call. */
  | { kind: "session" }
  /** The program gave the call up, or the same agent waits in a newer call. */
  | { kind: "ended" }
  | { kind: "closed" };

export class Waiter {
  readonly result: Promise<WaitOutcome>;
  private resolve!: (outcome: WaitOutcome | PromiseLike<WaitOutcome>) => void;
  private settled = false;
  private readonly timer: NodeJS.Timeout;
  private readonly onAbort = () => void this.settle({ kind: "ended" });

  constructor(
    ms: number,
    private readonly signal: AbortSignal | undefined,
    private readonly onSettled: (waiter: Waiter) => void,
  ) {
    this.result = new Promise((resolve) => (this.resolve = resolve));
    this.timer = setTimeout(() => this.settle({ kind: "time" }), ms);
    this.timer.unref?.();
    signal?.addEventListener("abort", this.onAbort, { once: true });
    if (signal?.aborted) this.settle({ kind: "ended" });
  }

  get open(): boolean {
    return !this.settled;
  }

  /** False when it was over before: whoever wanted to hand something over still has it. */
  settle(outcome: WaitOutcome | Promise<WaitOutcome>): boolean {
    if (this.settled) return false;
    this.settled = true;
    clearTimeout(this.timer);
    this.signal?.removeEventListener("abort", this.onAbort);
    this.onSettled(this);
    this.resolve(outcome);
    return true;
  }
}

export class Waiters {
  private readonly open = new Map<string, Waiter>();

  start(seatId: string, ms: number, signal?: AbortSignal): Waiter {
    this.open.get(seatId)?.settle({ kind: "ended" });
    let over = false;
    const waiter = new Waiter(ms, signal, (ended) => {
      over = true;
      if (this.open.get(seatId) === ended) this.open.delete(seatId);
    });
    if (!over) this.open.set(seatId, waiter);
    return waiter;
  }

  get(seatId: string): Waiter | undefined {
    return this.open.get(seatId);
  }

  end(seatId: string): void {
    this.open.get(seatId)?.settle({ kind: "ended" });
  }

  close(): void {
    for (const waiter of this.open.values()) waiter.settle({ kind: "closed" });
  }
}
