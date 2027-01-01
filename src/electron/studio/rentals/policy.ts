/**
 * The arithmetic of rented machines: what they cost, what they may still cost, and when they
 * end. Pure functions, so every rule about money can be tested without a provider.
 */
import {
  rentalPriceUnknown,
  type StudioCloudId,
  type StudioRentalStartup,
  type StudioRentalState,
} from "../../../shared/studio";
import type { StoredRental } from "../contracts";
import type { InstanceAddress } from "./providers/types";

export const MONTH_LIMIT_KEY = "rentals-month-limit";

/** Compare the same set of open commitments inside the database transaction that changes a plan.
 * This also catches a changed monthly limit between the window's check and the write. */
export function budgetVersion(rentals: readonly StoredRental[], limit: string | null): string {
  const plans = rentals
    .filter((rental) => !isClosed(rental.state))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(({ id, requestedAt, endsAt, hourlyUsd, capUsd }) => [
      id,
      requestedAt,
      endsAt,
      hourlyUsd,
      capUsd,
    ]);
  return JSON.stringify([limit, plans]);
}

/** A stretch of time at one price. The last one has no end while the machine costs money. */
export interface BillingPeriod {
  from: number;
  to?: number;
  hourlyUsd: number;
  /** Switched off: only the disk is paid for. */
  stopped?: boolean;
}

/** What the service remembers about a rental beside its row in the ledger. */
export interface RentalNotes {
  periods: BillingPeriod[];
  /** Host key the provider was asked to install, trusted before the first connection. */
  hostKey?: string;
  /** The price the person agreed to; the row follows what the provider really charges. */
  agreedHourlyUsd?: number;
  /** The address the machine was last saved with. */
  address?: InstanceAddress;
  /** What was paid for a stopped machine when it was rented. */
  stoppedHourlyUsd?: number;
  /** The provider accepted the order to end it. */
  terminateAcceptedAt?: number;
  /** Not in the provider's list since then, and how many readings said so. */
  missingSince?: number;
  missingCount?: number;
  /** The provider's answer to the request to rent it never came. */
  unanswered?: boolean;
  /** The provider's own planned end differs from ours and could not be set. */
  guardError?: string;
  /** Last stop accepted or reported by the provider. Null when no stop can be relied on. */
  providerEndsAt?: number | null;
  /** Do not spend a reduction elsewhere before the provider accepts the lower cap. */
  pendingCapUsd?: number;
  /** Previous exposure on a recovered machine, even if its hourly price was unknown at edit time. */
  pendingStop?: { previous: number; requested: number };
  /** Taken off the list by the person. The row stays, for costs and for its tag. */
  forgotten?: boolean;
  /** Counted as ended or not rented until the provider listed it again at this time. */
  reopenedAt?: number;
  /** Restore this machine once, only when its original provider instance came back. */
  restoreMachineId?: string;
  /** Set when a session rented it: its budget then ends the machine. */
  task?: RentalTask;
  /** What that session could do when the person agreed: the yes covers the machine's use too. */
  consent?: string;
  /** The disk of the person's account that was attached at the start. */
  disk?: { name: string; mountPoint: string };
  /** The private key file it was rented with; absent: CoWork OS's own. */
  identityFile?: string;
  /** The person agreed that CoWork OS ends it at its planned end. Absent in older rentals. */
  endOnTime?: boolean;
  /** What the provider last said about a machine that is not ready yet. */
  startup?: StudioRentalStartup;
}

/** What the person agreed to when a session asked for a machine. */
export interface RentalTask {
  /** The session the person started, also when one of its sub-agents does the work. */
  taskId: string;
  estimateMinutes: number;
  estimateUsd: number;
}

/** Written on its own the moment a rental is to be ended, so no other writer can lose it. */
export interface EndOrder {
  at: number;
  /**
   * `budget`: what a session may spend is used up. `task`: the session that rented it asked.
   * `time`: the planned end at which the person agreed to end it.
   */
  reason: "person" | "done" | "budget" | "task" | "time";
}

export interface RentalEntry {
  rental: StoredRental;
  notes: RentalNotes;
  endOrder?: EndOrder;
}

/** A missing listing and lookup can both be temporary. A confirmed deletion is different. */
export function missingSince({ rental, notes }: RentalEntry): number | undefined {
  return rental.state === "ended" && rental.instanceId && notes.terminateAcceptedAt === undefined
    ? notes.missingSince
    : undefined;
}

export function mayStillBill(entry: RentalEntry): boolean {
  return !isClosed(entry.rental.state) || missingSince(entry) !== undefined;
}

const HOUR_MS = 3_600_000;

