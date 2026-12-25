import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { GpuJobsSection } from "../GpuJobsSection";
import { describeMachineStatus, machineFromDraft } from "../GpuMachineSettings";

function jobEvent(state: string, overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    id: `e-${state}`,
    taskId: "t1",
    timestamp: Date.now() - (state === "running" ? 65_000 : 0),
    type: "gpu_job_updated",
    payload: {
      job_id: "4f2a99c1-render-9b1c2d",
      machine_id: "m1",
      machine: "Lambda A10",
      state,
      elapsed_seconds: state === "running" ? 0 : 65,
      limit_seconds: 3_600,
      usd_per_hour: 1.29,
    },
    ...overrides,
  } as TaskEvent;
}

const render = (events: TaskEvent[], expanded = true) =>
  renderToStaticMarkup(
    createElement(GpuJobsSection, { taskId: "t1", events, expanded, toggleSection: () => {} }),
  );

describe("the task's GPU jobs section", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the job without a stop button in the browser app, which cannot reach machines", () => {
    vi.stubGlobal("window", { coworkBrowserHost: true });
    const markup = render([jobEvent("running")]);
    expect(markup).toContain("Running on Lambda A10");
    expect(markup).not.toContain("Stop render");
    expect(markup).not.toContain("not answering");
  });

  it("shows a running job with its machine, time, limit and price", () => {
    const markup = render([jobEvent("running")]);
    expect(markup).toContain("1 running");
    expect(markup).toContain("Running on Lambda A10");
    expect(markup).toMatch(/1m 0[4-6]s</);
    expect(markup).toContain("Running on Lambda A10, limit 1h 00m");
    expect(markup).toContain('aria-label="Stop render"');
    expect(markup).toContain("About $0.02 of machine time");
    expect(markup).toContain("until you shut it down with your provider");
  });

  it("shows no cost at all without a price", () => {
    const event = jobEvent("running");
    delete (event.payload as Record<string, unknown>).usd_per_hour;
    const markup = render([event]);
    expect(markup).toContain("Running on Lambda A10");
    expect(markup).not.toContain("$");
    expect(markup).not.toContain("machine time");
  });

  it("offers no stop button once the job is over", () => {
    const markup = render([jobEvent("running"), jobEvent("timed_out")]);
    expect(markup).toContain("Stopped at its time limit on Lambda A10");
    expect(markup).not.toContain("Stop render");
  });

  it("is absent without jobs of this task", () => {
    expect(render([])).toBe("");
    expect(render([jobEvent("running", { taskId: "child" })])).toBe("");
  });
});

describe("the GPU machine form", () => {
  const draft = {
    name: " Lambda A10 ",
    host: "203.0.113.5",
    user: "ubuntu",
    port: "",
    identityFile: "",
    hourlyUsd: "1.29",
    baseFolder: "/lambda/nfs/work",
  };

  it("sends only the fields that were filled in", () => {
    expect(machineFromDraft(draft)).toEqual({
      name: "Lambda A10",
      host: "203.0.113.5",
      user: "ubuntu",
      hourlyUsd: 1.29,
      baseFolder: "/lambda/nfs/work",
    });
  });

  it("sums up a machine in one line", () => {
    const line = describeMachineStatus({
      gpus: [
        {
          index: 0,
          name: "NVIDIA A10",
          memoryTotalMb: 24_576,
          memoryUsedMb: 0,
          utilizationPercent: 0,
        },
      ],
      tools: ["ffmpeg"],
      diskFreeGb: 1_200,
    });
    expect(line).toContain("NVIDIA A10");
    expect(line).toContain("24 GB");
  });
});
