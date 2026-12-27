import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { messageFeedbackReasonLabel } from "../../shared/message-feedback-reasons";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import type { Workspace } from "../../shared/types";
import type { UsageSessionBreakdown } from "../../shared/usageSessionBreakdown";
import {
  usageInsightsDayCount,
  usageInsightsRangeFromDates,
  type UsageInsightsDateRange,
} from "../../shared/usageInsightsDates";
import { formatUsageCount, usageLineValue } from "./usageInsightsFormatting";
import { UsageInsightsLlmSection } from "./UsageInsightsLlmSection";
import { PilotReport } from "./PilotReport";
import { UsageInsightsOverview } from "./UsageInsightsOverview";
import { UsageInsightsSessionsSection } from "./UsageInsightsSessionsSection";
import {
  DEFAULT_USAGE_INSIGHTS_PERIOD_PRESET,
  getVisibleUsageInsightsPeriodPresets,
  type UsageInsightsPeriodPreset,
} from "./usageInsightsPeriods";

interface TaskMetrics {
  totalCreated: number;
  completed: number;
  failed: number;
  cancelled: number;
  avgCompletionTimeMs: number | null;
}

interface CostByModelRow {
  model: string;
  cost: number;
  calls: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  distinctTasks?: number;
  costKnown?: boolean;
}

interface CostMetrics {
  totalCost: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  costByModel: CostByModelRow[];
}

interface LlmSummary {
  totalLlmCalls: number;
  totalCost: number;
  chargeableCallRate: number | null;
  avgTokensPerCall: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  cacheReadRate: number | null;
  distinctTaskCount: number;
  unpricedCallCount?: number;
}

