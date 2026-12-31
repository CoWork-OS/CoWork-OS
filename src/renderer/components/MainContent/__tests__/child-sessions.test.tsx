import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildChildSessionPrompt } from "../../../../shared/child-sessions";
import type { Task, TaskEvent } from "../../../../shared/types";
import {
  filterVerboseTimelineNoise,
  shouldShowTaskEventInStepFeed,
} from "../../../utils/task-event-visibility";
import { ChildSessionCard } from "../ChildSessionCard";
import { ChildSessionOpening } from "../ChildSessionOpening";
import {
  childSessionModel,
  childSessionStatus,
  childSessionStep,
  collectChildSessions,
  withNewerEvents,
} from "../child-sessions";
import { SuggestedTasksContext, type SuggestedTasksContextValue } from "../suggested-tasks-context";

const event = (id: string, type: string, payload: Record<string, unknown> = {}): TaskEvent =>
  ({ id, taskId: "task-1", timestamp: 1, type, payload }) as unknown as TaskEvent;
const started = (sessionTaskId: string, title = "Compare the plans") =>
  event(`event-${sessionTaskId}`, "child_session_started", { sessionTaskId, title });
const session = (extra: Partial<Task>): Task =>
  ({ id: "s-1", title: "Compare the plans", createdAt: 1, updatedAt: 1, ...extra }) as Task;

describe("collectChildSessions", () => {
  it("lists each session once, in the order they were started", () => {
    const projected = event("t1", "timeline_step_updated", {
      ...started("a").payload,
      legacyType: "child_session_started",
    });
    const broken = event("x", "child_session_started", {});
    const sessions = collectChildSessions([
      event("u1", "user_message"),
      projected,
      started("a"),
      broken,
      started("b", ""),
    ]);
    expect(sessions).toEqual([
      { sessionTaskId: "a", title: "Compare the plans", eventIndex: 1 },
      { sessionTaskId: "b", title: "Session", eventIndex: 4 },
    ]);
  });

  it("shows the event as the card only, never as a row of its own", () => {
    const events = [started("a")];
    expect(filterVerboseTimelineNoise(events)).toEqual([]);
    expect(events.some(shouldShowTaskEventInStepFeed)).toBe(false);
  });
});

it("puts only events newer than the page after it", () => {
  const at = (id: string, timestamp: number) => ({ ...event(id, "tool_call"), timestamp });
  const page = [at("b", 2), at("c", 3)];
  const held = [at("a", 1), at("c", 3), at("d", 4)];
  expect(withNewerEvents(page, held).map(({ id }) => id)).toEqual(["b", "c", "d"]);
  expect(withNewerEvents([], held)).toEqual(held);
});

it("names the newest call and the model a session uses, not the rows of a batch", () => {
  const task = session({ status: "executing" });
  const batchRow = (id: string, type: string, legacyType: string, message: string) => ({
    ...event(id, type, { message, legacyType }),
    actor: "tool" as const,
  });
  const events = [
    event("u1", "user_message", { message: "Compare the plans" }),
    event("l1", "llm_usage", { modelKey: "first-model" }),
    event("l2", "llm_usage", { modelKey: "second-model" }),
    event("c1", "tool_call", { tool: "read_file" }),
    batchRow("r1", "timeline_step_started", "step_started", "Running read_file"),
    batchRow("r2", "timeline_step_finished", "step_completed", "read_file completed"),
    batchRow("g1", "timeline_group_finished", "step_completed", "Reading notes: 1 succeeded"),
  ].map((entry) => ({ ...entry, taskId: "s-1" }));
  expect(childSessionStep(task, events)).toBe("Reading a file");
  expect(childSessionModel(events)).toBe("second-model");
  expect(childSessionModel(events.slice(0, 1))).toBeUndefined();
  expect(childSessionModel([event("l3", "llm_usage", { modelId: "a-model" })])).toBe("a-model");
});

describe("childSessionStatus", () => {
  it("says what the session does now while it works", () => {
    expect(childSessionStatus(session({ status: "executing" }), "Read a file")).toMatchObject({
      tone: "running",
      line: "Read a file",
    });
    expect(childSessionStatus(session({ status: "executing" })).line).not.toBe("");
  });

  it("says when it waits for the person, whatever it did last", () => {
    const waiting = session({ status: "paused", terminalStatus: "awaiting_approval" });
    const status = childSessionStatus(waiting, "Read a file");
    expect(status.tone).toBe("attention");
    expect(status.line).not.toBe("Read a file");
  });

  it("tells a finished, failed, stopped, deleted and unread session apart", () => {
    const tones = [
      childSessionStatus(session({ status: "completed" })),
      childSessionStatus(session({ status: "failed" })),
      childSessionStatus(session({ status: "cancelled" })),
      childSessionStatus(null),
      childSessionStatus(undefined),
    ].map(({ tone, label }) => [tone, label]);
    expect(tones).toEqual([
      ["done", "Done"],
      ["failed", "Failed"],
      ["muted", "Stopped"],
      ["muted", "Deleted"],
      ["muted", "Started"],
    ]);
  });
});

it("opens the session from its card when the transcript can open sessions", () => {
  const card = createElement(ChildSessionCard, { taskId: "s-1", title: "Compare the plans" });
  const value = {
    onOpenTask: () => undefined,
    optionsContext: { workspace: null, models: [], accessProfiles: [] },
  } as unknown as SuggestedTasksContextValue;
  const markup = renderToStaticMarkup(
    createElement(SuggestedTasksContext.Provider, { value }, card),
  );
  expect(markup).toContain('title="Open Compare the plans"');
  expect(renderToStaticMarkup(card)).not.toContain("<button");
});

describe("ChildSessionOpening", () => {
  const render = (prompt: string) =>
    renderToStaticMarkup(
      createElement(ChildSessionOpening, {
        startedFrom: { taskId: "task-1", kind: "asked" },
        title: "Compare the plans",
        prompt,
        renderText: (text: string) => text,
      }),
    );

  it("shows the task and keeps the context folded", () => {
    const markup = render(
      buildChildSessionPrompt("Compare both plans.", "They are in the plans folder."),
    );
    expect(markup).toContain("Compare the plans");
    expect(markup).toContain("Compare both plans.");
    expect(markup).toContain("Context");
    expect(markup).not.toContain("They are in the plans folder.");
  });

  it("has no Context row without context", () => {
    expect(render("Compare both plans.")).not.toContain("Context");
  });
});
