import { describe, expect, it } from "vitest";

import { QUEUED_MESSAGE_DELETED } from "../../../shared/queued-task-input";
import type { TaskEvent } from "../../../shared/types";
import {
  ALWAYS_VISIBLE_TECHNICAL_EVENT_TYPES,
  filterAdjacentDuplicateTimelineFailures,
  filterBotConversationTranscriptEvents,
  filterResolvedApprovalNarration,
  filterVerboseTimelineNoise,
  findLatestActivityEvent,
  IMPORTANT_EVENT_TYPES,
  isImportantTaskEvent,
  isLlmRequestCancelledEvent,
  shouldShowTaskEventInStepFeed,
  shouldShowTaskEventInSummaryMode,
} from "../task-event-visibility";

function makeEvent(
  type: TaskEvent["type"],
  payload: Record<string, unknown> = {},
  overrides: Partial<TaskEvent> = {},
): TaskEvent {
  return {
    id: `event-${type}`,
    taskId: "task-1",
    timestamp: Date.now(),
    schemaVersion: 2,
    type,
    payload,
    ...overrides,
  };
}

describe("task event visibility helpers", () => {
  it("hides deleted follow-ups in both summary and verbose views", () => {
    const event = makeEvent("user_message", {
      deliveryMode: "follow_up",
      deliveryStatus: "failed",
      failureCode: QUEUED_MESSAGE_DELETED,
    });
    expect(shouldShowTaskEventInSummaryMode(event)).toBe(false);
    expect(filterVerboseTimelineNoise([event])).toEqual([]);
  });

  it("leaves the executor's notes on a step's tools out of the feed and the row names", () => {
    const started = makeEvent("step_started", { step: { id: "s1", description: "Render" } });
    const note = makeEvent("required_tool_inference_decision");
    const promoted = makeEvent("execution_mode_auto_promoted");
    expect(shouldShowTaskEventInStepFeed(note)).toBe(false);
    expect(shouldShowTaskEventInStepFeed(promoted)).toBe(false);
    expect(findLatestActivityEvent([started, note, promoted])).toBe(started);
  });

  it("keeps bot transcripts message-first and removes duplicate lifecycle receipts", () => {
    const events = [
      makeEvent(
        "user_message",
        {
          messageId: "handoff-1",
          messageSource: "agent",
          deliveryMode: "message",
          message: "Investigate the launch opportunity.",
        },
        { id: "agent-receipt", timestamp: 1_000 },
      ),
      makeEvent(
        "agent_message",
        {
          messageId: "handoff-1",
          deliveryStatus: "queued",
        },
        { id: "handoff-queued", timestamp: 1_001 },
      ),
      makeEvent(
        "agent_follow_up_started",
        {
          messageId: "handoff-1",
          deliveryStatus: "delivered",
        },
        { id: "handoff-delivered", timestamp: 1_002 },
      ),
      makeEvent(
        "user_message",
        {
          messageSource: "agent",
          message: "Investigate the launch opportunity.",
        },
        { id: "agent-duplicate", timestamp: 1_010 },
      ),
      makeEvent(
        "assistant_message",
        { message: "I found three opportunities." },
        {
          id: "assistant-result",
          timestamp: 1_020,
        },
      ),
    ];

    expect(filterBotConversationTranscriptEvents(events).map((event) => event.id)).toEqual([
      "agent-duplicate",
      "assistant-result",
    ]);
  });

  it("hides persisted recovery prompts while keeping normal and teammate messages", () => {
    const events = [
      makeEvent("user_message", {
        message: "Recovery run for the promotion-opportunity task. Retry the two routes.",
      }),
      makeEvent("user_message", {
        message: "What is the latest verified result?",
      }),
      makeEvent("user_message", {
        messageSource: "agent",
        message: "The teammate found a launch opportunity.",
      }),
      makeEvent("user_message", {
        message: "[RETRY CONTEXT]: use the narrower brief",
      }),
    ];

    expect(
      filterBotConversationTranscriptEvents(events).map((event) => event.payload?.message),
    ).toEqual(["What is the latest verified result?", "The teammate found a launch opportunity."]);
  });

  it("keeps identical legacy teammate messages from different senders", () => {
    const events = [
      makeEvent(
        "user_message",
        {
          messageSource: "agent",
          senderTaskId: "scribe-task",
          senderLabel: "Scribe",
          message: "The launch opportunity is viable.",
        },
        { id: "scribe-message", timestamp: 2_000 },
      ),
      makeEvent(
        "user_message",
        {
          messageSource: "agent",
          senderTaskId: "forge-task",
          senderLabel: "Forge",
          message: "The launch opportunity is viable.",
        },
        { id: "forge-message", timestamp: 2_010 },
      ),
    ];

    expect(filterBotConversationTranscriptEvents(events).map((event) => event.id)).toEqual([
      "scribe-message",
      "forge-message",
    ]);
  });

  it("collapses an assistant payload duplicated by live and durable stream replay", () => {
    const events = [
      makeEvent(
        "assistant_message",
        { message: "Waiting for Scribe’s single durable correlated reply." },
        { id: "waiting-live", timestamp: 1_000 },
      ),
      makeEvent(
        "assistant_message",
        {
          message:
            "Waiting for Scribe’s single durable correlated reply.\nWaiting for Scribe’s single durable correlated reply.",
        },
        { id: "waiting-replay", timestamp: 1_009 },
      ),
    ];

    const filtered = filterBotConversationTranscriptEvents(events);

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.payload?.message).toBe(
      "Waiting for Scribe’s single durable correlated reply.",
    );
  });

  it("removes a completion summary that replays the Bot waiting message", () => {
    const events = [
      makeEvent(
        "assistant_message",
        { message: "Waiting for Scribe’s single durable correlated reply." },
        { id: "waiting-message", timestamp: 2_000 },
      ),
      makeEvent(
        "task_completed",
        {
          message: "Follow-up completed (1 tool calls)",
          resultSummary:
            "Waiting for Scribe’s single durable correlated reply.\nWaiting for Scribe’s single durable correlated reply.",
        },
        { id: "waiting-completion", timestamp: 2_010 },
      ),
    ];

    expect(filterBotConversationTranscriptEvents(events).map((event) => event.id)).toEqual([
      "waiting-message",
    ]);
  });

  it("collapses a distinct completion summary without hiding it", () => {
    const events = [
      makeEvent(
        "task_completed",
        {
          message: "Follow-up completed (1 tool calls)",
          resultSummary: "A durable result.\nA durable result.",
        },
        { id: "completion", timestamp: 3_000 },
      ),
    ];

    const filtered = filterBotConversationTranscriptEvents(events);

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.payload?.resultSummary).toBe("A durable result.");
  });

  it("hides coordinator delegation protocol from the primary bot transcript", () => {
    const events = [
      makeEvent("user_message", {
        message:
          "Run a real, read-only opportunity-discovery task for promoting CoWork OS. You are the coordinator and must use the actual send_agent_message tool to delegate work; do not merely describe or simulate the delegation.",
      }),
      makeEvent("user_message", {
        message: "Find current opportunities to promote CoWork OS and summarize the best ones.",
      }),
    ];

    expect(
      filterBotConversationTranscriptEvents(events).map((event) => event.payload?.message),
    ).toEqual(["Find current opportunities to promote CoWork OS and summarize the best ones."]);
  });

  describe("a bot that gives the same answer again", () => {
    const SAME = "Nothing new today.";
    const at = (
      timestamp: number,
      id: string,
      type: TaskEvent["type"],
      payload: Record<string, unknown>,
    ) => makeEvent(type, payload, { id, timestamp });
    const question = (timestamp: number, id: string, payload: Record<string, unknown> = {}) =>
      at(timestamp, id, "user_message", {
        message: `Question ${id}`,
        messageId: `message-${id}`,
        deliveryMode: "follow_up",
        deliveryStatus: "accepted",
        startedAt: timestamp,
        ...payload,
      });
    const answer = (timestamp: number, id: string, message = SAME) => [
      at(timestamp, id, "assistant_message", { message }),
      at(timestamp + 20, `${id}-done`, "task_completed", {
        message: "Completed via follow-up",
        resultSummary: message,
      }),
    ];
    const shown = (events: TaskEvent[]) =>
      filterBotConversationTranscriptEvents(events).map((event) => event.id);

    it.each([10_000, 120_000])("keeps the answer to a question asked %i ms later", (later) => {
      const events = [
        question(1_000, "q1"),
        ...answer(1_200, "a1"),
        question(1_000 + later, "q2"),
        ...answer(1_200 + later, "a2"),
      ];
      expect(shown(events)).toEqual(["q1", "a1", "q2", "a2"]);
    });

    it("keeps an answer that only the completion carries", () => {
      const events = [
        question(1_000, "q1"),
        ...answer(1_200, "a1"),
        question(11_000, "q2"),
        answer(11_200, "a2")[1],
      ];
      expect(shown(events)).toEqual(["q1", "a1", "q2", "a2-done"]);
    });

    it("keeps a question the person asks again, with its answer", () => {
      const again = { message: "Any news?" };
      const events = [
        question(1_000, "q1", again),
        ...answer(1_200, "a1"),
        question(6_000, "q2", again),
        ...answer(6_200, "a2"),
      ];
      expect(shown(events)).toEqual(["q1", "a1", "q2", "a2"]);

      // Messages from a channel have no id.
      const channel = { ...again, messageId: undefined, startedAt: undefined };
      const nextDay = 86_400_000;
      expect(
        shown([
          question(1_000, "q1", channel),
          ...answer(1_200, "a1"),
          question(nextDay, "q2", channel),
          ...answer(nextDay + 200, "a2"),
        ]),
      ).toEqual(["q1", "a1", "q2", "a2"]);
    });

    it("keeps both answers when the next question arrives before the first answer", () => {
      const events = [
        question(1_000, "q1"),
        question(2_000, "q2", { startedAt: 3_300 }),
        ...answer(3_200, "a1"),
        ...answer(3_500, "a2"),
      ];
      expect(shown(events)).toEqual(["q1", "q2", "a1", "a2"]);

      // The same conversation while the second question still waits.
      const waiting = question(2_000, "q2", { deliveryStatus: "queued", startedAt: undefined });
      expect(shown([events[0], waiting, ...answer(3_200, "a1")])).toEqual(["q1", "q2", "a1"]);
    });

    it("does not repeat an answer when a question arrives just before its run ends", () => {
      const [a1, a1Done] = answer(1_200, "a1");
      const events = [
        question(1_000, "q1"),
        a1,
        question(1_210, "q2", { startedAt: 1_300 }),
        a1Done,
        ...answer(1_500, "a2"),
      ];
      expect(shown(events)).toEqual(["q1", "a1", "q2", "a2"]);

      // The second question was deleted before the bot got to it, which leaves this payload.
      const deleted = at(1_210, "q2", "user_message", {
        messageId: "message-q2",
        deliveryMode: "follow_up",
        deliveryStatus: "failed",
        failureCode: QUEUED_MESSAGE_DELETED,
        failedAt: 1_215,
      });
      expect(shown([question(1_000, "q1"), a1, deleted, a1Done])).toEqual(["q1", "a1", "q2"]);
    });

    it("still shows a coordinator's waiting text once around a teammate's reply", () => {
      const WAITING = "Waiting for Scribe's reply.";
      const teammate = (timestamp: number, id: string) =>
        at(timestamp, id, "user_message", {
          message: `Update ${id}`,
          messageId: `message-${id}`,
          messageSource: "agent",
          senderLabel: "Scribe",
        });
      const events = [
        question(1_000, "q1"),
        ...answer(1_200, "w1", WAITING),
        teammate(5_000, "t1"),
        ...answer(5_200, "w2", WAITING),
        at(6_000, "wake", "user_message", { message: "The event arrived.", hidden: true }),
        ...answer(6_200, "w3", WAITING),
        teammate(7_000, "t2"),
        ...answer(7_200, "result", "Scribe found three options."),
      ];
      expect(shown(events)).toEqual(["q1", "w1", "t1", "wake", "t2", "result"]);
    });

    it("still shows a replayed question and answer once", () => {
      const events = [
        question(1_000, "q1"),
        question(1_005, "q1-replay", { messageId: "message-q1" }),
        ...answer(1_200, "a1"),
        ...answer(1_209, "a1-replay"),
        question(1_300, "q1-late-replay", { messageId: "message-q1" }),
        ...answer(1_400, "a1-late-replay"),
      ];
      expect(shown(events)).toEqual(["q1", "a1"]);
    });
  });

  it("includes artifact_created as an important summary event", () => {
    expect(IMPORTANT_EVENT_TYPES).toContain("artifact_created");
    expect(
      isImportantTaskEvent(makeEvent("artifact_created", { path: "artifacts/report.md" })),
    ).toBe(true);
  });

  it("keeps schedule_task tool_result visible in summary mode", () => {
    expect(isImportantTaskEvent(makeEvent("tool_result", { tool: "schedule_task" }))).toBe(true);
    expect(isImportantTaskEvent(makeEvent("tool_result", { tool: "run_command" }))).toBe(false);
  });

  it("lists tool calls as summary steps but folds their results away", () => {
    expect(
      isImportantTaskEvent(
        makeEvent("timeline_step_updated", { legacyType: "tool_call", tool: "run_command" }),
      ),
    ).toBe(true);
    expect(
      isImportantTaskEvent(
        makeEvent("timeline_step_updated", { legacyType: "tool_result", tool: "run_command" }),
      ),
    ).toBe(false);
  });

  it("hides implementation-only browser action audit events from the step feed", () => {
    const browserAction = makeEvent(
      "log",
      { action: "snapshot", url: "http://localhost:5173" },
      { type: "browser_action" as TaskEvent["type"] },
    );

    expect(isImportantTaskEvent(browserAction)).toBe(false);
    expect(shouldShowTaskEventInStepFeed(browserAction)).toBe(false);
  });

  it("keeps canonical browser tool calls visible in the verbose step feed", () => {
    const browserToolCall = makeEvent("tool_call", {
      tool: "browser_snapshot",
      input: { session_id: "default" },
    });

    expect(shouldShowTaskEventInStepFeed(browserToolCall)).toBe(true);
  });

  it("keeps timeline assistant messages visible in summary mode", () => {
    expect(
      isImportantTaskEvent(
        makeEvent("timeline_step_updated", {
          legacyType: "assistant_message",
          message: "High-level summary",
        }),
      ),
    ).toBe(true);
  });

  it("keeps artifact/task completion events visible in technical timeline when steps are hidden", () => {
    expect(ALWAYS_VISIBLE_TECHNICAL_EVENT_TYPES.has("artifact_created")).toBe(true);
    expect(ALWAYS_VISIBLE_TECHNICAL_EVENT_TYPES.has("task_completed")).toBe(true);
  });

  it("keeps checklist events visible in summary and technical views", () => {
    expect(IMPORTANT_EVENT_TYPES).toContain("task_list_created");
    expect(ALWAYS_VISIBLE_TECHNICAL_EVENT_TYPES.has("task_list_verification_nudged")).toBe(true);
    expect(isImportantTaskEvent(makeEvent("task_list_updated", { checklist: { items: [] } }))).toBe(
      true,
    );
  });

  it("hides approval requests that were resolved automatically in summary mode", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("approval_requested", {
          approval: { id: "approval-1", status: "approved" },
          autoApproved: true,
        }),
        "executing",
      ),
    ).toBe(false);
  });

  it("removes a manually approved request after its matching grant", () => {
    const events = [
      makeEvent(
        "approval_requested",
        { approval: { id: "approval-1", status: "pending" } },
        { id: "request", timestamp: 1_000 },
      ),
      makeEvent(
        "approval_granted",
        { approvalId: "approval-1" },
        { id: "grant", timestamp: 2_000 },
      ),
      makeEvent(
        "approval_requested",
        { approval: { id: "approval-2", status: "pending" } },
        { id: "still-pending", timestamp: 3_000 },
      ),
    ];

    expect(filterResolvedApprovalNarration(events).map((event) => event.id)).toEqual([
      "grant",
      "still-pending",
    ]);
  });

  it("replaces a denied request with its explicit terminal outcome", () => {
    const events = [
      makeEvent(
        "approval_requested",
        { approval: { id: "approval-1", status: "pending" } },
        { id: "request", timestamp: 1_000 },
      ),
      makeEvent(
        "approval_denied",
        { approvalId: "approval-1" },
        { id: "denied", timestamp: 2_000 },
      ),
    ];

    expect(filterResolvedApprovalNarration(events).map((event) => event.id)).toEqual(["denied"]);
    expect(shouldShowTaskEventInSummaryMode(events[1], "blocked")).toBe(true);
  });

  it("correlates legacy ID-less requests with the next terminal outcome", () => {
    const events = [
      makeEvent(
        "approval_requested",
        { approval: { status: "pending" } },
        { id: "legacy-request", timestamp: 1_000 },
      ),
      makeEvent("approval_granted", {}, { id: "legacy-grant", timestamp: 2_000 }),
    ];

    expect(filterResolvedApprovalNarration(events).map((event) => event.id)).toEqual([
      "legacy-grant",
    ]);
  });

  it("hides a session auto-resolving request before its grant arrives", () => {
    const request = makeEvent("approval_requested", {
      approval: { id: "approval-1", status: "pending" },
      autoResolving: true,
    });

    expect(filterResolvedApprovalNarration([request])).toEqual([]);
    expect(shouldShowTaskEventInSummaryMode(request, "executing")).toBe(false);
  });

  it("hides completed task stage-boundary group start events in summary mode", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_started", { stage: "DELIVER" }),
        "completed",
      ),
    ).toBe(false);
  });

  it("hides completed task stage-boundary group finish events in summary mode", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_finished", { stage: "DISCOVER" }),
        "completed",
      ),
    ).toBe(false);
  });

  it("keeps task_completed visible in summary mode for completed tasks", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("task_completed", { message: "All set." }),
        "completed",
      ),
    ).toBe(true);
  });

  it("keeps follow_up_completed visible in summary mode for completed tasks", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("follow_up_completed", { message: "Follow-up message processed" }),
        "completed",
      ),
    ).toBe(true);
  });

  it("hides generic stage progress in summary mode for non-completed tasks", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_started", { stage: "BUILD" }),
        "executing",
      ),
    ).toBe(false);
  });

  it("keeps sub-stage progress visible in summary mode for non-completed tasks", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_started", { stage: "FIX", groupLabel: "Preparing workspace" }),
        "executing",
      ),
    ).toBe(true);
  });

  it("hides stage completion churn in summary mode while task is running", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_finished", { stage: "BUILD" }),
        "executing",
      ),
    ).toBe(false);
  });

  it("hides generic stage-boundary cards in the step feed", () => {
    expect(
      shouldShowTaskEventInStepFeed(makeEvent("timeline_group_started", { stage: "DISCOVER" })),
    ).toBe(false);
    expect(
      shouldShowTaskEventInStepFeed(makeEvent("timeline_group_finished", { stage: "BUILD" })),
    ).toBe(false);
  });

  it("keeps sub-stage and custom group cards in the step feed", () => {
    expect(
      shouldShowTaskEventInStepFeed(
        makeEvent("timeline_group_started", { stage: "FIX", groupLabel: "Preparing workspace" }),
      ),
    ).toBe(true);
    expect(
      shouldShowTaskEventInStepFeed(
        makeEvent("timeline_group_started", { stage: "CUSTOM", groupId: "custom:group" }),
      ),
    ).toBe(true);
  });

  it("hides tool batch lane events in summary mode", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_started", {
          groupLabel: "Tool batch (8)",
          groupId: "tools:step:build:123",
        }),
        "executing",
      ),
    ).toBe(false);
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_finished", {
          groupLabel: "Follow-up tool batch",
          groupId: "tools:follow_up:build:124",
        }),
        "executing",
      ),
    ).toBe(false);
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_step_started", {
          groupId: "tools:step:build:123",
          step: { id: "tool_lane:step:use-1", description: "Running web_search" },
        }),
        "executing",
      ),
    ).toBe(false);
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent(
          "tool_result",
          {
            groupId: "tools:step:build:123",
            tool: "web_search",
            toolUseId: "use-1",
            toolCallIndex: 1,
          },
          { groupId: "tools:step:build:123" },
        ),
        "executing",
      ),
    ).toBe(false);
  });

  it("shows each call in a tool batch as its own summary step", () => {
    const laneCall = makeEvent("timeline_step_updated", {
      legacyType: "tool_call",
      tool: "grep",
      input: { pattern: "New session" },
      groupId: "tools:step:build:123",
    });
    expect(shouldShowTaskEventInSummaryMode(laneCall, "executing")).toBe(true);
    expect(shouldShowTaskEventInStepFeed(laneCall)).toBe(true);
  });

  // Live 2026-12-25: with Verbose steps on, the test frame a task showed never reached the chat.
  it("keeps frames shown from a GPU machine in verbose mode", () => {
    const shown = makeEvent("timeline_step_updated", {
      legacyType: "gpu_preview_shown",
      machine: "Test box",
      files: [{ path: ".cowork/tmp/gpu-previews/frame.png", kind: "image" }],
    });
    expect(filterVerboseTimelineNoise([shown])).toEqual([shown]);
  });

  it("keeps non-internal assistant timeline_step_updated events in verbose mode", () => {
    const t0 = 1_000_000;
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_step_updated",
        { legacyType: "user_message", message: "Follow-up: please keep going." },
        { id: "user-visible", timestamp: t0 },
      ),
      makeEvent(
        "timeline_step_updated",
        { message: "Progress update" },
        { id: "a", timestamp: t0 },
      ),
      makeEvent(
        "timeline_step_updated",
        { message: "Tackling: Do the real work" },
        { id: "b", timestamp: t0 + 500 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "log", message: "Execution strategy active" },
        { id: "c", timestamp: t0 + 1000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "tool_call", tool: "web_search" },
        { id: "d", timestamp: t0 + 2000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "tool_result", tool: "web_search" },
        { id: "e", timestamp: t0 + 3000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "llm_routing_changed" },
        { id: "f", timestamp: t0 + 4000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "llm_usage" },
        { id: "g", timestamp: t0 + 5000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "plan_created" },
        { id: "h", timestamp: t0 + 6000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "task_analysis" },
        { id: "i", timestamp: t0 + 7000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "progress_update", message: "Starting execution" },
        { id: "j", timestamp: t0 + 8000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "assistant_message", message: "Here is the actual response." },
        { id: "assistant-visible", timestamp: t0 + 9000 },
      ),
      makeEvent(
        "timeline_step_updated",
        {
          legacyType: "assistant_message",
          message: '::video{path="artifacts/hyperframes-demo.mp4" title="HyperFrames Demo"}',
          internal: true,
        },
        { id: "assistant-preview", timestamp: t0 + 9500 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "assistant_message", message: "OK", internal: true },
        { id: "assistant-internal", timestamp: t0 + 10000 },
      ),
    ]);
    expect(filtered.map((e) => e.id)).toEqual([
      "user-visible",
      "assistant-visible",
      "assistant-preview",
    ]);
  });

  it("keeps internal assistant frame directives visible in verbose mode", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_step_updated",
        {
          legacyType: "assistant_message",
          message: '::frame{path="artifacts/sync-status.html" title="Sync status" kind="progress"}',
          internal: true,
        },
        { id: "assistant-frame", timestamp: 1_000 },
      ),
      makeEvent(
        "timeline_step_updated",
        { legacyType: "assistant_message", message: "OK", internal: true },
        { id: "assistant-internal", timestamp: 2_000 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["assistant-frame"]);
  });

  it("hides timeline_step_finished events but keeps task cancellation", () => {
    const t0 = 1_000_000;
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_step_finished",
        { legacyType: "step_completed", message: "glob completed" },
        { id: "a", timestamp: t0 },
      ),
      makeEvent(
        "timeline_step_finished",
        { legacyType: "step_completed", message: "list_directory completed" },
        { id: "b", timestamp: t0 + 1000 },
      ),
      makeEvent(
        "timeline_step_finished",
        { legacyType: "task_cancelled", message: "Task was stopped by user" },
        { id: "c", timestamp: t0 + 2000 },
      ),
      makeEvent(
        "timeline_step_finished",
        { message: "Step finished" },
        { id: "d", timestamp: t0 + 3000 },
      ),
    ]);
    expect(filtered.map((e) => e.id)).toEqual(["c"]);
  });

  it("keeps the completed result and hides stage chatter emitted after it", () => {
    const t0 = 1_000_000;
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_step_finished",
        {
          legacyType: "task_completed",
          message: "Task completed successfully",
          resultSummary: "Final review with all findings.",
          terminalStatus: "ok",
        },
        { id: "task-complete", timestamp: t0 },
      ),
      makeEvent(
        "timeline_group_finished",
        { stage: "BUILD", groupLabel: "BUILD", message: "Completed BUILD" },
        { id: "build-finished", timestamp: t0 + 1, groupId: "stage:build" },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "DELIVER", groupLabel: "DELIVER", message: "Starting DELIVER" },
        { id: "deliver-start", timestamp: t0 + 2, groupId: "stage:deliver" },
      ),
      makeEvent(
        "timeline_group_finished",
        { stage: "DELIVER", groupLabel: "DELIVER", message: "Completed DELIVER" },
        { id: "deliver-finished", timestamp: t0 + 3, groupId: "stage:deliver" },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["task-complete"]);
  });

  it("restores stage boundaries after a completed task receives a follow-up run", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent("task_completed", {}, { id: "completed", timestamp: 1_000 }),
      makeEvent(
        "timeline_group_finished",
        { stage: "DELIVER" },
        { id: "trailing-deliver", timestamp: 1_001 },
      ),
      makeEvent("user_message", {}, { id: "follow-up", timestamp: 2_000 }),
      makeEvent(
        "timeline_group_started",
        { stage: "BUILD" },
        { id: "resumed-build", timestamp: 2_001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["completed", "follow-up", "resumed-build"]);
  });

  it("keeps stage starts in verbose mode so running activity does not disappear after pause", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_group_started",
        { stage: "DISCOVER", groupLabel: "DISCOVER", message: "Starting DISCOVER" },
        { id: "discover-start" },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "BUILD", groupLabel: "BUILD", message: "Starting BUILD" },
        { id: "build-start" },
      ),
      makeEvent(
        "timeline_group_finished",
        { stage: "BUILD", groupLabel: "BUILD", message: "Completed BUILD" },
        { id: "build-finished" },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["discover-start", "build-start"]);
  });

  it("hides stage starts emitted after a blocking verbose failure", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_group_started",
        { stage: "DISCOVER", groupLabel: "DISCOVER", message: "Starting DISCOVER" },
        { id: "discover-start", timestamp: 1000 },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "BUILD", groupLabel: "BUILD", message: "Starting BUILD" },
        { id: "build-start", timestamp: 1100 },
      ),
      makeEvent(
        "timeline_error",
        {
          legacyType: "tool_error",
          tool: "get_current_location",
          error:
            "Native desktop geolocation timed out. Do not retry get_current_location in this task; ask the user for a typed address, venue, or nearby landmark.",
        },
        { id: "location-timeout", timestamp: 1200 },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "FIX", groupLabel: "Applying fixes", message: "Starting Applying fixes" },
        { id: "post-failure-fix-start", timestamp: 1300, groupId: "stage:fix" },
      ),
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom follow-up" },
        { id: "custom-after-failure", timestamp: 1400, groupId: "custom:follow-up" },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual([
      "discover-start",
      "build-start",
      "location-timeout",
      "custom-after-failure",
    ]);
  });

  it("hides request-cancelled llm errors for cancelled tasks", () => {
    const llmError = makeEvent(
      "timeline_error",
      { legacyType: "llm_error", message: "LLM API error: Request cancelled" },
      { id: "llm-cancelled" },
    );
    const taskCancelled = makeEvent(
      "timeline_step_finished",
      { legacyType: "task_cancelled", message: "Task was stopped by user" },
      { id: "task-cancelled" },
    );

    expect(isLlmRequestCancelledEvent(llmError)).toBe(true);
    expect(shouldShowTaskEventInSummaryMode(llmError, "cancelled")).toBe(false);
    expect(filterVerboseTimelineNoise([llmError, taskCancelled]).map((event) => event.id)).toEqual([
      "task-cancelled",
    ]);
  });

  it("hides low-value internal lifecycle chatter in verbose mode", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "log",
        { message: "[planning] Using strong model profile for execution plan creation" },
        { id: "plan-log" },
      ),
      makeEvent(
        "progress_update",
        { message: "Starting execution of 5 steps" },
        { id: "start-exec" },
      ),
      makeEvent(
        "progress_update",
        { message: "Completed step 2: Review repository activity" },
        { id: "done-step" },
      ),
      makeEvent(
        "timeline_group_finished",
        { stage: "BUILD", message: "Completed BUILD" },
        { id: "build-finished" },
      ),
      makeEvent(
        "progress_update",
        { message: "Tackling: Review repository activity" },
        { id: "useful" },
      ),
    ]);
    expect(filtered).toEqual([]);
  });

  it("hides pause and heartbeat progress updates in verbose mode", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "progress_update",
        {
          phase: "tool_execution",
          message: "Still running http_request (12s elapsed)",
          heartbeat: true,
        },
        { id: "heartbeat" },
      ),
      makeEvent(
        "progress_update",
        { phase: "execution", message: "Paused - awaiting user input" },
        { id: "pause" },
      ),
    ]);
    expect(filtered).toEqual([]);
  });

  it("deduplicates exact repeated event ids in verbose mode", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom group" },
        { id: "dup", timestamp: 1000, groupId: "custom:group" },
      ),
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom group" },
        { id: "dup", timestamp: 1001, groupId: "custom:group" },
      ),
    ]);
    expect(filtered.map((e) => e.id)).toEqual(["dup"]);
  });

  it("deduplicates mirrored semantic events in verbose mode", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom group" },
        { id: "a", timestamp: 1000, groupId: "custom:group" },
      ),
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom group" },
        { id: "b", timestamp: 1005, groupId: "custom:group" },
      ),
      makeEvent(
        "tool_result",
        { tool: "http_request", toolUseId: "use-1", result: { url: "https://api.github.com/a" } },
        { id: "c", timestamp: 1010 },
      ),
      makeEvent(
        "tool_result",
        { tool: "http_request", toolUseId: "use-1", result: { url: "https://api.github.com/a" } },
        { id: "d", timestamp: 1011 },
      ),
      makeEvent(
        "tool_result",
        { tool: "http_request", toolUseId: "use-2", result: { url: "https://api.github.com/b" } },
        { id: "e", timestamp: 1012 },
      ),
    ]);
    expect(filtered.map((e) => e.id)).toEqual(["a", "c", "e"]);
  });

  it("deduplicates adjacent timeline_error events that repeat a failed step reason", () => {
    const reason =
      "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 5 reached without successful file/canvas mutation.";
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "timeline_step_finished",
        {
          legacyType: "step_failed",
          message: reason,
          reason,
          step: { id: "step-1", description: "Applying fixes", error: reason },
        },
        { id: "step-failed", timestamp: 1000, status: "failed", stepId: "step-1" },
      ),
      makeEvent(
        "timeline_error",
        { message: reason.replace(/\.$/, "") },
        { id: "matching-error", timestamp: 1001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["step-failed"]);
  });

  it("keeps the failed step when an adjacent duplicate timeline_error arrives first", () => {
    const reason =
      "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 5 reached without successful file/canvas mutation.";
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent("timeline_error", { message: reason }, { id: "matching-error", timestamp: 1000 }),
      makeEvent(
        "timeline_step_finished",
        {
          legacyType: "step_failed",
          message: reason,
          reason,
          step: { id: "step-1", description: "Applying fixes", error: reason },
        },
        { id: "step-failed", timestamp: 1001, status: "failed", stepId: "step-1" },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["step-failed"]);
  });

  it("keeps adjacent timeline_error events with different failure text", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "timeline_step_finished",
        {
          legacyType: "step_failed",
          message: "Step contract failure: missing artifact write",
          reason: "Step contract failure: missing artifact write",
          step: { id: "step-1", description: "Applying fixes" },
        },
        { id: "step-failed", timestamp: 1000, status: "failed", stepId: "step-1" },
      ),
      makeEvent(
        "timeline_error",
        { message: "Completion blocked: unresolved failed step(s): step-1" },
        { id: "completion-error", timestamp: 1001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["step-failed", "completion-error"]);
  });

  it("deduplicates artifact emissions across absolute and relative path formats", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "timeline_artifact_emitted",
        { path: "/workspace/artifacts/report.md" },
        { id: "absolute-artifact", timestamp: 1_000 },
      ),
      makeEvent(
        "artifact_created",
        { path: "artifacts/report.md" },
        { id: "relative-artifact", timestamp: 1_001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["relative-artifact"]);
  });

  it("deduplicates a legacy file_created emission with an artifact emission", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "file_created",
        { path: "/workspace/artifacts/report.md" },
        { id: "legacy-file", timestamp: 1_000 },
      ),
      makeEvent(
        "timeline_artifact_emitted",
        { path: "artifacts/report.md" },
        { id: "canonical-artifact", timestamp: 1_001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["canonical-artifact"]);
  });

  it("does not collapse distinct artifact directories or late retries", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "artifact_created",
        { path: "/workspace/a/report.md" },
        { id: "a", timestamp: 1_000 },
      ),
      makeEvent(
        "artifact_created",
        { path: "/workspace/b/report.md" },
        { id: "b", timestamp: 1_001 },
      ),
      makeEvent(
        "timeline_artifact_emitted",
        { path: "report.md" },
        { id: "late", timestamp: 20_000 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["a", "b", "late"]);
  });

  it("does not collapse an absolute artifact with an unrelated relative directory", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "artifact_created",
        { path: "/workspace/a/report.md" },
        { id: "absolute-a", timestamp: 1_000 },
      ),
      makeEvent(
        "timeline_artifact_emitted",
        { path: "b/report.md" },
        { id: "relative-b", timestamp: 1_001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["absolute-a", "relative-b"]);
  });

  it("does not deduplicate artifacts when the task boundary is missing", () => {
    const filtered = filterAdjacentDuplicateTimelineFailures([
      makeEvent(
        "artifact_created",
        { path: "report.md" },
        { id: "unknown-a", taskId: "", timestamp: 1_000 },
      ),
      makeEvent(
        "timeline_artifact_emitted",
        { path: "report.md" },
        { id: "unknown-b", taskId: "", timestamp: 1_001 },
      ),
    ]);

    expect(filtered.map((event) => event.id)).toEqual(["unknown-a", "unknown-b"]);
  });

  it("keeps stage-boundary group starts in verbose mode along with custom groups", () => {
    const filtered = filterVerboseTimelineNoise([
      makeEvent(
        "timeline_group_started",
        { stage: "FIX", groupLabel: "Adjusting the plan" },
        { id: "fix-start", timestamp: 1000, groupId: "stage:fix" },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "BUILD", message: "Starting BUILD" },
        { id: "build-start", timestamp: 1100, groupId: "stage:build" },
      ),
      makeEvent(
        "timeline_group_started",
        { stage: "DELIVER", message: "Starting DELIVER" },
        { id: "deliver-start", timestamp: 1200, groupId: "stage:deliver" },
      ),
      makeEvent(
        "timeline_group_started",
        { groupLabel: "Custom group" },
        { id: "custom-start", timestamp: 1300, groupId: "custom:group" },
      ),
    ]);
    expect(filtered.map((e) => e.id)).toEqual([
      "fix-start",
      "build-start",
      "deliver-start",
      "custom-start",
    ]);
  });

  it("does not hide custom non-stage group events for completed tasks", () => {
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_started", { stage: "CUSTOM", groupId: "custom:group" }),
        "completed",
      ),
    ).toBe(true);
    expect(
      shouldShowTaskEventInSummaryMode(
        makeEvent("timeline_group_finished", {}, { groupId: "stage:custom" }),
        "completed",
      ),
    ).toBe(true);
  });
});

