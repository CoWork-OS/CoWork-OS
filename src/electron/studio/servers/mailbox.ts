/**
 * Requests of the studio command, on CoWork's side. A request counts only when it is signed with
 * the pass of the turn it came from: the agent is known by that and never by what a request
 * says, so a program that writes into another agent's folder without its pass gets nowhere.
 *
 * A request can arrive twice, after a lost connection or a restart. What must not happen twice,
 * such as sending a message, is written down before it is done, and its answer afterwards.
 *
 * An answer can also bring messages to an agent that never reads it, when its program ended the
 * command that waited. The server says at the end of the turn which answers were left lying, and
 * the messages in those wait again.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { createLogger } from "../../utils/logger";
import type { StudioStore, StudioToolCall, StudioToolResult } from "../contracts";
import { isStudioToolName, type StudioToolName } from "../tools";
import { MAX_REQUEST_BYTES } from "./studio-command";

const log = createLogger("StudioServers");

const MAX_AT_ONCE = 12;
const MAX_ANSWER = 60_000;
const MAX_REMEMBERED = 60;
/** Answers with messages stay known until the end of the turn, by their ids alone. */
const MAX_WITH_MESSAGES = 500;
const ENDED_COMMAND: StudioToolResult = {
  ok: false,
  text: "The command was ended before an answer came. Messages for you are kept: studio inbox.",
};
/** These commands have lasting effects, including item revisions. */
const ONCE: readonly StudioToolName[] = [
  "studio_send",
  "studio_submit",
  "studio_claim",
  "studio_release",
  "studio_job_start",
  "studio_job_stop",
  "studio_item_update",
  "studio_shot_update",
];
/** These use messages up, so their answer is kept until it lies on the server. */
const KEPT: readonly StudioToolName[] = [...ONCE, "studio_inbox", "studio_wait"];
/** Pointless once nobody reads the answer; reading an inbox would even lose the messages. */
const ONLY_FOR_READER: readonly StudioToolName[] = [
  "studio_status",
  "studio_inbox",
  "studio_wait",
  "studio_claim",
  "studio_job_status",
];

const requestSchema = z.object({
  body: z.string().max(MAX_REQUEST_BYTES),
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});
const bodySchema = z.object({ tool: z.string().max(80), input: z.record(z.string(), z.unknown()) });
const ledgerSchema = z.record(
  z.string(),
  z.object({
    ok: z.boolean().optional(),
    text: z.string().optional(),
    /** Messages of the channel this answer brings. */
    messageIds: z.array(z.string()).optional(),
  }),
);
type Ledger = z.infer<typeof ledgerSchema>;

class UnreadableHistory extends Error {}

export function signRequest(pass: string, turnId: string, name: string, body: string): string {
  return createHmac("sha256", pass).update(`${turnId}\n${name}\n${body}`).digest("hex");
}

export class TurnMailbox {
  private readonly running = new Map<
    string,
    { tool: StudioToolName; stop: AbortController; done: Promise<void> }
  >();
  /** Requests whose command was ended while they were carried out. */
  private readonly left = new Set<string>();
  private ledger: Promise<Ledger> | null = null;
  private saved: Promise<void> = Promise.resolve();
  private readerGone = false;
  private closed = false;

  constructor(
    private readonly deps: {
      turnId: string;
      seatId: string;
      pass: string;
      store: StudioStore;
      now: () => number;
      callTool: (call: StudioToolCall) => Promise<StudioToolResult>;
      answer: (name: string, result: StudioToolResult) => void;
    },
  ) {}

  private get key(): string {
    return `server-requests:${this.deps.turnId}`;
  }

