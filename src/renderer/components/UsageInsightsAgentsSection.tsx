import { useCallback, useEffect, useRef, useState } from "react";
import {
  AGENT_USAGE_NAMES,
  agentUsageTokens,
  type AgentUsageReport,
  type AgentUsageRow,
  type AgentUsageState,
  type AgentUsageTotals,
} from "../../shared/agent-usage";
import type { UsageInsightsDateRange } from "../../shared/usageInsightsDates";
import { isBrowserHost } from "../host/browser-capabilities";
import { formatCount } from "../utils/plural";
import { formatUsageCost, formatUsageTokens } from "./usageInsightsFormatting";

const MAX_MODELS = 6;

interface UsageInsightsAgentsSectionProps {
  workspaceId: string;
  /** False when one project is selected, so only its folder counts. */
  allWorkspaces: boolean;
  periodDays: number;
  range?: UsageInsightsDateRange;
  onShowsUsage: (shows: boolean) => void;
}

export interface AgentUsageViewProps {
  state: AgentUsageState;
  allWorkspaces: boolean;
  report: AgentUsageReport | null;
  loading: boolean;
  error: string | null;
  onEnable: (enabled: boolean) => void;
  onRefresh: () => void;
}

const tokensText = (tokens: number) => `${formatUsageTokens(tokens)} tokens`;

function priceText(totals: AgentUsageTotals): string {
  if (totals.cost <= 0) return "price unknown";
  const cost = `${formatUsageCost(totals.cost)} at API prices`;
  return totals.unpricedTokens > 0 ? `at least ${cost}` : cost;
}

function rowDetails(totals: AgentUsageTotals): string {
  const cached = totals.inputTokens > 0 ? totals.cachedTokens / totals.inputTokens : 0;
  return [
    formatCount(totals.sessions, "session"),
    // Rounded down, so 99.6% doesn't read as all of it.
    cached > 0 ? `${Math.floor(cached * 100)}% of input from cache` : null,
    priceText(totals),
  ]
    .filter(Boolean)
    .join(" · ");
}

function gapsOf(report: AgentUsageReport): string[] {
  const gaps: string[] = [];
  if (report.partial === "time")
    gaps.push("Reading everything takes longer than a minute, so the real use is higher.");
  if (report.partial === "size")
    gaps.push("There are too many records to count them all, so the real use is higher.");
  if (report.unreadFiles > 0)
    gaps.push(`${formatCount(report.unreadFiles, "session file")} could not be read.`);
  const starts = report.agents.flatMap(({ agent, recordsSince }) => {
    if (recordsSince === undefined) return [];
    const day = new Date(recordsSince).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    return [`${day} (${AGENT_USAGE_NAMES[agent]})`];
  });
  if (starts.length > 0) gaps.push(`Records on this computer start on ${starts.join(" and ")}.`);
  return gaps;
}

