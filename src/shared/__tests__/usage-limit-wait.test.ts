import { describe, expect, it } from "vitest";
import type { Task } from "../types";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../claude-code-runtime";
import { parseRuntimeNoticeMessage } from "../runtime-notice-message";
import { describeUsageLimit, formatWait, planName } from "../usage-limit-text";
import {
  AFTER_RESET_MS,
  agentPlan,
  CHATGPT_PLAN,
  choseAnotherModel,
  CLAUDE_CODE_PLAN,
  continueAfterLimitMessage,
  limitReached,
  MAX_CONTINUED_IN_A_ROW,
  planWait,
  readStoredUsageLimits,
  type UsageLimitWait,
} from "../usage-limit-wait";

const NOW = new Date(2027, 0, 14, 12, 0, 0).getTime();
const HOUR = 60 * 60_000;
const hit = { provider: CHATGPT_PLAN, modelKey: "gpt-5", resetsAt: NOW + 2 * HOUR };
const base = { taskId: "t", hit, always: false, canContinue: true, now: NOW };
const wait: UsageLimitWait = { taskId: "t", ...hit, hitAt: NOW, continued: 0 };

describe("limitReached", () => {
  it("schedules nothing until the person asks", () => {
    expect(limitReached(base).next).toBeUndefined();
    expect(limitReached({ ...base, always: true }).next).toEqual({
      at: NOW + 2 * HOUR + AFTER_RESET_MS,
      how: "continue",
    });
  });

  it("never schedules an agent that only takes the person's messages by itself", () => {
    expect(limitReached({ ...base, always: true, canContinue: false }).next).toBeUndefined();
    expect(planWait(wait, false, NOW).next?.how).toBe("remind");
  });

  it("never invents a time when the provider gave none", () => {
    const { resetsAt: _resetsAt, ...unknown } = hit;
    expect(limitReached({ ...base, hit: unknown, always: true }).next).toBeUndefined();
    const { resetsAt: _reset, ...open } = wait;
    expect(planWait(open, true, NOW).next).toBeUndefined();
    expect(planWait(open, true, NOW, NOW + HOUR).next).toEqual({ at: NOW + HOUR, how: "continue" });
  });

  it("keeps a wait the person set when they try too early", () => {
    const { resetsAt: _resetsAt, ...unknown } = hit;
    const next = { at: NOW + 5 * HOUR, how: "continue" as const };
    const previous = { ...wait, next };
    expect(limitReached({ ...base, hit: unknown, previous }).next).toEqual(next);
  });

  it("stops after it was refused again and again", () => {
    const again = (continued: number) =>
      limitReached({ ...base, previous: { ...wait, continued } });
    expect(again(1).next?.how).toBe("continue");
    expect(again(MAX_CONTINUED_IN_A_ROW)).toMatchObject({ problem: "still_limited" });
    expect(again(MAX_CONTINUED_IN_A_ROW).next).toBeUndefined();
  });
});

describe("choseAnotherModel", () => {
  const task = (agentConfig: Task["agentConfig"]) => ({ agentConfig });
  it("counts only a model picked for this conversation", () => {
    expect(choseAnotherModel(task({ providerType: "groq", modelKey: "x" }), wait)).toBe(false);
    const pinned = { providerType: "openai" as const, modelKey: "gpt-5", modelPinned: true };
    expect(choseAnotherModel(task(pinned), wait)).toBe(false);
    expect(choseAnotherModel(task({ ...pinned, modelKey: "gpt-5-mini" }), wait)).toBe(true);
    expect(choseAnotherModel(task({ ...pinned, providerType: "groq" }), wait)).toBe(true);
  });

  it("counts for the person's own program only once the session has left it", () => {
    const pinned = { providerType: "groq" as const, modelKey: "x", modelPinned: true };
    const externalRuntime = { kind: "agent" as const, agentId: "a", name: "OpenCode" };
    const inAgent = task({ ...pinned, externalRuntime });
    const inClaudeCode = task({ externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG });
    const agentWait = { ...wait, provider: agentPlan("OpenCode") };
    const claudeWait = { ...wait, provider: CLAUDE_CODE_PLAN };
    expect(choseAnotherModel(inAgent, agentWait)).toBe(false);
    expect(choseAnotherModel(inClaudeCode, claudeWait)).toBe(false);
    expect(choseAnotherModel(inAgent, { ...wait, provider: agentPlan("Kiro") })).toBe(true);
    expect(choseAnotherModel(inAgent, wait)).toBe(true);
    for (const own of [agentWait, claudeWait])
      expect(choseAnotherModel(task(pinned), own)).toBe(true);
  });
});

describe("readStoredUsageLimits", () => {
  it("brings back what it can read and forgets old limits nobody waits for", () => {
    const old = { ...wait, taskId: "old", hitAt: NOW - 60 * 24 * HOUR };
    const stored = {
      always: true,
      waits: [wait, old, { taskId: "broken" }, null, { ...wait, next: { at: "soon" } }],
    };
    expect(readStoredUsageLimits(stored, NOW)).toEqual({ always: true, waits: [wait] });
    expect(readStoredUsageLimits(undefined, NOW)).toEqual({ always: false, waits: [] });
  });
});

describe("wording", () => {
  it("names the plan the way the rest of the app does", () => {
    expect(
      [CHATGPT_PLAN, CLAUDE_CODE_PLAN, agentPlan("My Codex"), "openrouter"].map(planName),
    ).toEqual(["ChatGPT", "Claude Code", "My Codex", "OpenRouter"]);
  });

  it("says how long and what happens next", () => {
    expect(
      [30_000, 25 * 60_000, 130 * 60_000, 72 * HOUR].map((ms) =>
        formatWait(ms).replace(/\s/g, " "),
      ),
    ).toEqual(["1 min", "25 min", "2 h 10 min", "3 days"]);
    const next = { at: NOW + HOUR, how: "continue" as const };
    expect(describeUsageLimit({ ...wait, next }, NOW)).toMatch(/^Continues at /);
    expect(describeUsageLimit(wait, NOW)).toMatch(/^Limit resets at /);
    expect(describeUsageLimit(wait, NOW + 3 * HOUR)).toBe("The limit has reset");
  });

  it("shows its own message as a notice, not as the person's words", () => {
    const message = continueAfterLimitMessage("ChatGPT");
    expect(message).toContain("the user did not type it");
    expect(parseRuntimeNoticeMessage(message)).toMatchObject({
      source: "usage_limit",
      summary: "The wait for the ChatGPT usage limit is over. I asked the session to continue.",
    });
  });
});
