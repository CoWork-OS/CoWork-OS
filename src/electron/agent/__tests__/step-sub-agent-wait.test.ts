import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  describeSubAgentWaitLimit,
  type StepSubAgentWaitHost,
  type SubAgentLook,
  subAgentsNeededByStep,
  waitForStepSubAgents,
} from "../step-sub-agent-wait";

const notice = (handle: string) => ({
  id: `agent-result-${handle}`,
  kind: "agent_output" as const,
  message: `Agent ${handle} finished.`,
});

describe("subAgentsNeededByStep", () => {
  const needed = (step: Partial<Parameters<typeof subAgentsNeededByStep>[0]>) =>
    subAgentsNeededByStep({
      unfinished: new Set(["a", "b"]),
      asked: new Set(),
      started: new Set(),
      requiredTools: new Set(),
      missingTools: [],
      owesMutation: false,
      remindersUsedUp: false,
      ...step,
    });

  it("needs none when the step only started them or has nothing to do with them", () => {
    expect(needed({ started: new Set(["a"]), requiredTools: new Set(["spawn_agent"]) })).toEqual(
      [],
    );
    expect(needed({})).toEqual([]);
  });

  it("needs the ones it asked about, not one that runs beside the plan", () => {
    expect(needed({ asked: new Set(["a"]) })).toEqual(["a"]);
  });

  it("needs all when it has to collect a result or cannot do its work yet", () => {
    expect(needed({ requiredTools: new Set(["wait_for_agent"]) })).toEqual(["a", "b"]);
    expect(needed({ missingTools: ["gpu_preview"] })).toEqual(["a", "b"]);
    expect(needed({ owesMutation: true, started: new Set(["a"]) })).toEqual(["a", "b"]);
  });

  it("asks a step for its own file before it waits for an earlier step's sub-agent", () => {
    const step = { owesMutation: true, missingTools: ["write_file"] };
    expect(needed(step)).toEqual([]);
    expect(needed({ ...step, remindersUsedUp: true })).toEqual(["a", "b"]);
  });

  it("does not wait in place of starting a sub-agent", () => {
    expect(needed({ missingTools: ["spawn_agent"] })).toEqual([]);
  });
});

describe("waitForStepSubAgents", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup(overrides: Partial<StepSubAgentWaitHost> = {}) {
    const controller = new AbortController();
    const state = { news: false, paused: false, pending: false };
    const looks = new Map<string, SubAgentLook>([["a", "running"]]);
    const deliver = vi.fn(() => void (state.news = true));
    const host: StepSubAgentWaitHost = {
      signal: controller.signal,
      look: async (handle) => looks.get(handle),
      hasNews: () => state.news,
      isPaused: async () => state.paused,
      isAnswerPending: () => state.pending,
      deliver,
      limitMs: 60_000,
      ...overrides,
    };
    let end: Awaited<ReturnType<typeof waitForStepSubAgents>> | undefined;
    const start = (handles = ["a"]) =>
      void waitForStepSubAgents(handles, host).then((value) => (end = value));
    return { controller, state, looks, deliver, start, end: () => end };
  }

  it("goes on when the result event or a message is there", async () => {
    const s = setup();
    s.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.end()).toBeUndefined();
    s.state.news = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.end()?.reason).toBe("news");
    expect(s.deliver).not.toHaveBeenCalled();
  });

  it("ends at once on an abort", async () => {
    const s = setup();
    s.start();
    await vi.advanceTimersByTimeAsync(1_500);
    s.controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.end()?.reason).toBe("news");
  });

  it("hands over the result when its event does not come", async () => {
    const s = setup();
    s.looks.set("b", notice("b"));
    s.start(["a", "b"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(s.deliver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(s.deliver).toHaveBeenCalledExactlyOnceWith(notice("b"));
    expect(s.end()?.reason).toBe("news");
  });

  it("stops when no result will come", async () => {
    const s = setup();
    s.looks.clear();
    s.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.end()?.reason).toBe("gone");
  });

  it("stops at the limit", async () => {
    const s = setup();
    s.start();
    await vi.advanceTimersByTimeAsync(58_000);
    expect(s.end()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(s.end()).toMatchObject({ reason: "limit" });
    expect(describeSubAgentWaitLimit()).toContain("60 minutes");
  });

  it.each(["pending", "paused"] as const)(
    "does not count time in which a person has the turn (%s)",
    async (reason) => {
      const s = setup();
      s.state[reason] = true;
      s.start();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(s.end()).toBeUndefined();
      s.state[reason] = false;
      await vi.advanceTimersByTimeAsync(62_000);
      expect(s.end()?.reason).toBe("limit");
    },
  );

  it("holds back a result while the task is paused", async () => {
    const s = setup();
    s.looks.set("a", notice("a"));
    s.state.paused = true;
    s.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.deliver).not.toHaveBeenCalled();
    s.state.paused = false;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(s.deliver).toHaveBeenCalledOnce();
  });
});
