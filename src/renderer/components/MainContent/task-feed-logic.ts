import { classifyRunOutcome } from "../../../shared/run-outcome";
import { stoppedMsBetween, type RunStop } from "../../utils/run-stops";
import { transformOutsideFencedCode } from "../../../shared/markdown-fences";
import type { RefObject, MutableRefObject } from "react";
import type { TaskEvent, Task, CustomSkill, CanvasSession } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { getCompletionSummaryText } from "./task-event-presentation";
import { sanitizeToolCallTextFromAssistant } from "../../../shared/tool-call-text-sanitizer";
import {
  resolveTaskOutputSummaryFromCompletionEvent,
  hasTaskOutputs,
} from "../../utils/task-outputs";
import {
  collectFoldedTurnPictures,
  collectMarkdownEmbeddedImageNames,
  estimateGeneratedImageStackHeight,
  isReadableAssistantMessage,
  type GeneratedImageCard,
} from "./artifact-logic";
import type { ShownConnectorScreen } from "./connector-screens";
import type { StepRun } from "./step-run-fold";
import type { TurnOutputFile } from "./turn-outputs";
import type { BaseTimelineItem, CommandOutputSession } from "../../utils/task-event-derived";
import type { AgentLifecycleRow } from "../../utils/agent-lifecycle-rows";

export const VIRTUALIZED_FEED_ROW_THRESHOLD = 18;

export type CanvasTimelineItem = {
  kind: "canvas";
  session: CanvasSession;
  timestamp: number;
  forceSnapshot: boolean;
};

export type TaskTimelineItem =
  | BaseTimelineItem
  | CanvasTimelineItem
  | { kind: "dispatched-agents"; timestamp: number }
  | { kind: "agent-lifecycle"; timestamp: number; row: AgentLifecycleRow }
  | {
      kind: "cli-agent-frame";
      timestamp: number;
      childTask: Task;
      childTaskEvents: TaskEvent[];
    };

/** Delivery rows also represent legacy events whose source index was not recorded. */
type TaskFeedTimelineItem =
  | TaskTimelineItem
  | (Omit<Extract<TaskTimelineItem, { kind: "event" }>, "eventIndex"> & {
      eventIndex?: number;
    });

export type TaskFeedRow =
  | {
      kind: "history-control";
      key: string;
      estimatedHeight: number;
      hasMoreHistory: boolean;
      isLoading: boolean;
      error: string | null;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** Commands with no step of their own to hang on. */
      kind: "command-outputs";
      key: string;
      estimatedHeight: number;
      sessions: CommandOutputSession[];
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      kind: "image-stack";
      key: string;
      estimatedHeight: number;
      images: GeneratedImageCard[];
      /** Only the newest show, with a tile that opens the rest: the work of a finished turn. */
      folded?: boolean;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** An interactive screen a connector showed for a tool call. */
      kind: "connector-screen";
      key: string;
      estimatedHeight: number;
      screen: ShownConnectorScreen;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** A session started from this conversation (start_session). */
      kind: "child-session";
      key: string;
      estimatedHeight: number;
      sessionTaskId: string;
      title: string;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** The one "Created N files" line at the end of a finished turn. */
      kind: "turn-outputs";
      key: string;
      estimatedHeight: number;
      files: TurnOutputFile[];
      commandCount: number;
      /** The turn's key in the change record, for Undo. */
      changeKey: string;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** The "N suggested tasks" card at the end of a finished turn (propose_task). */
      kind: "suggested-tasks";
      key: string;
      estimatedHeight: number;
      proposalIds: string[];
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** The "Save this as a skill?" card under the turn a skill draft was written from. */
      kind: "skill-draft";
      key: string;
      estimatedHeight: number;
      draftId: string;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      kind: "timeline";
      key: string;
      estimatedHeight: number;
      timelineIndex: number;
      item: TaskFeedTimelineItem;
      revision: string;
      visiblePerfEventId: string | null;
      /** The commands that ran after this event have a row of their own below it. */
      commandsListedBelow?: boolean;
      /** The person opened the run of steps this row is part of. */
      inOpenStepRun?: boolean;
    }
  | {
      /** The steps between two messages as one line; when open, their rows follow it. */
      kind: "step-run";
      key: string;
      run: StepRun;
      estimatedHeight: number;
      revision: string;
      visiblePerfEventId: null;
    }
  | {
      /** "Working for …" / "Worked for …" disclosure at the top of one conversation turn. */
      kind: "turn-header";
      key: string;
      turn: TaskTurnSummary;
      estimatedHeight: number;
      revision: string;
      visiblePerfEventId: null;
    };

export interface TaskTurnSummary {
  /** "turn:initial" for the task prompt's turn, otherwise "turn:<user message event id>". */
  id: string;
  status: "working" | "worked";
  startedAt: number;
  /** When the turn's final answer started, or its last activity; null while it runs. */
  endedAt: number | null;
  expanded: boolean;
  /** Only a finished turn with both work and a final answer can fold its work away. */
  collapsible: boolean;
  /** What the turn did, for the header's receipt; absent when its start is not loaded. */
  stats?: TurnWorkStats;
}

/** One turn's work in counts: what ran, what failed, and what the person decided. */
export interface TurnWorkStats {
  actions: number;
  failed: number;
  approved: number;
  declined: number;
}

/** Approvals granted without a person deciding: rules, the safety reviewer, restart grants. */
const AUTOMATIC_APPROVAL_REASONS = new Set([
  "auto_review",
  "session_auto_approve",
  "durable_restart_allow_once",
]);

const USER_DECLINE_REASONS = new Set([
  "assistant_input_denied",
  "assistant_input_dismissed",
  "review_denied_after_restart",
]);

/**
 * Counts each turn's work by turn id ("turn:initial", "turn:<user message id>"), the same ids
 * `applyTurnDisclosures` gives its headers. Only approvals a person answered count as approved
 * or declined; automatic grants and lapsed cards do not. When older history is not loaded the
 * first turn's start is missing, so it gets no counts rather than partial ones.
 */
export function collectTurnWorkStats(
  events: readonly TaskEvent[],
  options: {
    historyComplete: boolean;
    /**
     * User messages the feed shows. Only these open a turn there: the task prompt is hidden
     * and belongs to "turn:initial", so it must not open one here either.
     */
    turnStartIds?: ReadonlySet<string>;
  },
): Map<string, TurnWorkStats> {
  const statsByTurn = new Map<string, TurnWorkStats>();
  let turnId: string | null = options.historyComplete ? INITIAL_TURN_ID : null;
  let current: TurnWorkStats | null = null;
  const ensure = (): TurnWorkStats | null => {
    if (!turnId) return null;
    if (!current) {
      current = { actions: 0, failed: 0, approved: 0, declined: 0 };
      statsByTurn.set(turnId, current);
    }
    return current;
  };
  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    // Errors keep the timeline type even when projected, so a failed tool reads as its legacy type.
    const type =
      effectiveType === "timeline_error"
        ? String(event.legacyType ?? (event.payload as { legacyType?: unknown })?.legacyType ?? "")
        : effectiveType;
    if (type === "user_message") {
      if (options.turnStartIds && !(event.id && options.turnStartIds.has(event.id))) continue;
      turnId = event.id ? `turn:${event.id}` : null;
      current = null;
      continue;
    }
    const payload =
      event.payload && typeof event.payload === "object"
        ? (event.payload as Record<string, unknown>)
        : {};
    if (type === "tool_call") {
      const stats = ensure();
      if (stats) stats.actions += 1;
    } else if (type === "tool_error") {
      const stats = ensure();
      if (stats) stats.failed += 1;
    } else if (type === "approval_granted") {
      if (payload.autoResolved === true) continue;
      if (AUTOMATIC_APPROVAL_REASONS.has(String(payload.reason))) continue;
      const stats = ensure();
      if (stats) stats.approved += 1;
    } else if (type === "approval_denied") {
      // A refused Allow may use the same reason or action as a user's denial.
      const userDeclined = payload.userDeclined ?? USER_DECLINE_REASONS.has(String(payload.reason));
      if (userDeclined !== true) continue;
      const stats = ensure();
      if (stats) stats.declined += 1;
    }
  }
  return statsByTurn;
}

