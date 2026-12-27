import { useCallback, useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { useTaskDuration } from "../../hooks/useTaskDuration";
import { AnimatedDisclosure } from "./AnimatedDisclosure";
import { VirtualizedActivityList } from "./VirtualizedActivityList";

import { isToolBatchLabel } from "../../../shared/timeline-v2";
import {
  ACTIVITY_ICON_STROKE,
  ACTIVITY_ICONS,
  activityIconKindForLabel,
  type ActivityIconKind,
} from "./activity-icons";

function formatDurationMs(ms: number): string {
  // "0s" says nothing, so work under a second shows no time.
  if (!Number.isFinite(ms) || ms < 1000) return "";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours < 24) return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
}

function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "0";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 10_000) return `${Math.round(count / 1_000)}k`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString();
}

function normalizeHeaderLabel(value: string): string {
  return value
    .trim()
    .replace(/[.\u2026\s]+$/, "")
    .toLowerCase();
}

/** Returns the muted latest-activity label, or "" when it would just repeat the state label. */
function resolveSecondaryHeaderLabel(label: string | undefined, primaryLabel: string): string {
  const trimmed = (label || "").trim();
  if (!trimmed || isToolBatchLabel(trimmed)) return "";
  return normalizeHeaderLabel(trimmed) === normalizeHeaderLabel(primaryLabel) ? "" : trimmed;
}

interface ActionBlockProps {
  blockId: string;
  summary: string;
  iconKind: ActivityIconKind;
  stepCount: number;
  toolCallCount: number;
  durationMs: number;
  outputTokens: number;
  isActive: boolean;
  expanded: boolean;
  onToggle: () => void;
  showConnectorAbove?: boolean;
  showConnectorBelow?: boolean;
  /** Latest concrete step label used for the active compact header. */
  lastStepLabel?: string;
  /** Completed activity summary used by the compact historical row. */
  compactLabel?: string;
  /** Timestamp used to keep the current block's duration live. */
  startedAt?: number;
  replay?: boolean;
  /** Compact progressive-disclosure header used when Verbose is off. */
  minimal?: boolean;
  children: React.ReactNode;
}

/**
 * Collapsible block for actions (tool calls, steps) between assistant messages.
 * Verbose mode may auto-open the current block; summary mode keeps it compact
 * until the user asks to inspect the action history.
 */
