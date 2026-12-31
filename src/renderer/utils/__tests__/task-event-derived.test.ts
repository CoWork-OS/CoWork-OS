import { describe, expect, it } from "vitest";
import type { Task, Workspace } from "../../../shared/types";

import {
  taskSurfaceFailureStormEvents,
  taskSurfaceFailureStormTask,
} from "../../perf-fixtures/task-surface-failure-storm.fixture";
import {
  deriveReferencedFiles,
  deriveToolUsage,
  scopeEventsToTask,
  deriveSharedTaskEventUiState,
  reconcileBotConversationSharedTaskEventUi,
} from "../task-event-derived";

function makeEvent(
  id: string,
  timestamp: number,
  type: string,
  payload: Record<string, unknown> = {},
  overrides: Record<string, unknown> = {},
): Any {
  return {
    id,
    taskId: "task-1",
    timestamp,
    type,
    payload,
    ...overrides,
  };
}

describe("rows and the events they came from", () => {
  it("gives rows their place in the list it returns, so commands can be put between them", () => {
    const shared = deriveSharedTaskEventUiState({
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: true,
      rawEvents: [
        makeEvent("u1", 1, "user_message", { message: "Compare the venues" }),
        makeEvent("p1", 2, "progress_update", { message: "Thinking" }),
        makeEvent("t1", 3, "tool_call", { tool: "read_file", input: { path: "a.md" } }),
        makeEvent("e1", 4, "error", { message: "No connection" }),
        makeEvent("e2", 5, "error", { message: "No connection" }),
        makeEvent("a1", 6, "assistant_message", { message: "Compared." }),
      ],
    });
    const items = shared.baseTimelineItems.filter((item) => item.kind === "event");
    expect(items.length).toBeGreaterThan(1);
    for (const item of items) expect(shared.filteredEvents[item.eventIndex]).toBe(item.event);
  });
});

describe("deriveReferencedFiles", () => {
  it("counts every file that was read, the newest first and each once", () => {
    const read = (file: number, at: number) =>
      makeEvent(`r${at}`, at, "tool_call", { tool: "read_file", input: { path: `${file}.md` } });
    const events = Array.from({ length: 14 }, (_, index) => read(index, index));
    const files = deriveReferencedFiles([...events, read(3, 20)]);
    expect(files).toHaveLength(14);
    expect(files.slice(0, 2)).toEqual(["3.md", "13.md"]);
  });
});