export const MINUTE_MS = 60_000;
/** How long the person can still stop an automatic end. */
export const END_COUNTDOWN_MS = 10 * MINUTE_MS;
/** A row without an instance that is older than this has lost its launch request. */
export const LAUNCH_WINDOW_MS = 3 * MINUTE_MS;
/** A new machine can be missing from a provider's list for a while. */
export const SETTLE_MS = 10 * MINUTE_MS;
/** After this, a launch without an answer did not happen. */
export const SEARCH_MS = 30 * MINUTE_MS;
export const SLOW_START_MS = 20 * MINUTE_MS;

export function isClosed(state: StudioRentalState): boolean {
  return state === "ended" || state === "failed";
}

/** What the periods cost between two times. */
export function costBetween(
  periods: readonly BillingPeriod[],
  start: number,
  end: number,
  now: number,
): number {
  let usd = 0;
  for (const period of periods) {
    const from = Math.max(period.from, start);
    const to = Math.min(period.to ?? now, end, now);
    if (to > from) usd += ((to - from) / HOUR_MS) * period.hourlyUsd;
  }
  return usd;
}

export function costOf(entry: RentalEntry, now: number): number {
  return cents(costBetween(entry.notes.periods, Number.NEGATIVE_INFINITY, now, now));
}

export function cents(usd: number): number {
  return Math.round(usd * 100) / 100;
}

/** What it costs an hour right now; nothing before the provider starts to charge. */
export function runningRate(entry: RentalEntry): number {
  if (isClosed(entry.rental.state)) return 0;
  const last = entry.notes.periods.at(-1);
  return last && last.to === undefined ? last.hourlyUsd : 0;
}

