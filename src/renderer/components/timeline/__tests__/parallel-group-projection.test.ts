import { describe, expect, it } from "vitest";

import type { TaskEvent } from "../../../../shared/types";
import {
  buildParallelGroupProjection,
  getEventGroupId,
  isToolsParallelGroupId,
} from "../parallel-group-projection";

function makeEvent(
  type: TaskEvent["type"],
  id: string,
  payload: Record<string, unknown>,
  overrides: Partial<TaskEvent> = {},
): TaskEvent {
  return {
    id,
    taskId: "task-1",
    timestamp: 1000 + Number(id.replace(/\D+/g, "") || 0),
    schemaVersion: 2,
    type,
    payload,
    ...overrides,
  };
}

describe("parallel-group-projection", () => {
  it("detects tool parallel group identifiers", () => {
    expect(isToolsParallelGroupId("tools:step:build:1")).toBe(true);
    expect(isToolsParallelGroupId(" stage:build ")).toBe(false);
    expect(isToolsParallelGroupId(null)).toBe(false);
  });

  it("extracts group id from event fields", () => {
    const event = makeEvent(
      "timeline_group_started",
      "evt-1",
      { groupId: "tools:step:build:1" },
      { groupId: "tools:step:build:1" },
    );
    expect(getEventGroupId(event)).toBe("tools:step:build:1");
  });

  it("builds stable lane ordering and suppression sets for tool groups", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (2)",
      }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "web_search",
        toolUseId: "use-2",
        toolCallIndex: 2,
      }),
      makeEvent("tool_call", "evt-3", {
        groupId,
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
      }),
      makeEvent("timeline_step_started", "evt-4", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "in_progress",
      }),
      makeEvent("tool_result", "evt-5", {
        groupId,
        tool: "web_search",
        toolUseId: "use-2",
        toolCallIndex: 2,
        result: { success: true },
      }),
      makeEvent("timeline_step_finished", "evt-6", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "completed",
      }),
      makeEvent("tool_result", "evt-7", {
        groupId,
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: { success: true },
      }),
      makeEvent("timeline_group_finished", "evt-8", {
        groupId,
        groupLabel: "Tool batch",
        status: "completed",
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group).toBeDefined();
    expect(group?.groupId).toBe(groupId);
    expect(group?.status).toBe("completed");
    expect(group?.lanes.map((lane) => lane.toolUseId)).toEqual(["use-1", "use-2"]);
    expect(group?.lanes.map((lane) => lane.toolCallIndex)).toEqual([1, 2]);
    expect(group?.lanes.map((lane) => lane.title)).toEqual(["Fetched page", "Search complete"]);

    expect(projection.suppressedEventIds.has("evt-1")).toBe(false);
    expect(projection.suppressedEventIds.has("evt-2")).toBe(true);
    expect(projection.suppressedEventIds.has("evt-5")).toBe(true);
    expect(projection.suppressedEventIds.has("evt-8")).toBe(true);
  });

  it("preserves cancellation status for a tool batch that is stopped while running", () => {
    const groupId = "tools:step:build:cancelled";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("timeline_step_started", "evt-2", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running run_command" },
        status: "in_progress",
      }),
      makeEvent(
        "timeline_step_finished",
        "evt-3",
        {
          groupId,
          step: { id: "tool_lane:step:use-1", description: "run_command" },
          status: "cancelled",
          message: "Task was cancelled",
        },
        { status: "cancelled" },
      ),
      makeEvent(
        "timeline_group_finished",
        "evt-4",
        {
          groupId,
          groupLabel: "Run command",
          status: "cancelled",
        },
        { status: "cancelled" },
      ),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.status).toBe("cancelled");
    expect(group?.lanes[0]?.status).toBe("cancelled");
  });

  it("suppresses orphaned tool results that match a lane by toolUseId", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "http_request",
        toolUseId: "use-1",
        toolCallIndex: 1,
        input: { url: "https://api.github.com/repos/org/repo/releases" },
      }),
      makeEvent("timeline_group_finished", "evt-3", {
        groupId,
        groupLabel: "Tool batch (1)",
        status: "completed",
      }),
      makeEvent("tool_result", "evt-4", {
        tool: "http_request",
        toolUseId: "use-1",
        result: {
          success: true,
          url: "https://api.github.com/repos/org/repo/releases",
        },
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toContain("api.github.com/repos/org/repo/releases");
    expect(projection.suppressedEventIds.has("evt-4")).toBe(true);
  });

  it("applies an ungrouped error to every group sharing the call ID", () => {
    const calls = ["shared", "other", "shared"].map((toolUseId, i) =>
      makeEvent("tool_call", `evt-${i}`, {
        groupId: `tools:step:build:${i}`,
        tool: "read_file",
        toolUseId,
      }),
    );
    const projection = buildParallelGroupProjection([
      ...calls,
      makeEvent("tool_error", "evt-4", { toolUseId: "shared", error: "Missing file" }),
    ]);
    expect(projection.suppressedEventIds.has("evt-4")).toBe(true);
    expect(
      calls.map(({ id }) => projection.groupsByAnchorEventId.get(id)?.lanes[0]?.status),
    ).toEqual(["failed", "in_progress", "failed"]);
  });

  it("suppresses orphaned tool calls that match a lane by toolUseId", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("timeline_step_started", "evt-2", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running http_request" },
        status: "in_progress",
      }),
      makeEvent("tool_call", "evt-3", {
        tool: "http_request",
        toolUseId: "use-1",
        input: { url: "https://api.github.com/repos/foo/bar/contents/src/electron" },
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toContain("api.github.com/repos/foo/bar/contents/src/electron");
    expect(projection.suppressedEventIds.has("evt-3")).toBe(true);
  });

  it("keeps a specific search_files title when completion is generic", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "search_files",
        toolUseId: "use-1",
        toolCallIndex: 1,
        input: { query: "SessionRuntime" },
      }),
      makeEvent("tool_result", "evt-3", {
        groupId,
        tool: "search_files",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: {
          matches: [{ path: "src/electron/agent/runtime/SessionRuntime.ts" }],
          totalFound: 1,
        },
      }),
      makeEvent("timeline_step_finished", "evt-4", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running search_files" },
        status: "completed",
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toBe("Search files: SessionRuntime");
  });

  it("shows the files read for read_files results", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("tool_result", "evt-2", {
        groupId,
        tool: "read_files",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: {
          files: [
            { path: "src/electron/agent/runtime/SessionRuntime.ts", content: "..." },
            { path: "src/electron/agent/runtime/ToolScheduler.ts", content: "..." },
          ],
        },
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toBe("Read files: SessionRuntime.ts, ToolScheduler.ts");
  });

  it("shows skill names for grouped SKILL.md reads", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "read_file",
        toolUseId: "use-1",
        toolCallIndex: 1,
        input: { path: "/Users/test/.codex/skills/test/SKILL.md" },
      }),
      makeEvent("tool_result", "evt-3", {
        groupId,
        tool: "read_file",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: {
          success: true,
          path: "/Users/test/.codex/skills/test/SKILL.md",
          content: "# Test",
        },
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toBe("Read Test skill");
  });

  it("uses embedded timeline tool payloads for lane titles", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (1)",
      }),
      makeEvent("timeline_step_updated", "evt-2", {
        groupId,
        legacyType: "tool_call",
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
        input: { url: "https://ccunpacked.dev/" },
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "in_progress",
      }),
      makeEvent("timeline_step_finished", "evt-3", {
        groupId,
        legacyType: "tool_result",
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: { success: true, url: "https://ccunpacked.dev/", title: "CCUnpacked" },
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "completed",
      }),
    ];

    const projection = buildParallelGroupProjection(events);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toBe("Fetched CCUnpacked");
  });

  it("shows a wait for a running sub-agent as still running, not as failed", () => {
    const groupId = "tools:step:build:1";
    const lane = { groupId, toolUseId: "use-1", toolCallIndex: 1, tool: "wait_for_agent" };
    const step = { id: "tool_lane:step:use-1", description: "wait_for_agent" };
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", { groupId, groupLabel: "Tool batch (1)" }),
      makeEvent("tool_call", "evt-2", { ...lane, input: { task_id: "child-1" } }),
      makeEvent("tool_result", "evt-3", {
        ...lane,
        result: { success: false, status: "running", pending: true, task_id: "child-1" },
      }),
      makeEvent(
        "timeline_step_finished",
        "evt-4",
        { groupId, legacyType: "step_completed", message: "Sub-agent still running", step },
        { status: "completed" },
      ),
    ];

    const group = buildParallelGroupProjection(events).groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes).toMatchObject([{ title: "Sub-agent still running", status: "completed" }]);
  });
});