describe("deriveToolUsage", () => {
  it("includes files created by commands and keeps internal task reports in the detailed timeline", () => {
    const report = "/workspace/.cowork/cowork-report-12ea3456.md";
    const shared = deriveSharedTaskEventUiState({
      task: { id: "task-1", status: "completed" } as Task,
      workspace: { path: "/workspace" } as Workspace,
      verboseSteps: false,
      rawEvents: [
        makeEvent("first", 1, "user_message", { message: "Export" }),
        makeEvent("edit", 2, "file_created", { path: "export.mjs" }),
        makeEvent("report", 3, "artifact_created", { path: report, type: "report" }),
        makeEvent("commit", 4, "worktree_committed", {
          committedPaths: ["customer.csv", "export.mjs"],
        }),
      ],
    });
    expect(shared.files.map((f) => f.path)).toEqual(["customer.csv", "export.mjs"]);
    expect(shared.inspectOnlyEvents.some((event) => event.id === "report")).toBe(true);
  });
  it("drops files Review put back from the Files list, even when the completion summary names them", () => {
    const shared = deriveSharedTaskEventUiState({
      task: { id: "task-1", status: "completed" } as Any,
      workspace: { path: "/workspace" } as Any,
      verboseSteps: false,
      rawEvents: [
        makeEvent("prompt", 1, "user_message", { message: "Write the notes and the page" }),
        makeEvent("notes", 2, "file_created", { path: "/workspace/release-notes.md" }),
        makeEvent("page", 3, "file_created", { path: "/workspace/index.html" }),
        makeEvent("done", 4, "task_completed", {
          bestKnownOutcome: {
            outputSummary: { created: ["release-notes.md", "index.html"], outputCount: 2 },
          },
        }),
        makeEvent("remove", 5, "turn_changes_undone", {
          turnKey: "prompt",
          files: ["release-notes.md"],
          complete: true,
          part: "file",
        }),
        makeEvent("hunk", 6, "turn_changes_undone", {
          turnKey: "prompt",
          files: ["index.html"],
          complete: true,
          part: "change",
        }),
      ],
    });
    expect(shared.files.map((file) => file.path)).toEqual(["index.html"]);
  });

  it("lists published guest artifacts without turning guest summary paths into host files", () => {
    const shared = deriveSharedTaskEventUiState({
      task: {
        id: "task-1",
        status: "completed",
        agentConfig: { executionEnvironment: { backend: "bot-desktop" } },
      } as Any,
      workspace: null,
      verboseSteps: false,
      rawEvents: [
        makeEvent("export", 1, "artifact_created", {
          path: "artifacts/computers/current/index.html",
        }),
        makeEvent("done", 2, "task_completed", {
          bestKnownOutcome: {
            outputSummary: {
              created: ["index.html", "artifacts/computers/current/index.html"],
              outputCount: 2,
            },
          },
        }),
      ],
    });
    expect(shared.files.map((file) => file.path)).toEqual([
      "artifacts/computers/current/index.html",
    ]);
  });
  it("drops a previous session's deferred commands immediately on navigation", () => {
    const previous = makeEvent("pipeline-command", 1, "tool_call", {
      tool: "run_command",
      input: { command: "python3 build_pipeline.py" },
    });
    const next = makeEvent(
      "onboarding-command",
      2,
      "tool_call",
      { tool: "create_document" },
      { taskId: "task-2" },
    );
    expect(scopeEventsToTask([previous, next], "task-2")).toEqual([next]);
    expect(scopeEventsToTask([previous], "task-2")).toEqual([]);
    expect(scopeEventsToTask([previous], null)).toEqual([]);
  });
  it("counts each command execution once despite its shell detail and duplicate receipt", () => {
    const events = [
      makeEvent("call-1", 1, "tool_call", {
        tool: "run_command",
        toolUseId: "one",
        input: { command: "sleep 45", cwd: "/scratch" },
      }),
      makeEvent("detail-1", 2, "tool_call", {
        tool: "run_command",
        command: "sleep 45",
        cwd: "/scratch",
      }),
      makeEvent("duplicate-1", 3, "tool_call", {
        tool: "run_command",
        toolUseId: "one",
        input: { command: "sleep 45", cwd: "/scratch" },
      }),
      makeEvent("call-2", 4, "tool_call", {
        tool: "run_command",
        toolUseId: "two",
        input: { command: "sleep 45", cwd: "/scratch" },
      }),
      makeEvent("detail-2", 5, "tool_call", {
        tool: "run_command",
        command: "sleep 45",
        cwd: "/scratch",
      }),
    ];
    expect(deriveToolUsage(events)).toEqual([{ name: "run_command", count: 2, lastUsed: 4 }]);
  });

  // Live 2026-11-09: one canvas_create and one canvas_push showed as "2x" each under Tools used.
  it("counts a tool's own copy of an open call once", () => {
    expect(
      deriveToolUsage([
        makeEvent("create", 1, "tool_call", { tool: "canvas_create", toolUseId: "a" }),
        makeEvent("create-copy", 2, "tool_call", { tool: "canvas_create" }),
        makeEvent("create-copy-done", 3, "tool_result", { tool: "canvas_create" }),
        makeEvent("create-done", 4, "tool_result", { tool: "canvas_create", toolUseId: "a" }),
        makeEvent("push", 5, "tool_call", { tool: "canvas_push", toolUseId: "b" }),
        makeEvent("push-copy", 6, "tool_call", { tool: "canvas_push" }),
        makeEvent("push-done", 7, "tool_result", { tool: "canvas_push", toolUseId: "b" }),
        // A call without an id after the open one closed is its own call.
        makeEvent("legacy-push", 8, "tool_call", { tool: "canvas_push" }),
      ]),
    ).toEqual([
      { name: "canvas_push", count: 2, lastUsed: 8 },
      { name: "canvas_create", count: 1, lastUsed: 1 },
    ]);
  });

  it.each(["tool_result", "task_completed", "task_cancelled"])(
    "preserves a later standalone command after %s",
    (type) => {
      expect(
        deriveToolUsage([
          makeEvent("call", 1, "tool_call", {
            tool: "run_command",
            toolUseId: "one",
            input: { command: "pwd" },
          }),
          makeEvent("done", 2, type, { tool: "run_command", toolUseId: "one" }),
          makeEvent("legacy", 3, "tool_call", { tool: "run_command", command: "pwd" }),
        ]),
      ).toEqual([{ name: "run_command", count: 2, lastUsed: 3 }]);
    },
  );

  it("does not merge commands from different tasks or working directories", () => {
    expect(
      deriveToolUsage([
        makeEvent("call", 1, "tool_call", {
          tool: "run_command",
          toolUseId: "one",
          input: { command: "pwd", cwd: "/first" },
        }),
        makeEvent("other-directory", 2, "tool_call", {
          tool: "run_command",
          command: "pwd",
          cwd: "/second",
        }),
        makeEvent(
          "other-task",
          3,
          "tool_call",
          { tool: "run_command", command: "pwd", cwd: "/first" },
          { taskId: "task-2" },
        ),
      ]),
    ).toEqual([{ name: "run_command", count: 3, lastUsed: 3 }]);
  });
});

