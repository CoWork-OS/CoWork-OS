/** What the person should know about their machines and jobs, worked out from readings alone. */
import type { StudioAlert, StudioJob, StudioMachine } from "../../../shared/studio";

const DAY_MS = 24 * 60 * 60_000;
/** A machine that costs money may be out of reach this long before it is worth a warning. */
const UNREACHABLE_MS = 5 * 60_000;

export interface AlertMachine {
  machine: StudioMachine;
  /** Since when it has not answered. */
  failingSince?: number;
  /** The rental part ends it by itself and says so. */
  endsItself: boolean;
  /** Jobs of the Studio that run there. */
  running: number;
  /** A fresh reading says that nothing at all works there. */
  atRest: boolean;
  unsaved: number;
  /** When the last job of it ended with all its frames here; absent without such a job. */
  savedAt?: number;
}

export interface AlertJob {
  job: StudioJob;
  /** The same command was started again since. */
  repeated: boolean;
}

const price = (usd: number | undefined) => (usd ? `It costs $${usd.toFixed(2)} an hour. ` : "");
const minutes = (ms: number) => {
  const whole = Math.max(1, Math.round(ms / 60_000));
  return whole < 120 ? `${whole} min` : `${Math.round(whole / 60)} hours`;
};

export function buildAlerts(
  machines: readonly AlertMachine[],
  jobs: readonly AlertJob[],
  now: number,
): StudioAlert[] {
  const alerts: StudioAlert[] = [];
  for (const entry of machines) {
    const { machine, failingSince, endsItself, running, atRest, unsaved, savedAt } = entry;
    const { id, name, hourlyUsd, rentalId, idleSince } = machine;
    const about = { machineId: id, ...(rentalId ? { rentalId } : {}) };
    const paid = Boolean(hourlyUsd || rentalId);
    const safe =
      paid &&
      savedAt !== undefined &&
      running === 0 &&
      machine.runningJobs === 0 &&
      atRest &&
      unsaved === 0;
    if (safe && !endsItself && machine.reachable === "yes") {
      const idle = idleSince ? ` No card has worked for ${minutes(now - idleSince)}.` : "";
      alerts.push({
        id: `safe_to_end:${id}:${savedAt}`,
        level: idleSince ? "warning" : "info",
        kind: "safe_to_end",
        title: `Review ${name} before ending it`,
        detail: `${price(hourlyUsd)}No job is running. The tracked frames are here. Check for other project files before ending this machine.${idle}`,
        at: savedAt,
        ...about,
      });
    } else if (paid && idleSince && !endsItself) {
      const left = unsaved === 1 ? "1 job has" : `${unsaved} jobs have`;
      alerts.push({
        id: `idle_machine:${id}:${idleSince}`,
        level: "warning",
        kind: "idle_machine",
        title: `${name} has been idle for ${minutes(now - idleSince)}`,
        detail: `${price(hourlyUsd)}No card works and no job runs.${unsaved > 0 ? ` ${left} frames that are not all here yet.` : ""}`,
        at: idleSince,
        ...about,
      });
    }
    if (
      machine.reachable === "no" &&
      failingSince !== undefined &&
      now - failingSince >= UNREACHABLE_MS &&
      (paid || running > 0)
    ) {
      alerts.push({
        id: `machine_unreachable:${id}:${failingSince}`,
        level: "warning",
        kind: "machine_unreachable",
        title: `${name} does not answer`,
        detail: [
          hourlyUsd ? `It may still cost $${hourlyUsd.toFixed(2)} an hour.` : "",
          running > 0 ? "Jobs may still run there." : "",
          machine.error ?? "",
        ]
          .filter(Boolean)
          .join(" "),
        at: failingSince,
        ...about,
      });
    }
  }
  for (const { job, repeated } of jobs) {
    const about = { machineId: job.machineId, jobId: job.id, filmId: job.filmId };
    const endedAt = job.endedAt ?? job.startedAt;
    const failed = ["failed", "timed_out", "lost", "missing"].includes(job.state);
    if (failed && !repeated && now - endedAt < DAY_MS) {
      const code = job.exitCode === undefined ? "" : ` with code ${job.exitCode}`;
      alerts.push({
        id: `job_failed:${job.id}`,
        level: "warning",
        kind: "job_failed",
        title:
          job.state === "timed_out"
            ? `${job.name} reached its time limit`
            : `${job.name} did not finish`,
        detail: [
          job.error ?? `It ended${code} on ${job.machineName}.`,
          job.frames ? `${job.framesDone ?? 0} frames are there.` : "",
        ]
          .filter(Boolean)
          .join(" "),
        at: endedAt,
        ...about,
      });
    } else if (job.stalled && job.state === "running") {
      alerts.push({
        id: `job_stalled:${job.id}:${job.framesDone ?? 0}`,
        level: "warning",
        kind: "job_stalled",
        title: `${job.name} has drawn no new frame for a long time`,
        detail: `It still runs on ${job.machineName}, with ${job.framesDone ?? 0} frames done. Its log may say why.`,
        at: job.startedAt,
        ...about,
      });
    } else if (job.slower) {
      alerts.push({
        id: `job_slower:${job.id}`,
        level: "warning",
        kind: "job_slower",
        title: `${job.name} draws much slower than before`,
        detail: `A frame now takes about ${Math.round(job.slower.now)} s on ${job.machineName}, before ${Math.max(1, Math.round(job.slower.before))} s. Other work on the same machine can be the reason.`,
        at: job.startedAt,
        ...about,
      });
    }
  }
  return alerts;
}