describe("business-agent (PACT) timeline rows", () => {
  const pactRow = (legacyType: string, payload: Record<string, unknown> = {}) =>
    makeEvent("timeline_step_updated", { ...payload, legacyType }, { id: `event-${legacyType}` });

  it("shows sign-ins, sends and receipts in summary and verbose views", () => {
    const rows = [
      pactRow("pact_authorization_requested", { businessName: "Example Co." }),
      pactRow("pact_step_up_required", { missingScopes: ["orders:read"] }),
      pactRow("pact_message_sent", { outcome: "replied" }),
      pactRow("pact_receipt_verified", { verification: "verified" }),
    ];
    for (const row of rows) {
      expect(isImportantTaskEvent(row), String(row.payload.legacyType)).toBe(true);
      expect(shouldShowTaskEventInSummaryMode(row), String(row.payload.legacyType)).toBe(true);
    }
    expect(filterVerboseTimelineNoise(rows).map((row) => row.payload.legacyType)).toEqual([
      "pact_authorization_requested",
      "pact_step_up_required",
      "pact_message_sent",
      "pact_receipt_verified",
    ]);
  });

  it("keeps internal PACT bookkeeping out of the timeline", () => {
    const admitted = pactRow("pact_operation_admitted", { effectClass: "change" });
    expect(isImportantTaskEvent(admitted)).toBe(false);
    expect(filterVerboseTimelineNoise([admitted])).toEqual([]);
  });
});

describe("findLatestActivityEvent", () => {
  it("skips the markers around tool batches and phases", () => {
    const call = makeEvent("tool_call", { tool: "read_file" });
    const batch = makeEvent("timeline_group_finished", {
      groupId: "tools:step:batch",
      groupLabel: "Tool batch (1)",
    });
    const phase = makeEvent("timeline_group_started", { stage: "BUILD", groupLabel: "BUILD" });
    expect(findLatestActivityEvent([call, batch, phase])).toBe(call);
    expect(findLatestActivityEvent([batch, phase])).toBeUndefined();
  });
});