  receive(name: string, raw: string): void {
    // Shown again after a new connection, while its first run still goes on.
    if (this.closed || this.readerGone || this.running.has(name)) return;
    const request = this.read(name, raw);
    if (!request) {
      log.warn("Refused a request of the studio command that was not signed for its turn.");
      this.deps.answer(name, { ok: false, text: "This request was not accepted." });
      return;
    }
    if (this.running.size >= MAX_AT_ONCE) {
      this.deps.answer(name, {
        ok: false,
        text: "Too many studio commands at once. Wait for the others to end.",
      });
      return;
    }
    const stop = new AbortController();
    const done = this.carryOut(name, request, stop.signal)
      .catch((error: unknown) => {
        if (stop.signal.aborted) return;
        log.warn(`${request.tool} failed:`, error);
        this.deps.answer(name, {
          ok: false,
          text: error instanceof Error ? error.message : "CoWork OS could not do it.",
        });
      })
      .finally(() => {
        this.running.delete(name);
        this.left.delete(name);
      });
    this.running.set(name, { tool: request.tool, stop, done });
  }

  /** The answer is on the server; the request can't come again. */
  answered(name: string): void {
    if (this.readerGone) return;
    void this.change((ledger) => {
      const messageIds = ledger[name]?.messageIds;
      if (messageIds) ledger[name] = { messageIds };
      else delete ledger[name];
    });
  }

  /** The command that asked is gone: a wait that goes on would take messages for nobody. */
  gone(name: string): void {
    const call = this.running.get(name);
    if (!call || !ONLY_FOR_READER.includes(call.tool)) return;
    this.left.add(name);
    call.stop.abort();
  }

  /**
   * The program ended: calls only it could use are given up, the others are waited for, so a
   * message sent with the last breath still arrives. `unread` are the requests whose answer was
   * never read; when the server can't say, all of them count as unread.
   */
  async finish(unread?: readonly string[]): Promise<void> {
    this.readerGone = true;
    for (const call of this.running.values()) {
      if (ONLY_FOR_READER.includes(call.tool)) call.stop.abort();
    }
    await Promise.all([...this.running.values()].map((call) => call.done));
    await this.saved;
    // What was broken off by closing is not over; the turn is finished after the next start.
    if (this.closed) throw new Error("CoWork OS is closing.");
    await this.settleMessages(unread);
  }

  /** Only a durable terminal turn prevents a restart from showing its last requests again. */
  async forget(): Promise<void> {
    if (!this.readerGone) return;
    this.ledger = null;
    try {
      await this.deps.store.setValue(this.key, null);
    } catch (error) {
      // The completed turn must not reopen because its obsolete ledger could not be removed.
      log.warn("Could not clear the requests of a finished turn:", error);
    }
  }

  private async settleMessages(unread: readonly string[] | undefined): Promise<void> {
    const { seatId, store, now } = this.deps;
    const read: string[] = [];
    const lost: string[] = [];
    let ledger: Ledger;
    try {
      ledger = await this.readLedger();
    } catch (error) {
      if (!(error instanceof UnreadableHistory)) throw error;
      // Only one turn can be active for a seat. Without its receipts, preserve all
      // unacknowledged deliveries for that seat. Never roll back a confirmed read.
      const pending = await store.unreadFor(seatId, ["delivered"]);
      if (pending.length)
        await store.setDeliveries(
          seatId,
          pending.map((m) => m.id),
          "waiting",
          now(),
        );
      return;
    }
    for (const [name, { messageIds = [] }] of Object.entries(ledger)) {
      (unread && !unread.includes(name) ? read : lost).push(...messageIds);
    }
    if (read.length > 0) await store.setDeliveries(seatId, read, "read", now());
    if (lost.length > 0) await store.setDeliveries(seatId, lost, "waiting", now());
  }

  /** CoWork closes. What was not finished is shown again after the next start. */
  abort(): void {
    this.closed = true;
    for (const call of this.running.values()) call.stop.abort();
  }

  async close(): Promise<void> {
    this.abort();
    await Promise.all([...this.running.values()].map((call) => call.done));
    await this.saved;
  }