describe("deriveSharedTaskEventUiState action blocks", () => {
  it("re-applies Bot transcript filtering after task hydration", () => {
    const sharedBeforeHydration = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("waiting-1", 1_000, "assistant_message", {
          message: "Waiting for Scribe’s single durable correlated reply.",
        }),
        makeEvent("waiting-2", 1_009, "assistant_message", {
          message: "Waiting for Scribe’s single durable correlated reply.",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    const reconciled = reconcileBotConversationSharedTaskEventUi(sharedBeforeHydration, {
      task: {
        id: "task-1",
        status: "completed",
        agentConfig: { botConversation: true },
      } as Any,
      workspace: null,
    });

    expect(
      reconciled?.baseTimelineItems.flatMap((item) =>
        item.kind === "event" ? [item.event.id] : [],
      ),
    ).toEqual(["waiting-1"]);
  });

  it("keeps one action block when an assistant turn has nothing to display", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("start", 100, "step_started", {
          step: { id: "collect", description: "Collect the details" },
        }),
        makeEvent("silent", 110, "assistant_message", {
          message: '<tool_call>{"name":"read_file"}</tool_call>',
        }),
        makeEvent("done", 120, "step_completed", {
          step: { id: "collect", description: "Collect the details" },
        }),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.baseTimelineItems.map((item) => item.kind)).toEqual(["action_block"]);
    // The silent turn stays in the block so command output anchored to it still renders.
    expect(
      shared.baseTimelineItems.flatMap((item) =>
        item.kind === "action_block" ? item.events.map((event) => event.id) : [],
      ),
    ).toEqual(["start", "silent", "done"]);
  });

  it("still splits action blocks on an assistant turn that renders text", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("start", 100, "step_started", {
          step: { id: "collect", description: "Collect the details" },
        }),
        makeEvent("spoken", 110, "assistant_message", { message: "Here is what I found." }),
        makeEvent("next", 120, "step_started", {
          step: { id: "write", description: "Write the summary" },
        }),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.baseTimelineItems.map((item) => item.kind)).toEqual([
      "action_block",
      "event",
      "action_block",
    ]);
  });

  it("does not open an empty block for a step that finishes after its answer", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("start", 100, "step_started", {
          step: { id: "collect", description: "Collect the details" },
        }),
        makeEvent("spoken", 110, "assistant_message", { message: "Here is what I found." }),
        makeEvent("done", 120, "step_completed", {
          step: { id: "collect", description: "Collect the details" },
        }),
        makeEvent("stage", 125, "step_completed", { stage: "BUILD", groupId: "stage:build" }),
        makeEvent("finished", 130, "task_completed", { message: "Task completed successfully" }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.baseTimelineItems.map((item) => item.kind)).toEqual(["action_block", "event"]);
  });

  it("keeps a trailing block that still has work in it", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("spoken", 110, "assistant_message", { message: "Here is what I found." }),
        makeEvent("check", 120, "tool_call", { tool: "read_file", input: { path: "a.md" } }),
        makeEvent("finished", 130, "task_completed", { message: "Task completed successfully" }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.baseTimelineItems.map((item) => item.kind)).toEqual(["event", "action_block"]);
  });

  // Guards the assumption behind the block-merge above: a directive-only turn still renders,
  // so it must keep its own slot instead of being folded into the surrounding block.
  it("splits on a media-only assistant turn so the attachment keeps its slot", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("start", 100, "step_started", {
          step: { id: "collect", description: "Collect the details" },
        }),
        makeEvent("media", 110, "assistant_message", {
          message: '::video{path="/tmp/clip.mp4"}',
        }),
        makeEvent("done", 120, "step_completed", {
          step: { id: "collect", description: "Collect the details" },
        }),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.baseTimelineItems.map((item) => item.kind)).toContain("event");
  });

  it("keeps only genuinely pending approvals in compact projection", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("resolved-request", 100, "approval_requested", {
          approval: { id: "approval-1", status: "pending" },
        }),
        makeEvent("resolved-grant", 110, "approval_granted", {
          approvalId: "approval-1",
        }),
        makeEvent("auto-request", 120, "approval_requested", {
          approval: { id: "approval-2", status: "approved" },
          autoApproved: true,
        }),
        makeEvent("pending-request", 130, "approval_requested", {
          approval: { id: "approval-3", status: "pending" },
        }),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.filteredEvents.map((event) => event.id)).toEqual(["pending-request"]);
  });

  it("does not resurrect a resolved approval when the grant falls outside the live window", () => {
    const rawEvents = [
      makeEvent("request", 1, "approval_requested", {
        approval: { id: "approval-1", status: "pending" },
      }),
      makeEvent("grant", 2, "approval_granted", { approvalId: "approval-1" }),
      ...Array.from({ length: 200 }, (_, index) =>
        makeEvent(`progress-${index}`, index + 3, "progress_update", {
          message: `Progress ${index}`,
        }),
      ),
    ];
    const shared = deriveSharedTaskEventUiState({
      rawEvents,
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
      liveWindowSize: 20,
    });

    expect(shared.normalizedEvents.some((event) => event.id === "request")).toBe(true);
    expect(shared.filteredEvents.some((event) => event.id === "request")).toBe(false);
  });

  it("shows an earlier turn the same while a follow-up runs as after it ended", () => {
    const rawEvents = [
      makeEvent("prompt", 1, "user_message", { message: "Write the file" }),
      makeEvent("failure", 2, "timeline_error", {
        tool: "create_document",
        error: "Unsupported format",
        legacyType: "tool_error",
      }),
      makeEvent("answer", 3, "assistant_message", { message: "Written another way." }),
      makeEvent("completed", 4, "task_completed", {}),
      makeEvent("follow-up", 5, "user_message", { message: "Look again" }),
    ];
    const shown = (
      events: ReturnType<typeof makeEvent>[],
      status: string,
      projectionMode: "live" | "inspect",
    ) =>
      deriveSharedTaskEventUiState({
        rawEvents: events,
        task: { id: "task-1", status } as Any,
        workspace: null,
        verboseSteps: false,
        projectionMode,
      }).filteredEvents.map((event) => event.id);

    expect(shown(rawEvents, "executing", "live")).toEqual(shown(rawEvents, "completed", "inspect"));
    // The turn under way still shows its failure at once.
    expect(shown(rawEvents.slice(0, 2), "executing", "live")).toContain("failure");
  });

  it("surfaces connector-only work as the compact activity instead of approval narration", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("request", 1, "approval_requested", {
          approval: { id: "approval-1", status: "approved" },
          autoApproved: true,
        }),
        makeEvent("call", 2, "tool_call", { tool: "gmail_send_email" }),
        makeEvent("result", 3, "tool_result", {
          tool: "gmail_send_email",
          result: { success: true },
        }),
        ...Array.from({ length: 200 }, (_, index) =>
          makeEvent(`progress-${index}`, index + 4, "progress_update", {
            message: `Progress ${index}`,
          }),
        ),
      ],
      task: { id: "task-1", status: "executing", updatedAt: 203 } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
    });

    expect(shared.filteredEvents).toEqual([]);
    expect(shared.activityGroups).toMatchObject([
      {
        id: "activity-fallback:task-1",
        latestActivityLabel: "Sent email",
      },
    ]);
    expect(shared.taskStatusStrip.phaseLabel).toBe("Sent email");
  });

  it("shows rename destinations instead of stale source paths", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("rename-1", 100, "file_modified", {
          action: "rename",
          from: "inbox/invoice_final_FINAL.txt",
          to: "inbox/Invoices/invoice.txt",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: { path: "/workspace" } as Any,
      verboseSteps: true,
    });

    expect(shared.files.map((file) => file.path)).toEqual(["inbox/Invoices/invoice.txt"]);
  });

  it("coalesces a legacy final response that differs only by Markdown whitespace", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-final", 100, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "Finished draft.\n\nThank you,\nAlmarion\n\n```bash\n  npm test\n```",
        }),
        makeEvent("task-complete", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          message: "Task completed with partial results",
          resultSummary:
            "Finished draft.\n\nThank you,  \nAlmarion\n\n  ```bash\n    npm test\n  ```",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: true,
    });

    expect(
      shared.baseTimelineItems
        .filter((item) => item.kind === "event")
        .map((item) => (item.kind === "event" ? item.event.id : "")),
    ).toEqual(["task-complete"]);
  });

  it("coalesces a final response when the completion has a separate semantic summary", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-final", 100, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "Final paragraph with the requested details.",
        }),
        makeEvent("task-complete", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          message: "Task completed with partial results",
          resultSummary: "Final paragraph with the requested details.",
          semanticSummary: "Analyze Image .cowork/uploads/image.png",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: true,
    });

    expect(
      shared.baseTimelineItems
        .filter((item) => item.kind === "event")
        .map((item) => (item.kind === "event" ? item.event.id : "")),
    ).toEqual(["task-complete"]);
  });

  it("coalesces each assistant response against its own completion when a task has follow-ups", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-initial", 100, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "Initial result.",
        }),
        makeEvent("task-complete-initial", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          resultSummary: "Initial result.",
        }),
        makeEvent("assistant-follow-up", 300, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "Approval was denied; no action was taken.",
        }),
        makeEvent("task-complete-follow-up", 400, "timeline_step_finished", {
          legacyType: "task_completed",
          resultSummary: "Approval was denied; no action was taken.",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: true,
    });

    expect(
      shared.baseTimelineItems
        .filter((item) => item.kind === "event")
        .map((item) => (item.kind === "event" ? item.event.id : "")),
    ).toEqual(["task-complete-initial", "task-complete-follow-up"]);
  });

  it("keeps repeated answers after the last matching completion and across tasks", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("first", 10, "task_completed", { resultSummary: "Same answer" }),
        makeEvent("covered", 20, "assistant_message", { message: "Same   answer" }),
        makeEvent(
          "other",
          25,
          "assistant_message",
          { message: "Same answer" },
          { taskId: "task-2" },
        ),
        makeEvent("second", 30, "task_completed", { resultSummary: "Same answer" }),
        makeEvent("later", 40, "assistant_message", { message: "Same answer" }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: true,
    });
    const ids = shared.baseTimelineItems.flatMap((item) =>
      item.kind === "event" ? [item.event.id] : [],
    );
    expect(ids).toEqual(["other", "second", "later"]);
  });

  describe("the same answer in more than one turn", () => {
    const shownIds = (rawEvents: Any[]) =>
      deriveSharedTaskEventUiState({
        rawEvents,
        task: { id: "task-1", status: "completed" } as Any,
        workspace: null,
        verboseSteps: false,
      }).baseTimelineItems.flatMap((item) => (item.kind === "event" ? [item.event.id] : []));
    const ask = (id: string, at: number) => makeEvent(id, at, "user_message", { message: id });
    const say = (id: string, at: number) =>
      makeEvent(id, at, "assistant_message", { message: "Three tickets are open." });
    const finish = (id: string, at: number) =>
      makeEvent(id, at, "task_completed", { resultSummary: "Three tickets are open." });

    it("keeps one answer for each turn", () => {
      expect(
        shownIds([
          ask("q1", 1),
          say("a1", 2),
          finish("c1", 3),
          ask("q2", 4),
          say("a2", 5),
          finish("c2", 6),
        ]),
      ).toEqual(["q1", "c1", "q2", "c2"]);
    });

    it("keeps the answer of a turn that ended without a completion", () => {
      expect(
        shownIds([ask("q1", 1), say("a1", 2), ask("q2", 3), say("a2", 4), finish("c2", 5)]),
      ).toEqual(["q1", "a1", "q2", "c2"]);
    });

    it("shows an answer once when the next message came before its completion", () => {
      expect(shownIds([ask("q1", 1), say("a1", 2), ask("q2", 3), finish("c1", 4)])).toEqual([
        "q1",
        "q2",
        "c1",
      ]);
    });

    it("shows one completion when the run stored it twice after the next message", () => {
      expect(
        shownIds([ask("q1", 1), say("a1", 2), ask("q2", 3), finish("c1", 4), finish("c1b", 5)]),
      ).toEqual(["q1", "q2", "c1b"]);
    });
  });

  it("coalesces duplicate follow-up and terminal completion records", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-final", 100, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "LIVE_UI_COMPOSER_ACK_20260921C",
        }),
        makeEvent("follow-up-complete", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          message: "Follow-up completed (chat reply)",
          resultSummary: "LIVE_UI_COMPOSER_ACK_20260921C",
        }),
        makeEvent("terminal-complete", 300, "timeline_step_finished", {
          legacyType: "task_completed",
          message: "Task completed successfully",
          resultSummary: "LIVE_UI_COMPOSER_ACK_20260921C",
          terminalStatus: "ok",
          bestKnownOutcome: {
            outputSummary: {
              created: [".forge-context.md"],
              primaryOutputPath: ".forge-context.md",
              outputCount: 1,
            },
          },
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(
      shared.baseTimelineItems
        .filter((item) => item.kind === "event")
        .map((item) => (item.kind === "event" ? item.event.id : "")),
    ).toEqual(["terminal-complete"]);
  });

  it("preserves a distinct assistant response before the completion", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-progress", 100, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "Here is an earlier draft.",
        }),
        makeEvent("task-complete", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          resultSummary: "Here is the revised final draft.",
        }),
      ],
      task: { id: "task-1", status: "completed" } as Any,
      workspace: null,
      verboseSteps: true,
    });

    expect(
      shared.baseTimelineItems
        .filter((item) => item.kind === "event")
        .map((item) => (item.kind === "event" ? item.event.id : "")),
    ).toEqual(["assistant-progress", "task-complete"]);
  });

  it("keeps a persisted completion as the final Verbose timeline item", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("build-start", 100, "timeline_group_started", {
          stage: "BUILD",
          groupLabel: "BUILD",
          legacyType: "step_started",
        }),
        makeEvent("task-complete", 200, "timeline_step_finished", {
          legacyType: "task_completed",
          message: "Task completed successfully",
          resultSummary: "Final review with all findings.",
          terminalStatus: "ok",
        }),
        makeEvent("build-finished", 201, "timeline_group_finished", {
          stage: "BUILD",
          groupLabel: "BUILD",
          legacyType: "step_completed",
        }),
        makeEvent("deliver-start", 202, "timeline_group_started", {
          stage: "DELIVER",
          groupLabel: "DELIVER",
          legacyType: "step_started",
        }),
        makeEvent("deliver-finished", 203, "timeline_group_finished", {
          stage: "DELIVER",
          groupLabel: "DELIVER",
          legacyType: "step_completed",
        }),
      ],
      task: {
        id: "task-1",
        status: "completed",
      } as Any,
      workspace: null,
      verboseSteps: true,
    });

    const finalItem = shared.baseTimelineItems.at(-1);
    expect(finalItem?.kind).toBe("event");
    if (finalItem?.kind !== "event") {
      throw new Error("Expected a final completion event");
    }
    expect(finalItem.event.id).toBe("task-complete");
  });

  it("keeps a stable action-block id while the same block grows", () => {
    const baseEvents = [
      makeEvent("user-1", 100, "user_message", { message: "check steps" }),
      makeEvent("step-1", 200, "timeline_step_started", {
        legacyType: "step_started",
        message: "first",
      }),
      makeEvent("step-2", 300, "timeline_step_updated", {
        legacyType: "progress_update",
        message: "second",
      }),
    ];

    const initial = deriveSharedTaskEventUiState({
      rawEvents: baseEvents,
      task: null,
      workspace: null,
      verboseSteps: false,
    });
    const initialBlock = initial.baseTimelineItems.find((item) => item.kind === "action_block");

    const grown = deriveSharedTaskEventUiState({
      rawEvents: [
        ...baseEvents,
        makeEvent("step-3", 400, "timeline_step_updated", {
          legacyType: "progress_update",
          message: "third",
        }),
      ],
      task: null,
      workspace: null,
      verboseSteps: false,
    });
    const grownBlock = grown.baseTimelineItems.find((item) => item.kind === "action_block");

    expect(initialBlock?.kind).toBe("action_block");
    expect(grownBlock?.kind).toBe("action_block");
    expect(initialBlock?.blockId).toBe("action-block:step-1");
    expect(grownBlock?.blockId).toBe(initialBlock?.blockId);
  });

  it("keeps internal assistant media directives visible and exposes them as files", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("assistant-preview", 200, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: true,
          message:
            'Rendered.\n\n::video{path="artifacts/hyperframes-demo.mp4" title="HyperFrames Demo" muted=true loop=true}',
        }),
        makeEvent("task-complete", 300, "task_completed", {
          resultSummary: "Completed without output summary metadata.",
        }),
      ],
      task: {
        id: "task-1",
        status: "completed",
      } as Any,
      workspace: {
        id: "workspace-1",
        path: "/workspace",
      } as Any,
      verboseSteps: false,
    });

    expect(shared.filteredEvents.map((event) => event.id)).toContain("assistant-preview");
    expect(shared.outputSummary?.primaryOutputPath).toBe("artifacts/hyperframes-demo.mp4");
    expect(shared.files.map((file) => file.path)).toContain("artifacts/hyperframes-demo.mp4");
  });

  it("bounds live projection while retaining required anchors", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: taskSurfaceFailureStormEvents,
      task: taskSurfaceFailureStormTask,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
      liveWindowSize: 160,
    });

    const ids = new Set(shared.normalizedEvents.map((event) => event.id));
    expect(shared.projectionMode).toBe("live");
    expect(shared.rawEventCount).toBeGreaterThan(600);
    expect(shared.normalizedEvents.length).toBeLessThanOrEqual(167);
    expect(ids.has("user-1")).toBe(true);
    expect(ids.has("assistant-2")).toBe(true);
    expect(ids.has("artifact-1")).toBe(true);
    expect(ids.has("terminal-1")).toBe(true);
  });

  it("keeps the new-run boundary when the follow-up outgrows the live window", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("old-plan", 1, "plan_created", {
          plan: { steps: [{ id: "old", description: "Read dinner notes", status: "failed" }] },
        }),
        makeEvent("follow-up", 2, "task_resumed", { newRunStarted: true }),
        makeEvent("user", 3, "user_message", { message: "Finish the dinner plan" }),
        ...Array.from({ length: 200 }, (_, index) =>
          makeEvent(`progress-${index}`, index + 4, "progress_update", { message: "Working" }),
        ),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
      liveWindowSize: 20,
    });
    expect(shared.planSteps).toEqual([]);
    expect(shared.taskStatusStrip.primaryLabel).toBe("Working");
  });

  it("retains every conversation message outside the bounded live window", () => {
    const rawEvents = [
      makeEvent("user-early", 1, "user_message", { message: "First request" }),
      ...Array.from({ length: 24 }, (_, index) =>
        makeEvent(`tool-early-${index}`, index + 2, "tool_call", { tool: "read_file" }),
      ),
      makeEvent("assistant-early", 30, "assistant_message", {
        message: "First answer",
      }),
      ...Array.from({ length: 24 }, (_, index) =>
        makeEvent(`tool-late-${index}`, index + 31, "tool_result", { tool: "read_file" }),
      ),
      makeEvent("user-late", 60, "user_message", { message: "Follow-up" }),
      makeEvent("assistant-late", 61, "assistant_message", { message: "Second answer" }),
    ];

    const shared = deriveSharedTaskEventUiState({
      rawEvents,
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
      liveWindowSize: 10,
    });

    const ids = new Set(shared.normalizedEvents.map((event) => event.id));
    expect(
      ["user-early", "assistant-early", "user-late", "assistant-late"].every((id) => ids.has(id)),
    ).toBe(true);
  });

  it("coalesces identical provider failures in live projection", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("user-1", 100, "user_message", { message: "search" }),
        makeEvent("error-1", 1_000, "error", {
          provider: "search",
          code: "FETCH_FAILED",
          message: "fetch failed: network timeout",
        }),
        makeEvent("error-2", 5_000, "error", {
          provider: "search",
          code: "FETCH_FAILED",
          message: "fetch failed: network timeout",
        }),
        makeEvent("error-3", 13_000, "error", {
          provider: "search",
          code: "FETCH_FAILED",
          message: "fetch failed: network timeout",
        }),
      ],
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
    });

    expect(shared.filteredEvents.map((event) => event.id)).toEqual([
      "user-1",
      "error-1",
      "error-3",
    ]);
  });

  it("does not force internal assistant recovery text into the live feed", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent("user-1", 100, "user_message", { message: "fetch" }),
        makeEvent("assistant-internal", 200, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: true,
          message: "200",
        }),
        makeEvent("assistant-visible", 300, "timeline_step_updated", {
          legacyType: "assistant_message",
          internal: false,
          message: "The fetch was blocked by policy, so no status was available.",
        }),
        makeEvent("failure", 400, "timeline_step_finished", {
          legacyType: "step_failed",
          message: "Network access is disabled.",
        }),
      ],
      task: { id: "task-1", status: "failed" } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
    });

    expect(shared.filteredEvents.map((event) => event.id)).toEqual([
      "user-1",
      "assistant-visible",
      "failure",
    ]);
  });

  it("deduplicates matching visible failed-step and timeline error events", () => {
    const reason =
      "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 5 reached without successful file/canvas mutation.";
    const shared = deriveSharedTaskEventUiState({
      rawEvents: [
        makeEvent(
          "step-failed",
          1_000,
          "timeline_step_finished",
          {
            legacyType: "step_failed",
            message: reason,
            reason,
            step: { id: "step-1", description: "Applying fixes", error: reason },
          },
          { status: "failed", stepId: "step-1" },
        ),
        makeEvent("hidden-progress", 1_001, "timeline_step_updated", {
          legacyType: "progress_update",
          message: "Internal progress",
        }),
        makeEvent("matching-error", 1_002, "timeline_error", { message: reason }),
      ],
      task: { id: "task-1", status: "failed" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.filteredEvents.map((event) => event.id)).toEqual(["step-failed"]);
  });

  it("limits command output sessions when more sessions are running than the UI budget", () => {
    const shared = deriveSharedTaskEventUiState({
      rawEvents: Array.from({ length: 220 }, (_, index) =>
        makeEvent(`command-${index}`, 1_000 + index, "command_output", {
          type: "start",
          command: `node script-${index}.js`,
          output: `$ node script-${index}.js\n`,
        }),
      ),
      task: { id: "task-1", status: "executing" } as Any,
      workspace: null,
      verboseSteps: false,
    });

    expect(shared.commandOutputSessions).toHaveLength(200);
    expect(shared.commandOutputSessions.every((session) => session.isRunning)).toBe(true);
    expect(shared.commandOutputSessions[0].command).toBe("node script-20.js");
  });

  it("retains early plan and impact state outside the bounded live transcript", () => {
    const rawEvents = [
      makeEvent("plan", 1, "plan_created", {
        revision: 1,
        plan: {
          steps: [
            { id: "research", description: "Research", status: "in_progress" },
            { id: "write", description: "Write", status: "pending" },
          ],
        },
      }),
      makeEvent("impact", 2, "task_impact_updated", {
        replaceProvenance: "task_mutation_ledger",
        metrics: [
          {
            id: "task-1:mutation:files_changed",
            kind: "files_changed",
            value: 3,
            provenance: "task_mutation_ledger",
            sourceEventIds: ["file-1"],
            revision: 1,
            updatedAt: 2,
          },
        ],
      }),
      ...Array.from({ length: 200 }, (_, index) =>
        makeEvent(`tool-${index}`, index + 3, "tool_call", { tool: "read_file" }),
      ),
    ];
    const shared = deriveSharedTaskEventUiState({
      rawEvents,
      task: { id: "task-1", status: "executing", updatedAt: 203 } as Any,
      workspace: null,
      verboseSteps: false,
      projectionMode: "live",
      liveWindowSize: 20,
    });

    expect(shared.normalizedEvents).toHaveLength(20);
    expect(shared.planSteps.map((step) => step.id)).toEqual(["research", "write"]);
    expect(shared.taskStatusStrip.primaryLabel).toBe("Step 1 / 2");
    expect(shared.outcomeMetrics).toEqual([
      expect.objectContaining({ kind: "files_changed", value: 3 }),
    ]);
  });
});
