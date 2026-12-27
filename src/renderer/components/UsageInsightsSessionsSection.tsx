import {
  USAGE_SESSION_CATEGORY_HINTS,
  USAGE_SESSION_CATEGORY_LABELS,
  type UsageSessionBreakdown,
  type UsageSessionCategory,
} from "../../shared/usageSessionBreakdown";
import type { CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { formatUsageCost, formatUsageTokens } from "./usageInsightsFormatting";

const CATEGORY_LABEL_KEYS: Record<UsageSessionCategory, CatalogStringKey> = {
  yours: "settings.usageInsights.sessions.categories.yours.label",
  subagents: "settings.usageInsights.sessions.categories.subagents.label",
  automated: "settings.usageInsights.sessions.categories.automated.label",
  bots: "settings.usageInsights.sessions.categories.bots.label",
  integrations: "settings.usageInsights.sessions.categories.integrations.label",
  background: "settings.usageInsights.sessions.categories.background.label",
  deleted: "settings.usageInsights.sessions.categories.deleted.label",
};

const CATEGORY_HINT_KEYS: Record<UsageSessionCategory, CatalogStringKey> = {
  yours: "settings.usageInsights.sessions.categories.yours.hint",
  subagents: "settings.usageInsights.sessions.categories.subagents.hint",
  automated: "settings.usageInsights.sessions.categories.automated.hint",
  bots: "settings.usageInsights.sessions.categories.bots.hint",
  integrations: "settings.usageInsights.sessions.categories.integrations.hint",
  background: "settings.usageInsights.sessions.categories.background.hint",
  deleted: "settings.usageInsights.sessions.categories.deleted.hint",
};

interface UsageInsightsSessionsSectionProps {
  sessionUsage: UsageSessionBreakdown | undefined;
  onOpenTask?: (taskId: string) => void;
}

function sharePercent(value: number, total: number): string {
  if (total <= 0) return "0%";
  const pct = (value / total) * 100;
  if (pct > 0 && pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

/**
 * Usage by kind of work (your sessions, sub-agents, automations, bots, API and hooks,
 * background work) and the top-level sessions that used the most, sub-agents included.
 * Shares are by cost, or by tokens when nothing in the period had a price.
 */
export function UsageInsightsSessionsSection({
  sessionUsage,
  onOpenTask,
}: UsageInsightsSessionsSectionProps) {
  const { t, language } = useTranslation();
  const categories = sessionUsage?.byCategory ?? [];
  const topSessions = sessionUsage?.topSessions ?? [];
  if (categories.length === 0) return null;

  const byCost = categories.some((row) => row.cost > 0);
  const valueOf = (row: { cost: number; tokens: number }) => (byCost ? row.cost : row.tokens);
  const formatValue = (row: { cost: number; tokens: number }) =>
    byCost
      ? formatUsageCost(row.cost)
      : t("settings.usageInsights.sessions.tokensMeta", {
          tokens: formatUsageTokens(row.tokens),
        });
  const total = categories.reduce((sum, row) => sum + valueOf(row), 0);
  const largest = Math.max(...categories.map(valueOf), 0);

  return (
    <div className={`insights-two-col${topSessions.length > 0 ? "" : " single"}`} lang={language}>
      <div
        className="insights-card"
        aria-label={t("settings.usageInsights.sessions.usageByKindAria")}
      >
        <div className="insights-card-header">
          {t("settings.usageInsights.sessions.whereUsageWent")}
          <span className="insights-card-header-sub">
            {t("settings.usageInsights.sessions.by")}{" "}
            {byCost
              ? t("settings.usageInsights.sessions.byCost")
              : t("settings.usageInsights.sessions.byTokens")}
          </span>
        </div>
        <div className="insights-model-list">
          {categories.map((row) => {
            const value = valueOf(row);
            const width = largest > 0 ? Math.round((value / largest) * 100) : 0;
            return (
              <div
                key={row.category}
                className="insights-share-row"
                title={
                  CATEGORY_HINT_KEYS[row.category]
                    ? t(CATEGORY_HINT_KEYS[row.category])
                    : USAGE_SESSION_CATEGORY_HINTS[row.category]
                }
              >
                <span className="insights-share-label">
                  {CATEGORY_LABEL_KEYS[row.category]
                    ? t(CATEGORY_LABEL_KEYS[row.category])
                    : USAGE_SESSION_CATEGORY_LABELS[row.category]}
                </span>
                <div className="insights-bar-track">
                  <div className="insights-bar-fill" style={{ width: `${width}%` }} />
                </div>
                <span className="insights-share-value">{formatValue(row)}</span>
                <span className="insights-share-pct">{sharePercent(value, total)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {topSessions.length > 0 && (
        <div
          className="insights-card"
          aria-label={t("settings.usageInsights.sessions.topSessionsAria")}
        >
          <div className="insights-card-header">
            {t("settings.usageInsights.sessions.topSessions")}
            <span className="insights-card-header-sub">
              {t("settings.usageInsights.sessions.subagentsIncluded")}
            </span>
          </div>
          <ol className="insights-top-sessions">
            {topSessions.map((session) => {
              const meta = [
                CATEGORY_LABEL_KEYS[session.category]
                  ? t(CATEGORY_LABEL_KEYS[session.category])
                  : USAGE_SESSION_CATEGORY_LABELS[session.category],
                byCost
                  ? t("settings.usageInsights.sessions.tokensMeta", {
                      tokens: formatUsageTokens(session.tokens),
                    })
                  : null,
                session.subagentCount > 0
                  ? `${session.subagentCount} ${
                      session.subagentCount === 1
                        ? t("settings.usageInsights.sessions.subagent")
                        : t("settings.usageInsights.sessions.subagents")
                    }`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");
              const content = (
                <>
                  <span className="insights-top-session-text">
                    <span className="insights-top-session-title">{session.title}</span>
                    <span className="insights-top-session-meta">{meta}</span>
                  </span>
                  <span className="insights-top-session-value">{formatValue(session)}</span>
                </>
              );
              return (
                <li key={session.taskId}>
                  {onOpenTask ? (
                    <button
                      type="button"
                      className="insights-top-session"
                      title={t("settings.usageInsights.sessions.openSessionTitle", {
                        title: session.title,
                      })}
                      onClick={() => onOpenTask(session.taskId)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="insights-top-session">{content}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