function AgentRow({ row, total }: { row: AgentUsageRow; total: number }) {
  const tokens = agentUsageTokens(row.outside);
  const share = total > 0 ? (tokens / total) * 100 : 0;
  return (
    <li className="insights-agent">
      <div className="insights-share-row insights-agent-row">
        <span className="insights-share-label">{AGENT_USAGE_NAMES[row.agent]}</span>
        <div className="insights-bar-track">
          <div className="insights-bar-fill" style={{ width: `${Math.round(share)}%` }} />
        </div>
        <span className="insights-share-value">{tokensText(tokens)}</span>
        <span className="insights-share-pct">
          {share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`}
        </span>
      </div>
      {tokens > 0 && <div className="insights-top-session-meta">{rowDetails(row.outside)}</div>}
    </li>
  );
}

function Models({ report }: { report: AgentUsageReport }) {
  const models = report.agents.flatMap((row) => row.models).sort((a, b) => b.tokens - a.tokens);
  if (models.length === 0) return null;
  const more = models.length - MAX_MODELS;
  return (
    <div className="insights-card" aria-label="Models used outside CoWork OS">
      <div className="insights-card-header">
        Models
        <span className="insights-card-header-sub">outside CoWork OS</span>
      </div>
      <ul className="insights-top-sessions">
        {models.slice(0, MAX_MODELS).map(({ model, tokens, cost }, index) => (
          <li key={`${model}-${index}`} className="insights-top-session">
            <span className="insights-top-session-text">
              <span className="insights-top-session-title" title={model}>
                {model}
              </span>
              <span className="insights-top-session-meta">{tokensText(tokens)}</span>
            </span>
            <span className="insights-top-session-value">
              {cost === null ? "price unknown" : formatUsageCost(cost)}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <div className="insights-top-session-meta">and {formatCount(more, "more model")}</div>
      )}
      <p className="insights-agents-note insights-agents-prices">
        API list prices. With a subscription you pay for the plan instead.
      </p>
    </div>
  );
}

export function AgentUsageView({
  state,
  allWorkspaces,
  report,
  loading,
  error,
  onEnable,
  onRefresh,
}: AgentUsageViewProps) {
  const names = state.agents.map((agent) => AGENT_USAGE_NAMES[agent]).join(" and ");
  const total = report?.agents.reduce((sum, row) => sum + agentUsageTokens(row.outside), 0) ?? 0;
  const own = report?.agents.filter((row) => row.inCowork.sessions > 0) ?? [];
  const ownSessions = own.reduce((sum, row) => sum + row.inCowork.sessions, 0);
  const ownTokens = own.reduce((sum, row) => sum + agentUsageTokens(row.inCowork), 0);
  const showModels = state.enabled && !error && report !== null && total > 0;

  return (
    <div className={`insights-two-col${showModels ? "" : " single"}`}>
      <div className="insights-card" aria-label={`${names} outside CoWork OS`}>
        <div className="insights-card-header">
          {names}
          <span className="insights-card-header-sub">
            outside CoWork OS{allWorkspaces ? "" : ", in this project's folder"}
          </span>
        </div>
        {!state.enabled ? (
          <>
            <p className="insights-agents-note">
              See how much you use {names} outside CoWork OS. CoWork OS takes the token counts,
              models and dates from the session records on this computer, and nothing you wrote. The
              numbers stay here.
            </p>
            {error && (
              <p className="insights-agents-note" role="alert">
                {error}
              </p>
            )}
            <div className="insights-agents-actions">
              <button
                type="button"
                className="button-secondary button-small"
                onClick={() => onEnable(true)}
              >
                Show usage
              </button>
            </div>
          </>
        ) : (
          <>
            {error ? (
              <p className="insights-agents-note" role="alert">
                {error}
              </p>
            ) : !report ? (
              <p className="insights-agents-note loading-note" role="status">
                Reading session records… The first time can take up to a minute.
              </p>
            ) : (
              <>
                {total > 0 ? (
                  <ul className="insights-agents">
                    {report.agents.map((row) => (
                      <AgentRow key={row.agent} row={row} total={total} />
                    ))}
                  </ul>
                ) : (
                  <p className="insights-agents-note">No use outside CoWork OS in this period.</p>
                )}
                {ownSessions > 0 && (
                  <p className="insights-agents-note">
                    Not included: {formatCount(ownSessions, "session")} that CoWork OS started, with{" "}
                    {tokensText(ownTokens)}.
                  </p>
                )}
                {gapsOf(report).map((gap) => (
                  <p key={gap} className="insights-agents-note">
                    {gap}
                  </p>
                ))}
              </>
            )}
            <div className="insights-agents-actions">
              <button
                type="button"
                className="insights-agents-action"
                disabled={loading}
                onClick={onRefresh}
              >
                {loading
                  ? "Reading…"
                  : error
                    ? "Try again"
                    : report?.partial === "time"
                      ? "Read the rest"
                      : "Refresh"}
              </button>
              <button
                type="button"
                className="insights-agents-action"
                onClick={() => onEnable(false)}
              >
                Turn off
              </button>
            </div>
          </>
        )}
      </div>
      {showModels && <Models report={report} />}
    </div>
  );
}

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );

/** Claude Code's and Codex's use outside CoWork. Nothing is read until the person asks for it. */
export function UsageInsightsAgentsSection({
  workspaceId,
  allWorkspaces,
  periodDays,
  range,
  onShowsUsage,
}: UsageInsightsAgentsSectionProps) {
  const [state, setState] = useState<AgentUsageState | null>(null);
  const [answer, setAnswer] = useState<{
    key: string;
    report?: AgentUsageReport;
    error?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const key = JSON.stringify([workspaceId, periodDays, range?.startMs, range?.endMs]);
  const enabled = state?.enabled === true;

  useEffect(() => {
    if (isBrowserHost() || typeof window.electronAPI?.getAgentUsageState !== "function") return;
    let current = true;
    window.electronAPI.getAgentUsageState().then(
      (next) => current && setState(next),
      () => {
        // A window that isn't the owner's has nothing to show here.
      },
    );
    return () => {
      current = false;
    };
  }, []);

  const read = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const report = await window.electronAPI.readAgentUsage({
        workspaceId,
        periodDays,
        ...(range ? { range } : {}),
      });
      if (request.current === id) setAnswer({ key, report });
    } catch (error) {
      if (request.current === id) setAnswer({ key, error: messageOf(error) });
    } finally {
      if (request.current === id) setLoading(false);
    }
  }, [key, workspaceId, periodDays, range]);

  useEffect(() => {
    if (enabled) void read();
  }, [enabled, read]);

  useEffect(() => onShowsUsage(enabled), [enabled, onShowsUsage]);

  const enable = async (next: boolean) => {
    // An answer that is still on its way must not come back after turning it off.
    request.current += 1;
    setLoading(false);
    setAnswer(null);
    try {
      setState(await window.electronAPI.enableAgentUsage(next));
    } catch (error) {
      setAnswer({ key, error: messageOf(error) });
    }
  };

  if (!state || state.agents.length === 0) return null;
  const shown = answer?.key === key ? answer : null;
  return (
    <AgentUsageView
      state={state}
      allWorkspaces={allWorkspaces}
      report={shown?.report ?? null}
      loading={loading}
      error={shown?.error ?? null}
      onEnable={(next) => void enable(next)}
      onRefresh={() => void read()}
    />
  );
}
