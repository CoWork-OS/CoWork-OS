/**
 * The rentals as they stand in the database, with a copy in memory for questions that can't
 * wait. Each change reads the row again first, so two CoWork windows on one database add to each
 * other's writes instead of undoing them. The one thing that must never be lost, the order to
 * end a machine, has a place of its own that only grows.
 */
import { z } from "zod";
import type { StoredRental, StudioStore } from "../contracts";
import {
  isClosed,
  missingSince,
  type EndOrder,
  type RentalEntry,
  type RentalNotes,
} from "./policy";

const time = z.number().finite();

const notesSchema = z.object({
  periods: z
    .array(
      z.object({
        from: time,
        to: time.optional(),
        hourlyUsd: z.number().nonnegative(),
        stopped: z.boolean().optional(),
      }),
    )
    .max(500),
  hostKey: z.string().optional(),
  agreedHourlyUsd: z.number().nonnegative().optional(),
  address: z.object({ host: z.string(), port: z.number(), user: z.string() }).optional(),
  stoppedHourlyUsd: z.number().nonnegative().optional(),
  terminateAcceptedAt: time.optional(),
  missingSince: time.optional(),
  missingCount: z.number().optional(),
  unanswered: z.boolean().optional(),
  guardError: z.string().optional(),
  providerEndsAt: time.nullish(),
  pendingCapUsd: z.number().finite().nonnegative().optional(),
  pendingStop: z.object({ previous: time, requested: time }).optional(),
  forgotten: z.boolean().optional(),
  reopenedAt: time.optional(),
  restoreMachineId: z.string().optional(),
  task: z
    .object({
      taskId: z.string().min(1),
      estimateMinutes: z.number().finite().nonnegative(),
      estimateUsd: z.number().finite().nonnegative(),
    })
    .optional(),
  consent: z.string().optional(),
  disk: z.object({ name: z.string(), mountPoint: z.string() }).optional(),
  identityFile: z.string().optional(),
  endOnTime: z.boolean().optional(),
  startup: z.enum(["address", "booting", "connecting"]).optional().catch(undefined),
});

const endOrderSchema = z.object({
  at: time,
  // An order is an order: a reason that a newer version wrote must not make it disappear.
  reason: z.enum(["person", "done", "budget", "task", "time"]).catch("person"),
});

export interface RentalChange {
  expectedBudget?: string;
  rental?: Partial<StoredRental>;
  notes?: Partial<RentalNotes>;
}

const notesKey = (id: string) => `rental:${id}`;
const endKey = (id: string) => `rental-end:${id}`;

export class RentalLedger {
  private entries = new Map<string, RentalEntry>();
  private readonly turns = new Map<string, Promise<unknown>>();
  /** Counts writes, so a slow reading never puts an older row over a newer one. */
  private writes = 0;
  private reading: "new" | "read" | "failed" = "new";
  private readonly writtenAt = new Map<string, number>();

  constructor(
    private readonly store: StudioStore,
    private readonly changed: () => void,
  ) {}

  /** `failed`: never read so far, so nobody knows whether a machine is rented. */
  get state(): "new" | "read" | "failed" {
    return this.reading;
  }

  /** Newest first. */
  all(): RentalEntry[] {
    return [...this.entries.values()].sort((a, b) => b.rental.requestedAt - a.rental.requestedAt);
  }

  open(): RentalEntry[] {
    return this.all().filter((entry) => !isClosed(entry.rental.state));
  }

  get(id: string): RentalEntry | undefined {
    return this.entries.get(id);
  }

  /** Reads everything again; on a failure the copy in memory stays as it was. */
  async load(): Promise<void> {
    const begun = this.writes;
    const next = new Map<string, RentalEntry>();
    try {
      for (const rental of await this.store.listRentals(0)) {
        next.set(rental.id, await this.withNotes(rental));
      }
    } catch (error) {
      if (this.reading === "new") {
        this.reading = "failed";
        this.changed();
      }
      throw error;
    }
    const first = this.reading !== "read";
    this.reading = "read";
    for (const [id, entry] of this.entries) {
      if (!next.has(id) || (this.writtenAt.get(id) ?? 0) > begun) next.set(id, entry);
    }
    const before = JSON.stringify([...this.entries]);
    this.entries = next;
    if (first || JSON.stringify([...next]) !== before) this.changed();
  }

