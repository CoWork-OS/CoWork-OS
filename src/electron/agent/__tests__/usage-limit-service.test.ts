import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchedSession } from "../../../shared/pull-request-watch";
import { AFTER_RESET_MS, type UsageLimitState } from "../../../shared/usage-limit-wait";
import type { ClaudeCodeLimits } from "../../../shared/claude-code-runtime";
import {
  READ_FIGURES_MS,
  setUsageLimitService,
  usageLimitAlert,
  UsageLimitService,
} from "../usage-limit-service";

const NOW = Date.UTC(2027, 0, 14, 12, 0, 0);
const HOUR = 60 * 60_000;
const hit = { provider: "chatgpt", modelKey: "gpt-5", resetsAt: NOW + HOUR };

function setup(options: { stored?: UsageLimitState; canAsk?: boolean } = {}) {
  let saved: UsageLimitState | undefined = options.stored;
  const sessions = new Map<string, WatchedSession | null>();
  const session = (id: string): WatchedSession | null =>
    sessions.has(id) ? sessions.get(id)! : { state: "failed", canAsk: options.canAsk ?? true };
  const deps = {
    load: () => saved,
    save: (value: UsageLimitState) => {
      saved = structuredClone(value);
      return true;
    },
    session,
    finished: vi.fn(() => false),
    continue: vi.fn(async () => undefined),
    tell: vi.fn(),
    changed: vi.fn(),
    readClaudeCodeFigures: vi.fn(async () => undefined),
  };
  const service = new UsageLimitService(deps);
  service.start();
  return { service, deps, sessions, saved: () => saved };
}

