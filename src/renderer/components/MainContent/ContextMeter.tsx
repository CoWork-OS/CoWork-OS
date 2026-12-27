import { useTranslation } from "../../i18n/useTranslation";
import { formatTokenCount, type ContextUsage } from "../../utils/context-usage";

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * A small ring in the composer showing how full the session's context is. CoWork compacts
 * it on its own near 90%, so this only tells the reader where things stand.
 */
export function ContextMeter({ usage }: { usage: ContextUsage }) {
  const { language, t } = useTranslation();

  const label = t("conversationPanel.contextMeter.label", {
    percent: usage.percent,
    promptTokens: formatTokenCount(usage.promptTokens),
    windowTokens: formatTokenCount(usage.windowTokens),
  });
  const level = usage.percent >= 85 ? "high" : usage.percent >= 60 ? "medium" : "low";
  return (
    <span
      className={`context-meter context-meter-${level}`}
      title={label}
      role="img"
      aria-label={label}
      lang={language}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle className="context-meter-track" cx="8" cy="8" r={RADIUS} />
        <circle
          className="context-meter-fill"
          cx="8"
          cy="8"
          r={RADIUS}
          strokeDasharray={`${(usage.percent / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          transform="rotate(-90 8 8)"
        />
      </svg>
      <span className="context-meter-text">{usage.percent}%</span>
    </span>
  );
}