interface JevSummary {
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

interface RequestDayRow {
  dateKey: string;
  llmCalls: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface ProviderSlice {
  provider: string;
  calls: number;
  distinctTasks: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  percent: number;
}

interface ExecutionMetrics {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalLlmCalls: number;
  avgTokensPerLlmCall: number | null;
  avgTokensPerTask: number | null;
  outputInputRatio: number | null;
  totalToolCalls: number;
  totalToolResults: number;
  toolErrors: number;
  toolBlocked: number;
  toolWarnings: number;
  toolCompletionRate: number | null;
  uniqueTools: number;
  topTools: Array<{ tool: string; calls: number; errors: number }>;
}

interface ActivityPattern {
  tasksByDayOfWeek: number[];
  tasksByHour: number[];
  mostActiveDay: string;
  mostActiveHour: number;
}

interface AwuMetrics {
  awuCount: number;
  totalTokens: number;
  totalCost: number;
  tokensPerAwu: number | null;
  costPerAwu: number | null;
  awuPerDollar: number | null;
  verifiedCount?: number;
  verifiedByContractCount?: number;
  partialCount?: number;
  needsUserActionCount?: number;
  costPerVerifiedAwu?: number | null;
  interventions?: {
    approvalDecisions: number;
    inputAnswers: number;
    steeringMessages: number;
    humanInterventions: number;
    providerEscalations: number;
    reworkRuns: number;
    perCompletedUnit: number | null;
  };
  byDay: Array<{
    dateKey: string;
    awuCount: number;
    totalTokens: number;
    totalCost: number;
    tokensPerAwu: number | null;
    costPerAwu: number | null;
    verifiedCount?: number;
    costPerVerifiedAwu?: number | null;
  }>;
  trend: {
    previousAwuCount: number;
    previousTokensPerAwu: number | null;
    previousCostPerAwu: number | null;
    tokensPerAwuChange: number | null;
    costPerAwuChange: number | null;
    costPerVerifiedAwuChange?: number | null;
  };
}

interface UsageInsightsData {
  periodStart: number;
  periodEnd: number;
  workspaceId: string | null;
  generatedAt: number;
  taskMetrics: TaskMetrics;
  costMetrics: CostMetrics;
  executionMetrics: ExecutionMetrics;
  activityPattern: ActivityPattern;
  topSkills: Array<{ skill: string; count: number }>;
  awuMetrics: AwuMetrics;
  formatted: string;
  llmSuccessRate?: number | null;
  llmSummary?: LlmSummary;
  jevSummary?: JevSummary;
  sessionUsage?: UsageSessionBreakdown;
  requestsByDay?: RequestDayRow[];
  providerBreakdown?: ProviderSlice[];
  personaMetrics?: Array<{
    personaId: string;
    personaName: string;
    total: number;
    completed: number;
    failed: number;
    cancelled: number;
    successRate: number;
    avgCompletionTimeMs: number | null;
    avgAttempts: number | null;
    totalCost: number;
  }>;
  feedbackMetrics?: {
    totalFeedback: number;
    accepted: number;
    rejected: number;
    satisfactionRate: number | null;
    topRejectionReasons: Array<{ reason: string; count: number }>;
  };
  retryMetrics?: {
    avgAttempts: number | null;
    retriedTasks: number;
    retriedRate: number | null;
    maxAttempts: number;
  };
}

interface UsageInsightsPanelProps {
  workspaceId?: string;
  /** Opens a session from the Top sessions list. */
  onOpenTask?: (taskId: string) => void;
}

const PERIOD_LABEL_KEYS: Record<UsageInsightsPeriodPreset, CatalogStringKey> = {
  1: "settings.usageInsights.periods.1d",
  7: "settings.usageInsights.periods.7d",
  14: "settings.usageInsights.periods.14d",
  30: "settings.usageInsights.periods.30d",
  90: "settings.usageInsights.periods.90d",
  180: "settings.usageInsights.periods.6mo",
  365: "settings.usageInsights.periods.1y",
  custom: "settings.usageInsights.periods.custom",
};

function formatDuration(ms: number | null): string {
  if (ms === null) return "\u2014";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDayLabel(dateKey: string, language: SupportedLanguage): string {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d).toLocaleDateString(language, { day: "2-digit", month: "short" });
}

function formatChartCurrency(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(4)}`;
}

function MiniBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="insights-bar-track">
      <div className="insights-bar-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

interface PackSkillMap {
  packName: string;
  packIcon: string;
  skills: Array<{ skill: string; count: number }>;
  totalUsage: number;
}

interface PluginPackSummary {
  displayName: string;
  icon?: string | null;
  skills: Array<{ id: string; name: string }>;
}

interface OverviewLoadState {
  workspaceId: string;
  data: UsageInsightsData;
}

type ReportLoadState = { key: string } & (
  | { status: "loading" }
  | { status: "ready"; data: UsageInsightsData }
  | { status: "error"; message: string }
);

const ALL_WORKSPACES = "__all__";
const OVERVIEW_PERIOD_DAYS = 365;

const chartTooltipProps = {
  contentStyle: {
    backgroundColor: "var(--color-bg-elevated, rgba(28, 28, 32, 0.96))",
    border: "1px solid var(--color-border, rgba(255,255,255,0.12))",
    borderRadius: 8,
    fontSize: 12,
  },
};

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isValidWorkspaceId(id: string | undefined): id is string {
  return !!id && (id === ALL_WORKSPACES || !id.startsWith("__temp_workspace__"));
}

function usageReportKey(workspaceId: string, periodDays: number, range?: UsageInsightsDateRange) {
  return JSON.stringify([workspaceId, periodDays, range?.startMs, range?.endMs]);
}

export function UsageInsightsPanel({
  workspaceId: initialWorkspaceId,
  onOpenTask,
}: UsageInsightsPanelProps) {
  const { t, language } = useTranslation();
  const DAY_NAMES = [
    t("settings.usageInsights.panel.daySun"),
    t("settings.usageInsights.panel.dayMon"),
    t("settings.usageInsights.panel.dayTue"),
    t("settings.usageInsights.panel.dayWed"),
    t("settings.usageInsights.panel.dayThu"),
    t("settings.usageInsights.panel.dayFri"),
    t("settings.usageInsights.panel.daySat"),
  ];
  const [report, setReport] = useState<ReportLoadState | null>(null);
  const [overviewData, setOverviewData] = useState<OverviewLoadState | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<UsageInsightsPeriodPreset>(
    DEFAULT_USAGE_INSIGHTS_PERIOD_PRESET,
  );
  const [customStart, setCustomStart] = useState(() =>
    toISODate(new Date(Date.now() - 30 * 86_400_000)),
  );
  const [customEnd, setCustomEnd] = useState(() => toISODate(new Date()));
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const customPickerRef = useRef<HTMLDivElement>(null);
  const [awuLineMetric, setAwuLineMetric] = useState<"tokens" | "cost">("tokens");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(ALL_WORKSPACES);
  const [workspacesLoading, setWorkspacesLoading] = useState(true);
  const [dataAgeDays, setDataAgeDays] = useState<number | null>(null);
  const [pluginPacks, setPluginPacks] = useState<PluginPackSummary[]>([]);
  const cacheRef = useRef(new Map<string, UsageInsightsData>());
  const requestSeqRef = useRef(0);
  const overviewRequestSeqRef = useRef(0);

  const customRange = useMemo(
    () => usageInsightsRangeFromDates(customStart, customEnd),
    [customStart, customEnd],
  );
  const range = selectedPreset === "custom" ? (customRange ?? undefined) : undefined;
  const invalidCustomRange = selectedPreset === "custom" && !customRange;
  const periodDays =
    selectedPreset === "custom"
      ? customRange
        ? usageInsightsDayCount(customRange)
        : 1
      : selectedPreset;

  const visiblePresets = useMemo(
    () => getVisibleUsageInsightsPeriodPresets(dataAgeDays),
    [dataAgeDays],
  );

  useEffect(() => {
    if (selectedPreset === "custom") return;
    const stillVisible = visiblePresets.some(({ value }) => value === selectedPreset);
    if (!stillVisible) {
      const largest = visiblePresets.filter(({ value }) => value !== "custom").pop();
      if (largest) {
        setSelectedPreset(largest.value as Exclude<UsageInsightsPeriodPreset, "custom">);
      }
    }
  }, [visiblePresets, selectedPreset]);

  const workspaceId = selectedWorkspaceId;
  const reportKey = invalidCustomRange ? null : usageReportKey(workspaceId, periodDays, range);
  const activeReport = report?.key === reportKey ? report : null;
  const data = activeReport?.status === "ready" ? activeReport.data : null;

  const loadWorkspaces = useCallback(async () => {
    try {
      setWorkspacesLoading(true);
      const loaded = await window.electronAPI.listWorkspaces();
      const nonTemp = loaded.filter((w) => !w.id.startsWith("__temp_workspace__"));
      setWorkspaces(nonTemp);
      // Keep current selection if valid; default to "All Workspaces"
      setSelectedWorkspaceId((prev) => {
        if (prev === ALL_WORKSPACES) return ALL_WORKSPACES;
        if (prev && nonTemp.some((w) => w.id === prev)) return prev;
        return ALL_WORKSPACES;
      });
    } catch {
      setWorkspaces([]);
    } finally {
      setWorkspacesLoading(false);
    }
  }, [initialWorkspaceId]);

  const load = useCallback(async () => {
    if (!isValidWorkspaceId(workspaceId)) return;
    const requestId = ++requestSeqRef.current;
    if (!reportKey) return;
    const cached = cacheRef.current.get(reportKey);
    setReport(
      cached
        ? { key: reportKey, status: "ready", data: cached }
        : { key: reportKey, status: "loading" },
    );
    try {
      const result = await window.electronAPI.getUsageInsights(workspaceId, periodDays, range);
      if (requestSeqRef.current !== requestId) return;
      cacheRef.current.set(reportKey, result);
      setReport({ key: reportKey, status: "ready", data: result });
    } catch (err: unknown) {
      if (requestSeqRef.current !== requestId) return;
      setReport({
        key: reportKey,
        status: "error",
        message:
          err instanceof Error
            ? err.message
            : translate(getLanguage(), "settings.usageInsights.panel.failedToLoad"),
      });
    }
  }, [workspaceId, periodDays, range, reportKey]);

  const loadOverview = useCallback(async () => {
    if (!isValidWorkspaceId(workspaceId)) return;
    const requestId = ++overviewRequestSeqRef.current;
    const cacheKey = usageReportKey(workspaceId, OVERVIEW_PERIOD_DAYS);
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setOverviewData({ workspaceId, data: cached });
      setOverviewError(null);
      setOverviewLoading(false);
      return;
    }
    setOverviewLoading(true);
    setOverviewError(null);
    setOverviewData((current) => (current?.workspaceId === workspaceId ? current : null));
    try {
      const result = await window.electronAPI.getUsageInsights(workspaceId, OVERVIEW_PERIOD_DAYS);
      if (overviewRequestSeqRef.current !== requestId) return;
      if (!cacheRef.current.has(cacheKey)) cacheRef.current.set(cacheKey, result);
      setOverviewData({ workspaceId, data: result });
    } catch (err: unknown) {
      if (overviewRequestSeqRef.current === requestId) {
        setOverviewError(
          err instanceof Error
            ? err.message
            : translate(getLanguage(), "settings.usageInsights.panel.failedToLoadOverview"),
        );
        setOverviewData((current) => (current?.workspaceId === workspaceId ? current : null));
      }
    } finally {
      if (overviewRequestSeqRef.current === requestId) {
        setOverviewLoading(false);
      }
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!showCustomPicker) return;
    function handleClickOutside(e: MouseEvent) {
      if (customPickerRef.current && !customPickerRef.current.contains(e.target as Node)) {
        setShowCustomPicker(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showCustomPicker]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    if (!isValidWorkspaceId(workspaceId)) return;
    let cancelled = false;
    (async () => {
      try {
        const earliest = await window.electronAPI.getUsageInsightsEarliest(workspaceId);
        if (cancelled) return;
        if (earliest !== null) {
          const age = Math.ceil((Date.now() - earliest) / 86_400_000);
          setDataAgeDays(age);
        } else {
          setDataAgeDays(null);
        }
      } catch {
        setDataAgeDays(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const packs = await window.electronAPI.listPluginPacks();
        if (cancelled) return;
        setPluginPacks(Array.isArray(packs) ? (packs as PluginPackSummary[]) : []);
      } catch {
        setPluginPacks([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isValidWorkspaceId(workspaceId) || selectedPreset === "custom") return;
    const numericPresets: Array<Exclude<UsageInsightsPeriodPreset, "custom">> = visiblePresets
      .filter(
        (
          preset,
        ): preset is {
          value: Exclude<UsageInsightsPeriodPreset, "custom">;
          label: string;
        } => typeof preset.value === "number",
      )
      .map((preset) => preset.value);
    const selectedPeriodDays = periodDays as Exclude<UsageInsightsPeriodPreset, "custom">;
    const selectedIndex = numericPresets.indexOf(selectedPeriodDays);
    const adjacent = [numericPresets[selectedIndex - 1], numericPresets[selectedIndex + 1]].filter(
      (value): value is Exclude<UsageInsightsPeriodPreset, "custom"> => value !== undefined,
    );
    for (const preset of adjacent) {
      const cacheKey = usageReportKey(workspaceId, preset);
      if (cacheRef.current.has(cacheKey)) continue;
      void window.electronAPI
        .getUsageInsights(workspaceId, preset)
        .then((result) => {
          if (!cacheRef.current.has(cacheKey)) cacheRef.current.set(cacheKey, result);
        })
        .catch(() => {
          // Ignore prefetch failures.
        });
    }
  }, [workspaceId, periodDays, selectedPreset, visiblePresets]);

  const packAnalytics = useMemo(() => {
    if (!data || data.topSkills.length === 0 || pluginPacks.length === 0) return [];

    const skillToPack = new Map<string, { packName: string; packIcon: string }>();
    for (const p of pluginPacks) {
      for (const s of p.skills || []) {
        skillToPack.set(s.id, { packName: p.displayName, packIcon: p.icon || "\uD83D\uDCE6" });
        skillToPack.set(s.name, { packName: p.displayName, packIcon: p.icon || "\uD83D\uDCE6" });
      }
    }

    const packMap = new Map<string, PackSkillMap>();
    for (const s of data.topSkills) {
      const packInfo = skillToPack.get(s.skill);
      const key = packInfo?.packName || t("settings.usageInsights.panel.other");
      if (!packMap.has(key)) {
        packMap.set(key, {
          packName: key,
          packIcon: packInfo?.packIcon || "\u26A1",
          skills: [],
          totalUsage: 0,
        });
      }
      const entry = packMap.get(key)!;
      entry.skills.push(s);
      entry.totalUsage += s.count;
    }
    return Array.from(packMap.values()).sort((a, b) => b.totalUsage - a.totalUsage);
  }, [data, pluginPacks, language]);

  if (workspacesLoading) {
    return (
      <div className="settings-panel insights-panel" lang={language}>
        <h2>{t("settings.usageInsights.panel.heading")}</h2>
        <p className="settings-description">
          {t("settings.usageInsights.panel.loadingWorkspaces")}
        </p>
      </div>
    );
  }

  if (workspaces.length === 0) {
    return (
      <div className="settings-panel insights-panel" lang={language}>
        <h2>{t("settings.usageInsights.panel.heading")}</h2>
        <p className="settings-description">{t("settings.usageInsights.panel.noWorkspaces")}</p>
      </div>
    );
  }

  if (!isValidWorkspaceId(workspaceId)) {
    return (
      <div className="settings-panel insights-panel" lang={language}>
        <h2>{t("settings.usageInsights.panel.heading")}</h2>
        <p className="settings-description">{t("settings.usageInsights.panel.selectWorkspace")}</p>
      </div>
    );
  }

  const tm = data?.taskMetrics;
  const cm = data?.costMetrics;
  const em = data?.executionMetrics;
  const ap = data?.activityPattern;
  const awu = data?.awuMetrics;
  const personaMetrics = data?.personaMetrics ?? [];
  const feedbackMetrics = data?.feedbackMetrics;
  const retryMetrics = data?.retryMetrics;
  const modelRows = cm?.costByModel ?? [];
  const hasModelCost = modelRows.some((m) => m.cost > 0);
  const modelBarMax =
    modelRows.length === 0
      ? 1
      : hasModelCost
        ? Math.max(...modelRows.map((m) => m.cost))
        : Math.max(...modelRows.map((m) => m.calls), 1);
  const hasAwuCard = !!(awu && awu.awuCount > 0);
  const maxDayTasks = ap ? Math.max(...ap.tasksByDayOfWeek, 1) : 1;
  const maxHourTasks = ap ? Math.max(...ap.tasksByHour, 1) : 1;
  const successRate =
    tm && tm.totalCreated > 0 ? Math.round((tm.completed / tm.totalCreated) * 100) : 0;
  const awuLineMetricLabel =
    awuLineMetric === "tokens"
      ? t("settings.usageInsights.panel.awuLineMetricTokens")
      : t("settings.usageInsights.panel.awuLineMetricCost");
  const awuDailyRows = (awu?.byDay || []).map((row) => ({
    ...row,
    label: formatDayLabel(row.dateKey, language),
    lineValue: usageLineValue(row, awuLineMetric),
  }));
  const activeOverviewData = overviewData?.workspaceId === workspaceId ? overviewData.data : null;
  const overview = activeOverviewData ?? (periodDays >= OVERVIEW_PERIOD_DAYS ? data : null);
  const overviewPeriodLabel = activeOverviewData
    ? t("settings.usageInsights.panel.last12Months")
    : t("settings.usageInsights.panel.currentPeriod");

  return (
    <div className="settings-panel insights-panel" lang={language}>
      {overview && (
        <UsageInsightsOverview
          totalTokens={overview.executionMetrics.totalTokens}
          avgTaskTimeMs={overview.taskMetrics.avgCompletionTimeMs}
          requestsByDay={overview.requestsByDay ?? []}
          periodLabel={overviewPeriodLabel}
        />
      )}
      {!overview && overviewLoading && (
        <div className="insights-overview-status">
          {t("settings.usageInsights.panel.loadingOverview")}
        </div>
      )}
      {overviewError && !activeOverviewData && (
        <div className="insights-overview-status">
          <span>{t("settings.usageInsights.panel.couldNotLoadOverview")}</span>
          <button
            type="button"
            className="insights-overview-status-btn"
            onClick={() => void loadOverview()}
          >
            {t("settings.usageInsights.panel.retry")}
          </button>
        </div>
      )}

      {/* Header with workspace and period inline */}
      <div className="insights-header">
        <div className="insights-header-left">
          <h2>{t("settings.usageInsights.panel.heading")}</h2>
          <div className="insights-header-controls">
            <select
              value={selectedWorkspaceId}
              onChange={(e) =>
                startTransition(() => {
                  setSelectedWorkspaceId(e.target.value);
                })
              }
              className="insights-workspace-select"
              aria-label={t("settings.usageInsights.panel.workspaceAria")}
            >
              <option value={ALL_WORKSPACES}>
                {t("settings.usageInsights.panel.allWorkspaces")}
              </option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <div className="insights-period-filter">
              {visiblePresets.map(({ value }) => {
                const label = t(PERIOD_LABEL_KEYS[value]);
                return value === "custom" ? (
                  <div key="custom" className="insights-period-custom-wrap" ref={customPickerRef}>
                    <button
                      type="button"
                      className={`insights-period-btn${selectedPreset === "custom" ? " active" : ""}`}
                      onClick={() => {
                        if (selectedPreset === "custom") {
                          setShowCustomPicker((v) => !v);
                        } else {
                          startTransition(() => {
                            setSelectedPreset("custom");
                          });
                          setShowCustomPicker(true);
                        }
                      }}
                    >
                      {selectedPreset === "custom" ? `${customStart} – ${customEnd}` : label}
                    </button>
                    {showCustomPicker && (
                      <div className="insights-custom-picker">
                        <label className="insights-custom-picker-label">
                          {t("settings.usageInsights.panel.from")}
                          <input
                            type="date"
                            className="insights-custom-picker-input"
                            value={customStart}
                            max={customEnd}
                            onChange={(e) => setCustomStart(e.target.value)}
                          />
                        </label>
                        <label className="insights-custom-picker-label">
                          {t("settings.usageInsights.panel.to")}
                          <input
                            type="date"
                            className="insights-custom-picker-input"
                            value={customEnd}
                            min={customStart}
                            max={toISODate(new Date())}
                            onChange={(e) => setCustomEnd(e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="insights-period-btn active insights-custom-picker-apply"
                          disabled={invalidCustomRange}
                          onClick={() => setShowCustomPicker(false)}
                        >
                          {t("settings.usageInsights.panel.apply")}
                        </button>
                        {invalidCustomRange && (
                          <p role="alert">{t("settings.usageInsights.panel.invalidDateRange")}</p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    key={value}
                    type="button"
                    className={`insights-period-btn${selectedPreset === value ? " active" : ""}`}
                    onClick={() => {
                      startTransition(() => {
                        setSelectedPreset(value);
                      });
                      setShowCustomPicker(false);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {reportKey !== null && (!activeReport || activeReport.status === "loading") && (
        <p className="settings-description" role="status">
          {t("settings.usageInsights.panel.loadingReport")}
        </p>
      )}
      {activeReport?.status === "error" && (
        <div>
          <p
            className="settings-description"
            role="alert"
            style={{ color: "var(--color-error, #ef4444)" }}
          >
            {activeReport.message}
          </p>
          <button type="button" className="button-secondary" onClick={load}>
            {t("settings.usageInsights.panel.retry")}
          </button>
        </div>
      )}
      {invalidCustomRange && !showCustomPicker && (
        <p className="settings-description" role="alert">
          {t("settings.usageInsights.panel.invalidDateRange")}
        </p>
      )}

      {data && reportKey && (
        <PilotReport
          key={reportKey}
          request={workspaceId === ALL_WORKSPACES ? null : { workspaceId, periodDays, range }}
        />
      )}

      {/* Hero stats row */}
      {tm && (
        <div className="insights-hero">
          <div className="insights-hero-card">
            <div className="insights-hero-value">{tm.completed}</div>
            <div className="insights-hero-label">{t("settings.usageInsights.panel.completed")}</div>
            <div className="insights-hero-sub">
              {t("settings.usageInsights.panel.ofCreated", { total: tm.totalCreated })}
            </div>
          </div>
          <div className="insights-hero-card">
            <div
              className="insights-hero-value"
              style={{
                color:
                  successRate >= 70
                    ? "var(--color-success, #22c55e)"
                    : successRate >= 40
                      ? "var(--color-warning, #f59e0b)"
                      : "var(--color-error, #ef4444)",
              }}
            >
              {successRate}%
            </div>
            <div className="insights-hero-label">
              {t("settings.usageInsights.panel.successRate")}
            </div>
            <div className="insights-hero-rate-bar">
              <div
                className="insights-hero-rate-fill"
                style={{
                  width: `${successRate}%`,
                  background:
                    successRate >= 70
                      ? "var(--color-success, #22c55e)"
                      : successRate >= 40
                        ? "var(--color-warning, #f59e0b)"
                        : "var(--color-error, #ef4444)",
                }}
              />
            </div>
          </div>
          <div className="insights-hero-card">
            <div className="insights-hero-value">{tm.failed}</div>
            <div className="insights-hero-label">{t("settings.usageInsights.panel.failed")}</div>
            <div className="insights-hero-sub">
              {tm.cancelled > 0
                ? t("settings.usageInsights.panel.cancelled", { count: tm.cancelled })
                : "\u00A0"}
            </div>
          </div>
          <div className="insights-hero-card">
            <div className="insights-hero-value">{formatDuration(tm.avgCompletionTimeMs)}</div>
            <div className="insights-hero-label">{t("settings.usageInsights.panel.avgTime")}</div>
            <div className="insights-hero-sub">{t("settings.usageInsights.panel.perTask")}</div>
          </div>
        </div>
      )}

      {data && (personaMetrics.length > 0 || feedbackMetrics || retryMetrics) && (
        <div className="insights-two-col">
          {personaMetrics.length > 0 && (
            <div className="insights-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.panel.personaPerformance")}
              </div>
              <div>
                {personaMetrics.slice(0, 5).map((persona) => (
                  <div key={persona.personaId} className="insights-bar-row">
                    <span className="insights-bar-label" style={{ minWidth: 140 }}>
                      {persona.personaName}
                    </span>
                    <MiniBar value={persona.successRate} max={100} />
                    <span className="insights-bar-value" style={{ minWidth: 54 }}>
                      {persona.successRate.toFixed(0)}%
                    </span>
                    <span className="insights-model-calls" style={{ minWidth: 92 }}>
                      ${persona.totalCost.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="insights-runtime-note">
                {t("settings.usageInsights.panel.tasksForTopPersona", {
                  count: personaMetrics[0]?.total ?? 0,
                })}
              </div>
            </div>
          )}

          {(feedbackMetrics || retryMetrics) && (
            <div className="insights-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.panel.feedbackQuality")}
              </div>
              <div className="insights-runtime-grid">
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {feedbackMetrics?.satisfactionRate !== null &&
                    feedbackMetrics?.satisfactionRate !== undefined
                      ? `${feedbackMetrics.satisfactionRate.toFixed(0)}%`
                      : "\u2014"}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.satisfaction")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {feedbackMetrics?.totalFeedback ?? 0}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.feedbackEvents")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">{retryMetrics?.retriedTasks ?? 0}</span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.retriedTasks")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {retryMetrics?.avgAttempts !== null && retryMetrics?.avgAttempts !== undefined
                      ? retryMetrics.avgAttempts.toFixed(1)
                      : "\u2014"}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.avgAttempts")}
                  </span>
                </div>
              </div>
              {feedbackMetrics && feedbackMetrics.topRejectionReasons.length > 0 && (
                <>
                  <div className="insights-runtime-section-label">
                    {t("settings.usageInsights.panel.topRejectionReasons")}
                  </div>
                  <div>
                    {feedbackMetrics.topRejectionReasons.map((item) => (
                      <div key={item.reason} className="insights-bar-row">
                        <span className="insights-bar-label" style={{ minWidth: 140 }}>
                          {messageFeedbackReasonLabel(item.reason)}
                        </span>
                        <MiniBar
                          value={item.count}
                          max={feedbackMetrics.topRejectionReasons[0]?.count || 1}
                        />
                        <span className="insights-bar-value">{item.count}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {data && (
        <UsageInsightsLlmSection
          llmSummary={
            data.llmSummary ?? {
              totalLlmCalls: 0,
              totalCost: 0,
              chargeableCallRate: null,
              avgTokensPerCall: null,
              totalInputTokens: 0,
              totalOutputTokens: 0,
              totalCachedTokens: 0,
              cacheReadRate: null,
              distinctTaskCount: 0,
            }
          }
          llmSuccessRate={data.llmSuccessRate ?? null}
          jevSummary={data.jevSummary}
          requestsByDay={data.requestsByDay ?? []}
          providerBreakdown={data.providerBreakdown ?? []}
          costByModel={(data.costMetrics?.costByModel ?? []).map((m) => ({
            model: m.model,
            cost: m.cost,
            calls: m.calls,
            inputTokens: m.inputTokens ?? 0,
            outputTokens: m.outputTokens ?? 0,
            cachedTokens: m.cachedTokens ?? 0,
            distinctTasks: m.distinctTasks ?? 0,
            costKnown: m.costKnown,
          }))}
        />
      )}

      {data && (
        <UsageInsightsSessionsSection sessionUsage={data.sessionUsage} onOpenTask={onOpenTask} />
      )}

      {/* Token/Runtime + AWU row */}
      {((em && (em.totalTokens > 0 || em.totalToolCalls > 0 || em.totalLlmCalls > 0)) ||
        (awu && awu.awuCount > 0)) && (
        <div className={`insights-two-col${hasAwuCard ? "" : " single"}`}>
          {em && cm && (em.totalTokens > 0 || em.totalToolCalls > 0 || em.totalLlmCalls > 0) && (
            <div className="insights-card">
              <div className="insights-card-header">
                {t("settings.usageInsights.panel.tokenRuntime")}
              </div>
              <div className="insights-cost-hero">
                <span className="insights-cost-amount">{formatTokens(em.totalTokens)}</span>
                <span className="insights-cost-tokens">
                  {t("settings.usageInsights.panel.totalTokensHint")}
                </span>
              </div>
              <div className="insights-cost-split">
                <div className="insights-cost-split-item">
                  <span className="insights-cost-split-label">
                    {t("settings.usageInsights.panel.prompt")}
                  </span>
                  <span className="insights-cost-split-value">
                    {formatTokens(em.totalPromptTokens)}
                  </span>
                </div>
                <div className="insights-cost-split-item">
                  <span className="insights-cost-split-label">
                    {t("settings.usageInsights.panel.completion")}
                  </span>
                  <span className="insights-cost-split-value">
                    {formatTokens(em.totalCompletionTokens)}
                  </span>
                </div>
                <div className="insights-cost-split-item">
                  <span className="insights-cost-split-label">
                    {t("settings.usageInsights.panel.cost")}
                  </span>
                  <span className="insights-cost-split-value">${cm.totalCost.toFixed(4)}</span>
                </div>
              </div>

              <div className="insights-runtime-grid">
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">{em.totalLlmCalls}</span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.llmCalls")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {em.avgTokensPerLlmCall !== null
                      ? formatTokens(em.avgTokensPerLlmCall)
                      : "\u2014"}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.tokPerCall")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {em.avgTokensPerTask !== null ? formatTokens(em.avgTokensPerTask) : "\u2014"}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.tokPerTask")}
                  </span>
                </div>
                <div className="insights-runtime-metric">
                  <span className="insights-runtime-value">
                    {em.outputInputRatio !== null ? `${em.outputInputRatio.toFixed(2)}x` : "\u2014"}
                  </span>
                  <span className="insights-runtime-label">
                    {t("settings.usageInsights.panel.outOverIn")}
                  </span>
                </div>
              </div>

              {(em.totalToolCalls > 0 || em.toolErrors > 0 || em.toolBlocked > 0) && (
                <>
                  <div className="insights-runtime-grid">
                    <div className="insights-runtime-metric">
                      <span className="insights-runtime-value">{em.totalToolCalls}</span>
                      <span className="insights-runtime-label">
                        {t("settings.usageInsights.panel.toolCalls")}
                      </span>
                    </div>
                    <div className="insights-runtime-metric">
                      <span className="insights-runtime-value">{em.totalToolResults}</span>
                      <span className="insights-runtime-label">
                        {t("settings.usageInsights.panel.toolResults")}
                      </span>
                    </div>
                    <div className="insights-runtime-metric">
                      <span className="insights-runtime-value">{em.toolErrors}</span>
                      <span className="insights-runtime-label">
                        {t("settings.usageInsights.panel.toolErrors")}
                      </span>
                    </div>
                    <div className="insights-runtime-metric">
                      <span className="insights-runtime-value">{em.uniqueTools}</span>
                      <span className="insights-runtime-label">
                        {t("settings.usageInsights.panel.uniqueTools")}
                      </span>
                    </div>
                  </div>

                  <div className="insights-runtime-note">
                    {em.toolCompletionRate !== null
                      ? t("settings.usageInsights.panel.completionRate", {
                          rate: em.toolCompletionRate.toFixed(0),
                        })
                      : "\u2014"}
                    {" \u00B7 "}
                    {t("settings.usageInsights.panel.blocked", { count: em.toolBlocked })}
                    {" \u00B7 "}
                    {t("settings.usageInsights.panel.warnings", { count: em.toolWarnings })}
                  </div>

                  {em.topTools.length > 0 && (
                    <>
                      <div className="insights-runtime-section-label">
                        {t("settings.usageInsights.panel.topTools")}
                      </div>
                      <div className="insights-model-list">
                        {em.topTools.slice(0, 4).map((tool) => (
                          <div key={tool.tool} className="insights-model-row">
                            <span className="insights-model-name">{tool.tool}</span>
                            <MiniBar value={tool.calls} max={em.topTools[0].calls} />
                            <span className="insights-model-cost">
                              {formatUsageCount(tool.calls)}
                            </span>
                            <span className="insights-model-calls">
                              {tool.errors > 0
                                ? t("settings.usageInsights.panel.errorsShort", {
                                    count: tool.errors,
                                  })
                                : "\u00A0"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}

              {cm.costByModel.length > 0 && (
                <>
                  <div className="insights-runtime-section-label">
                    {t("settings.usageInsights.panel.topModelsBy", {
                      metric: hasModelCost
                        ? t("settings.usageInsights.panel.topModelsByCost")
                        : t("settings.usageInsights.panel.topModelsByCalls"),
                    })}
                  </div>
                  <div className="insights-model-list">
                    {cm.costByModel.slice(0, 4).map((m) => (
                      <div key={m.model} className="insights-model-row">
                        <span className="insights-model-name">{m.model}</span>
                        <MiniBar value={hasModelCost ? m.cost : m.calls} max={modelBarMax} />
                        <span className="insights-model-cost">
                          {hasModelCost
                            ? m.costKnown === false
                              ? `$${m.cost.toFixed(4)}+`
                              : `$${m.cost.toFixed(4)}`
                            : formatUsageCount(m.calls)}
                        </span>
                        <span className="insights-model-calls">
                          {hasModelCost ? formatUsageCount(m.calls) : "\u00A0"}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {awu && awu.awuCount > 0 && (
            <div className="insights-card insights-chart-card">
              <div className="insights-card-header-row">
                <div className="insights-card-header-group">
                  <div className="insights-card-header">
                    {t("settings.usageInsights.panel.awuHeading")}
                  </div>
                  <div className="insights-awu-chart-subtitle">
                    {t("settings.usageInsights.panel.awuSubtitle", {
                      metric: awuLineMetricLabel.toLowerCase(),
                    })}
                  </div>
                </div>
                <div
                  className="insights-awu-toggle"
                  role="tablist"
                  aria-label={t("settings.usageInsights.panel.awuLineMetricAria")}
                >
                  <button
                    type="button"
                    className={`insights-awu-toggle-btn${awuLineMetric === "tokens" ? " active" : ""}`}
                    onClick={() => setAwuLineMetric("tokens")}
                    aria-pressed={awuLineMetric === "tokens"}
                  >
                    {t("settings.usageInsights.panel.tokensPerAwu")}
                  </button>
                  <button
                    type="button"
                    className={`insights-awu-toggle-btn${awuLineMetric === "cost" ? " active" : ""}`}
                    onClick={() => setAwuLineMetric("cost")}
                    aria-pressed={awuLineMetric === "cost"}
                  >
                    {t("settings.usageInsights.panel.costPerVerified")}
                  </button>
                </div>
              </div>
              <div className="insights-awu-hero">
                <span className="insights-awu-count">{awu.verifiedCount ?? awu.awuCount}</span>
                <span className="insights-awu-label">
                  {awu.verifiedCount !== undefined
                    ? t("settings.usageInsights.panel.verifiedWorkUnits")
                    : t("settings.usageInsights.panel.workUnits")}
                </span>
              </div>
              {awu.verifiedCount !== undefined && awu.verifiedByContractCount !== undefined && (
                <div className="insights-awu-comparison">
                  {awu.verifiedByContractCount} verified by outcome contract ·{" "}
                  {awu.verifiedCount - awu.verifiedByContractCount} by task status alone
                </div>
              )}
              {awu.verifiedCount !== undefined && (
                <div className="insights-awu-comparison">
                  {t("settings.usageInsights.panel.awuComparison", {
                    partial: awu.partialCount ?? 0,
                    neededAction: awu.needsUserActionCount ?? 0,
                    completed: awu.awuCount,
                  })}
                </div>
              )}
              <div className="insights-awu-grid">
                <div className="insights-awu-metric">
                  <div className="insights-awu-metric-value">
                    {awu.tokensPerAwu !== null ? formatTokens(awu.tokensPerAwu) : "\u2014"}
                  </div>
                  <div className="insights-awu-metric-label">
                    {t("settings.usageInsights.panel.tokensPerAwuLabel")}
                  </div>
                  <TrendIndicator change={awu.trend.tokensPerAwuChange} invertColor />
                </div>
                <div
                  className="insights-awu-metric"
                  title={
                    awu.costPerAwu !== null
                      ? t("settings.usageInsights.panel.perCompletedUnitTitle", {
                          cost: awu.costPerAwu.toFixed(4),
                        })
                      : undefined
                  }
                >
                  <div className="insights-awu-metric-value">
                    {awu.costPerVerifiedAwu !== null && awu.costPerVerifiedAwu !== undefined
                      ? `$${awu.costPerVerifiedAwu.toFixed(4)}`
                      : "\u2014"}
                  </div>
                  <div className="insights-awu-metric-label">
                    {t("settings.usageInsights.panel.costPerVerifiedUnitLabel")}
                  </div>
                  <TrendIndicator change={awu.trend.costPerVerifiedAwuChange ?? null} invertColor />
                </div>
                <div
                  className="insights-awu-metric"
                  title={
                    awu.interventions
                      ? t("settings.usageInsights.panel.interventionsTitle", {
                          approvals: awu.interventions.approvalDecisions,
                          answers: awu.interventions.inputAnswers,
                          followUps: awu.interventions.steeringMessages,
                          escalations: awu.interventions.providerEscalations,
                          reRuns: awu.interventions.reworkRuns,
                        })
                      : undefined
                  }
                >
                  <div className="insights-awu-metric-value">
                    {awu.interventions?.perCompletedUnit !== null &&
                    awu.interventions?.perCompletedUnit !== undefined
                      ? awu.interventions.perCompletedUnit.toFixed(2)
                      : "\u2014"}
                  </div>
                  <div className="insights-awu-metric-label">
                    {t("settings.usageInsights.panel.humanInterventionsPerTask")}
                  </div>
                </div>
                <div className="insights-awu-metric">
                  <div
                    className="insights-awu-metric-value"
                    style={{ color: "var(--color-success, #22c55e)" }}
                  >
                    {awu.awuPerDollar !== null ? awu.awuPerDollar.toFixed(1) : "\u2014"}
                  </div>
                  <div className="insights-awu-metric-label">
                    {t("settings.usageInsights.panel.awusPerDollar")}
                  </div>
                </div>
              </div>
              {awu.trend.previousAwuCount > 0 && (
                <div className="insights-awu-comparison">
                  {t("settings.usageInsights.panel.vsPrevPeriod", {
                    days: periodDays,
                    count: awu.trend.previousAwuCount,
                  })}
                  {awu.trend.previousTokensPerAwu !== null && (
                    <>
                      {t("settings.usageInsights.panel.atTokPerAwu", {
                        tokens: formatTokens(awu.trend.previousTokensPerAwu),
                      })}
                    </>
                  )}
                </div>
              )}
              <div className="insights-chart-wrap insights-awu-chart-wrap">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={awuDailyRows}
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
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 10, fill: "var(--color-text-muted, #888)" }}
                      tickFormatter={(value) =>
                        awuLineMetric === "tokens"
                          ? formatTokens(Number(value))
                          : formatChartCurrency(Number(value))
                      }
                    />
                    <Tooltip
                      {...chartTooltipProps}
                      formatter={(value, name) => {
                        const numericValue = Number(value ?? 0);
                        const label = String(name ?? "");
                        if (label === t("settings.usageInsights.panel.chartAwus"))
                          return [String(numericValue), label];
                        if (label === t("settings.usageInsights.panel.awuLineMetricTokens"))
                          return [formatTokens(numericValue), label];
                        if (label === t("settings.usageInsights.panel.awuLineMetricCost")) {
                          return [formatChartCurrency(numericValue), label];
                        }
                        return [String(value ?? ""), label];
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      yAxisId="left"
                      dataKey="awuCount"
                      name={t("settings.usageInsights.panel.chartAwus")}
                      fill="var(--color-accent)"
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="lineValue"
                      name={awuLineMetricLabel}
                      stroke={awuLineMetric === "tokens" ? "#14b8a6" : "#22c55e"}
                      dot={false}
                      connectNulls={false}
                      strokeWidth={2}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Activity charts side by side */}
      {ap && (
        <div className="insights-two-col">
          <div className="insights-card">
            <div className="insights-card-header">
              {t("settings.usageInsights.panel.activityByDay")}
              <span className="insights-card-header-sub">
                {t("settings.usageInsights.panel.peak", { value: ap.mostActiveDay })}
              </span>
            </div>
            <div className="insights-day-chart">
              {DAY_NAMES.map((day, i) => (
                <div key={day} className="insights-bar-row">
                  <span className="insights-bar-label">{day}</span>
                  <MiniBar value={ap.tasksByDayOfWeek[i]} max={maxDayTasks} />
                  <span className="insights-bar-value">{ap.tasksByDayOfWeek[i]}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="insights-card">
            <div className="insights-card-header">
              {t("settings.usageInsights.panel.activityByHour")}
              <span className="insights-card-header-sub">
                {t("settings.usageInsights.panel.peak", {
                  value: `${ap.mostActiveHour}:00`,
                })}
              </span>
            </div>
            <div className="insights-hour-chart">
              {ap.tasksByHour.map((count, h) => (
                <div
                  key={h}
                  className={`insights-hour-bar ${count > 0 ? "has-data" : "no-data"}`}
                  title={t("settings.usageInsights.panel.hourTaskTitle", {
                    hour: h,
                    count,
                    taskWord:
                      count !== 1
                        ? t("settings.usageInsights.panel.tasks")
                        : t("settings.usageInsights.panel.task"),
                  })}
                  style={{
                    height: `${maxHourTasks > 0 ? Math.max((count / maxHourTasks) * 100, count > 0 ? 10 : 3) : 3}%`,
                  }}
                />
              ))}
            </div>
            <div className="insights-hour-labels">
              <span>{t("settings.usageInsights.panel.hour12am")}</span>
              <span>{t("settings.usageInsights.panel.hour6am")}</span>
              <span>{t("settings.usageInsights.panel.hour12pm")}</span>
              <span>{t("settings.usageInsights.panel.hour6pm")}</span>
              <span>{t("settings.usageInsights.panel.hour12am")}</span>
            </div>
          </div>
        </div>
      )}

      {/* Skills section */}
      {data && data.topSkills.length > 0 && (
        <div className={packAnalytics.length > 0 ? "insights-two-col" : ""}>
          <div className="insights-card">
            <div className="insights-card-header">
              {t("settings.usageInsights.panel.topSkills")}
            </div>
            <div>
              {data.topSkills.slice(0, 5).map((s) => (
                <div key={s.skill} className="insights-bar-row">
                  <span className="insights-bar-label" style={{ minWidth: 120 }}>
                    {s.skill}
                  </span>
                  <MiniBar value={s.count} max={data.topSkills[0].count} />
                  <span className="insights-bar-value" style={{ minWidth: 30 }}>
                    {formatUsageCount(s.count)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {packAnalytics.length > 0 && (
            <div className="insights-card">
              <div className="insights-card-header">{t("settings.usageInsights.panel.byPack")}</div>
              <div>
                {packAnalytics.map((pa) => (
                  <div key={pa.packName} style={{ marginBottom: 10 }}>
                    <div className="insights-bar-row" style={{ fontWeight: 500 }}>
                      <span className="insights-bar-label" style={{ minWidth: 120 }}>
                        {pa.packIcon} {pa.packName}
                      </span>
                      <MiniBar value={pa.totalUsage} max={packAnalytics[0].totalUsage} />
                      <span className="insights-bar-value" style={{ minWidth: 30 }}>
                        {formatUsageCount(pa.totalUsage)}
                      </span>
                    </div>
                    {pa.skills.length > 1 &&
                      pa.skills.slice(0, 3).map((s) => (
                        <div
                          key={s.skill}
                          className="insights-bar-row"
                          style={{ paddingLeft: 16, opacity: 0.7 }}
                        >
                          <span
                            className="insights-bar-label"
                            style={{ minWidth: 104, fontSize: 12 }}
                          >
                            {s.skill}
                          </span>
                          <MiniBar value={s.count} max={pa.skills[0].count} />
                          <span
                            className="insights-bar-value"
                            style={{ minWidth: 30, fontSize: 12 }}
                          >
                            {formatUsageCount(s.count)}
                          </span>
                        </div>
                      ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TrendIndicator({ change, invertColor }: { change: number | null; invertColor?: boolean }) {
  if (change === null) return null;
  const abs = Math.abs(change);
  if (abs < 0.5) return <span className="insights-trend neutral">\u2014</span>;
  // For per-AWU metrics, negative change = improvement (invertColor=true)
  const isGood = invertColor ? change < 0 : change > 0;
  const arrow = change < 0 ? "\u2193" : "\u2191";
  const colorClass = isGood ? "good" : "bad";
  return (
    <span className={`insights-trend ${colorClass}`}>
      {arrow} {abs.toFixed(0)}%
    </span>
  );
}