/** "8 actions", "1 failed", "1 approved", "1 declined": only the counts that are not zero. */
export function formatTurnWorkStats(stats: TurnWorkStats | undefined): string[] {
  if (!stats) return [];
  const parts: string[] = [];
  if (stats.actions > 0)
    parts.push(`${stats.actions} ${stats.actions === 1 ? "action" : "actions"}`);
  if (stats.failed > 0) parts.push(`${stats.failed} failed`);
  if (stats.approved > 0) parts.push(`${stats.approved} approved`);
  if (stats.declined > 0) parts.push(`${stats.declined} declined`);
  return parts;
}

export const INITIAL_TURN_ID = "turn:initial";

export type SkillModalLaunchMode = "skill_menu" | "slash";

export type SelectedSkillModalState = {
  skill: CustomSkill;
  launchMode: SkillModalLaunchMode;
  commandName?: string;
};

export type TranscriptMode = "live" | "inspect" | "delivery";

export function getTaskFeedRowEventType(row: TaskFeedRow): string | null {
  if (row.kind !== "timeline" || row.item.kind !== "event") return null;
  return getEffectiveTaskEventType(row.item.event as TaskEvent);
}

export function getTaskFeedRowEvent(row: TaskFeedRow): TaskEvent | null {
  if (row.kind !== "timeline" || row.item.kind !== "event") return null;
  return row.item.event as TaskEvent;
}

/**
 * Conversation messages are never part of the live activity cap. Action rows
 * may be compacted or paged, but the user's prompts and the assistant's
 * responses remain in the transcript in every presentation mode.
 */
export function isConversationMessageRow(row: TaskFeedRow): boolean {
  const event = getTaskFeedRowEvent(row);
  if (!event) return false;
  const effectiveType = getEffectiveTaskEventType(event);
  return (
    effectiveType === "user_message" ||
    effectiveType === "assistant_message" ||
    getCompletionSummaryText(event).length > 0
  );
}

export function getTaskFeedRowVisiblePerfEventId(row: TaskFeedRow): string | null {
  return row.visiblePerfEventId ?? null;
}

export const LIVE_TRANSCRIPT_TRANSIENT_RAW_EVENT_TYPES = new Set([
  "llm_output_budget",
  "llm_output_budget_escalation",
  "llm_streaming",
]);

export function getDefaultTranscriptMode(args: {
  isTaskWorking: boolean;
  isReplayMode: boolean;
  verboseSteps: boolean;
  isChatTask: boolean;
  taskStatus?: Task["status"] | null;
}): TranscriptMode {
  if (args.isReplayMode || args.verboseSteps || args.isChatTask) {
    return "inspect";
  }
  if (args.isTaskWorking) {
    return "live";
  }
  if (args.taskStatus === "completed") {
    return "delivery";
  }
  return "inspect";
}

/**
 * The line with what the agent does right now. Verbose shows every step as well, but the reader
 * still follows the work; in a replay, a search result or older messages they don't.
 */
export function shouldShowLiveProgress(args: {
  isTaskWorking: boolean;
  isReplayMode: boolean;
  isChatTask: boolean;
  verboseSteps: boolean;
  transcriptMode: TranscriptMode;
  followsLatest: boolean;
}): boolean {
  if (!args.isTaskWorking || args.isReplayMode || args.isChatTask) return false;
  return args.transcriptMode === "live" || (args.verboseSteps && args.followsLatest);
}

export function shouldShowBootstrapProgressRow(args: {
  isTaskWorking: boolean;
  visibleRenderableFeedRowsLength: number;
  isChatTask: boolean;
}): boolean {
  return args.isTaskWorking && args.visibleRenderableFeedRowsLength === 0 && !args.isChatTask;
}

export function getBootstrapProgressTitle(task: Task | null | undefined): string {
  switch (task?.status) {
    case "planning":
      return "Planning the approach";
    case "executing":
      return "Thinking";
    case "interrupted":
      return "Turn interrupted";
    default:
      return "Thinking";
  }
}

export function isUserFacingProgressMessage(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  if (/^thinking(?:\.\.\.)?$/i.test(trimmed)) return false;
  if (/^executing$/i.test(trimmed)) return false;
  if (/^progress_update$/i.test(trimmed)) return false;
  return true;
}

/**
 * The model's reasoning or answer while it streams. Progress lines, step names and finished
 * replies are not repeated here: the status strip, the live plan and the transcript show them.
 */
export interface AgentReasoningPanelState {
  activeStreamText: string;
  isStreaming: boolean;
  /** The text only says what is going on ("Thinking for 20 s"); it is not the model's own. */
  isActivity?: boolean;
  /** The text is the model's reasoning. Otherwise it is the answer it is writing. */
  isReasoning?: boolean;
}

export function cleanAgentReasoningText(text: string): string {
  const sanitized = sanitizeToolCallTextFromAssistant(String(text || "")).text;
  return transformOutsideFencedCode(sanitized, (prose) =>
    prose.replace(/\[\[speak\]\]([\s\S]*?)\[\[\/speak\]\]/gi, "$1").replace(/\n{3,}/g, "\n\n"),
  ).trim();
}

export function isAgentReasoningStreamingEvent(event: TaskEvent): boolean {
  if (event.type === "llm_streaming") return true;
  const payload =
    event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? (event.payload as Record<string, unknown>)
      : null;
  return event.type === "timeline_step_updated" && payload?.legacyType === "llm_streaming";
}

export function deriveAgentReasoningPanelState(args: {
  events: TaskEvent[];
  taskId?: string | null;
  isTaskWorking: boolean;
}): AgentReasoningPanelState {
  if (!args.taskId || !args.isTaskWorking) {
    return { activeStreamText: "", isStreaming: false };
  }

  let activeStreamText = "";
  let isStreaming = false;
  let isActivity = false;
  let isReasoning = false;
  for (let index = args.events.length - 1; index >= 0; index -= 1) {
    const event = args.events[index];
    if (event.taskId !== args.taskId) continue;
    const effectiveType = getEffectiveTaskEventType(event);
    if (
      effectiveType === "log" ||
      effectiveType === "llm_usage" ||
      effectiveType === "command_output"
    ) {
      continue;
    }
    if (isAgentReasoningStreamingEvent(event)) {
      // Sorted by time, a tool call of the same millisecond can come first. It ended this line.
      const previous = args.events[index - 1];
      if (
        previous?.taskId === event.taskId &&
        previous.timestamp === event.timestamp &&
        getEffectiveTaskEventType(previous) === "tool_call"
      ) {
        break;
      }
      const rawText =
        typeof event.payload?.text === "string"
          ? event.payload.text
          : typeof event.payload?.message === "string"
            ? event.payload.message
            : "";
      const cleaned = cleanAgentReasoningText(rawText);
      if (cleaned && !/^thinking(?:\.\.\.)?$/i.test(cleaned)) {
        activeStreamText = cleaned;
        isStreaming = event.payload?.streaming === true;
        isActivity = event.payload?.activity === true;
        isReasoning = event.payload?.reasoning === true;
      }
    }
    break;
  }

  return {
    activeStreamText,
    isStreaming,
    ...(isActivity ? { isActivity } : {}),
    ...(isReasoning ? { isReasoning } : {}),
  };
}

