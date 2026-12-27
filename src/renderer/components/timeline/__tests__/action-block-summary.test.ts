import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { TaskEvent } from "../../../../shared/types";
import { ActionBlock } from "../ActionBlock";
import { buildActionBlockSummary } from "../ActionBlockSummary";

function toolEvent(id: string, tool: string, timestamp: number): TaskEvent {
  return {
    id,
    taskId: "task-1",
    timestamp,
    type: "tool_call",
    payload: { tool },
    schemaVersion: 2,
  } as TaskEvent;
}

function toolOutcomeEvent(
  id: string,
  type: "tool_result" | "tool_error",
  tool: string,
  timestamp: number,
  result: Record<string, unknown> = { success: true },
): TaskEvent {
  return event(id, type, timestamp, {
    tool,
    ...(type === "tool_result" ? { result } : { error: "blocked by policy" }),
  });
}

function event(
  id: string,
  type: string,
  timestamp: number,
  payload: Record<string, unknown> = {},
): TaskEvent {
  return {
    id,
    taskId: "task-1",
    timestamp,
    type,
    payload,
    schemaVersion: 2,
  } as TaskEvent;
}

describe("buildActionBlockSummary", () => {
  it("counts one file for two edits and their duplicate internal/executor receipts", () => {
    const events: TaskEvent[] = [];
    for (const [index, callId] of ["edit-posters", "edit-total"].entries()) {
      events.push(
        event(`${callId}-call`, "tool_call", 1000 + index * 10, {
          tool: "edit_file",
          toolUseId: callId,
          input: { file_path: "budget.csv" },
        }),
        toolOutcomeEvent(`${callId}-internal`, "tool_result", "edit_file", 1001 + index * 10, {
          file_path: "budget.csv",
          replacements: 1,
        }),
        event(`${callId}-result`, "tool_result", 1002 + index * 10, {
          tool: "edit_file",
          toolUseId: callId,
          result: { success: true, file_path: "budget.csv" },
        }),
      );
    }
    expect(buildActionBlockSummary(events).summary).toBe("Edited 1 file");
    expect(buildActionBlockSummary(events).toolCallCount).toBe(2);
  });

  it("uses correlated call paths when results omit them and excludes failed edits", () => {
    const events = [
      event("call-a", "tool_call", 1000, {
        tool: "edit_file",
        toolUseId: "a",
        input: { path: "a.csv" },
      }),
      event("done-a", "tool_result", 1001, {
        tool: "edit_file",
        toolUseId: "a",
        result: { success: true },
      }),
      event("call-b", "tool_call", 1002, {
        tool: "edit_file",
        toolUseId: "b",
        input: { path: "b.csv" },
      }),
      event("fail-b", "tool_error", 1003, {
        tool: "edit_file",
        toolUseId: "b",
        error: "denied",
      }),
    ];
    expect(buildActionBlockSummary(events).summary).toBe("Edited 1 file");
    expect(buildActionBlockSummary(events, undefined, { isActive: true }).summary).toBe(
      "Editing files…",
    );
  });

  it("uses the icon of the first phrase kind for file reads with command activity", () => {
    const summary = buildActionBlockSummary([
      toolEvent("read", "read_file", 1000),
      toolEvent("command-1", "run_command", 1100),
      toolEvent("command-2", "run_command", 1200),
    ]);

    expect(summary.iconKind).toBe("read");
    expect(summary.summary).toBe("Explored 1 file, ran 2 commands");
    expect(summary.activityPhrase).toBe("Read files, ran commands");
  });

  it("builds a count-free activity phrase in a fixed kind order", () => {
    const summary = buildActionBlockSummary([
      toolEvent("search", "web_search", 900),
      toolEvent("command", "run_command", 1000),
      toolEvent("grep", "grep", 1100),
      toolEvent("edit", "edit_file", 1200),
    ]);

    expect(summary.activityPhrase).toBe(
      "Edited a file, read files, ran a command, searched the web",
    );
  });

  it("says a page fetch fetched a page instead of searching the web", () => {
    expect(buildActionBlockSummary([toolEvent("fetch", "web_fetch", 900)]).activityPhrase).toBe(
      "Fetched a page",
    );
    // http_request is API traffic (a webhook POST is not a page read).
    expect(buildActionBlockSummary([toolEvent("post", "http_request", 900)]).activityPhrase).toBe(
      "Made a web request",
    );
    expect(
      buildActionBlockSummary([
        toolEvent("search", "web_search", 900),
        toolEvent("fetch-1", "web_fetch", 1000),
        toolEvent("fetch-2", "web_fetch", 1100),
        toolEvent("post", "http_request", 1200),
      ]).activityPhrase,
    ).toBe("Searched the web, fetched pages, made a web request");
  });

  it("counts a finished step's tool calls that precede its step markers", () => {
    // Summary-mode blocks can hold only the plan-step markers, which are logged after the
    // step's tool calls; the hidden internal step report must not cut those calls off.
    const allEvents = [
      event("commentary", "assistant_message", 1000, {
        message: "Listing the folder next.",
        phase: "commentary",
      }),
      toolEvent("list", "list_directory", 1010),
      toolEvent("info", "get_file_info", 1020),
      event("report", "assistant_message", 1100, {
        message: "Step 2 done.",
        internal: true,
      }),
      event("step-done", "step_completed", 1200, { step: { id: "2" } }),
      event("step-next", "step_started", 1210, { step: { id: "3" } }),
      event("next-message", "assistant_message", 2000, {
        message: "Counting lines now.",
      }),
    ];
    const blockEvents = allEvents.filter((entry) => entry.id.startsWith("step-"));

    const summary = buildActionBlockSummary(blockEvents, allEvents, {
      isActive: false,
    });

    expect(summary.toolCallCount).toBe(2);
    expect(summary.activityPhrase).toBe("Read files");
  });

  it("falls back to Worked when a block has no classified activity", () => {
    const summary = buildActionBlockSummary([
      event("step", "step_started", 1000, { step: { description: "Plan" } }),
    ]);

    expect(summary.activityPhrase).toBe("Worked");
  });

  it("ends the original work at completion instead of including idle time before a follow-up", () => {
    const allEvents = [
      event("commentary", "assistant_message", 1000, { phase: "commentary" }),
      toolEvent("read", "read_file", 1010),
      event("step-done", "step_completed", 1500),
      event("final", "assistant_message", 1550, { message: "Done." }),
      // Stage transitions can be stamped a few ms after the completion they surround.
      event("deliver", "step_started", 1603),
      event("complete", "timeline_step_finished", 1600, {
        legacyType: "task_completed",
      }),
      event("impact", "task_impact_updated", 1700),
      event("route", "log", 600_000),
      event("resume", "task_resumed", 600_010, { newRunStarted: true }),
      event("user", "user_message", 600_020),
      toolEvent("follow-up-read", "read_file", 600_100),
      event("follow-up-usage", "llm_usage", 600_110, {
        delta: { outputTokens: 20 },
      }),
    ];
    const summary = buildActionBlockSummary([allEvents[2], allEvents[4]], allEvents);
    expect(summary.durationMs).toBe(590);
    expect(summary.toolCallCount).toBe(1);
    expect(summary.outputTokens).toBe(0);
  });

  it("keeps post-completion stage markers short when a later follow-up appears", () => {
    const stage = event("deliver", "step_started", 1603);
    const complete = event("complete", "task_completed", 1600);
    const allEvents = [
      complete,
      stage,
      event("deliver-done", "step_completed", 1607),
      event("impact", "task_impact_updated", 1700),
      event("route", "log", 600_000),
      event("user", "user_message", 600_020),
    ];
    expect(buildActionBlockSummary([stage], allEvents).durationMs).toBe(0);
    expect(buildActionBlockSummary([stage, allEvents[2]], allEvents).durationMs).toBe(4);
  });

  it("uses terminal boundaries when filtered blocks end before the completion event", () => {
    for (const terminal of [
      event("complete", "follow_up_completed", 1600),
      event("cancelled", "task_cancelled", 1600),
      event("quota-failure", "timeline_error", 1600, {
        terminal_failure_fingerprint: "ChatGPT usage limit|unknown|",
      }),
      event("failed", "timeline_step_updated", 1600, {
        legacyType: "task_status",
        status: "failed",
      }),
    ]) {
      const step = event("step", "step_started", 1100);
      const allEvents = [
        event("user", "user_message", 1000),
        step,
        toolEvent("read", "read_file", 1200),
        terminal,
        event("route", "log", 600_000),
        event("next-user", "user_message", 600_020),
      ];
      expect(buildActionBlockSummary([step], allEvents).durationMs).toBe(100);
    }
  });

  it("does not truncate a parent's work at a child task's completion", () => {
    const step = event("step", "step_started", 1100);
    const allEvents = [
      event("user", "user_message", 1000),
      step,
      { ...event("child", "task_completed", 1200), taskId: "child" },
      toolEvent("read", "read_file", 1400),
      event("answer", "assistant_message", 1500),
    ];
    expect(buildActionBlockSummary([step], allEvents)).toMatchObject({
      durationMs: 300,
      toolCallCount: 1,
    });
  });

  it("summarizes recorded calls of retired memory tools with the generic tool label", () => {
    // Old task history keeps tool names that are no longer registered (RETIRED_MEMORY_TOOL_NAMES).
    for (const tool of ["search_memories", "context_grep", "supermemory_remember"]) {
      const summary = buildActionBlockSummary([
        toolEvent(`${tool}-call`, tool, 1000),
        toolOutcomeEvent(`${tool}-result`, "tool_result", tool, 1100),
      ]);
      expect(summary.toolCallCount).toBe(1);
      expect(summary.summary).toContain(tool.replace(/_/g, " "));
    }
  });

  it("uses a search icon for mixed file exploration and code searches", () => {
    const summary = buildActionBlockSummary([
      toolEvent("read-1", "read_file", 1000),
      toolEvent("read-2", "list_directory", 1100),
      toolEvent("search", "grep", 1200),
    ]);

    expect(summary.iconKind).toBe("search");
    expect(summary.summary).toBe("Explored 2 files, 1 search");
  });

  it("uses write wording and icon for created and edited files", () => {
    const summary = buildActionBlockSummary([
      toolEvent("create", "write_file", 1000),
      toolEvent("edit-1", "edit_file", 1100),
      toolEvent("edit-2", "edit_file", 1200),
    ]);

    expect(summary.iconKind).toBe("write");
    expect(summary.summary).toBe("Created 1 file, edited 2 files");
    expect(summary.activityPhrase).toBe("Created and edited files");
  });

  it("says a new file was created, not edited, in the activity phrase", () => {
    expect(buildActionBlockSummary([toolEvent("create", "write_file", 1000)]).activityPhrase).toBe(
      "Created a file",
    );
    expect(
      buildActionBlockSummary([
        toolEvent("create-1", "write_file", 1000),
        toolEvent("create-2", "write_file", 1100),
      ]).activityPhrase,
    ).toBe("Created files");
  });

  it("uses approval icon before command activity", () => {
    const summary = buildActionBlockSummary([
      event("approval-1", "approval_granted", 1000),
      event("approval-2", "approval_granted", 1100),
      toolEvent("command-1", "run_command", 1200),
      toolEvent("command-2", "run_command", 1300),
    ]);

    expect(summary.iconKind).toBe("approval");
    expect(summary.summary).toBe("Approved 2 requests, ran 2 commands");
  });

  it("describes the approved action instead of approval bookkeeping in compact mode", () => {
    const summary = buildActionBlockSummary(
      [
        event("approval-1", "approval_granted", 1000),
        toolEvent("command-1", "run_command", 1100),
        toolEvent("command-2", "run_command", 1200),
      ],
      undefined,
      { showApprovalNarration: false },
    );

    expect(summary.iconKind).toBe("command");
    expect(summary.summary).toBe("Ran 2 commands");
  });

  it("uses a connector action label instead of a generic action count", () => {
    const summary = buildActionBlockSummary([
      toolEvent("send", "gmail_send_email", 1000),
      toolOutcomeEvent("sent", "tool_result", "gmail_send_email", 1100),
    ]);

    expect(summary.summary).toBe("Sent email");
  });

  it("uses generation icon for plain generate steps", () => {
    const summary = buildActionBlockSummary([
      event("step-1", "timeline_step_started", 1000, {
        step: { description: "generate" },
      }),
    ]);

    expect(summary.iconKind).toBe("generate");
    expect(summary.summary).toBe("1 step");
  });

  it("counts browser tools as web activity", () => {
    const summary = buildActionBlockSummary([
      toolEvent("browser-1", "browser_navigate", 1000),
      toolEvent("browser-2", "browser_screenshot", 1100),
    ]);

    expect(summary.iconKind).toBe("web");
    expect(summary.summary).toBe("2 web lookups");
  });

  it("does not report blocked tool calls as completed work", () => {
    const summary = buildActionBlockSummary([
      toolEvent("write-call", "write_file", 1000),
      toolOutcomeEvent("write-error", "tool_error", "write_file", 1100),
      toolEvent("web-call", "web_fetch", 1200),
      toolOutcomeEvent("web-error", "tool_error", "web_fetch", 1300),
    ]);

    expect(summary.summary).toBe("2 actions");
    expect(summary.summary).not.toContain("Created");
    expect(summary.summary).not.toContain("web lookup");
    expect(summary.toolCallCount).toBe(2);
  });

  it("counts only successful outcomes when a tool is both retried and blocked", () => {
    const summary = buildActionBlockSummary([
      toolEvent("write-call-1", "write_file", 1000),
      toolOutcomeEvent("write-result-1", "tool_result", "write_file", 1100),
      toolEvent("write-call-2", "write_file", 1200),
      toolOutcomeEvent("write-error-2", "tool_error", "write_file", 1300),
    ]);

    expect(summary.summary).toBe("Created 1 file");
    expect(summary.toolCallCount).toBe(2);
  });

  it("counts one shell execution when the executor also emits a command-detail receipt", () => {
    const command = "pwd && printf '%s\\n' 'SHELL_SMOKE_OK'";
    const summary = buildActionBlockSummary([
      event("call", "tool_call", 1000, {
        tool: "run_command",
        toolUseId: "call-1",
        input: { command },
      }),
      event("detail", "tool_call", 1001, { tool: "run_command", command }),
      event("result", "tool_result", 1002, {
        tool: "run_command",
        toolUseId: "call-1",
        result: { success: true, stdout: "/tmp\\nSHELL_SMOKE_OK\\n" },
      }),
      event("duplicate-result", "tool_result", 1003, {
        tool: "run_command",
        success: true,
      }),
    ]);

    expect(summary.summary).toBe("Ran 1 command");
    expect(summary.toolCallCount).toBe(1);
  });

  it("deduplicates the persisted timeline-v2 shell call and command detail", () => {
    const command = "pwd && printf '%s\\n' 'SHELL_SMOKE_OK'";
    const timelineEvent = (
      id: string,
      payload: Record<string, unknown>,
      timestamp: number,
      status?: TaskEvent["status"],
    ): TaskEvent =>
      ({
        ...event(id, "timeline_step_updated", timestamp, payload),
        ...(status ? { status } : {}),
      }) as TaskEvent;

    const summary = buildActionBlockSummary([
      timelineEvent(
        "call",
        {
          tool: "run_command",
          input: { command },
          toolUseId: "call-1",
          legacyType: "tool_call",
        },
        1000,
      ),
      timelineEvent("detail", { tool: "run_command", command, legacyType: "tool_call" }, 1001),
      timelineEvent(
        "result",
        {
          tool: "run_command",
          toolUseId: "call-1",
          result: { success: true, stdout: "/tmp\\nSHELL_SMOKE_OK\\n" },
          legacyType: "tool_result",
        },
        1002,
      ),
      timelineEvent(
        "duplicate-result",
        { tool: "run_command", success: true, legacyType: "tool_result" },
        1003,
      ),
    ]);

    expect(summary.summary).toBe("Ran 1 command");
    expect(summary.toolCallCount).toBe(1);
  });

  it("keeps repeated legacy shell commands distinct when no call ids exist", () => {
    const command = "printf '%s\\n' SAME";
    const summary = buildActionBlockSummary([
      event("call-1", "tool_call", 1000, { tool: "run_command", command }),
      event("call-2", "tool_call", 1001, { tool: "run_command", command }),
    ]);

    expect(summary.summary).toBe("Ran 2 commands");
    expect(summary.toolCallCount).toBe(2);
  });

  it("treats timeline-v2 tool_error events as outcomes", () => {
    const summary = buildActionBlockSummary([
      toolEvent("write-call", "write_file", 1000),
      {
        ...event("write-error", "timeline_error", 1100, {
          tool: "write_file",
          error: "Path is outside workspace boundary",
          legacyType: "tool_error",
        }),
        legacyType: "tool_error",
        status: "failed",
      } as TaskEvent,
    ]);

    expect(summary.summary).toBe("1 action");
    expect(summary.summary).not.toContain("Created");
    expect(summary.toolCallCount).toBe(1);
  });

  it("renders generation blocks with a sparkles glyph instead of the generic work circle", () => {
    const html = renderToStaticMarkup(
      createElement(ActionBlock, {
        blockId: "generate-block",
        summary: "1 step",
        iconKind: "generate",
        stepCount: 1,
        toolCallCount: 0,
        durationMs: 0,
        outputTokens: 0,
        isActive: false,
        expanded: false,
        onToggle: () => {},
        children: createElement("span", null, "generate"),
      }),
    );

    expect(html).toContain("lucide-sparkles");
    expect(html).not.toContain("lucide-circle-dot");
  });

  it("renders generic work blocks with their own glyph instead of circle-dot", () => {
    const html = renderToStaticMarkup(
      createElement(ActionBlock, {
        blockId: "work-block",
        summary: "Working...",
        iconKind: "work",
        stepCount: 1,
        toolCallCount: 0,
        durationMs: 0,
        outputTokens: 0,
        isActive: true,
        expanded: true,
        onToggle: () => {},
        children: createElement("span", null, "Working..."),
      }),
    );

    expect(html).toContain("lucide-lightbulb");
    expect(html).not.toContain("lucide-circle-dot");
  });

  it("uses human-scale units for long durations and omits zero-duration metadata", () => {
    const longDurationHtml = renderToStaticMarkup(
      createElement(ActionBlock, {
        blockId: "long-duration-block",
        summary: "Activity complete",
        iconKind: "work",
        stepCount: 1,
        toolCallCount: 0,
        durationMs: 18 * 24 * 60 * 60 * 1000 + 19 * 60 * 60 * 1000,
        outputTokens: 0,
        isActive: false,
        expanded: false,
        onToggle: () => {},
        children: createElement("span", null, "Activity complete"),
      }),
    );
    expect(longDurationHtml).toContain("18d 19h");
    expect(longDurationHtml).not.toContain("27080m");

    const zeroDurationHtml = renderToStaticMarkup(
      createElement(ActionBlock, {
        blockId: "zero-duration-block",
        summary: "Activity complete",
        iconKind: "work",
        stepCount: 1,
        toolCallCount: 0,
        durationMs: 0,
        outputTokens: 0,
        isActive: false,
        expanded: false,
        onToggle: () => {},
        children: createElement("span", null, "Activity complete"),
      }),
    );
    expect(zeroDurationHtml).not.toContain("action-block-meta");
  });
});

