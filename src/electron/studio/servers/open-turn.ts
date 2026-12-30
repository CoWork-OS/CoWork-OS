/**
 * One turn that is not over yet. What its program reports is stored together with the number of
 * lines read, so that after a restart reading goes on at exactly the right place.
 */
import type { StudioTurnEvent } from "../../../shared/studio";
import type { StoredTurn, StudioStore } from "../contracts";
import { ClaudeEvents } from "./claude-events";
import { CodexEvents } from "./codex-events";
import type { TurnEnd } from "./follower";
import type { TurnMailbox } from "./mailbox";
import { explainFailure, type ProblemPlace, type TurnProblem } from "./problems";
import { oneLine, PROGRAM_NAMES, type TurnReader } from "./turn-events";

export interface TurnOutcome {
  state: "done" | "failed" | "stopped" | "lost";
  error?: string;
  kind?: TurnProblem;
}

/** What the agent is doing, in a few words, from the newest event that tells it. */
function describeStep(events: readonly StudioTurnEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type === "tool") return `${event.name} ${event.summary}`.trim().slice(0, 200);
    if (event.type === "text") return oneLine(event.text, 200);
    if (event.type === "thinking") return "Thinking";
  }
  return undefined;
}

export class OpenTurn {
  readonly reader: TurnReader;
  /** Stops the preparation of the turn, while there is one. */
  readonly launching = new AbortController();
  /** Settles when nothing more is sent to the server to start it. Never rejects. */
  launched: Promise<void> = Promise.resolve();
  /** The person asked to stop it. */
  stopping = false;
  /** Its end was read and is being written down. */
  finishing = false;
  /** The provider confirmed the end, even if the last connection to the server was lost. */
  machineEndedAt?: number;
  step: string | undefined;
  lastActiveAt: number;
  readonly closed: Promise<void>;
  private resolveClosed: () => void = () => undefined;

  constructor(
    public stored: StoredTurn,
    readonly deps: {
      store: StudioStore;
      now: () => number;
      place: ProblemPlace;
      accountId: string;
      mailbox: TurnMailbox;
    },
  ) {
    this.reader = deps.place.program === "claude" ? new ClaudeEvents() : new CodexEvents();
    this.lastActiveAt = stored.startedAt;
    this.closed = new Promise((resolve) => {
      this.resolveClosed = resolve;
    });
  }

  get id(): string {
    return this.stored.id;
  }

  get mailbox(): TurnMailbox {
    return this.deps.mailbox;
  }

  restore(events: readonly StudioTurnEvent[]): void {
    this.step = describeStep(events);
    if (this.reader instanceof CodexEvents) this.reader.restore(events);
  }

  /** Lines that begin at `from`. False when they don't fit to what was read before. */
  async read(from: number, lines: string[]): Promise<boolean> {
    const { store } = this.deps;
    const start = this.stored.linesRead;
    if (from > start) return false;
    const fresh = lines.slice(start - from);
    if (fresh.length === 0) return true;
    const events = fresh.flatMap((line) => this.reader.line(line));
    // First what the lines say about the whole turn: read twice it stays the same, while lines
    // that count as read are never looked at again.
    await this.saveFacts();
    const end = start + fresh.length;
    if (!(await store.appendTurnEvents(this.id, start, end, events))) {
      const known = await store.getTurn(this.id);
      if (known) this.stored = { ...this.stored, linesRead: known.linesRead };
      return false;
    }
    this.stored = { ...this.stored, linesRead: end };
    this.step = describeStep(events) ?? this.step;
    this.lastActiveAt = this.deps.now();
    return true;
  }

  async markRunning(): Promise<boolean> {
    if (this.stored.state !== "starting") return false;
    await this.save({ state: "running" });
    return true;
  }

  private async saveFacts(): Promise<void> {
    const { facts } = this.reader;
    const change: Partial<StoredTurn> = {};
    if (this.stored.state === "starting") change.state = "running";
    if (facts.sessionId && facts.sessionId !== this.stored.sessionId) {
      change.sessionId = facts.sessionId;
    }
    if (facts.finished) {
      const usage = await this.usage();
      if (JSON.stringify(usage) !== JSON.stringify(this.stored.usage)) change.usage = usage;
      if (facts.problem !== this.stored.error) change.error = facts.problem;
    }
    if (Object.keys(change).length > 0) await this.save(change);
  }

  private async usage(): Promise<StoredTurn["usage"]> {
    const { usage } = this.reader.facts;
    const sessionId = this.reader.facts.sessionId ?? this.stored.sessionId;
    if (usage?.costUsd === undefined || !sessionId) return usage;
    const sessionTotalUsd = usage.costUsd;
    const earlier = await this.deps.store.earlierTurnCost(this.id, sessionId, sessionTotalUsd);
    return { ...usage, sessionTotalUsd, costUsd: Math.max(0, sessionTotalUsd - earlier) };
  }

  private async save(change: Partial<StoredTurn>): Promise<void> {
    const next = { ...this.stored, ...change };
    await this.deps.store.putTurn(next);
    this.stored = { ...next, linesRead: Math.max(next.linesRead, this.stored.linesRead) };
  }

  /** Writes down how the turn ended, after everything it asked for was done. */
  async finish(end: TurnEnd): Promise<TurnOutcome> {
    const rest = this.reader.flush();
    const { linesRead } = this.stored;
    if (rest.length > 0) {
      await this.deps.store.appendTurnEvents(this.id, linesRead, linesRead, rest);
    }
    await this.mailbox.finish(end.unread);
    const outcome = this.outcome(end);
    await this.conclude(outcome);
    return outcome;
  }

  async conclude(outcome: TurnOutcome): Promise<void> {
    await this.save({
      state: outcome.state,
      error: outcome.error,
      endedAt: this.stored.endedAt ?? this.machineEndedAt ?? this.deps.now(),
    });
    await this.mailbox.forget();
    this.resolveClosed();
  }

  private outcome(end: TurnEnd): TurnOutcome {
    const { place } = this.deps;
    const program = PROGRAM_NAMES[place.program];
    const { facts } = this.reader;
    // After a restart the reader has not seen the program's last word, but it was stored.
    const finished = facts.finished || this.stored.usage !== undefined;
    const problem = facts.problem ?? (facts.finished ? undefined : this.stored.error);
    if (end.stopped) return { state: "stopped" };
    if (end.state === "missing") {
      return {
        state: "failed",
        error: `The turn did not start on ${place.machine}. Hand the messages over again.`,
      };
    }
    if (end.timedOut) {
      return {
        state: "failed",
        error: `${program} worked for the longest time allowed for one turn and was ended. Send a message to go on.`,
      };
    }
    if (problem) {
      const { kind, text } = explainFailure({ ...facts, problem }, end.stderr, place);
      return { state: "failed", error: text, kind };
    }
    if (end.state === "lost" && !finished) {
      if (this.machineEndedAt !== undefined) {
        return {
          state: "lost",
          error:
            "The rented machine ended before the agent reported a result. Check waiting messages before starting another turn.",
        };
      }
      return {
        state: "lost",
        error: `${program} ended on ${place.machine} without a word: the server restarted, or it ends a user's programs when the connection closes ("loginctl enable-linger" on the server prevents that). Send a message to go on.`,
      };
    }
    if (finished || (end.exitCode === 0 && this.stored.linesRead > 0)) return { state: "done" };
    const { kind, text } = explainFailure(facts, end.stderr, place);
    return { state: "failed", error: text, kind };
  }
}
