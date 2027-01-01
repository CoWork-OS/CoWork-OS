/** What the person should know about their rented machines right now, from memory alone. */
import {
  rentalPriceUnknown,
  STUDIO_CLOUD_LABELS,
  type StudioAlert,
  type StudioCloudId,
} from "../../../shared/studio";
import {
  agreedEnd,
  budgetStopAt,
  budgetWarnAt,
  costOf,
  dollars,
  isClosed,
  MINUTE_MS,
  roughly,
  runningRate,
  SLOW_START_MS,
  type RentalEntry,
} from "./policy";

const DAY_MS = 24 * 60 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;
const SOON_MS = 20 * MINUTE_MS;
const SILENT_MS = 10 * MINUTE_MS;

/** How a provider answers at the moment. */
export interface CloudState {
  error?: string;
  checkedAt?: number;
  /** No good answer since then. */
  failingSince?: number;
}

export interface AlertInput {
  entries: readonly RentalEntry[];
  clouds: ReadonlyMap<StudioCloudId, CloudState>;
  /** When a machine is ended by itself, by rental id. */
  countdowns: ReadonlyMap<string, { startedAt: number; endsAt: number }>;
  /** Machines that rest and were to end by themselves, and why they don't. */
  held: ReadonlyMap<string, { since: number; why: string }>;
  /** Machines past the end at which CoWork OS was to end them, and what that waits for. */
  late: ReadonlyMap<string, { why: string; endsAt?: number }>;
  /** The list of rentals could never be read, so it says nothing about what is rented. */
  unread: boolean;
  ends: (cloud: StudioCloudId) => { endsItself: boolean; capsSpend: boolean };
  now: number;
}

type Draft = Pick<StudioAlert, "level" | "kind" | "title" | "detail"> & { key: string; at: number };

export function rentalAlerts(input: AlertInput): StudioAlert[] {
  const { now } = input;
  const alerts = input.entries.flatMap((entry) => {
    if (isHidden(entry)) return [];
    const drafts = isClosed(entry.rental.state)
      ? closedAlerts(entry, now)
      : openAlerts(entry, input);
    return drafts.map(({ key, ...draft }): StudioAlert => ({
      ...draft,
      id: `rental:${entry.rental.id}:${key}`,
      rentalId: entry.rental.id,
      ...(entry.rental.machineId ? { machineId: entry.rental.machineId } : {}),
      ...(entry.rental.filmId ? { filmId: entry.rental.filmId } : {}),
    }));
  });
  if (input.unread) {
    alerts.push({
      id: "rentals:unread",
      level: "urgent",
      kind: "rental_unknown",
      title: "CoWork OS can't read its list of rented machines",
      detail:
        "A machine you rented may go on costing money. CoWork OS keeps trying; you can also look at your providers' pages.",
      at: now,
    });
  }
  for (const [cloud, state] of input.clouds) {
    const open = input.entries.filter(
      ({ rental }) => rental.cloud === cloud && !isClosed(rental.state),
    );
    if (!open.length || state.failingSince === undefined) continue;
    if (now - state.failingSince < SILENT_MS) continue;
    alerts.push({
      id: `cloud:${cloud}:silent:${state.failingSince}`,
      level: "warning",
      kind: "rental_unknown",
      title: `CoWork OS can't check your machines at ${STUDIO_CLOUD_LABELS[cloud]}`,
      detail: `${state.error ?? "There was no answer."} ${open.length === 1 ? "A machine" : `${open.length} machines`} may go on costing money there.`,
      at: state.failingSince,
    });
  }
  return alerts;
}

/** Taken off the list by the person. A machine that may cost money is never out of sight. */
export function isHidden({ rental, notes }: RentalEntry): boolean {
  return notes.forgotten === true && isClosed(rental.state);
}

function closedAlerts({ rental }: RentalEntry, now: number): Draft[] {
  const at = rental.endedAt ?? rental.requestedAt;
  if (!rental.error || now - at > DAY_MS) return [];
  return [
    {
      key: "closed",
      level: "warning",
      kind: "rental_failed",
      title: rental.state === "failed" ? `${rental.name} was not rented` : `${rental.name} is gone`,
      detail: rental.error,
      at,
    },
  ];
}

