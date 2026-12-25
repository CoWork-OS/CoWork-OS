import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import {
  applyGpuJobReport,
  deriveGpuJobs,
  formatGpuJobTime,
  gpuJobElapsedSeconds,
  gpuJobEvents,
  gpuJobsCostUsd,
} from "../gpu-jobs";

const JOB_A = "4f2a99c1-render-shot-3-9b1c2d";
const JOB_B = "4f2a99c1-simulate-0a1b2c";
const T0 = 1_800_000_000_000;

function event(timestamp: number, payload: Record<string, unknown>, id = `e${timestamp}`) {
  return {
    id,
    taskId: "t1",
    timestamp,
    type: "timeline_step_updated",
    legacyType: "gpu_job_updated",
    payload: { machine_id: "m1", machine: "Lambda A10", ...payload },
  } as unknown as TaskEvent;
}

const started = event(T0, {
  job_id: JOB_A,
  state: "running",
  elapsed_seconds: 0,
  limit_seconds: 7_200,
  usd_per_hour: 1.2,
});

describe("GPU jobs of a task", () => {
  it("keeps what the start said when the end mentions less", () => {
    const ended = event(T0 + 3_700_000, {
      job_id: JOB_A,
      state: "finished",
      elapsed_seconds: 3_600,
    });
    const [job] = deriveGpuJobs(gpuJobEvents([started, ended]));
    expect(job).toMatchObject({
      name: "render-shot-3",
      machine: "Lambda A10",
      state: "finished",
      limitSeconds: 7_200,
      hourlyUsd: 1.2,
    });
    expect(gpuJobElapsedSeconds(job, T0 + 9_999_999)).toBe(3_600);
    expect(gpuJobsCostUsd([job], T0 + 9_999_999)).toBeCloseTo(1.2);
  });

  it("does not reopen a job that ended, whatever order the events arrive in", () => {
    const late = event(T0 + 5_000, { job_id: JOB_A, state: "running", elapsed_seconds: 5 });
    const stopped = event(T0 + 4_000, { job_id: JOB_A, state: "stopped", elapsed_seconds: 4 });
    const jobs = deriveGpuJobs(gpuJobEvents([late, stopped, started, started]));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].state).toBe("stopped");
  });

  it("ignores other events and ids no job can have", () => {
    const other = { ...started, legacyType: "tool_call" } as TaskEvent;
    const odd = event(T0, { job_id: "../../etc", state: "running" });
    expect(deriveGpuJobs(gpuJobEvents([other, odd]))).toEqual([]);
  });

  it("counts time in which two jobs shared a machine once", () => {
    const second = event(T0 + 600_000, {
      job_id: JOB_B,
      state: "running",
      elapsed_seconds: 0,
      usd_per_hour: 1.2,
    });
    const jobs = deriveGpuJobs(gpuJobEvents([started, second]));
    expect(jobs.map((job) => job.name)).toEqual(["render-shot-3", "simulate"]);
    expect(gpuJobsCostUsd(jobs, T0 + 1_800_000)).toBeCloseTo(0.6);
    const elsewhere = [jobs[0], { ...jobs[1], machineId: "m2" }];
    expect(gpuJobsCostUsd(elsewhere, T0 + 1_800_000)).toBeCloseTo(1);
    expect(gpuJobsCostUsd([{ ...jobs[0], hourlyUsd: undefined }], T0)).toBeNull();
  });

  it("stops the clock at the job's limit and takes the machine's word for its end", () => {
    const [job] = deriveGpuJobs(gpuJobEvents([started]));
    expect(gpuJobElapsedSeconds(job, T0 + 90_000_000)).toBe(7_200);
    expect(applyGpuJobReport(job, { state: "running", elapsedSeconds: 5 })).toBe(job);
    const failed = applyGpuJobReport(job, { state: "failed", elapsedSeconds: 42 });
    expect(failed.state).toBe("failed");
    expect(gpuJobElapsedSeconds(failed, T0 + 90_000_000)).toBe(42);
  });

  it("writes times the way people read them", () => {
    expect([0, 59.9, 65, 3_599, 3_600, 12_060].map(formatGpuJobTime)).toEqual([
      "0s",
      "59s",
      "1m 05s",
      "59m 59s",
      "1h 00m",
      "3h 21m",
    ]);
  });
});