describe("parallel-group-projection es-ES", () => {
  const L = "es-ES" as const;

  function batchEvents(): TaskEvent[] {
    const groupId = "tools:step:build:1";
    return [
      makeEvent("timeline_group_started", "evt-1", {
        groupId,
        groupLabel: "Tool batch (2)",
      }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "web_search",
        toolUseId: "use-2",
        toolCallIndex: 2,
      }),
      makeEvent("tool_call", "evt-3", {
        groupId,
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
      }),
      makeEvent("timeline_step_started", "evt-4", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "in_progress",
      }),
      makeEvent("tool_result", "evt-5", {
        groupId,
        tool: "web_search",
        toolUseId: "use-2",
        toolCallIndex: 2,
        result: { success: true },
      }),
      makeEvent("timeline_step_finished", "evt-6", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running web_fetch" },
        status: "completed",
      }),
      makeEvent("tool_result", "evt-7", {
        groupId,
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: { success: true },
      }),
      makeEvent("timeline_group_finished", "evt-8", {
        groupId,
        groupLabel: "Tool batch",
        status: "completed",
      }),
    ];
  }

  it("localizes lane titles and keeps grouping, ordering and statuses identical", () => {
    const en = buildParallelGroupProjection(batchEvents(), "en");
    const es = buildParallelGroupProjection(batchEvents(), L);
    const enGroup = en.groupsByAnchorEventId.get("evt-1");
    const esGroup = es.groupsByAnchorEventId.get("evt-1");
    expect(enGroup?.lanes.map((lane) => lane.title)).toEqual(["Fetched page", "Search complete"]);
    expect(esGroup?.lanes.map((lane) => lane.title)).toEqual([
      "Página obtenida",
      "Búsqueda completada",
    ]);
    // Same structure in both languages: only the generated words change.
    expect(esGroup?.lanes.map((lane) => lane.toolUseId)).toEqual(
      enGroup?.lanes.map((lane) => lane.toolUseId),
    );
    expect(esGroup?.lanes.map((lane) => lane.status)).toEqual(
      enGroup?.lanes.map((lane) => lane.status),
    );
    expect(esGroup?.status).toBe(enGroup?.status);
    expect([...es.suppressedEventIds].sort()).toEqual([...en.suppressedEventIds].sort());
  });

  it("keeps a specific title over a generic completion in es-ES", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", { groupId, groupLabel: "Tool batch (1)" }),
      makeEvent("tool_call", "evt-2", {
        groupId,
        tool: "search_files",
        toolUseId: "use-1",
        toolCallIndex: 1,
        input: { query: "SessionRuntime" },
      }),
      makeEvent("tool_result", "evt-3", {
        groupId,
        tool: "search_files",
        toolUseId: "use-1",
        toolCallIndex: 1,
        result: { matches: [{ path: "src/electron/agent/runtime/SessionRuntime.ts" }] },
      }),
      makeEvent("timeline_step_finished", "evt-4", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running search_files" },
        status: "completed",
      }),
    ];

    const projection = buildParallelGroupProjection(events, L);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    expect(group?.lanes[0]?.title).toBe("Buscar archivos: SessionRuntime");
  });

  it("localizes daemon wordings, orphan results and errors", () => {
    const groupId = "tools:step:build:1";
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", { groupId, groupLabel: "Tool batch (1)" }),
      makeEvent("timeline_step_started", "evt-2", {
        groupId,
        step: { id: "tool_lane:step:use-1", description: "Running http_request" },
        status: "in_progress",
      }),
      makeEvent("tool_call", "evt-3", {
        tool: "http_request",
        toolUseId: "use-1",
        input: { url: "https://api.github.com/repos/foo/bar/contents/src/electron" },
      }),
      makeEvent("tool_result", "evt-4", {
        tool: "http_request",
        toolUseId: "use-1",
        result: {
          success: true,
          url: "https://api.github.com/repos/foo/bar/contents/src/electron",
          title: "electron",
        },
      }),
    ];

    const projection = buildParallelGroupProjection(events, L);
    const group = projection.groupsByAnchorEventId.get("evt-1");
    // Interpolated URL stays verbatim; only CoWork's words are translated.
    expect(group?.lanes[0]?.title).toBe("Obtenido electron");
    expect(projection.suppressedEventIds.has("evt-3")).toBe(true);
    expect(projection.suppressedEventIds.has("evt-4")).toBe(true);

    const failed = buildParallelGroupProjection(
      [
        makeEvent("tool_call", "evt-1", {
          groupId: "tools:step:build:9",
          tool: "read_file",
          toolUseId: "shared",
        }),
        makeEvent("tool_error", "evt-2", { toolUseId: "shared", error: "Missing file" }),
      ],
      L,
    );
    const failedGroup = failed.groupsByAnchorEventId.get("evt-1");
    expect(failedGroup?.lanes[0]?.status).toBe("failed");
    expect(failedGroup?.lanes[0]?.title).toBe("Archivo leído — Missing file");
  });

  it("keeps the group label empty in both languages when none is provided", () => {
    const events: TaskEvent[] = [
      makeEvent("timeline_group_started", "evt-1", { groupId: "tools:step:build:1" }),
      makeEvent("tool_call", "evt-2", {
        groupId: "tools:step:build:1",
        tool: "web_fetch",
        toolUseId: "use-1",
        toolCallIndex: 1,
      }),
    ];
    const en = buildParallelGroupProjection(events, "en");
    const es = buildParallelGroupProjection(events, L);
    expect(en.groupsByAnchorEventId.get("evt-1")?.label).toBe("");
    expect(es.groupsByAnchorEventId.get("evt-1")?.label).toBe("");
  });

  it("does not retain the previous language across projections", () => {
    const first = buildParallelGroupProjection(batchEvents(), L);
    const second = buildParallelGroupProjection(batchEvents(), "en");
    const third = buildParallelGroupProjection(batchEvents(), L);
    expect(first.groupsByAnchorEventId.get("evt-1")?.lanes[0]?.title).toBe("Página obtenida");
    expect(second.groupsByAnchorEventId.get("evt-1")?.lanes[0]?.title).toBe("Fetched page");
    expect(third.groupsByAnchorEventId.get("evt-1")?.lanes[0]?.title).toBe("Página obtenida");
  });
});
