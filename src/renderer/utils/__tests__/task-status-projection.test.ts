import { describe, expect, it } from "vitest";

import type { TaskEvent } from "../../../shared/types";
import {
  deriveActivityGroups,
  deriveModelRetryLabel,
  deriveRevisionAwarePlanSteps,
  deriveTaskStatusStrip,
  namedActivityLabel,
  plainStepDescription,
} from "../task-status-projection";

function event(
  id: string,
  seq: number,
  type: TaskEvent["type"],
  payload: Record<string, unknown> = {},
): TaskEvent {
  return {
    id,
    taskId: "task-1",
    timestamp: 1_000 + seq,
    type,
    payload,
    schemaVersion: 2,
    seq,
  };
}

describe("deriveTaskStatusStrip for a finished task", () => {
  const visible = (events: TaskEvent[]) =>
    deriveTaskStatusStrip({
      task: { id: "task-1", status: "completed", terminalStatus: "ok", updatedAt: 1_000 } as Any,
      events,
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    }).visible;

  it("leaves a plain success to the conversation, and speaks up about anything else", () => {
    const strip = (overrides: Record<string, unknown> = {}, kinds: string[] = []) =>
      deriveTaskStatusStrip({
        task: {
          id: "task-1",
          status: "completed",
          terminalStatus: "ok",
          updatedAt: 1,
          ...overrides,
        } as Any,
        events: [event("completed", 3, "task_completed")],
        planSteps: [],
        activityGroups: [],
        outcomeMetrics: kinds.map((kind) => ({ kind, value: 2, sourceEventIds: ["e"] })) as Any,
        outputSummary: null,
      });
    // The line under the answer names the files, so their number is not repeated.
    expect(strip({}, ["files_changed", "artifacts_created"])).toMatchObject({
      saidByConversation: true,
      compactMetricSlots: [],
    });
    expect(strip({}, ["sources_collected"]).saidByConversation).toBeUndefined();
    const failed = strip({ status: "failed" }, ["files_changed"]);
    expect(failed.saidByConversation).toBeUndefined();
    expect(failed.compactMetricSlots).toHaveLength(1);
  });

  it("stays while a follow-up is recorded but its run has not started", () => {
    const finished = [
      event("prompt", 1, "user_message"),
      event("answer", 2, "assistant_message"),
      event("completed", 3, "task_completed"),
    ];
    const asked = [...finished, event("follow-up", 4, "user_message")];
    expect(visible(finished)).toBe(true);
    expect(visible(asked)).toBe(true);
    expect(visible([...asked, event("reply", 5, "assistant_message")])).toBe(false);
  });
});