export function hasAgentReasoningPanelContent(state: AgentReasoningPanelState): boolean {
  return state.isStreaming && state.activeStreamText.trim().length > 0;
}

export function isTransientLiveTranscriptRow(row: TaskFeedRow): boolean {
  const event = getTaskFeedRowEvent(row);
  if (!event) return false;
  if (LIVE_TRANSCRIPT_TRANSIENT_RAW_EVENT_TYPES.has(event.type)) return true;

  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "executing" || effectiveType === "llm_streaming") {
    return true;
  }
  if (effectiveType !== "progress_update") return false;

  const payloadMessage = typeof event.payload?.message === "string" ? event.payload.message : "";
  return !isUserFacingProgressMessage(payloadMessage);
}

export function getTaskFeedRowEvents(row: TaskFeedRow): Array<{
  event: TaskEvent;
  eventIndex?: number;
  eventOrder: number;
}> {
  if (row.kind !== "timeline") return [];
  const item = row.item;
  if (item.kind === "event") {
    return [{ event: item.event, eventIndex: item.eventIndex, eventOrder: 0 }];
  }
  if (item.kind !== "action_block" || !Array.isArray(item.events)) return [];
  return item.events.map((event, eventOrder) => ({
    event,
    eventIndex: Array.isArray(item.eventIndices) ? item.eventIndices[eventOrder] : undefined,
    eventOrder,
  }));
}

export function collectTaskFeedRowEventStream(feedRows: TaskFeedRow[]): TaskEvent[] {
  return feedRows.flatMap((row) => getTaskFeedRowEvents(row).map((entry) => entry.event));
}

export function isDeliveryCompletionEvent(event: TaskEvent, eventStream: TaskEvent[]): boolean {
  if (getEffectiveTaskEventType(event) !== "task_completed") return false;
  const outputSummary = resolveTaskOutputSummaryFromCompletionEvent(event, eventStream);
  if (hasTaskOutputs(outputSummary)) return true;
  if (getCompletionSummaryText(event).length > 0) return true;
  return !classifyRunOutcome({ ...event.payload, status: "completed" }).successful;
}

export function isDeliveryCriticalEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  return (
    effectiveType === "error" ||
    effectiveType === "step_failed" ||
    effectiveType === "verification_failed" ||
    effectiveType === "verification_pending_user_action" ||
    event.type === "timeline_error"
  );
}

export function isDeliveryEvent(event: TaskEvent, eventStream: TaskEvent[]): boolean {
  return isDeliveryCompletionEvent(event, eventStream) || isDeliveryCriticalEvent(event);
}

function normalizeDeliveryMessageText(value: string): string {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detects a completion summary that is only a clipped prefix of the final
 * assistant message. Older executors persisted a 4,000-character summary even
 * though the full assistant event was already stored, so delivery mode must
 * prefer that complete event when rendering historical tasks.
 */
export function isCompletionSummaryCoveredByAssistantEvent(
  completionEvent: TaskEvent,
  assistantEvent: TaskEvent,
): boolean {
  if (getEffectiveTaskEventType(completionEvent) !== "task_completed") return false;
  if (getEffectiveTaskEventType(assistantEvent) !== "assistant_message") return false;
  if (assistantEvent.payload?.internal === true) return false;
  if (
    completionEvent.taskId &&
    assistantEvent.taskId &&
    completionEvent.taskId !== assistantEvent.taskId
  ) {
    return false;
  }
  if (
    Number.isFinite(completionEvent.timestamp) &&
    Number.isFinite(assistantEvent.timestamp) &&
    assistantEvent.timestamp > completionEvent.timestamp
  ) {
    return false;
  }
  const result = classifyRunOutcome({ ...completionEvent.payload, status: "completed" });
  if (
    (!result.successful && result.kind !== "legacy") ||
    (Array.isArray(completionEvent.payload?.pendingChecklist) &&
      completionEvent.payload.pendingChecklist.length > 0)
  ) {
    return false;
  }

  const rawSummary =
    typeof completionEvent.payload?.resultSummary === "string"
      ? completionEvent.payload.resultSummary.trim()
      : "";
  const formattedSummary = getCompletionSummaryText(completionEvent);
  const normalizedSummary = normalizeDeliveryMessageText(rawSummary);
  const normalizedFormattedSummary = normalizeDeliveryMessageText(formattedSummary);
  const assistantText =
    typeof assistantEvent.payload?.message === "string" ? assistantEvent.payload.message : "";
  const normalizedAssistant = normalizeDeliveryMessageText(assistantText);
  if (
    !normalizedSummary ||
    !normalizedAssistant ||
    normalizedFormattedSummary !== normalizedSummary
  ) {
    return false;
  }

  const clippedPrefix = normalizedSummary.replace(/(?:\.{3}|…)$/, "");
  const normalizedPrefix = clippedPrefix.trim();
  if (!normalizedPrefix || normalizedPrefix === normalizedSummary) return false;

  // Require a meaningful prefix and a clear continuation. This avoids treating
  // a short, intentionally worded ellipsis as a clipped persisted result.
  return (
    normalizedPrefix.length >= 256 &&
    normalizedAssistant.length > normalizedPrefix.length + 16 &&
    normalizedAssistant.startsWith(normalizedPrefix)
  );
}

export function findLastPublicAssistantMessage(
  events: readonly TaskEvent[],
  before = events.length,
): TaskEvent | null {
  for (let i = before - 1; i >= 0; i--) {
    const event = events[i];
    if (
      getEffectiveTaskEventType(event) === "assistant_message" &&
      event.payload?.internal !== true
    )
      return event;
  }
  return null;
}

/** Search only the tail of the transcript, keeping a full reply over a clipped summary. */
export function findLastAssistantResponse(events: readonly TaskEvent[]): TaskEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    const type = getEffectiveTaskEventType(event);
    // The app's own message with a new video carries no reply, so it has no buttons to show.
    if (event.payload?.generatedBy === "media_preview") continue;
    if (type === "assistant_message") return event;
    if (type !== "task_completed" || !getCompletionSummaryText(event)) continue;
    const prior = findLastPublicAssistantMessage(events, i);
    return prior && isCompletionSummaryCoveredByAssistantEvent(event, prior) ? prior : event;
  }
  return null;
}

export function createDeliveryEventRow(
  row: TaskFeedRow,
  event: TaskEvent,
  eventIndex: number | undefined,
  eventOrder: number,
): TaskFeedRow {
  if (row.kind === "timeline" && row.item.kind === "event") return row;
  return {
    kind: "timeline",
    key: `delivery-event:${event.id || row.key}:${eventIndex ?? eventOrder}`,
    estimatedHeight: estimateTaskFeedRowHeight({ kind: "event", event }),
    timelineIndex: row.kind === "timeline" ? row.timelineIndex : eventOrder,
    item: {
      kind: "event",
      event,
      eventIndex,
      timestamp: event.timestamp,
    },
    revision: `${row.revision}:${event.id}:${eventIndex ?? eventOrder}`,
    visiblePerfEventId: event.id ?? row.visiblePerfEventId,
  };
}

export function isUserFacingLiveStatusRow(row: TaskFeedRow): boolean {
  const event = getTaskFeedRowEvent(row);
  if (!event || isTransientLiveTranscriptRow(row)) return false;

  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "step_started") return true;
  if (effectiveType !== "progress_update") return false;

  const payloadMessage = typeof event.payload?.message === "string" ? event.payload.message : "";
  return isUserFacingProgressMessage(payloadMessage);
}