function openAlerts(entry: RentalEntry, input: AlertInput): Draft[] {
  const { rental, notes, endOrder } = entry;
  const { now } = input;
  const label = STUDIO_CLOUD_LABELS[rental.cloud];
  const { endsItself, capsSpend } = input.ends(rental.cloud);
  const drafts: Draft[] = [];
  const priceUnknown = rentalPriceUnknown(rental);

  if (rental.recovered) {
    drafts.push({
      key: "found",
      level: "urgent",
      kind: "rental_unknown",
      title: `A machine at ${label} was not in CoWork OS's list`,
      detail: priceUnknown
        ? `${rental.name} may already cost money. Its hourly price is unknown. Check the provider before you leave it running.`
        : `${rental.name} carries CoWork OS's mark and costs ${dollars(rental.hourlyUsd)} an hour. Another computer may use it. End it if you don't need it.`,
      at: rental.requestedAt,
    });
  }

  if (rental.state === "ending") {
    const since = endOrder?.at ?? now;
    if (!rental.instanceId && notes.unanswered) {
      drafts.push({
        key: "looking",
        level: "urgent",
        kind: "rental_unknown",
        title: `${rental.name} may still be starting`,
        detail: `${label} gave no clear answer when it was rented. CoWork OS looks for it and ends it as soon as it shows up, so keep CoWork OS open or look at ${label}'s page.`,
        at: since,
      });
    } else if (rental.error || now - since > SILENT_MS) {
      drafts.push({
        key: "ending",
        level: "urgent",
        kind: "rental_failed",
        title: `${rental.name} is not ended yet`,
        detail: `${rental.error ?? `${label} has not confirmed it.`} It may still cost money. CoWork OS keeps trying; you can also end it on ${label}'s page.`,
        at: since,
      });
    }
    return drafts;
  }

  if (rental.state === "unknown") {
    drafts.push({
      key: "unknown",
      level: "urgent",
      kind: "rental_unknown",
      title: `It is not clear whether ${rental.name} was rented`,
      detail: `${label} gave no clear answer. CoWork OS looks for the machine and does not ask for a second one.`,
      at: rental.requestedAt,
    });
    return drafts;
  }

  if (notes.reopenedAt !== undefined && now - notes.reopenedAt < DAY_MS) {
    drafts.push({
      key: `back:${notes.reopenedAt}`,
      level: "urgent",
      kind: "rental_unknown",
      title: `${rental.name} is still there`,
      detail: `CoWork OS had counted it as closed, but ${label} lists it again. It may have cost money all the time. End it if you don't need it.`,
      at: notes.reopenedAt,
    });
  }

  if (rental.state === "stopped") {
    drafts.push({
      key: "stopped",
      level: "warning",
      kind: "rental_ending",
      title: `${rental.name} is stopped, but not ended`,
      detail: `Its disk still costs about ${dollars(runningRate(entry))} an hour. End it once you have your files.`,
      at: notes.periods.at(-1)?.from ?? rental.endsAt,
    });
    return drafts;
  }

  if (rental.error) {
    drafts.push({
      key: "broken",
      level: "urgent",
      kind: "rental_failed",
      title: `${rental.name} has a problem`,
      detail: rental.error,
      at: rental.requestedAt,
    });
  } else if (rental.state === "starting" && now - rental.requestedAt > SLOW_START_MS) {
    drafts.push({
      key: "slow",
      level: "warning",
      kind: "rental_failed",
      title: `${rental.name} takes long to start`,
      detail: `CoWork OS can't reach it after ${roughly(now - rental.requestedAt)}. It may already cost money.`,
      at: rental.requestedAt + SLOW_START_MS,
    });
  }

  const agreed = notes.agreedHourlyUsd;
  if (agreed !== undefined && rental.hourlyUsd > agreed * 1.01) {
    drafts.push({
      key: `price:${rental.hourlyUsd}`,
      level: "warning",
      kind: "rental_over_cap",
      title: `${rental.name} costs more than was shown`,
      detail: `${label} charges ${dollars(rental.hourlyUsd)} an hour instead of ${dollars(agreed)}.`,
      at: rental.requestedAt,
    });
  }

  if (notes.guardError) {
    drafts.push({
      key: "guard",
      level: "warning",
      kind: "rental_ending",
      title: `${label} may not end ${rental.name} by itself`,
      detail: notes.guardError,
      at: rental.requestedAt,
    });
  }

  const countdown = input.countdowns.get(rental.id);
  if (countdown) {
    drafts.push({
      // Each countdown is a new alert: hiding an earlier one must not hide this one.
      key: `done:${countdown.startedAt}`,
      level: "warning",
      kind: "safe_to_end",
      title: `${rental.name} ends in ${roughly(countdown.endsAt - now)}`,
      detail: notes.task
        ? "The session that rented it is over, nothing runs there and its files are saved. Dismiss this to keep the machine until its budget is used up."
        : "All jobs are over and their frames are here and the same. Turn off ending when done to keep the machine.",
      at: countdown.endsAt,
    });
  }

  const stopsAt = budgetStopAt(entry, now);
  const held = input.held.get(rental.id);
  if (held && stopsAt !== undefined) {
    drafts.push({
      key: `kept:${held.since}:${Math.floor((now - held.since) / HOUR_MS)}`,
      level: "urgent",
      kind: "idle_machine",
      title: `${rental.name} was kept after its session ended`,
      detail: `${held.why} It costs ${dollars(rental.hourlyUsd)} an hour, and CoWork OS ends it in ${roughly(stopsAt - now)}, when its budget is used up. Save what you need before then, or end it now.`,
      at: held.since,
    });
  } else if (held && !notes.endOnTime) {
    drafts.push({
      // It comes back every hour after it was dismissed, because the machine still costs money.
      key: `held:${held.since}:${Math.floor((now - held.since) / HOUR_MS)}`,
      level: "warning",
      kind: "idle_machine",
      title: `${rental.name} is idle, but does not end by itself`,
      detail: `${held.why} ${priceUnknown ? "Its hourly price is unknown." : `It costs ${dollars(rental.hourlyUsd)} an hour.`} End it once you have what you need.`,
      at: held.since,
    });
  }

  const cost = costOf(entry, now);
  if (stopsAt !== undefined) {
    const warnsAt = budgetWarnAt(rental, stopsAt);
    if (now >= warnsAt) {
      drafts.push({
        key: `budget:${rental.capUsd}:${rental.endsAt}`,
        level: "warning",
        kind: "rental_ending",
        title:
          now >= stopsAt
            ? `${rental.name} has used up its budget`
            : `${rental.name} ends in ${roughly(stopsAt - now)}`,
        detail: `${dollars(cost)} of the ${dollars(rental.capUsd)} its session may spend is used. CoWork OS then ends it, even if a job still runs.`,
        at: warnsAt,
      });
    }
    return drafts;
  }
  // Lambda enforces neither the spending alert nor the requested end. A provider that
  // schedules an earlier stop must use that deadline for reminders as well.
  const end = endsItself ? agreedEnd(rental, capsSpend) : rental.endsAt;
  // Warn at most 20 minutes in advance, and no earlier than halfway through a short plan.
  const warnAt = end - Math.min(SOON_MS, Math.max(0, Math.floor((end - rental.requestedAt) / 2)));
  const late = input.late.get(rental.id);
  if (now >= end && notes.endOnTime && !late) {
    // It is being looked at right now; the next moment ends it or says what that waits for.
  } else if (now >= end) {
    const over = now - end;
    const spending = priceUnknown
      ? "Charges may continue at an unknown rate."
      : `It has cost ${dollars(cost)} and goes on at ${dollars(rental.hourlyUsd)} an hour.`;
    drafts.push({
      // A new id every hour, so that a dismissed warning comes back while it still costs money.
      key: `over:${Math.floor(over / HOUR_MS)}`,
      level: "urgent",
      kind: "rental_ending",
      title: `${rental.name} is past its planned end`,
      detail: `${spending} ${
        late
          ? lateText(late, now)
          : endsItself
            ? `${label} should have ended it.`
            : `${label} does not end it by itself.`
      }`,
      at: end,
    });
  } else if (now >= warnAt) {
    drafts.push({
      key: `soon:${end}`,
      level: "warning",
      kind: "rental_ending",
      title: `${rental.name} reaches its planned end in ${roughly(end - now)}`,
      detail: endsItself
        ? `${label} ${capsSpend ? "erases" : "stops"} it then, even if a job still runs.`
        : notes.endOnTime
          ? "CoWork OS ends it then and erases its disk, also the files that are only there. It waits for work that still runs."
          : `${label} does not end it by itself, so it goes on costing money.`,
      at: warnAt,
    });
  }

  if (priceUnknown) return drafts;
  const usage = endsItself
    ? `${dollars(cost)} of at most ${dollars(rental.capUsd)}`
    : `${dollars(cost)} spent. Your alert is set at ${dollars(rental.capUsd)}`;
  if (cost >= rental.capUsd) {
    const steps = rental.capUsd > 0 ? Math.floor((cost / rental.capUsd) * 4) : 4;
    drafts.push({
      key: `cap:${steps}`,
      level: "urgent",
      kind: "rental_over_cap",
      title: `${rental.name} has reached its ${endsItself ? "budget" : "spending alert"}`,
      detail: `${usage}. It costs ${dollars(rental.hourlyUsd)} more every hour.`,
      at: now,
    });
  } else if (cost >= rental.capUsd * 0.8) {
    drafts.push({
      key: `cap80:${rental.capUsd}`,
      level: "warning",
      kind: "rental_over_cap",
      title: endsItself
        ? `${rental.name} has used most of its budget`
        : `${rental.name} is close to its spending alert`,
      detail: `${usage}.`,
      at: now,
    });
  }
  return drafts;
}

function lateText({ why, endsAt }: { why: string; endsAt?: number }, now: number): string {
  return endsAt === undefined
    ? `${why} CoWork OS ends it as soon as that is over. End it yourself if you don't need that.`
    : `${why} If that does not change, CoWork OS ends it in ${roughly(endsAt - now)}.`;
}
