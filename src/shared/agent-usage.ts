import type { HistoryAgent } from "./onboarding";
import type { UsageInsightsDateRange } from "./usageInsightsDates";

/**
 * How much Claude Code and Codex were used on this computer, from the token counts in their own
 * session records (docs/features.md). Only totals ever reach a window.
 */
export const AGENT_USAGE_CHANNELS = {
  STATE: "agent-usage:state",
  ENABLE: "agent-usage:enable",
  READ: "agent-usage:read",
} as const;

export const AGENT_USAGE_NAMES: Record<HistoryAgent, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

export interface AgentUsageState {
  /** Agents that keep session records on this computer. */
  agents: HistoryAgent[];
  /** Off until the person asks for it. */
  enabled: boolean;
}

export interface AgentUsageRequest {
  /** A workspace's id counts only sessions that ran in its folder. */
  workspaceId: string;
  periodDays: number;
  range?: UsageInsightsDateRange;
}

export interface AgentUsageTotals {
  sessions: number;
  /** Everything sent, including what the provider read from its cache. */
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** At API list prices, for the tokens whose price is known. */
  cost: number;
  /** Tokens left out of `cost`, because CoWork has no price for them. */
  unpricedTokens: number;
}

export interface AgentUsageModel {
  model: string;
  tokens: number;
  /** Null when CoWork has no price for any of it. */
  cost: number | null;
}

export interface AgentUsageRow {
  agent: HistoryAgent;
  outside: AgentUsageTotals;
  /** Sessions CoWork started. Shown apart, never added to `outside`. */
  inCowork: AgentUsageTotals;
  /** Models used outside CoWork, most tokens first. */
  models: AgentUsageModel[];
  /** The oldest record on this computer, when the period starts before it. */
  recordsSince?: number;
}

export interface AgentUsageReport {
  agents: AgentUsageRow[];
  /** Session files that could not be read. */
  unreadFiles: number;
  /** Reading stopped before the end; the newest sessions were read first. */
  partial?: "time" | "size";
  readAt: number;
}

export const agentUsageTokens = (totals: AgentUsageTotals): number =>
  totals.inputTokens + totals.outputTokens;