export function selectVisibleTaskFeedRows(
  feedRows: TaskFeedRow[],
  transcriptMode: TranscriptMode,
): { visibleFeedRows: TaskFeedRow[]; hiddenLiveFeedRowCount: number } {
  const getHiddenContentRowCount = (visibleRows: TaskFeedRow[]) => {
    const isHiddenStepRow = (row: TaskFeedRow) =>
      row.kind !== "history-control" &&
      row.kind !== "turn-header" &&
      !isConversationMessageRow(row);
    const totalContentRows = feedRows.filter(isHiddenStepRow).length;
    const visibleContentRows = visibleRows.filter(isHiddenStepRow).length;
    return Math.max(0, totalContentRows - visibleContentRows);
  };
  if (transcriptMode === "delivery") {
    const eventStream = collectTaskFeedRowEventStream(feedRows);
    const candidates: Array<{ order: number; row: TaskFeedRow }> = [];
    let finalAssistant: { order: number; row: TaskFeedRow } | null = null;
    const pushCandidate = (order: number, row: TaskFeedRow) => {
      candidates.push({ order, row });
    };

    for (const [rowIndex, row] of feedRows.entries()) {
      if (row.kind === "history-control" || row.kind === "turn-header") continue;
      if (
        row.kind === "image-stack" ||
        (row.kind === "connector-screen" && !row.screen.superseded) ||
        row.kind === "child-session" ||
        row.kind === "turn-outputs" ||
        row.kind === "suggested-tasks" ||
        row.kind === "skill-draft"
      ) {
        pushCandidate(rowIndex, row);
        continue;
      }
      // Collapsed like a finished turn: activity blocks stay behind the "Worked for" header,
      // and only the critical events inside them (errors, needed actions) surface. Outputs
      // are already listed by the turn's file line under the answer.
      const isActivityBlock = row.kind === "timeline" && row.item.kind === "action_block";
      const rowEvents = getTaskFeedRowEvents(row);
      for (const { event, eventIndex, eventOrder } of rowEvents) {
        const order = rowIndex + eventOrder / 1000;
        const effectiveType = getEffectiveTaskEventType(event);
        if (
          !isActivityBlock &&
          (effectiveType === "user_message" || effectiveType === "assistant_message")
        ) {
          const messageRow = createDeliveryEventRow(row, event, eventIndex, eventOrder);
          pushCandidate(order, messageRow);
          if (effectiveType === "assistant_message" && event.payload?.internal !== true) {
            finalAssistant = { order, row: messageRow };
          }
          continue;
        }
        const surfaces = isActivityBlock
          ? isDeliveryCriticalEvent(event)
          : isDeliveryEvent(event, eventStream);
        if (surfaces) {
          pushCandidate(order, createDeliveryEventRow(row, event, eventIndex, eventOrder));
        }
      }
    }

    const finalAssistantEvent = finalAssistant ? getTaskFeedRowEvent(finalAssistant.row) : null;
    const seenKeys = new Set<string>();
    const sortedCandidates = candidates.sort((a, b) => a.order - b.order);
    // Each user message opens a turn; only the turn's last assistant message is its answer.
    // Earlier ones are progress commentary and stay behind the "Worked for" header.
    const commentaryCandidates = new Set<(typeof candidates)[number]>();
    let turnAnswer: (typeof candidates)[number] | null = null;
    for (const candidate of sortedCandidates) {
      const type = getTaskFeedRowEventType(candidate.row);
      if (type === "user_message") {
        turnAnswer = null;
      } else if (type === "assistant_message") {
        if (getTaskFeedRowEvent(candidate.row)?.payload?.internal === true) {
          commentaryCandidates.add(candidate);
          continue;
        }
        if (turnAnswer) commentaryCandidates.add(turnAnswer);
        turnAnswer = candidate;
      }
    }
    const visibleFeedRows = sortedCandidates
      .filter((candidate) => !commentaryCandidates.has(candidate))
      .map((candidate) => candidate.row)
      .filter((row) => {
        const event = getTaskFeedRowEvent(row);
        if (
          event &&
          finalAssistantEvent &&
          isCompletionSummaryCoveredByAssistantEvent(event, finalAssistantEvent)
        ) {
          return false;
        }
        if (seenKeys.has(row.key)) return false;
        seenKeys.add(row.key);
        return true;
      });

    return {
      visibleFeedRows,
      hiddenLiveFeedRowCount: getHiddenContentRowCount(visibleFeedRows),
    };
  }

  if (transcriptMode !== "live") {
    return {
      visibleFeedRows: feedRows.filter((row) => row.kind !== "history-control"),
      hiddenLiveFeedRowCount: 0,
    };
  }
  // Whether a row shows depends on the row alone, not on how many others there are: rows that
  // left once the transcript grew pulled everything below them up while the task ran.
  const latestStatusIndex = feedRows.map(isUserFacingLiveStatusRow).lastIndexOf(true);
  const visibleFeedRows = feedRows.filter((row, index) => {
    if (row.kind === "history-control") return false;
    if (isTransientLiveTranscriptRow(row)) return false;
    // Of the status lines, only the newest one still says something about now.
    return getTaskFeedRowEventType(row) !== "progress_update" || index === latestStatusIndex;
  });
  return {
    visibleFeedRows,
    hiddenLiveFeedRowCount: getHiddenContentRowCount(visibleFeedRows),
  };
}

export function hasInactiveStringSetEntries(
  selectedIds: ReadonlySet<string>,
  activeIds: ReadonlySet<string>,
): boolean {
  for (const id of selectedIds) {
    if (!activeIds.has(id)) return true;
  }
  return false;
}

export function pruneStringSetToActiveIds(
  selectedIds: ReadonlySet<string>,
  activeIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (activeIds.has(id)) next.add(id);
  }
  return next;
}

export function getCommandOutputSessionsRevision(
  sessions: CommandOutputSession[] | undefined,
): string {
  if (!sessions || sessions.length === 0) return "none";
  return sessions
    .map(
      (session) =>
        `${session.id}:${session.isRunning ? 1 : 0}:${session.stopped ? 1 : 0}:${session.exitCode ?? "null"}:${session.output.length}`,
    )
    .join("|");
}

export function collectInlineRunCommandSessionIds(args: {
  events: TaskEvent[];
  eventIndices: number[];
  commandOutputSessionsByInsertIndex: Map<number, CommandOutputSession[]>;
  isEventExpanded: (event: TaskEvent) => boolean;
}): Set<string> {
  const inlineRunCommandSessionIds = new Set<string>();
  for (let idx = 0; idx < args.events.length; idx++) {
    const event = args.events[idx];
    const eventIndex = args.eventIndices[idx];
    if (
      getEffectiveTaskEventType(event) === "tool_call" &&
      event.payload?.tool === "run_command" &&
      args.isEventExpanded(event)
    ) {
      for (const session of args.commandOutputSessionsByInsertIndex.get(eventIndex) ?? []) {
        inlineRunCommandSessionIds.add(session.id);
      }
    }
  }
  return inlineRunCommandSessionIds;
}

function getEvidenceSourceSet(event: TaskEvent): Set<string> {
  const refs = Array.isArray(event.payload?.evidenceRefs) ? event.payload.evidenceRefs : [];
  const sources = new Set<string>();
  for (const ref of refs) {
    if (!ref || typeof ref !== "object") continue;
    const source = (ref as { sourceUrlOrPath?: unknown }).sourceUrlOrPath;
    if (typeof source === "string" && source.trim().length > 0) {
      sources.add(source.trim());
    }
  }
  return sources;
}

