/**
 * Notices when a job a paused task waits for has ended, and hands the task that event.
 *
 * gpu_job_wait parks a task on a stored one-shot trigger (source "gpu_job"). The daemon calls
 * `checkWaitedGpuJobs` on a timer: it asks each machine about the jobs such triggers name. The
 * triggers are in the database and the jobs on the machine, so a wait outlives a restart.
 */
import { isGpuJobId, type GpuJobState, type GpuMachine } from "../../shared/gpu-machines";
import type { EventTrigger, TriggerCondition, TriggerEvent } from "../triggers/types";
import { createLogger } from "../utils/logger";
import { readJobStatus } from "./remote";
import { GpuMachineSettingsManager } from "./settings";
import { runRemote, type RemoteRunner } from "./ssh";

const log = createLogger("GpuJobWatcher");

/** How long a machine may stay out of reach before the waiting task is told. */
const UNREACHABLE_AFTER_MS = 15 * 60_000;

export interface GpuJobEventEngine {
  listTriggers(): EventTrigger[];
  evaluateEvent?(event: TriggerEvent): Promise<void>;
}

export interface GpuJobWatchDeps {
  run: RemoteRunner;
  getMachine: (id: string) => GpuMachine | undefined;
  now: () => number;
}

const defaultDeps: GpuJobWatchDeps = {
  run: runRemote,
  getMachine: (id) => GpuMachineSettingsManager.get(id),
  now: Date.now,
};

export function isGpuJobOver(state: GpuJobState): boolean {
  return state !== "running";
}

export function gpuJobWaitConditions(machineId: string, jobId: string): TriggerCondition[] {
  return [
    { field: "machine_id", operator: "equals", value: machineId },
    { field: "job_id", operator: "equals", value: jobId },
  ];
}

function waitedJob(trigger: EventTrigger): { machineId: string; jobId: string } | null {
  if (!trigger.enabled || trigger.source !== "gpu_job" || !trigger.action.config.eventWait) {
    return null;
  }
  const value = (field: string) =>
    trigger.conditions.find((entry) => entry.field === field && entry.operator === "equals")?.value;
  const machineId = value("machine_id");
  const jobId = value("job_id");
  return machineId && isGpuJobId(jobId) ? { machineId, jobId } : null;
}

/** When a machine first stopped answering, per waited job. */
const unreachableSince = new Map<string, number>();
let running = false;

export async function checkWaitedGpuJobs(
  engine: GpuJobEventEngine | undefined,
  deps: GpuJobWatchDeps = defaultDeps,
): Promise<void> {
  if (!engine?.evaluateEvent || running) return;
  running = true;
  try {
    const waited = new Map<string, { machineId: string; jobId: string }>();
    for (const trigger of engine.listTriggers()) {
      const job = waitedJob(trigger);
      if (job) waited.set(`${job.machineId}:${job.jobId}`, job);
    }
    for (const key of unreachableSince.keys()) {
      if (!waited.has(key)) unreachableSince.delete(key);
    }
    await Promise.all(
      Array.from(waited, ([key, job]) =>
        checkJob(engine, deps, key, job).catch((error) =>
          log.warn(`Could not hand on the end of GPU job ${job.jobId}:`, error),
        ),
      ),
    );
  } catch (error) {
    log.warn("GPU job check failed:", error);
  } finally {
    running = false;
  }
}

async function checkJob(
  engine: GpuJobEventEngine,
  deps: GpuJobWatchDeps,
  key: string,
  job: { machineId: string; jobId: string },
): Promise<void> {
  const machine = deps.getMachine(job.machineId);
  const send = (state: string, fields: Record<string, string | number> = {}) =>
    engine.evaluateEvent?.({
      source: "gpu_job",
      eventId: `${key}:${state}`,
      timestamp: deps.now(),
      fields: {
        machine_id: job.machineId,
        job_id: job.jobId,
        ...(machine ? { machine: machine.name } : {}),
        state,
        ...fields,
      },
    });
  const reportUnreachable = async (reason: string) => {
    const since = unreachableSince.get(key) ?? deps.now();
    unreachableSince.set(key, since);
    if (deps.now() - since < UNREACHABLE_AFTER_MS) return;
    await send("unreachable", { reason });
  };

  // Settings can be unreadable for a moment (a locked keychain), so a missing machine is not
  // reported at once either.
  if (!machine) return reportUnreachable("The machine is no longer in Settings.");
  let status;
  try {
    status = await readJobStatus(deps.run, machine, job.jobId, { logBytes: 1 });
  } catch (error) {
    return reportUnreachable(error instanceof Error ? error.message : String(error));
  }
  unreachableSince.delete(key);
  if (!isGpuJobOver(status.state)) return;
  await send(status.state, {
    ...(status.exitCode === undefined ? {} : { exit_code: status.exitCode }),
    ...(status.elapsedSeconds === undefined ? {} : { elapsed_seconds: status.elapsedSeconds }),
    next_step: "Read the log with gpu_job_status, then bring the results back with gpu_download.",
  });
}

export function resetGpuJobWatcherForTesting(): void {
  unreachableSince.clear();
  running = false;
}