describe("deriveRevisionAwarePlanSteps", () => {
  it("uses original history positions for unnamed deltas even when other events are skipped", () => {
    const history = [
      event("comment", 5, "assistant_message"),
      event("tool", 2, "tool_call"),
      event("", 3, "plan_revised", { newSteps: ["Check"] }),
      event("initial", 1, "plan_created", { plan: { steps: [{ id: "a", description: "Start" }] } }),
      event("done", 4, "step_completed", { step: { id: "revision:2:0" } }),
    ];
    expect(deriveRevisionAwarePlanSteps(history)).toMatchObject([
      { id: "a" },
      { id: "revision:2:0", status: "completed" },
    ]);
  });

  it("uses the latest new-run boundary when a previous follow-up already had a plan", () => {
    const history = [
      event("previous-run", 1, "task_resumed", { newRunStarted: true }),
      event("previous-plan", 2, "plan_created", {
        plan: { steps: [{ id: "previous", description: "Previous follow-up", status: "pending" }] },
      }),
      event("current-run", 3, "task_resumed", { newRunStarted: true }),
      event("current-plan", 4, "plan_created", {
        plan: { steps: [{ id: "current", description: "Current follow-up", status: "pending" }] },
      }),
    ];
    const original = structuredClone(history);
    expect(deriveRevisionAwarePlanSteps(history)).toMatchObject([{ id: "current" }]);
    expect(history).toEqual(original);
  });

  it("fences the previous failed plan at a new follow-up run and accepts a fresh plan", () => {
    const history = [
      event("old-plan", 1, "plan_created", {
        revision: 8,
        plan: { steps: [{ id: "old", description: "Read dinner notes", status: "failed" }] },
      }),
      event("follow-up", 2, "timeline_step_updated", {
        legacyType: "task_resumed",
        newRunStarted: true,
      }),
      event("message", 3, "user_message"),
    ];
    expect(deriveRevisionAwarePlanSteps(history)).toEqual([]);
    expect(
      deriveRevisionAwarePlanSteps([
        ...history,
        event("new-plan", 4, "plan_created", {
          plan: { steps: [{ id: "new", description: "Finish dinner plan", status: "pending" }] },
        }),
      ]),
    ).toMatchObject([{ id: "new", description: "Finish dinner plan", status: "pending" }]);
    expect(
      deriveRevisionAwarePlanSteps([
        history[0],
        event("checkpoint", 2, "task_resumed", { message: "Task resumed" }),
      ]),
    ).toMatchObject([{ id: "old", status: "failed" }]);
  });

  it("selects the newest full revision and ignores stale late status events", () => {
    const steps = deriveRevisionAwarePlanSteps([
      event("plan-1", 1, "plan_created", {
        plan: {
          steps: [
            { id: "research", description: "Research competitors", status: "in_progress" },
            { id: "write", description: "Write report", status: "pending" },
          ],
        },
      }),
      event("stale-complete", 2, "step_completed", { step: { id: "write" } }),
      event("plan-2", 5, "plan_revised", {
        revisionNumber: 2,
        plan: {
          steps: [
            { id: "research", description: "Research competitors", status: "completed" },
            { id: "compare", description: "Compare findings", status: "in_progress" },
            { id: "write", description: "Draft report", status: "pending" },
            {
              id: "verify",
              kind: "verification",
              description: "Verify output",
              status: "pending",
            },
          ],
        },
      }),
      event("late-stale-packet", 3, "step_completed", { step: { id: "compare" } }),
      event("current-update", 6, "step_started", { step: { id: "compare" } }),
    ]);

    expect(steps.map((step) => [step.id, step.description, step.status])).toEqual([
      ["research", "Research competitors", "completed"],
      ["compare", "Compare findings", "in_progress"],
      ["write", "Draft report", "pending"],
    ]);
  });

  it("applies legacy delta revisions deterministically", () => {
    const steps = deriveRevisionAwarePlanSteps([
      event("plan", 1, "plan_created", {
        plan: {
          steps: [
            { id: "one", description: "First", status: "in_progress" },
            { id: "two", description: "Second", status: "pending" },
          ],
        },
      }),
      event("revision", 2, "plan_revised", {
        revisionNumber: 1,
        clearRemaining: true,
        newSteps: ["Replacement"],
      }),
    ]);

    expect(steps.map((step) => step.description)).toEqual(["First", "Replacement"]);
    expect(steps[1].id).toBe("revision:revision:0");
  });

  it("keeps old plan_updated histories readable", () => {
    const steps = deriveRevisionAwarePlanSteps([
      event("plan", 1, "plan_created", {
        plan: { steps: [{ id: "one", description: "First", status: "in_progress" }] },
      }),
      event("legacy-update", 2, "plan_updated" as TaskEvent["type"], {
        plan: { steps: [{ id: "one", description: "Renamed", status: "completed" }] },
      }),
    ]);

    expect(steps).toMatchObject([{ id: "one", description: "Renamed", status: "completed" }]);
  });
});