  /** Fails when the id exists already. */
  async insert(rental: StoredRental, notes: RentalNotes): Promise<void> {
    // First the notes: a row without them would have lost its host key and its price.
    await this.store.setValue(notesKey(rental.id), JSON.stringify(notes));
    await this.store.insertRental(rental);
    this.keep({ rental, notes });
    this.changed();
  }

  /**
   * Writes the order down. `still` is asked about the row as it is at that moment, after every
   * change that came before; with a no nothing is ordered.
   */
  orderEnd(
    id: string,
    order: EndOrder,
    still: (rental: StoredRental, notes: RentalNotes) => boolean = () => true,
  ): Promise<boolean> {
    return this.inTurn(id, async () => {
      const rental = await this.store.getRental(id);
      if (!rental || !still(rental, (await this.withNotes(rental, true)).notes)) return false;
      const before = await this.store.getValue(endKey(id));
      if (!before) await this.store.setValue(endKey(id), JSON.stringify(order));
      // Once the order is durable the machine cannot accept work, even if the next
      // row write fails or CoWork restarts in between.
      const entry = this.entries.get(id);
      if (entry) {
        this.keep({
          ...entry,
          rental: { ...rental, state: "ending" },
          endOrder: entry.endOrder ?? order,
        });
        this.changed();
      }
      return true;
    });
  }

  /** One change at a time per rental. `decide` sees the row as it is now, or answers null. */
  change(id: string, decide: (entry: RentalEntry) => RentalChange | null): Promise<RentalEntry> {
    return this.inTurn(id, () => this.apply(id, decide));
  }

  private inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(id) ?? Promise.resolve()).then(work);
    const settled = turn.catch(() => undefined);
    this.turns.set(id, settled);
    void settled.then(() => {
      if (this.turns.get(id) === settled) this.turns.delete(id);
    });
    return turn;
  }

  private async apply(
    id: string,
    decide: (entry: RentalEntry) => RentalChange | null,
  ): Promise<RentalEntry> {
    const rental = await this.store.getRental(id);
    if (!rental) throw new Error("That rental is not in the list.");
    const entry = await this.withNotes(rental, true);
    const change = decide(entry);
    const next: RentalEntry = {
      ...entry,
      rental: { ...rental, ...change?.rental },
      notes: { ...entry.notes, ...change?.notes },
    };
    // Whoever writes last, a machine that is to be ended stays so until it is gone.
    if (next.endOrder && !isClosed(next.rental.state)) next.rental.state = "ending";
    if (JSON.stringify(next.notes) !== JSON.stringify(entry.notes)) {
      await this.store.setValue(notesKey(id), JSON.stringify(next.notes));
    }
    if (JSON.stringify(next.rental) !== JSON.stringify(rental)) {
      await this.store.putRental(next.rental, change?.expectedBudget);
    }
    const before = JSON.stringify(this.entries.get(id));
    this.keep(next);
    if (JSON.stringify(next) !== before) this.changed();
    return next;
  }

  private keep(entry: RentalEntry): void {
    this.entries.set(entry.rental.id, entry);
    this.writtenAt.set(entry.rental.id, ++this.writes);
  }

  private async withNotes(rental: StoredRental, fresh = false): Promise<RentalEntry> {
    const known = this.entries.get(rental.id);
    // Another window can confirm a provisional disappearance without changing
    // the already closed rental row. Re-read its notes until that is settled.
    if (
      !fresh &&
      known &&
      isClosed(rental.state) &&
      isClosed(known.rental.state) &&
      missingSince(known) === undefined
    ) {
      return { ...known, rental };
    }
    const notes = parse(notesSchema, await this.store.getValue(notesKey(rental.id)));
    const endOrder = parse(endOrderSchema, await this.store.getValue(endKey(rental.id)));
    return {
      rental: endOrder && !isClosed(rental.state) ? { ...rental, state: "ending" } : rental,
      notes: notes ?? { periods: assumedPeriods(rental) },
      ...(endOrder ? { endOrder } : {}),
    };
  }
}

/** Without notes the row alone has to say what it cost: from ready to the end at its price. */
function assumedPeriods(rental: StoredRental): RentalNotes["periods"] {
  if (rental.readyAt === undefined) return [];
  return [
    {
      from: rental.readyAt,
      hourlyUsd: rental.hourlyUsd,
      ...(rental.endedAt === undefined ? {} : { to: rental.endedAt }),
    },
  ];
}

function parse<T>(schema: z.ZodType<T>, raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
