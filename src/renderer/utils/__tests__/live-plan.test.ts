import { describe, expect, it } from "vitest";

import type {
  PlanStep,
  SessionChecklistState,
  Task,
  TaskEvent,
  TaskStatusStripState,
} from "../../../shared/types";
import { GENERATED_HANDOFF_STEP_DESCRIPTION } from "../../../shared/generated-plan-steps";
import {
  collapsedLivePlanRow,
  countWorkingSubAgents,
  deriveLivePlan,
  matchStripToLivePlan,
  subAgentsWorkingLabel,
  windowLivePlanRows,
  type LivePlanModel,
} from "../live-plan";
import { getEffectiveTaskEventType } from "../task-event-compat";
import { deriveSharedTaskEventUiState } from "../task-event-derived";

function event(type: string, timestamp: number): TaskEvent {
  return {
    id: `${type}-${timestamp}`,
    taskId: "task-1",
    type,
    timestamp,
    payload: {},
  } as TaskEvent;
}

function step(id: string, status: PlanStep["status"], description = `Step ${id}`): PlanStep {
  return { id, description, status };
}

function checklist(
  ...items: Array<[string, SessionChecklistState["items"][number]["status"]]>
): SessionChecklistState {
  return {
    items: items.map(([title, status], index) => ({
      id: `item-${index}`,
      title,
      kind: "implementation",
      status,
      createdAt: 1,
      updatedAt: 1,
    })),
    updatedAt: 1,
    verificationNudgeNeeded: false,
    nudgeReason: null,
  };
}

function derive(
  overrides: Partial<{
    state: TaskStatusStripState;
    planSteps: PlanStep[];
    checklistState: SessionChecklistState | null;
    events: TaskEvent[];
  }> = {},
) {
  return deriveLivePlan({
    state: "working",
    planSteps: [],
    checklistState: null,
    events: [],
    ...overrides,
  });
}

describe("deriveLivePlan", () => {
  it("lists the planner's steps while the task runs", () => {
    const plan = derive({
      planSteps: [step("a", "completed"), step("b", "in_progress"), step("c", "pending")],
      events: [event("plan_created", 10), event("step_started", 20)],
    });
    expect(plan).toEqual({
      source: "plan",
      items: [
        { id: "a", label: "Step a", status: "done", planStepId: "a" },
        { id: "b", label: "Step b", status: "active", planStepId: "b" },
        { id: "c", label: "Step c", status: "pending", planStepId: "c" },
      ],
      doneCount: 1,
      activeId: "b",
    });
  });

  it("prefers the agent's checklist over the planner's steps", () => {
    const plan = derive({
      planSteps: [step("a", "in_progress"), step("b", "pending")],
      checklistState: checklist(["Read code", "completed"], ["Write tests", "in_progress"]),
      events: [event("plan_created", 10), event("task_list_updated", 20)],
    });
    expect(plan?.source).toBe("checklist");
    expect(plan?.items.map((item) => [item.label, item.status])).toEqual([
      ["Read code", "done"],
      ["Write tests", "active"],
    ]);
    expect(plan?.activeId).toBe("item-1");
  });

  it.each<TaskStatusStripState>(["completed", "failed", "cancelled", "idle"])(
    "disappears once the task is %s",
    (state) => {
      expect(
        derive({
          state,
          planSteps: [step("a", "completed"), step("b", "completed")],
          events: [event("plan_created", 10)],
        }),
      ).toBeNull();
    },
  );

  it.each<TaskStatusStripState>(["paused", "blocked", "waiting_for_approval", "waiting_for_input"])(
    "stays while the task is %s",
    (state) => {
      expect(
        derive({
          state,
          planSteps: [step("a", "in_progress"), step("b", "pending")],
          events: [event("plan_created", 10)],
        }),
      ).not.toBeNull();
    },
  );

  it("ignores a single-item plan", () => {
    expect(
      derive({ planSteps: [step("a", "in_progress")], events: [event("plan_created", 10)] }),
    ).toBeNull();
  });

  it("drops a previous turn's plan when a follow-up runs without a new one", () => {
    const planSteps = [step("a", "completed"), step("b", "completed")];
    const checklistState = checklist(["One", "completed"], ["Two", "completed"]);
    expect(
      derive({
        planSteps,
        checklistState,
        events: [
          event("plan_created", 10),
          event("task_list_updated", 20),
          event("user_message", 30),
          event("tool_call", 40),
        ],
      }),
    ).toBeNull();
  });

  it("falls back to the planner when only the checklist is stale", () => {
    const plan = derive({
      planSteps: [step("a", "in_progress"), step("b", "pending")],
      checklistState: checklist(["Old", "completed"], ["Older", "completed"]),
      events: [
        event("task_list_updated", 10),
        event("user_message", 20),
        event("plan_revised", 30),
      ],
    });
    expect(plan?.source).toBe("plan");
  });

  it("shows a short label for steps the executor writes itself", () => {
    const plan = derive({
      planSteps: [
        step("a", "completed", "Draft the explainer"),
        step("b", "in_progress", GENERATED_HANDOFF_STEP_DESCRIPTION),
      ],
      events: [event("plan_created", 10)],
    });
    expect(plan?.items.map((item) => item.label)).toEqual([
      "Draft the explainer",
      "Summarize the results",
    ]);
  });

  it("counts skipped steps as finished and never makes a failed step current", () => {
    const plan = derive({
      planSteps: [step("a", "skipped"), step("b", "failed"), step("c", "pending")],
      events: [event("plan_created", 10)],
    });
    expect(plan?.doneCount).toBe(1);
    expect(plan?.items.map((item) => item.status)).toEqual(["skipped", "failed", "pending"]);
    expect(plan?.activeId).toBeUndefined();
    const row = plan && collapsedLivePlanRow(plan);
    expect(row?.kind === "item" && row.item.id).toBe("c");
  });
});

