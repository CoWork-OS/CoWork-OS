import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getLlmProviderDisplayName } from "../../shared/llmProviderDisplay";
import { useTranslation } from "../i18n/useTranslation";

export interface LlmSummaryProps {
  totalLlmCalls: number;
  totalCost: number;
  chargeableCallRate: number | null;
  avgTokensPerCall: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  cacheReadRate: number | null;
  distinctTaskCount: number;
  /** Calls whose model has no known price; their cost is not in totalCost. */
  unpricedCallCount?: number;
}

export interface RequestDayRow {
  dateKey: string;
  llmCalls: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface ProviderSlice {
  provider: string;
  calls: number;
  distinctTasks: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  percent: number;
}

export interface CostByModelRow {
  model: string;
  cost: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  distinctTasks: number;
  /** False when some calls used a model without a known price. */
  costKnown?: boolean;
}

function formatModelCost(row: CostByModelRow, unknownLabel: string): string {
  if (row.costKnown === false) {
    return row.cost > 0 ? `$${row.cost.toFixed(4)}+` : unknownLabel;
  }
  return `$${row.cost.toFixed(4)}`;
}

export interface JevUsageSummaryProps {
  totalJevCalls: number;
  successfulCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalReportedCost: number;
  avgLatencyMs: number | null;
  cacheHitRate: number | null;
  distinctTaskCount: number;
  byPurpose: Array<{
    purpose: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    reportedCost: number;
  }>;
}

const CHART_COLORS = ["#3b82f6", "#14b8a6", "#22c55e", "#f59e0b", "#a855f7", "#ec4899"];

function formatDayLabel(dateKey: string): string {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

const tooltipProps = {
  contentStyle: {
    backgroundColor: "var(--color-bg-elevated, rgba(28, 28, 32, 0.96))",
    border: "1px solid var(--color-border, rgba(255,255,255,0.12))",
    borderRadius: 8,
    fontSize: 12,
  },
};

export interface UsageInsightsLlmSectionProps {
  llmSummary: LlmSummaryProps;
  llmSuccessRate: number | null;
  requestsByDay: RequestDayRow[];
  providerBreakdown: ProviderSlice[];
  costByModel: CostByModelRow[];
  jevSummary?: JevUsageSummaryProps;
}

export function UsageInsightsLlmSection({
  llmSummary: ls,
  llmSuccessRate,
  requestsByDay,
  providerBreakdown,
  costByModel,
  jevSummary,
}: UsageInsightsLlmSectionProps) {
  const { t, language } = useTranslation();
  const hasLlmUsage = ls.totalLlmCalls > 0;

  const dailyRows = requestsByDay.map((d) => ({
    ...d,
    label: formatDayLabel(d.dateKey),
    avgCostPerCall: d.llmCalls > 0 ? d.cost / d.llmCalls : 0,
  }));

  const byModelChart = [...costByModel]
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 12)
    .map((m) => ({
      name: m.model.length > 40 ? `${m.model.slice(0, 38)}\u2026` : m.model,
      calls: m.calls,
    }));
  const maxModelCalls = byModelChart.length ? Math.max(...byModelChart.map((r) => r.calls), 1) : 1;

  const pieData = providerBreakdown
    .filter((p) => p.calls > 0)
    .map((p) => ({
      name: getLlmProviderDisplayName(p.provider),
      value: ls.totalCost > 0 ? p.cost : p.calls,
      percent: p.percent,
    }));

  const tableRows = [...costByModel].sort((a, b) => b.calls - a.calls).slice(0, 15);
  const providerTableRows = [...providerBreakdown].slice(0, 12);

  const chargeablePct =
    ls.chargeableCallRate !== null ? `${ls.chargeableCallRate.toFixed(1)}%` : "\u2014";
  const successPct = llmSuccessRate !== null ? `${llmSuccessRate.toFixed(1)}%` : "\u2014";
  const cachePct =
    ls.totalCachedTokens > 0 && ls.cacheReadRate !== null
      ? `${ls.cacheReadRate.toFixed(1)}%`
      : "\u2014";

  return (
    <div className="insights-llm-section" lang={language}>
      <h3 className="insights-llm-section-title">{t("settings.usageInsights.llm.heading")}</h3>
      <p className="insights-llm-section-hint">{t("settings.usageInsights.llm.successHint")}</p>
      {(ls.unpricedCallCount ?? 0) > 0 && (
        <p className="insights-llm-section-hint">
          {t("settings.usageInsights.llm.unpricedCalls", {
            count: ls.unpricedCallCount ?? 0,
            callWord:
              ls.unpricedCallCount === 1
                ? t("settings.usageInsights.llm.callSingular")
                : t("settings.usageInsights.llm.callPlural"),
          })}
        </p>
      )}

      <div className="insights-llm-kpi-grid">
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">{ls.totalLlmCalls}</div>
          <div className="insights-hero-label">{t("settings.usageInsights.llm.kpiLlmCalls")}</div>
        </div>
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">{chargeablePct}</div>
          <div className="insights-hero-label">
            {t("settings.usageInsights.llm.kpiChargeableCalls")}
          </div>
        </div>
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">{successPct}</div>
          <div className="insights-hero-label">
            {t("settings.usageInsights.llm.kpiLlmCallSuccess")}
          </div>
        </div>
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">{ls.distinctTaskCount}</div>
          <div className="insights-hero-label">
            {t("settings.usageInsights.llm.kpiTasksWithLlm")}
          </div>
        </div>
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">
            {ls.avgTokensPerCall !== null ? formatTokens(ls.avgTokensPerCall) : "\u2014"}
          </div>
          <div className="insights-hero-label">
            {t("settings.usageInsights.llm.kpiAvgTokensPerCall")}
          </div>
        </div>
        <div className="insights-hero-card insights-llm-kpi-card">
          <div className="insights-hero-value">{cachePct}</div>
          <div className="insights-hero-label">{t("settings.usageInsights.llm.kpiCacheRead")}</div>
          {ls.totalCachedTokens === 0 && (
            <div className="insights-hero-sub">{t("settings.usageInsights.llm.noCacheData")}</div>
          )}
        </div>
      </div>

      {jevSummary && jevSummary.totalJevCalls > 0 && (
        <div className="insights-card" style={{ marginTop: 16 }}>
          <div className="insights-card-header">{t("settings.usageInsights.llm.jevHeading")}</div>
          <div className="insights-card-header-sub">
            {t("settings.usageInsights.llm.jevSubtitle")}
          </div>
          <div className="insights-llm-kpi-grid">
            <div className="insights-hero-card insights-llm-kpi-card">
              <div className="insights-hero-value">{jevSummary.totalJevCalls}</div>
              <div className="insights-hero-label">
                {t("settings.usageInsights.llm.jevDecisions")}
              </div>
            </div>
            <div className="insights-hero-card insights-llm-kpi-card">
              <div className="insights-hero-value">
                {formatTokens(jevSummary.totalInputTokens + jevSummary.totalOutputTokens)}
              </div>
              <div className="insights-hero-label">{t("settings.usageInsights.llm.jevTokens")}</div>
            </div>
            <div className="insights-hero-card insights-llm-kpi-card">
              <div className="insights-hero-value">{jevSummary.totalReportedCost.toFixed(6)}</div>
              <div className="insights-hero-label">
                {t("settings.usageInsights.llm.jevReportedCost")}
              </div>
            </div>
            <div className="insights-hero-card insights-llm-kpi-card">
              <div className="insights-hero-value">
                {jevSummary.avgLatencyMs !== null
                  ? `${Math.round(jevSummary.avgLatencyMs)} ms`
                  : "\u2014"}
              </div>
              <div className="insights-hero-label">
                {t("settings.usageInsights.llm.jevAvgLatency")}
              </div>
            </div>
          </div>
          {jevSummary.byPurpose.length > 0 && (
            <div className="insights-runtime-section-label">
              {t("settings.usageInsights.llm.decisionsByPurpose")}
            </div>
          )}
          {jevSummary.byPurpose.slice(0, 8).map((row) => (
            <div className="insights-bar-row" key={row.purpose}>
              <span className="insights-bar-label" style={{ minWidth: 160 }}>
                {row.purpose}
              </span>
              <span className="insights-bar-value">
                {t("settings.usageInsights.llm.callsValue", { count: row.calls })}
              </span>
            </div>
          ))}
        </div>
      )}

      {!hasLlmUsage && (
        <div className="insights-card insights-llm-empty-banner" role="status">
          <p className="insights-llm-empty-title">{t("settings.usageInsights.llm.emptyTitle")}</p>
          <p className="insights-llm-empty-body">{t("settings.usageInsights.llm.emptyBody")}</p>
        </div>
      )}

      {!hasLlmUsage ? null : (
        <>
          <div className="insights-two-col insights-chart-row">
            <div className="insights-card insights-chart-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.llm.callsByDay")}
              </div>
              <div className="insights-chart-wrap">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailyRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--color-border, rgba(255,255,255,0.08))"
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      allowDecimals={false}
                    />
                    <Tooltip {...tooltipProps} />
                    <Bar
                      dataKey="llmCalls"
                      fill="#3b82f6"
                      name={t("settings.usageInsights.llm.calls")}
                      radius={[4, 4, 0, 0]}
                    >
                      <LabelList
                        dataKey="llmCalls"
                        position="top"
                        fontSize={10}
                        fill="var(--color-text-muted, #888)"
                        formatter={(value) => (Number(value ?? 0) > 0 ? String(value ?? "") : "")}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="insights-card insights-chart-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.llm.costTrend")}
              </div>
              <div className="insights-card-header-sub">
                {t("settings.usageInsights.llm.costTrendSub")}
              </div>
              <div className="insights-chart-wrap">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={dailyRows}
                    margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--color-border, rgba(255,255,255,0.08))"
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      yAxisId="left"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      tickFormatter={(v) => `$${Number(v).toFixed(2)}`}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      tickFormatter={(v) => `$${Number(v).toFixed(3)}`}
                    />
                    <Tooltip
                      {...tooltipProps}
                      formatter={(value, name) => {
                        const numericValue = Number(value ?? 0);
                        const label = String(name ?? "");
                        if (label === t("settings.usageInsights.llm.dailyCost"))
                          return [`$${numericValue.toFixed(4)}`, label];
                        if (label === t("settings.usageInsights.llm.avgCostPerCall"))
                          return [`$${numericValue.toFixed(4)}`, label];
                        return [value ?? "", label];
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="cost"
                      name={t("settings.usageInsights.llm.dailyCost")}
                      stroke="#3b82f6"
                      dot={false}
                      strokeWidth={2}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="avgCostPerCall"
                      name={t("settings.usageInsights.llm.avgCostPerCall")}
                      stroke="#14b8a6"
                      dot={false}
                      strokeWidth={2}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="insights-two-col insights-chart-row">
            <div className="insights-card insights-chart-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.llm.callsByModel")}
              </div>
              <div className="insights-chart-wrap insights-chart-wrap-tall">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={byModelChart}
                    margin={{ top: 8, right: 28, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--color-border, rgba(255,255,255,0.08))"
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      allowDecimals={false}
                      domain={[0, maxModelCalls]}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={132}
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                    />
                    <Tooltip {...tooltipProps} />
                    <Bar
                      dataKey="calls"
                      fill="#3b82f6"
                      name={t("settings.usageInsights.llm.calls")}
                      radius={[0, 4, 4, 0]}
                    >
                      <LabelList
                        dataKey="calls"
                        position="right"
                        fontSize={10}
                        fill="var(--color-text-muted, #888)"
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="insights-card insights-chart-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.llm.providerShare")}
                <span className="insights-card-header-sub">
                  {ls.totalCost > 0
                    ? t("settings.usageInsights.llm.shareOfCost")
                    : t("settings.usageInsights.llm.shareOfCalls")}
                </span>
              </div>
              <div className="insights-chart-wrap">
                {pieData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                      <Pie
                        data={pieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius="48%"
                        outerRadius="72%"
                        paddingAngle={1}
                      >
                        {pieData.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip {...tooltipProps} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="insights-chart-empty">
                    {t("settings.usageInsights.llm.noProviderData")}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="insights-card insights-chart-card insights-model-table-card">
            <div className="insights-card-header">
              {t("settings.usageInsights.llm.modelBreakdown")}
            </div>
            <div className="insights-table-wrap">
              <table className="insights-data-table">
                <thead>
                  <tr>
                    <th>{t("settings.usageInsights.llm.tableModel")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableCalls")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableTasks")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableCost")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableInTok")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableOutTok")}</th>
                    <th className="num">{t("settings.usageInsights.llm.tableCache")}</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((row) => (
                    <tr key={row.model}>
                      <td className="insights-table-model" title={row.model}>
                        {row.model}
                      </td>
                      <td className="num">{row.calls}</td>
                      <td className="num">{row.distinctTasks}</td>
                      <td className="num">
                        {formatModelCost(row, t("settings.usageInsights.llm.unknown"))}
                      </td>
                      <td className="num">{formatTokens(row.inputTokens)}</td>
                      <td className="num">{formatTokens(row.outputTokens)}</td>
                      <td className="num">{formatTokens(row.cachedTokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {providerTableRows.length > 0 && (
            <div className="insights-card insights-chart-card insights-model-table-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.llm.providerBreakdown")}
              </div>
              <div className="insights-table-wrap">
                <table className="insights-data-table">
                  <thead>
                    <tr>
                      <th>{t("settings.usageInsights.llm.tableProvider")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableCalls")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableTasks")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableCost")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableInTok")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableOutTok")}</th>
                      <th className="num">{t("settings.usageInsights.llm.tableCache")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {providerTableRows.map((row) => (
                      <tr key={row.provider}>
                        <td
                          className="insights-table-model"
                          title={getLlmProviderDisplayName(row.provider)}
                        >
                          {getLlmProviderDisplayName(row.provider)}
                        </td>
                        <td className="num">{row.calls}</td>
                        <td className="num">{row.distinctTasks}</td>
                        <td className="num">${row.cost.toFixed(4)}</td>
                        <td className="num">{formatTokens(row.inputTokens)}</td>
                        <td className="num">{formatTokens(row.outputTokens)}</td>
                        <td className="num">{formatTokens(row.cachedTokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