describe("activity and status projections", () => {
  it("keeps the newest timestamp but takes verification and input state in stream order", () => {
    const events = [
      event("check", 60, "verification_started"),
      event("input", 9, "input_request_created"),
      event("resolve", 4, "input_request_resolved"),
      event("verified", 6, "verification_passed"),
    ];
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "executing" } as Any,
      events,
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    });
    expect(model).toMatchObject({
      state: "working",
      updatedAt: 1060,
      verificationLabel: "Verification passed",
    });
  });

  it("uses the first description when multiple blocks share a repeated plan id", () => {
    const groups = deriveActivityGroups({
      timelineItems: [1, 2].map((n) => ({
        kind: "action_block",
        blockId: String(n),
        timestamp: n,
        events: [event("note" + n, n, "progress_update", { step: { id: "same" } })],
      })),
      planSteps: [
        { id: "same", status: "completed", description: "Collect the sources" },
        { id: "same", status: "completed", description: "Check the results" },
      ],
    });
    expect(groups.map((group) => group.summary)).toEqual([
      "Collect the sources",
      "Collect the sources",
    ]);
  });

  it("keeps an unfinished group waiting when its run is interrupted", () => {
    const groups = deriveActivityGroups({
      timelineItems: [
        {
          kind: "action_block",
          blockId: "incomplete",
          timestamp: 1_001,
          events: [event("write", 1, "tool_call", { tool: "write_file" })],
        },
      ],
      planSteps: [],
      task: { id: "task-1", status: "interrupted" } as Any,
    });
    expect(groups).toMatchObject([{ status: "blocked", summary: "Waiting" }]);
  });

  it("exposes the task's terminal error and drops it when the task recovers", () => {
    const error = "You have hit your ChatGPT usage limit. Try again later.";
    const input = {
      task: { id: "task-1", status: "failed", updatedAt: 1_001, error } as Any,
      events: [event("failed", 1, "error", { message: error })],
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    };
    expect(deriveTaskStatusStrip(input)).toMatchObject({
      state: "failed",
      failureLabel: error,
    });
    expect(
      deriveTaskStatusStrip({ ...input, task: { ...input.task, status: "executing" } })
        .failureLabel,
    ).toBeUndefined();
    expect(
      deriveTaskStatusStrip({ ...input, task: { ...input.task, error: "x".repeat(3_000) } })
        .failureLabel,
    ).toHaveLength(2_000);
  });

  it("says what a task that continues by itself is waiting for", () => {
    const input = {
      task: { id: "task-1", status: "paused", outcomeReason: "awaiting_event" } as Any,
      events: [
        event("parked", 1, "event_wait_parked", {
          waits: [{ reason: "GPU job render on Lambda A10" }],
        }),
      ],
      planSteps: [{ id: "one", description: "Download the video", status: "pending" as const }],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    };
    expect(deriveTaskStatusStrip(input)).toMatchObject({
      primaryLabel: "Waiting",
      phaseLabel: "GPU job render on Lambda A10",
    });
    // What it waits for matters more than a second count, and the strip has room for two.
    const metric = (kind: "files_changed" | "artifacts_created") => ({
      kind,
      value: 1,
      sourceEventIds: ["e"],
    });
    const outcomeMetrics = [metric("files_changed"), metric("artifacts_created")] as Any;
    expect(deriveTaskStatusStrip({ ...input, outcomeMetrics }).compactMetricSlots).toHaveLength(1);
    expect(
      deriveTaskStatusStrip({ ...input, task: { ...input.task, outcomeReason: undefined } }),
    ).toMatchObject({ state: "paused", primaryLabel: "Paused" });
  });

  it("keeps the latest group running and uses sanitized typed labels", () => {
    const planSteps = [
      { id: "one", description: "Research competitors", status: "in_progress" as const },
    ];
    const groups = deriveActivityGroups({
      timelineItems: [
        {
          kind: "action_block",
          blockId: "group-1",
          timestamp: 1_001,
          events: [
            event("tool", 1, "tool_call", {
              tool: "web_search",
              input: { query: "must not become a label" },
            }),
          ],
        },
      ],
      planSteps,
      task: { id: "task-1", status: "executing" } as Any,
    });

    expect(groups).toMatchObject([
      {
        id: "group-1",
        status: "running",
        summary: "Working",
        latestActivityLabel: "Searching the web",
      },
    ]);
    expect(groups[0].latestActivityLabel).not.toContain("must not become");
  });

  it("keeps a just-started pending task running while its row catches up", () => {
    const startedAt = Date.now() - 10;
    const groups = deriveActivityGroups({
      timelineItems: [
        {
          kind: "action_block",
          blockId: "group-1",
          timestamp: startedAt,
          events: [
            {
              ...event("started", 1, "timeline_group_started", {
                stage: "DISCOVER",
                message: "Starting DISCOVER",
              }),
              timestamp: startedAt,
            },
            {
              ...event("created", 2, "task_created"),
              timestamp: startedAt + 1,
            },
          ],
        },
      ],
      planSteps: [],
      task: { id: "task-1", status: "pending" } as Any,
    });

    expect(groups).toMatchObject([
      {
        id: "group-1",
        status: "running",
        summary: "Working",
      },
    ]);
    expect(groups[0].latestActivityLabel).not.toBe("Activity complete");
  });

  it("names a finished group after the newest thing in it that has a name", () => {
    const groupOf = (events: TaskEvent[]) =>
      deriveActivityGroups({
        timelineItems: [{ kind: "action_block", blockId: "group-1", timestamp: 1_001, events }],
        planSteps: [],
        task: { id: "task-1", status: "completed" } as Any,
      })[0];
    const call = event("call", 1, "tool_call", { tool: "read_file", input: { path: "a.md" } });
    const nameless = event("note", 2, "progress_update", {});
    const label = groupOf([call]).latestActivityLabel;
    expect(namedActivityLabel(label)).toBe(label);
    expect(groupOf([call, nameless]).latestActivityLabel).toBe(label);
    expect(namedActivityLabel("Activity complete")).toBeUndefined();
  });

  it("strips markdown emphasis from plan-step derived group summaries", () => {
    const groups = deriveActivityGroups({
      timelineItems: [
        {
          kind: "action_block",
          blockId: "group-1",
          timestamp: 1_001,
          events: [event("done", 1, "step_completed", { step: { id: "collect" } })],
        },
      ],
      planSteps: [
        {
          id: "collect",
          description: "**Collect the required company-specific details**",
          status: "completed" as const,
        },
      ],
      task: { id: "task-1", status: "completed" } as Any,
    });

    expect(groups[0].summary).toBe("Collect the required company-specific details");
  });

  it("lets approval and input waits override ordinary progress", () => {
    const planSteps = [
      { id: "one", description: "Open browser", status: "in_progress" as const },
      { id: "two", description: "Finish", status: "pending" as const },
    ];
    const events = [
      event("approval", 1, "approval_requested", {
        approval: { type: "browser_access" },
      }),
    ];
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "executing", updatedAt: 1_001 } as Any,
      events,
      planSteps,
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    });

    expect(model.state).toBe("waiting_for_approval");
    expect(model.primaryLabel).toBe("Needs approval");
    expect(model.blockingLabel).toBe("Browser access");
    expect(model.activeStepOrdinal).toBe(1);
  });

  it("keeps the remaining concurrent approval blocking after another is granted", () => {
    const events = [
      event("approval-a", 1, "approval_requested", {
        approval: { id: "approval-a", type: "browser_access", status: "pending" },
      }),
      event("approval-b", 2, "approval_requested", {
        approval: { id: "approval-b", type: "send_email", status: "pending" },
      }),
      event("grant-a", 3, "approval_granted", { approvalId: "approval-a" }),
    ];
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "executing", updatedAt: 1_003 } as Any,
      events,
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    });

    expect(model.state).toBe("waiting_for_approval");
    expect(model.blockingEventId).toBe("approval-b");
    expect(model.blockingLabel).toBe("Send email");
  });

  it("says that the model is thinking when the group has no better name", () => {
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "executing", updatedAt: 1_001 } as Any,
      events: [event("prompt", 1, "user_message")],
      planSteps: [],
      activityGroups: [
        {
          id: "group-1",
          status: "running",
          summary: "Working",
          latestActivityLabel: "Working",
          activityIds: ["tool"],
          startedAt: 1_001,
        },
      ],
      outcomeMetrics: [],
      outputSummary: null,
    });

    expect(model.primaryLabel).toBe("Working");
    expect(model.phaseLabel).toBe("Thinking");
  });

  it("keeps a phase label that adds information", () => {
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "executing", updatedAt: 1_001 } as Any,
      events: [event("tool", 1, "tool_call", { tool: "run_command" })],
      planSteps: [],
      activityGroups: [
        {
          id: "group-1",
          status: "running",
          summary: "Working",
          latestActivityLabel: "Running a command",
          activityIds: ["tool"],
          startedAt: 1_001,
        },
      ],
      outcomeMetrics: [],
      outputSummary: null,
    });

    expect(model.phaseLabel).toBe("Running a command");
  });
});