/** Folds a task's events the way the app does and reads what the card says. */
// App.tsx gives an event that arrives live its older type name; events from history keep theirs.
describe.each([
  ["loaded from history", (event: TaskEvent) => event],
  [
    "as they arrive",
    (event: TaskEvent) =>
      ({
        ...event,
        legacyType: event.payload.legacyType,
        status: event.payload.status,
        stepId: event.payload.stepId,
        type: getEffectiveTaskEventType(event),
      }) as TaskEvent,
  ],
])("current step from task events %s", (_form, received) => {
  type Entry = [type: string, payload?: Record<string, unknown>];
  const planSteps = (...steps: Array<[id: string, status?: string, kind?: string]>) => ({
    plan: {
      steps: steps.map(([id, status = "pending", kind = "primary"]) => ({
        id,
        description: `Part ${id}`,
        status,
        kind,
      })),
    },
  });
  // The shape the executor's timeline emitter records.
  const stepEvent = (
    legacyType: "step_started" | "step_completed" | "step_failed" | "step_skipped",
    status: string,
    stepId: string,
    step: Record<string, unknown> = { id: stepId },
  ): Entry => [
    legacyType === "step_started" ? "timeline_step_started" : "timeline_step_finished",
    { legacyType, status, stepId, step },
  ];
  const start = (id: string) => stepEvent("step_started", "in_progress", id);
  const done = (id: string) => stepEvent("step_completed", "completed", id);
  const fail = (id: string) => stepEvent("step_failed", "failed", id);
  const skip = (id: string) => stepEvent("step_skipped", "skipped", id);
  // A provider can number its calls the way the planner numbers its steps.
  const toolStart = (callId: string) =>
    stepEvent("step_started", "in_progress", `tool_lane:step:${callId}`, { id: callId });
  const toolFail = (callId: string) =>
    stepEvent("step_failed", "failed", `tool_lane:step:${callId}`, { id: callId });

  function project(entries: Entry[], status: Task["status"] = "executing") {
    const rawEvents = entries.map(([type, payload = {}], index) =>
      received({
        id: `e${index}`,
        taskId: "task-1",
        type,
        timestamp: 1_000 + index,
        seq: index + 1,
        payload,
      } as TaskEvent),
    );
    const ui = deriveSharedTaskEventUiState({
      rawEvents,
      task: { id: "task-1", status } as Task,
      projectionMode: "live",
    });
    const plan = deriveLivePlan({
      state: ui.taskStatusStrip.state,
      planSteps: ui.planSteps,
      checklistState: ui.checklistState,
      events: ui.normalizedEvents,
    });
    return { plan, strip: matchStripToLivePlan(ui.taskStatusStrip, plan) };
  }

  function card(entries: Entry[]) {
    const { plan, strip } = project(entries);
    const row = plan && collapsedLivePlanRow(plan);
    return [row?.kind === "item" ? row.item.id : null, strip.primaryLabel];
  }

  const sixSteps: Entry = [
    "plan_created",
    planSteps(["1"], ["2"], ["3"], ["4"], ["check", "pending", "verification"], ["5"], ["6"]),
  ];
  const twoFailed: Entry[] = [sixSteps, start("1"), fail("1"), start("2"), fail("2")];

  it("counts the checklist's items when the plan has a single step", () => {
    const plan = deriveLivePlan({
      state: "working",
      planSteps: [step("1", "in_progress")],
      checklistState: checklist(
        ["Read", "completed"],
        ["Check", "in_progress"],
        ["Write", "pending"],
      ),
      events: [event("user_message", 1), event("task_list_created", 2)],
    });
    const strip = { primaryLabel: "Working", activeStepOrdinal: 1, totalPlanSteps: 1 };
    const label = (more = {}) =>
      matchStripToLivePlan({ ...strip, ...more } as Any, plan).primaryLabel;
    expect(plan?.source).toBe("checklist");
    expect(label()).toBe("Step 2 / 3");
    expect(label({ primaryLabel: "Paused" })).toBe("Paused");
  });

  it("moves past failed steps", () => {
    expect(card(twoFailed.slice(0, 3))).toEqual(["2", "Step 2 / 6"]);
    expect(card(twoFailed)).toEqual(["3", "Step 3 / 6"]);
    expect(card([...twoFailed, start("3")])).toEqual(["3", "Step 3 / 6"]);
    expect(card([...twoFailed, start("3"), done("3")])).toEqual(["4", "Step 4 / 6"]);
    const working: Entry[] = [...twoFailed, start("3"), done("3"), start("4")];
    expect(card(working)).toEqual(["4", "Step 4 / 6"]);
    expect(project(working).plan?.items.map((item) => item.status)).toEqual([
      "failed",
      "failed",
      "done",
      "active",
      "pending",
      "pending",
    ]);
  });

  it("stays past failed steps while a verification step the plan leaves out runs", () => {
    const verifying: Entry[] = [
      ...twoFailed,
      start("3"),
      done("3"),
      start("4"),
      fail("4"),
      start("check"),
      toolStart("1"),
    ];
    expect(card(verifying)).toEqual(["5", "Step 5 / 6"]);
  });

  it("moves past skipped steps", () => {
    expect(card([sixSteps, skip("1"), start("2"), skip("2")])).toEqual(["3", "Step 3 / 6"]);
  });

  it("ignores the step events of tool calls", () => {
    const working: Entry[] = [...twoFailed, start("3")];
    expect(card([...working, toolStart("1")])).toEqual(["3", "Step 3 / 6"]);
    expect(card([...working, toolFail("3")])).toEqual(["3", "Step 3 / 6"]);
  });

  it("goes back to a failed step that is tried again", () => {
    const retried: Entry[] = [...twoFailed, start("2")];
    expect(card(retried)).toEqual(["2", "Step 2 / 6"]);
    expect(card([...retried, done("2")])).toEqual(["3", "Step 3 / 6"]);
  });

  it("follows the step started last when an earlier one never logged its end", () => {
    expect(card([sixSteps, start("1"), start("2")])).toEqual(["2", "Step 2 / 6"]);
  });

  it("counts a revised plan", () => {
    const revised: Entry[] = [
      ...twoFailed,
      [
        "plan_revised",
        {
          revisionNumber: 1,
          ...planSteps(["1", "failed"], ["2", "failed"], ["other"], ["3"]),
        },
      ],
    ];
    expect(card(revised)).toEqual(["other", "Step 3 / 4"]);
    expect(card([...revised, start("other"), done("other"), start("3")])).toEqual([
      "3",
      "Step 4 / 4",
    ]);
  });

  it("takes a revision made after a resume, which counts from one again", () => {
    const resumed: Entry[] = [
      sixSteps,
      ["plan_revised", { revisionNumber: 2, ...planSteps(["1", "completed"], ["2"]) }],
      ["task_resumed", { message: "Task resumed" }],
      [
        "plan_revised",
        { revisionNumber: 1, ...planSteps(["1", "completed"], ["2", "failed"], ["new"]) },
      ],
      start("new"),
    ];
    expect(card(resumed)).toEqual(["new", "Step 3 / 3"]);
  });

  it("stays when a message arrives in the middle of a step", () => {
    const messaged: Entry[] = [
      ...twoFailed,
      start("3"),
      ["user_message", { message: "Agent A finished with status completed." }],
    ];
    expect(card(messaged)).toEqual(["3", "Step 3 / 6"]);
  });

  it("stays when a message arrives after an error the step went on from", () => {
    const messaged: Entry[] = [
      ...twoFailed,
      start("3"),
      ["timeline_error", { legacyType: "error", status: "failed", message: "No image made" }],
      ["user_message", { message: "Agent A finished with status completed." }],
    ];
    expect(card(messaged)).toEqual(["3", "Step 3 / 6"]);
  });

  it("doesn't bring back the last turn's plan when a follow-up runs tools", () => {
    const followUp: Entry[] = [
      ...twoFailed,
      ["task_completed", {}],
      ["user_message", { message: "One more thing" }],
      toolStart("1"),
    ];
    expect(project(followUp).plan).toBeNull();
  });

  it("counts a follow-up turn's own plan", () => {
    const followUp: Entry[] = [
      ...twoFailed,
      ["task_completed", {}],
      ["task_resumed", { newRunStarted: true }],
      ["user_message", { message: "One more thing" }],
      ["plan_created", planSteps(["1"], ["2"])],
      start("1"),
      done("1"),
      start("2"),
    ];
    expect(card(followUp)).toEqual(["2", "Step 2 / 2"]);
  });

  const timeout = (id: string): Entry => [
    "timeline_error",
    { legacyType: "step_timeout", status: "failed", stepId: id, step: { id }, timeout: 1000 },
  ];

  it("moves past a step that timed out", () => {
    expect(card([sixSteps, start("1"), timeout("1")])).toEqual(["2", "Step 2 / 6"]);
    expect(card([sixSteps, start("1"), timeout("1"), start("2"), done("2")])).toEqual([
      "3",
      "Step 3 / 6",
    ]);
  });

  it.each([
    ["timed out in a step", [timeout("1")]],
    ["stopped in the middle of a step", []],
  ])("shows a follow-up's plan after a run that %s and ended with an error", (_case, ending) => {
    const followUp: Entry[] = [
      sixSteps,
      start("1"),
      ...ending,
      ["task_list_updated", { checklist: checklist(["A", "completed"], ["B", "in_progress"]) }],
      ["timeline_error", { legacyType: "error", status: "failed", message: "Stopped" }],
      ["user_message", { message: "Try it another way" }],
      ["task_resumed", { newRunStarted: true }],
      ["plan_created", planSteps(["1"], ["2"], ["3"])],
      start("1"),
    ];
    expect(card(followUp)).toEqual(["1", "Step 1 / 3"]);
  });

  it("rests on the last step once all have finished", () => {
    const finished: Entry[] = [
      ["plan_created", planSteps(["1"], ["2"], ["3"])],
      start("1"),
      fail("1"),
      start("2"),
      done("2"),
      start("3"),
      done("3"),
    ];
    expect(card(finished)).toEqual(["3", "Working"]);
    const ended = project([...finished, ["task_completed", {}]], "completed");
    expect(ended.plan).toBeNull();
    expect(ended.strip.primaryLabel).not.toMatch(/^Step /);
  });

  it("counts the agent's checklist when the card lists that instead", () => {
    const listed: Entry[] = [
      sixSteps,
      start("1"),
      ["task_list_updated", { checklist: checklist(["A", "completed"], ["B", "in_progress"]) }],
    ];
    expect(card(listed)).toEqual(["item-1", "Step 2 / 2"]);
  });
});