describe("buildActionBlockSummary es-ES", () => {
  const L = "es-ES" as const;

  it("builds the count-free activity phrase in the same kind order", () => {
    const events = [
      toolEvent("search", "web_search", 900),
      toolEvent("command", "run_command", 1000),
      toolEvent("grep", "grep", 1100),
      toolEvent("edit", "edit_file", 1200),
    ];
    const en = buildActionBlockSummary(events);
    const es = buildActionBlockSummary(events, undefined, { language: L });
    expect(en.activityPhrase).toBe("Edited a file, read files, ran a command, searched the web");
    expect(es.activityPhrase).toBe(
      "Editó un archivo, leyó archivos, ejecutó un comando, buscó en la web",
    );
    expect(es.iconKind).toBe(en.iconKind);
  });

  it("localizes counted summaries with singular agreement", () => {
    const events = [
      toolEvent("read", "read_file", 1000),
      toolEvent("command-1", "run_command", 1100),
      toolEvent("command-2", "run_command", 1200),
    ];
    const en = buildActionBlockSummary(events);
    const es = buildActionBlockSummary(events, undefined, { language: L });
    expect(en.summary).toBe("Explored 1 file, ran 2 commands");
    expect(es.summary).toBe("Explorado 1 archivo, ejecutados 2 comandos");
    expect(es.activityPhrase).toBe("Leyó archivos, ejecutó comandos");

    const one = buildActionBlockSummary([toolEvent("read", "read_file", 1000)], undefined, {
      language: L,
    });
    expect(one.summary).toBe("Explorado 1 archivo");
  });

  it("localizes in-progress phrasing and the Worked fallback", () => {
    const active = buildActionBlockSummary(
      [toolEvent("read", "read_file", 1000), toolEvent("grep", "grep", 1100)],
      undefined,
      { isActive: true, language: L },
    );
    expect(active.summary).toBe("Explorando archivos y buscando en el código…");

    const fallback = buildActionBlockSummary(
      [event("step", "step_started", 1000, { step: { description: "Plan" } })],
      undefined,
      { language: L },
    );
    expect(fallback.activityPhrase).toBe("Trabajó");

    const fetch = buildActionBlockSummary([toolEvent("fetch", "web_fetch", 900)], undefined, {
      language: L,
    });
    expect(fetch.activityPhrase).toBe("Obtuvo una página");
  });

  it("defaults to English, byte-identical with an explicit en", () => {
    const events = [toolEvent("read", "read_file", 1000), toolEvent("cmd", "run_command", 1100)];
    expect(buildActionBlockSummary(events)).toEqual(
      buildActionBlockSummary(events, undefined, { language: "en" }),
    );
  });
});
