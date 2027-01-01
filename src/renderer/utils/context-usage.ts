import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

export interface ContextUsage {
  promptTokens: number;
  windowTokens: number;
  /** 0–100, rounded. */
  percent: number;
}

/**
 * How full the session's context was on its latest turn, from the last usage event that
 * recorded it. Null before the first turn, and after a compaction until the next turn reports
 * the smaller size. An added agent has a conversation of its own: with `agentId`, only what that
 * agent reported counts, and without it, no agent's does.
 */
export function getLatestContextUsage(
  events: readonly TaskEvent[],
  agentId?: string,
): ContextUsage | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "context_compaction_completed") return null;
    if (type !== (agentId ? "log" : "llm_usage")) continue;
    if (agentId && event.payload?.agentId !== agentId) continue;
    const context = event.payload?.context;
    const promptTokens = Number(context?.promptTokens);
    const windowTokens = Number(context?.windowTokens);
    if (
      !Number.isFinite(promptTokens) ||
      !Number.isFinite(windowTokens) ||
      promptTokens <= 0 ||
      windowTokens <= 0
    ) {
      continue;
    }
    return {
      promptTokens,
      windowTokens,
      percent: Math.min(100, Math.max(0, Math.round((promptTokens / windowTokens) * 100))),
    };
  }
  return null;
}

/** "84k" style token counts. */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(Math.round(tokens));
}
