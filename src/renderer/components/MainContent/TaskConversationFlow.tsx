import { messageMenuRef } from "./message-menu-source";
import { FeedRowNodeCache } from "./feed-row-node-cache";
import { getFollowUpHold } from "../../utils/task-working-state";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import { useUsageLimitWait } from "../../state/usage-limit-store";
import { createPortal, flushSync } from "react-dom";
import { supersededAnswerSurfaceEvents } from "../../utils/superseded-answer-surfaces";
import { useTranscriptSearchJump } from "./useTranscriptSearchJump";
import { projectTranscriptSearchRow, type TranscriptSearchJump } from "./transcript-search-jump";
import { useSessionFind } from "../../hooks/useSessionFind";
import { SessionFindBar } from "./SessionFindBar";
import { SessionCatchUpBanner } from "./SessionCatchUpBanner";
import { TurnBookmarkButton } from "./TurnBookmarkButton";
import { useTurnBookmarks } from "../../hooks/useTurnBookmarks";
import { INITIAL_PROMPT_TURN_ID, JUMP_TO_TURN_EVENT } from "../../utils/turn-bookmarks";
import { SESSION_FIND_PROMPT_KEY } from "../../utils/session-find";
import {
  ReplacedVersionNote,
  ReplyVersionSwitcher,
  RetryNote,
  RetryReplyButton,
} from "./ReplyVersions";
import { buildReplyVersions, describeRetryMessage } from "../../utils/reply-versions";
import { useSessionCatchUp } from "../../hooks/useSessionCatchUp";
import { resolveBotMascot } from "../../../shared/bot-mascots";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Components } from "react-markdown";
import {
  AgentTeamRun,
  IntegrationMentionSelection,
  QuotedAssistantMessage,
  StepFeedbackAction,
  Task,
  TaskEvent,
  Workspace,
} from "../../../shared/types";
import { parseCodeBlockRunMessage } from "../../../shared/terminal-output-text";
import { approvalReplyDisplayText } from "../../../shared/approval-reply-message";
import { MESSAGE_FEEDBACK_REASON_OPTIONS } from "../../../shared/message-feedback-reasons";
import { type CodeBlockRunTarget } from "../../utils/code-block-runs";
import type { ChatInlineFrame } from "../../../shared/mailbox";
import { isWaitingToBeRead } from "../../../shared/queued-task-input";
import { parseUserMessageAttachmentMetadata } from "../../../shared/user-message-attachments";
import { CollaborativeSummaryPanel } from "../CollaborativeSummaryPanel";
import { AgentLifecycleRow } from "../timeline/AgentLifecycleRow";
import { assignAgentGlyphs } from "../../utils/agent-glyphs";
import { type AgentLifecycleRow as AgentLifecycleRowModel } from "../../utils/agent-lifecycle-rows";
import { CliAgentFrame } from "../CliAgentFrame";
import { resolveCliAgentType } from "../../../shared/cli-agent-detection";
import { AssistantMessageContent } from "../AssistantMessageContent";
import type { TaskCitation } from "./task-citations";
import { AutoMailComposeFrame, MailComposeFrame } from "../MailComposeFrame";
import { ApprovalActionCard } from "../ApprovalActionCard/ApprovalActionCard";
import { normalizeApprovalActionCard } from "../../../shared/approval-action-card";
import { ApprovalReceiptLine } from "./ApprovalReceiptLine";
import {
  collectStrandedCommandOutputs,
  commandFailed,
  commandStepLabel,
  foldStepRuns,
  type StepRunPart,
} from "./step-run-fold";
import { stepActionForTool, type StepAction } from "./step-run-summary";
import { QuestionAnswersCard } from "./QuestionAnswersCard";
import { foldAdjacentAgentMessageRows, summarizeAgentMessageGroup } from "./agent-message-fold";
import { deriveApprovalReceipts, getApprovalReceiptSignature } from "../../utils/approval-receipts";
import { deriveQuestionAnswers, getQuestionAnswersSignature } from "../../utils/question-answers";
import { MemoryUsedAffordance } from "../memory/MemoryUsedAffordance";
import { type AgentContext } from "../../hooks/useAgentContext";
import {
  hasTaskOutputs,
  resolveTaskOutputSummaryFromCompletionEvent,
} from "../../utils/task-outputs";
import {
  getAgentMessageReceipt,
  parseAgentMessageProtocolResult,
} from "../../utils/agent-message-receipt";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { findLatestActivityEvent } from "../../utils/task-event-visibility";
import {
  markRendererPerfEvent,
  markRendererStartup,
  markTaskEventRenderable,
  markTaskEventVisible,
  recordRendererRender,
} from "../../utils/renderer-perf";
import { extractAttachmentNames } from "../utils/attachment-content";
import {
  type CommandOutputSession,
  type SharedTaskEventUiState,
} from "../../utils/task-event-derived";
import { Check as CheckIcon, Ellipsis, Loader2, ThumbsDown, ThumbsUp } from "lucide-react";
import { GeneratedOutputStack } from "./GeneratedOutputStack";
import { useVirtualList } from "../../hooks/useVirtualList";
import { deriveRunStops } from "../../utils/run-stops";
import { namedActivityLabel } from "../../utils/task-status-projection";
import { isActivityBlockInLatestTurn } from "../../utils/task-turn-timing";
import { TASK_FEED_MEASUREMENT_LAYOUT_VERSION } from "./main-content-constants";
import type { SettingsTab } from "./main-content-types";
import {
  collectGeneratedImageStacks,
  estimateGeneratedImageStackHeight,
  findShownAnchorEventId,
  getInlinePreviewKindForTaskEvent,
  type GeneratedImageStack,
  isReadableAssistantMessage,
} from "./artifact-logic";
import { collectTurnOutputSummaries } from "./turn-outputs";
import { TurnOutputsRow } from "./TurnOutputsRow";
import { useTurnChanges } from "../../hooks/useTurnChanges";
import { FIRST_TURN_KEY } from "../../../shared/turn-changes";
import { collectTurnProposalGroups } from "./turn-proposals";
import { ConnectorScreenCard } from "./ConnectorScreenCard";
import { collectConnectorScreens, type ShownConnectorScreen } from "./connector-screens";
import { collectChildSessions, type StartedChildSession } from "./child-sessions";
import { ChildSessionCard } from "./ChildSessionCard";
import { ConnectedSuggestedTasksCard } from "./SuggestedTasksCard";
import { ConnectedSkillDraftCard } from "./SkillDraftCard";
import { groupsByLastTimelineItem, placeSkillDrafts } from "./turn-skill-drafts";
import {
  getAssistantBubbleStatusLabel,
  isAssistantMessageInLatestTurn,
  getCompletionSummaryText,
  normalizeInitialPromptText,
  shouldSuppressInitialPromptUserEvent,
} from "./task-event-presentation";
import {
  cleanAssistantMessageForDisplay,
  hasDisplayableAssistantText,
  normalizeTimelineTitleMarkdownForDisplay,
} from "./markdown-normalization";
import {
  CollapsibleUserBubble,
  DeferredMarkdown,
  MessageCopyButton,
  MessageForkButton,
  MessageSpeakButton,
  UserMessageImageGallery,
  UserMessageText,
  getIntegrationMentionsSignature,
  isLastAssistantMessageEvent,
} from "./message-ui";
import { SecondOpinionButton } from "../../second-opinion/SecondOpinionButton";
import { MessageReplyButton, MessageSteering } from "./MessageSteering";
import { EditableMessage, isEditableMessage, MessageEditButton } from "./MessageEdit";
import { AnswerTools } from "./AnswerTools";
import { SecondOpinionLines } from "../../second-opinion/SecondOpinionLines";
import { BotMessageAvatar } from "./BotEarlierConversations";
import { InboundAgentMessage } from "./InboundAgentMessage";
import { type BotMascotLookup } from "./bot-earlier-conversations";
import {
  VIRTUALIZED_FEED_ROW_THRESHOLD,
  applyTurnDisclosures,
  collectTurnWorkStats,
  getTaskFeedRowEvent,
  getFeedTailSpacing,
  getTaskFeedRowSpacing,
  assignTimelineRef,
  collectInlineRunCommandSessionIds,
  deriveAgentReasoningPanelState,
  estimateTaskFeedRowHeight,
  getAutoScrollTargetTop,
  getBootstrapProgressTitle,
  getCommandOutputSessionsRevision,
  collectTurnReplyIds,
  getMemoryReplyEventIds,
  getMidTurnReplyEventIds,
  getStepMessageEventIds,
  getTaskFeedRowVisiblePerfEventId,
  endsWithLiveRow,
  hasAgentReasoningPanelContent,
  type AgentReasoningPanelState,
  isPlanStepLifecycleEvent,
  isQuietActivityBlock,
  joinActivityAroundFileRows,
  mergeAdjacentActivityBlockRows,
  selectVisibleTaskFeedRows,
  shouldShowBootstrapProgressRow,
  shouldUseTurnDisclosures,
  type TaskFeedRow,
  type TaskTimelineItem,
  type TranscriptMode,
} from "./task-feed-logic";
import { TaskFeedReadingAnchorKeeper } from "./reading-anchor";
import { feedRowSignaturesChanged } from "./effect-update-guards";
import {
  canStepEventOwnParallelChildren,
  getAgentLifecycleRecapLine,
  getParallelGroupOwnerStepId,
  getTimelineEventStepId,
  renderEventDetails,
  renderEventTitle,
} from "./timeline-event-rendering";
import { CanvasPreview } from "../CanvasPreview";
import { StepFeed } from "../timeline/StepFeed";
import { ParallelGroupFeed } from "../timeline/ParallelGroupFeed";
import { ActionBlock } from "../timeline/ActionBlock";
import { StepRunLine } from "../timeline/StepRunLine";
import { TurnHeader } from "../timeline/TurnHeader";
import { FileChangeTitle } from "../timeline/FileChangeTitle";
import { summarizeFileChange } from "../timeline/file-change-row";
import { buildActionBlockSummary } from "../timeline/ActionBlockSummary";
import {
  failedToolLabel,
  friendlyToolRunningLabel,
  truncateLabel,
} from "../../utils/timeline-tool-labels";
import { type ParallelGroupProjection } from "../timeline/parallel-group-projection";
import {
  resolveTimelineIndicator,
  shouldShowTimelineBranchStub,
} from "../timeline/timeline-indicators";
import {
  getDisclosureIntent,
  resolveDisclosureExpanded,
  type DisclosureIntentState,
  type DisclosureScope,
} from "../../utils/disclosure-state";
import { AgentReasoningPanel } from "./AgentReasoningPanel";
import { LiveAnswer } from "./LiveAnswer";
import { getAgentLifecycleRowRevision } from "./agent-lifecycle-row-revision";
import {
  getAttachmentNamesWithoutImagePreviews,
  getTruncatedTaskEventDetailId,
} from "./task-event-render-detail";
import { TruncatedText } from "../TruncatedText";

/** Verbose and replay views fold nothing away; one shared set keeps their memos stable. */
const NO_FOLDED_EVENT_IDS: ReadonlySet<string> = new Set();

function getTaskEventPayloadRenderSignature(event: TaskEvent): string {
  const detailId = getTruncatedTaskEventDetailId(event);
  return detailId ? `truncated:${detailId}` : "full";
}

function isChatInlineFrame(value: unknown): value is ChatInlineFrame {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { kind?: unknown }).kind === "mail_compose" &&
    typeof (value as { draftId?: unknown }).draftId === "string"
  );
}

function getTaskEventInlineFrames(event: TaskEvent): ChatInlineFrame[] {
  const frames = (event.payload as { inlineFrames?: unknown } | undefined)?.inlineFrames;
  return Array.isArray(frames) ? frames.filter(isChatInlineFrame) : [];
}