describe("what a working task does now", () => {
  const now = (
    events: TaskEvent[],
    task: Record<string, unknown> = {},
    planSteps: Any[] = [],
  ): ReturnType<typeof deriveTaskStatusStrip> => {
    const working = { id: "task-1", status: "executing", updatedAt: 2_000, ...task } as Any;
    return deriveTaskStatusStrip({
      task: working,
      events,
      planSteps,
      activityGroups: deriveActivityGroups({
        task: working,
        timelineItems: [
          {
            kind: "action_block",
            blockId: "block-1",
            events,
            eventIndices: events.map((_, index) => index),
            timestamp: 1_000,
          },
        ] as Any,
        planSteps,
      }),
      outcomeMetrics: [],
      outputSummary: null,
    });
  };
  const call = event("call", 1, "tool_call", { tool: "read_file", toolUseId: "a" });

  it("names a tool only while it runs", () => {
    const done = event("done", 2, "tool_result", { tool: "read_file", toolUseId: "a" });
    expect(now([call]).nowLabel).toBe("Reading a file");
    expect(now([call, done]).nowLabel).toBe("Thinking");
  });

  it("does not report a failed tool as the state of a run that goes on", () => {
    const failed = {
      ...event("failed", 2, "timeline_error", { tool: "read_file", toolUseId: "a" }),
      legacyType: "tool_error",
      status: "failed",
    } as TaskEvent;
    const model = now([call, failed]);
    expect(model.nowLabel).toBe("Thinking");
    expect(model.primaryLabel).toBe("Working");
    // Nor does the failed call come back as the open one when a later tool is done.
    const next = event("next", 3, "tool_call", { tool: "grep", toolUseId: "b" });
    const done = event("done", 4, "tool_result", { tool: "grep", toolUseId: "b" });
    expect(now([call, failed, next]).nowLabel).toBe("Searching in files");
    expect(now([call, failed, next, done]).nowLabel).toBe("Thinking");
  });

  it("ends a refused call, which is logged without its id, but not the one beside it", () => {
    const refused = event("refused", 3, "tool_blocked", { tool: "read_file" });
    const beside = event("beside", 2, "tool_call", { tool: "grep", toolUseId: "b" });
    expect(now([call, refused]).nowLabel).toBe("Thinking");
    expect(now([call, beside, refused]).nowLabel).toBe("Searching in files");
  });

  it("finds how a call ended when the status events hold only the call", () => {
    const task = { id: "task-1", status: "executing", updatedAt: 2_000 } as Any;
    const failed = event("failed", 2, "timeline_error", { tool: "read_file", toolUseId: "a" });
    const model = deriveTaskStatusStrip({
      task,
      events: [call],
      retryEvents: [call, failed],
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    });
    expect(model.nowLabel).toBe("Thinking");
  });

  it("shows what a slow tool says about its progress, but not a bare sign of life", () => {
    const image = event("image", 1, "tool_call", { tool: "generate_image", toolUseId: "i" });
    const beat = (seq: number, message: string) =>
      event(`beat-${seq}`, seq, "progress_update", { tool: "generate_image", message });
    const said = event("said", 2, "progress_update", {
      action: "generate_image",
      message: "Trying the fallback model",
    });
    expect(now([image, beat(2, "Running generate_image")]).nowLabel).toBe("Generating an image");
    expect(now([image, said, beat(3, "Still running generate_image (24s elapsed)")]).nowLabel).toBe(
      "Trying the fallback model",
    );
    const done = event("done", 4, "tool_result", { tool: "generate_image", toolUseId: "i" });
    expect(now([image, said, done]).nowLabel).toBe("Thinking");
  });

  it("takes a new message from the model as the end of its earlier calls", () => {
    expect(now([call, event("text", 2, "assistant_message")]).nowLabel).toBe("Thinking");
  });

  it("does not take a step, or a nudge to finish one, for something that happens", () => {
    const started = event("step", 1, "step_started", { step: { id: "1", description: "Read" } });
    const nudged = event("nudge", 2, "step_contract_escalated", { reason: "no_write" });
    expect(now([started]).nowLabel).toBe("Thinking");
    expect(now([started, nudged]).nowLabel).toBe("Thinking");
    expect(now([nudged]).nowLabel).toBe("Thinking");
  });

  it("says that it plans before there is a plan", () => {
    expect(now([event("prompt", 1, "user_message")], { status: "planning" }).nowLabel).toBe(
      "Planning the approach",
    );
  });

  it("says nothing once the task stops or waits", () => {
    expect(now([call], { status: "paused" }).nowLabel).toBeUndefined();
    expect(now([call], { status: "completed", terminalStatus: "ok" }).nowLabel).toBeUndefined();
    expect(
      now([call, event("ask", 2, "approval_requested")], { status: "blocked" }).nowLabel,
    ).toBeUndefined();
  });

  it("does not count the only step of a plan", () => {
    const step = (id: string, status: string) => ({ id, description: `Step ${id}`, status });
    const one = [step("1", "in_progress")];
    expect(now([call], {}, one).primaryLabel).toBe("Working");
    expect(now([call], {}, [...one, step("2", "pending")]).primaryLabel).toBe("Step 1 / 2");
  });
});