describe("UsageLimitService", () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => {
    setUsageLimitService(null);
    vi.useRealTimers();
  });

  it("leaves a limited session alone until the person asks", async () => {
    const { service, deps } = setup();
    service.report("a", hit);
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(deps.continue).not.toHaveBeenCalled();
    expect(service.find("a")).toMatchObject({ provider: "chatgpt", continued: 0 });
  });

  it("continues once, a minute after the reset", async () => {
    const { service, deps } = setup();
    service.report("a", hit);
    service.wait("a");
    await vi.advanceTimersByTimeAsync(HOUR + AFTER_RESET_MS - 1_000);
    expect(deps.continue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(deps.continue).toHaveBeenCalledTimes(1);
    expect(deps.continue).toHaveBeenCalledWith(
      "a",
      expect.stringContaining("ChatGPT usage limit is over"),
      expect.stringMatching(/^usage-limit-/),
    );
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(deps.continue).toHaveBeenCalledTimes(1);
  });

  it("forgets the wait as soon as the model answers", async () => {
    const { service, deps, saved } = setup();
    service.report("a", hit);
    service.wait("a");
    service.report("a", null);
    expect(saved()?.waits).toEqual([]);
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(deps.continue).not.toHaveBeenCalled();
  });

  it("waits for the new reset when it is refused again, then gives up and says so", async () => {
    const { service, deps } = setup();
    let resetsAt = NOW + HOUR;
    deps.continue.mockImplementation(async () => {
      resetsAt = Date.now() + HOUR;
      service.report("a", { ...hit, resetsAt });
    });
    service.report("a", hit);
    service.wait("a");
    await vi.advanceTimersByTimeAsync(12 * HOUR);
    expect(deps.continue).toHaveBeenCalledTimes(3);
    expect(service.find("a")).toMatchObject({ problem: "still_limited" });
    expect(deps.tell).toHaveBeenCalledTimes(1);
  });

  it("starts sessions that share a plan one after the other", async () => {
    const { service, deps } = setup();
    for (const id of ["a", "b", "c"]) {
      service.report(id, hit);
      service.wait(id);
    }
    await vi.advanceTimersByTimeAsync(HOUR + AFTER_RESET_MS + 1_000);
    expect(deps.continue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(deps.continue).toHaveBeenCalledTimes(3);
  });

  it("does not interrupt a session that is working, or start one the person stopped", async () => {
    const { service, deps, sessions } = setup();
    for (const id of ["busy", "stopped", "gone"]) {
      service.report(id, hit);
      service.wait(id);
    }
    sessions.set("busy", { state: "busy", canAsk: true });
    sessions.set("stopped", { state: "stopped", canAsk: true });
    sessions.set("gone", null);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(deps.continue).not.toHaveBeenCalled();
    expect(service.find("busy")?.next).toBeDefined();
    expect(service.find("stopped")).toMatchObject({ problem: "stopped" });
    expect(service.find("gone")).toBeUndefined();
    expect(deps.tell).toHaveBeenCalledTimes(1);
  });

  it("only reminds the person about an agent that takes their messages alone", async () => {
    const { service, deps } = setup({ canAsk: false });
    service.setAlways(true);
    service.report("a", hit);
    expect(service.find("a")?.next).toBeUndefined();
    service.wait("a");
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(deps.continue).not.toHaveBeenCalled();
    expect(deps.tell).toHaveBeenCalledWith("a", {
      title: "The ChatGPT limit has reset",
      message: expect.any(String),
    });
  });

  it("offers to go on after a reminder at a time the person picked", async () => {
    const { service, deps } = setup({ canAsk: false });
    service.report("a", { provider: "chatgpt" });
    service.wait("a", NOW + HOUR);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(deps.tell).toHaveBeenCalledWith("a", {
      title: "The wait for the ChatGPT limit is over",
      message: expect.any(String),
    });
    expect(service.find("a")).toMatchObject({ problem: "reminded" });
  });

  it("makes way for a later failure, but keeps a wait for the same model", () => {
    const { service } = setup();
    service.report("a", hit);
    service.report("a", { failed: true, modelKey: "gpt-5" });
    expect(service.find("a")).toBeUndefined();
    service.report("b", hit);
    service.wait("b");
    service.report("b", { failed: true, modelKey: "gpt-5" });
    expect(service.find("b")?.next).toBeDefined();
    service.report("b", { failed: true, modelKey: "other" });
    expect(service.find("b")).toBeUndefined();
  });

  it("forgets a limit that only a side request of a finished session ran into", () => {
    const { service, deps, sessions } = setup();
    service.report("a", hit);
    service.ended("a");
    expect(service.find("a")).toBeDefined();
    deps.finished.mockReturnValue(true);
    service.ended("a");
    expect(service.find("a")).toBeUndefined();
    sessions.set("a", { state: "idle", canAsk: true });
    service.report("a", hit);
    expect(service.find("a")).toBeUndefined();
  });

  it("continues every session when the person chose that, including those already stopped", async () => {
    const { service } = setup();
    service.report("a", hit);
    service.report("unknown", { provider: "chatgpt" });
    service.setAlways(true);
    expect(service.find("a")?.next?.how).toBe("continue");
    expect(service.find("unknown")?.next).toBeUndefined();
    service.report("b", hit);
    expect(service.find("b")?.next?.how).toBe("continue");
    expect(service.cancel("b").waits.find((wait) => wait.taskId === "b")?.next).toBeUndefined();
  });

  it("goes on after a restart, but not long after the person moved on", async () => {
    const wait = { taskId: "a", ...hit, hitAt: NOW, continued: 0 };
    const soon = { ...wait, next: { at: NOW - HOUR, how: "continue" as const } };
    const late = { ...wait, taskId: "b", next: { at: NOW - 20 * HOUR, how: "continue" as const } };
    const { service, deps } = setup({ stored: { always: false, waits: [soon, late] } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deps.continue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(deps.continue).toHaveBeenCalledTimes(1);
    expect(service.find("b")).toMatchObject({ problem: "too_late" });
    expect(deps.tell).toHaveBeenCalledTimes(1);
  });

  it("tells the person when the session didn't take the message", async () => {
    const { service, deps } = setup();
    deps.continue.mockRejectedValue(new Error("busy"));
    service.report("a", hit);
    service.wait("a");
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(deps.continue).toHaveBeenCalledTimes(1);
    expect(service.find("a")).toMatchObject({ problem: "not_sent" });
    expect(deps.tell).toHaveBeenCalledTimes(1);
  });

  it("asks for a time when the provider gave none", () => {
    const { service } = setup();
    service.report("a", { provider: "chatgpt" });
    expect(() => service.wait("a")).toThrow(/Pick a time/);
    expect(() => service.wait("a", NOW + 90 * 24 * HOUR)).toThrow(/next month/);
    service.wait("a", NOW + HOUR);
    expect(service.find("a")?.next).toEqual({ at: NOW + HOUR, how: "continue" });
    expect(() => service.wait("other")).toThrow(/isn't stopped/);
  });

  describe("when the limit ends before the stated time", () => {
    const answer = (change = {}) => ({
      answered: true as const,
      provider: "openai",
      modelKey: "gpt-5",
      askedAt: NOW + 60_000,
      ...change,
    });
    const figures = (
      percent: number,
      change: Partial<ClaudeCodeLimits> = {},
    ): ClaudeCodeLimits => ({
      state: "available",
      windows: [
        { kind: "session", percent, severity: "normal" },
        { kind: "weekly_all", percent: 30, severity: "normal" },
      ],
      checkedAt: NOW + 60_000,
      ...change,
    });

    it("continues once another session gets an answer from the same model", async () => {
      const { service, deps } = setup();
      service.report("a", hit);
      service.wait("a");
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      service.report("b", answer({ modelKey: "gpt-5-mini" }));
      service.report("b", answer({ provider: "anthropic" }));
      service.report("b", answer({ askedAt: NOW - 1 }));
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(deps.continue).not.toHaveBeenCalled();
      service.report("b", answer());
      await vi.advanceTimersByTimeAsync(1_000);
      expect(deps.continue).toHaveBeenCalledTimes(1);
    });

    it("trusts the stated time again after an early try was refused", async () => {
      const { service, deps } = setup();
      const later = { ...hit, resetsAt: NOW + 3 * HOUR };
      deps.continue.mockImplementation(async () => service.report("a", later));
      service.report("a", later);
      service.wait("a");
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      for (let i = 0; i < 5; i += 1) {
        service.report("b", answer({ askedAt: Date.now() }));
        await vi.advanceTimersByTimeAsync(5 * 60_000);
      }
      expect(deps.continue).toHaveBeenCalledTimes(1);
      expect(service.find("a")?.next?.at).toBe(later.resetsAt + AFTER_RESET_MS);
    });

    it("keeps a time the person picked, and only offers to go on without a wait", async () => {
      const { service, deps } = setup();
      service.report("a", { provider: "chatgpt", modelKey: "gpt-5" });
      service.wait("a", NOW + 2 * HOUR);
      service.report("c", hit);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      service.report("b", answer());
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(deps.continue).not.toHaveBeenCalled();
      expect(service.find("a")?.next?.at).toBe(NOW + 2 * HOUR);
      expect(service.find("c")?.resetsAt).toBe(NOW + 2 * 60_000);
    });

    it("reminds the person once the plan's own figures show room on every limit", async () => {
      const { service, deps } = setup({ canAsk: false });
      service.report("a", { provider: "claude-code", resetsAt: NOW + 3 * HOUR });
      service.wait("a");
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      service.figures("claude-code", figures(99));
      service.figures("claude-code", figures(5, { unreadable: 1 }));
      service.figures("claude-code", figures(5, { checkedAt: NOW - 1 }));
      service.figures("agent:Codex", figures(5));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(deps.tell).not.toHaveBeenCalled();
      service.figures("claude-code", figures(5));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(deps.continue).not.toHaveBeenCalled();
      expect(deps.tell).toHaveBeenCalledWith("a", {
        title: "The Claude Code limit has reset",
        message: expect.any(String),
      });
    });

    it("reads Claude Code's figures now and then only while a reminder is set", async () => {
      const { service, deps } = setup({ canAsk: false });
      service.report("a", { provider: "claude-code", resetsAt: NOW + 10 * HOUR });
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(deps.readClaudeCodeFigures).not.toHaveBeenCalled();
      service.wait("a");
      await vi.advanceTimersByTimeAsync(3 * READ_FIGURES_MS + 1_000);
      expect(deps.readClaudeCodeFigures).toHaveBeenCalledTimes(3);
      service.cancel("a");
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(deps.readClaudeCodeFigures).toHaveBeenCalledTimes(3);
    });
  });

  it("gives the notification its words", () => {
    const { service } = setup();
    setUsageLimitService(service);
    expect(usageLimitAlert("a", NOW)).toBeUndefined();
    service.report("a", hit);
    expect(usageLimitAlert("a", NOW)?.label).toBe("ChatGPT limit reached");
    service.wait("a");
    expect(usageLimitAlert("a", NOW)?.message).toMatch(/^Continues at /);
  });
});