export function ActionBlock({
  blockId,
  summary,
  iconKind,
  stepCount,
  toolCallCount,
  durationMs,
  outputTokens,
  isActive,
  expanded,
  onToggle,
  showConnectorAbove = false,
  showConnectorBelow = false,
  lastStepLabel,
  startedAt,
  replay = false,
  minimal = false,
  compactLabel,
  children,
}: ActionBlockProps) {
  const { t } = useTranslation();
  const headerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const visibleExpanded = expanded;
  const hasLiveStartTimestamp =
    typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0;
  const liveDurationLabel = useTaskDuration(
    hasLiveStartTimestamp ? startedAt : 0,
    undefined,
    isActive && !replay && hasLiveStartTimestamp,
  );
  const durationLabel =
    isActive && !replay && hasLiveStartTimestamp ? liveDurationLabel : formatDurationMs(durationMs);
  const primaryLabel = isActive ? t("conversationFlow.activityLabels.working") : summary;
  const compactSummary = compactLabel?.trim() || "";
  const genericLabels = new Set(
    [
      "working",
      "thinking",
      "activity",
      "activity complete",
      t("conversationFlow.activityLabels.working"),
      t("conversationFlow.actionBlock.thinking"),
      t("conversationFlow.actionBlock.activity"),
      t("conversationFlow.activityLabels.activityComplete"),
    ].map(normalizeHeaderLabel),
  );
  const usefulLastStepLabel =
    lastStepLabel &&
    !isToolBatchLabel(lastStepLabel) &&
    !genericLabels.has(normalizeHeaderLabel(lastStepLabel))
      ? lastStepLabel
      : "";
  const minimalLabel =
    (isActive && usefulLastStepLabel) ||
    (!isActive && compactSummary) ||
    usefulLastStepLabel ||
    (isActive
      ? t("conversationFlow.actionBlock.thinking")
      : summary || t("conversationFlow.actionBlock.activity"));
  // The header pairs a bold state label with a muted "latest activity" label. When the
  // latest activity resolves to the same text (a running block whose newest event has no
  // better label than "Working"), rendering both just repeats the state twice.
  const secondaryLabel = resolveSecondaryHeaderLabel(lastStepLabel || summary, primaryLabel);

  // A wait shows as one whatever ran before it. Otherwise the wording only fills in for a block
  // whose tools don't tell what it did.
  const labelKind = activityIconKindForLabel(minimal ? minimalLabel : secondaryLabel);
  const shownKind =
    iconKind === "work" || (isActive && labelKind === "wait") ? labelKind : iconKind;
  const { icon: ActivityIcon, label: activityIconLabel } = ACTIVITY_ICONS[shownKind];

  const handleToggle = useCallback(() => {
    if (visibleExpanded) {
      const activeElement = document.activeElement;
      if (activeElement && contentRef.current?.contains(activeElement)) {
        headerRef.current?.focus();
      }
    }
    onToggle();
  }, [onToggle, visibleExpanded]);

  useEffect(() => {
    const label = labelRef.current;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!label || replay || reducedMotion || typeof label.animate !== "function") return;
    const animation = label.animate(
      [
        { opacity: 0.35, transform: "translateY(2px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 110, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
    return () => animation.cancel();
  }, [lastStepLabel, minimalLabel, replay]);

  return (
    <div
      id={`activity-group-${blockId}`}
      className={`action-block timeline-event ${visibleExpanded ? "expanded" : "collapsed"} ${isActive ? "active" : ""} ${minimal ? "minimal" : ""} ${replay ? "replay" : ""}`}
    >
      <div className="event-indicator action-block-indicator">
        {showConnectorAbove && (
          <span className="event-connector event-connector-above" aria-hidden="true" />
        )}
        <span className="action-block-dot" aria-hidden="true" />
        {showConnectorBelow && (
          <span className="event-connector event-connector-below" aria-hidden="true" />
        )}
      </div>
      <div className="action-block-body event-content">
        <button
          ref={headerRef}
          type="button"
          className="action-block-header"
          onClick={handleToggle}
          aria-expanded={visibleExpanded}
          aria-controls={`action-block-content-${blockId}`}
          id={`action-block-toggle-${blockId}`}
        >
          <span className={`action-block-kind-icon kind-${shownKind}`} title={activityIconLabel}>
            <ActivityIcon strokeWidth={ACTIVITY_ICON_STROKE} aria-hidden="true" />
          </span>
          {minimal ? (
            <span
              ref={labelRef}
              className={`action-block-minimal-label ${isActive ? "current" : ""}`}
              aria-label={minimalLabel}
            >
              {minimalLabel}
            </span>
          ) : (
            <>
              <span className="action-block-worked">{primaryLabel}</span>
              {secondaryLabel ? (
                <span
                  ref={labelRef}
                  className="action-block-last-step-label"
                  aria-label={secondaryLabel}
                >
                  {secondaryLabel}
                </span>
              ) : null}
              {durationLabel ? (
                <span
                  className="action-block-meta"
                  title={t("conversationFlow.actionBlock.durationTitle", {
                    duration: durationLabel,
                    activities:
                      stepCount === 1
                        ? t("conversationFlow.actionBlock.activities.one", { count: stepCount })
                        : t("conversationFlow.actionBlock.activities.many", { count: stepCount }),
                    toolCalls:
                      toolCallCount === 1
                        ? t("conversationFlow.actionBlock.toolCalls.one", {
                            count: toolCallCount,
                          })
                        : t("conversationFlow.actionBlock.toolCalls.many", {
                            count: toolCallCount,
                          }),
                    outputTokens: formatTokenCount(outputTokens),
                  })}
                >
                  {durationLabel}
                </span>
              ) : null}
            </>
          )}
          <span className="action-block-chevron" aria-hidden="true">
            <ChevronDown size={12} strokeWidth={2} />
          </span>
        </button>
        <div ref={contentRef}>
          <AnimatedDisclosure
            id={`action-block-content-${blockId}`}
            className="action-block-content"
            labelledBy={`action-block-toggle-${blockId}`}
            open={visibleExpanded}
            replay={replay}
          >
            <VirtualizedActivityList replay={replay}>{children}</VirtualizedActivityList>
          </AnimatedDisclosure>
        </div>
      </div>
    </div>
  );
}
