import { formatTokenCount, type ContextUsage } from "../../utils/context-usage";

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * A small ring in the composer showing how full the session's context is. CoWork compacts
 * it on its own near 90%, so this only tells the reader where things stand.
 */
export function ContextMeter({ usage, agent }: { usage: ContextUsage; agent?: string | null }) {
  const label = `Context ${usage.percent}% used: ${formatTokenCount(usage.promptTokens)} of ${formatTokenCount(usage.windowTokens)} tokens${
    agent ? `, as ${agent} reported` : ". Older turns are summarized automatically near 90%"
  }.`;
  const level = usage.percent >= 85 ? "high" : usage.percent >= 60 ? "medium" : "low";
  return (
    <span
      className={`context-meter context-meter-${level}`}
      title={label}
      role="img"
      aria-label={label}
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
