import { useMemo } from "react";
import { AlertTriangle, Check, Circle, Loader2 } from "lucide-react";
import { isToolBatchLabel } from "../../../shared/timeline-v2";
import type { TimelineEventStatus } from "../../../shared/types";
import type { Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { isBrowserToolName } from "../../utils/timeline-tool-labels";
import { StepFeed } from "./StepFeed";
import type { TimelineIndicatorSpec } from "./timeline-indicators";
import type { ParallelGroupProjection } from "./parallel-group-projection";

type ParallelGroupLane = ParallelGroupProjection["lanes"][number];

interface ParallelGroupFeedProps {
  group: ParallelGroupProjection;
  timeLabel: string;
  formatTime: (timestamp: number) => string;
  showConnectorAbove?: boolean;
  showConnectorBelow?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  replay?: boolean;
}

function buildIndicatorForStatus(
  status: TimelineEventStatus,
  t: Translator,
): TimelineIndicatorSpec {
  if (status === "cancelled") {
    return {
      icon: AlertTriangle,
      tone: "error",
      label: t("conversationFlow.parallelGroup.cancelled"),
    };
  }
  if (status === "failed" || status === "blocked") {
    return {
      icon: AlertTriangle,
      tone: "error",
      label: t("conversationFlow.parallelGroup.failed"),
    };
  }
  if (status === "completed" || status === "skipped") {
    return {
      icon: Check,
      tone: "success",
      label: t("conversationFlow.parallelGroup.completed"),
    };
  }
  if (status === "in_progress" || status === "pending") {
    return {
      icon: Loader2,
      tone: "active",
      spin: true,
      label: t("conversationFlow.parallelGroup.running"),
    };
  }
  return {
    icon: Circle,
    tone: "neutral",
    label: t("conversationFlow.parallelGroup.default"),
  };
}

function laneTone(status: TimelineEventStatus): "neutral" | "active" | "success" | "error" {
  if (status === "failed" || status === "blocked" || status === "cancelled") return "error";
  if (status === "completed" || status === "skipped") return "success";
  if (status === "in_progress" || status === "pending") return "active";
  return "neutral";
}

function isActiveStatus(status: TimelineEventStatus): boolean {
  return status === "in_progress" || status === "pending";
}

function isActiveImageGenerationLane(lane: ParallelGroupLane): boolean {
  return lane.toolName === "generate_image" && isActiveStatus(lane.status);
}

function hasActiveImageGenerationLane(group: ParallelGroupProjection): boolean {
  return group.lanes.some(isActiveImageGenerationLane);
}

function isBrowserToolGroup(group: ParallelGroupProjection): boolean {
  return group.lanes.length > 0 && group.lanes.every((lane) => isBrowserToolName(lane.toolName));
}

function ImageGenerationFramePreview() {
  const { t } = useTranslation();
  return (
    <div
      className="parallel-group-feed-image-frame"
      role="status"
      aria-live="polite"
      aria-label={t("conversationFlow.parallelGroup.generatingImage")}
    >
      <span className="parallel-group-feed-image-frame-core" aria-hidden="true" />
      <span className="parallel-group-feed-image-frame-sheen" aria-hidden="true" />
    </div>
  );
}

function buildParallelGroupTitle(
  group: ParallelGroupProjection,
  isActive: boolean,
  t: Translator,
): string {
  const count = group.lanes.length;
  if (isBrowserToolGroup(group)) {
    return isActive
      ? t("conversationFlow.parallelGroup.usingBrowser")
      : t("conversationFlow.parallelGroup.usedBrowser");
  }

  const singleLaneTitle =
    count === 1 && typeof group.lanes[0]?.title === "string" ? group.lanes[0].title.trim() : "";
  if (singleLaneTitle) {
    return singleLaneTitle;
  }
  const label = typeof group.label === "string" ? group.label.trim() : "";
  if (label && !isToolBatchLabel(label) && !/^tools:/i.test(label)) {
    return label;
  }
  const toolNames = Array.from(
    new Set(
      group.lanes
        .map((lane) => (typeof lane.toolName === "string" ? lane.toolName.trim() : ""))
        .filter((name) => name.length > 0),
    ),
  );

  if (toolNames.length === 1) {
    const tool = toolNames[0];
    if (tool === "web_fetch" || tool === "http_request") {
      return isActive
        ? count === 1
          ? t("conversationFlow.parallelGroup.fetchingPages.one", { count })
          : t("conversationFlow.parallelGroup.fetchingPages.many", { count })
        : count === 1
          ? t("conversationFlow.parallelGroup.fetchedPages.one", { count })
          : t("conversationFlow.parallelGroup.fetchedPages.many", { count });
    }
    if (tool === "web_search") {
      return isActive
        ? t("conversationFlow.parallelGroup.searchingWeb")
        : t("conversationFlow.parallelGroup.searchedWeb");
    }
    if (tool === "read_file" || tool === "read_files") {
      return isActive
        ? count === 1
          ? t("conversationFlow.parallelGroup.readingFiles.one", { count })
          : t("conversationFlow.parallelGroup.readingFiles.many", { count })
        : count === 1
          ? t("conversationFlow.parallelGroup.readFiles.one", { count })
          : t("conversationFlow.parallelGroup.readFiles.many", { count });
    }
  }

  return isActive
    ? count === 1
      ? t("conversationFlow.parallelGroup.runningTasks.one", { count })
      : t("conversationFlow.parallelGroup.runningTasks.many", { count })
    : count === 1
      ? t("conversationFlow.parallelGroup.completedTasks.one", { count })
      : t("conversationFlow.parallelGroup.completedTasks.many", { count });
}

export function ParallelGroupFeed({
  group,
  timeLabel,
  formatTime: _formatTime,
  showConnectorAbove = false,
  showConnectorBelow = false,
  expanded = false,
  onToggle,
  replay = false,
}: ParallelGroupFeedProps) {
  void _formatTime;
  const { t } = useTranslation();
  const isActive =
    isActiveStatus(group.status) || group.lanes.some((lane) => isActiveStatus(lane.status));
  // Hooks run before the empty-group return: a group can gain lanes while it streams.
  const indicator = useMemo(() => buildIndicatorForStatus(group.status, t), [group.status, t]);
  const groupTitle = useMemo(
    () => buildParallelGroupTitle(group, isActive, t),
    [group, isActive, t],
  );

  if (group.lanes.length === 0) {
    return null;
  }

  const singleLane = group.lanes.length === 1 ? group.lanes[0] : null;
  const isBrowserGroup = isBrowserToolGroup(group);
  const showImageGenerationFrame = hasActiveImageGenerationLane(group);
  const hasExpandableDetails = group.lanes.length > 1 || isBrowserGroup;

  if (singleLane && !isBrowserGroup) {
    return (
      <div className="timeline-event parallel-group-feed-single">
        <div className="parallel-group-feed-lane parallel-group-feed-single-lane">
          <span
            className={`parallel-group-feed-lane-dot tone-${laneTone(singleLane.status)}`}
            aria-hidden="true"
          />
          <div className="parallel-group-feed-lane-title" title={groupTitle}>
            {groupTitle}
          </div>
        </div>
        {showImageGenerationFrame ? <ImageGenerationFramePreview /> : null}
      </div>
    );
  }

  const title = (
    <span>
      {groupTitle}
      {hasExpandableDetails && !(groupTitle.match(/\b\d+\b/) && group.lanes.length > 0) && (
        <span className="event-title-meta"> ({group.lanes.length})</span>
      )}
    </span>
  );

  return (
    <StepFeed
      title={title}
      titleTooltip={groupTitle}
      timeLabel={timeLabel}
      hideTime
      indicator={indicator}
      showConnectorAbove={showConnectorAbove}
      showConnectorBelow={showConnectorBelow}
      expandable={hasExpandableDetails}
      expanded={hasExpandableDetails && expanded}
      onToggle={hasExpandableDetails ? onToggle : undefined}
      details={
        hasExpandableDetails && expanded ? (
          <div className="parallel-group-feed-details">
            {group.lanes.map((lane) => (
              <div key={lane.laneKey} className="parallel-group-feed-lane">
                <span
                  className={`parallel-group-feed-lane-dot tone-${laneTone(lane.status)}`}
                  aria-hidden="true"
                />
                <div className="parallel-group-feed-lane-title" title={lane.title}>
                  {lane.title}
                </div>
              </div>
            ))}
            {showImageGenerationFrame ? <ImageGenerationFramePreview /> : null}
          </div>
        ) : undefined
      }
      replay={replay}
    />
  );
}
