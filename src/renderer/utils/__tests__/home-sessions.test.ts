import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import {
  EMPTY_HOME_SESSIONS,
  buildHomeSessions,
  formatHomeSessionTime,
  sameHomeSessions,
} from "../home-sessions";

function task(id: string, updatedAt: number, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Session ${id}`,
    prompt: `Session ${id}`,
    status: "completed",
    workspaceId: "ws",
    createdAt: updatedAt - 1000,
    updatedAt,
    ...overrides,
  } as Task;
}

describe("buildHomeSessions", () => {
  it("returns the shared empty value when there is nothing to show", () => {
    expect(buildHomeSessions([])).toBe(EMPTY_HOME_SESSIONS);
  });

  it("lists sessions waiting on the user first, newest first, with the reason", () => {
    const result = buildHomeSessions([
      task("old", 100),
      task("waiting", 200, { status: "paused", terminalStatus: "needs_user_action" }),
      task("new", 300),
    ]);
    expect(result.needsYou).toEqual([
      { id: "waiting", title: "Session waiting", updatedAt: 200, attention: "Response needed" },
    ]);
  });

  it("leaves out sub-agents and caps the waiting list", () => {
    const tasks = [
      task("child", 900, {
        parentTaskId: "p",
        status: "paused",
        terminalStatus: "needs_user_action",
      }),
      ...Array.from({ length: 8 }, (_, i) =>
        task(`n${i}`, 600 - i, { status: "blocked", terminalStatus: "awaiting_approval" }),
      ),
    ];
    const result = buildHomeSessions(tasks);
    expect(result.needsYou).toHaveLength(6);
    expect(result.needsYou.some((item) => item.id === "child")).toBe(false);
  });

  it("counts running and finished manual work as recent", () => {
    expect(buildHomeSessions([task("done", 300)]).hasRecent).toBe(true);
    expect(buildHomeSessions([task("active", 80, { status: "executing" })]).hasRecent).toBe(true);
  });

  it("respects the shared waiting queue and does not count hidden sessions as recent work", () => {
    const { hasRecent, needsYou } = buildHomeSessions(
      [
        task("hidden", 30, { sessionArchived: true }),
        task("private", 40, { agentConfig: { temporary: true } }),
        task("child", 30, { parentTaskId: "root" }),
        task("project", 40, {
          agentConfig: { workspaceProjectRun: { projectId: "p", runId: "r" } },
        }),
        task("remote", 40, { targetNodeId: "remote-1" }),
        task("bot", 50, { agentConfig: { botConversation: true } }),
        task("approval", 60, { status: "executing" }),
      ],
      100,
      new Map([["approval", "Approval needed"]]),
    );
    expect(hasRecent).toBe(false);
    expect(needsYou.map((row) => row.id)).toEqual(["approval"]);
  });

  it("notices the first session", () => {
    expect(sameHomeSessions(buildHomeSessions([]), buildHomeSessions([task("a", 100)]))).toBe(
      false,
    );
  });

  it("lists automated sessions that finished cleanly in the last day as handled", () => {
    const now = 10 * 24 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;
    const result = buildHomeSessions(
      [
        task("cron-ok", now - hour, {
          source: "cron",
          terminalStatus: "ok",
          completedAt: now - 2 * hour,
        } as Partial<Task>),
        task("cron-old", now - 30 * hour, {
          source: "cron",
          terminalStatus: "ok",
        } as Partial<Task>),
        task("cron-failed", now - hour, { source: "cron", status: "failed" } as Partial<Task>),
        task("cron-waiting", now - hour, {
          source: "cron",
          status: "blocked",
          terminalStatus: "awaiting_approval",
        } as Partial<Task>),
        task("manual", now - hour),
      ],
      now,
    );
    expect(result.handled).toEqual([
      { id: "cron-ok", title: "Session cron-ok", updatedAt: now - 2 * hour },
    ]);
    expect(result.needsYou.map((item) => item.id)).toEqual(["cron-waiting"]);
  });
});

describe("sameHomeSessions", () => {
  it("compares by value", () => {
    const tasks = [
      task("a", 1),
      task("b", 2, { status: "paused", terminalStatus: "needs_user_action" }),
    ];
    expect(sameHomeSessions(buildHomeSessions(tasks), buildHomeSessions(tasks))).toBe(true);
    expect(
      sameHomeSessions(
        buildHomeSessions(tasks),
        buildHomeSessions([
          ...tasks,
          task("c", 3, { status: "blocked", terminalStatus: "awaiting_approval" }),
        ]),
      ),
    ).toBe(false);
    const handled = { ...EMPTY_HOME_SESSIONS, handled: [{ id: "h", title: "H", updatedAt: 1 }] };
    expect(sameHomeSessions(EMPTY_HOME_SESSIONS, handled)).toBe(false);
  });
});

describe("formatHomeSessionTime", () => {
  const now = new Date(2026, 9, 11, 12, 0).getTime();
  it("uses compact relative units within a day", () => {
    expect(formatHomeSessionTime(now - 20_000, now)).toBe("Now");
    expect(formatHomeSessionTime(now - 5 * 60_000, now)).toBe("5m");
    expect(formatHomeSessionTime(now - 3 * 3_600_000, now)).toBe("3h");
  });
  it("shows the year only for a date in another calendar year", () => {
    const day = (year: number, month: number, date: number) =>
      new Date(year, month, date, 12).getTime();
    expect(formatHomeSessionTime(day(2026, 1, 26), now)).toBe(
      new Date(day(2026, 1, 26)).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
    expect(formatHomeSessionTime(day(2025, 1, 26), now)).toMatch(/26.*2025|2025.*26/);
    // Ten days back, across New Year.
    expect(formatHomeSessionTime(day(2025, 11, 27), day(2026, 0, 6))).toContain("2025");
  });
  it("returns an empty label for missing timestamps", () => {
    expect(formatHomeSessionTime(0, now)).toBe("");
  });
});