/** Index the feed only when it actually contains evidence with sources. */
export function buildTimelineEvidenceCoverage(events: TaskEvent[]) {
  type Entry = { index: number; sources: Set<string> };
  const firstIndex = new Map<string | TaskEvent, number>();
  const bySource = new Map<string, Entry[]>();
  let indexed = false;

  function indexEvidence() {
    events.forEach((event, index) => {
      // Normalized copies use the first matching ID. Anonymous rows use identity.
      const key = event.id.trim() ? event.id : event;
      if (!firstIndex.has(key)) firstIndex.set(key, index);
      if (event.type !== "timeline_evidence_attached") return;
      const entry = { index, sources: getEvidenceSourceSet(event) };
      for (const source of entry.sources) {
        const entries = bySource.get(source);
        if (entries) entries.push(entry);
        else bySource.set(source, [entry]);
      }
    });
    indexed = true;
  }

  return (event: TaskEvent): boolean => {
    if (event.type !== "timeline_evidence_attached") return false;
    const sources = getEvidenceSourceSet(event);
    if (!sources.size) return false;
    if (!indexed) indexEvidence();
    const boundary = firstIndex.get(event.id.trim() ? event.id : event) ?? events.length;
    // A single earlier event must cover every source. Start with the rarest
    // source so a frequently repeated citation doesn't force a full scan.
    let candidates: Entry[] | undefined;
    for (const source of sources) {
      const entries = bySource.get(source);
      if (!entries || entries[0].index >= boundary) return false;
      if (!candidates || entries.length < candidates.length) candidates = entries;
    }
    for (const previous of candidates ?? []) {
      if (previous.index >= boundary) break;
      if (
        previous.sources.size >= sources.size &&
        [...sources].every((source) => previous.sources.has(source))
      )
        return true;
    }
    return false;
  };
}

/**
 * Joins activity blocks that ended up next to each other — typically split by an event the
 * compact feed hides, such as a file event already listed on its tool call — so one stretch
 * of work reads as one summary row. The merged row keeps the first block's key and id (its
 * open/closed state) and the last block's timeline index (which marks the live block).
 */
export function mergeAdjacentActivityBlockRows(feedRows: TaskFeedRow[]): TaskFeedRow[] {
  const merged: TaskFeedRow[] = [];
  for (let i = 0; i < feedRows.length; i++) {
    const row = feedRows[i];
    const next = feedRows[i + 1];
    if (
      row.kind !== "timeline" ||
      row.item.kind !== "action_block" ||
      next?.kind !== "timeline" ||
      next.item.kind !== "action_block"
    ) {
      merged.push(row);
      continue;
    }

    // Copy once per run so appending a block never recopies the accumulated events.
    const block = {
      ...row,
      item: { ...row.item, events: [...row.item.events], eventIndices: [...row.item.eventIndices] },
    };
    while (i + 1 < feedRows.length) {
      const part = feedRows[i + 1];
      if (part.kind !== "timeline" || part.item.kind !== "action_block") break;
      for (const event of part.item.events) block.item.events.push(event);
      for (const index of part.item.eventIndices) block.item.eventIndices.push(index);
      block.estimatedHeight = Math.max(block.estimatedHeight, part.estimatedHeight);
      block.timelineIndex = part.timelineIndex;
      block.revision += `+${part.revision}`;
      block.visiblePerfEventId = part.visiblePerfEventId ?? block.visiblePerfEventId;
      i++;
    }
    merged.push(block);
  }
  return merged;
}

/** A row about a file the agent wrote. It sits between two blocks of the same work. */
function isWrittenFileRow(row: TaskFeedRow): boolean {
  if (row.kind !== "timeline" || row.item.kind !== "event") return false;
  const type = getEffectiveTaskEventType(row.item.event as TaskEvent);
  return type === "file_created" || type === "file_modified" || type === "artifact_created";
}

/**
 * A block's line sums up all the work between two messages. A file row between two blocks made
 * the transcript say "Created 1 file, Explored 3 files" twice, so finished work joins into the
 * first block and the file rows follow it. The turn still running keeps its order.
 */
export function joinActivityAroundFileRows(
  feedRows: TaskFeedRow[],
  options: { isTaskWorking: boolean },
): TaskFeedRow[] {
  const liveFrom = options.isTaskWorking
    ? feedRows.map(getTaskFeedRowEventType).lastIndexOf("user_message")
    : feedRows.length;
  const joined: TaskFeedRow[] = [];
  let blockAt = -1;
  let filesSinceBlock = 0;
  feedRows.forEach((row, index) => {
    if (row.kind === "timeline" && row.item.kind === "action_block") {
      const block = joined[blockAt];
      if (
        index < liveFrom &&
        filesSinceBlock > 0 &&
        block?.kind === "timeline" &&
        block.item.kind === "action_block"
      ) {
        joined[blockAt] = {
          ...block,
          item: {
            ...block.item,
            events: [...block.item.events, ...row.item.events],
            eventIndices: [...block.item.eventIndices, ...row.item.eventIndices],
          },
          estimatedHeight: Math.max(block.estimatedHeight, row.estimatedHeight),
          revision: `${block.revision}+${row.revision}`,
          visiblePerfEventId: row.visiblePerfEventId ?? block.visiblePerfEventId,
        };
        return;
      }
      blockAt = joined.length;
      filesSinceBlock = 0;
    } else if (blockAt >= 0 && isWrittenFileRow(row)) {
      filesSinceBlock += 1;
    } else {
      blockAt = -1;
    }
    joined.push(row);
  });
  return joined;
}

/** Every reply's event id, with the ids of all replies in the same turn. */
export function collectTurnReplyIds(events: readonly TaskEvent[]): Map<string, readonly string[]> {
  const turns = new Map<string, readonly string[]>();
  let turn: string[] = [];
  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") turn = [];
    if ((type !== "assistant_message" && type !== "task_completed") || !event.id) continue;
    turn.push(event.id);
    turns.set(event.id, turn);
  }
  return turns;
}

/**
 * Plan-step start/finish markers ("Step complete: …"). Compact activity rows leave them out
 * when the block has real actions to show; the plan's progress lives in the Progress panel.
 * Failures are kept, since they explain what went wrong.
 */
export function isPlanStepLifecycleEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  return effectiveType === "step_started" || effectiveType === "step_completed";
}

const QUIET_LIFECYCLE_EVENT_TYPES = new Set([
  "task_created",
  "plan_created",
  "step_started",
  "step_completed",
]);

/**
 * A compact activity row with no tool activity and only lifecycle markers (task created, plan
 * made, steps started/finished) would read as an empty "Worked" line, so it is left out.
 */
export function isQuietActivityBlock(events: TaskEvent[], toolCallCount: number): boolean {
  if (toolCallCount > 0 || events.length === 0) return false;
  return events.every(
    (event) =>
      QUIET_LIFECYCLE_EVENT_TYPES.has(getEffectiveTaskEventType(event)) ||
      event.type === "timeline_group_started" ||
      event.type === "timeline_group_finished",
  );
}

/**
 * Per-turn "Worked for" headers drive the compact (Verbose off) transcript. Verbose, replay and
 * conversation-only surfaces keep their own transcript structure.
 */
export function shouldUseTurnDisclosures(args: {
  verboseSteps: boolean;
  isReplayMode: boolean;
  isConversationOnlySurface: boolean;
}): boolean {
  return !args.verboseSteps && !args.isReplayMode && !args.isConversationOnlySurface;
}

