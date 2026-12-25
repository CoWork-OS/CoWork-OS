import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventTrigger, TriggerEvent } from "../../triggers/types";
import {
  checkWaitedGpuJobs,
  gpuJobWaitConditions,
  resetGpuJobWatcherForTesting,
} from "../job-watcher";
import type { RemoteRunner } from "../ssh";

const JOB = "t1-render-abcdef";
const machine = { id: "m1", name: "Lambda A10", host: "203.0.113.5" };

function trigger(over: Partial<EventTrigger> = {}): EventTrigger {
  return {
    id: "trig-1",
    enabled: true,
    source: "gpu_job",
    conditions: gpuJobWaitConditions("m1", JOB),
    action: { type: "create_task", config: { eventWait: { taskId: "t1" } } },
    ...over,
  } as Any;
}

function setup(output: string | Error, triggers = [trigger()]) {
  const events: TriggerEvent[] = [];
  let now = 1_000;
  const run = vi.fn<RemoteRunner>(async () => {
    if (output instanceof Error) throw output;
    return { exitCode: 0, stdout: output, stderr: "", truncated: false };
  });
  const engine = {
    listTriggers: () => triggers,
    evaluateEvent: async (event: TriggerEvent) => void events.push(event),
  };
  const getMachine = vi.fn((id: string) => (id === "m1" ? machine : undefined));
  return {
    events,
    run,
    getMachine,
    check: () => checkWaitedGpuJobs(engine, { run, getMachine, now: () => now }),
    later: (minutes: number) => (now += minutes * 60_000),
  };
}

beforeEach(() => resetGpuJobWatcherForTesting());

describe("waited GPU jobs", () => {
  it("say nothing while the job runs, then hand on how it ended", async () => {
    const running = setup("state=running\nelapsed=5\nlimit=60\nsize=0\nlog:\n");
    await running.check();
    expect(running.events).toEqual([]);

    const ended = setup("state=ended\nexit=0\nelapsed=61\nlimit=600\nsize=0\nlog:\n");
    await ended.check();
    expect(ended.events).toEqual([
      expect.objectContaining({
        source: "gpu_job",
        fields: expect.objectContaining({
          machine_id: "m1",
          job_id: JOB,
          machine: "Lambda A10",
          state: "finished",
          exit_code: 0,
          elapsed_seconds: 61,
        }),
      }),
    ]);
  });

  it("ask a machine once per job, and only about waits of this kind", async () => {
    const { run, check } = setup("state=running\nlog:\n", [
      trigger(),
      trigger({ id: "trig-2" }),
      trigger({ id: "off", enabled: false, conditions: gpuJobWaitConditions("m1", "t1-a-111111") }),
      trigger({ id: "other", source: "webhook" }),
      trigger({ id: "odd", conditions: gpuJobWaitConditions("m1", "$(id)") }),
      trigger({ id: "rule", action: { type: "create_task", config: {} } } as Any),
    ]);
    await check();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("report a machine only after it stayed out of reach for a while", async () => {
    const { events, check, later } = setup(new Error("Could not reach Lambda A10"));
    await check();
    later(10);
    await check();
    expect(events).toEqual([]);
    later(6);
    await check();
    expect(events[0].fields).toMatchObject({
      state: "unreachable",
      reason: "Could not reach Lambda A10",
    });
  });

  it("report a machine that was removed from Settings", async () => {
    const { events, check, later, getMachine, run } = setup("");
    getMachine.mockReturnValue(undefined);
    await check();
    later(16);
    await check();
    expect(run).not.toHaveBeenCalled();
    expect(events[0].fields.reason).toContain("no longer in Settings");
  });
});
