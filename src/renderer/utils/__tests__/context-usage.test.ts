import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import { formatTokenCount, getLatestContextUsage } from "../context-usage";

const event = (type: string, payload: Record<string, unknown> = {}, timestamp = 1): TaskEvent =>
  ({ id: `${type}-${timestamp}`, taskId: "t1", type, timestamp, payload }) as unknown as TaskEvent;

describe("context usage", () => {
  it("reads the latest turn that recorded the context size", () => {
    const usage = getLatestContextUsage([
      event("llm_usage", { context: { promptTokens: 20_000, windowTokens: 200_000 } }, 1),
      event("llm_usage", { context: { promptTokens: 84_000, windowTokens: 200_000 } }, 2),
      // A side request without the context size does not hide the last reading.
      event("llm_usage", { delta: { inputTokens: 900 } }, 3),
    ]);
    expect(usage).toEqual({ promptTokens: 84_000, windowTokens: 200_000, percent: 42 });
  });

  it("is unknown before the first turn and right after a compaction", () => {
    expect(getLatestContextUsage([event("user_message")])).toBeNull();
    expect(
      getLatestContextUsage([
        event("llm_usage", { context: { promptTokens: 190_000, windowTokens: 200_000 } }, 1),
        event("context_compaction_completed", {}, 2),
      ]),
    ).toBeNull();
  });

  it("keeps the conversation of an added agent apart from CoWork's own", () => {
    const events = [
      event("llm_usage", { context: { promptTokens: 20, windowTokens: 100 } }, 1),
      event("log", { agentId: "a1", context: { promptTokens: 42, windowTokens: 100 } }, 2),
      event("log", { agentId: "a2", context: { promptTokens: 80, windowTokens: 100 } }, 3),
      event("log", { message: "Something else" }, 4),
    ];
    expect(getLatestContextUsage(events, "a1")?.percent).toBe(42);
    expect(getLatestContextUsage(events)?.percent).toBe(20);
    expect(getLatestContextUsage(events, "a3")).toBeNull();
  });

  it("ignores broken values and caps at 100%", () => {
    expect(
      getLatestContextUsage([
        event("llm_usage", { context: { promptTokens: 0, windowTokens: 0 } }),
      ]),
    ).toBeNull();
    expect(
      getLatestContextUsage([
        event("llm_usage", { context: { promptTokens: 300_000, windowTokens: 200_000 } }),
      ])?.percent,
    ).toBe(100);
  });

  it("formats token counts", () => {
    expect(formatTokenCount(950)).toBe("950");
    expect(formatTokenCount(84_400)).toBe("84k");
    expect(formatTokenCount(1_050_000)).toBe("1.1M");
  });
});