function planOf(count: number, activeIndex: number | null): LivePlanModel {
  const items = Array.from({ length: count }, (_, index) => ({
    id: `s${index}`,
    label: `Step ${index}`,
    status:
      activeIndex === null || index > activeIndex
        ? ("pending" as const)
        : index === activeIndex
          ? ("active" as const)
          : ("done" as const),
  }));
  return {
    source: "plan",
    items,
    doneCount: activeIndex ?? 0,
    ...(activeIndex === null ? {} : { activeId: `s${activeIndex}` }),
  };
}

function describeRows(plan: LivePlanModel, expanded = false): string[] {
  return windowLivePlanRows(plan, expanded).map((row) =>
    row.kind === "item" ? String(row.index) : `${row.kind}:${row.count}`,
  );
}

describe("windowLivePlanRows", () => {
  it("shows short plans whole", () => {
    expect(describeRows(planOf(5, 3))).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("folds the tail of a long plan at the start", () => {
    expect(describeRows(planOf(10, 0))).toEqual(["0", "1", "2", "3", "more-after:6"]);
  });

  it("keeps one finished step above the current one in the middle", () => {
    expect(describeRows(planOf(10, 5))).toEqual(["more-before:4", "4", "5", "6", "more-after:3"]);
  });

  it("fills the window near the end instead of leaving rows empty", () => {
    expect(describeRows(planOf(10, 9))).toEqual(["more-before:6", "6", "7", "8", "9"]);
  });

  it("tells failed steps apart from finished ones above the current one", () => {
    const plan = planOf(10, 5);
    plan.items[1] = { ...plan.items[1], status: "failed" };
    expect(windowLivePlanRows(plan, false)[0]).toEqual({
      kind: "more-before",
      count: 4,
      failedCount: 1,
    });
  });

  it("never exceeds the row budget", () => {
    for (let active = 0; active < 14; active += 1) {
      expect(windowLivePlanRows(planOf(14, active), false).length).toBeLessThanOrEqual(5);
    }
  });

  it("lists everything once expanded", () => {
    expect(describeRows(planOf(10, 5), true)).toHaveLength(10);
  });
});

describe("collapsedLivePlanRow", () => {
  const items = (statuses: LivePlanModel["items"][number]["status"][]) =>
    statuses.map((status, index) => ({ id: `i${index}`, label: `Item ${index}`, status }));
  const keptId = (plan: LivePlanModel) => {
    const row = collapsedLivePlanRow(plan);
    return row?.kind === "item" ? row.item.id : null;
  };

  it("keeps the current item", () => {
    expect(
      keptId({
        source: "plan",
        items: items(["done", "active", "pending"]),
        doneCount: 1,
        activeId: "i1",
      }),
    ).toBe("i1");
  });

  it("falls back to the next open item, then the last one", () => {
    expect(
      keptId({
        source: "plan",
        items: items(["done", "skipped", "blocked", "pending"]),
        doneCount: 1,
      }),
    ).toBe("i2");
    expect(keptId({ source: "plan", items: items(["done", "done"]), doneCount: 2 })).toBe("i1");
    expect(keptId({ source: "plan", items: [], doneCount: 0 })).toBeNull();
  });
});

describe("working sub-agents", () => {
  it("counts only sub-agents that are planning or executing", () => {
    expect(
      countWorkingSubAgents([
        { status: "executing" },
        { status: "planning" },
        { status: "completed" },
        { status: "paused" },
        { status: "interrupted" },
        { status: "queued" },
      ]),
    ).toBe(2);
    expect(countWorkingSubAgents([])).toBe(0);
  });

  it("labels one and many sub-agents", () => {
    expect(subAgentsWorkingLabel(1)).toBe("1 subagent working");
    expect(subAgentsWorkingLabel(4)).toBe("4 subagents working");
  });
});