describe("model provider retries", () => {
  const strip = (task: Record<string, unknown>, retryEvents: TaskEvent[]) =>
    deriveTaskStatusStrip({
      task: { id: "task-1", updatedAt: 1_000, ...task } as Any,
      events: [],
      planSteps: [],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
      retryEvents,
    });

  it("says the provider is being retried while nothing has answered since", () => {
    const events = [
      event("route", 1, "llm_routing_changed"),
      event("retry", 2, "llm_retry", { attempt: 2, maxRetries: 5, delayMs: 4000 }),
      event("route-2", 3, "llm_routing_changed"),
    ];
    expect(deriveModelRetryLabel(events)).toBe(
      "Model provider isn't responding. Retrying (2 of 5)",
    );
    const model = strip({ status: "planning" }, events);
    expect(model.state).toBe("working");
    expect(model.phaseLabel).toBe("Model provider isn't responding. Retrying (2 of 5)");
  });

  it("says what the live line in the conversation says, without its running time", () => {
    const live = (text: string, activity = true) =>
      strip({ status: "executing" }, [
        event("live", 1, "llm_streaming", { text, activity, streaming: true }),
        event("output", 2, "command_output", { type: "output", output: "." }),
      ]).phaseLabel;
    expect(
      live("Waiting for a command to finish: Run tests (all) (1 min 7 s, last output 2 s ago)"),
    ).toBe("Waiting for a command to finish: Run tests (all)");
    expect(live("Waiting for a command to finish (1 min 7 s)")).toBe(
      "Waiting for a command to finish",
    );
    expect(live("Writing notes.md, 12 lines so far (8 s)")).toBe(
      "Writing notes.md, 12 lines so far",
    );
    expect(live("Thinking for 1 min 20 s")).toBe("Thinking");
    expect(live("Here is what I found", false)).not.toBe("Here is what I found");
    // The tool call of the same moment ended the line.
    const ended = strip({ status: "executing" }, [
      event("call", 1, "tool_call", { tool: "run_command" }),
      event("live", 1, "llm_streaming", {
        text: "Preparing the next action (2 s)",
        activity: true,
      }),
    ]);
    expect(ended.phaseLabel).not.toBe("Preparing the next action");
  });

  it("names a rate limit or overload instead of saying the provider isn't responding", () => {
    expect(
      deriveModelRetryLabel([
        event("retry", 1, "llm_retry", {
          attempt: 1,
          maxRetries: 5,
          providerReason: "rate_limited",
        }),
      ]),
    ).toBe("Model provider is rate-limiting requests. Retrying (1 of 5)");
    expect(
      deriveModelRetryLabel([
        event("retry", 1, "llm_retry", { attempt: 3, maxRetries: 5, providerReason: "overloaded" }),
      ]),
    ).toBe("Model provider is overloaded. Retrying (3 of 5)");
  });

  it("drops the retry note once the model answers", () => {
    const events = [
      event("retry", 1, "llm_retry", { attempt: 1, maxRetries: 5 }),
      event("answer", 2, "assistant_message", { message: "Hi" }),
    ];
    expect(deriveModelRetryLabel(events)).toBeUndefined();
  });

  it("keeps a task queued to rerun after a provider error visible", () => {
    const model = strip(
      { status: "queued", error: "Transient provider error. Retry 2/2 in 30s." },
      [],
    );
    expect(model.visible).toBe(true);
    expect(model.state).toBe("working");
    expect(model.phaseLabel).toBe("Model provider error. Trying again in 30s (retry 2 of 2)");
  });

  it("reads the queued notice when the live task still holds the provider error", () => {
    const queued = event("queued", 2, "task_queued", {
      reason: "transient_retry",
      message: "⏳ Temporary provider error. Retrying 1/2 in 60s.",
    });
    const task = {
      status: "queued",
      error: "LLM API error: OpenAI-Compatible API error: 429 Too Many Requests",
    };

    const model = strip(task, [event("error", 1, "llm_error"), queued]);
    expect(model.visible).toBe(true);
    expect(model.state).toBe("working");
    expect(model.phaseLabel).toBe("Model provider error. Trying again in 60s (retry 1 of 2)");

    expect(strip(task, [queued, event("dequeued", 3, "task_dequeued")]).visible).toBe(false);
  });
});