  private read(
    name: string,
    raw: string,
  ): { tool: StudioToolName; input: Record<string, unknown> } | null {
    try {
      const { body, sig } = requestSchema.parse(JSON.parse(raw));
      const expected = signRequest(this.deps.pass, this.deps.turnId, name, body);
      if (!timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"))) return null;
      const { tool, input } = bodySchema.parse(JSON.parse(body));
      return isStudioToolName(tool) ? { tool, input } : null;
    } catch {
      return null;
    }
  }

  private async carryOut(
    name: string,
    request: { tool: StudioToolName; input: Record<string, unknown> },
    signal: AbortSignal,
  ): Promise<void> {
    const before = (await this.readLedger())[name];
    if (before) {
      this.deps.answer(name, {
        ok: before.ok ?? false,
        text:
          before.text ??
          "CoWork OS was closed while it did this, so it may be done or not. Look at studio status before you repeat it.",
      });
      return;
    }
    if (ONCE.includes(request.tool)) {
      // A failure here must stop the command before any lasting change.
      await this.change((ledger) => {
        ledger[name] = {};
      });
    }
    if (signal.aborted) {
      // Nothing was done yet, so after the next start it is done as if it came for the first time.
      if (this.left.has(name)) this.deps.answer(name, ENDED_COMMAND);
      else if (ONCE.includes(request.tool)) {
        await this.change((ledger) => {
          delete ledger[name];
        });
      }
      return;
    }
    let result: StudioToolResult;
    try {
      result = await this.deps.callTool({
        seatId: this.deps.seatId,
        tool: request.tool,
        input: request.input,
        signal,
      });
    } catch (error) {
      if (signal.aborted && !this.left.has(name)) throw error;
      log.warn(`${request.tool} failed:`, error);
      result = {
        ok: false,
        text: error instanceof Error ? error.message : "CoWork OS could not do it.",
      };
    }
    // An answer that says "cancelled" because CoWork closes must not be the last word.
    if (signal.aborted && !result.ok) {
      if (!this.left.has(name)) return;
      result = ENDED_COMMAND;
    }
    const answer = { ok: result.ok, text: result.text.slice(0, MAX_ANSWER) };
    if (KEPT.includes(request.tool)) {
      const { messageIds } = result;
      try {
        await this.change((ledger) => {
          ledger[name] = { ...answer, ...(messageIds?.length ? { messageIds } : {}) };
        });
      } catch (error) {
        // A lasting command already has its write-ahead record. An inbox answer has no
        // such record, so keep its messages available if we can't remember the receipt.
        if (messageIds?.length) {
          await this.deps.store.setDeliveries(
            this.deps.seatId,
            messageIds,
            "waiting",
            this.deps.now(),
          );
          throw error;
        }
      }
    }
    this.deps.answer(name, answer);
  }

  private readLedger(): Promise<Ledger> {
    this.ledger ??= this.deps.store
      .getValue(this.key)
      .then((value) => {
        try {
          return ledgerSchema.parse(JSON.parse(value ?? "{}"));
        } catch {
          // Missing means a new turn. An unreadable record may contain a completed command.
          throw new UnreadableHistory(
            "The command history is unreadable. Check project activity before trying again.",
          );
        }
      })
      .catch((error: unknown) => {
        this.ledger = null;
        throw error;
      });
    return this.ledger;
  }

  private change(edit: (ledger: Ledger) => void): Promise<void> {
    const write = this.saved.then(async () => {
      const ledger = { ...(await this.readLedger()) };
      const before = Object.keys(ledger).length;
      edit(ledger);
      const entries = Object.values(ledger);
      if (before === 0 && entries.length === 0) return;
      // These are still outstanding. Dropping an older one would allow it to run twice
      // or lose the ids of messages that still need a receipt.
      const withMessages = entries.filter((entry) => entry.messageIds).length;
      if (withMessages > MAX_WITH_MESSAGES || entries.length - withMessages > MAX_REMEMBERED) {
        throw new Error("Too many outstanding studio commands. End this turn before continuing.");
      }
      await this.deps.store.setValue(this.key, entries.length > 0 ? JSON.stringify(ledger) : null);
      this.ledger = Promise.resolve(ledger);
    });
    this.saved = write.catch((error: unknown) =>
      log.warn("Could not store the state of a request:", error),
    );
    return write;
  }
}