/** Midnight and the first of the month on the person's own clock. */
export function dayStart(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function monthStart(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

/**
 * The most a rental may cost by its planned end. Where the provider keeps no end itself nothing
 * stops the machine at its cap, so all its hours count.
 */
export function mayCostUsd(
  rental: Pick<StoredRental, "capUsd" | "hourlyUsd" | "requestedAt" | "endsAt" | "recovered">,
  endsItself: boolean,
): number {
  // A recovered machine has no original agreement here. Its estimated cap (one cent in
  // older rows without a price) is no assurance that the provider will stop it then.
  if (endsItself && !rental.recovered) return rental.capUsd;
  const hours = Math.max(0, rental.endsAt - rental.requestedAt) / HOUR_MS;
  return Math.max(rental.capUsd, cents(hours * rental.hourlyUsd));
}

export function recoveredCapUsd(requestedAt: number, endsAt: number, hourlyUsd: number): number {
  if (!(hourlyUsd > 0)) return 0;
  return Math.max(0.01, cents((hourlyUsd * Math.max(0, endsAt - requestedAt)) / HOUR_MS));
}

/**
 * What this month may cost with everything that is rented now. An open rental counts with all
 * it may cost. No total is safe while a recovered machine has no price.
 */
export function monthCommitted(
  entries: readonly RentalEntry[],
  now: number,
  endsItself: (cloud: StudioCloudId) => boolean,
): number | undefined {
  if (entries.some((entry) => mayStillBill(entry) && rentalPriceUnknown(entry.rental)))
    return undefined;
  const start = monthStart(now);
  return cents(
    entries.reduce((sum, entry) => {
      const spent = costBetween(entry.notes.periods, start, now, now);
      if (!mayStillBill(entry)) return sum + spent;
      const { rental, notes } = entry;
      // Shortening the local plan cannot free hours the provider may still bill.
      // Keep time, not just dollars, so a later price also applies after a restart.
      const endsAt =
        rental.recovered && endsItself(rental.cloud)
          ? Math.max(rental.endsAt, notes.providerEndsAt ?? 0, notes.pendingStop?.previous ?? 0)
          : rental.endsAt;
      return (
        sum +
        Math.max(
          spent,
          entry.notes.pendingCapUsd ?? 0,
          mayCostUsd({ ...rental, endsAt }, endsItself(rental.cloud)),
        )
      );
    }, 0),
  );
}

/** When the provider should end it: the planned end, or earlier once the money is used up. */
export function agreedEnd(rental: StoredRental, capsSpend: boolean): number {
  if (capsSpend || rental.hourlyUsd <= 0) return rental.endsAt;
  const spentAt = rental.requestedAt + (rental.capUsd / rental.hourlyUsd) * HOUR_MS;
  return Math.min(rental.endsAt, Math.round(spentAt));
}

/** True from the planned end on, when the person agreed that CoWork OS ends the machine then. */
export function isPastAgreedEnd({ rental, notes }: RentalEntry, now: number): boolean {
  return (
    notes.endOnTime === true &&
    !notes.task &&
    !rental.recovered &&
    !isClosed(rental.state) &&
    now >= rental.endsAt
  );
}

// ---- Machines a session rented -----------------------------------------------------------------

/** Ending takes a moment and money is only looked at in rounds, so a budget ends a little early. */
export const STOP_AHEAD_MS = 2 * MINUTE_MS;
/** From the order to the first login, and to install what is missing and try one small piece. */
export const START_ALLOWANCE_MINUTES = 5;
export const SETUP_ALLOWANCE_MINUTES = 10;

export function taskEstimate(
  workMinutes: number,
  hourlyUsd: number,
): { minutes: number; usd: number } {
  const minutes = Math.ceil(workMinutes) + START_ALLOWANCE_MINUTES + SETUP_ALLOWANCE_MINUTES;
  return { minutes, usd: Math.ceil((minutes / 60) * hourlyUsd * 100 - 1e-6) / 100 };
}

/** The hours a budget pays for, counted from the order although billing starts later. */
export function budgetHours(budgetUsd: number, hourlyUsd: number): number {
  return hourlyUsd > 0 ? budgetUsd / hourlyUsd : 0;
}

/**
 * When a machine that a session rented is ended, whatever still runs on it: shortly before its
 * planned end, or before its real cost reaches the budget, which comes first when the provider
 * charges more than was agreed. Undefined for a person's own rental, whose limits only warn.
 */
export function budgetStopAt(
  { rental, notes }: Pick<RentalEntry, "rental" | "notes">,
  now: number,
): number | undefined {
  if (!notes.task || rental.recovered) return undefined;
  const last = notes.periods.at(-1);
  const spent = costBetween(notes.periods, Number.NEGATIVE_INFINITY, now, now);
  const rate =
    last && last.to === undefined && !last.stopped
      ? Math.max(last.hourlyUsd, rental.hourlyUsd)
      : (last?.hourlyUsd ?? 0);
  const left = rental.capUsd - spent;
  let usedUpAt = Number.POSITIVE_INFINITY;
  if (left <= 0) usedUpAt = now;
  else if (rate > 0) usedUpAt = now + (left / rate) * HOUR_MS;
  return Math.round(Math.min(rental.endsAt, usedUpAt)) - STOP_AHEAD_MS;
}

/** When the session is told to bring its files back: a quarter of the time before, 5 to 20 min. */
export function budgetWarnAt(rental: Pick<StoredRental, "requestedAt">, stopAt: number): number {
  const quarter = (stopAt - rental.requestedAt) / 4;
  return Math.round(stopAt - Math.min(20 * MINUTE_MS, Math.max(5 * MINUTE_MS, quarter)));
}

/** True once the machine has to be ended. An hour asleep or a restart only makes it overdue. */
export function budgetIsUsedUp(entry: RentalEntry, now: number): boolean {
  if (isClosed(entry.rental.state) || entry.endOrder) return false;
  const stopAt = budgetStopAt(entry, now);
  return stopAt !== undefined && now >= stopAt;
}

/** Minutes that were paid for, without the time in which only a disk was. */
export function billedMinutes(periods: readonly BillingPeriod[], now: number): number {
  const ms = periods
    .filter((period) => !period.stopped)
    .reduce((sum, period) => sum + Math.max(0, (period.to ?? now) - period.from), 0);
  return Math.ceil(ms / MINUTE_MS);
}

/** Starts, changes or closes the running period. Returns the same list when nothing changes. */
export function billFrom(
  periods: BillingPeriod[],
  next: { at: number; hourlyUsd: number; stopped?: boolean },
): BillingPeriod[] {
  const last = periods.at(-1);
  if (last && last.to === undefined) {
    if (Boolean(last.stopped) === Boolean(next.stopped)) {
      // A corrected price holds for the whole stretch: the provider never changed it midway.
      if (last.hourlyUsd === next.hourlyUsd) return periods;
      return [...periods.slice(0, -1), { ...last, hourlyUsd: next.hourlyUsd }];
    }
    const at = Math.max(last.from, next.at);
    return [...periods.slice(0, -1), { ...last, to: at }, period(at, next)];
  }
  return [...periods, period(Math.max(last?.to ?? next.at, next.at), next)];
}

function period(from: number, next: { hourlyUsd: number; stopped?: boolean }): BillingPeriod {
  return { from, hourlyUsd: next.hourlyUsd, ...(next.stopped ? { stopped: true } : {}) };
}

export function closeBilling(periods: BillingPeriod[], at: number): BillingPeriod[] {
  const last = periods.at(-1);
  if (!last || last.to !== undefined) return periods;
  return [...periods.slice(0, -1), { ...last, to: Math.max(last.from, at) }];
}

/** `$4.36`, and `$0.03` rather than nothing for a small disk. */
export function dollars(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

/** "9 minutes", "3 hours": for sentences, never exact. */
export function roughly(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (minutes < 90) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}