describe("status strip detail for stopped tasks", () => {
  it("does not pair Paused with an in-progress stage", () => {
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "paused", updatedAt: 1_000 } as Any,
      events: [],
      planSteps: [{ id: "one", description: "Run ls in the workspace", status: "in_progress" }],
      activityGroups: [
        {
          id: "g",
          status: "running",
          summary: "Working",
          latestActivityLabel: "Applying fixes",
        } as Any,
      ],
      outcomeMetrics: [],
      outputSummary: null,
    });
    expect(model.primaryLabel).toBe("Paused");
    expect(model.phaseLabel).toBe("Run ls in the workspace");
  });

  it("does not pair Completed with the last step's in-progress label", () => {
    const strip = (latestActivityLabel: string) =>
      deriveTaskStatusStrip({
        task: { id: "task-1", status: "completed", terminalStatus: "ok", updatedAt: 1_000 } as Any,
        events: [],
        planSteps: [
          { id: "one", description: "Gather the numbers.", status: "completed" },
          { id: "two", description: "Write a short summary of the trend.", status: "completed" },
        ],
        activityGroups: [
          { id: "g", status: "completed", summary: "Done", latestActivityLabel } as Any,
        ],
        outcomeMetrics: [],
        outputSummary: null,
      });
    expect(strip("Writing a short summary of the trend.").phaseLabel).toBeUndefined();
    expect(strip("Response ready").phaseLabel).toBe("Response ready");
  });

  it("keeps underscores inside names while dropping markdown marks", () => {
    const model = deriveTaskStatusStrip({
      task: { id: "task-1", status: "paused", updatedAt: 1_000 } as Any,
      events: [],
      planSteps: [
        {
          id: "one",
          description: "Run `du -sh .` with run_command for **my_notes.md** and _quickly_",
          status: "in_progress",
        },
      ],
      activityGroups: [],
      outcomeMetrics: [],
      outputSummary: null,
    });
    expect(model.phaseLabel).toBe("Run du -sh . with run_command for my_notes.md and quickly");
  });
});

