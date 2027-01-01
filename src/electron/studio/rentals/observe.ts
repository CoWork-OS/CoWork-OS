/**
 * What a provider's answer means for a rental. Pure: it is given the rental and the answer, and
 * says what to write down. The careful reading always wins, because "ended" stops CoWork from
 * looking after a machine that may still cost money.
 */
import {
  rentalCapMissing,
  rentalPriceUnknown,
  STUDIO_CLOUD_LABELS,
  type StudioRentalStartup,
} from "../../../shared/studio";
import type { RentalChange } from "./ledger";
import {
  agreedEnd,
  billFrom,
  closeBilling,
  isClosed,
  MINUTE_MS,
  recoveredCapUsd,
  SEARCH_MS,
  SETTLE_MS,
  type RentalEntry,
} from "./policy";
import type { CloudProvider, ProviderInstance } from "./providers/types";

type Cloud = Pick<CloudProvider, "endsItself" | "capsSpend" | "stoppedHourlyUsd">;

/** Two readings this far apart have to agree before a machine counts as gone. */
const SECOND_LOOK_MS = 45_000;

const unmissed = { missingSince: undefined, missingCount: undefined };

export function observe(
  entry: RentalEntry,
  found: ProviderInstance,
  cloud: Cloud,
  now: number,
): RentalChange {
  const { rental, notes } = entry;
  const hourlyUsd =
    found.hourlyUsd !== undefined && found.hourlyUsd > 0 ? found.hourlyUsd : rental.hourlyUsd;
  const reopened =
    isClosed(rental.state) && ["pending", "active", "stopped", "broken"].includes(found.phase);
  const restoreMachineId = rental.instanceId === found.id ? rental.machineId : undefined;
  const known = {
    instanceId: found.id,
    hourlyUsd,
    ...(rentalPriceUnknown(rental) && hourlyUsd > 0 && rentalCapMissing(rental)
      ? { capUsd: recoveredCapUsd(rental.requestedAt, rental.endsAt, hourlyUsd) }
      : {}),
    // Its entry in Settings went when it was closed. Its jobs and server turns did not.
    ...(reopened ? { endedAt: undefined, machineId: restoreMachineId } : {}),
  };
  // The first compute price can arrive with a stop or even a deletion. Fill the
  // unpriced stretches before switching to disk billing or closing the ledger.
  const periods =
    rental.recovered && hourlyUsd > 0
      ? notes.periods.map((period) =>
          !period.stopped && period.hourlyUsd === 0 ? { ...period, hourlyUsd } : period,
        )
      : notes.periods;
  // Whatever it was taken for before: it exists and may cost money, so the person has to see it.
  const seen = {
    ...unmissed,
    periods,
    ...(reopened
      ? { terminateAcceptedAt: undefined, forgotten: undefined, reopenedAt: now, restoreMachineId }
      : {}),
  };
  // The provider's clock can be off, and a machine can't cost money before it was asked for.
  const since = Math.min(
    now,
    Math.max(found.billedFrom ?? now, rental.recovered ? 0 : rental.requestedAt),
  );

  switch (found.phase) {
    case "gone": {
      const at = Math.min(now, found.endedAt ?? rental.endedAt ?? endGuess(entry, cloud, now));
      return {
        rental: { ...known, ...closed(entry, cloud, at).rental },
        notes: { ...seen, periods: closeBilling(periods, at) },
      };
    }

    case "ending":
      return { rental: { ...known, state: "ending", error: undefined }, notes: seen };

    case "stopped": {
      const stoppedHourlyUsd = notes.stoppedHourlyUsd ?? cloud.stoppedHourlyUsd;
      const alreadyStopped = notes.periods.at(-1)?.stopped;
      return {
        rental: { ...known, state: "stopped", error: undefined },
        notes: {
          ...seen,
          periods: billFrom(
            // Never seen running: it ran from the start until now or the agreed end.
            periods.length ? periods : billFrom([], { at: since, hourlyUsd }),
            {
              at: alreadyStopped ? now : endGuess(entry, cloud, now),
              hourlyUsd: stoppedHourlyUsd,
              stopped: true,
            },
          ),
        },
      };
    }

    case "broken":
      return {
        rental: { ...known, state: openState(entry), error: found.detail },
        notes: seen,
      };

    case "pending":
    case "active": {
      const wasStopped = rental.state === "stopped" || notes.periods.at(-1)?.stopped;
      const charged = found.phase === "active" || found.billedFrom !== undefined;
      // A machine still running past its recorded stop cannot be billed as if it stopped then.
      const stop = found.endsAt === undefined ? notes.providerEndsAt : found.endsAt;
      // Ready stays ready through a restart; everything else has to answer over SSH first.
      const state = rental.state === "ready" ? "ready" : "starting";
      return {
        rental: { ...known, state, error: undefined },
        notes: {
          ...seen,
          startup: state === "ready" ? undefined : startupOf(found),
          providerEndsAt: typeof stop === "number" && stop < now - MINUTE_MS ? null : stop,
          periods: charged
            ? billFrom(periods, { at: wasStopped ? now : since, hourlyUsd })
            : periods,
        },
      };
    }

    case "unclear":
      return { rental: known, notes: seen };
  }
}

