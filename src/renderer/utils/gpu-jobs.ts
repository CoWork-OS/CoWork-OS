/** The jobs a task runs on GPU machines, as the task's side panel lists them. */
import {
  estimateGpuCostUsd,
  gpuJobName,
  isGpuJobId,
  type GpuJobReport,
  type GpuJobState,
  type GpuJobUpdate,
} from "../../shared/gpu-machines";
import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

export interface GpuJobView {
  id: string;
  name: string;
  machineId: string;
  machine: string;
  state: GpuJobState;
  startedAt: number;
  /** Set once the job is over. */
  endedAt?: number;
  limitSeconds?: number;
  hourlyUsd?: number;
}

type LoggedGpuJob = Pick<TaskEvent, "timestamp"> & { update: GpuJobUpdate };

const asNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

export function gpuJobEvents(events: readonly TaskEvent[]): LoggedGpuJob[] {
  return events
    .filter((event) => getEffectiveTaskEventType(event) === "gpu_job_updated")
    .map((event) => ({ timestamp: event.timestamp, update: event.payload as GpuJobUpdate }));
}

/** One entry per job, in the order they started. Later updates only change what they mention. */
export function deriveGpuJobs(logged: readonly LoggedGpuJob[]): GpuJobView[] {
  const jobs = new Map<string, GpuJobView>();
  for (const { timestamp, update } of [...logged].sort((a, b) => a.timestamp - b.timestamp)) {
    if (!update || !isGpuJobId(update.job_id) || typeof update.state !== "string") continue;
    const before = jobs.get(update.job_id);
    // An event read from the database can arrive after the live one that ended the job.
    if (before?.endedAt !== undefined && update.state === "running") continue;
    const elapsedMs = (asNumber(update.elapsed_seconds) ?? 0) * 1_000;
    const startedAt = before?.startedAt ?? timestamp - elapsedMs;
    const job: GpuJobView = {
      id: update.job_id,
      name: gpuJobName(update.job_id),
      machineId: update.machine_id,
      machine: update.machine || before?.machine || "GPU machine",
      state: update.state,
      startedAt,
      limitSeconds: asNumber(update.limit_seconds) ?? before?.limitSeconds,
      hourlyUsd: asNumber(update.usd_per_hour) ?? before?.hourlyUsd,
    };
    if (update.state !== "running") {
      job.endedAt = elapsedMs > 0 ? startedAt + elapsedMs : (before?.endedAt ?? timestamp);
    }
    jobs.set(job.id, job);
  }
  return [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt);
}

/** What the machine itself said last wins over the log, which can lag behind it. */
export function applyGpuJobReport(job: GpuJobView, report: GpuJobReport | undefined): GpuJobView {
  if (!report || job.endedAt !== undefined || report.state === "running") return job;
  return {
    ...job,
    state: report.state,
    endedAt: job.startedAt + (report.elapsedSeconds ?? 0) * 1_000,
  };
}

export function gpuJobElapsedSeconds(job: GpuJobView, now: number): number {
  const elapsed = Math.max(0, Math.round(((job.endedAt ?? now) - job.startedAt) / 1_000));
  // A machine ends a job at its limit even when nobody asks it, so the clock stops there too.
  return job.limitSeconds === undefined ? elapsed : Math.min(elapsed, job.limitSeconds);
}

/**
 * The price of the time in which jobs ran, or null without a price. Jobs that ran on one machine
 * at the same time share its price, so their time counts once.
 */
export function gpuJobsCostUsd(jobs: readonly GpuJobView[], now: number): number | null {
  const byMachine = new Map<string, GpuJobView[]>();
  for (const job of jobs) {
    if (job.hourlyUsd === undefined) continue;
    byMachine.set(job.machineId, [...(byMachine.get(job.machineId) ?? []), job]);
  }
  if (byMachine.size === 0) return null;
  let total = 0;
  for (const machineJobs of byMachine.values()) {
    let seconds = 0;
    let busyUntil = 0;
    for (const job of [...machineJobs].sort((a, b) => a.startedAt - b.startedAt)) {
      const end = job.startedAt + gpuJobElapsedSeconds(job, now) * 1_000;
      seconds += Math.max(0, end - Math.max(job.startedAt, busyUntil)) / 1_000;
      busyUntil = Math.max(busyUntil, end);
    }
    total += estimateGpuCostUsd({ hourlyUsd: machineJobs.at(-1)?.hourlyUsd }, seconds) ?? 0;
  }
  return total;
}

/** `45s`, `12m 05s`, `3h 20m`. */
export function formatGpuJobTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 60) return `${whole}s`;
  const two = (value: number) => String(value).padStart(2, "0");
  if (whole < 3_600) return `${Math.floor(whole / 60)}m ${two(whole % 60)}s`;
  return `${Math.floor(whole / 3_600)}h ${two(Math.floor((whole % 3_600) / 60))}m`;
}

export function gpuJobStateLabel(state: GpuJobState): string {
  switch (state) {
    case "running":
      return "Running";
    case "finished":
      return "Finished";
    case "failed":
      return "Failed";
    case "timed_out":
      return "Stopped at its time limit";
    case "stopped":
      return "Stopped";
    case "missing":
      return "No longer on the machine";
    default:
      return "Ended early";
  }
}
