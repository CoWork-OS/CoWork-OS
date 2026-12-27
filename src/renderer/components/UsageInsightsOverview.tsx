import { useEffect, useMemo, useRef, useState } from "react";
import { formatCount } from "../utils/plural";
import { translate } from "../i18n/catalog";
import type { SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import { pickBookComparison } from "./usageInsightsFormatting";

interface RequestDayRow {
  dateKey: string;
  llmCalls: number;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface OverviewProps {
  totalTokens: number;
  avgTaskTimeMs: number | null;
  requestsByDay: RequestDayRow[];
  periodLabel: string;
}

type HeatmapMode = "daily" | "weekly" | "cumulative";

const MIN_HEATMAP_MONTHS = 12;

function formatBigNumber(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function formatShortDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "\u2014";
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function parseDateKey(dateKey: string): Date | null {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d);
}

function toKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

interface HeatmapCell {
  dateKey: string;
  count: number;
  intensity: number; // 0..4
  inRange: boolean;
  rawCount: number;
}

interface MonthLabel {
  label: string;
  start: number;
  span: number;
}

function tokenCount(row: RequestDayRow): number {
  return row.inputTokens + row.outputTokens;
}

function buildHeatmap(
  requestsByDay: RequestDayRow[],
  mode: HeatmapMode,
  language: SupportedLanguage,
): { weeks: HeatmapCell[][]; max: number; months: MonthLabel[] } {
  if (requestsByDay.length === 0) return { weeks: [], max: 0, months: [] };
  const byDate = new Map<string, number>();
  for (const row of requestsByDay) {
    byDate.set(row.dateKey, tokenCount(row));
  }

  const sorted = [...requestsByDay].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  const firstDataDate = parseDateKey(sorted[0].dateKey);
  const lastDataDate = parseDateKey(sorted[sorted.length - 1].dateKey);
  if (!firstDataDate || !lastDataDate) return { weeks: [], max: 0, months: [] };

  const firstDate = new Date(firstDataDate);
  const lastDate = new Date(lastDataDate);
  const minStart = new Date(lastDate);
  minStart.setMonth(minStart.getMonth() - (MIN_HEATMAP_MONTHS - 1));
  minStart.setDate(1);
  if (firstDate > minStart) {
    firstDate.setTime(minStart.getTime());
  }

  // Back up to the preceding Sunday so the first column is a full week.
  const start = new Date(firstDate);
  start.setDate(start.getDate() - start.getDay());
  const end = new Date(lastDate);
  end.setDate(end.getDate() + (6 - end.getDay()));

  const weeks: HeatmapCell[][] = [];
  const values: number[] = [];
  let cumulative = 0;
  let cursor = new Date(start);
  while (cursor <= end) {
    const weekStart = new Date(cursor);
    let weekTotal = 0;
    for (let i = 0; i < 7; i++) {
      const next = new Date(weekStart);
      next.setDate(weekStart.getDate() + i);
      weekTotal += byDate.get(toKey(next)) ?? 0;
    }

    const week: HeatmapCell[] = [];
    for (let i = 0; i < 7; i++) {
      const key = toKey(cursor);
      const rawCount = byDate.get(key) ?? 0;
      const inRange = cursor >= firstDate && cursor <= lastDate;
      const isDataRange = cursor >= firstDataDate && cursor <= lastDataDate;
      if (isDataRange) {
        cumulative += rawCount;
      }
      const count = !inRange
        ? 0
        : mode === "weekly"
          ? rawCount > 0
            ? weekTotal
            : 0
          : mode === "cumulative" && isDataRange
            ? cumulative
            : rawCount;
      if (count > 0) {
        values.push(count);
      }
      week.push({ dateKey: key, count, intensity: 0, inRange, rawCount });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  const max = values.length > 0 ? Math.max(...values) : 0;
  for (const week of weeks) {
    for (const cell of week) {
      let intensity = 0;
      if (cell.count > 0 && max > 0) {
        const ratio = cell.count / max;
        intensity = ratio > 0.75 ? 4 : ratio > 0.5 ? 3 : ratio > 0.25 ? 2 : 1;
      }
      cell.intensity = intensity;
    }
  }

  const months = buildMonthLabels(weeks, language);
  return { weeks, max, months };
}

function buildMonthLabels(weeks: HeatmapCell[][], language: SupportedLanguage): MonthLabel[] {
  const labels: MonthLabel[] = [];
  for (let i = 0; i < weeks.length; i++) {
    const visibleCell = weeks[i].find((cell) => cell.inRange);
    if (!visibleCell) continue;
    const date = parseDateKey(visibleCell.dateKey);
    if (!date) continue;
    const label = date.toLocaleDateString(language, { month: "short" });
    const current = labels[labels.length - 1];
    if (current?.label === label) {
      current.span += 1;
    } else {
      labels.push({ label, start: i + 1, span: 1 });
    }
  }
  return labels;
}

function computeStreaks(requestsByDay: RequestDayRow[]): {
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
} {
  const activeSet = new Set(requestsByDay.filter((r) => r.llmCalls > 0).map((r) => r.dateKey));
  const activeDays = activeSet.size;

  if (activeSet.size === 0) {
    return { activeDays: 0, currentStreak: 0, longestStreak: 0 };
  }

  const sortedKeys = [...activeSet].sort();
  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < sortedKeys.length; i++) {
    const prev = parseDateKey(sortedKeys[i - 1]);
    const curr = parseDateKey(sortedKeys[i]);
    if (!prev || !curr) {
      run = 1;
      continue;
    }
    const diff = Math.round((curr.getTime() - prev.getTime()) / 86_400_000);
    if (diff === 1) {
      run += 1;
      longestStreak = Math.max(longestStreak, run);
    } else {
      run = 1;
    }
  }

  // Current streak: consecutive days up to the most recent activity day.
  let currentStreak = 0;
  let cursor = parseDateKey(sortedKeys[sortedKeys.length - 1]);
  while (cursor && activeSet.has(toKey(cursor))) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { activeDays, currentStreak, longestStreak };
}

function heatmapTitle(cell: HeatmapCell, mode: HeatmapMode, language: SupportedLanguage): string {
  const value = formatBigNumber(cell.count);
  const raw = formatBigNumber(cell.rawCount);
  if (mode === "weekly") {
    return translate(language, "settings.usageInsights.overview.heatmapTitleWeekly", {
      dateKey: cell.dateKey,
      raw,
      value,
    });
  }
  if (mode === "cumulative") {
    return translate(language, "settings.usageInsights.overview.heatmapTitleCumulative", {
      dateKey: cell.dateKey,
      value,
    });
  }
  return translate(language, "settings.usageInsights.overview.heatmapTitleDaily", {
    dateKey: cell.dateKey,
    value,
  });
}

export function UsageInsightsOverview(props: OverviewProps) {
  const { t, language } = useTranslation();
  const { totalTokens, avgTaskTimeMs, requestsByDay, periodLabel } = props;
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>("cumulative");
  const heatmapScrollRef = useRef<HTMLDivElement>(null);

  const HEATMAP_MODES: Array<{ value: HeatmapMode; label: string }> = [
    { value: "daily", label: t("settings.usageInsights.overview.heatmapDaily") },
    { value: "weekly", label: t("settings.usageInsights.overview.heatmapWeekly") },
    { value: "cumulative", label: t("settings.usageInsights.overview.heatmapCumulative") },
  ];

  const { currentStreak, longestStreak } = useMemo(
    () => computeStreaks(requestsByDay),
    [requestsByDay],
  );

  const { weeks, months } = useMemo(
    () => buildHeatmap(requestsByDay, heatmapMode, language),
    [heatmapMode, requestsByDay, language],
  );

  useEffect(() => {
    const scrollEl = heatmapScrollRef.current;
    if (!scrollEl) return;
    scrollEl.scrollLeft = scrollEl.scrollWidth;
  }, [heatmapMode, weeks.length]);

  const comparison = useMemo(
    () => pickBookComparison(totalTokens, language),
    [totalTokens, language],
  );

  const peakTokens = useMemo(
    () => requestsByDay.reduce((peak, row) => Math.max(peak, tokenCount(row)), 0),
    [requestsByDay],
  );

  return (
    <div className="insights-overview" lang={language}>
      <div className="insights-overview-stats">
        <StatCard
          label={t("settings.usageInsights.overview.totalTokens")}
          value={formatBigNumber(totalTokens)}
        />
        <StatCard
          label={t("settings.usageInsights.overview.peakTokens")}
          value={formatBigNumber(peakTokens)}
        />
        <StatCard
          label={t("settings.usageInsights.overview.avgTask")}
          value={formatShortDuration(avgTaskTimeMs)}
        />
        <StatCard
          label={t("settings.usageInsights.overview.currentStreak")}
          value={formatCount(
            currentStreak,
            t("settings.usageInsights.overview.day"),
            t("settings.usageInsights.overview.days"),
          )}
        />
        <StatCard
          label={t("settings.usageInsights.overview.longestStreak")}
          value={formatCount(
            longestStreak,
            t("settings.usageInsights.overview.day"),
            t("settings.usageInsights.overview.days"),
          )}
        />
      </div>

      {weeks.length > 0 && (
        <div
          className="insights-token-activity"
          aria-label={t("settings.usageInsights.overview.tokenActivityHeatmapAria")}
        >
          <div className="insights-token-activity-header">
            <div className="insights-token-activity-title">
              <h3>{t("settings.usageInsights.overview.tokenActivity")}</h3>
              <span className="insights-token-activity-range">{periodLabel}</span>
            </div>
            <div
              className="insights-token-activity-tabs"
              role="tablist"
              aria-label={t("settings.usageInsights.overview.tokenActivityViewAria")}
            >
              {HEATMAP_MODES.map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  role="tab"
                  aria-selected={heatmapMode === mode.value}
                  className={`insights-token-activity-tab${heatmapMode === mode.value ? " active" : ""}`}
                  onClick={() => setHeatmapMode(mode.value)}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
          <div className="insights-overview-heatmap" ref={heatmapScrollRef}>
            <div className="insights-overview-heatmap-grid">
              {weeks.map((week, wi) => (
                <div key={wi} className="insights-overview-heatmap-col">
                  {week.map((cell) => (
                    <div
                      key={cell.dateKey}
                      className={`insights-overview-heatmap-cell insights-overview-heatmap-cell-l${cell.intensity}${cell.inRange ? "" : " out-of-range"}`}
                      title={heatmapTitle(cell, heatmapMode, language)}
                    />
                  ))}
                </div>
              ))}
            </div>
            {months.length > 0 && (
              <div
                className="insights-overview-heatmap-months"
                style={{ gridTemplateColumns: `repeat(${weeks.length}, 16px)` }}
              >
                {months.map((month) => (
                  <span
                    key={`${month.label}-${month.start}`}
                    style={{ gridColumn: `${month.start} / span ${month.span}` }}
                  >
                    {month.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {comparison && <div className="insights-overview-caption">{comparison}</div>}
    </div>
  );
}

function StatCard({
  label,
  value,
  valueClass,
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="insights-overview-stat">
      <div className="insights-overview-stat-label">{label}</div>
      <div className={`insights-overview-stat-value${valueClass ? ` ${valueClass}` : ""}`}>
        {value}
      </div>
    </div>
  );
}
