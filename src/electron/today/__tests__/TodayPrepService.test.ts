import { describe, expect, it, vi } from "vitest";
import {
  TodayPrepService,
  prepPrompt,
  type TodayPrepCandidate,
  type TodayPrepDeps,
  type TodayPrepStoredState,
} from "../TodayPrepService";
import type { TodayPrepState } from "../../../shared/today-prep";

const HOUR = 60 * 60 * 1000;
/** 08:00 local time on a fixed day. */
const MORNING = new Date(2026, 11, 1, 8, 0).getTime();

function candidate(id: string, actionPrompt: string | undefined = `Do ${id}`): TodayPrepCandidate {
  return { workspaceId: "ws", suggestion: { id, title: `Idea ${id}`, actionPrompt } };
}

function setup(
  initial: Partial<TodayPrepStoredState> = {},
  overrides: Partial<TodayPrepDeps> = {},
) {
  let stored: TodayPrepStoredState | undefined = {
    settings: { enabled: true, time: "07:00" },
    prepared: [],
    ...initial,
  };
  let now = MORNING;
  let nextTask = 0;
  const taskStates = new Map<string, TodayPrepState | null>();
  const deps = {
    loadState: vi.fn(() => stored),
    updateState: vi.fn((mutate: (current: TodayPrepStoredState) => TodayPrepStoredState) => {
      stored = mutate(stored ?? { settings: { enabled: false, time: "07:00" }, prepared: [] });
      return true;
    }),
    listCandidates: vi.fn(async () => [
      candidate("a"),
      candidate("b"),
      candidate("no-prompt", ""),
      candidate("c"),
      candidate("d"),
    ]),
    startReadOnlyTask: vi.fn(async () => ({ id: `task-${++nextTask}` })),
    getTaskState: vi.fn(async (taskId: string) =>
      taskStates.has(taskId) ? taskStates.get(taskId)! : "running",
    ),
    now: () => now,
    onChanged: vi.fn(),
    ...overrides,
  };
  const service = new TodayPrepService(deps);
  return {
    service,
    deps,
    taskStates,
    stored: () => stored!,
    setNow: (value: number) => {
      now = value;
    },
  };
}

