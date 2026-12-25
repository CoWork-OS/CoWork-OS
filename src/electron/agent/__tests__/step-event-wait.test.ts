import { describe, expect, it } from "vitest";
import { describeStepWorkBeforeWait, findStepWorkBeforeWait as findWork } from "../step-event-wait";

const PLAN_STEPS = new Set(["build", "render", "other"]);
const findStepWorkBeforeWait = (stepId: string, list: Any[]) => findWork(stepId, list, PLAN_STEPS);

const events = (...list: Array<[string, Record<string, unknown>?]>) =>
  list.map(([type, payload], index) => ({
    id: `e${index}`,
    taskId: "t1",
    timestamp: 1000 + index,
    type,
    payload: payload ?? {},
  })) as Any[];

const started = (id: string): [string, Record<string, unknown>] => [
  "step_started",
  { step: { id } },
];
const used = (tool: string, success?: boolean): [string, Record<string, unknown>] => [
  "tool_result",
  { tool, result: success === undefined ? {} : { success } },
];
const PARKED: [string] = ["event_wait_parked"];

describe("findStepWorkBeforeWait", () => {
  it("returns what the step and the turn about the event did", () => {
    const work = findStepWorkBeforeWait(
      "render",
      events(
        started("build"),
        used("write_file"),
        started("render"),
        used("gpu_job_start", true),
        used("gpu_run_command", false),
        PARKED,
        used("gpu_download", true),
      ),
    );
    expect(work).toEqual({ startedAt: 1002, tools: ["gpu_job_start", "gpu_download"] });
  });

  it("remembers that the step asked after a sub-agent that was still running", () => {
    const work = findStepWorkBeforeWait(
      "render",
      events(
        started("render"),
        [
          "tool_result",
          {
            tool: "wait_for_agent",
            result: { success: false, status: "unknown", task_id: "child-1" },
          },
        ],
        PARKED,
      ),
    );
    expect(work).toEqual({ startedAt: 1000, tools: [], subAgentAnswered: true });
  });

  it("keeps the work of a step that waits more than once", () => {
    const work = findStepWorkBeforeWait(
      "render",
      events(
        started("render"),
        used("gpu_job_start", true),
        PARKED,
        started("render"),
        used("gpu_job_wait", true),
        PARKED,
      ),
    );
    expect(work).toEqual({ startedAt: 1000, tools: ["gpu_job_start", "gpu_job_wait"] });
  });

  it.each([
    ["never waited", events(started("render"), used("gpu_job_start", true))],
    [
      "is tried again without a wait",
      events(started("render"), used("gpu_job_start", true), started("render")),
    ],
    ["starts after another step waited", events(started("other"), used("gpu_job_start"), PARKED)],
    [
      "ran before a step that came after it",
      events(started("render"), used("gpu_job_start"), PARKED, started("other")),
    ],
    ["has no events", []],
  ])("finds nothing for a step that %s", (_case, list) => {
    expect(findStepWorkBeforeWait("render", list)).toBeUndefined();
  });

  it("is not misled by the tool groups and phases the timeline starts as steps", () => {
    const work = findStepWorkBeforeWait(
      "render",
      events(
        started("render"),
        ["step_started", { groupId: "tools:step:render:1", groupLabel: "Tool batch (1)" }],
        started("tool_lane:step:c1"),
        used("gpu_job_start", true),
        PARKED,
        ["step_started", { groupId: "stage:build" }],
        started("tool_lane:follow_up:c3"),
        used("gpu_download", true),
      ),
    );
    expect(work).toEqual({ startedAt: 1000, tools: ["gpu_job_start", "gpu_download"] });
  });

  it("reads events stored under their older type name", () => {
    const list = events(started("render"), used("gpu_job_start"), PARKED).map((event) => ({
      ...event,
      type: "timeline_event",
      legacyType: event.type,
    })) as Any[];
    expect(findStepWorkBeforeWait("render", list)?.tools).toEqual(["gpu_job_start"]);
  });

  it("tells the model not to start the work again", () => {
    const text = describeStepWorkBeforeWait({ startedAt: 1, tools: ["gpu_job_start"] });
    expect(text).toContain("gpu_job_start");
    expect(text).toContain("Do not start that work again");
  });
});