function getPreviousUserMessageText(events: TaskEvent[], beforeIndex: number | undefined): string {
  if (beforeIndex === undefined) return "";
  for (let index = Math.min(beforeIndex - 1, events.length - 1); index >= 0; index -= 1) {
    const event = events[index];
    if (!event || getEffectiveTaskEventType(event) !== "user_message") continue;
    const message = event.payload?.message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

function VirtualizedTaskFeedRow({
  itemKey,
  offsetTop,
  estimatedHeight,
  spacing,
  onHeightChange,
  visiblePerfEventId,
  visibilityEnabled,
  children,
}: {
  itemKey: string;
  offsetTop: number;
  estimatedHeight: number;
  spacing: number;
  onHeightChange: (itemKey: string, height: number) => void;
  visiblePerfEventId: string | null;
  visibilityEnabled: boolean;
  children: React.ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const visibleNotifiedEventIdRef = useRef<string | null>(null);

  const report = useCallback(() => {
    const element = rowRef.current;
    if (!element) return;
    const nextHeight = Math.ceil(element.getBoundingClientRect().height);
    // A row that renders nothing is 0px tall and must report it, or it keeps its estimated
    // height as a blank gap. A row inside a hidden (display: none) view has no layout boxes
    // at all; skip it so a hidden feed does not collapse every row to 0.
    if (nextHeight === 0 && element.getClientRects().length === 0) return;
    onHeightChange(itemKey, nextHeight);
    if (
      nextHeight > 0 &&
      visibilityEnabled &&
      visiblePerfEventId &&
      visibleNotifiedEventIdRef.current !== visiblePerfEventId
    ) {
      visibleNotifiedEventIdRef.current = visiblePerfEventId;
      markTaskEventVisible({ id: visiblePerfEventId }, "measured-row", visibilityEnabled);
    }
  }, [itemKey, onHeightChange, visibilityEnabled, visiblePerfEventId]);

  // Measure on every commit, not only the first: a new row, a folded step group and a dropped
  // stale measurement all change the height, and the feed applies it before that commit paints.
  useLayoutEffect(report);

  // Height changes with no commit of this row: a loaded picture, late Markdown, a narrower window.
  useEffect(() => {
    const element = rowRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [report]);

  return (
    <div
      data-task-feed-virtual-row={itemKey}
      data-task-feed-row={itemKey}
      style={{
        position: "absolute",
        top: offsetTop,
        left: 0,
        right: 0,
        minHeight: estimatedHeight,
      }}
    >
      <div ref={rowRef} className="task-feed-row-body" style={{ paddingTop: spacing }}>
        {children}
      </div>
    </div>
  );
}

/** Tools whose row names a file, a pattern or a command: text to show as it is, not Markdown. */
const PLAIN_TEXT_TITLE_TOOLS: ReadonlySet<string> = new Set([
  "run_command",
  "read_file",
  "read_files",
  "write_file",
  "edit_file",
  "list_directory",
  "glob",
  "grep",
  "search_files",
]);

/** As Markdown, "Read job.sh" would link to a website and "*.py" would turn italic. */
function hasPlainTextTitle(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  return (
    (type === "tool_call" || type === "tool_result") &&
    PLAIN_TEXT_TITLE_TOOLS.has(String(event.payload?.tool ?? ""))
  );
}

function MeasuredTaskFeedRow({
  itemKey,
  spacing,
  visiblePerfEventId,
  enabled,
  children,
}: {
  itemKey: string;
  spacing: number;
  visiblePerfEventId: string | null;
  enabled: boolean;
  children: React.ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const visibleNotifiedEventIdRef = useRef<string | null>(null);

  useEffect(() => {
    const element = rowRef.current;
    if (!element) return;

    let frame = 0;
    const measure = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const nextHeight = Math.ceil(element.getBoundingClientRect().height);
        if (
          nextHeight > 0 &&
          enabled &&
          visiblePerfEventId &&
          visibleNotifiedEventIdRef.current !== visiblePerfEventId
        ) {
          visibleNotifiedEventIdRef.current = visiblePerfEventId;
          markTaskEventVisible({ id: visiblePerfEventId }, "measured-row", enabled);
        }
      });
    };

    measure();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => measure());
      observer.observe(element);
      return () => {
        if (frame) cancelAnimationFrame(frame);
        observer.disconnect();
      };
    }

    return () => {
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled, visiblePerfEventId]);

  return (
    <div ref={rowRef} data-task-feed-row={itemKey} style={{ paddingTop: spacing }}>
      {children}
    </div>
  );
}

function getTaskFeedRowsSignature(rows: TaskFeedRow[]): string {
  return rows.map((row) => `${row.key}:${row.revision}`).join("|");
}

const TaskConversationRenderedRows = memo(
  function TaskConversationRenderedRows({
    searchJump,
    searchRowKey,
    onSearchJumpResult,
    onDismissSearchJump,
    taskId,
    taskSwitchId,
    hasMoreTimelineHistory,
    isLoadingTimelineHistory,
    timelineHistoryError,
    onLoadMoreTimelineHistory,
    rendererPerfLoggingEnabled,
    visibleFeedRows,
    isChatTask,
    isTaskWorking,
    task,
    formatTime,
    isReplayMode,
    transcriptMode,
    canReturnToLiveView,
    onBackToLiveView,
    reasoningPanel,
    reasoningPanelSignature,
    reasoningPanelRole,
    mainBodyRef,
    timelineRef,
    getRenderedFeedRow,
    receiptEventIds,
    newActivityCount = 0,
    onNewActivityCountChange,
  }: {
    searchJump: TranscriptSearchJump | null;
    searchRowKey: string | null;
    onSearchJumpResult?: (requestId: number, found: boolean) => void;
    onDismissSearchJump?: () => void;
    taskId: string | undefined;
    taskSwitchId?: string | null;
    hasMoreTimelineHistory?: boolean;
    isLoadingTimelineHistory?: boolean;
    timelineHistoryError?: string | null;
    onLoadMoreTimelineHistory?: (options?: { loadAll?: boolean }) => void | Promise<void>;
    rendererPerfLoggingEnabled: boolean;
    visibleFeedRows: TaskFeedRow[];
    isChatTask: boolean;
    isTaskWorking: boolean;
    task: Task | null | undefined;
    formatTime: (timestamp: number) => string;
    isReplayMode: boolean;
    transcriptMode: TranscriptMode;
    canReturnToLiveView: boolean;
    onBackToLiveView: () => void;
    reasoningPanel?: React.ReactNode;
    reasoningPanelSignature: string;
    /** An answer is spaced like a reply; every other live line like a step. */
    /** A line only borrows the empty space under the rows, so it moves nothing. */
    reasoningPanelRole: "reply" | "step" | "line";
    mainBodyRef: React.RefObject<HTMLDivElement | null>;
    timelineRef: React.RefObject<HTMLDivElement | null>;
    getRenderedFeedRow: (row: TaskFeedRow) => React.ReactNode;
    /** Answers drawn as a one-line receipt; they are spaced like activity, not like prose. */
    receiptEventIds: ReadonlyMap<string, unknown>;
    newActivityCount?: number;
    onNewActivityCountChange?: React.Dispatch<React.SetStateAction<number>>;
  }) {
    recordRendererRender(
      "MainContent.taskConversationFlow",
      taskId ? `task:${taskId}` : "task:none",
      rendererPerfLoggingEnabled,
    );
    // The live line sits below the rows, so a reader at the latest message stays with it.
    useLayoutEffect(() => {
      const container = mainBodyRef.current;
      if (reasoningPanelSignature && container?.dataset.followingLatest === "true") {
        container.scrollTop = container.scrollHeight;
      }
    }, [mainBodyRef, reasoningPanelSignature]);

    const historyPrependAnchorRef = useRef<{
      taskId: string | undefined;
      scrollTop: number;
      scrollHeight: number;
      rowCount: number;
      observedLoading: boolean;
    } | null>(null);
    const [suppressVirtualAutoScroll, setSuppressVirtualAutoScroll] = useState(false);
    const previousFeedTaskIdRef = useRef(taskId);
    const previousFeedRowCountRef = useRef(visibleFeedRows.length);
    const previousFeedLastRowKeyRef = useRef<string | undefined>(
      visibleFeedRows[visibleFeedRows.length - 1]?.key,
    );

    const renderableFeedRows = useMemo(() => visibleFeedRows, [visibleFeedRows]);
    // The space above each row is part of the row, so a long, virtualized feed (whose rows are
    // placed by their measured height) is spaced exactly like a short one.
    const feedRowSpacing = useMemo(
      () => getTaskFeedRowSpacing(renderableFeedRows, receiptEventIds),
      [receiptEventIds, renderableFeedRows],
    );
    const handleLoadMoreTimelineHistory = useCallback(
      (options?: { loadAll?: boolean }) => {
        // Older pages are only fetched while the user is inspecting the transcript. The
        // live view keeps every conversation message and compact action row visible without
        // exposing a separate "load all history" control.
        const container = mainBodyRef.current;
        if (container) {
          historyPrependAnchorRef.current = {
            taskId,
            scrollTop: container.scrollTop,
            scrollHeight: container.scrollHeight,
            rowCount: renderableFeedRows.length,
            observedLoading: false,
          };
        }
        setSuppressVirtualAutoScroll(true);
        void onLoadMoreTimelineHistory?.(options);
      },
      [mainBodyRef, onLoadMoreTimelineHistory, renderableFeedRows.length, taskId],
    );
    const startupRowsMarkedRef = useRef(false);
    const timelineRowsMarkedTaskIdsRef = useRef<Set<string>>(new Set());
    useEffect(() => {
      if (startupRowsMarkedRef.current || visibleFeedRows.length === 0) return;
      startupRowsMarkedRef.current = true;
      markRendererStartup("first_task_rows_ready", rendererPerfLoggingEnabled, {
        rows: visibleFeedRows.length,
        taskId: taskId ?? "none",
      });
    }, [rendererPerfLoggingEnabled, taskId, visibleFeedRows.length]);
    useEffect(() => {
      const markKey = `${taskId ?? "none"}:${taskSwitchId ?? "initial"}`;
      if (
        !taskId ||
        visibleFeedRows.length === 0 ||
        timelineRowsMarkedTaskIdsRef.current.has(markKey)
      ) {
        return;
      }
      timelineRowsMarkedTaskIdsRef.current.add(markKey);
      markRendererPerfEvent("timeline_first_rows_ready", rendererPerfLoggingEnabled, {
        rows: visibleFeedRows.length,
        taskId,
        switchId: taskSwitchId,
      });
    }, [rendererPerfLoggingEnabled, taskId, taskSwitchId, visibleFeedRows.length]);
    const useVirtualizedFeed =
      transcriptMode !== "delivery" &&
      renderableFeedRows.length >= VIRTUALIZED_FEED_ROW_THRESHOLD &&
      !isReplayMode;
    const [feedRowHeights, setFeedRowHeights] = useState<Map<string, number>>(() => new Map());
    const feedRowHeightsRef = useRef<Map<string, number>>(new Map());
    const feedRowHeightSignaturesRef = useRef<Map<string, string>>(new Map());
    const pendingFeedRowHeightsRef = useRef<Map<string, number>>(new Map());
    const feedRowHeightFlushFrameRef = useRef<number | null>(null);
    const [conversationFlowOffsetTop, setConversationFlowOffsetTop] = useState(0);
    const conversationFlowRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      feedRowHeightsRef.current = feedRowHeights;
    }, [feedRowHeights]);

    useEffect(() => {
      const activeSignatures = new Map(
        renderableFeedRows.map((row) => [
          row.key,
          `${TASK_FEED_MEASUREMENT_LAYOUT_VERSION}:${row.revision}:${row.estimatedHeight}`,
        ]),
      );
      const previousSignatures = feedRowHeightSignaturesRef.current;
      feedRowHeightSignaturesRef.current = activeSignatures;
      // Only a row that changed or left the feed can hold a stale height, and the parent
      // hands over a new rows array on every keystroke.
      if (!feedRowSignaturesChanged(previousSignatures, activeSignatures)) return;
      setFeedRowHeights((prev) => {
        let changed = false;
        const next = new Map<string, number>();
        for (const [key, value] of prev.entries()) {
          const activeSignature = activeSignatures.get(key);
          if (!activeSignature || previousSignatures.get(key) !== activeSignature) {
            changed = true;
            continue;
          }
          next.set(key, value);
        }
        if (changed) {
          feedRowHeightsRef.current = next;
        }
        return changed ? next : prev;
      });
    }, [renderableFeedRows]);

    useEffect(() => {
      if (!rendererPerfLoggingEnabled) return;
      for (const row of renderableFeedRows) {
        const visiblePerfEventId = getTaskFeedRowVisiblePerfEventId(row);
        if (!visiblePerfEventId) continue;
        markTaskEventRenderable({ id: visiblePerfEventId }, rendererPerfLoggingEnabled);
      }
    }, [renderableFeedRows, rendererPerfLoggingEnabled]);

    const flushFeedRowHeights = useCallback(() => {
      feedRowHeightFlushFrameRef.current = null;
      // Take the batch before calling setState: React may run an updater more than once
      // (StrictMode, or replaying an interrupted transition) and keeps only the last result.
      // Clearing the batch inside the updater made that last run see nothing and drop the
      // measurements, leaving rows at their estimated height.
      const measured = pendingFeedRowHeightsRef.current;
      if (measured.size === 0) return;
      pendingFeedRowHeightsRef.current = new Map();
      setFeedRowHeights((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [itemKey, nextHeight] of measured.entries()) {
          const currentHeight = next.get(itemKey);
          if (currentHeight !== undefined && Math.abs(currentHeight - nextHeight) < 2) {
            continue;
          }
          next.set(itemKey, nextHeight);
          changed = true;
        }
        if (changed) {
          feedRowHeightsRef.current = next;
        }
        return changed ? next : prev;
      });
    }, []);

    const handleFeedRowHeightChange = useCallback(
      (itemKey: string, height: number) => {
        const pendingHeight = pendingFeedRowHeightsRef.current.get(itemKey);
        const currentHeight = pendingHeight ?? feedRowHeightsRef.current.get(itemKey);
        if (currentHeight !== undefined && Math.abs(currentHeight - height) < 2) {
          return;
        }
        pendingFeedRowHeightsRef.current.set(itemKey, height);
        if (feedRowHeightFlushFrameRef.current !== null) return;
        // In the frame itself, or the rows would paint once more at their old places.
        feedRowHeightFlushFrameRef.current = window.requestAnimationFrame(() =>
          flushSync(flushFeedRowHeights),
        );
      },
      [flushFeedRowHeights],
    );

    // Rows measure themselves as they commit. Apply that before paint: at its estimated height a
    // new row pushes the feed up by the difference for a frame, and then it drops back.
    useLayoutEffect(() => {
      if (pendingFeedRowHeightsRef.current.size === 0) return;
      if (feedRowHeightFlushFrameRef.current !== null) {
        cancelAnimationFrame(feedRowHeightFlushFrameRef.current);
      }
      flushFeedRowHeights();
    });

    useEffect(
      () => () => {
        if (feedRowHeightFlushFrameRef.current !== null) {
          cancelAnimationFrame(feedRowHeightFlushFrameRef.current);
          feedRowHeightFlushFrameRef.current = null;
        }
      },
      [],
    );

    const setConversationFlowNode = useCallback(
      (node: HTMLDivElement | null) => {
        conversationFlowRef.current = node;
        assignTimelineRef(timelineRef, node);
      },
      [timelineRef],
    );

    useEffect(() => {
      if (!useVirtualizedFeed) {
        setConversationFlowOffsetTop(0);
        return;
      }

      const flow = conversationFlowRef.current;
      if (!flow) return;

      let frame = requestAnimationFrame(() => {
        const nextOffset = Math.max(0, flow.offsetTop);
        setConversationFlowOffsetTop((prev) =>
          Math.abs(prev - nextOffset) < 1 ? prev : nextOffset,
        );
      });

      return () => {
        cancelAnimationFrame(frame);
      };
    }, [useVirtualizedFeed, renderableFeedRows.length]);

    const {
      virtualItems: virtualFeedRows,
      totalHeight: virtualFeedTotalHeight,
      visibleStartIndex,
      isAtBottom,
      scrollToBottom,
      getItemOffset: getVirtualFeedRowOffset,
      syncScrollPosition: syncVirtualFeedScroll,
    } = useVirtualList({
      items: renderableFeedRows,
      containerRef: mainBodyRef as React.RefObject<HTMLElement | null>,
      getItemHeight: (row) =>
        feedRowHeights.get(row.key) ?? row.estimatedHeight + (feedRowSpacing.get(row.key) ?? 0),
      estimatedItemHeight: 160,
      // Rows are measured as they mount; a wider overscan measures them before they scroll
      // into view, so scrolling up through rows the reader has not seen yet stays steady.
      overscan: 12,
      enabled: useVirtualizedFeed,
      scrollOffsetTop: conversationFlowOffsetTop,
      suppressAutoScrollOnItemsChange: suppressVirtualAutoScroll || Boolean(searchJump),
      scrollToLatestOnKeyChange: !searchJump,
      scrollAnchorKey: taskId ?? "new",
    });
    useEffect(() => {
      // Setting the count it already has still queues a parent render. This effect runs
      // after every keystroke in a running session's composer, and those queued renders
      // stacked into "Maximum update depth exceeded", which dropped the typed key.
      const clearNewActivity = () => {
        if (newActivityCount !== 0) onNewActivityCountChange?.(0);
      };
      if (previousFeedTaskIdRef.current !== taskId) {
        previousFeedTaskIdRef.current = taskId;
        previousFeedRowCountRef.current = renderableFeedRows.length;
        previousFeedLastRowKeyRef.current = renderableFeedRows[renderableFeedRows.length - 1]?.key;
        clearNewActivity();
        return;
      }
      const added = Math.max(0, renderableFeedRows.length - previousFeedRowCountRef.current);
      previousFeedRowCountRef.current = renderableFeedRows.length;
      const lastRowKey = renderableFeedRows[renderableFeedRows.length - 1]?.key;
      const previousLastRowKey = previousFeedLastRowKeyRef.current;
      previousFeedLastRowKeyRef.current = lastRowKey;
      const loadingEarlierHistory = historyPrependAnchorRef.current?.observedLoading === true;
      if (loadingEarlierHistory) return;
      // Older history loads in above the reader; only rows after the latest one are new.
      if (added > 0 && lastRowKey === previousLastRowKey) return;
      if (!useVirtualizedFeed || added === 0) {
        if (isAtBottom) clearNewActivity();
        return;
      }
      if (isAtBottom) {
        clearNewActivity();
      } else {
        onNewActivityCountChange?.((count) => count + added);
      }
    }, [
      isAtBottom,
      newActivityCount,
      onNewActivityCountChange,
      renderableFeedRows,
      taskId,
      useVirtualizedFeed,
    ]);
    // A short feed is not virtualized, so the virtual list cannot report reaching the top.
    // Track it from the scroll container instead; a feed that does not overflow shows its top.
    const [isNearFeedTop, setIsNearFeedTop] = useState(false);
    useEffect(() => {
      const container = mainBodyRef.current;
      if (useVirtualizedFeed || !container) return;
      const update = () => {
        const fitsWithoutScrolling = container.scrollHeight <= container.clientHeight + 1;
        setIsNearFeedTop(fitsWithoutScrolling || container.scrollTop < 120);
      };
      update();
      container.addEventListener("scroll", update, { passive: true });
      return () => container.removeEventListener("scroll", update);
    }, [mainBodyRef, renderableFeedRows.length, useVirtualizedFeed]);
    const [readerHistoryRequest, setReaderHistoryRequest] = useState<number | null>(null);
    useEffect(() => {
      if (!searchJump) return;
      const container = mainBodyRef.current;
      if (!container) return;
      const unlock = () => setReaderHistoryRequest(searchJump.requestId);
      const onWheel = (event: WheelEvent) => {
        if (event.deltaY < 0) unlock();
      };
      const onKey = (event: KeyboardEvent) => {
        if (["ArrowUp", "PageUp", "Home"].includes(event.key)) unlock();
      };
      const onPointer = (event: PointerEvent) => {
        if (event.clientX - container.getBoundingClientRect().left >= container.clientWidth)
          unlock();
      };
      container.addEventListener("wheel", onWheel, { passive: true });
      container.addEventListener("touchstart", unlock, { passive: true });
      container.addEventListener("keydown", onKey);
      container.addEventListener("pointerdown", onPointer);
      return () => {
        container.removeEventListener("wheel", onWheel);
        container.removeEventListener("touchstart", unlock);
        container.removeEventListener("keydown", onKey);
        container.removeEventListener("pointerdown", onPointer);
      };
    }, [mainBodyRef, searchJump]);
    // Earlier pages load as the user reaches the top of the step feed in any mode that shows
    // steps; the summary-only delivery view has no older steps to show. A finished bot chat
    // is delivered as its full message thread, so its older messages still scroll in.
    useEffect(() => {
      if (
        (searchJump && readerHistoryRequest !== searchJump.requestId) ||
        (transcriptMode === "delivery" && task?.agentConfig?.botConversation !== true) ||
        !hasMoreTimelineHistory ||
        isLoadingTimelineHistory ||
        timelineHistoryError
      ) {
        return;
      }
      const reachedTop = useVirtualizedFeed ? !isAtBottom && visibleStartIndex <= 2 : isNearFeedTop;
      if (!reachedTop) return;
      handleLoadMoreTimelineHistory({ loadAll: false });
    }, [
      handleLoadMoreTimelineHistory,
      hasMoreTimelineHistory,
      task?.agentConfig?.botConversation,
      searchJump,
      readerHistoryRequest,
      isAtBottom,
      isLoadingTimelineHistory,
      isNearFeedTop,
      timelineHistoryError,
      transcriptMode,
      useVirtualizedFeed,
      visibleStartIndex,
    ]);
    const renderedFeedRows = useMemo(
      () => (useVirtualizedFeed ? virtualFeedRows.map((row) => row.item) : renderableFeedRows),
      [useVirtualizedFeed, virtualFeedRows, renderableFeedRows],
    );
    const renderedFeedNodeByKey = useMemo(
      () =>
        new Map(
          renderedFeedRows.map((row) => {
            const node = row.kind === "history-control" ? null : getRenderedFeedRow(row);
            return [row.key, node] as const;
          }),
        ),
      [getRenderedFeedRow, handleLoadMoreTimelineHistory, renderedFeedRows],
    );
    useEffect(() => {
      if (isLoadingTimelineHistory && historyPrependAnchorRef.current) {
        historyPrependAnchorRef.current.observedLoading = true;
      }
    }, [isLoadingTimelineHistory]);
    useLayoutEffect(() => {
      if (isLoadingTimelineHistory) return;
      const anchor = historyPrependAnchorRef.current;
      const container = mainBodyRef.current;
      if (!anchor || !container) {
        if (suppressVirtualAutoScroll) setSuppressVirtualAutoScroll(false);
        return;
      }
      if (!anchor.observedLoading && renderableFeedRows.length === anchor.rowCount) {
        return;
      }
      historyPrependAnchorRef.current = null;
      if (anchor.taskId !== taskId) {
        if (suppressVirtualAutoScroll) setSuppressVirtualAutoScroll(false);
        return;
      }

      // The reading anchor below already kept the reader's row in place as the earlier rows
      // arrived; moving the scroll position again here would jump.
      if (suppressVirtualAutoScroll) setSuppressVirtualAutoScroll(false);
    }, [
      isLoadingTimelineHistory,
      mainBodyRef,
      renderableFeedRows.length,
      suppressVirtualAutoScroll,
      taskId,
      useVirtualizedFeed,
      virtualFeedTotalHeight,
    ]);
    // Keep the row the reader is looking at in place when rows above it change: earlier
    // history arriving at the top, the feed switching to its virtualized layout, or rows above
    // the viewport being measured. Runs after every commit, before paint, so the reader never
    // sees the content shift. A reader on the latest message is followed by the bottom pin
    // instead.
    const virtualFeedListRef = useRef<HTMLDivElement | null>(null);
    const readingAnchorRef = useRef<TaskFeedReadingAnchorKeeper | null>(null);
    const readingAnchor = (readingAnchorRef.current ??= new TaskFeedReadingAnchorKeeper());
    const captureReadingAnchor = useCallback(() => {
      readingAnchor.noteScroll(mainBodyRef.current, taskId);
    }, [mainBodyRef, readingAnchor, taskId]);
    useEffect(() => {
      const container = mainBodyRef.current;
      if (!container) return;
      container.addEventListener("scroll", captureReadingAnchor, { passive: true });
      return () => container.removeEventListener("scroll", captureReadingAnchor);
    }, [captureReadingAnchor, mainBodyRef]);
    const keepReadingPosition = () => {
      const container = mainBodyRef.current;
      if (!container) return;
      // A reader following the latest message stays on it through every commit, before paint;
      // rows still loading or being measured keep growing the feed under them.
      if (container.dataset.followingLatest === "true") {
        readingAnchor.clear();
        const target = getAutoScrollTargetTop(container.scrollHeight, container.clientHeight);
        if (Math.abs(container.scrollTop - target) >= 2) {
          container.scrollTop = target;
          if (useVirtualizedFeed) syncVirtualFeedScroll();
        }
        return;
      }
      // The virtualized list may not render the anchored row in this commit: it windows by the
      // previous scroll position, and the row moved (earlier history arrived, or the feed just
      // switched to its virtualized layout). Place it from its laid-out offset instead, then
      // re-window at once so the reader never sees the rows from the old position.
      const rewindow = readingAnchor.restore(container, taskId, (key) => {
        const virtualList = virtualFeedListRef.current;
        if (!useVirtualizedFeed || !virtualList) return null;
        const offset = getVirtualFeedRowOffset(
          renderableFeedRows.findIndex((row) => row.key === key),
        );
        if (offset === null) return null;
        return (
          virtualList.getBoundingClientRect().top - container.getBoundingClientRect().top + offset
        );
      });
      if (rewindow) syncVirtualFeedScroll();
    };
    useLayoutEffect(keepReadingPosition);
    const keepReadingPositionRef = useRef(keepReadingPosition);
    keepReadingPositionRef.current = keepReadingPosition;
    // A panel or divider that changes the feed's width wraps the text again without a commit.
    useEffect(() => {
      const container = mainBodyRef.current;
      if (!container || typeof ResizeObserver === "undefined") return;
      let width = container.clientWidth;
      const observer = new ResizeObserver(() => {
        if (container.clientWidth === width) return;
        width = container.clientWidth;
        keepReadingPositionRef.current();
      });
      observer.observe(container);
      return () => observer.disconnect();
    }, [mainBodyRef]);
    // Find in session (Cmd/Ctrl+F). A row outside the virtualized window is scrolled in first.
    const revealFindRow = useCallback(
      (key: string) => {
        const container = mainBodyRef.current;
        const virtualList = virtualFeedListRef.current;
        const rowIndex = renderableFeedRows.findIndex((row) => row.key === key);
        if (!container || !virtualList || !useVirtualizedFeed || rowIndex < 0) return false;
        const offset = getVirtualFeedRowOffset(rowIndex);
        if (offset === null) return false;
        const listTop =
          virtualList.getBoundingClientRect().top - container.getBoundingClientRect().top;
        readingAnchor.clear();
        container.scrollTop += listTop + offset - container.clientHeight / 3;
        syncVirtualFeedScroll();
        return true;
      },
      [
        getVirtualFeedRowOffset,
        mainBodyRef,
        readingAnchor,
        renderableFeedRows,
        syncVirtualFeedScroll,
        useVirtualizedFeed,
      ],
    );
    useTranscriptSearchJump({
      jump: searchJump,
      rowKey: searchRowKey,
      rowMounted:
        searchRowKey === SESSION_FIND_PROMPT_KEY ||
        (Boolean(searchRowKey) && renderedFeedRows.some((row) => row.key === searchRowKey)),
      virtualized: useVirtualizedFeed,
      containerRef: mainBodyRef,
      revealRow: revealFindRow,
      captureAnchor: () => {
        readingAnchor.clear();
        captureReadingAnchor();
      },
      onResult: onSearchJumpResult,
      onDismiss: onDismissSearchJump,
    });
    const sessionFind = useSessionFind({
      taskId,
      rows: renderableFeedRows,
      containerRef: mainBodyRef,
      revealRow: revealFindRow,
    });
    const [sessionFindHost, setSessionFindHost] = useState<HTMLElement | null>(null);
    // "While you were away": replies that came in since this session was last on screen.
    const catchUp = useSessionCatchUp(taskId, renderableFeedRows);
    const [catchUpHost, setCatchUpHost] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => {
      setCatchUpHost(
        catchUp.count > 0
          ? (mainBodyRef.current?.querySelector<HTMLElement>("[data-session-find-host]") ?? null)
          : null,
      );
    }, [mainBodyRef, catchUp.count, taskId]);
    const jumpToCatchUp = useCallback(() => {
      const key = catchUp.firstKey;
      catchUp.dismiss();
      if (!key) return;
      const find = () =>
        mainBodyRef.current?.querySelector<HTMLElement>(
          `[data-task-feed-row="${CSS.escape(key)}"]`,
        ) ?? null;
      const row = find();
      if (row) {
        row.scrollIntoView({ block: "start" });
        return;
      }
      // Not rendered yet (a long, virtualized feed): bring it in, then line it up.
      if (revealFindRow(key))
        requestAnimationFrame(() => find()?.scrollIntoView({ block: "start" }));
    }, [catchUp, mainBodyRef, revealFindRow]);
    // A bookmark picked from the session's "…" menu: scroll to that turn, loading older
    // history first when it isn't loaded yet.
    const [pendingJump, setPendingJump] = useState<string | null>(null);
    useEffect(() => {
      const onJump = (event: Event) => {
        const detail = (event as CustomEvent<{ taskId?: string; eventId?: string }>).detail;
        if (detail?.taskId === taskId && detail.eventId) setPendingJump(detail.eventId);
      };
      window.addEventListener(JUMP_TO_TURN_EVENT, onJump);
      return () => window.removeEventListener(JUMP_TO_TURN_EVENT, onJump);
    }, [taskId]);
    useEffect(() => {
      if (!pendingJump) return;
      if (pendingJump === INITIAL_PROMPT_TURN_ID) {
        // The session's first message sits above the whole history.
        if (hasMoreTimelineHistory && onLoadMoreTimelineHistory) {
          if (!isLoadingTimelineHistory) void onLoadMoreTimelineHistory({ loadAll: true });
          return;
        }
        setPendingJump(null);
        const prompt = mainBodyRef.current?.querySelector<HTMLElement>(
          `[data-session-find-root="${CSS.escape(SESSION_FIND_PROMPT_KEY)}"]`,
        );
        if (prompt) prompt.scrollIntoView({ block: "start" });
        else mainBodyRef.current?.scrollTo({ top: 0 });
        return;
      }
      const row = renderableFeedRows.find(
        (candidate) =>
          candidate.kind === "timeline" &&
          candidate.item.kind === "event" &&
          candidate.item.event.id === pendingJump,
      );
      if (!row) {
        if (hasMoreTimelineHistory && !isLoadingTimelineHistory && onLoadMoreTimelineHistory) {
          void onLoadMoreTimelineHistory({ loadAll: true });
        } else if (!hasMoreTimelineHistory) {
          setPendingJump(null);
        }
        return;
      }
      setPendingJump(null);
      const find = () =>
        mainBodyRef.current?.querySelector<HTMLElement>(
          `[data-task-feed-row="${CSS.escape(row.key)}"]`,
        ) ?? null;
      const element = find();
      if (element) element.scrollIntoView({ block: "start" });
      else if (revealFindRow(row.key))
        requestAnimationFrame(() => find()?.scrollIntoView({ block: "start" }));
    }, [
      pendingJump,
      renderableFeedRows,
      hasMoreTimelineHistory,
      isLoadingTimelineHistory,
      onLoadMoreTimelineHistory,
      mainBodyRef,
      revealFindRow,
    ]);
    useLayoutEffect(() => {
      setSessionFindHost(
        sessionFind.open
          ? (mainBodyRef.current?.querySelector<HTMLElement>("[data-session-find-host]") ?? null)
          : null,
      );
    }, [mainBodyRef, sessionFind.open, taskId]);

    const showBootstrapProgress = shouldShowBootstrapProgressRow({
      isTaskWorking,
      visibleRenderableFeedRowsLength: renderableFeedRows.length,
      isChatTask,
    });
    const bootstrapProgressTitle = getBootstrapProgressTitle(task);
    const bootstrapProgressTimeLabel =
      task && typeof task.createdAt === "number" && Number.isFinite(task.createdAt)
        ? formatTime(task.createdAt)
        : "";

    return (
      <div className="conversation-flow" ref={setConversationFlowNode}>
        {catchUp.count > 0 &&
          catchUpHost &&
          createPortal(
            <SessionCatchUpBanner
              count={catchUp.count}
              onJump={jumpToCatchUp}
              onDismiss={catchUp.dismiss}
            />,
            catchUpHost,
          )}
        {sessionFind.open &&
          sessionFindHost &&
          createPortal(
            <SessionFindBar
              query={sessionFind.query}
              index={sessionFind.index}
              matchCount={sessionFind.matchCount}
              capped={sessionFind.capped}
              focusToken={sessionFind.focusToken}
              hasEarlierHistory={Boolean(hasMoreTimelineHistory) && !timelineHistoryError}
              isLoadingEarlierHistory={Boolean(isLoadingTimelineHistory)}
              onLoadEarlierHistory={() => handleLoadMoreTimelineHistory({ loadAll: true })}
              onQueryChange={sessionFind.setQuery}
              onStep={sessionFind.step}
              onClose={sessionFind.close}
            />,
            sessionFindHost,
          )}
        {transcriptMode === "inspect" && canReturnToLiveView && (
          <div
            style={{
              marginBottom: 12,
              padding: "10px 12px",
              border: "1px solid var(--border-color, rgba(255,255,255,0.12))",
              borderRadius: 10,
              background: "var(--surface-secondary, rgba(255,255,255,0.04))",
              color: "var(--text-secondary, rgba(255,255,255,0.72))",
              fontSize: 12,
              lineHeight: 1.45,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <span>Inspecting the full transcript.</span>
            <button type="button" className="action-block-show-all-btn" onClick={onBackToLiveView}>
              Back to live view
            </button>
          </div>
        )}
        {newActivityCount > 0 && (
          <button
            type="button"
            className="activity-new-items timeline-new-activity"
            onClick={() => {
              onNewActivityCountChange?.(0);
              scrollToBottom();
            }}
          >
            {newActivityCount} new activit
            {newActivityCount === 1 ? "y" : "ies"}
          </button>
        )}
        {/* One child of the flow, so its gap adds nothing to the space above the live line. */}
        <div>
          {showBootstrapProgress ? (
            <StepFeed
              title={
                <span className="thinking-title" aria-label={bootstrapProgressTitle}>
                  {bootstrapProgressTitle}
                  <span className="thinking-ellipsis" aria-hidden="true">
                    <span>.</span>
                    <span>.</span>
                    <span>.</span>
                  </span>
                </span>
              }
              timeLabel={bootstrapProgressTimeLabel}
              indicator={{ icon: Loader2, tone: "active", spin: true, label: "In progress" }}
              expandable={false}
              expanded={false}
            />
          ) : !useVirtualizedFeed ? (
            <div className="task-feed-rows">
              {renderedFeedRows.map((row) => (
                <MeasuredTaskFeedRow
                  key={row.key}
                  itemKey={row.key}
                  spacing={feedRowSpacing.get(row.key) ?? 0}
                  visiblePerfEventId={getTaskFeedRowVisiblePerfEventId(row)}
                  enabled={Boolean(rendererPerfLoggingEnabled)}
                >
                  {renderedFeedNodeByKey.get(row.key) ?? null}
                </MeasuredTaskFeedRow>
              ))}
            </div>
          ) : (
            <div
              ref={virtualFeedListRef}
              style={{ height: virtualFeedTotalHeight, position: "relative" }}
            >
              {virtualFeedRows.map((virtualRow) => (
                <VirtualizedTaskFeedRow
                  key={virtualRow.item.key}
                  itemKey={virtualRow.item.key}
                  offsetTop={virtualRow.offsetTop}
                  estimatedHeight={virtualRow.height}
                  spacing={feedRowSpacing.get(virtualRow.item.key) ?? 0}
                  onHeightChange={handleFeedRowHeightChange}
                  visiblePerfEventId={getTaskFeedRowVisiblePerfEventId(virtualRow.item)}
                  visibilityEnabled={Boolean(rendererPerfLoggingEnabled)}
                >
                  {renderedFeedNodeByKey.get(virtualRow.item.key) ?? null}
                </VirtualizedTaskFeedRow>
              ))}
            </div>
          )}
          {/* After the rows, where the reader follows a long session. */}
          {reasoningPanel ? (
            <div
              className={`feed-tail-${reasoningPanelRole}`}
              style={{
                paddingTop: getFeedTailSpacing(
                  renderableFeedRows,
                  receiptEventIds,
                  reasoningPanelRole,
                ),
              }}
            >
              {reasoningPanel}
            </div>
          ) : null}
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.searchJump === next.searchJump &&
    prev.searchRowKey === next.searchRowKey &&
    prev.onSearchJumpResult === next.onSearchJumpResult &&
    prev.onDismissSearchJump === next.onDismissSearchJump &&
    prev.taskId === next.taskId &&
    prev.taskSwitchId === next.taskSwitchId &&
    prev.hasMoreTimelineHistory === next.hasMoreTimelineHistory &&
    prev.isLoadingTimelineHistory === next.isLoadingTimelineHistory &&
    prev.timelineHistoryError === next.timelineHistoryError &&
    prev.onLoadMoreTimelineHistory === next.onLoadMoreTimelineHistory &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled &&
    prev.isChatTask === next.isChatTask &&
    prev.isTaskWorking === next.isTaskWorking &&
    prev.newActivityCount === next.newActivityCount &&
    prev.onNewActivityCountChange === next.onNewActivityCountChange &&
    prev.task?.status === next.task?.status &&
    prev.task?.createdAt === next.task?.createdAt &&
    prev.formatTime === next.formatTime &&
    prev.isReplayMode === next.isReplayMode &&
    prev.transcriptMode === next.transcriptMode &&
    prev.canReturnToLiveView === next.canReturnToLiveView &&
    prev.onBackToLiveView === next.onBackToLiveView &&
    prev.reasoningPanelSignature === next.reasoningPanelSignature &&
    prev.mainBodyRef === next.mainBodyRef &&
    prev.timelineRef === next.timelineRef &&
    prev.getRenderedFeedRow === next.getRenderedFeedRow &&
    prev.receiptEventIds === next.receiptEventIds &&
    getTaskFeedRowsSignature(prev.visibleFeedRows) ===
      getTaskFeedRowsSignature(next.visibleFeedRows),
);

interface TaskConversationFlowProps {
  searchJump?: TranscriptSearchJump | null;
  searchEvent?: TaskEvent;
  onSearchJumpResult?: (requestId: number, found: boolean) => void;
  onDismissSearchJump?: () => void;
  rendererPerfLoggingEnabled?: boolean | undefined;
  taskSwitchId?: string | null | undefined;
  hasMoreTimelineHistory?: boolean | undefined;
  isLoadingTimelineHistory?: boolean | undefined;
  timelineHistoryError?: string | null | undefined;
  onLoadMoreTimelineHistory?:
    | ((options?: { loadAll?: boolean }) => void | Promise<void>)
    | undefined;
  agentContext: AgentContext;
  onOpenSettings?: ((tab?: SettingsTab) => void) | undefined;
  childEvents: TaskEvent[];
  childTasks: Task[];
  collaborativeRun: AgentTeamRun | null;
  commandOutputSessionsByInsertIndex: Map<number, CommandOutputSession[]>;
  currentStep: {
    description: string;
  } | null;
  eventTitleMarkdownComponents: Components;
  events: TaskEvent[];
  activityGroupsById: Map<string, SharedTaskEventUiState["activityGroups"][number]>;
  /** What the task does now; absent while it doesn't work or waits for the person. */
  nowLabel?: string;
  /** An approval card is open, so the newest step has not run yet. */
  waitsForApproval?: boolean;
  disclosureIntents: DisclosureIntentState;
  toggleDisclosureIntent: (scope: DisclosureScope, id: string, isCurrent?: boolean) => void;
  handleCanvasClose: (sessionId: string) => void;
  handleMessageFeedback: (payload: {
    messageId: string;
    decision: "accepted" | "rejected";
    reason?: string;
  }) => Promise<void>;
  handleStepFeedback: (action: StepFeedbackAction, message?: string) => Promise<void>;
  isChatTask: boolean;
  isTaskWorking: boolean;
  queuedFollowUpIds?: ReadonlySet<string>;
  newActivityCount: number;
  onNewActivityCountChange: React.Dispatch<React.SetStateAction<number>>;
  isReplayMode: boolean;
  codeBlockRunTarget?: CodeBlockRunTarget | undefined;
  defaultTranscriptMode: TranscriptMode;
  /** Show what the agent does right now below the last step. */
  showLiveProgress: boolean;
  transcriptMode: TranscriptMode;
  lastAssistantMessage: TaskEvent | null;
  initialPromptEventId: string | null;
  trimmedPrompt: string;
  markdownComponents: Components;
  answerMarkdownComponents: (citations: TaskCitation[]) => Components;
  readAnswerSources: (event: TaskEvent) => TaskCitation[];
  messageFeedbackMap: Map<string, "accepted" | "rejected">;
  mainBodyRef: React.RefObject<HTMLDivElement | null>;
  onOpenBrowserView?: ((url?: string) => void) | undefined;
  onForkTaskSessionFromEvent?: ((event: TaskEvent) => void) | undefined;
  onReplyWithQuote?: (quote: QuotedAssistantMessage) => void;
  onAskAside?: (quote: QuotedAssistantMessage) => void;
  onSelectChildTask?: ((taskId: string) => void) | undefined;
  onOpenChildAgentSidebar?: ((taskId: string) => void) | undefined;
  onViewTaskOutputs?: ((taskId: string, primaryOutputPath?: string) => void) | undefined;
  onOpenSpreadsheetArtifact?: ((path: string) => void) | undefined;
  onOpenDocumentArtifact?: ((path: string) => void) | undefined;
  onOpenPresentationArtifact?: ((path: string) => void) | undefined;
  onOpenWebArtifact?: ((path: string) => void) | undefined;
  parallelGroupsByAnchorEventId: Map<string, ParallelGroupProjection>;
  rejectMenuOpenFor: string | null;
  rejectMenuRef: React.RefObject<HTMLDivElement | null>;
  renderCommandOutputs: (
    sessions?: CommandOutputSession[],
    options?: { defaultOpen?: boolean },
  ) => React.ReactNode;
  setRejectMenuOpenFor: React.Dispatch<React.SetStateAction<string | null>>;
  setStepFeedbackOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setStepFeedbackText: React.Dispatch<React.SetStateAction<string>>;
  openGeneratedOutput: (path: string, galleryPaths?: string[]) => void;
  formatTime: (timestamp: number) => string;
  shouldRenderTimelineEventInStepFeed: (event: TaskEvent) => boolean;
  toolCallPairing: {
    completions: Map<string, TaskEvent>;
    claimedResultIds: Set<string>;
  };
  hasEventDetails: (event: TaskEvent) => boolean;
  isEventExpanded: (event: TaskEvent) => boolean;
  stepFeedbackOpen: boolean;
  stepFeedbackSending: boolean;
  stepFeedbackText: string;
  suppressedParallelEventIds: Set<string>;
  task: Task;
  botName?: string | undefined;
  botMascotForSender?: BotMascotLookup | undefined;
  timelineItems: TaskTimelineItem[];
  timelineRef: React.RefObject<HTMLDivElement | null>;
  toggleEventExpanded: (eventId: string) => void;
  verboseSteps: boolean;
  voiceEnabled: boolean;
  wrappingUp: boolean;
  onWrapUp?: (() => void) | undefined;
  workspace: Workspace | null;
  returnToDefaultTranscript: () => void;
  openFileInPanel: (path: string) => void;
  botIcon?: string;
  /** Show the card for the tasks each finished turn suggested (propose_task, SuggestedTasksContext). */
  suggestedTasksEnabled?: boolean | undefined;
  /** The skill drafts that have a card (SkillDraftsContext). */
  shownSkillDraftIds?: ReadonlySet<string> | undefined;
}

export const TaskConversationFlow = memo(function TaskConversationFlow(
  props: TaskConversationFlowProps,
) {
  const rendererPerfLoggingEnabled = props.rendererPerfLoggingEnabled;
  const taskSwitchId = props.taskSwitchId;
  const hasMoreTimelineHistory = props.hasMoreTimelineHistory;
  const isLoadingTimelineHistory = props.isLoadingTimelineHistory;
  const timelineHistoryError = props.timelineHistoryError;
  const onLoadMoreTimelineHistory = props.onLoadMoreTimelineHistory;
  const agentContext = props.agentContext;
  const onOpenSettings = props.onOpenSettings;
  const childEvents = props.childEvents;
  const childTasks = props.childTasks;
  const suggestedTasksEnabled = props.suggestedTasksEnabled === true;
  const shownSkillDraftIds = props.shownSkillDraftIds;
  const agentGlyphs = useMemo(() => assignAgentGlyphs(childTasks), [childTasks]);
  const childTasksById = useMemo(
    () => new Map(childTasks.map((childTask) => [childTask.id, childTask])),
    [childTasks],
  );
  const collaborativeRun = props.collaborativeRun;
  const commandOutputSessionsByInsertIndex = props.commandOutputSessionsByInsertIndex;
  const currentStep = props.currentStep;
  const eventTitleMarkdownComponents = props.eventTitleMarkdownComponents;
  const events = props.events;
  const supersededSurfaceEventIds = useMemo(() => supersededAnswerSurfaceEvents(events), [events]);
  const activityGroupsById = props.activityGroupsById;
  const nowLabel = props.nowLabel;
  const disclosureIntents = props.disclosureIntents;
  const toggleDisclosureIntent = props.toggleDisclosureIntent;
  const handleCanvasClose = props.handleCanvasClose;
  const handleMessageFeedback = props.handleMessageFeedback;
  const handleStepFeedback = props.handleStepFeedback;
  const isChatTask = props.isChatTask;
  const isTaskWorking = props.isTaskWorking;
  const newActivityCount = props.newActivityCount;
  const onNewActivityCountChange = props.onNewActivityCountChange;
  const isReplayMode = props.isReplayMode;
  const codeBlockRunTarget = props.codeBlockRunTarget;
  const defaultTranscriptMode = props.defaultTranscriptMode;
  const transcriptMode = props.transcriptMode;
  const lastAssistantMessage = props.lastAssistantMessage;
  // Turns the person bookmarked, to jump back to from the session's "…" menu.
  const turnBookmarks = useTurnBookmarks(props.task?.id);
  // Its card says how it goes on; calling the last answer "Failed" would contradict that.
  const stoppedAtLimit =
    useUsageLimitWait(props.task?.id) !== undefined && props.task?.status === "failed";
  // Replies redone from Retry: their versions, and which version each one shows.
  const replyVersions = useMemo(() => buildReplyVersions(events), [events]);
  const [shownReplyVersion, setShownReplyVersion] = useState<Record<string, number>>({});
  const replyVersionSignature = (eventId: string | undefined): string => {
    if (!eventId) return "-";
    if (replyVersions.retryMessages.has(eventId)) return "retry";
    const version = replyVersions.groupOf.get(eventId);
    if (!version) return "-";
    const count = replyVersions.groups.get(version.root)?.length ?? 0;
    return `${version.root}/${version.version}/${count}/${shownReplyVersion[version.root] ?? -1}`;
  };
  /** The text a version shows: its last reply, a message or a completion summary. */
  const replyVersionText = (found: TaskEvent | undefined): string => {
    if (!found) return "";
    const summary = getCompletionSummaryText(found);
    if (summary) return summary;
    const text = found.payload?.message;
    return typeof text === "string" ? cleanAssistantMessageForDisplay(text) : "";
  };
  const initialPromptEventId = props.initialPromptEventId;
  const { searchEvent, searchJump = null, onSearchJumpResult, onDismissSearchJump } = props;
  const trimmedPrompt = props.trimmedPrompt;
  const markdownComponents = props.markdownComponents;
  const { answerMarkdownComponents, readAnswerSources } = props;
  const messageFeedbackMap = props.messageFeedbackMap;
  const mainBodyRef = props.mainBodyRef;
  const onOpenBrowserView = props.onOpenBrowserView;
  const onForkTaskSessionFromEvent = props.onForkTaskSessionFromEvent;
  const onSelectChildTask = props.onSelectChildTask;
  const onOpenChildAgentSidebar = props.onOpenChildAgentSidebar;
  const onViewTaskOutputs = props.onViewTaskOutputs;
  const onOpenSpreadsheetArtifact = props.onOpenSpreadsheetArtifact;
  const onOpenDocumentArtifact = props.onOpenDocumentArtifact;
  const onOpenPresentationArtifact = props.onOpenPresentationArtifact;
  const onOpenWebArtifact = props.onOpenWebArtifact;
  const parallelGroupsByAnchorEventId = props.parallelGroupsByAnchorEventId;
  const rejectMenuOpenFor = props.rejectMenuOpenFor;
  const rejectMenuRef = props.rejectMenuRef;
  const renderCommandOutputs = props.renderCommandOutputs;
  const setRejectMenuOpenFor = props.setRejectMenuOpenFor;
  const setStepFeedbackOpen = props.setStepFeedbackOpen;
  const setStepFeedbackText = props.setStepFeedbackText;
  const openGeneratedOutput = props.openGeneratedOutput;
  const formatTime = props.formatTime;
  const shouldRenderTimelineEventInStepFeedProp = props.shouldRenderTimelineEventInStepFeed;
  const toolCallPairing = props.toolCallPairing;
  const hasEventDetails = props.hasEventDetails;
  const isEventExpanded = props.isEventExpanded;
  const stepFeedbackOpen = props.stepFeedbackOpen;
  const stepFeedbackSending = props.stepFeedbackSending;
  const stepFeedbackText = props.stepFeedbackText;
  const suppressedParallelEventIds = props.suppressedParallelEventIds;
  const task = props.task;
  const followUpHold = getFollowUpHold(task);
  const canEditChanges =
    !isReplayMode &&
    !isTaskWorking &&
    !followUpHold &&
    (task.status === "completed" || task.status === "cancelled" || task.status === "failed");
  const {
    changeSets: turnChangeSets,
    loaded: turnChangesLoaded,
    undoTurn,
    loadFileDiff: loadTurnFileDiff,
    revertFile: revertTurnFile,
  } = useTurnChanges(task?.id, isTaskWorking, events.length);
  const isBotConversation = task?.agentConfig?.botConversation === true;
  // Bot transcripts follow the teammate-conversation model: keep messages and
  // user-relevant outcomes in the flow, but keep internal execution activity
  // out of the primary conversation surface.
  const isConversationOnlySurface = isChatTask || isBotConversation;
  const botName = props.botName;
  const botMascot = resolveBotMascot(props.botIcon);
  const botMascotForSender = props.botMascotForSender;
  const timelineItems = props.timelineItems;
  const timelineRef = props.timelineRef;
  const toggleEventExpanded = props.toggleEventExpanded;
  const verboseSteps = props.verboseSteps;
  // An answered approval draws as a one-line receipt in place of its "You chose" answer, and
  // the rows it stands in for (the "choose below" prompt, the card and the outcome row) fold
  // away. Replay keeps every event, since it shows the card before it is answered.
  const approvalReceipts = useMemo(() => deriveApprovalReceipts(events), [events]);
  // An answered question card draws as its questions and answers, and folds its rows likewise.
  const questionAnswers = useMemo(() => deriveQuestionAnswers(events), [events]);
  const foldedAnsweredEventIds = useMemo<ReadonlySet<string>>(
    () =>
      isReplayMode
        ? NO_FOLDED_EVENT_IDS
        : new Set([...approvalReceipts.foldedEventIds, ...questionAnswers.foldedEventIds]),
    [approvalReceipts, isReplayMode, questionAnswers],
  );
  const finishedStepIds = useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        events
          .filter((event: TaskEvent) => getEffectiveTaskEventType(event) === "step_completed")
          .map((event: TaskEvent) => getTimelineEventStepId(event) ?? "")
          .filter(Boolean),
      ),
    [events],
  );
  // The plan step under way. Its row keeps its running mark while its own work is listed below.
  const runningStepId = useMemo<string | undefined>(() => {
    if (!isTaskWorking) return undefined;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] as TaskEvent;
      if (getEffectiveTaskEventType(event) !== "step_started") continue;
      if (!isPlanStepLifecycleEvent(event)) continue;
      const stepId = getTimelineEventStepId(event);
      return stepId && !finishedStepIds.has(stepId) ? stepId : undefined;
    }
    return undefined;
  }, [events, finishedStepIds, isTaskWorking]);
  const isRunningStepEvent = (event: TaskEvent) =>
    runningStepId !== undefined &&
    isPlanStepLifecycleEvent(event) &&
    getTimelineEventStepId(event) === runningStepId;
  const shouldRenderTimelineEventInStepFeed = useCallback(
    (event: TaskEvent) =>
      !foldedAnsweredEventIds.has(event.id) && shouldRenderTimelineEventInStepFeedProp(event),
    [foldedAnsweredEventIds, shouldRenderTimelineEventInStepFeedProp],
  );
  const voiceEnabled = props.voiceEnabled;
  const wrappingUp = props.wrappingUp;
  const onWrapUp = props.onWrapUp;
  const workspace = props.workspace;
  const returnToDefaultTranscript = props.returnToDefaultTranscript;
  const openFileInPanel = props.openFileInPanel;

  recordRendererRender(
    "MainContent.taskConversationShell",
    task?.id ? `task:${task.id}` : "task:none",
    rendererPerfLoggingEnabled,
  );

  const stepFeedTimelineIndexPosition = new Map<number, number>();
  let stepFeedEventCount = 0;
  timelineItems.forEach((timelineItem, timelineIndex) => {
    if (isConversationOnlySurface && timelineItem.kind === "action_block") {
      return;
    }
    if (timelineItem.kind === "action_block") {
      stepFeedTimelineIndexPosition.set(timelineIndex, stepFeedEventCount);
      stepFeedEventCount += 1;
      return;
    }
    if (timelineItem.kind !== "event") return;
    const event = timelineItem.event;
    const eventId = event.id;
    if (suppressedParallelEventIds.has(eventId) && !parallelGroupsByAnchorEventId.has(eventId)) {
      return;
    }
    if (
      !parallelGroupsByAnchorEventId.has(eventId) &&
      !shouldRenderTimelineEventInStepFeed(event)
    ) {
      return;
    }
    stepFeedTimelineIndexPosition.set(timelineIndex, stepFeedEventCount);
    stepFeedEventCount += 1;
  });

  const leadingCommandOutputSessions = commandOutputSessionsByInsertIndex.get(-1) ?? [];
  const [expandedArtifactStacks, setExpandedArtifactStacks] = useState<Set<string>>(
    () => new Set(),
  );
  const expandArtifactStack = useCallback((rowKey: string) => {
    setExpandedArtifactStacks((current) => {
      if (current.has(rowKey)) return current;
      const next = new Set(current);
      next.add(rowKey);
      return next;
    });
  }, []);
  useEffect(() => {
    setExpandedArtifactStacks(new Set());
  }, [task?.id]);
  const getActionBlockRenderState = useCallback(
    (blockEvents: TaskEvent[], blockEventIndices: number[], _blockId: string) => {
      const renderableRawIndices: number[] = [];
      for (let ri = 0; ri < blockEvents.length; ri += 1) {
        const event = blockEvents[ri] as TaskEvent;
        if (
          suppressedParallelEventIds.has(event.id) &&
          !parallelGroupsByAnchorEventId.has(event.id)
        ) {
          continue;
        }
        // A command that waited for approval is listed once, where it ran.
        const lanes: Array<{ toolUseId?: string }> =
          parallelGroupsByAnchorEventId.get(event.id)?.lanes ?? [];
        if (
          !isReplayMode &&
          lanes.length > 0 &&
          lanes.every((lane) => approvalReceipts.askedToolUseIds.has(lane.toolUseId ?? ""))
        ) {
          continue;
        }
        if (
          !parallelGroupsByAnchorEventId.has(event.id) &&
          !shouldRenderTimelineEventInStepFeed(event)
        ) {
          continue;
        }
        renderableRawIndices.push(ri);
      }

      const renderableEvents = renderableRawIndices.map((ri) => blockEvents[ri] as TaskEvent);
      // Stage markers ("Adjusting the plan") only mean something next to the work they head.
      const onlyStageMarkers = renderableEvents.every(
        (event) =>
          !parallelGroupsByAnchorEventId.has(event.id) &&
          (event.type === "timeline_group_started" || event.type === "timeline_group_finished"),
      );
      const renderableCount = onlyStageMarkers ? 0 : renderableRawIndices.length;
      const visibleBlockEvents = renderableRawIndices.map((ri) => blockEvents[ri] as TaskEvent);
      const visibleBlockEventIndices = renderableRawIndices.map(
        (ri) => blockEventIndices[ri] as number,
      );
      const commandOutputsForBlock = blockEventIndices.flatMap(
        (eventIndex: number) => commandOutputSessionsByInsertIndex.get(eventIndex) ?? [],
      );

      return {
        renderableCount,
        renderableEvents,
        visibleBlockEvents,
        visibleBlockEventIndices,
        hiddenBlockEventCount: 0,
        hasBlockCommandOutputs: commandOutputsForBlock.length > 0,
        commandOutputsForBlock,
      };
    },
    [
      approvalReceipts,
      commandOutputSessionsByInsertIndex,
      isReplayMode,
      parallelGroupsByAnchorEventId,
      shouldRenderTimelineEventInStepFeed,
      suppressedParallelEventIds,
    ],
  );
  const feedRows = useMemo<TaskFeedRow[]>(() => {
    const rows: TaskFeedRow[] = [];
    const getTimelineItemEvents = (item: TaskTimelineItem): TaskEvent[] =>
      item.kind === "event"
        ? [item.event]
        : item.kind === "action_block" && Array.isArray(item.events)
          ? item.events
          : [];
    const timelineEventIds = new Set(
      timelineItems.flatMap((item) => getTimelineItemEvents(item).map((event) => event.id)),
    );
    const imageStacks = collectGeneratedImageStacks(events);
    const imageStacksByAnchorIndex = new Map<number, GeneratedImageStack[]>();
    // Timeline item indices refer to the filtered live stream while stacks are computed
    // over all events, so anchor by event id when the anchor event has one.
    const imageStacksByAnchorEventId = new Map<string, GeneratedImageStack[]>();
    for (const stack of imageStacks) {
      const anchorEventId = findShownAnchorEventId(events, stack.anchorEventIndex, (id) =>
        timelineEventIds.has(id),
      );
      if (anchorEventId) {
        const existing = imageStacksByAnchorEventId.get(anchorEventId) || [];
        existing.push(stack);
        imageStacksByAnchorEventId.set(anchorEventId, existing);
        continue;
      }
      const existing = imageStacksByAnchorIndex.get(stack.anchorEventIndex) || [];
      existing.push(stack);
      imageStacksByAnchorIndex.set(stack.anchorEventIndex, existing);
    }
    const pushedImageStackKeys = new Set<string>();
    const pushImageStacksForTimelineItem = (item: TaskTimelineItem) => {
      const eventIndices =
        item.kind === "event"
          ? [item.eventIndex]
          : item.kind === "action_block" && Array.isArray(item.eventIndices)
            ? item.eventIndices
            : [];
      const itemStacks: GeneratedImageStack[] = [];
      for (const itemEvent of getTimelineItemEvents(item)) {
        const stacks = itemEvent?.id ? imageStacksByAnchorEventId.get(itemEvent.id) : undefined;
        if (stacks) itemStacks.push(...stacks);
      }
      for (const eventIndex of eventIndices) {
        if (typeof eventIndex !== "number") continue;
        const stacks = imageStacksByAnchorIndex.get(eventIndex);
        if (stacks) itemStacks.push(...stacks);
      }
      for (const stack of itemStacks) {
        // By event, not by position: a long session drops its oldest events, which moves every
        // position, and a row with a new key is drawn anew.
        const rowKey = `image-stack:${stack.images[0].eventId ?? stack.anchorEventIndex}`;
        if (pushedImageStackKeys.has(rowKey)) continue;
        pushedImageStackKeys.add(rowKey);
        rows.push({
          kind: "image-stack",
          key: rowKey,
          estimatedHeight: estimateGeneratedImageStackHeight(stack.images, true),
          images: stack.images,
          revision: stack.images
            .map((image) => `${image.path}:${image.eventId ?? "none"}`)
            .join("|"),
          visiblePerfEventId: null,
        });
      }
    };

    const screensByAnchorEventId = new Map<string, ShownConnectorScreen[]>();
    for (const screen of collectConnectorScreens(events)) {
      const anchor = findShownAnchorEventId(events, screen.eventIndex, (id) =>
        timelineEventIds.has(id),
      );
      if (!anchor) continue;
      screensByAnchorEventId.set(anchor, [...(screensByAnchorEventId.get(anchor) ?? []), screen]);
    }
    const pushConnectorScreensForTimelineItem = (item: TaskTimelineItem) => {
      for (const event of getTimelineItemEvents(item)) {
        const screens = (event?.id && screensByAnchorEventId.get(event.id)) || [];
        if (event?.id) screensByAnchorEventId.delete(event.id);
        for (const screen of screens) {
          rows.push({
            kind: "connector-screen",
            key: `connector-screen:${screen.screenId}`,
            estimatedHeight: screen.superseded ? 32 : 350,
            screen,
            revision: screen.superseded ? "superseded" : "newest",
            visiblePerfEventId: null,
          });
        }
      }
    };

    const childSessionsByAnchorEventId = new Map<string, StartedChildSession[]>();
    for (const session of collectChildSessions(events)) {
      const anchor = findShownAnchorEventId(events, session.eventIndex, (id) =>
        timelineEventIds.has(id),
      );
      if (!anchor) continue;
      const others = childSessionsByAnchorEventId.get(anchor) ?? [];
      childSessionsByAnchorEventId.set(anchor, [...others, session]);
    }
    const pushChildSessionsForTimelineItem = (item: TaskTimelineItem) => {
      for (const event of getTimelineItemEvents(item)) {
        const sessions = (event?.id && childSessionsByAnchorEventId.get(event.id)) || [];
        if (event?.id) childSessionsByAnchorEventId.delete(event.id);
        for (const { sessionTaskId, title } of sessions) {
          rows.push({
            kind: "child-session",
            key: `child-session:${sessionTaskId}`,
            estimatedHeight: 84,
            sessionTaskId,
            title,
            revision: title,
            visiblePerfEventId: null,
          });
        }
      }
    };

    // Each finished turn gets one file line, placed after the last row that shows any of
    // the turn's events, so it sits under the turn's answer and never moves mid-turn.
    const turnOutputs = collectTurnOutputSummaries(events, {
      isTaskWorking,
      workspacePath: workspace?.path,
    });
    const turnIndexByEventId = new Map<string, number>();
    turnOutputs.forEach((summary, turnIndex) => {
      for (let index = summary.startIndex; index <= summary.endIndex; index += 1) {
        const eventId = events[index]?.id;
        if (eventId) turnIndexByEventId.set(eventId, turnIndex);
      }
    });
    const turnOutputsByLastTimelineIndex = new Map<number, number[]>();
    if (turnOutputs.length > 0) {
      const lastTimelineIndexByTurn = new Map<number, number>();
      timelineItems.forEach((item, timelineIndex) => {
        for (const itemEvent of getTimelineItemEvents(item)) {
          const turnIndex = itemEvent?.id ? turnIndexByEventId.get(itemEvent.id) : undefined;
          if (turnIndex !== undefined) lastTimelineIndexByTurn.set(turnIndex, timelineIndex);
        }
      });
      for (const [turnIndex, timelineIndex] of lastTimelineIndexByTurn) {
        const existing = turnOutputsByLastTimelineIndex.get(timelineIndex) || [];
        existing.push(turnIndex);
        turnOutputsByLastTimelineIndex.set(timelineIndex, existing);
      }
    }
    // A turn's suggested tasks go under its file line: one card per finished turn.
    const turnProposalGroups = suggestedTasksEnabled
      ? collectTurnProposalGroups(events, { isTaskWorking })
      : [];
    const proposalGroupsByLastTimelineIndex = new Map<number, number[]>();
    if (turnProposalGroups.length > 0) {
      const groupIndexByEventId = new Map<string, number>();
      turnProposalGroups.forEach((group, groupIndex) => {
        for (let index = group.startIndex; index <= group.endIndex; index += 1) {
          const eventId = events[index]?.id;
          if (eventId) groupIndexByEventId.set(eventId, groupIndex);
        }
      });
      const lastTimelineIndexByGroup = new Map<number, number>();
      timelineItems.forEach((item, timelineIndex) => {
        for (const itemEvent of getTimelineItemEvents(item)) {
          const groupIndex = itemEvent?.id ? groupIndexByEventId.get(itemEvent.id) : undefined;
          if (groupIndex !== undefined) lastTimelineIndexByGroup.set(groupIndex, timelineIndex);
        }
      });
      for (const [groupIndex, timelineIndex] of lastTimelineIndexByGroup) {
        const existing = proposalGroupsByLastTimelineIndex.get(timelineIndex) || [];
        existing.push(groupIndex);
        proposalGroupsByLastTimelineIndex.set(timelineIndex, existing);
      }
    }
    // A skill draft goes last, under the turn it was written from.
    const skillDrafts = shownSkillDraftIds
      ? placeSkillDrafts(events, { isTaskWorking, shown: shownSkillDraftIds })
      : [];
    const skillDraftsByLastTimelineIndex = groupsByLastTimelineItem(
      skillDrafts,
      events,
      skillDrafts.length > 0 ? timelineItems.map(getTimelineItemEvents) : [],
    );
    const pushTurnOutputsAfterTimelineItem = (timelineIndex: number) => {
      for (const turnIndex of turnOutputsByLastTimelineIndex.get(timelineIndex) ?? []) {
        const summary = turnOutputs[turnIndex];
        rows.push({
          kind: "turn-outputs",
          key: `turn-outputs:${summary.key}`,
          estimatedHeight: 44,
          files: summary.files,
          commandCount: summary.commandCount,
          changeKey: summary.changeKey,
          revision: [
            summary.commandCount,
            ...summary.files.map(
              (file) =>
                `${file.action}:${file.path}${file.review ? JSON.stringify(file.review) : ""}`,
            ),
          ].join("|"),
          visiblePerfEventId: null,
        });
      }
      for (const groupIndex of proposalGroupsByLastTimelineIndex.get(timelineIndex) ?? []) {
        const group = turnProposalGroups[groupIndex];
        rows.push({
          kind: "suggested-tasks",
          key: `suggested-tasks:${group.key}`,
          estimatedHeight: 96 + group.proposalIds.length * 120,
          proposalIds: group.proposalIds,
          revision: group.proposalIds.join("|"),
          visiblePerfEventId: null,
        });
      }
      for (const index of skillDraftsByLastTimelineIndex.get(timelineIndex) ?? []) {
        const { draftId } = skillDrafts[index];
        rows.push({
          kind: "skill-draft",
          key: `skill-draft:${draftId}`,
          estimatedHeight: 340,
          draftId,
          revision: draftId,
          visiblePerfEventId: null,
        });
      }
    };
    let lastActionBlockTimelineIndex = -1;
    for (let i = timelineItems.length - 1; i >= 0; i -= 1) {
      if (timelineItems[i].kind === "action_block") {
        lastActionBlockTimelineIndex = i;
        break;
      }
    }

    if (leadingCommandOutputSessions.length > 0) {
      rows.push({
        kind: "command-outputs",
        key: "command-outputs:-1",
        estimatedHeight: 180,
        sessions: leadingCommandOutputSessions,
        revision: getCommandOutputSessionsRevision(leadingCommandOutputSessions),
        visiblePerfEventId: null,
      });
    }

    timelineItems.forEach((item, timelineIndex) => {
      let visiblePerfEventId: string | null = null;
      const key =
        item.kind === "canvas"
          ? `canvas:${item.session.id}`
          : item.kind === "cli-agent-frame"
            ? `cli-agent:${item.childTask.id}`
            : item.kind === "dispatched-agents"
              ? "dispatched-agents"
              : item.kind === "agent-lifecycle"
                ? `agent-lifecycle:${item.row.id}`
                : item.kind === "action_block"
                  ? `action-block:${item.blockId}`
                  : `event:${item.event.id}`;
      if (item.kind === "event") {
        visiblePerfEventId = item.event.id;
      } else if (item.kind === "action_block") {
        const actionBlockState = getActionBlockRenderState(
          item.events as TaskEvent[],
          item.eventIndices,
          item.blockId,
        );
        if (actionBlockState.renderableCount === 0 && !actionBlockState.hasBlockCommandOutputs) {
          // Generated images and turn file lines anchored in a hidden block still surface.
          pushImageStacksForTimelineItem(item);
          pushConnectorScreensForTimelineItem(item);
          pushChildSessionsForTimelineItem(item);
          pushTurnOutputsAfterTimelineItem(timelineIndex);
          return;
        }
        const visibleBlockEvents = actionBlockState.visibleBlockEvents;
        visiblePerfEventId = visibleBlockEvents[visibleBlockEvents.length - 1]?.id ?? null;
      }
      const revision =
        item.kind === "canvas"
          ? `${item.session.id}:${item.forceSnapshot ? 1 : 0}`
          : item.kind === "cli-agent-frame"
            ? `${item.childTask.id}:${item.childTask.status}:${item.childTaskEvents.length}:${
                item.childTaskEvents[item.childTaskEvents.length - 1]?.id ?? "none"
              }`
            : item.kind === "dispatched-agents"
              ? `${childTasks
                  .map((childTask) => `${childTask.id}:${childTask.status}`)
                  .join(",")}:${childEvents.length}:${collaborativeRun?.id ?? "none"}`
              : item.kind === "agent-lifecycle"
                ? getAgentLifecycleRowRevision(item.row as AgentLifecycleRowModel, childTasksById)
                : item.kind === "action_block"
                  ? `${item.blockId}:${item.events.length}:${
                      item.events[item.events.length - 1]?.id ?? "none"
                    }:${item.eventIndices
                      .map((eventIndex: number) =>
                        getCommandOutputSessionsRevision(
                          commandOutputSessionsByInsertIndex.get(eventIndex),
                        ),
                      )
                      .join("||")}`
                  : `${item.event.id}:${getEffectiveTaskEventType(item.event)}:${item.event.payload?.queuedEditRevision ?? 0}:${
                      toolCallPairing.completions.get(item.event.id)?.id ?? "none"
                    }:${getCommandOutputSessionsRevision(
                      commandOutputSessionsByInsertIndex.get(item.eventIndex),
                    )}`;

      rows.push({
        kind: "timeline",
        key,
        estimatedHeight:
          item.kind === "action_block"
            ? (() => {
                const actionBlockState = getActionBlockRenderState(
                  item.events as TaskEvent[],
                  item.eventIndices,
                  item.blockId,
                );
                if (actionBlockState.renderableCount === 0) {
                  return actionBlockState.hasBlockCommandOutputs
                    ? actionBlockState.commandOutputsForBlock.length * 36
                    : 0;
                }
                const isLatestActionBlock = timelineIndex === lastActionBlockTimelineIndex;
                const isActive =
                  isLatestActionBlock &&
                  (isReplayMode ||
                    (isTaskWorking && lastActionBlockTimelineIndex === timelineItems.length - 1)) &&
                  isActivityBlockInLatestTurn(item.events as TaskEvent[], events);
                const expandSteps = verboseSteps || isReplayMode;
                const expanded = resolveDisclosureExpanded({
                  intent: getDisclosureIntent(disclosureIntents, "group", item.blockId),
                  // Compact step groups start folded to their summary ("Read files, ran
                  // a command"); verbose and replay views keep them open.
                  isCurrent: expandSteps && isActive,
                  defaultExpanded: expandSteps,
                });
                const visibleEventCount = expanded ? actionBlockState.visibleBlockEvents.length : 0;
                return estimateTaskFeedRowHeight(item, {
                  expanded,
                  visibleEventCount,
                  hasVisibilityToggle: false,
                });
              })()
            : estimateTaskFeedRowHeight(item),
        timelineIndex,
        item,
        revision,
        visiblePerfEventId,
      });
      pushImageStacksForTimelineItem(item);
      pushConnectorScreensForTimelineItem(item);
      pushChildSessionsForTimelineItem(item);
      pushTurnOutputsAfterTimelineItem(timelineIndex);
    });

    return rows;
  }, [
    childEvents,
    childTasks,
    collaborativeRun?.id,
    commandOutputSessionsByInsertIndex,
    leadingCommandOutputSessions,
    hasMoreTimelineHistory,
    isLoadingTimelineHistory,
    timelineHistoryError,
    timelineItems,
    disclosureIntents,
    shouldRenderTimelineEventInStepFeed,
    suppressedParallelEventIds,
    parallelGroupsByAnchorEventId,
    toolCallPairing.completions,
    isTaskWorking,
    isReplayMode,
    workspace?.path,
    getActionBlockRenderState,
    events,
    verboseSteps,
    suggestedTasksEnabled,
    shownSkillDraftIds,
  ]);
  // Commands get rows of their own, apart from the event they ran after, so they can fold with
  // the steps around them.
  const commandsListedApart = !isReplayMode && !isConversationOnlySurface;
  const displayFeedRows = useMemo(() => {
    const isShown = (row: TaskFeedRow): boolean => {
      if (row.kind === "history-control") return true;
      if (row.kind === "command-outputs") {
        return !isConversationOnlySurface && row.sessions.length > 0;
      }
      if (row.kind === "image-stack") {
        // A chat shows what the agent made, not what it looked at on the way.
        const onlySeen = row.images.every((image) => image.seen);
        return Boolean(workspace?.path) && !(isConversationOnlySurface && onlySeen);
      }
      if (row.kind === "turn-outputs") {
        // A turn that only deleted files has nothing to show but its Undo.
        const shows = row.files.length > 0 || turnChangeSets.has(row.changeKey);
        return shows && Boolean(workspace?.path);
      }
      if (row.kind !== "timeline") return true;

      const { item } = row;
      if (
        item.kind === "canvas" ||
        item.kind === "cli-agent-frame" ||
        item.kind === "dispatched-agents" ||
        item.kind === "agent-lifecycle"
      ) {
        return !isConversationOnlySurface;
      }
      if (item.kind === "action_block") {
        return !isConversationOnlySurface;
      }
      if (item.kind !== "event") return true;

      const event = item.event as TaskEvent;
      const effectiveType = getEffectiveTaskEventType(event);
      const isUserMessage = effectiveType === "user_message";
      const isAssistantMessage = effectiveType === "assistant_message";
      const isCompletionSummaryMessage = getCompletionSummaryText(event).length > 0;
      const commandOutputsAfterEvent =
        item.eventIndex === undefined
          ? undefined
          : commandOutputSessionsByInsertIndex.get(item.eventIndex);
      const hasCommandOutputs = !commandsListedApart && Boolean(commandOutputsAfterEvent?.length);

      if (
        isConversationOnlySurface &&
        !isUserMessage &&
        !isAssistantMessage &&
        !isCompletionSummaryMessage
      ) {
        return effectiveType === "llm_streaming" && isTaskWorking;
      }

      if (isUserMessage) {
        // The live queue already shows this correction and its actions. Preserve richer
        // receipts, which also contain context that is absent from the compact queue.
        if (
          props.queuedFollowUpIds?.has(event.payload?.messageId) &&
          isWaitingToBeRead(event.payload) &&
          !event.payload?.images?.length &&
          !event.payload?.quotedAssistantMessage &&
          !event.payload?.surfaceOrigin &&
          !hasCommandOutputs
        )
          return false;
        const suppressedInitialPrompt = shouldSuppressInitialPromptUserEvent({
          event,
          initialPromptEventId,
          trimmedPrompt,
          taskCreatedAt: task?.createdAt,
        });
        return !suppressedInitialPrompt || hasCommandOutputs;
      }

      // The prompt that introduced an answered approval card folded into its receipt.
      if (foldedAnsweredEventIds.has(event.id)) return hasCommandOutputs;

      if (isAssistantMessage || isCompletionSummaryMessage) return true;

      const parallelGroup = parallelGroupsByAnchorEventId.get(event.id);
      if (suppressedParallelEventIds.has(event.id) && !parallelGroup) {
        return hasCommandOutputs;
      }
      if (!parallelGroup && !shouldRenderTimelineEventInStepFeed(event)) {
        return hasCommandOutputs;
      }
      return true;
    };
    if (!commandsListedApart) return feedRows.filter(isShown);
    return feedRows.flatMap((row): TaskFeedRow[] => {
      const shown = isShown(row) ? [row] : [];
      if (row.kind !== "timeline" || row.item.kind !== "event") return shown;
      const { event, eventIndex } = row.item;
      const sessions =
        eventIndex === undefined ? undefined : commandOutputSessionsByInsertIndex.get(eventIndex);
      if (!sessions?.length) return shown;
      return [
        ...shown.map((item) => ({ ...item, commandsListedBelow: true }) as TaskFeedRow),
        {
          kind: "command-outputs",
          key: `command-outputs:${event.id}`,
          estimatedHeight: sessions.length * 36,
          sessions,
          revision: getCommandOutputSessionsRevision(sessions),
          visiblePerfEventId: null,
        },
      ];
    });
  }, [
    commandOutputSessionsByInsertIndex,
    commandsListedApart,
    feedRows,
    foldedAnsweredEventIds,
    initialPromptEventId,
    isConversationOnlySurface,
    isTaskWorking,
    parallelGroupsByAnchorEventId,
    props.queuedFollowUpIds,
    shouldRenderTimelineEventInStepFeed,
    suppressedParallelEventIds,
    task?.createdAt,
    trimmedPrompt,
    turnChangeSets,
    workspace?.path,
  ]);
  const turnDisclosuresEnabled = shouldUseTurnDisclosures({
    verboseSteps,
    isReplayMode,
    isConversationOnlySurface,
  });
  // With per-turn headers a finished task is already folded turn by turn, so the transcript
  // shows every row the turn projection kept instead of the task-wide delivery subset.
  const feedTranscriptMode: TranscriptMode =
    turnDisclosuresEnabled && transcriptMode === "delivery" ? "inspect" : transcriptMode;
  const runStops = useMemo(() => deriveRunStops(events), [events]);
  const turnWorkStats = useMemo(
    () =>
      turnDisclosuresEnabled
        ? collectTurnWorkStats(events, {
            historyComplete: !hasMoreTimelineHistory,
            turnStartIds: new Set(
              displayFeedRows.flatMap((row) => {
                const event = getTaskFeedRowEvent(row);
                return event?.id && getEffectiveTaskEventType(event) === "user_message"
                  ? [event.id]
                  : [];
              }),
            ),
          })
        : undefined,
    [displayFeedRows, events, hasMoreTimelineHistory, turnDisclosuresEnabled],
  );
  // A run of messages between agents reads as one row; verbose and replay views list each.
  const foldedDisplayFeedRows = useMemo(
    () =>
      verboseSteps || isReplayMode
        ? displayFeedRows
        : foldAdjacentAgentMessageRows(displayFeedRows),
    [displayFeedRows, isReplayMode, verboseSteps],
  );
  const { rows: searchableFeedRows, key: searchRowKey } = useMemo(
    () =>
      projectTranscriptSearchRow(
        foldedDisplayFeedRows,
        searchEvent,
        isBotConversation ? "" : trimmedPrompt,
      ),
    [foldedDisplayFeedRows, searchEvent, trimmedPrompt, isBotConversation],
  );
  const joinedFeedRows = useMemo(
    () =>
      isReplayMode
        ? searchableFeedRows
        : joinActivityAroundFileRows(searchableFeedRows, { isTaskWorking }),
    [isReplayMode, isTaskWorking, searchableFeedRows],
  );
  const turnProjectedFeedRows = useMemo(
    () =>
      turnDisclosuresEnabled
        ? applyTurnDisclosures(mergeAdjacentActivityBlockRows(joinedFeedRows), {
            revealRowKey: searchRowKey,
            isTaskWorking,
            taskStartedAt: task?.createdAt ?? 0,
            statsByTurnId: turnWorkStats,
            runStops,
            keptEventIds: questionAnswers.answersByEventId,
            isPictureRowExpanded: (rowKey) => expandedArtifactStacks.has(rowKey),
            isTurnExpanded: (turnId) =>
              resolveDisclosureExpanded({
                intent: getDisclosureIntent(disclosureIntents, "group", turnId),
                isCurrent: false,
              }),
          }).rows
        : joinedFeedRows,
    [
      disclosureIntents,
      expandedArtifactStacks,
      joinedFeedRows,
      questionAnswers,
      searchRowKey,
      isTaskWorking,
      task?.createdAt,
      turnDisclosuresEnabled,
      turnWorkStats,
      runStops,
    ],
  );
  const transcriptRows = useMemo(
    () => selectVisibleTaskFeedRows(turnProjectedFeedRows, feedTranscriptMode).visibleFeedRows,
    [feedTranscriptMode, turnProjectedFeedRows],
  );
  const reasoningPanelState = useMemo(
    () =>
      deriveAgentReasoningPanelState({
        events,
        taskId: task?.id,
        isTaskWorking,
      }),
    [events, isTaskWorking, task?.id],
  );
  const showReasoningPanel =
    props.showLiveProgress &&
    !isConversationOnlySurface &&
    hasAgentReasoningPanelContent(reasoningPanelState);
  // The line under the feed says what happens now while the model writes; a row does otherwise.
  const rowNowLabel = isReplayMode || showReasoningPanel ? undefined : nowLabel;
  const waitLabel = props.waitsForApproval && !isReplayMode ? "Waiting for approval" : undefined;
  // The step that waits: the last row, apart from those that draw nothing or only a status.
  const newestStepIndex = useMemo(() => {
    for (const row of [...transcriptRows].reverse()) {
      if (row.kind !== "timeline") return -1;
      if (row.item.kind !== "event") return row.timelineIndex;
      const event = row.item.event as TaskEvent;
      const type = getEffectiveTaskEventType(event);
      const drawsNoStep =
        type === "progress_update" ||
        (type === "assistant_message" && !isReadableAssistantMessage(event));
      if (!drawsNoStep) return -1;
    }
    return -1;
  }, [transcriptRows]);
  // The steps between two messages read as one line, the newest step, until the person opens it.
  const blockSummaryCacheRef = useRef(
    new Map<string, { signature: string; summary: ReturnType<typeof buildActionBlockSummary> }>(),
  );
  const visibleFeedRows = useMemo(() => {
    if (!commandsListedApart) return transcriptRows;
    const isOpen = (scope: DisclosureScope, id: string) =>
      getDisclosureIntent(disclosureIntents, scope, id) === "expanded";
    // Summing up a block reads the whole transcript, and a long task has many blocks. One that a
    // later message closed off no longer changes, so its summary is worked out once.
    let lastMessageIndex = timelineItems.length - 1;
    for (; lastMessageIndex >= 0; lastMessageIndex -= 1) {
      const item = timelineItems[lastMessageIndex];
      if (item.kind !== "event") continue;
      const type = getEffectiveTaskEventType(item.event as TaskEvent);
      if (type === "user_message" || type === "assistant_message") break;
    }
    const previousSummaries = blockSummaryCacheRef.current;
    const summaries: typeof previousSummaries = new Map();
    const summarize = (
      row: Extract<TaskFeedRow, { kind: "timeline" }>,
      blockId: string,
      blockEvents: TaskEvent[],
      isActive: boolean,
    ) => {
      const signature = [
        row.revision,
        blockEvents.length,
        blockEvents[0]?.id,
        blockEvents.at(-1)?.id,
        events[0]?.id,
        verboseSteps,
      ].join(":");
      const cached = row.timelineIndex < lastMessageIndex ? previousSummaries.get(blockId) : null;
      const summary =
        cached?.signature === signature
          ? cached.summary
          : buildActionBlockSummary(blockEvents, events, {
              isActive,
              showApprovalNarration: verboseSteps,
            });
      // Worked out while the block could still change, it must not be kept for later.
      if (row.timelineIndex < lastMessageIndex) summaries.set(blockId, { signature, summary });
      return summary;
    };
    const isNotCommand = (call: { tool?: unknown; toolName?: unknown }) =>
      (call.toolName ?? call.tool) !== "run_command";
    const commandAction = (session: CommandOutputSession): StepAction => ({
      kind: "command",
      failed: commandFailed(session),
      label: commandStepLabel(session),
    });
    const describeCommands = (sessions: CommandOutputSession[]): StepRunPart => {
      const newest = sessions.at(-1);
      return {
        lines: sessions.length,
        steps: sessions.length,
        actions: sessions.map(commandAction),
        label: newest ? commandStepLabel(newest) : "",
        icon: "command",
        isRunning: Boolean(newest?.isRunning),
        isOpen: sessions.some((session) => isOpen("activity", session.id)),
      };
    };
    const folded = foldStepRuns(transcriptRows, {
      revealRowKey: searchRowKey,
      isWorking: isTaskWorking,
      isExpanded: (runId, opensByDefault) =>
        resolveDisclosureExpanded({
          intent: getDisclosureIntent(disclosureIntents, "group", runId),
          isCurrent: opensByDefault,
        }),
      describe: (row) => {
        if (row.kind === "command-outputs") return describeCommands(row.sessions);
        if (row.kind !== "timeline") return null;
        const { item } = row;
        if (item.kind === "event") {
          const event = item.event as TaskEvent;
          const receipt = approvalReceipts.receiptByEventId.get(event.id);
          if (receipt) {
            const label = [receipt.label, receipt.subject].filter(Boolean).join(" · ");
            return {
              lines: 1,
              steps: 1,
              actions: receipt.outcome === "denied" ? [{ kind: "denied" }] : [],
              label,
              isRunning: false,
              isOpen: isOpen("activity", event.id),
            };
          }
          if (getEffectiveTaskEventType(event) === "progress_update") return "status";
          // A changed file is a step like the others, unless its row shows what is in it.
          const type = getEffectiveTaskEventType(event);
          const file = event.payload?.path;
          if (
            (type === "file_created" || type === "file_modified") &&
            typeof file === "string" &&
            file &&
            event.payload?.type !== "directory" &&
            getInlinePreviewKindForTaskEvent(event) === null
          ) {
            const kind = type === "file_created" ? "create" : "edit";
            return {
              lines: 1,
              // The call that changed it is counted already.
              steps: 0,
              actions: [{ kind, file }],
              label: `${kind === "create" ? "Created" : "Edited"} ${file.split(/[\\/]/).at(-1)}`,
              isRunning: false,
              isOpen: isOpen("activity", event.id),
            };
          }
          // A turn that only called tools has nothing to read and draws no row.
          return getEffectiveTaskEventType(event) === "assistant_message" &&
            !isReadableAssistantMessage(event)
            ? { lines: 0, steps: 0, label: "", isRunning: false }
            : null;
        }
        if (item.kind !== "action_block") return null;
        const blockEvents = item.events as TaskEvent[];
        const block = getActionBlockRenderState(blockEvents, item.eventIndices, item.blockId);
        if (block.renderableCount === 0) return describeCommands(block.commandOutputsForBlock);
        const isActive =
          isTaskWorking &&
          row.timelineIndex === timelineItems.length - 1 &&
          isActivityBlockInLatestTurn(blockEvents, events);
        const { summary, activityPhrase, toolCallCount } = summarize(
          row,
          item.blockId,
          block.renderableEvents,
          isActive,
        );
        if (
          !verboseSteps &&
          !isActive &&
          isQuietActivityBlock(block.renderableEvents, toolCallCount)
        ) {
          return { lines: 0, steps: 0, label: "", isRunning: false };
        }
        const blockWaitLabel = row.timelineIndex === newestStepIndex ? waitLabel : undefined;
        const newestCommand = block.commandOutputsForBlock.at(-1);
        const newestCall = block.renderableEvents
          .filter((event) => getEffectiveTaskEventType(event) === "tool_call")
          .at(-1);
        const endsWithCommand =
          newestCommand && newestCommand.startTimestamp >= (newestCall?.timestamp ?? 0);
        const calls = block.renderableEvents.flatMap((event) => {
          const group = parallelGroupsByAnchorEventId.get(event.id);
          if (group) {
            return group.lanes.filter(isNotCommand).map((lane) => ({
              tool: lane.toolName ?? "",
              file: undefined,
              failed: lane.status === "failed",
            }));
          }
          const payload = event.payload ?? {};
          if (getEffectiveTaskEventType(event) !== "tool_call" || !isNotCommand(payload)) return [];
          const result = toolCallPairing.completions.get(event.id)?.payload;
          return [
            {
              tool: String(payload.tool ?? ""),
              file: payload.input?.file_path ?? payload.input?.path,
              failed: result?.success === false || result?.result?.success === false,
            },
          ];
        });
        return {
          lines: 1,
          // A file that was not changed after all is not named as changed.
          actions: [
            ...block.commandOutputsForBlock.map(commandAction),
            ...calls
              .filter(({ tool }) => tool)
              .map(({ tool, file, failed }): StepAction => {
                const path = typeof file === "string" ? file : undefined;
                const action = stepActionForTool(tool, path);
                return failed
                  ? { kind: "failed", label: failedToolLabel(tool, { path }), icon: action.icon }
                  : action;
              }),
          ],
          // The summary reaches to the next message, so its count can hold a command that is
          // listed after this block, such as one that waited for approval.
          steps: block.commandOutputsForBlock.length + calls.length || Math.max(1, toolCallCount),
          label: endsWithCommand
            ? commandStepLabel(newestCommand)
            : blockWaitLabel ||
              (isActive && rowNowLabel) ||
              namedActivityLabel(activityGroupsById.get(item.blockId)?.latestActivityLabel) ||
              activityPhrase ||
              summary,
          icon: endsWithCommand ? "command" : undefined,
          isRunning: endsWithCommand
            ? newestCommand.isRunning
            : isActive && !blockWaitLabel && !showReasoningPanel,
          isOpen:
            isOpen("group", item.blockId) ||
            block.commandOutputsForBlock.some((session) => isOpen("activity", session.id)),
        };
      },
    });
    blockSummaryCacheRef.current = summaries;
    return folded;
  }, [
    activityGroupsById,
    approvalReceipts,
    commandsListedApart,
    disclosureIntents,
    events,
    getActionBlockRenderState,
    isTaskWorking,
    parallelGroupsByAnchorEventId,
    rowNowLabel,
    waitLabel,
    newestStepIndex,
    searchRowKey,
    showReasoningPanel,
    timelineItems,
    toolCallPairing,
    transcriptRows,
    verboseSteps,
  ]);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const reasoningPanelSignature = showReasoningPanel
    ? [
        reasoningOpen ? "1" : "0",
        reasoningPanelState.isStreaming ? "1" : "0",
        reasoningPanelState.isActivity ? "1" : "0",
        reasoningPanelState.isReasoning ? "1" : "0",
        reasoningPanelState.activeStreamText,
      ].join("::")
    : "";
  const [feedRowNodes] = useState(() => new FeedRowNodeCache<React.ReactNode>());

  useEffect(() => {
    feedRowNodes.keepOnly(new Set(visibleFeedRows.map((row) => row.key)));
  }, [feedRowNodes, visibleFeedRows]);
  const lastActionBlockTimelineIndex = useMemo(() => {
    for (let i = timelineItems.length - 1; i >= 0; i -= 1) {
      if (timelineItems[i].kind === "action_block") return i;
    }
    return -1;
  }, [timelineItems]);
  // Once a file, a message or an agent follows a group, the work has moved on from it.
  const currentActionBlockTimelineIndex =
    lastActionBlockTimelineIndex === timelineItems.length - 1 ? lastActionBlockTimelineIndex : -1;
  // A working conversation always ends with what happens now. Between steps, and after a file or
  // a message, no row says it, so a line of its own does.
  const waitsForCommand = nowLabel === friendlyToolRunningLabel("run_command");
  const showNowLine =
    props.showLiveProgress &&
    !isConversationOnlySurface &&
    !showReasoningPanel &&
    Boolean(nowLabel) &&
    visibleFeedRows.length > 0 &&
    !endsWithLiveRow(
      visibleFeedRows,
      ({ item, timelineIndex }) => {
        if (timelineIndex !== currentActionBlockTimelineIndex || item.kind !== "action_block") {
          return false;
        }
        const blockEvents = item.events as TaskEvent[];
        const block = getActionBlockRenderState(blockEvents, item.eventIndices, item.blockId);
        return block.renderableCount > 0
          ? isActivityBlockInLatestTurn(blockEvents, events)
          : waitsForCommand && block.commandOutputsForBlock.some((session) => session.isRunning);
      },
      waitsForCommand,
    );
  const tailLineState: AgentReasoningPanelState = showNowLine
    ? { activeStreamText: nowLabel ?? "", isStreaming: true, isActivity: true }
    : reasoningPanelState;
  // Narration between agent steps ("I'll read the config next…") isn't a reply the
  // user acts on, so it gets no copy/feedback row; the row's reserved height only
  // pushed the next step away.
  const stepMessageEventIds = useMemo(
    () =>
      getStepMessageEventIds(timelineItems, isTaskWorking, {
        foldedEventIds: foldedAnsweredEventIds,
        receiptEventIds: approvalReceipts.receiptByEventId,
      }),
    [approvalReceipts, foldedAnsweredEventIds, timelineItems, isTaskWorking],
  );

  const midTurnReplyEventIds = useMemo(
    () => getMidTurnReplyEventIds(timelineItems),
    [timelineItems],
  );
  const turnReplyIds = useMemo(() => collectTurnReplyIds(events), [events]);
  const memoryReplyEventIds = useMemo(
    () => getMemoryReplyEventIds(timelineItems, isTaskWorking),
    [timelineItems, isTaskWorking],
  );

  const conversationFlow = useMemo(
    () => (
      <>
        {/* Conversation Flow - renders all events in order; show when we have events OR collaborative run with child tasks */}
        {(events.length > 0 || (collaborativeRun && childTasks.length > 0) || isTaskWorking) &&
          (() => {
            // The first turn's key only matches when the whole history is loaded.
            const getTurnChangeSet = (changeKey: string) =>
              changeKey === FIRST_TURN_KEY && hasMoreTimelineHistory
                ? undefined
                : turnChangeSets.get(changeKey);
            // Whether the next line is the approved command's own row, so the receipt need not
            // name it. In the compact transcript that row can come from the block that follows.
            const isApprovedCommandListedNext = (
              event: TaskEvent,
              timelineIndex: number,
            ): boolean => {
              const command = approvalReceipts.receiptByEventId.get(event.id)?.preview?.text.trim();
              if (!command) return false;
              const item = timelineItems[timelineIndex];
              const sessions: CommandOutputSession[] =
                item && "eventIndex" in item
                  ? [...(commandOutputSessionsByInsertIndex.get(item.eventIndex) ?? [])]
                  : [];
              const next = timelineItems[timelineIndex + 1];
              if (sessions.length === 0 && next?.kind === "action_block") {
                const block = getActionBlockRenderState(
                  next.events as TaskEvent[],
                  next.eventIndices,
                  next.blockId,
                );
                if (block.renderableCount === 0) sessions.push(...block.commandOutputsForBlock);
              }
              return sessions[0]?.command.trim() === command;
            };
            // The changes pane shows the folder as it is now, so only the newest turn leads to it.
            const latestOutputsKey = visibleFeedRows
              .filter((row) => row.kind === "turn-outputs")
              .at(-1)?.key;
            const getRowRenderSignature = (row: TaskFeedRow): string => {
              if (row.kind === "history-control") {
                return row.revision;
              }
              if (row.kind === "command-outputs" || row.kind === "step-run") {
                return row.revision;
              }
              if (row.kind === "turn-outputs") {
                const changeSet = getTurnChangeSet(row.changeKey);
                return `${row.revision}|${row.key === latestOutputsKey ? 1 : 0}|${canEditChanges ? 1 : 0}|${
                  changeSet
                    ? `${changeSet.canUndo ? 1 : 0}:${changeSet.undoneAt ?? 0}:${changeSet.files.length}`
                    : turnChangesLoaded
                      ? "none"
                      : "-"
                }`;
              }
              if (
                row.kind === "image-stack" ||
                row.kind === "suggested-tasks" ||
                row.kind === "skill-draft" ||
                row.kind === "connector-screen" ||
                row.kind === "child-session" ||
                row.kind === "turn-header"
              ) {
                return row.revision;
              }

              const { item, timelineIndex } = row;
              if (
                item.kind === "canvas" ||
                item.kind === "cli-agent-frame" ||
                item.kind === "agent-lifecycle"
              ) {
                return row.revision;
              }
              if (item.kind === "dispatched-agents") {
                return `${row.revision}:${wrappingUp ? 1 : 0}`;
              }
              if (item.kind === "action_block") {
                const visibleEventState = item.events
                  .map((event: TaskEvent) => {
                    const disclosure = getDisclosureIntent(disclosureIntents, "activity", event.id);
                    const parallel = parallelGroupsByAnchorEventId.has(event.id) ? 1 : 0;
                    const suppressed = suppressedParallelEventIds.has(event.id) ? 1 : 0;
                    const isLastAssistant = isLastAssistantMessageEvent(event, lastAssistantMessage)
                      ? 1
                      : 0;
                    const stepDone = finishedStepIds.has(getTimelineEventStepId(event) ?? "")
                      ? 1
                      : 0;
                    const running = isRunningStepEvent(event) ? 1 : 0;
                    const folded = foldedAnsweredEventIds.has(event.id) ? 1 : 0;
                    return `${event.id}:${getTaskEventPayloadRenderSignature(event)}:${disclosure}:${parallel}:${suppressed}:${isLastAssistant}:${stepDone}:${running}:${folded}`;
                  })
                  .join("|");
                return [
                  row.revision,
                  row.inOpenStepRun ? 1 : 0,
                  getDisclosureIntent(disclosureIntents, "group", item.blockId),
                  timelineIndex === lastActionBlockTimelineIndex ? 1 : 0,
                  timelineIndex === currentActionBlockTimelineIndex ? 1 : 0,
                  timelineIndex === currentActionBlockTimelineIndex ? (rowNowLabel ?? "") : "",
                  timelineIndex === newestStepIndex ? (waitLabel ?? "") : "",
                  timelineIndex === lastActionBlockTimelineIndex && showReasoningPanel ? 1 : 0,
                  timelineIndex === lastActionBlockTimelineIndex &&
                  isActivityBlockInLatestTurn(item.events as TaskEvent[], events)
                    ? 1
                    : 0,
                  isTaskWorking ? 1 : 0,
                  isReplayMode ? 1 : 0,
                  verboseSteps ? 1 : 0,
                  approvalReceipts.askedToolUseIds.size,
                  visibleEventState,
                ].join(":");
              }

              const event = item.event as TaskEvent;
              const effectiveType = getEffectiveTaskEventType(event);
              return [
                row.revision,
                getDisclosureIntent(disclosureIntents, "activity", event.id),
                rejectMenuOpenFor === event.id ? 1 : 0,
                messageFeedbackMap.get(event.id) ?? "none",
                lastAssistantMessage?.id === event.id ? 1 : 0,
                stepMessageEventIds.has(event.id) ? 1 : 0,
                midTurnReplyEventIds.has(event.id) ? 1 : 0,
                turnReplyIds.get(event.id)?.length ?? 0,
                memoryReplyEventIds.has(event.id) ? 1 : 0,
                stepFeedbackOpen ? 1 : 0,
                stepFeedbackSending ? 1 : 0,
                stepFeedbackText,
                currentStep?.description ?? "none",
                task.status,
                task.terminalStatus ?? "none",
                followUpHold ?? "",
                lastAssistantMessage?.id === event.id &&
                isAssistantMessageInLatestTurn(event, events)
                  ? 1
                  : 0,
                isTaskWorking ? 1 : 0,
                verboseSteps ? 1 : 0,
                effectiveType,
                getTaskEventPayloadRenderSignature(event),
                effectiveType === "assistant_message" || effectiveType === "task_completed"
                  ? JSON.stringify(readAnswerSources(event))
                  : "",
                parallelGroupsByAnchorEventId.has(event.id) ? 1 : 0,
                suppressedParallelEventIds.has(event.id) ? 1 : 0,
                timelineIndex < timelineItems.length - 1 ? 1 : 0,
                finishedStepIds.has(getTimelineEventStepId(event) ?? "") ? 1 : 0,
                isRunningStepEvent(event) ? 1 : 0,
                getApprovalReceiptSignature(approvalReceipts.receiptByEventId.get(event.id)),
                isApprovedCommandListedNext(event, timelineIndex) ? 1 : 0,
                getQuestionAnswersSignature(questionAnswers.answersByEventId.get(event.id)),
                // A folded run of agent messages redraws when it opens or any message changes.
                item.foldedAgentMessages
                  ? [
                      getDisclosureIntent(
                        disclosureIntents,
                        "activity",
                        `agent-messages:${event.id}`,
                      ),
                      ...item.foldedAgentMessages.map(
                        (entry) =>
                          `${entry.event.id}:${getDisclosureIntent(
                            disclosureIntents,
                            "activity",
                            entry.event.id,
                          )}:${getTaskEventPayloadRenderSignature(entry.event)}`,
                      ),
                    ].join("|")
                  : "",
                // A message from another agent opens in place, and its sender's picture and
                // link come with the sub-agents, which can load after the rows.
                event.payload?.messageSource === "agent"
                  ? [
                      getDisclosureIntent(
                        disclosureIntents,
                        "activity",
                        `agent-inbound:${event.id}`,
                      ),
                      childTasks.length,
                    ].join("|")
                  : "",
                // Bot messages show the bot's name and character, which load after the rows.
                botName ?? "",
                botMascot ?? "",
                // A redone reply: its version, how many there are, and the one picked to show.
                replyVersionSignature(event.id),
                event.id && turnBookmarks.isBookmarked(event.id) ? "bookmarked" : "",
              ].join(":");
            };

            const renderFeedRow = (row: TaskFeedRow) => {
              if (row.kind === "history-control") {
                return null;
              }
              if (row.kind === "turn-header") {
                return (
                  <TurnHeader
                    turn={row.turn}
                    onToggle={() => toggleDisclosureIntent("group", row.turn.id, false)}
                  />
                );
              }
              if (row.kind === "command-outputs") {
                return renderCommandOutputs(row.sessions);
              }
              if (row.kind === "step-run") {
                return (
                  <StepRunLine
                    run={row.run}
                    onToggle={() =>
                      toggleDisclosureIntent("group", row.run.id, row.run.opensByDefault)
                    }
                  />
                );
              }
              if (row.kind === "connector-screen") {
                if (!task) return null;
                return (
                  <ConnectorScreenCard
                    taskId={task.id}
                    screenId={row.screen.screenId}
                    serverName={row.screen.serverName}
                    title={row.screen.title}
                    superseded={row.screen.superseded}
                  />
                );
              }
              if (row.kind === "child-session") {
                return <ChildSessionCard taskId={row.sessionTaskId} title={row.title} />;
              }
              if (row.kind === "suggested-tasks") {
                return <ConnectedSuggestedTasksCard proposalIds={row.proposalIds} />;
              }
              if (row.kind === "skill-draft") {
                return <ConnectedSkillDraftCard draftId={row.draftId} />;
              }
              if (row.kind === "turn-outputs") {
                if (!workspace?.path) return null;
                return (
                  <TurnOutputsRow
                    files={row.files}
                    commandCount={row.commandCount}
                    workspacePath={workspace.path}
                    onOpenFile={openFileInPanel}
                    changesTaskId={row.key === latestOutputsKey ? task?.id : undefined}
                    changeSet={getTurnChangeSet(row.changeKey)}
                    noRecord={
                      turnChangesLoaded &&
                      !turnChangeSets.has(row.changeKey) &&
                      !(row.changeKey === FIRST_TURN_KEY && hasMoreTimelineHistory)
                    }
                    onUndo={canEditChanges ? () => undoTurn(row.changeKey) : undefined}
                    onLoadFileDiff={(filePath) => loadTurnFileDiff(row.changeKey, filePath)}
                    onRevertFile={
                      canEditChanges
                        ? (filePath, hunk) => revertTurnFile(row.changeKey, filePath, hunk)
                        : undefined
                    }
                    onViewAll={
                      task && onViewTaskOutputs
                        ? (primaryPath) => onViewTaskOutputs(task.id, primaryPath)
                        : undefined
                    }
                  />
                );
              }
              if (row.kind === "image-stack") {
                if (!workspace?.path) return null;
                return (
                  <GeneratedOutputStack
                    items={row.images}
                    workspacePath={workspace.path}
                    expanded={!row.folded || expandedArtifactStacks.has(row.key)}
                    onExpand={() => expandArtifactStack(row.key)}
                    onOpenViewer={openGeneratedOutput}
                  />
                );
              }

              const { item, timelineIndex } = row;
              if (item.kind === "canvas") {
                if (isConversationOnlySurface) return null;
                return (
                  <CanvasPreview
                    session={item.session}
                    onClose={() => handleCanvasClose(item.session.id)}
                    forceSnapshot={item.forceSnapshot}
                    onOpenBrowser={onOpenBrowserView}
                  />
                );
              }

              if (item.kind === "cli-agent-frame") {
                if (isConversationOnlySurface) return null;
                const agentType =
                  resolveCliAgentType(item.childTask, item.childTaskEvents) || "codex-cli";
                return (
                  <CliAgentFrame
                    task={item.childTask}
                    events={item.childTaskEvents}
                    agentType={agentType}
                    defaultExpanded={item.childTask.status === "executing"}
                    onOpenAgent={onOpenChildAgentSidebar ?? onSelectChildTask}
                  />
                );
              }

              if (item.kind === "agent-lifecycle") {
                if (isConversationOnlySurface) return null;
                const lifecycleRow = item.row as AgentLifecycleRowModel;
                const rowTasks = lifecycleRow.taskIds
                  .map((taskId) => childTasksById.get(taskId))
                  .filter((childTask): childTask is Task => Boolean(childTask));
                return (
                  <AgentLifecycleRow
                    key={lifecycleRow.id}
                    row={lifecycleRow}
                    tasks={rowTasks}
                    glyphs={agentGlyphs}
                    onOpenAgent={onOpenChildAgentSidebar ?? onSelectChildTask}
                  />
                );
              }

              if (item.kind === "dispatched-agents") {
                // Only collaborative runs keep a single team-run surface; other
                // sub-agents render as agent-lifecycle rows.
                if (isConversationOnlySurface || !collaborativeRun) return null;
                return (
                  <div key="dispatched-agents" className="collaborative-thoughts-main">
                    <CollaborativeSummaryPanel
                      collaborativeRun={collaborativeRun}
                      childTasks={childTasks}
                      childEvents={childEvents}
                      agentGlyphs={agentGlyphs}
                      userPrompt={task?.rawPrompt || task?.userPrompt || task?.prompt}
                      onSelectChildTask={onSelectChildTask}
                      onOpenChildAgentSidebar={onOpenChildAgentSidebar}
                      mainTaskCompleted={
                        !!task && ["completed", "failed", "cancelled"].includes(task.status)
                      }
                      onWrapUp={onWrapUp}
                      isWrappingUp={wrappingUp}
                    />
                  </div>
                );
              }

              if (item.kind === "action_block") {
                if (isConversationOnlySurface) return null;
                const isBlockOnlyMinimalCompletions =
                  !verboseSteps &&
                  item.events.length > 0 &&
                  item.events.every((ev: TaskEvent) => {
                    const t = getEffectiveTaskEventType(ev);
                    const out = resolveTaskOutputSummaryFromCompletionEvent(ev, events);
                    return (
                      t === "task_completed" &&
                      classifyRunOutcome({ ...ev.payload, status: "completed" }).successful &&
                      !hasTaskOutputs(out)
                    );
                  });
                if (isBlockOnlyMinimalCompletions) {
                  const indicatorPosition = stepFeedTimelineIndexPosition.get(timelineIndex);
                  const showConnectorAbove =
                    typeof indicatorPosition === "number" && indicatorPosition > 0;
                  const showConnectorBelow =
                    typeof indicatorPosition === "number" &&
                    indicatorPosition < stepFeedEventCount - 1;
                  const commandOutputsForBlock = item.eventIndices.flatMap(
                    (ei: number) => commandOutputSessionsByInsertIndex.get(ei) ?? [],
                  );
                  return (
                    <Fragment key={item.blockId}>
                      {item.events.map((event: TaskEvent, idx: number) => {
                        const eventIndex = item.eventIndices[idx];
                        if (!shouldRenderTimelineEventInStepFeed(event)) return null;
                        const isLastChild = idx === item.events.length - 1;
                        const showChildConnectorAbove = idx === 0 ? showConnectorAbove : true;
                        const showChildConnectorBelow = !isLastChild || showConnectorBelow;
                        return (
                          <div
                            key={event.id || `event-${eventIndex}`}
                            className="timeline-event completion-compact"
                          >
                            <div className="event-indicator">
                              {showChildConnectorAbove && (
                                <span
                                  className="event-connector event-connector-above"
                                  aria-hidden="true"
                                />
                              )}
                              <span
                                className="event-indicator-icon tone-success"
                                aria-hidden="true"
                                title="Done"
                              >
                                <CheckIcon size={12} strokeWidth={2} />
                              </span>
                              {showChildConnectorBelow && (
                                <span
                                  className="event-connector event-connector-below"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <div className="event-content completion-compact-content">
                              <span className="completion-compact-label">Done</span>
                              <span className="event-time-muted">
                                {formatTime(event.timestamp)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                      {renderCommandOutputs(commandOutputsForBlock)}
                    </Fragment>
                  );
                }
                const isLatestActionBlock = timelineIndex === lastActionBlockTimelineIndex;
                const isActive =
                  (isReplayMode
                    ? isLatestActionBlock
                    : timelineIndex === currentActionBlockTimelineIndex && isTaskWorking) &&
                  isActivityBlockInLatestTurn(item.events as TaskEvent[], events);
                const actionBlockState = getActionBlockRenderState(
                  item.events as TaskEvent[],
                  item.eventIndices,
                  item.blockId,
                );
                const {
                  renderableCount,
                  renderableEvents,
                  visibleBlockEvents,
                  visibleBlockEventIndices,
                  hasBlockCommandOutputs,
                  commandOutputsForBlock,
                } = actionBlockState;
                if (renderableCount === 0) {
                  if (hasBlockCommandOutputs) {
                    return (
                      <Fragment key={item.blockId}>
                        {renderCommandOutputs(commandOutputsForBlock)}
                      </Fragment>
                    );
                  }
                  return null;
                }
                const {
                  summary,
                  activityPhrase,
                  iconKind,
                  stepCount,
                  toolCallCount,
                  durationMs,
                  outputTokens,
                } = buildActionBlockSummary(renderableEvents, events, {
                  // While the model is thinking or writing, its last action is over.
                  isActive: isActive && !showReasoningPanel,
                  showApprovalNarration: verboseSteps,
                });
                if (
                  !verboseSteps &&
                  !isActive &&
                  isQuietActivityBlock(renderableEvents, toolCallCount)
                ) {
                  return null;
                }
                const projectedActivityGroup = activityGroupsById.get(item.blockId);
                const expandSteps = verboseSteps || isReplayMode;
                const opensByDefault = (expandSteps && isActive) || Boolean(row.inOpenStepRun);
                const expanded = resolveDisclosureExpanded({
                  intent: getDisclosureIntent(disclosureIntents, "group", item.blockId),
                  // Compact step groups start folded to their summary ("Read files, ran
                  // a command"); verbose and replay views keep them open, and so does a run
                  // of steps the person opened to see all of them.
                  isCurrent: opensByDefault,
                });
                const onToggle = () =>
                  toggleDisclosureIntent("group", item.blockId, opensByDefault);
                const indicatorPosition = stepFeedTimelineIndexPosition.get(timelineIndex);
                const showConnectorAbove =
                  typeof indicatorPosition === "number" && indicatorPosition > 0;
                const showConnectorBelow =
                  typeof indicatorPosition === "number" &&
                  indicatorPosition < stepFeedEventCount - 1;
                // Exclude sessions shown inline inside currently visible expanded run_command frames.
                // Hidden rows must not suppress their command outputs, or terminals disappear from the windowed feed.
                const inlineRunCommandSessionIds = collectInlineRunCommandSessionIds({
                  events: visibleBlockEvents,
                  eventIndices: visibleBlockEventIndices,
                  commandOutputSessionsByInsertIndex,
                  isEventExpanded,
                });
                const lastVisibleBlockEvent = findLatestActivityEvent(visibleBlockEvents);
                const lastVisibleRenderEvent = lastVisibleBlockEvent
                  ? (toolCallPairing.completions.get(lastVisibleBlockEvent.id) ??
                    lastVisibleBlockEvent)
                  : undefined;
                const lastStepLabelRaw = lastVisibleRenderEvent
                  ? renderEventTitle(
                      lastVisibleRenderEvent,
                      workspace?.path,
                      openFileInPanel,
                      agentContext,
                      {
                        summaryMode: !verboseSteps,
                        approvalReceipt: approvalReceipts.receiptByEventId.get(
                          lastVisibleRenderEvent.id,
                        ),
                      },
                    )
                  : undefined;
                // A finished verbose row already says what was done ("Ran 1 command"); only a row
                // that counts plan steps ("4 steps") needs the last step named beside it.
                const showsLatestActivity =
                  !verboseSteps ||
                  isActive ||
                  Boolean(
                    toolCallCount === 0 &&
                    lastVisibleBlockEvent &&
                    isPlanStepLifecycleEvent(lastVisibleBlockEvent),
                  );
                const blockWaitLabel = timelineIndex === newestStepIndex ? waitLabel : undefined;
                const lastStepLabel = showsLatestActivity
                  ? // The compact row joins several groups; what happens now is in the newest.
                    blockWaitLabel ||
                    (isActive ? rowNowLabel : undefined) ||
                    namedActivityLabel(
                      (isActive ? [...activityGroupsById.values()].at(-1) : projectedActivityGroup)
                        ?.latestActivityLabel,
                    ) ||
                    (typeof lastStepLabelRaw === "string" ? lastStepLabelRaw : undefined)
                  : undefined;
                const isFinishedActionBlockTask =
                  task.status === "completed" ||
                  task.status === "failed" ||
                  task.status === "cancelled";
                const actionBlockDurationMs =
                  isLatestActionBlock && (isTaskWorking || isFinishedActionBlockTask)
                    ? 0
                    : durationMs;
                return (
                  <Fragment key={item.blockId}>
                    <ActionBlock
                      blockId={item.blockId}
                      summary={
                        projectedActivityGroup &&
                        (isActive || projectedActivityGroup.status !== "running")
                          ? namedActivityLabel(projectedActivityGroup.summary) || summary
                          : summary
                      }
                      // The icon goes with the words, which are not about the newest tool here.
                      iconKind={
                        blockWaitLabel ? "wait" : isActive && rowNowLabel ? "work" : iconKind
                      }
                      stepCount={stepCount}
                      toolCallCount={toolCallCount}
                      durationMs={actionBlockDurationMs}
                      outputTokens={outputTokens}
                      isActive={isActive && !showReasoningPanel}
                      expanded={expanded}
                      onToggle={onToggle}
                      showConnectorAbove={showConnectorAbove}
                      showConnectorBelow={showConnectorBelow}
                      lastStepLabel={lastStepLabel}
                      compactLabel={blockWaitLabel ?? activityPhrase}
                      startedAt={item.events[0]?.timestamp ?? item.timestamp}
                      replay={isReplayMode}
                      minimal={!verboseSteps}
                    >
                      {(() => {
                        const nestedParallelEventIds = new Set<string>();
                        // Verbose off lists one line per action. Plan-step markers drop out
                        // when there are actions to list, unless they anchor a parallel group.
                        const ownsParallelChildren = (idx: number) => {
                          const next = visibleBlockEvents[idx + 1] as TaskEvent | undefined;
                          return Boolean(next && parallelGroupsByAnchorEventId.has(next.id));
                        };
                        const isHiddenStepMarker = (event: TaskEvent, idx: number) =>
                          !verboseSteps &&
                          isPlanStepLifecycleEvent(event) &&
                          !parallelGroupsByAnchorEventId.has(event.id) &&
                          !ownsParallelChildren(idx);
                        // Compact rows show each command as its shell card. Sessions are
                        // matched to their run_command call by command text: a command logs
                        // two calls (the tool batch's and the shell's), so the second is a
                        // duplicate once the first has claimed the session.
                        const inlineCommandSessionByEventId = new Map<
                          string,
                          CommandOutputSession
                        >();
                        const duplicateCommandEventIds = new Set<string>();
                        if (!verboseSteps) {
                          const unclaimed = [...commandOutputsForBlock];
                          const claimedCommands = new Set<string>();
                          for (const event of visibleBlockEvents as TaskEvent[]) {
                            if (
                              getEffectiveTaskEventType(event) !== "tool_call" ||
                              event.payload?.tool !== "run_command"
                            ) {
                              continue;
                            }
                            const rawCommand =
                              event.payload?.input?.command ?? event.payload?.command;
                            const command = typeof rawCommand === "string" ? rawCommand.trim() : "";
                            if (!command) continue;
                            const matchIndex = unclaimed.findIndex(
                              (session) => session.command.trim() === command,
                            );
                            if (matchIndex >= 0) {
                              const [session] = unclaimed.splice(matchIndex, 1);
                              inlineCommandSessionByEventId.set(event.id, session);
                              claimedCommands.add(command);
                            } else if (claimedCommands.has(command)) {
                              duplicateCommandEventIds.add(event.id);
                            }
                          }
                        }
                        const inlineCommandSessionIds = new Set(
                          [...inlineCommandSessionByEventId.values()].map((session) => session.id),
                        );
                        const hasActionRows = visibleBlockEvents.some(
                          (event: TaskEvent, idx: number) =>
                            !isHiddenStepMarker(event, idx) &&
                            !suppressedParallelEventIds.has(event.id) &&
                            shouldRenderTimelineEventInStepFeed(event),
                        );
                        const rows = visibleBlockEvents.map((event: TaskEvent, idx: number) => {
                          if (nestedParallelEventIds.has(event.id)) return null;

                          const eventIndex = visibleBlockEventIndices[idx];
                          const parallelGroup = parallelGroupsByAnchorEventId.get(event.id);
                          if (suppressedParallelEventIds.has(event.id) && !parallelGroup)
                            return null;
                          if (!parallelGroup && !shouldRenderTimelineEventInStepFeed(event)) {
                            return null;
                          }
                          if (hasActionRows && isHiddenStepMarker(event, idx)) return null;
                          // A command lists as its folded shell card ("Ran git status ›"),
                          // which opens to the command and its output.
                          const inlineCommandSession = inlineCommandSessionByEventId.get(event.id);
                          if (inlineCommandSession) {
                            return (
                              <Fragment key={event.id || `event-${eventIndex}`}>
                                {renderCommandOutputs([inlineCommandSession])}
                              </Fragment>
                            );
                          }
                          if (duplicateCommandEventIds.has(event.id)) return null;
                          const isLastChild = idx === visibleBlockEvents.length - 1;
                          const showChildConnectorAbove = true;
                          const showChildConnectorBelow = !isLastChild || showConnectorBelow;

                          // A finished command's output opens from its row in compact mode;
                          // only running commands keep their terminal visible under the list.
                          const perEventCmdSessions = (
                            commandOutputSessionsByInsertIndex.get(eventIndex) ?? []
                          ).filter(
                            (s: CommandOutputSession) =>
                              !inlineRunCommandSessionIds.has(s.id) &&
                              !inlineCommandSessionIds.has(s.id) &&
                              (verboseSteps || s.isRunning),
                          );

                          if (parallelGroup) {
                            const parallelDisclosureId = `parallel:${parallelGroup.groupId}`;
                            const parallelExpanded = resolveDisclosureExpanded({
                              intent: getDisclosureIntent(
                                disclosureIntents,
                                "activity",
                                parallelDisclosureId,
                              ),
                              isCurrent: false,
                            });
                            return (
                              <Fragment key={event.id || `event-${eventIndex}`}>
                                <ParallelGroupFeed
                                  group={parallelGroup}
                                  timeLabel={formatTime(parallelGroup.startedAt)}
                                  formatTime={formatTime}
                                  showConnectorAbove={showChildConnectorAbove}
                                  showConnectorBelow={showChildConnectorBelow}
                                  expanded={parallelExpanded}
                                  onToggle={() =>
                                    toggleDisclosureIntent("activity", parallelDisclosureId, false)
                                  }
                                  replay={isReplayMode}
                                />
                                {renderCommandOutputs(perEventCmdSessions)}
                              </Fragment>
                            );
                          }

                          const nestedParallelChildren: Array<{
                            event: TaskEvent;
                            eventIndex: number;
                            group: Any;
                          }> = [];
                          const parentStepId = canStepEventOwnParallelChildren(event)
                            ? getTimelineEventStepId(event)
                            : null;
                          if (parentStepId) {
                            for (
                              let childIdx = idx + 1;
                              childIdx < visibleBlockEvents.length;
                              childIdx += 1
                            ) {
                              const childEvent = visibleBlockEvents[childIdx] as TaskEvent;
                              const childParallelGroup = parallelGroupsByAnchorEventId.get(
                                childEvent.id,
                              );
                              if (!childParallelGroup) break;
                              const ownerStepId = getParallelGroupOwnerStepId(
                                childParallelGroup.groupId,
                              );
                              if (!ownerStepId || ownerStepId !== parentStepId) break;
                              nestedParallelEventIds.add(childEvent.id);
                              nestedParallelChildren.push({
                                event: childEvent,
                                eventIndex: visibleBlockEventIndices[childIdx] as number,
                                group: childParallelGroup,
                              });
                            }
                          }

                          const effectiveType = getEffectiveTaskEventType(event);
                          const outputSummary = resolveTaskOutputSummaryFromCompletionEvent(
                            event,
                            events,
                          );
                          const completionSummaryText = getCompletionSummaryText(event);
                          const isMinimalCompletion =
                            !verboseSteps &&
                            effectiveType === "task_completed" &&
                            !hasTaskOutputs(outputSummary) &&
                            completionSummaryText.length === 0;
                          if (isMinimalCompletion) {
                            return (
                              <Fragment key={event.id || `event-${eventIndex}`}>
                                <div className="timeline-event completion-compact">
                                  <div className="event-indicator">
                                    {showChildConnectorAbove && (
                                      <span
                                        className="event-connector event-connector-above"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span
                                      className="event-indicator-icon tone-success"
                                      aria-hidden="true"
                                      title="Done"
                                    >
                                      <CheckIcon size={12} strokeWidth={2} />
                                    </span>
                                    {showChildConnectorBelow && (
                                      <span
                                        className="event-connector event-connector-below"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </div>
                                  <div className="event-content completion-compact-content">
                                    <span className="completion-compact-label">Done</span>
                                    <span className="event-time-muted">
                                      {formatTime(event.timestamp)}
                                    </span>
                                  </div>
                                </div>
                                {renderCommandOutputs(perEventCmdSessions)}
                              </Fragment>
                            );
                          }

                          const hasNestedChildren = nestedParallelChildren.length > 0;
                          const isExpandable = hasEventDetails(event) || hasNestedChildren;
                          const isExpanded = resolveDisclosureExpanded({
                            intent: getDisclosureIntent(disclosureIntents, "activity", event.id),
                            isCurrent: false,
                          });
                          const toolCallResultEvent = toolCallPairing.completions.get(event.id);
                          const renderEvent = toolCallResultEvent ?? event;
                          // Compact rows show file changes as "Edited name.ts +3 −1".
                          const fileChange = verboseSteps
                            ? null
                            : summarizeFileChange(
                                event,
                                toolCallResultEvent,
                                events,
                                workspace?.path,
                              );
                          const compactSearchTitle = verboseSteps
                            ? null
                            : getCompactSearchStepTitle(event, isTaskWorking && isLastChild);
                          const eventTitle = compactSearchTitle ? (
                            <span>{compactSearchTitle}</span>
                          ) : fileChange ? (
                            <FileChangeTitle
                              change={fileChange}
                              pending={!toolCallResultEvent && isTaskWorking}
                              workspacePath={workspace?.path}
                              onOpenViewer={openFileInPanel}
                            />
                          ) : (
                            renderEventTitle(
                              renderEvent,
                              workspace?.path,
                              openFileInPanel,
                              agentContext,
                              {
                                summaryMode: !verboseSteps,
                                approvalReceipt: approvalReceipts.receiptByEventId.get(
                                  renderEvent.id,
                                ),
                              },
                            )
                          );
                          const eventRecapLine = getAgentLifecycleRecapLine(renderEvent);
                          const eventDetails = hasEventDetails(event)
                            ? renderEventDetails(event, voiceEnabled, markdownComponents, {
                                workspacePath: workspace?.path,
                                onOpenViewer: openFileInPanel,
                                onOpenAgent: onOpenChildAgentSidebar ?? onSelectChildTask,
                                onForkTaskSession: isBotConversation
                                  ? undefined
                                  : onForkTaskSessionFromEvent,
                                isLastAssistantMessage: isLastAssistantMessageEvent(
                                  event,
                                  lastAssistantMessage,
                                ),
                                hideVerificationSteps: true,
                                summaryMode: !verboseSteps,
                                task,
                                childTasks,
                                commandOutputSessions:
                                  commandOutputSessionsByInsertIndex.get(eventIndex) ?? [],
                                renderCommandOutput: renderCommandOutputs,
                              })
                            : undefined;

                          return (
                            <Fragment key={event.id || `event-${eventIndex}`}>
                              <StepFeed
                                title={
                                  typeof eventTitle === "string" &&
                                  !hasPlainTextTitle(renderEvent) ? (
                                    <DeferredMarkdown components={eventTitleMarkdownComponents}>
                                      {normalizeTimelineTitleMarkdownForDisplay(eventTitle)}
                                    </DeferredMarkdown>
                                  ) : (
                                    eventTitle
                                  )
                                }
                                titleTooltip={
                                  compactSearchTitle ??
                                  (typeof eventTitle === "string" ? eventTitle : undefined)
                                }
                                subtitle={eventRecapLine}
                                subtitleTooltip={eventRecapLine ?? undefined}
                                timeLabel={formatTime(event.timestamp)}
                                hideTime
                                indicator={resolveTimelineIndicator(renderEvent, {
                                  isTaskCompleted: !isTaskWorking,
                                  isPast:
                                    (!isActive || showReasoningPanel || !isLastChild) &&
                                    !isRunningStepEvent(event),
                                  isStepDone: finishedStepIds.has(
                                    getTimelineEventStepId(event) ?? "",
                                  ),
                                })}
                                showConnectorAbove={showChildConnectorAbove}
                                showConnectorBelow={showChildConnectorBelow}
                                showBranchStub={shouldShowTimelineBranchStub(event)}
                                expandable={isExpandable}
                                expanded={isExpanded}
                                onToggle={
                                  isExpandable ? () => toggleEventExpanded(event.id) : undefined
                                }
                                details={
                                  isExpanded ? (
                                    <>
                                      {hasNestedChildren ? (
                                        <div className="timeline-step-child-groups">
                                          {nestedParallelChildren.map((child) => {
                                            const parallelDisclosureId = `parallel:${child.group.groupId}`;
                                            const parallelExpanded = resolveDisclosureExpanded({
                                              intent: getDisclosureIntent(
                                                disclosureIntents,
                                                "activity",
                                                parallelDisclosureId,
                                              ),
                                              isCurrent: false,
                                            });
                                            const childCmdSessions = (
                                              commandOutputSessionsByInsertIndex.get(
                                                child.eventIndex,
                                              ) ?? []
                                            ).filter(
                                              (s: CommandOutputSession) =>
                                                !inlineRunCommandSessionIds.has(s.id),
                                            );
                                            return (
                                              <Fragment
                                                key={child.event.id || `event-${child.eventIndex}`}
                                              >
                                                <ParallelGroupFeed
                                                  group={child.group}
                                                  timeLabel={formatTime(child.group.startedAt)}
                                                  formatTime={formatTime}
                                                  expanded={parallelExpanded}
                                                  onToggle={() =>
                                                    toggleDisclosureIntent(
                                                      "activity",
                                                      parallelDisclosureId,
                                                      false,
                                                    )
                                                  }
                                                  replay={isReplayMode}
                                                />
                                                {renderCommandOutputs(childCmdSessions)}
                                              </Fragment>
                                            );
                                          })}
                                        </div>
                                      ) : null}
                                      {eventDetails}
                                    </>
                                  ) : undefined
                                }
                                replay={isReplayMode}
                              />
                              {renderCommandOutputs(perEventCmdSessions)}
                            </Fragment>
                          );
                        });
                        // Commands that ran after an event without a row go where that event was.
                        const strandedCommands = verboseSteps
                          ? collectStrandedCommandOutputs(
                              item.eventIndices,
                              visibleBlockEventIndices,
                              commandOutputSessionsByInsertIndex,
                            )
                          : [];
                        if (strandedCommands.length === 0) return rows;
                        return [...rows, null].map((stepRow, idx) => (
                          <Fragment key={visibleBlockEvents[idx]?.id ?? "after-the-last-step"}>
                            {renderCommandOutputs(strandedCommands[idx])}
                            {stepRow}
                          </Fragment>
                        ));
                      })()}
                    </ActionBlock>
                  </Fragment>
                );
              }

              const event = item.event;
              const effectiveType = getEffectiveTaskEventType(event);
              const isUserMessage = effectiveType === "user_message";
              const isAssistantMessage = effectiveType === "assistant_message";
              const completionSummaryText = getCompletionSummaryText(event);
              if (
                row.key === searchRowKey &&
                searchJump?.snippet &&
                !completionSummaryText &&
                (!(isUserMessage || isAssistantMessage) ||
                  typeof event.payload?.message !== "string" ||
                  (isAssistantMessage && !hasDisplayableAssistantText(event.payload.message)))
              ) {
                return (
                  <div className="transcript-search-excerpt">
                    <span>
                      {effectiveType.replaceAll("_", " ")} · {formatTime(event.timestamp)}
                    </span>
                    <p>{searchJump.snippet}</p>
                  </div>
                );
              }
              const isCompletionSummaryMessage = completionSummaryText.length > 0;
              const commandOutputsAfterEvent =
                item.eventIndex === undefined || row.commandsListedBelow
                  ? undefined
                  : commandOutputSessionsByInsertIndex.get(item.eventIndex);

              if (
                isConversationOnlySurface &&
                !isUserMessage &&
                !isAssistantMessage &&
                !isCompletionSummaryMessage
              ) {
                if (effectiveType === "llm_streaming" && isTaskWorking) {
                  const streamingText =
                    // Reasoning is not the answer, so a chat bubble doesn't show it as one.
                    event.payload?.reasoning === true
                      ? "Thinking…"
                      : typeof event.payload?.text === "string"
                        ? event.payload.text
                        : typeof event.payload?.message === "string"
                          ? event.payload.message
                          : "";
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <LiveAnswer
                        message={cleanAssistantMessageForDisplay(streamingText)}
                        markdownComponents={markdownComponents}
                        workspacePath={workspace?.path}
                        onOpenViewer={openFileInPanel}
                        taskId={event.taskId}
                      />
                    </Fragment>
                  );
                }
                if (commandOutputsAfterEvent && commandOutputsAfterEvent.length > 0) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                return null;
              }

              // Render user messages as chat bubbles on the right
              if (isUserMessage) {
                const isAgentInboundMessage = event.payload?.messageSource === "agent";
                if (
                  row.key !== searchRowKey &&
                  !isAgentInboundMessage &&
                  shouldSuppressInitialPromptUserEvent({
                    event,
                    initialPromptEventId,
                    trimmedPrompt,
                    taskCreatedAt: task?.createdAt,
                  })
                ) {
                  if (!commandOutputsAfterEvent || commandOutputsAfterEvent.length === 0) {
                    return null;
                  }
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                if (isAgentInboundMessage) {
                  const inboundMessage =
                    typeof event.payload?.message === "string"
                      ? normalizeInitialPromptText(event.payload.message)
                      : "Agent message";
                  const inboundReceipt = getAgentMessageReceipt(
                    event.payload as Record<string, unknown>,
                    { defaultStatus: "delivered" },
                  );
                  const senderLabel =
                    typeof event.payload?.senderLabel === "string" &&
                    event.payload.senderLabel.trim().length > 0
                      ? event.payload.senderLabel.trim()
                      : "Parent agent";
                  const disclosureId = `agent-inbound:${event.id}`;
                  // A search hit may sit in the part that is folded away.
                  const openForSearch = row.key === searchRowKey;
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <InboundAgentMessage
                        message={inboundMessage}
                        senderLabel={senderLabel}
                        receipt={inboundReceipt}
                        targetTaskId={task?.id}
                        timeLabel={formatTime(event.timestamp)}
                        mascot={
                          isBotConversation ? (botMascotForSender?.(senderLabel) ?? null) : null
                        }
                        glyphs={agentGlyphs}
                        expanded={resolveDisclosureExpanded({
                          intent: getDisclosureIntent(disclosureIntents, "activity", disclosureId),
                          isCurrent: openForSearch,
                        })}
                        onToggle={() =>
                          toggleDisclosureIntent("activity", disclosureId, openForSearch)
                        }
                        onOpenAgent={onOpenChildAgentSidebar ?? onSelectChildTask}
                        renderText={(text) => (
                          <UserMessageText text={text} markdownComponents={markdownComponents} />
                        )}
                      />
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                const rawMessage = event.payload?.message || "User message";
                // A message sent from Retry shows as a short line, not a message.
                if (event.id && replyVersions.retryMessages.has(event.id)) {
                  return (
                    <Fragment key={event.id}>
                      <RetryNote
                        label={describeRetryMessage(
                          typeof rawMessage === "string" ? rawMessage : "",
                        )}
                      />
                    </Fragment>
                  );
                }
                const messageText =
                  typeof rawMessage === "string"
                    ? normalizeInitialPromptText(approvalReplyDisplayText(rawMessage))
                    : "User message";
                const messageIntegrationMentions = Array.isArray(event.payload?.integrationMentions)
                  ? (event.payload.integrationMentions as IntegrationMentionSelection[])
                  : task?.agentConfig?.integrationMentions;
                const quotedAssistantMessage = event.payload?.quotedAssistantMessage as
                  | QuotedAssistantMessage
                  | undefined;
                const surfaceOrigin = event.payload?.surfaceOrigin;
                const attachmentNames = extractAttachmentNames(rawMessage);
                const attachmentMetadata = parseUserMessageAttachmentMetadata(
                  event.payload?.images,
                );
                const nonImageAttachmentNames = getAttachmentNamesWithoutImagePreviews(
                  attachmentNames,
                  attachmentMetadata,
                );
                // Output of a code block the user ran: it already shows under the block, so the
                // message is one quiet line; the full text the agent got opens on demand.
                const codeBlockRun =
                  surfaceOrigin === "code_block" && typeof rawMessage === "string"
                    ? parseCodeBlockRunMessage(rawMessage)
                    : null;
                if (codeBlockRun) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <details className="code-block-run-sent">
                        <summary>
                          <span>Sent the output of</span>
                          <code>{codeBlockRun.command.split("\n")[0]}</code>
                          {codeBlockRun.exitCode !== null && codeBlockRun.exitCode !== 0 && (
                            <span>· exit code {codeBlockRun.exitCode}</span>
                          )}
                        </summary>
                        <pre className="code-block-run-sent-text">{rawMessage}</pre>
                      </details>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                const editable = Boolean(task) && isEditableMessage(event, task!.id);
                const userMessageActions = (
                  <div className="message-actions">
                    {event.id && task?.id && !isBotConversation && (
                      <TurnBookmarkButton
                        active={turnBookmarks.isBookmarked(event.id)}
                        onToggle={() => turnBookmarks.toggle(event.id, messageText)}
                      />
                    )}
                    {editable && <MessageEditButton messageId={event.id} text={messageText} />}
                    <MessageCopyButton text={messageText} />
                  </div>
                );
                return (
                  <Fragment key={event.id || `event-${item.eventIndex}`}>
                    <div
                      className="chat-message user-message"
                      ref={messageMenuRef({
                        markdown: messageText,
                        event,
                        bookmarkId: event.id,
                        assistant: false,
                      })}
                    >
                      {(surfaceOrigin === "answer" ||
                        surfaceOrigin === "page" ||
                        surfaceOrigin === "browser_page" ||
                        surfaceOrigin === "connector_screen" ||
                        surfaceOrigin === "suggested_task") && (
                        <div className="user-message-surface-origin">
                          {surfaceOrigin === "page"
                            ? "Sent from an interactive page"
                            : surfaceOrigin === "browser_page"
                              ? "Sent from the browser"
                              : surfaceOrigin === "connector_screen"
                                ? "Sent from a connector's screen"
                                : surfaceOrigin === "suggested_task"
                                  ? "Suggested task, sent with Do it here"
                                  : "Sent from a button in the answer"}
                        </div>
                      )}
                      <UserMessageImageGallery
                        attachments={attachmentMetadata}
                        workspacePath={workspace?.path}
                        onOpenViewer={openFileInPanel}
                      />
                      <EditableMessage messageId={editable ? event.id : ""} text={messageText}>
                        <CollapsibleUserBubble
                          actions={userMessageActions}
                          quote={quotedAssistantMessage?.message}
                        >
                          <UserMessageText
                            text={messageText}
                            integrationMentions={messageIntegrationMentions}
                            markdownComponents={markdownComponents}
                          />
                          {nonImageAttachmentNames.length > 0 && (
                            <div className="bubble-attachments">
                              {nonImageAttachmentNames.map((name, i) => (
                                <span className="bubble-attachment-chip" key={i}>
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                  >
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                    <path d="M14 2v6h6" />
                                  </svg>
                                  <TruncatedText
                                    className="bubble-attachment-name"
                                    mode="middle"
                                    text={name}
                                  />
                                </span>
                              ))}
                            </div>
                          )}
                        </CollapsibleUserBubble>
                      </EditableMessage>
                      {isTaskWorking && isWaitingToBeRead(event.payload) && (
                        <div className="user-message-unread">Not read yet</div>
                      )}
                    </div>
                    {renderCommandOutputs(commandOutputsAfterEvent)}
                  </Fragment>
                );
              }

              // Render assistant messages as chat bubbles on the left
              if (isAssistantMessage || isCompletionSummaryMessage) {
                const messageText = isCompletionSummaryMessage
                  ? completionSummaryText
                  : event.payload?.message || "";
                const agentMessageProtocolReceipt = isBotConversation
                  ? parseAgentMessageProtocolResult(messageText)
                  : null;
                // An answered approval folds to one line: the decision and what it covered.
                const approvalReceipt = approvalReceipts.receiptByEventId.get(event.id);
                if (approvalReceipt) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <div className="chat-message assistant-message">
                        <ApprovalReceiptLine
                          receipt={approvalReceipt}
                          subjectShownBelow={isApprovedCommandListedNext(event, timelineIndex)}
                        />
                      </div>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                const answeredQuestions = questionAnswers.answersByEventId.get(event.id);
                if (answeredQuestions) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <div className="chat-message assistant-message">
                        <QuestionAnswersCard answers={answeredQuestions} />
                      </div>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                // An answered calendar approval stays in the conversation as the event and the
                // decision, in place of the plain "You chose: Allow once" line.
                const answeredActionCard =
                  event.payload?.source === "structured_input_selection"
                    ? normalizeApprovalActionCard(event.payload?.actionCard)
                    : undefined;
                if (answeredActionCard) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      <div className="chat-message assistant-message">
                        <ApprovalActionCard
                          card={answeredActionCard}
                          state={
                            event.payload?.actionCardApproved === true ? "approved" : "declined"
                          }
                          reply={
                            typeof event.payload?.actionCardReply === "string"
                              ? event.payload.actionCardReply
                              : undefined
                          }
                        />
                      </div>
                    </Fragment>
                  );
                }
                // A redone reply: earlier versions fold into a line, and the newest shows the
                // version you picked with the switcher.
                const versionOf = event.id ? replyVersions.groupOf.get(event.id) : undefined;
                const versionRoot = versionOf?.root;
                const versions = versionRoot ? (replyVersions.groups.get(versionRoot) ?? []) : [];
                const isLastOfItsVersion =
                  !!versionOf && versions[versionOf.version]?.at(-1) === event.id;
                const isNewestVersion =
                  versions.length > 1 &&
                  !!versionOf &&
                  versionOf.version === versions.length - 1 &&
                  isLastOfItsVersion;
                if (versions.length > 1 && !isNewestVersion) {
                  // An earlier version folds to one line; its turn's other replies don't show.
                  return (
                    <Fragment key={event.id}>
                      {isLastOfItsVersion && <ReplacedVersionNote />}
                    </Fragment>
                  );
                }
                const shownVersion =
                  isNewestVersion && versionRoot
                    ? Math.min(
                        shownReplyVersion[versionRoot] ?? versions.length - 1,
                        versions.length - 1,
                      )
                    : -1;
                const previousVersion =
                  shownVersion >= 0 && shownVersion !== versions.length - 1
                    ? versions[shownVersion]
                    : undefined;
                const displayedEvent = previousVersion
                  ? events.find((candidate) => candidate.id === previousVersion.at(-1))
                  : event;
                const cleanedMessageText = previousVersion
                  ? replyVersionText(displayedEvent)
                  : cleanAssistantMessageForDisplay(messageText);
                const inlineFrames = getTaskEventInlineFrames(event);
                const sourceUserMessage = getPreviousUserMessageText(events, item.eventIndex);
                const isLastAssistant = isLastAssistantMessageEvent(event, lastAssistantMessage);
                const isStepMessage = Boolean(event.id) && stepMessageEventIds.has(event.id);
                // Memory the turn used, once, on the reply that ends it (hidden memory_used events,
                // attributed to replies in main). Without a settled action row it gets its own line.
                const memoryUsed = !isBotConversation && memoryReplyEventIds.has(event.id) && (
                  <MemoryUsedAffordance
                    taskId={task.id}
                    workspaceId={workspace?.id}
                    eventId={event.id}
                    turnEventIds={turnReplyIds.get(event.id)}
                    onOpenMemoryHub={
                      onOpenSettings
                        ? // App's settings opener accepts every Settings tab id.
                          () => onOpenSettings("memory" as SettingsTab)
                        : undefined
                    }
                  />
                );
                const onReplyFromAnswer =
                  isLastAssistant && !isBotConversation && !isReplayMode && cleanedMessageText
                    ? props.onReplyWithQuote
                    : undefined;
                // The last answer's buttons always show, so floating they would cover what follows.
                const actionsFloat = midTurnReplyEventIds.has(event.id) && !onReplyFromAnswer;
                const memoryBelowRow =
                  isStepMessage || actionsFloat || event.payload?.generatedBy === "media_preview";
                const assistantStatusLabel =
                  isLastAssistant && !isConversationOnlySurface && !stoppedAtLimit
                    ? getAssistantBubbleStatusLabel(
                        task,
                        agentContext.getMessage("taskBlocked") || "Needs approval",
                        { event, events },
                      )
                    : "";
                const botMessageSender =
                  [
                    event.payload?.senderAgentRoleName,
                    event.payload?.fromAgentRoleName,
                    event.payload?.agentName,
                  ]
                    .find(
                      (value): value is string =>
                        typeof value === "string" && value.trim().length > 0,
                    )
                    ?.trim() ||
                  botName ||
                  "Bot";
                const isOwnBotMessage = botMessageSender === (botName || "Bot");
                // Teammates relaying through this bot show their own character when known.
                const senderMascot = isOwnBotMessage
                  ? botMascot
                  : (botMascotForSender?.(botMessageSender) ?? null);
                return (
                  <Fragment key={event.id || `event-${item.eventIndex}`}>
                    <div
                      className="chat-message assistant-message"
                      data-reply-source="assistant"
                      data-reply-event-id={displayedEvent?.id || undefined}
                      data-reply-task-id={displayedEvent?.taskId || undefined}
                    >
                      {agentMessageProtocolReceipt ? (
                        <div
                          className="agent-outbound-message-receipt"
                          data-message-id={agentMessageProtocolReceipt.messageId || undefined}
                          data-delivery-state={agentMessageProtocolReceipt.status}
                          aria-label={`Agent message ${agentMessageProtocolReceipt.label.toLowerCase()}`}
                        >
                          <div className="bot-message-attribution">
                            <BotMessageAvatar mascot={senderMascot} />
                            <span>{botMessageSender}</span>
                          </div>
                          <div
                            className={`agent-inbound-message-receipt agent-inbound-message-receipt-${agentMessageProtocolReceipt.status}`}
                          >
                            <span>{agentMessageProtocolReceipt.label}</span>
                            {agentMessageProtocolReceipt.messageId ? (
                              <span
                                className="agent-message-receipt-id"
                                title={`Message ID ${agentMessageProtocolReceipt.messageId}`}
                              >
                                {` · ${agentMessageProtocolReceipt.shortMessageId}`}
                              </span>
                            ) : null}
                          </div>
                          {agentMessageProtocolReceipt.error ? (
                            <div className="agent-outbound-message-error">
                              {agentMessageProtocolReceipt.error}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <>
                          <div className="chat-bubble assistant-bubble">
                            {/* The title bar names this chat's bot; label only teammates relaying through it. */}
                            {isBotConversation && !isOwnBotMessage && (
                              <div className="bot-message-attribution">
                                <BotMessageAvatar mascot={senderMascot} />
                                <span>{botMessageSender}</span>
                              </div>
                            )}
                            {assistantStatusLabel && (
                              <div className="chat-bubble-header">
                                <span className="chat-status">{assistantStatusLabel}</span>
                              </div>
                            )}
                            <div
                              className="chat-bubble-content markdown-content"
                              ref={messageMenuRef({
                                markdown: cleanedMessageText,
                                event: displayedEvent,
                                bookmarkId: event.id,
                                assistant: true,
                              })}
                            >
                              <AssistantMessageContent
                                message={cleanedMessageText}
                                markdownComponents={answerMarkdownComponents(
                                  readAnswerSources(event),
                                )}
                                workspacePath={workspace?.path}
                                onOpenViewer={openFileInPanel}
                                taskId={event.taskId}
                                surfacesSuperseded={
                                  Boolean(event.id) && supersededSurfaceEventIds.has(event.id)
                                }
                                codeBlockRunTarget={isReplayMode ? undefined : codeBlockRunTarget}
                                messageKey={event.id || undefined}
                              />
                            </div>
                          </div>
                          {(inlineFrames.length > 0 || (isAssistantMessage && event.id)) && (
                            <div className="chat-inline-frames">
                              {inlineFrames.map((frame) => (
                                <MailComposeFrame
                                  key={`${frame.kind}:${frame.draftId}`}
                                  frame={frame}
                                />
                              ))}
                              {inlineFrames.length === 0 && isLastAssistant && !isTaskWorking && (
                                <AutoMailComposeFrame
                                  eventId={event.id}
                                  taskId={event.taskId}
                                  assistantMessage={cleanedMessageText}
                                  sourceUserMessage={sourceUserMessage}
                                  allowCreate={true}
                                />
                              )}
                            </div>
                          )}
                          {/* The last answer keeps its icons visible without a hover; the rest is under "…". */}
                          {!isStepMessage && event.payload?.generatedBy !== "media_preview" && (
                            <div className={`message-actions${actionsFloat ? " floating" : ""}`}>
                              {isNewestVersion && versionRoot && (
                                <ReplyVersionSwitcher
                                  index={shownVersion}
                                  count={versions.length}
                                  onChange={(index) =>
                                    setShownReplyVersion((current) => ({
                                      ...current,
                                      [versionRoot]: index,
                                    }))
                                  }
                                />
                              )}
                              {onReplyFromAnswer && displayedEvent?.id && (
                                <MessageReplyButton
                                  text={cleanedMessageText}
                                  eventId={displayedEvent.id}
                                  taskId={displayedEvent.taskId || task.id}
                                  onReply={onReplyFromAnswer}
                                />
                              )}
                              <MessageCopyButton text={cleanedMessageText} />
                              <MessageSpeakButton text={messageText} voiceEnabled={voiceEnabled} />
                              {displayedEvent?.id &&
                                onForkTaskSessionFromEvent &&
                                !isBotConversation &&
                                !isReplayMode &&
                                isLastAssistant && (
                                  <MessageForkButton
                                    onFork={() => onForkTaskSessionFromEvent(displayedEvent)}
                                  />
                                )}
                              {event.id &&
                                event.taskId &&
                                !isLastAssistant &&
                                !midTurnReplyEventIds.has(event.id) && (
                                  <SecondOpinionButton taskId={event.taskId} eventId={event.id} />
                                )}
                              {/* One menu before and after the run ends, so an open passage survives it. */}
                              {isLastAssistant &&
                                event.id &&
                                (!isTaskWorking || (onReplyFromAnswer && displayedEvent?.id)) && (
                                  <AnswerTools key={`tools:${event.id}`}>
                                    {onReplyFromAnswer && displayedEvent?.id && (
                                      <MessageSteering
                                        key={`steer:${displayedEvent.id}`}
                                        text={cleanedMessageText}
                                        eventId={displayedEvent.id}
                                        taskId={displayedEvent.taskId || task.id}
                                        onReply={onReplyFromAnswer}
                                        onAskAside={props.onAskAside}
                                      />
                                    )}
                                    {isTaskWorking ? (
                                      <button
                                        type="button"
                                        className="message-action-btn bubble-feedback-toggle"
                                        onClick={() => setStepFeedbackOpen((o) => !o)}
                                        title="Give feedback"
                                        aria-label="Give feedback"
                                      >
                                        <ThumbsUp size={15} strokeWidth={1.75} aria-hidden="true" />{" "}
                                        Give feedback
                                      </button>
                                    ) : (
                                      <>
                                        {event.taskId && (
                                          <SecondOpinionButton
                                            taskId={event.taskId}
                                            eventId={event.id}
                                            showLabel
                                          />
                                        )}
                                        {event.taskId && !followUpHold && !isBotConversation && (
                                          <RetryReplyButton
                                            taskId={event.taskId}
                                            eventId={event.id}
                                          />
                                        )}
                                        <button
                                          type="button"
                                          className={`message-action-btn message-feedback-btn${messageFeedbackMap.get(event.id) === "accepted" ? " active" : ""}`}
                                          title="Helpful"
                                          aria-label="Helpful"
                                          aria-pressed={
                                            messageFeedbackMap.get(event.id) === "accepted"
                                          }
                                          onClick={() =>
                                            void handleMessageFeedback({
                                              messageId: event.id!,
                                              decision: "accepted",
                                            })
                                          }
                                        >
                                          <ThumbsUp
                                            size={15}
                                            strokeWidth={1.75}
                                            aria-hidden="true"
                                          />{" "}
                                          Helpful
                                        </button>
                                        <div
                                          ref={
                                            rejectMenuOpenFor === event.id
                                              ? rejectMenuRef
                                              : undefined
                                          }
                                          className="message-feedback-thumbdown-wrap"
                                          onKeyDown={(e) => {
                                            if (
                                              e.key !== "Escape" ||
                                              rejectMenuOpenFor !== event.id
                                            )
                                              return;
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setRejectMenuOpenFor(null);
                                            e.currentTarget
                                              .querySelector<HTMLButtonElement>(
                                                ".message-feedback-btn",
                                              )
                                              ?.focus();
                                          }}
                                        >
                                          <button
                                            type="button"
                                            className={`message-action-btn message-feedback-btn${messageFeedbackMap.get(event.id) === "rejected" ? " active" : ""}`}
                                            title="Not helpful"
                                            aria-label="Not helpful"
                                            aria-haspopup="menu"
                                            aria-expanded={rejectMenuOpenFor === event.id}
                                            onClick={() =>
                                              setRejectMenuOpenFor((v) =>
                                                v === event.id ? null : (event.id ?? null),
                                              )
                                            }
                                          >
                                            <ThumbsDown
                                              size={15}
                                              strokeWidth={1.75}
                                              aria-hidden="true"
                                            />{" "}
                                            Not helpful
                                          </button>
                                          {rejectMenuOpenFor === event.id && (
                                            <div className="message-feedback-menu" role="menu">
                                              {MESSAGE_FEEDBACK_REASON_OPTIONS.map(
                                                ([reason, label]) => (
                                                  <button
                                                    key={reason}
                                                    type="button"
                                                    role="menuitem"
                                                    className="message-feedback-reason"
                                                    onClick={() =>
                                                      void handleMessageFeedback({
                                                        messageId: event.id!,
                                                        decision: "rejected",
                                                        reason,
                                                      })
                                                    }
                                                  >
                                                    {label}
                                                  </button>
                                                ),
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </>
                                    )}
                                  </AnswerTools>
                                )}
                              {isLastAssistant &&
                                isTaskWorking &&
                                !isBotConversation &&
                                !(onReplyFromAnswer && displayedEvent?.id) && (
                                  <button
                                    type="button"
                                    className="message-action-btn bubble-feedback-toggle"
                                    onClick={() => setStepFeedbackOpen((o) => !o)}
                                    title="Give feedback"
                                    aria-label="Give feedback"
                                  >
                                    <Ellipsis size={15} strokeWidth={1.75} aria-hidden="true" />
                                  </button>
                                )}
                              {!memoryBelowRow && memoryUsed}
                            </div>
                          )}
                          {memoryBelowRow && memoryUsed}
                          {event.id && <SecondOpinionLines eventId={event.id} />}
                          {isLastAssistant && stepFeedbackOpen && !isBotConversation && (
                            <div className="bubble-feedback-panel">
                              {currentStep && (
                                <div className="bubble-feedback-step-label">
                                  {currentStep.description === "Thinking..." ? (
                                    <span className="thinking-title">
                                      Thinking
                                      <span className="thinking-ellipsis">
                                        <span>.</span>
                                        <span>.</span>
                                        <span>.</span>
                                      </span>
                                    </span>
                                  ) : (
                                    currentStep.description
                                  )}
                                </div>
                              )}
                              <div className="bubble-feedback-actions">
                                {currentStep && (
                                  <>
                                    <button
                                      className="bubble-feedback-btn skip"
                                      disabled={stepFeedbackSending}
                                      onClick={() => handleStepFeedback("skip")}
                                    >
                                      Skip
                                    </button>
                                    <button
                                      className="bubble-feedback-btn retry"
                                      disabled={stepFeedbackSending}
                                      onClick={() => handleStepFeedback("retry")}
                                    >
                                      Retry
                                    </button>
                                  </>
                                )}
                                <button
                                  className="bubble-feedback-btn stop"
                                  disabled={stepFeedbackSending || !currentStep}
                                  onClick={() => handleStepFeedback("stop")}
                                >
                                  Stop
                                </button>
                              </div>
                              <div className="bubble-feedback-input-row">
                                <input
                                  className="bubble-feedback-input"
                                  type="text"
                                  placeholder="Adjust direction…"
                                  value={stepFeedbackText}
                                  onChange={(e) => setStepFeedbackText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && stepFeedbackText.trim()) {
                                      handleStepFeedback("drift", stepFeedbackText.trim());
                                    }
                                  }}
                                  disabled={stepFeedbackSending}
                                />
                                <button
                                  className="bubble-feedback-btn drift"
                                  disabled={stepFeedbackSending || !stepFeedbackText.trim()}
                                  onClick={() =>
                                    handleStepFeedback("drift", stepFeedbackText.trim())
                                  }
                                >
                                  Send
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    {renderCommandOutputs(commandOutputsAfterEvent)}
                  </Fragment>
                );
              }

              const foldedAgentMessages = item.foldedAgentMessages;
              if (foldedAgentMessages && foldedAgentMessages.length > 1) {
                const groupId = `agent-messages:${event.id}`;
                const groupExpanded = resolveDisclosureExpanded({
                  intent: getDisclosureIntent(disclosureIntents, "activity", groupId),
                  isCurrent: false,
                });
                const groupEvents = foldedAgentMessages.map((entry) => entry.event);
                const groupSummary = summarizeAgentMessageGroup(groupEvents);
                // Folded, the row still shows the newest message; open, each row shows its own.
                const latestRecap = groupExpanded
                  ? null
                  : getAgentLifecycleRecapLine(groupEvents[groupEvents.length - 1]);
                const groupPosition = stepFeedTimelineIndexPosition.get(timelineIndex);
                return (
                  <Fragment key={event.id || `event-${item.eventIndex}`}>
                    <StepFeed
                      title={groupSummary.title}
                      titleTooltip={groupSummary.title}
                      subtitle={latestRecap}
                      subtitleTooltip={latestRecap ?? undefined}
                      timeLabel={formatTime(event.timestamp)}
                      hideTime
                      indicator={resolveTimelineIndicator(event, {
                        isTaskCompleted: !isTaskWorking,
                      })}
                      showConnectorAbove={typeof groupPosition === "number" && groupPosition > 0}
                      showConnectorBelow={
                        typeof groupPosition === "number" && groupPosition < stepFeedEventCount - 1
                      }
                      expandable
                      expanded={groupExpanded}
                      onToggle={() => toggleDisclosureIntent("activity", groupId, false)}
                      replay={isReplayMode}
                      details={
                        groupExpanded ? (
                          <div className="agent-message-group">
                            {foldedAgentMessages.map((entry) =>
                              renderFeedRow({
                                ...row,
                                key: `event:${entry.event.id}`,
                                item: {
                                  kind: "event",
                                  event: entry.event,
                                  eventIndex: entry.eventIndex,
                                  timestamp: entry.event.timestamp,
                                },
                              }),
                            )}
                          </div>
                        ) : undefined
                      }
                    />
                    {groupExpanded
                      ? null
                      : renderCommandOutputs(
                          foldedAgentMessages.flatMap((entry) =>
                            entry.eventIndex === undefined
                              ? []
                              : (commandOutputSessionsByInsertIndex.get(entry.eventIndex) ?? []),
                          ),
                        )}
                  </Fragment>
                );
              }

              const parallelGroup = parallelGroupsByAnchorEventId.get(event.id);
              if (suppressedParallelEventIds.has(event.id) && !parallelGroup) {
                if (commandOutputsAfterEvent && commandOutputsAfterEvent.length > 0) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                return null;
              }

              if (!parallelGroup && !shouldRenderTimelineEventInStepFeed(event)) {
                // Even if we're not showing steps, we may still need to render command output.
                if (commandOutputsAfterEvent && commandOutputsAfterEvent.length > 0) {
                  return (
                    <Fragment key={event.id || `event-${item.eventIndex}`}>
                      {renderCommandOutputs(commandOutputsAfterEvent)}
                    </Fragment>
                  );
                }
                return null;
              }

              const indicatorPosition = stepFeedTimelineIndexPosition.get(timelineIndex);
              const showConnectorAbove =
                typeof indicatorPosition === "number" && indicatorPosition > 0;
              const showConnectorBelow =
                typeof indicatorPosition === "number" && indicatorPosition < stepFeedEventCount - 1;

              if (parallelGroup) {
                const parallelDisclosureId = `parallel:${parallelGroup.groupId}`;
                const parallelExpanded = resolveDisclosureExpanded({
                  intent: getDisclosureIntent(disclosureIntents, "activity", parallelDisclosureId),
                  isCurrent: false,
                });
                return (
                  <Fragment key={event.id || `event-${item.eventIndex}`}>
                    <ParallelGroupFeed
                      group={parallelGroup}
                      timeLabel={formatTime(parallelGroup.startedAt)}
                      formatTime={formatTime}
                      showConnectorAbove={showConnectorAbove}
                      showConnectorBelow={showConnectorBelow}
                      expanded={parallelExpanded}
                      onToggle={() =>
                        toggleDisclosureIntent("activity", parallelDisclosureId, false)
                      }
                      replay={isReplayMode}
                    />
                    {renderCommandOutputs(commandOutputsAfterEvent)}
                  </Fragment>
                );
              }

              const isExpandable = hasEventDetails(event);
              const isExpanded = isEventExpanded(event);
              const toolCallResultEvent2 = toolCallPairing.completions.get(event.id);
              const renderEvent2 = toolCallResultEvent2 ?? event;
              const eventTitle = renderEventTitle(
                renderEvent2,
                workspace?.path,
                openFileInPanel,
                agentContext,
                {
                  summaryMode: !verboseSteps,
                  approvalReceipt: approvalReceipts.receiptByEventId.get(renderEvent2.id),
                },
              );
              const eventRecapLine = getAgentLifecycleRecapLine(renderEvent2);

              return (
                <Fragment key={event.id || `event-${item.eventIndex}`}>
                  <StepFeed
                    title={
                      typeof eventTitle === "string" && !hasPlainTextTitle(renderEvent2) ? (
                        <DeferredMarkdown components={eventTitleMarkdownComponents}>
                          {normalizeTimelineTitleMarkdownForDisplay(eventTitle)}
                        </DeferredMarkdown>
                      ) : (
                        eventTitle
                      )
                    }
                    titleTooltip={typeof eventTitle === "string" ? eventTitle : undefined}
                    subtitle={eventRecapLine}
                    subtitleTooltip={eventRecapLine ?? undefined}
                    timeLabel={formatTime(event.timestamp)}
                    hideTime
                    indicator={resolveTimelineIndicator(renderEvent2, {
                      isTaskCompleted: !isTaskWorking,
                      isPast:
                        timelineIndex < timelineItems.length - 1 && !isRunningStepEvent(event),
                      isStepDone: finishedStepIds.has(getTimelineEventStepId(event) ?? ""),
                    })}
                    showConnectorAbove={showConnectorAbove}
                    showConnectorBelow={showConnectorBelow}
                    showBranchStub={shouldShowTimelineBranchStub(event)}
                    expandable={isExpandable}
                    expanded={isExpanded}
                    onToggle={isExpandable ? () => toggleEventExpanded(event.id) : undefined}
                    replay={isReplayMode}
                    details={
                      isExpanded
                        ? renderEventDetails(event, voiceEnabled, markdownComponents, {
                            workspacePath: workspace?.path,
                            onOpenViewer: openFileInPanel,
                            onOpenAgent: onOpenChildAgentSidebar ?? onSelectChildTask,
                            isLastAssistantMessage: isLastAssistantMessageEvent(
                              event,
                              lastAssistantMessage,
                            ),
                            hideVerificationSteps: true,
                            summaryMode: !verboseSteps,
                            task,
                            childTasks,
                            commandOutputSessions: commandOutputsAfterEvent ?? [],
                            renderCommandOutput: renderCommandOutputs,
                          })
                        : undefined
                    }
                  />
                  {renderCommandOutputs(
                    isExpanded &&
                      effectiveType === "tool_call" &&
                      event.payload?.tool === "run_command" &&
                      commandOutputsAfterEvent &&
                      commandOutputsAfterEvent.length > 0
                      ? []
                      : (commandOutputsAfterEvent ?? []),
                  )}
                </Fragment>
              );
            };

            const getRenderedFeedRow = (row: TaskFeedRow) => {
              // Every kind of row can hold previews or links that open in the session's folder.
              const rowSignature = `${workspace?.path ?? ""}\n${getRowRenderSignature(row)}`;
              const signature =
                row.key === searchRowKey
                  ? `${rowSignature}:search:${searchJump?.requestId}`
                  : rowSignature;
              return feedRowNodes.read(row.key, signature, () => {
                recordRendererRender("MainContent.feedRow", row.key, rendererPerfLoggingEnabled);
                return renderFeedRow(row);
              });
            };
            feedRowNodes.startScope();

            return (
              <TaskConversationRenderedRows
                searchJump={searchJump}
                searchRowKey={searchRowKey}
                onSearchJumpResult={onSearchJumpResult}
                onDismissSearchJump={onDismissSearchJump}
                taskId={task?.id}
                taskSwitchId={taskSwitchId}
                hasMoreTimelineHistory={Boolean(hasMoreTimelineHistory)}
                isLoadingTimelineHistory={Boolean(isLoadingTimelineHistory)}
                timelineHistoryError={timelineHistoryError}
                onLoadMoreTimelineHistory={onLoadMoreTimelineHistory}
                rendererPerfLoggingEnabled={Boolean(rendererPerfLoggingEnabled)}
                visibleFeedRows={visibleFeedRows}
                isChatTask={isConversationOnlySurface}
                isTaskWorking={isTaskWorking}
                task={task}
                formatTime={formatTime}
                isReplayMode={isReplayMode}
                transcriptMode={feedTranscriptMode}
                canReturnToLiveView={defaultTranscriptMode === "live"}
                onBackToLiveView={returnToDefaultTranscript}
                reasoningPanel={
                  showReasoningPanel || showNowLine ? (
                    <AgentReasoningPanel
                      state={tailLineState}
                      open={reasoningOpen}
                      onToggle={() => setReasoningOpen((open) => !open)}
                      renderAnswer={(text) => (
                        <LiveAnswer
                          message={cleanAssistantMessageForDisplay(text)}
                          markdownComponents={markdownComponents}
                          workspacePath={workspace?.path}
                          onOpenViewer={openFileInPanel}
                          taskId={task?.id}
                        />
                      )}
                    />
                  ) : null
                }
                reasoningPanelSignature={showNowLine ? `now::${nowLabel}` : reasoningPanelSignature}
                reasoningPanelRole={
                  tailLineState.isActivity || (reasoningPanelState.isReasoning && !reasoningOpen)
                    ? "line"
                    : reasoningPanelState.isReasoning
                      ? "step"
                      : "reply"
                }
                mainBodyRef={mainBodyRef}
                timelineRef={timelineRef}
                getRenderedFeedRow={getRenderedFeedRow}
                receiptEventIds={approvalReceipts.receiptByEventId}
                newActivityCount={newActivityCount}
                onNewActivityCountChange={onNewActivityCountChange}
              />
            );
          })()}
      </>
    ),
    [
      searchRowKey,
      searchJump,
      onSearchJumpResult,
      onDismissSearchJump,
      agentContext,
      activityGroupsById,
      approvalReceipts,
      questionAnswers,
      shouldRenderTimelineEventInStepFeed,
      turnChangeSets,
      undoTurn,
      childEvents,
      childTasks,
      collaborativeRun,
      commandOutputSessionsByInsertIndex,
      currentStep,
      eventTitleMarkdownComponents,
      events,
      expandedArtifactStacks,
      disclosureIntents,
      toggleDisclosureIntent,
      expandArtifactStack,
      handleCanvasClose,
      handleMessageFeedback,
      handleStepFeedback,
      hasMoreTimelineHistory,
      isLoadingTimelineHistory,
      timelineHistoryError,
      isBotConversation,
      botName,
      botMascot,
      isConversationOnlySurface,
      isTaskWorking,
      isReplayMode,
      markdownComponents,
      mainBodyRef,
      messageFeedbackMap,
      onOpenBrowserView,
      onOpenSpreadsheetArtifact,
      onOpenDocumentArtifact,
      onOpenPresentationArtifact,
      onOpenWebArtifact,
      onSelectChildTask,
      onOpenChildAgentSidebar,
      onViewTaskOutputs,
      onLoadMoreTimelineHistory,
      parallelGroupsByAnchorEventId,
      rejectMenuOpenFor,
      rejectMenuRef,
      renderCommandOutputs,
      setStepFeedbackOpen,
      setStepFeedbackText,
      openGeneratedOutput,
      openFileInPanel,
      stepFeedbackOpen,
      stepFeedbackSending,
      stepFeedbackText,
      suppressedParallelEventIds,
      task,
      task?.status,
      task?.terminalStatus,
      feedRows,
      feedRowNodes,
      transcriptMode,
      feedTranscriptMode,
      defaultTranscriptMode,
      currentActionBlockTimelineIndex,
      lastActionBlockTimelineIndex,
      showReasoningPanel,
      showNowLine,
      nowLabel,
      rowNowLabel,
      waitLabel,
      newestStepIndex,
      lastAssistantMessage,
      stepMessageEventIds,
      midTurnReplyEventIds,
      turnReplyIds,
      memoryReplyEventIds,
      returnToDefaultTranscript,
      timelineItems,
      timelineRef,
      toggleEventExpanded,
      visibleFeedRows,
      verboseSteps,
      voiceEnabled,
      wrappingUp,
      onWrapUp,
      workspace,
      workspace?.path,
    ],
  );

  return conversationFlow;
}, areTaskConversationFlowPropsEqual);

/** The chat is drawn again only when one of these changes. List every new value it shows. */
export function areTaskConversationFlowPropsEqual(
  prev: TaskConversationFlowProps,
  next: TaskConversationFlowProps,
): boolean {
  return (
    prev.searchJump === next.searchJump &&
    prev.searchEvent === next.searchEvent &&
    prev.onSearchJumpResult === next.onSearchJumpResult &&
    prev.onDismissSearchJump === next.onDismissSearchJump &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled &&
    prev.taskSwitchId === next.taskSwitchId &&
    prev.hasMoreTimelineHistory === next.hasMoreTimelineHistory &&
    prev.isLoadingTimelineHistory === next.isLoadingTimelineHistory &&
    prev.timelineHistoryError === next.timelineHistoryError &&
    prev.onLoadMoreTimelineHistory === next.onLoadMoreTimelineHistory &&
    prev.botName === next.botName &&
    prev.botIcon === next.botIcon &&
    prev.botMascotForSender === next.botMascotForSender &&
    prev.agentContext === next.agentContext &&
    prev.activityGroupsById === next.activityGroupsById &&
    prev.nowLabel === next.nowLabel &&
    prev.waitsForApproval === next.waitsForApproval &&
    prev.childEvents === next.childEvents &&
    prev.childTasks === next.childTasks &&
    prev.collaborativeRun === next.collaborativeRun &&
    prev.commandOutputSessionsByInsertIndex === next.commandOutputSessionsByInsertIndex &&
    prev.currentStep?.description === next.currentStep?.description &&
    prev.eventTitleMarkdownComponents === next.eventTitleMarkdownComponents &&
    prev.events === next.events &&
    prev.shownSkillDraftIds === next.shownSkillDraftIds &&
    prev.suggestedTasksEnabled === next.suggestedTasksEnabled &&
    prev.disclosureIntents === next.disclosureIntents &&
    prev.toggleDisclosureIntent === next.toggleDisclosureIntent &&
    prev.isChatTask === next.isChatTask &&
    prev.task?.agentConfig?.botConversation === next.task?.agentConfig?.botConversation &&
    prev.isTaskWorking === next.isTaskWorking &&
    prev.queuedFollowUpIds === next.queuedFollowUpIds &&
    prev.isReplayMode === next.isReplayMode &&
    prev.codeBlockRunTarget === next.codeBlockRunTarget &&
    prev.defaultTranscriptMode === next.defaultTranscriptMode &&
    prev.showLiveProgress === next.showLiveProgress &&
    prev.transcriptMode === next.transcriptMode &&
    prev.lastAssistantMessage?.id === next.lastAssistantMessage?.id &&
    prev.initialPromptEventId === next.initialPromptEventId &&
    prev.markdownComponents === next.markdownComponents &&
    prev.answerMarkdownComponents === next.answerMarkdownComponents &&
    prev.readAnswerSources === next.readAnswerSources &&
    prev.messageFeedbackMap === next.messageFeedbackMap &&
    prev.mainBodyRef === next.mainBodyRef &&
    prev.parallelGroupsByAnchorEventId === next.parallelGroupsByAnchorEventId &&
    prev.rejectMenuOpenFor === next.rejectMenuOpenFor &&
    prev.rejectMenuRef === next.rejectMenuRef &&
    prev.stepFeedbackOpen === next.stepFeedbackOpen &&
    prev.stepFeedbackSending === next.stepFeedbackSending &&
    prev.stepFeedbackText === next.stepFeedbackText &&
    prev.suppressedParallelEventIds === next.suppressedParallelEventIds &&
    prev.task?.id === next.task?.id &&
    prev.task?.status === next.task?.status &&
    prev.task?.terminalStatus === next.task?.terminalStatus &&
    prev.task?.outcomeReason === next.task?.outcomeReason &&
    prev.task?.prompt === next.task?.prompt &&
    prev.task?.userPrompt === next.task?.userPrompt &&
    prev.task?.rawPrompt === next.task?.rawPrompt &&
    getIntegrationMentionsSignature(prev.task?.agentConfig?.integrationMentions) ===
      getIntegrationMentionsSignature(next.task?.agentConfig?.integrationMentions) &&
    prev.timelineItems === next.timelineItems &&
    prev.timelineRef === next.timelineRef &&
    prev.verboseSteps === next.verboseSteps &&
    prev.voiceEnabled === next.voiceEnabled &&
    prev.wrappingUp === next.wrappingUp &&
    prev.onWrapUp === next.onWrapUp &&
    prev.workspace?.path === next.workspace?.path &&
    prev.toolCallPairing?.completions === next.toolCallPairing?.completions &&
    prev.toolCallPairing?.claimedResultIds === next.toolCallPairing?.claimedResultIds &&
    prev.hasEventDetails === next.hasEventDetails &&
    prev.isEventExpanded === next.isEventExpanded &&
    prev.shouldRenderTimelineEventInStepFeed === next.shouldRenderTimelineEventInStepFeed &&
    prev.formatTime === next.formatTime &&
    prev.renderCommandOutputs === next.renderCommandOutputs &&
    prev.toggleEventExpanded === next.toggleEventExpanded &&
    prev.returnToDefaultTranscript === next.returnToDefaultTranscript &&
    prev.onOpenBrowserView === next.onOpenBrowserView &&
    prev.onOpenSpreadsheetArtifact === next.onOpenSpreadsheetArtifact &&
    prev.onOpenDocumentArtifact === next.onOpenDocumentArtifact &&
    prev.onOpenPresentationArtifact === next.onOpenPresentationArtifact &&
    prev.onOpenWebArtifact === next.onOpenWebArtifact &&
    prev.onForkTaskSessionFromEvent === next.onForkTaskSessionFromEvent &&
    prev.onReplyWithQuote === next.onReplyWithQuote &&
    prev.onAskAside === next.onAskAside &&
    prev.onSelectChildTask === next.onSelectChildTask &&
    prev.onOpenChildAgentSidebar === next.onOpenChildAgentSidebar &&
    prev.onViewTaskOutputs === next.onViewTaskOutputs
  );
}

/**
 * Compact rows read searches as finished steps ("Searched for X"), in plain text so
 * glob patterns aren't taken for markdown emphasis.
 */
function getCompactSearchStepTitle(event: TaskEvent, running: boolean): string | null {
  if (getEffectiveTaskEventType(event) !== "tool_call") return null;
  const tool = event.payload?.tool;
  const input =
    event.payload?.input && typeof event.payload.input === "object" ? event.payload.input : {};
  const pattern = typeof input.pattern === "string" ? input.pattern.trim() : "";
  const query = typeof input.query === "string" ? input.query.trim() : pattern;
  if ((tool === "grep" && pattern) || (tool === "search_files" && query)) {
    return `${running ? "Searching" : "Searched"} for ${truncateLabel(tool === "grep" ? pattern : query, 64)}`;
  }
  if (tool === "glob" && pattern) {
    return `${running ? "Finding" : "Found"} files matching ${truncateLabel(pattern, 64)}`;
  }
  return null;
}