function getTaskFeedRowTimestamp(row: TaskFeedRow): number | null {
  if (row.kind !== "timeline") return null;
  if (row.item.kind === "event") {
    const timestamp = (row.item.event as TaskEvent).timestamp;
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (row.item.kind === "action_block" && Array.isArray(row.item.events)) {
    const timestamp = (row.item.events[row.item.events.length - 1] as TaskEvent | undefined)
      ?.timestamp;
    return typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : null;
  }
  return null;
}

const TURN_RUN_END_EVENT_TYPES = new Set([
  "task_cancelled",
  "task_failed",
  "task_interrupted",
  "follow_up_failed",
]);

function isRunEndEvent(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  if (TURN_RUN_END_EVENT_TYPES.has(type)) return true;
  const legacyType = event.payload?.legacyType;
  return type === "timeline_error" && typeof legacyType === "string"
    ? TURN_RUN_END_EVENT_TYPES.has(legacyType)
    : false;
}

/** When a stopped, failed or interrupted run ended, from a row or a grouped activity block. */
function getTurnRunEndTimestamp(row: TaskFeedRow): number | null {
  if (row.kind !== "timeline") return null;
  const events =
    row.item.kind === "event"
      ? [row.item.event as TaskEvent]
      : row.item.kind === "action_block"
        ? (row.item.events as TaskEvent[])
        : [];
  let latest: number | null = null;
  for (const event of events) {
    if (!isRunEndEvent(event) || typeof event.timestamp !== "number") continue;
    latest = Math.max(latest ?? event.timestamp, event.timestamp);
  }
  return latest;
}

function isTurnAnswerRow(row: TaskFeedRow): boolean {
  const type = getTaskFeedRowEventType(row);
  const event = getTaskFeedRowEvent(row);
  if (!event) return false;
  // A finished run often shows its final answer on the completion event (the matching
  // assistant message is folded into it), so a completion that carries summary text counts.
  if (type === "task_completed" || type === "follow_up_completed") {
    return getCompletionSummaryText(event).length > 0;
  }
  if (type !== "assistant_message") return false;
  // "You chose: ..." echoes the person's answer to a question or approval card; it is not the
  // agent's answer. Taken as one, a stopped run led with it and timed the turn to it ("0s").
  if (event.payload?.source === "structured_input_selection") return false;
  return event.payload?.internal !== true;
}

/** What stays in view of a folded row: failures and requests for action. */
function criticalRowsOf(row: TaskFeedRow): TaskFeedRow[] {
  const isActivityBlock = row.kind === "timeline" && row.item.kind === "action_block";
  return getTaskFeedRowEvents(row)
    .filter(({ event }) => isDeliveryCriticalEvent(event))
    .map(({ event, eventIndex, eventOrder }) =>
      isActivityBlock ? createDeliveryEventRow(row, event, eventIndex, eventOrder) : row,
    );
}

/** Work a finished turn did after its answer, such as the check command that runs last. */
function isActivityRow(row: TaskFeedRow): boolean {
  return (
    row.kind === "command-outputs" || (row.kind === "timeline" && row.item.kind === "action_block")
  );
}

/** The names of the videos a row plays, when it is the message the app adds for a new video. */
function getNewVideoNames(row: TaskFeedRow): string[] {
  const event = getTaskFeedRowEvent(row);
  if (event?.payload?.generatedBy !== "media_preview") return [];
  return [...collectMarkdownEmbeddedImageNames([event])];
}

/**
 * Splits the feed into conversation turns — each user message opens one, and the task prompt
 * opens the first — and gives every turn a "Working for / Worked for" header. A finished turn
 * folds its work (commentary and activity rows, also those after the answer) behind that
 * header unless the user expanded it, leaving the user message, any critical events, the final
 * answer and what it delivered.
 */
export function applyTurnDisclosures(
  feedRows: TaskFeedRow[],
  options: {
    isTaskWorking: boolean;
    taskStartedAt: number;
    isTurnExpanded: (turnId: string) => boolean;
    revealRowKey?: string | null;
    /** The task prompt's turn renders its header outside the feed, above the first row. */
    omitInitialHeaderRow?: boolean;
    /** Per-turn counts for the header receipt (`collectTurnWorkStats`). */
    statsByTurnId?: ReadonlyMap<string, TurnWorkStats>;
    /** When CoWork stopped the task: that time is not work. */
    runStops?: readonly RunStop[];
    /** Messages that stay in view when their turn folds: the person's answers to questions. */
    keptEventIds?: { has(eventId: string): boolean };
    /** The person opened all pictures of a folded turn. */
    isPictureRowExpanded?: (rowKey: string) => boolean;
  },
): { rows: TaskFeedRow[]; turns: TaskTurnSummary[] } {
  const segments: Array<{ id: string; userRow: TaskFeedRow | null; body: TaskFeedRow[] }> = [];
  const leading: TaskFeedRow[] = [];
  let current: (typeof segments)[number] = { id: INITIAL_TURN_ID, userRow: null, body: [] };
  segments.push(current);
  for (const row of feedRows) {
    if (row.kind === "history-control") {
      leading.push(row);
      continue;
    }
    const event = getTaskFeedRowEvent(row);
    if (event && getTaskFeedRowEventType(row) === "user_message") {
      current = { id: `turn:${event.id}`, userRow: row, body: [] };
      segments.push(current);
      continue;
    }
    current.body.push(row);
  }

  const rows: TaskFeedRow[] = [...leading];
  const turns: TaskTurnSummary[] = [];
  segments.forEach((segment, segmentIndex) => {
    if (segment.id === INITIAL_TURN_ID && segment.body.length === 0) return;
    const isRunning = options.isTaskWorking && segmentIndex === segments.length - 1;
    // The answer is the turn's last assistant message, preferring one that is not a progress
    // update; a turn that only produced commentary falls back to its last commentary.
    let answerIndex = -1;
    if (!isRunning) {
      let commentaryIndex = -1;
      let cardAnswered = false;
      for (let index = segment.body.length - 1; index >= 0; index -= 1) {
        const row = segment.body[index];
        const source = getTaskFeedRowEvent(row)?.payload?.source;
        if (source === "structured_input_selection") cardAnswered = true;
        // "Choose Deny or Allow once below" stays the answer only while the card is open.
        if (cardAnswered && source === "assistant_approval_request") continue;
        if (!isTurnAnswerRow(row)) continue;
        if (getTaskFeedRowEvent(row)?.payload?.phase !== "commentary") {
          answerIndex = index;
          break;
        }
        if (commentaryIndex < 0) commentaryIndex = index;
      }
      if (answerIndex < 0) answerIndex = commentaryIndex;
    }
    const answerEvent = answerIndex >= 0 ? getTaskFeedRowEvent(segment.body[answerIndex]) : null;
    const inAnswer = collectMarkdownEmbeddedImageNames(answerEvent ? [answerEvent] : []);
    // The answer is about the turn's latest video, so its player comes right below, not first.
    const videoRow =
      answerIndex >= 0
        ? segment.body
            .slice(0, answerIndex)
            .reverse()
            .find((row) => getNewVideoNames(row).some((name) => !inAnswer.has(name)))
        : undefined;
    const work = (answerIndex >= 0 ? segment.body.slice(0, answerIndex) : segment.body).filter(
      (row) => row !== videoRow,
    );
    const delivered = answerIndex >= 0 ? segment.body.slice(answerIndex) : [];
    const userTimestamp = segment.userRow ? getTaskFeedRowTimestamp(segment.userRow) : null;
    const bodyTimestamps = segment.body
      .map(getTaskFeedRowTimestamp)
      .filter((timestamp): timestamp is number => timestamp !== null);
    const openedAt = userTimestamp ?? options.taskStartedAt;
    // A turn stopped or failed after its last message ran until that end, not the message.
    const answerTimestamp =
      answerIndex >= 0 ? getTaskFeedRowTimestamp(segment.body[answerIndex]) : null;
    let runEndTimestamp: number | null = null;
    for (const row of delivered) {
      const timestamp = getTurnRunEndTimestamp(row);
      if (timestamp !== null) runEndTimestamp = Math.max(runEndTimestamp ?? timestamp, timestamp);
    }
    const endedAt = isRunning
      ? null
      : answerIndex >= 0
        ? answerTimestamp === null
          ? null
          : Math.max(answerTimestamp, runEndTimestamp ?? answerTimestamp)
        : (bodyTimestamps[bodyTimestamps.length - 1] ?? null);
    // The header counts up from here, so the time the task stood still moves the start forward.
    const startedAt =
      openedAt + stoppedMsBetween(options.runStops ?? [], openedAt, endedAt ?? Infinity);
    const collapsible = !isRunning && answerIndex >= 0 && work.length > 0;
    const turn: TaskTurnSummary = {
      id: segment.id,
      status: isRunning ? "working" : "worked",
      startedAt,
      endedAt,
      expanded:
        !collapsible ||
        options.isTurnExpanded(segment.id) ||
        (Boolean(options.revealRowKey) &&
          [...work, ...delivered.filter(isActivityRow)].some(
            (row) => row.key === options.revealRowKey,
          )),
      collapsible,
    };
    const stats = options.statsByTurnId?.get(segment.id);
    if (stats) turn.stats = stats;

    if (segment.userRow) rows.push(segment.userRow);
    if (isRunning || work.length > 0) {
      turns.push(turn);
      if (!(options.omitInitialHeaderRow && segment.id === INITIAL_TURN_ID)) {
        rows.push({
          kind: "turn-header",
          key: `turn-header:${segment.id}`,
          turn,
          estimatedHeight: 41,
          revision: `${turn.status}:${turn.expanded ? 1 : 0}:${turn.collapsible ? 1 : 0}:${
            turn.endedAt ?? "live"
          }:${turn.startedAt}:${formatTurnWorkStats(turn.stats).join(",")}`,
          visiblePerfEventId: null,
        });
      }
    }
    if (turn.expanded) {
      rows.push(...work);
    } else {
      // Folded work still surfaces what needs attention: failures and requests for action.
      // The turn's live canvas is what it made, so its latest card stays in view too, and so do
      // all its pictures, in one row, unless the answer shows them itself.
      const latest = (made: (row: TaskFeedRow) => boolean) => [...work].reverse().find(made);
      const lastCanvasRow = latest((row) => row.kind === "timeline" && row.item.kind === "canvas");
      const picturesOf = (part: TaskFeedRow[]) =>
        part.flatMap((row) => (row.kind === "image-stack" ? row.images : []));
      const pictures = collectFoldedTurnPictures(picturesOf(work), {
        embeddedNames: inAnswer,
        images: picturesOf(delivered),
      });
      const lastPicturesRow = latest((row) => row.kind === "image-stack");
      for (const row of work) {
        if (row === lastPicturesRow && pictures.length > 0) {
          const key = `turn-pictures:${segment.id}`;
          const expanded = options.isPictureRowExpanded?.(key) === true;
          rows.push({
            kind: "image-stack",
            key,
            estimatedHeight: estimateGeneratedImageStackHeight(pictures, expanded),
            images: pictures,
            folded: true,
            revision: `${expanded ? "expanded" : "folded"}:${pictures
              .map((picture) => `${picture.path}:${picture.eventId ?? "none"}`)
              .join("|")}`,
            visiblePerfEventId: null,
          });
          continue;
        }
        if (row.kind === "connector-screen") {
          // Something to use, not a step: it stays, but only the newest of each page.
          if (!row.screen.superseded) rows.push(row);
          continue;
        }
        if (row.kind === "child-session") {
          // Its session goes on after this turn, so the way to it stays.
          rows.push(row);
          continue;
        }
        const keptEventId = getTaskFeedRowEvent(row)?.id;
        if (row === lastCanvasRow || (keptEventId && options.keptEventIds?.has(keptEventId))) {
          rows.push(row);
          continue;
        }
        rows.push(...criticalRowsOf(row));
      }
    }
    rows.push(
      ...delivered.slice(0, 1),
      ...(videoRow ? [videoRow] : []),
      ...delivered
        .slice(1)
        .flatMap((row) => (turn.expanded || !isActivityRow(row) ? [row] : criticalRowsOf(row))),
    );
  });
  return { rows, turns };
}

export function estimateTaskFeedRowHeight(
  item:
    | Pick<Extract<TaskTimelineItem, { kind: "event" }>, "kind" | "event">
    | Pick<Extract<TaskTimelineItem, { kind: "action_block" }>, "kind" | "blockId" | "events">
    | Exclude<TaskTimelineItem, BaseTimelineItem>,
  options?: {
    expanded?: boolean;
    visibleEventCount?: number;
    hasVisibilityToggle?: boolean;
  },
): number {
  if (item.kind === "canvas") return 320;
  if (item.kind === "cli-agent-frame") return 240;
  if (item.kind === "dispatched-agents") return 220;
  if (item.kind === "agent-lifecycle") return 32;
  if (item.kind === "action_block") {
    const expanded = options?.expanded === true;
    const visibleEventCount = Math.max(0, options?.visibleEventCount ?? 0);
    const hasVisibilityToggle = options?.hasVisibilityToggle === true;

    // Virtualized history views should estimate against the collapsed/windowed
    // action block that is actually rendered, not the raw hidden event count.
    if (!expanded) return 34;

    const headerHeight = 30;
    const controlsHeight = hasVisibilityToggle ? 28 : 0;
    const eventsHeight = visibleEventCount * 42;
    const paddingHeight = visibleEventCount > 0 ? 10 : 4;
    return Math.min(520, headerHeight + controlsHeight + eventsHeight + paddingHeight);
  }

  const event = item.event as TaskEvent;
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "assistant_message" || effectiveType === "user_message") {
    const messageLength =
      typeof event.payload?.message === "string" ? event.payload.message.length : 0;
    return Math.min(420, 120 + Math.ceil(messageLength / 180) * 44);
  }

  if (effectiveType === "artifact_created") {
    return 42;
  }

  if (effectiveType === "file_modified") {
    return event.payload?.oldPreview || event.payload?.newPreview ? 58 : 42;
  }

  if (effectiveType === "file_created") {
    return event.payload?.contentPreview ? 64 : 42;
  }

  return 84;
}

