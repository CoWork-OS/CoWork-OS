/** The key is the local event date at this venue, even when a retry has a new ID. */
export interface Report {
  night: string;
  first: number | null;
  second: number | null;
}

type Outcome = "filed" | "waiting" | "replay" | "conflict" | "invalid";
export type DoorLog = ReadonlyMap<string, Readonly<Report>>;

function valid(value: number | null) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= 36);
}

/**
 * Pure dry run for one venue. Retain each returned snapshot for the next event.
 * const r = { night: "2027-04-17", first: 36, second: null };
 * const pending = recordNight(new Map(), r);
 * recordNight(pending.log, { ...r, second: 31 }).outcome === "filed"
 */
export function recordNight(log: DoorLog, report: Report): { log: DoorLog; outcome: Outcome } {
  const date = new Date(report.night);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== report.night ||
    !valid(report.first) ||
    !valid(report.second)
  ) {
    return { log, outcome: "invalid" };
  }
  const prior = log.get(report.night);
  if (prior) {
    // A delayed partial report cannot reopen a closed night. A conflicting count needs review.
    for (const field of ["first", "second"] as const) {
      if (prior[field] !== null && report[field] !== null && prior[field] !== report[field]) {
        return { log, outcome: "conflict" };
      }
    }
  }

  const next = {
    night: report.night,
    first: report.first ?? prior?.first ?? null,
    second: report.second ?? prior?.second ?? null,
  };
  if (prior && prior.first === next.first && prior.second === next.second) {
    return { log, outcome: "replay" };
  }
  const complete = next.first !== null && next.second !== null;
  return { log: new Map(log).set(report.night, next), outcome: complete ? "filed" : "waiting" };
}