describe("TodayPrepService.runIfDue", () => {
  it("starts up to three suggestions with a prompt, read-only, once a day", async () => {
    const { service, deps, stored } = setup();
    expect(await service.runIfDue()).toBe(3);
    expect(deps.startReadOnlyTask.mock.calls.map(([input]) => input.title)).toEqual([
      "Prep: Idea a",
      "Prep: Idea b",
      "Prep: Idea c",
    ]);
    expect(deps.startReadOnlyTask.mock.calls[0][0]).toEqual({
      title: "Prep: Idea a",
      prompt: prepPrompt("Do a"),
      workspaceId: "ws",
    });
    expect(stored().lastRunDay).toBe("2026-12-01");
    expect(stored().prepared.map((entry) => entry.suggestionId)).toEqual(["a", "b", "c"]);
    expect(deps.onChanged).toHaveBeenCalledOnce();

    // Later the same day: nothing more.
    expect(await service.runIfDue()).toBe(0);
    expect(deps.startReadOnlyTask).toHaveBeenCalledTimes(3);
  });

  it("tells the task it may only read and research", () => {
    const prompt = prepPrompt("Write the release notes");
    expect(prompt).toMatch(/read and research only/);
    expect(prompt).toMatch(/don't change files, send anything or contact anyone/);
    expect(prompt.endsWith("Task: Write the release notes")).toBe(true);
  });

  it("waits for the chosen time, and does nothing while off", async () => {
    const early = setup();
    early.setNow(new Date(2026, 11, 1, 6, 59).getTime());
    expect(await early.service.runIfDue()).toBe(0);
    expect(early.deps.listCandidates).not.toHaveBeenCalled();

    const off = setup({ settings: { enabled: false, time: "07:00" } });
    expect(await off.service.runIfDue()).toBe(0);
    expect(off.deps.updateState).not.toHaveBeenCalled();
  });

  it("does nothing while the Today preview is off, and runs once it's back on", async () => {
    let surfaceOn = false;
    const { service, deps } = setup({}, { isSurfaceOn: () => surfaceOn });
    expect(await service.runIfDue()).toBe(0);
    expect(deps.updateState).not.toHaveBeenCalled();
    surfaceOn = true;
    expect(await service.runIfDue()).toBe(3);
  });

  it("doesn't prepare the same suggestion again within three days", async () => {
    const { service, deps, setNow } = setup({
      prepared: [
        { suggestionId: "a", workspaceId: "ws", taskId: "old", at: MORNING - 2 * 24 * HOUR },
      ],
      lastRunDay: "2026-11-29",
    });
    expect(await service.runIfDue()).toBe(3);
    expect(deps.startReadOnlyTask.mock.calls.map(([input]) => input.title)).toEqual([
      "Prep: Idea b",
      "Prep: Idea c",
      "Prep: Idea d",
    ]);
    // Next day, b, c and d were prepared a day ago; a's prep is now three days old.
    setNow(MORNING + 24 * HOUR);
    expect(await service.runIfDue()).toBe(1);
    expect(deps.startReadOnlyTask.mock.calls.at(-1)?.[0].title).toBe("Prep: Idea a");
  });

  it("stops at the first task that can't start, and waits for tomorrow", async () => {
    const { service, deps, stored } = setup(
      {},
      {
        startReadOnlyTask: vi
          .fn()
          .mockResolvedValueOnce({ id: "task-1" })
          .mockRejectedValue(new Error("No model is set up")),
      },
    );
    expect(await service.runIfDue()).toBe(1);
    expect(deps.startReadOnlyTask).toHaveBeenCalledTimes(2);
    expect(stored().lastRunDay).toBe("2026-12-01");
    expect(await service.runIfDue()).toBe(0);
  });

  it("runs once when called twice at the same time", async () => {
    const { service, deps } = setup();
    const [first, second] = await Promise.all([service.runIfDue(), service.runIfDue()]);
    expect(first).toBe(3);
    expect(second).toBe(3);
    expect(deps.startReadOnlyTask).toHaveBeenCalledTimes(3);
  });
});

describe("TodayPrepService.setSettings", () => {
  it("waits until tomorrow when turned on after today's time", async () => {
    const { service, deps, stored } = setup({ settings: { enabled: false, time: "07:00" } });
    expect(service.setSettings({ enabled: true })).toEqual({ enabled: true, time: "07:00" });
    expect(stored().lastRunDay).toBe("2026-12-01");
    expect(await service.runIfDue()).toBe(0);
    expect(deps.startReadOnlyTask).not.toHaveBeenCalled();
  });

  it("runs today when turned on before today's time", async () => {
    const { service, stored, setNow } = setup({ settings: { enabled: false, time: "09:00" } });
    service.setSettings({ enabled: true });
    expect(stored().lastRunDay).toBeUndefined();
    setNow(new Date(2026, 11, 1, 9, 5).getTime());
    expect(await service.runIfDue()).toBe(3);
  });

  it("keeps the old time when given an invalid one", () => {
    const { service } = setup();
    expect(service.setSettings({ time: "25:00" })).toEqual({ enabled: true, time: "07:00" });
    expect(service.setSettings({ time: "06:15" })).toEqual({ enabled: true, time: "06:15" });
  });

  it("reads a damaged stored state as defaults", () => {
    const { service } = setup({ settings: { enabled: "yes", time: "soon" } as never });
    expect(service.getSettings()).toEqual({ enabled: false, time: "07:00" });
  });
});

describe("TodayPrepService.list", () => {
  it("lists the last day's prep tasks that still exist, with how each stands", async () => {
    const { service, taskStates } = setup({
      prepared: [
        { suggestionId: "a", workspaceId: "ws", taskId: "t-ready", at: MORNING - HOUR },
        { suggestionId: "b", workspaceId: "ws", taskId: "t-gone", at: MORNING - HOUR },
        { suggestionId: "c", workspaceId: "ws", taskId: "t-old", at: MORNING - 30 * HOUR },
        { suggestionId: "d", workspaceId: "ws", taskId: "t-failed", at: MORNING - HOUR },
      ],
    });
    taskStates.set("t-ready", "ready");
    taskStates.set("t-gone", null);
    taskStates.set("t-failed", "failed");
    expect(await service.list()).toEqual([
      {
        suggestionId: "a",
        workspaceId: "ws",
        taskId: "t-ready",
        at: MORNING - HOUR,
        state: "ready",
      },
      {
        suggestionId: "d",
        workspaceId: "ws",
        taskId: "t-failed",
        at: MORNING - HOUR,
        state: "failed",
      },
    ]);
  });
});