export function assignTimelineRef(
  ref: RefObject<HTMLDivElement | null> | undefined,
  node: HTMLDivElement | null,
) {
  if (!ref) return;
  (ref as MutableRefObject<HTMLDivElement | null>).current = node;
}

export function getAutoScrollTargetTop(scrollHeight: number, clientHeight: number): number {
  return Math.max(0, scrollHeight - clientHeight);
}

export function shouldScheduleAutoScrollWrite(args: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  lastTargetTop: number | null;
}): boolean {
  const targetTop = getAutoScrollTargetTop(args.scrollHeight, args.clientHeight);
  const alreadyAtTarget = Math.abs(args.scrollTop - targetTop) < 2;
  return !(
    alreadyAtTarget &&
    args.lastTargetTop !== null &&
    Math.abs(args.lastTargetTop - targetTop) < 2
  );
}

/** Timeline items that mean the agent kept working after a message. */
const AGENT_ACTIVITY_ITEM_KINDS = new Set([
  "action_block",
  "agent-lifecycle",
  "dispatched-agents",
  "cli-agent-frame",
]);

/**
 * Assistant messages that narrate between agent steps rather than answer the user:
 * ones followed by more agent activity, and the latest one while the task still runs.
 */
export function getStepMessageEventIds(
  timelineItems: ReadonlyArray<{ kind: string; event?: TaskEvent }>,
  isTaskWorking: boolean,
  approvals?: {
    /** Rows an answered approval folds away. */
    foldedEventIds: ReadonlySet<string>;
    /** Answers drawn as a one-line receipt, which is a step and not a reply. */
    receiptEventIds: ReadonlyMap<string, unknown>;
  },
): Set<string> {
  const ids = new Set<string>();
  const shownItems = approvals
    ? timelineItems.filter((item) => !item.event || !approvals.foldedEventIds.has(item.event.id))
    : timelineItems;
  shownItems.forEach((item, index) => {
    if (item.kind !== "event" || !item.event?.id) return;
    if (getEffectiveTaskEventType(item.event) !== "assistant_message") return;
    const next = shownItems[index + 1];
    const isStep = next
      ? AGENT_ACTIVITY_ITEM_KINDS.has(next.kind) ||
        Boolean(next.event && approvals?.receiptEventIds.has(next.event.id))
      : isTaskWorking;
    if (isStep) ids.add(item.event.id);
  });
  return ids;
}