/**
 * The provider answered, and neither its list nor a question for this one machine found it.
 * A failed reading never comes here.
 */
export function observeMissing(entry: RentalEntry, cloud: Cloud, now: number): RentalChange {
  const { rental, notes } = entry;
  const count = (notes.missingCount ?? 0) + 1;
  const missingSince = notes.missingSince ?? now;
  const lookedTwice = count >= 2 && now - missingSince >= SECOND_LOOK_MS;
  const age = now - rental.requestedAt;
  const missing = { missingSince, missingCount: count };

  if (!rental.instanceId) {
    // It may have been started without an answer, so it is looked for long after a launch
    // would have shown up.
    if (age < SEARCH_MS || !lookedTwice || count < 3) return { notes: missing };
    const label = STUDIO_CLOUD_LABELS[rental.cloud];
    return {
      rental: {
        state: entry.endOrder ? "ended" : "failed",
        endedAt: now,
        error: entry.endOrder
          ? undefined
          : `${label} never listed this machine, so it was most likely not rented. Look at ${label}'s page once to be sure.`,
      },
      notes: missing,
    };
  }

  const gone = notes.terminateAcceptedAt !== undefined || (age >= SETTLE_MS && lookedTwice);
  if (!gone) return { notes: missing };
  const at = endGuess(entry, cloud, now);
  return {
    ...closed(entry, cloud, at),
    notes: { ...missing, periods: closeBilling(notes.periods, at) },
  };
}

function closed(entry: RentalEntry, cloud: Cloud, endedAt: number): RentalChange {
  const expected =
    entry.endOrder !== undefined ||
    (cloud.endsItself && endedAt >= agreedEnd(entry.rental, cloud.capsSpend) - SETTLE_MS) ||
    // A spending limit can be reached a little before the hours are over.
    (cloud.capsSpend && entry.rental.state === "ending");
  return {
    rental: {
      state: "ended",
      endedAt,
      error: expected
        ? undefined
        : `${STUDIO_CLOUD_LABELS[entry.rental.cloud]} no longer has this machine. CoWork OS did not end it. If you didn't either, look at ${STUDIO_CLOUD_LABELS[entry.rental.cloud]}'s page once.`,
    },
  };
}

/** A scheduled stop starts disk billing. Only deleting the machine ends it. */
function endGuess(entry: RentalEntry, cloud: Cloud, now: number): number {
  const { notes } = entry;
  if (!cloud.endsItself || entry.endOrder || notes.periods.at(-1)?.stopped) return now;
  let stop = notes.providerEndsAt;
  if (stop === undefined) {
    // Older rows can only use the local plan if there is no outstanding change.
    if (notes.guardError || notes.pendingCapUsd !== undefined || notes.pendingStop) return now;
    stop = agreedEnd(entry.rental, cloud.capsSpend);
  }
  return stop !== null && stop < now - MINUTE_MS ? stop : now;
}

/** An address comes some time before the machine can be used, so it is not a sign of that. */
function startupOf({ phase, address }: ProviderInstance): StudioRentalStartup {
  if (!address) return "address";
  return phase === "active" ? "connecting" : "booting";
}

function openState(entry: RentalEntry) {
  const { state } = entry.rental;
  return isClosed(state) || state === "requested" || state === "unknown" ? "starting" : state;
}