describe("a wait for a sub-agent that still works", () => {
  const group = (
    id: string,
    seq: number,
    type: TaskEvent["type"],
    payload: object,
    status: string,
  ) => ({ ...event(id, seq, type, { groupId: "tools:step:1", ...payload }), status }) as TaskEvent;
  const step = { id: "tool_lane:step:use-1", description: "wait_for_agent" };
  const result = { success: false, status: "running", pending: true, task_id: "child-1" };

  it("is no failed activity", () => {
    const events = [
      event("result", 1, "tool_result", { tool: "wait_for_agent", result }),
      group(
        "lane",
        2,
        "timeline_step_finished",
        { legacyType: "step_completed", message: "Sub-agent still running", step },
        "completed",
      ),
    ];
    const labels = events.map((_event, index) => {
      const [activity] = deriveActivityGroups({
        timelineItems: [
          {
            kind: "action_block",
            blockId: "wait",
            timestamp: 1_001,
            events: events.slice(0, index + 1),
          },
        ],
        planSteps: [],
      });
      expect(activity.status).not.toBe("failed");
      return activity.latestActivityLabel;
    });
    expect(labels).toEqual(["Sub-agent still running", "Sub-agent still running"]);
  });
});

describe("plainStepDescription", () => {
  it("strips emphasis underscores at word edges only", () => {
    expect(plainStepDescription("__Bold__ step_one")).toBe("Bold step_one");
    expect(plainStepDescription("snake_case_name")).toBe("snake_case_name");
  });
});