/**
 * Replies that another reply, more agent work or a stop follows before the user speaks again. Their
 * buttons float over the space below, because a row kept for hidden buttons read as an empty gap.
 */
export function getMidTurnReplyEventIds(
  timelineItems: ReadonlyArray<{ kind: string; event?: TaskEvent }>,
): Set<string> {
  const ids = new Set<string>();
  let turnGoesOn = false;
  for (let index = timelineItems.length - 1; index >= 0; index -= 1) {
    const { kind, event } = timelineItems[index];
    if (kind === "action_block") turnGoesOn = true;
    if (!event) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") turnGoesOn = false;
    // A resume needs no check of its own: the stop it ends comes before it.
    if (type === "task_interrupted") turnGoesOn = true;
    if (type !== "assistant_message" || !isReadableAssistantMessage(event)) continue;
    if (turnGoesOn && event.id) ids.add(event.id);
    turnGoesOn = true;
  }
  return ids;
}

/**
 * The reply that carries each finished turn's "Memory used" line: its last one, whatever follows it.
 * An added picture or video message carries it only when the turn has no other reply.
 */
export function getMemoryReplyEventIds(
  timelineItems: ReadonlyArray<{ kind: string; event?: TaskEvent }>,
  isTaskWorking: boolean,
): Set<string> {
  const ids = new Set<string>();
  let reply: TaskEvent | null = null;
  for (const { event } of timelineItems) {
    if (!event) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") {
      if (reply) ids.add(reply.id);
      reply = null;
      continue;
    }
    const isReply =
      type === "assistant_message"
        ? isReadableAssistantMessage(event) &&
          event.payload?.source !== "structured_input_selection"
        : getCompletionSummaryText(event).length > 0;
    if (!isReply || !event.id) continue;
    if (reply && event.payload?.generatedBy === "media_preview") continue;
    reply = event;
  }
  if (reply && !isTaskWorking) ids.add(reply.id);
  return ids;
}

/** Space below a user message, around cards and between two replies. */
const FEED_SECTION_SPACING = 16;
/** Space between a strip of images and the steps next to it. Step rows add 8px of their own padding. */
const FEED_IMAGES_STEP_SPACING = 8;
/** Steps sit close under the reply they follow, so the two read as one part of the work. */
const FEED_STEP_BELOW_REPLY_SPACING = 2;

type FeedRowRole =
  | "step"
  | "reply"
  | "user"
  | "turn-header"
  | "card"
  | "images"
  | "video"
  | "hidden";

function getFeedRowRole(
  row: TaskFeedRow,
  receiptEventIds: ReadonlyMap<string, unknown>,
): FeedRowRole {
  if (row.kind === "command-outputs" || row.kind === "step-run") return "step";
  if (row.kind === "turn-header") return "turn-header";
  if (row.kind === "image-stack") return "images";
  if (row.kind !== "timeline") return "card";
  if (row.item.kind === "cli-agent-frame") return "card";
  if (AGENT_ACTIVITY_ITEM_KINDS.has(row.item.kind)) return "step";
  if (row.item.kind !== "event") return "card";
  const event = row.item.event as TaskEvent;
  if (receiptEventIds.has(event.id)) return "step";
  const type = getEffectiveTaskEventType(event);
  if (type === "user_message") return "user";
  if (getNewVideoNames(row).length > 0) return "video";
  // A turn that only called tools has nothing to read and draws no row.
  if (type === "assistant_message") return isReadableAssistantMessage(event) ? "reply" : "hidden";
  return getCompletionSummaryText(event) ? "card" : "step";
}

function getFeedRowGap(above: FeedRowRole | null, row: FeedRowRole): number {
  // A turn header already ends in space of its own.
  if (above === null || above === "turn-header") return 0;
  // Steps bring their own padding, so a run of steps reads as one list.
  if (above === "step" && row === "step") return 0;
  // The answer above a video already ends in the space of its buttons.
  if (row === "video" && (above === "reply" || above === "card")) return FEED_IMAGES_STEP_SPACING;
  if (above === "reply" && row === "step") return FEED_STEP_BELOW_REPLY_SPACING;
  const pair = [above, row];
  if (pair.includes("step") && pair.includes("images")) return FEED_IMAGES_STEP_SPACING;
  return FEED_SECTION_SPACING;
}

/**
 * Whether the last row already says what happens now: a run of steps or a command that still
 * goes on, or the current group of steps. A command left in the background goes on as well, but
 * the agent has moved on from it.
 */
export function endsWithLiveRow(
  rows: readonly TaskFeedRow[],
  isLiveBlock: (row: Extract<TaskFeedRow, { kind: "timeline" }>) => boolean,
  waitsForCommand: boolean,
): boolean {
  const last = rows.at(-1);
  if (last?.kind === "step-run") {
    return last.run.isRunning && (last.run.icon !== "command" || waitsForCommand);
  }
  if (last?.kind === "command-outputs") {
    return waitsForCommand && last.sessions.some((session) => session.isRunning);
  }
  return last?.kind === "timeline" && isLiveBlock(last);
}

/** The space above what is drawn after the last row, as if it were a row of that kind itself. */
export function getFeedTailSpacing(
  rows: readonly TaskFeedRow[],
  receiptEventIds: ReadonlyMap<string, unknown>,
  tail: "reply" | "step" | "line",
): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const role = getFeedRowRole(rows[index], receiptEventIds);
    if (role === "hidden") continue;
    if (tail !== "line") return getFeedRowGap(role, tail);
    // The line has only the space under the feed, where a full section gap would push it into
    // the fade above the message box.
    return Math.min(getFeedRowGap(role, "step"), FEED_IMAGES_STEP_SPACING);
  }
  return 0;
}

/** The space above each feed row, by row key. */
export function getTaskFeedRowSpacing(
  rows: readonly TaskFeedRow[],
  receiptEventIds: ReadonlyMap<string, unknown>,
): Map<string, number> {
  const spacing = new Map<string, number>();
  let above: FeedRowRole | null = null;
  for (const row of rows) {
    const role = getFeedRowRole(row, receiptEventIds);
    if (role === "hidden") {
      spacing.set(row.key, 0);
      continue;
    }
    spacing.set(row.key, getFeedRowGap(above, role));
    above = role;
  }
  return spacing;
}
