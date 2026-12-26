import { normalizeWorkspacePathKey } from "./artifact-revisions";
import type {
  ActivityGroupViewModel,
  PlanStep,
  SessionChecklistItem,
  SessionChecklistState,
  Task,
  TaskEvent,
  TaskImpactMetric,
  TaskOutputSummary,
  TaskStatus,
  TaskStatusStripViewModel,
  Workspace,
} from "../../shared/types";
import { isVerificationStepDescription } from "../../shared/plan-utils";

/** Deferred projections may lag navigation; never attach another task's events to a new title. */
export function scopeEventsToTask(
  events: TaskEvent[],
  taskId: string | null | undefined,
): TaskEvent[] {
  return taskId ? events.filter((event) => event.taskId === taskId) : [];
}
import {
  buildParallelGroupProjection,
  type ParallelGroupProjectionResult,
} from "../components/timeline/parallel-group-projection";
import {
  deriveTaskOutputSummaryFromEvents,
  getUndoneFilePaths,
  hasTaskOutputs,
  resolvePreferredTaskOutputSummary,
} from "./task-outputs";
import { hasAssistantMediaDirective } from "./assistant-media-directives";
import { hasDisplayableAssistantText } from "../components/MainContent/markdown-normalization";
import {
  filterAdjacentDuplicateTimelineFailures,
  filterBotConversationTranscriptEvents,
  filterResolvedApprovalNarration,
  filterVerboseTimelineNoise,
  isLlmRequestCancelledEvent,
  shouldShowTaskEventInSummaryMode,
} from "./task-event-visibility";
import { getEffectiveTaskEventType } from "./task-event-compat";
import { formatUserFacingCompletionSummary } from "../../shared/task-completion";
import { normalizeEventsForTimelineUi } from "./timeline-projection";
import {
  classifyLiveTaskEvent,
  getLiveTaskEventCoalesceFingerprint,
} from "./live-task-event-policy";
import { deriveTaskImpactMetrics } from "./task-impact-metrics";
import {
  deriveActivityGroups,
  deriveRevisionAwarePlanSteps,
  deriveTaskStatusStrip,
} from "./task-status-projection";
import { deriveRunStops, wasCutOff, type RunStop } from "./run-stops";

export type RendererEventVisibility = "live" | "inspect-only" | "debug-only";

export interface CommandOutputSession {
  id: string;
  command: string;
  output: string;
  isRunning: boolean;
  exitCode: number | null;
  /** It was cut off before it finished: the task was stopped, or CoWork was closed. */
  stopped?: boolean;
  startTimestamp: number;
  cwd?: string;
  /** Set for a command that an external runtime runs; several of them can run at once. */
  commandId?: string;
  /** False when nothing can be typed into it, or when it can't be stopped alone. */
  acceptsInput?: boolean;
  canStop?: boolean;
}

export interface FileInfo {
  path: string;
  action: "created" | "modified" | "deleted";
  timestamp: number;
}

export interface ToolUsage {
  name: string;
  count: number;
  lastUsed: number;
}

/** One message in a run of agent messages that the transcript folds into a single row. */
export interface FoldedAgentMessage {
  event: TaskEvent;
  eventIndex?: number;
}

export interface EventTimelineItem {
  kind: "event";
  event: TaskEvent;
  eventIndex: number;
  timestamp: number;
  /**
   * Set by the transcript when this row stands for a run of agent messages: every message in
   * the run, this row's own first. See `foldAdjacentAgentMessageRows`.
   */
  foldedAgentMessages?: FoldedAgentMessage[];
}

export interface ActionBlockTimelineItem {
  kind: "action_block";
  blockId: string;
  events: TaskEvent[];
  eventIndices: number[];
  timestamp: number;
}

export type BaseTimelineItem = EventTimelineItem | ActionBlockTimelineItem;

export interface ToolCallPairing {
  completions: Map<string, TaskEvent>;
  claimedResultIds: Set<string>;
}

export interface SharedTaskEventUiState {
  projectionMode: "live" | "inspect";
  rawEventCount: number;
  normalizedEvents: TaskEvent[];
  filteredEvents: TaskEvent[];
  liveEvents: TaskEvent[];
  inspectOnlyEvents: TaskEvent[];
  debugOnlyEvents: TaskEvent[];
  parallelGroupProjection: ParallelGroupProjectionResult;
  parallelGroupsByAnchorEventId: Map<
    string,
    ParallelGroupProjectionResult["groupsByAnchorEventId"] extends Map<string, infer T> ? T : never
  >;
  suppressedParallelEventIds: Set<string>;
  toolCallPairing: ToolCallPairing;
  baseTimelineItems: BaseTimelineItem[];
  commandOutputSessions: CommandOutputSession[];
  planSteps: PlanStep[];
  checklistState: SessionChecklistState | null;
  files: FileInfo[];
  outputSummary: TaskOutputSummary | null;
  toolUsage: ToolUsage[];
  referencedFiles: string[];
  usedToolNames: Set<string>;
  latestVisibleTaskEvent: TaskEvent | null;
  activityGroups: ActivityGroupViewModel[];
  taskStatusStrip: TaskStatusStripViewModel;
  outcomeMetrics: TaskImpactMetric[];
}

export interface DeriveSharedTaskEventUiStateParams {
  rawEvents: TaskEvent[];
  task?: Task | null;
  workspace?: Workspace | null;
  verboseSteps?: boolean;
  projectionMode?: "live" | "inspect";
  liveWindowSize?: number;
  isReplayMode?: boolean;
}

const DEFAULT_LIVE_PROJECTION_WINDOW_SIZE = 160;
const MAX_COMMAND_OUTPUT_SESSION_CHARS = 50 * 1024;
/** A long task runs dozens of commands, and a folded run of steps opens to all of them. */
const MAX_COMMAND_OUTPUT_SESSIONS = 200;

function appendCommandOutputTail(current: string, chunk: string): string {
  const next = current + chunk;
  if (next.length <= MAX_COMMAND_OUTPUT_SESSION_CHARS) return next;
  return `[... earlier output truncated ...]\n\n${next.slice(-MAX_COMMAND_OUTPUT_SESSION_CHARS)}`;
}

function limitCommandOutputSessions(sessions: CommandOutputSession[]): CommandOutputSession[] {
  if (sessions.length <= MAX_COMMAND_OUTPUT_SESSIONS) return sessions;
  const running = sessions.filter((session) => session.isRunning);
  const runningToKeep = running.slice(-MAX_COMMAND_OUTPUT_SESSIONS);
  const completedBudget = Math.max(0, MAX_COMMAND_OUTPUT_SESSIONS - runningToKeep.length);
  const recentCompleted =
    completedBudget > 0
      ? sessions.filter((session) => !session.isRunning).slice(-completedBudget)
      : [];
  return [...recentCompleted, ...runningToKeep].sort((a, b) => a.startTimestamp - b.startTimestamp);
}
const LIVE_COALESCE_WINDOW_MS = 10_000;
const LIVE_PROJECTION_FORCE_VISIBLE_TYPES = new Set([
  "assistant_message",
  "user_message",
  "agent_spawn_requested",
  "agent_spawned",
  "agent_message",
  "agent_follow_up_scheduled",
  "agent_follow_up_started",
  "agent_interrupt_requested",
  "agent_interrupt_confirmed",
  "agent_completed",
  "agent_failed",
  "approval_requested",
  "input_request_created",
  "task_completed",
  "task_cancelled",
  "error",
  "timeline_error",
  "follow_up_failed",
  "step_failed",
]);

function isLiveAnchorEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  return (
    effectiveType === "user_message" ||
    effectiveType === "agent_message" ||
    effectiveType === "agent_follow_up_scheduled" ||
    effectiveType === "agent_follow_up_started" ||
    effectiveType === "agent_interrupt_requested" ||
    effectiveType === "agent_interrupt_confirmed" ||
    effectiveType === "agent_spawn_requested" ||
    effectiveType === "agent_spawned" ||
    effectiveType === "agent_completed" ||
    effectiveType === "agent_failed" ||
    effectiveType === "assistant_message" ||
    effectiveType === "approval_requested" ||
    effectiveType === "input_request_created" ||
    effectiveType === "task_completed" ||
    effectiveType === "task_cancelled" ||
    effectiveType === "error" ||
    effectiveType === "timeline_error" ||
    event.type === "timeline_error" ||
    effectiveType === "artifact_created" ||
    event.type === "timeline_artifact_emitted"
  );
}

function liveAnchorKey(event: TaskEvent): string | null {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "user_message") return "latest-user";
  if (effectiveType === "assistant_message" && event.payload?.internal !== true) {
    return "latest-assistant";
  }
  if (effectiveType === "approval_requested") return "latest-approval";
  if (effectiveType === "input_request_created") return "latest-input";
  if (effectiveType === "task_completed" || effectiveType === "task_cancelled") return "terminal";
  if (
    effectiveType === "error" ||
    effectiveType === "timeline_error" ||
    event.type === "timeline_error"
  ) {
    return "latest-error";
  }
  if (effectiveType === "artifact_created" || event.type === "timeline_artifact_emitted") {
    return "latest-artifact";
  }
  return null;
}

function isRunStopOrResumeEvent(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  return type === "task_interrupted" || type === "task_resumed";
}

function isConversationMessageEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  return effectiveType === "user_message" || effectiveType === "assistant_message";
}

function selectLiveProjectionRawEvents(events: TaskEvent[], liveWindowSize: number): TaskEvent[] {
  if (events.length <= liveWindowSize) return events;

  const keepIds = new Set<string>();
  const keepEvents = new Set<TaskEvent>();
  for (const event of events) {
    if (isConversationMessageEvent(event) || isRunStopOrResumeEvent(event)) keepEvents.add(event);
  }
  const anchorSeen = new Set<string>();
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const key = liveAnchorKey(event);
    if (!key || anchorSeen.has(key)) continue;
    anchorSeen.add(key);
    keepIds.add(event.id);
    if (anchorSeen.size >= 7) break;
  }

  const startIndex = Math.max(0, events.length - liveWindowSize);
  const selected: TaskEvent[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (index >= startIndex || keepIds.has(event.id) || keepEvents.has(event)) {
      selected.push(event);
    }
  }
  return selected;
}

const TASK_STATUS_HISTORY_TYPES = new Set([
  "task_resumed",
  "plan_created",
  "plan_updated",
  "plan_revised",
  "step_started",
  "step_completed",
  "step_failed",
  "step_skipped",
  "task_impact_updated",
  "citations_collected",
  "artifact_created",
  "verification_started",
  "verification_passed",
  "verification_failed",
  "verification_pending_user_action",
  "agent_spawned",
  "agent_completed",
  "agent_failed",
  "agent_follow_up_scheduled",
  "agent_follow_up_started",
  "agent_interrupt_requested",
  "agent_interrupt_confirmed",
  "approval_requested",
  "approval_granted",
  "approval_denied",
  "tool_call",
  "tool_result",
  "tool_error",
  "input_request_created",
  "input_request_resolved",
  "input_request_dismissed",
  "user_message",
  "agent_spawn_requested",
  "agent_message",
  "agent_follow_up_scheduled",
  "agent_follow_up_started",
  "agent_interrupt_requested",
  "agent_interrupt_confirmed",
  "task_completed",
  "task_cancelled",
  "error",
]);

/**
 * Preserve compact, state-bearing history outside the bounded live transcript.
 * Mutation snapshots replace their predecessor; per-outcome canonical metrics
 * retain unique IDs so they can be summed during replay.
 */
function selectTaskStatusProjectionRawEvents(events: TaskEvent[]): TaskEvent[] {
  const selected: TaskEvent[] = [];
  const seenMetricIds = new Set<string>();
  const seenReplacementScopes = new Set<string>();
  let retainedLatestToolActivity = false;

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const effectiveType = getEffectiveTaskEventType(event);
    if (!TASK_STATUS_HISTORY_TYPES.has(effectiveType)) continue;
    if (
      effectiveType === "tool_call" ||
      effectiveType === "tool_result" ||
      effectiveType === "tool_error"
    ) {
      if (retainedLatestToolActivity) continue;
      retainedLatestToolActivity = true;
      selected.push(event);
      continue;
    }
    if (effectiveType !== "task_impact_updated") {
      selected.push(event);
      continue;
    }

    const payload = asObject(event.payload);
    const rawMetrics = Array.isArray(payload.metrics)
      ? payload.metrics
      : payload.metric
        ? [payload.metric]
        : [];
    const metricObjects = rawMetrics.map(asObject);
    const implicitMutationSnapshot = metricObjects.some(
      (metric) => metric.provenance === "task_mutation_ledger",
    );
    const replacementScope =
      typeof payload.replaceProvenance === "string"
        ? payload.replaceProvenance
        : implicitMutationSnapshot
          ? "task_mutation_ledger"
          : "";
    if (replacementScope) {
      if (seenReplacementScopes.has(replacementScope)) continue;
      seenReplacementScopes.add(replacementScope);
      selected.push(event);
      continue;
    }

    const metricIds = metricObjects
      .map((metric) =>
        typeof metric.id === "string"
          ? metric.id
          : typeof metric.kind === "string"
            ? `${metric.provenance || "metric"}:${metric.kind}`
            : "",
      )
      .filter(Boolean);
    if (metricIds.length === 0 || metricIds.some((id) => !seenMetricIds.has(id))) {
      selected.push(event);
    }
    metricIds.forEach((id) => seenMetricIds.add(id));
  }

  return selected.reverse();
}

function filterLiveProjectionEvents(events: TaskEvent[]): TaskEvent[] {
  const lastCoalescedByFingerprint = new Map<string, number>();
  const visible: TaskEvent[] = [];

  for (const event of events) {
    const lane = classifyLiveTaskEvent(event);
    if (lane === "hiddenLiveNoise" && !isLiveAnchorEvent(event) && !isRunStopOrResumeEvent(event)) {
      continue;
    }

    const fingerprint = getLiveTaskEventCoalesceFingerprint(event);
    if (fingerprint) {
      const previousTimestamp = lastCoalescedByFingerprint.get(fingerprint);
      if (
        typeof previousTimestamp === "number" &&
        event.timestamp - previousTimestamp <= LIVE_COALESCE_WINDOW_MS
      ) {
        continue;
      }
      lastCoalescedByFingerprint.set(fingerprint, event.timestamp);
    }

    visible.push(event);
  }

  return visible;
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function getAssistantStepDescription(event: TaskEvent): string {
  const payload = asObject(event.payload);
  if (typeof payload.stepDescription === "string") return payload.stepDescription;
  const step = asObject(payload.step);
  return typeof step.description === "string" ? step.description : "";
}

function shouldRevealInternalAssistantMessageInVerbose(event: TaskEvent): boolean {
  const payload = asObject(event.payload);
  if (getEffectiveTaskEventType(event) !== "assistant_message" || payload.internal !== true) {
    return false;
  }
  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  const stepDescription = getAssistantStepDescription(event);
  if (!message) return false;
  if (hasAssistantMediaDirective(message)) return true;
  if (isVerificationStepDescription(stepDescription)) return false;
  if (/^ok[\s.!?]*$/i.test(message) || message.length <= 12) return false;
  return true;
}

function isVerificationNoiseEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  const payload = asObject(event.payload);
  if (effectiveType === "assistant_message") {
    const message = typeof payload.message === "string" ? payload.message : "";
    return payload.internal === true && !hasAssistantMediaDirective(message);
  }

  if (
    event.type === "timeline_step_started" ||
    event.type === "timeline_step_finished" ||
    effectiveType === "step_started" ||
    effectiveType === "step_completed"
  ) {
    const step = asObject(payload.step);
    return isVerificationStepDescription(
      typeof step.description === "string" ? step.description : undefined,
    );
  }

  return effectiveType === "verification_started" || effectiveType === "verification_passed";
}

function classifyTaskEventForRenderer(
  event: TaskEvent,
  params: { taskStatus?: TaskStatus; verboseSteps?: boolean },
): RendererEventVisibility {
  if (event.type === "command_output" || event.type === "timeline_command_output") {
    return "inspect-only";
  }

  if (params.verboseSteps) {
    if (shouldRevealInternalAssistantMessageInVerbose(event)) return "live";
    if (isVerificationNoiseEvent(event)) return "debug-only";
    return "live";
  }

  if (
    shouldShowTaskEventInSummaryMode(event, params.taskStatus) &&
    !isVerificationNoiseEvent(event)
  ) {
    return "live";
  }

  return "debug-only";
}

function getCompletionSummaryText(event: TaskEvent): string {
  if (getEffectiveTaskEventType(event) !== "task_completed") return "";
  const payload = asObject(event.payload);
  const resultSummary =
    typeof payload.resultSummary === "string" ? payload.resultSummary.trim() : "";
  return formatUserFacingCompletionSummary({
    resultSummary,
    verificationVerdict: payload.verificationVerdict,
    verificationReport: payload.verificationReport,
  });
}

function normalizeCompletionTextForComparison(value: string): string {
  return (
    value
      .replace(/\r\n?/g, "\n")
      // Completion summaries are persisted after a separate LLM pass. Markdown
      // renderers may re-indent fenced code blocks (for example, two spaces in
      // the assistant event versus four in resultSummary) without changing the
      // actual response. Collapse all whitespace for the duplicate check so the
      // same answer is not rendered once as the assistant message and again as
      // the persisted completion summary.
      .replace(/\s+/g, " ")
      .trim()
  );
}

function getCompletionDeduplicationKey(event: TaskEvent, summary: string): string {
  if (!summary) return "";

  const payload = asObject(event.payload);
  const terminalStatus =
    typeof payload.terminalStatus === "string" && payload.terminalStatus.trim().length > 0
      ? payload.terminalStatus.trim()
      : "ok";
  const pendingChecklist = Array.isArray(payload.pendingChecklist)
    ? payload.pendingChecklist
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .join("|")
    : "";

  return [event.taskId, terminalStatus, pendingChecklist, summary].join("\u0000");
}

function getCompletionRetentionScore(event: TaskEvent, eventIndex: number): number {
  const payload = asObject(event.payload);
  const bestKnownOutcome = asObject(payload.bestKnownOutcome);
  const hasOutputSummary =
    Object.keys(asObject(payload.outputSummary)).length > 0 ||
    Object.keys(asObject(bestKnownOutcome.outputSummary)).length > 0;
  const hasTerminalStatus = typeof payload.terminalStatus === "string";

  // Prefer the record that preserves output/terminal metadata. When the records
  // are otherwise equivalent, the later durable event is the authoritative one.
  return (hasOutputSummary ? 1_000_000 : 0) + (hasTerminalStatus ? 1_000 : 0) + eventIndex;
}

function indexCompletions(filteredEvents: TaskEvent[]) {
  const retainedByKey = new Map<string, { index: number; score: number }>();
  const suppressedIndexes = new Set<number>();
  const latestByTask = new Map<string, Map<string, number>>();
  const normalizedSummaries = new Map<string, string>();
  const normalizeSummary = (text: string) => {
    const cached = normalizedSummaries.get(text);
    if (cached !== undefined) return cached;
    const normalized = normalizeCompletionTextForComparison(text);
    normalizedSummaries.set(text, normalized);
    return normalized;
  };

  filteredEvents.forEach((event, index) => {
    if (getEffectiveTaskEventType(event) !== "task_completed") return;
    const result = asObject(event.payload).resultSummary;
    const summary = normalizeSummary(getCompletionSummaryText(event));
    // Both the raw answer and the version with verification details can match an
    // assistant bubble. Only a completion at or after the bubble can replace it.
    const texts = latestByTask.get(event.taskId) ?? new Map<string, number>();
    for (const text of [
      summary,
      typeof result === "string" ? normalizeSummary(result.trim()) : "",
    ]) {
      if (text) texts.set(text, Math.max(event.timestamp, texts.get(text) ?? -Infinity));
    }
    if (texts.size) latestByTask.set(event.taskId, texts);

    const key = getCompletionDeduplicationKey(event, summary);
    if (!key) return;

    const score = getCompletionRetentionScore(event, index);
    const retained = retainedByKey.get(key);
    if (!retained) {
      retainedByKey.set(key, { index, score });
      return;
    }

    if (score >= retained.score) {
      suppressedIndexes.add(retained.index);
      retainedByKey.set(key, { index, score });
    } else {
      suppressedIndexes.add(index);
    }
  });

  function coversAssistant(event: TaskEvent): boolean {
    const texts = latestByTask.get(event.taskId);
    if (!texts || getEffectiveTaskEventType(event) !== "assistant_message") return false;
    const message = asObject(event.payload).message;
    if (typeof message !== "string") return false;
    const trimmed = message.trim();
    const normalized =
      normalizedSummaries.get(trimmed) ?? normalizeCompletionTextForComparison(trimmed);
    const latest = texts.get(normalized);
    return latest !== undefined && event.timestamp <= latest;
  }
  return { suppressedIndexes, coversAssistant };
}

function deriveChecklistState(events: TaskEvent[]): SessionChecklistState | null {
  const normalizeChecklistState = (payload: unknown): SessionChecklistState | null => {
    const payloadObject = asObject(payload);
    const checklist = asObject(payloadObject.checklist);
    const rawItems = Array.isArray(checklist.items) ? checklist.items : [];
    if (rawItems.length === 0) return null;

    const items: SessionChecklistItem[] = rawItems
      .filter((item) => item && typeof item === "object")
      .map((item) => {
        const itemObject = item as Record<string, unknown>;
        const kind: SessionChecklistItem["kind"] =
          itemObject.kind === "verification" || itemObject.kind === "other"
            ? itemObject.kind
            : "implementation";
        const status: SessionChecklistItem["status"] =
          itemObject.status === "in_progress" ||
          itemObject.status === "completed" ||
          itemObject.status === "blocked"
            ? itemObject.status
            : "pending";
        return {
          id: typeof itemObject.id === "string" ? itemObject.id : "",
          title: typeof itemObject.title === "string" ? itemObject.title : "",
          kind,
          status,
          createdAt: typeof itemObject.createdAt === "number" ? itemObject.createdAt : 0,
          updatedAt: typeof itemObject.updatedAt === "number" ? itemObject.updatedAt : 0,
        };
      })
      .filter((item) => Boolean(item.id && item.title));

    if (items.length === 0) return null;

    return {
      items,
      updatedAt: typeof checklist.updatedAt === "number" ? checklist.updatedAt : 0,
      verificationNudgeNeeded: checklist.verificationNudgeNeeded === true,
      nudgeReason:
        typeof checklist.nudgeReason === "string" && checklist.nudgeReason.trim().length > 0
          ? checklist.nudgeReason
          : null,
    };
  };

  for (const event of [...events].reverse()) {
    const effectiveType = getEffectiveTaskEventType(event);
    if (
      effectiveType === "task_list_created" ||
      effectiveType === "task_list_updated" ||
      effectiveType === "task_list_verification_nudged" ||
      event.type === "conversation_snapshot"
    ) {
      const state = normalizeChecklistState(event.payload);
      if (state) return state;
    }
  }

  return null;
}

function deriveOutputSummary(
  task: Task | null | undefined,
  events: TaskEvent[],
): TaskOutputSummary | null {
  const latestCompletionEvent = [...events]
    .reverse()
    .find((event) => getEffectiveTaskEventType(event) === "task_completed");

  return (
    resolvePreferredTaskOutputSummary({
      task,
      latestCompletionEvent,
      fallbackEvents: events,
    }) || deriveTaskOutputSummaryFromEvents(events)
  );
}

function deriveFiles(
  events: TaskEvent[],
  workspace: Workspace | null | undefined,
  outputSummary: TaskOutputSummary | null,
  guestComputer = false,
): FileInfo[] {
  const fileMap = new Map<string, FileInfo>();
  const directoryPaths = new Set<string>();

  // Files an undo put back drop out of the list, and the completion summary must not re-add them.
  const undoneKeys = new Set<string>();

  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    const payload = asObject(event.payload);
    const undone = getUndoneFilePaths(event);
    if (undone) {
      for (const undonePath of undone.paths) {
        const key = normalizeWorkspacePathKey(workspace?.path, undonePath);
        fileMap.delete(key);
        undoneKeys.add(key);
      }
      continue;
    }
    if (effectiveType === "file_created" && typeof payload.path === "string") {
      const key = normalizeWorkspacePathKey(workspace?.path, payload.path);
      if (payload.type === "directory") {
        directoryPaths.add(key);
        continue;
      }
      fileMap.set(key, { path: key, action: "created", timestamp: event.timestamp });
      undoneKeys.delete(key);
      continue;
    }

    if (effectiveType === "file_modified") {
      const rawPath =
        typeof payload.path === "string"
          ? payload.path
          : typeof payload.to === "string"
            ? payload.to
            : typeof payload.from === "string"
              ? payload.from
              : "";
      if (!rawPath) continue;
      if (payload.action === "rename" && typeof payload.from === "string") {
        fileMap.delete(normalizeWorkspacePathKey(workspace?.path, payload.from));
      }
      const key = normalizeWorkspacePathKey(workspace?.path, rawPath);
      fileMap.set(key, { path: key, action: "modified", timestamp: event.timestamp });
      undoneKeys.delete(key);
      continue;
    }

    if (
      (effectiveType === "file_deleted" || effectiveType === "artifact_created") &&
      typeof payload.path === "string"
    ) {
      const key = normalizeWorkspacePathKey(workspace?.path, payload.path);
      fileMap.set(key, {
        path: key,
        action: effectiveType === "file_deleted" ? "deleted" : "created",
        timestamp: event.timestamp,
      });
    }
  }

  if (hasTaskOutputs(outputSummary)) {
    const modifiedFallbackSet = new Set(outputSummary.modifiedFallback || []);
    const completionOutputPaths =
      outputSummary.created.length > 0
        ? outputSummary.created
        : outputSummary.modifiedFallback || [];
    completionOutputPaths.forEach((outputPath, index) => {
      const key = normalizeWorkspacePathKey(workspace?.path, outputPath);
      if (fileMap.has(key) || undoneKeys.has(key)) return;
      // Guest output names are not host files. Only published artifact/file events
      // can populate the host Files panel; a completion summary is not a transfer receipt.
      if (guestComputer) return;
      if (directoryPaths.has(key)) return;
      fileMap.set(key, {
        path: key,
        action: modifiedFallbackSet.has(outputPath) ? "modified" : "created",
        timestamp: Date.now() - index,
      });
    });
  }

  return [...fileMap.values()]
    .filter((file) => !file.path.endsWith("/") && !file.path.endsWith("\\"))
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function deriveToolUsage(events: TaskEvent[]): ToolUsage[] {
  const toolMap = new Map<string, ToolUsage>();
  const seenCalls = new Set<string>();
  const pendingCommands = new Map<string, { taskId: string; command: string; cwd?: string }>();
  // Other tools that log their own copy of a call (canvas tools, for one) do it without the
  // executor's call id while that call is still open; pair the copy with it, as for commands.
  const pendingToolCalls = new Map<string, { taskId: string; tool: string }>();

  for (const event of events) {
    const payload = asObject(event.payload);
    const type = getEffectiveTaskEventType(event);
    const callId = [payload.toolUseId, payload.callId, payload.id].find(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    const callKey = callId ? `${event.taskId}:${callId}` : undefined;
    if (type === "tool_result" || type === "tool_error") {
      if (callKey) {
        pendingCommands.delete(callKey);
        pendingToolCalls.delete(callKey);
      }
      continue;
    }
    if (type === "task_completed" || type === "task_cancelled" || type === "error") {
      for (const [key, command] of pendingCommands) {
        if (command.taskId === event.taskId) pendingCommands.delete(key);
      }
      for (const [key, call] of pendingToolCalls) {
        if (call.taskId === event.taskId) pendingToolCalls.delete(key);
      }
    }
    if (type !== "tool_call" || typeof payload.tool !== "string") {
      continue;
    }
    if (callKey) {
      if (seenCalls.has(callKey)) continue;
      seenCalls.add(callKey);
    }
    const input = asObject(payload.input);
    if (payload.tool !== "run_command") {
      if (callKey) {
        pendingToolCalls.set(callKey, { taskId: event.taskId, tool: payload.tool });
      } else {
        const pairedCall = [...pendingToolCalls].find(
          ([, call]) => call.taskId === event.taskId && call.tool === payload.tool,
        );
        if (pairedCall) {
          pendingToolCalls.delete(pairedCall[0]);
          continue;
        }
      }
    }
    if (payload.tool === "run_command") {
      if (callKey && typeof input.command === "string") {
        pendingCommands.set(callKey, {
          taskId: event.taskId,
          command: input.command,
          ...(typeof input.cwd === "string" ? { cwd: input.cwd } : {}),
        });
      } else if (!callKey && typeof payload.command === "string") {
        // Shell tools also emit a command-detail event for the executor's
        // correlated call. Count the operation once, preserving standalone
        // legacy calls and separate executions of the same command.
        const pairedCall = [...pendingCommands].find(
          ([, command]) =>
            command.taskId === event.taskId &&
            command.command === payload.command &&
            (command.cwd === undefined || command.cwd === payload.cwd),
        );
        if (pairedCall) {
          pendingCommands.delete(pairedCall[0]);
          continue;
        }
      }
    }
    const existing = toolMap.get(payload.tool);
    if (existing) {
      existing.count += 1;
      existing.lastUsed = Math.max(existing.lastUsed, event.timestamp);
    } else {
      toolMap.set(payload.tool, {
        name: payload.tool,
        count: 1,
        lastUsed: event.timestamp,
      });
    }
  }

  return [...toolMap.values()].sort((a, b) => b.lastUsed - a.lastUsed);
}

/** The files that were read, the newest first. */
export function deriveReferencedFiles(events: TaskEvent[]): string[] {
  const files = new Set<string>();
  const add = (file: string) => {
    files.delete(file);
    files.add(file);
  };
  for (const event of events) {
    const payload = asObject(event.payload);
    const input = asObject(payload.input);
    if (getEffectiveTaskEventType(event) !== "tool_call") continue;
    if (payload.tool === "read_file" && typeof input.path === "string") {
      add(input.path);
    }
    if (payload.tool === "search_files" && typeof input.path === "string") {
      add(input.path);
    }
  }
  return [...files].reverse();
}

function deriveUsedToolNames(events: TaskEvent[]): Set<string> {
  const names = new Set<string>();
  for (const event of events) {
    const payload = asObject(event.payload);
    if (getEffectiveTaskEventType(event) === "tool_call" && typeof payload.tool === "string") {
      names.add(payload.tool);
    }
  }
  return names;
}

export function deriveCommandOutputSessions(
  events: TaskEvent[],
  runStops: readonly RunStop[] = deriveRunStops(events),
): CommandOutputSession[] {
  const commandOutputEvents = events.filter(
    (event) => getEffectiveTaskEventType(event) === "command_output",
  );
  if (commandOutputEvents.length === 0) return [];

  const sessions: CommandOutputSession[] = [];
  let currentSession: CommandOutputSession | null = null;
  let syntheticIdCounter = 0;
  const named = new Map<string, CommandOutputSession>();
  const endedAt = new Map<CommandOutputSession, number>();

  const finalizeCurrentSession = () => {
    if (!currentSession) return;
    sessions.push(currentSession);
    currentSession = null;
  };

  for (const event of commandOutputEvents) {
    const payload = asObject(event.payload);
    const payloadType = typeof payload.type === "string" ? payload.type : "";
    const payloadCommand = typeof payload.command === "string" ? payload.command : "";
    const payloadOutput = typeof payload.output === "string" ? payload.output : "";
    const payloadCwd = typeof payload.cwd === "string" ? payload.cwd : undefined;

    // These name their command, so the output of one can come between that of another.
    if (typeof payload.commandId === "string") {
      const { commandId } = payload;
      let session = named.get(commandId);
      if (!session) {
        session = {
          id: event.id || `command-${event.timestamp}-${syntheticIdCounter++}`,
          command: payloadCommand,
          output: "",
          isRunning: true,
          exitCode: null,
          startTimestamp: event.timestamp,
          cwd: payloadCwd,
          commandId,
          acceptsInput: payload.acceptsInput !== false,
          canStop: payload.canStop !== false,
        };
        named.set(commandId, session);
        sessions.push(session);
      }
      if (payloadType === "end") {
        session.isRunning = false;
        session.exitCode = typeof payload.exitCode === "number" ? payload.exitCode : null;
        // An end without an exit code: the task ended while the command still ran.
        if (session.exitCode === null && payload.success === false) session.stopped = true;
        endedAt.set(session, event.timestamp);
      } else {
        session.output = appendCommandOutputTail(session.output, payloadOutput);
      }
      continue;
    }

    if (payloadType === "start") {
      finalizeCurrentSession();
      currentSession = {
        id: event.id || `command-${event.timestamp}-${syntheticIdCounter++}`,
        command: payloadCommand,
        output: payloadOutput,
        isRunning: true,
        exitCode: null,
        startTimestamp: event.timestamp,
        cwd: payloadCwd,
      };
      continue;
    }

    if (!currentSession) {
      currentSession = {
        id: event.id || `command-${event.timestamp}-${syntheticIdCounter++}`,
        command: payloadCommand,
        output: "",
        isRunning: payloadType !== "end",
        exitCode: null,
        startTimestamp: event.timestamp,
        cwd: payloadCwd,
      };
    } else {
      if (payloadCommand) currentSession.command = payloadCommand;
      if (payloadCwd) currentSession.cwd = payloadCwd;
    }

    if (
      payloadType === "stdout" ||
      payloadType === "stderr" ||
      payloadType === "stdin" ||
      payloadType === "error"
    ) {
      currentSession.output = appendCommandOutputTail(currentSession.output, payloadOutput);
      continue;
    }

    if (payloadType === "end") {
      currentSession.isRunning = false;
      currentSession.exitCode = typeof payload.exitCode === "number" ? payload.exitCode : null;
      endedAt.set(currentSession, event.timestamp);
      finalizeCurrentSession();
    }
  }

  if (currentSession) sessions.push(currentSession);

  for (const session of sessions) {
    const command = { startedAt: session.startTimestamp, endedAt: endedAt.get(session) };
    if (!wasCutOff(runStops, command)) continue;
    session.isRunning = false;
    session.stopped = true;
  }

  return limitCommandOutputSessions(sessions);
}

function deriveToolCallPairing(
  filteredEvents: TaskEvent[],
  suppressedParallelEventIds: Set<string>,
): ToolCallPairing {
  const callIdToEvent = new Map<string, TaskEvent>();
  const completions = new Map<string, TaskEvent>();
  const claimedResultIds = new Set<string>();

  for (const event of filteredEvents) {
    if (suppressedParallelEventIds.has(event.id)) continue;
    const effectiveType = getEffectiveTaskEventType(event);
    const payload = asObject(event.payload);
    if (effectiveType === "tool_call") {
      const ids = [
        typeof payload.id === "string" ? payload.id : "",
        typeof payload.callId === "string" ? payload.callId : "",
        typeof payload.toolUseId === "string" ? payload.toolUseId : "",
      ]
        .map((value) => value.trim())
        .filter((value) => value.length > 0);
      for (const id of ids) {
        callIdToEvent.set(id, event);
      }
      continue;
    }

    if (effectiveType !== "tool_result") continue;
    const ids = [
      typeof payload.callId === "string" ? payload.callId : "",
      typeof payload.toolUseId === "string" ? payload.toolUseId : "",
    ]
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    for (const id of ids) {
      const callEvent = callIdToEvent.get(id);
      if (!callEvent) continue;
      completions.set(callEvent.id, event);
      claimedResultIds.add(event.id);
      break;
    }
  }

  return { completions, claimedResultIds };
}

const RUN_BOOKKEEPING_TYPES = new Set(["step_started", "step_completed", "task_completed"]);

/**
 * The steps and stages that close after a finished task's final answer. On their own they
 * rendered as an empty "Worked" block under the answer, holding a lone "Done" row.
 */
function isFinishedRunBookkeeping(events: TaskEvent[]): boolean {
  let sawCompletion = false;
  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    if (!RUN_BOOKKEEPING_TYPES.has(effectiveType)) return false;
    const payload = asObject(event.payload);
    const stepId = String(payload.stepId ?? asObject(payload.step).id ?? "");
    if (stepId.startsWith("tool_lane:") || payload.error || asObject(payload.step).error) {
      return false;
    }
    if (effectiveType === "task_completed") sawCompletion = true;
  }
  return sawCompletion;
}

function deriveBaseTimelineItems(filteredEvents: TaskEvent[]): BaseTimelineItem[] {
  const eventItems: BaseTimelineItem[] = [];
  const completions = indexCompletions(filteredEvents);
  let currentBlock: TaskEvent[] = [];
  let currentBlockIndices: number[] = [];

  const flushBlock = () => {
    if (currentBlock.length === 0) return;
    const firstBlockEvent = currentBlock[0];
    const firstBlockIndex = currentBlockIndices[0] ?? 0;
    const stableEventId = typeof firstBlockEvent?.id === "string" ? firstBlockEvent.id.trim() : "";
    const blockId =
      stableEventId.length > 0
        ? `action-block:${stableEventId}`
        : `action-block:${firstBlockEvent?.timestamp ?? 0}:${firstBlockIndex}`;
    eventItems.push({
      kind: "action_block",
      blockId,
      events: [...currentBlock],
      eventIndices: [...currentBlockIndices],
      timestamp: currentBlock[0].timestamp,
    });
    currentBlock = [];
    currentBlockIndices = [];
  };

  /**
   * Assistant turns that carry only tool-call markup sanitize away to an empty bubble. They
   * still used to split the feed, which left two action block headers stacked with a blank gap
   * between them — one activity stream shown as two. Keep those turns inside the surrounding
   * block (rather than dropping them) so any command output anchored to them still renders.
   */
  const rendersAnAssistantBubble = (event: TaskEvent) => {
    const payload = asObject(event.payload);
    const message =
      getCompletionSummaryText(event) ||
      (typeof payload.message === "string" ? payload.message : "");
    // Media directives survive sanitization as text, so this also covers attachment-only turns.
    return hasDisplayableAssistantText(message);
  };

  const isBoundaryEvent = (event: TaskEvent) => {
    const effectiveType = getEffectiveTaskEventType(event);
    if (effectiveType === "assistant_message" && !rendersAnAssistantBubble(event)) {
      return false;
    }
    return (
      effectiveType === "user_message" ||
      effectiveType === "assistant_message" ||
      isRunStopOrResumeEvent(event) ||
      effectiveType === "agent_message" ||
      effectiveType === "agent_follow_up_scheduled" ||
      effectiveType === "agent_follow_up_started" ||
      effectiveType === "agent_interrupt_requested" ||
      effectiveType === "agent_interrupt_confirmed" ||
      effectiveType === "agent_spawn_requested" ||
      effectiveType === "agent_spawned" ||
      effectiveType === "agent_completed" ||
      effectiveType === "agent_failed" ||
      effectiveType === "follow_up_completed" ||
      (effectiveType === "task_completed" && getCompletionSummaryText(event).length > 0) ||
      effectiveType === "artifact_created" ||
      effectiveType === "diagram_created" ||
      event.type === "timeline_artifact_emitted"
    );
  };

  for (let index = 0; index < filteredEvents.length; index += 1) {
    if (completions.suppressedIndexes.has(index)) continue;
    const event = filteredEvents[index];
    if (isBoundaryEvent(event)) {
      if (completions.coversAssistant(event)) continue;
      flushBlock();
      eventItems.push({
        kind: "event",
        event,
        eventIndex: index,
        timestamp: event.timestamp,
      });
      continue;
    }

    currentBlock.push(event);
    currentBlockIndices.push(index);
  }

  if (eventItems.length > 0 && isFinishedRunBookkeeping(currentBlock)) {
    currentBlock = [];
    currentBlockIndices = [];
  }
  flushBlock();
  return eventItems;
}

function getLatestVisibleTaskEvent(
  baseTimelineItems: BaseTimelineItem[],
  filteredEvents: TaskEvent[],
): TaskEvent | null {
  for (let index = baseTimelineItems.length - 1; index >= 0; index -= 1) {
    const item = baseTimelineItems[index];
    if (item.kind === "event") return item.event;
    if (item.events.length > 0) return item.events[item.events.length - 1];
  }
  return filteredEvents[filteredEvents.length - 1] ?? null;
}

export function deriveSharedTaskEventUiState(
  params: DeriveSharedTaskEventUiStateParams,
): SharedTaskEventUiState {
  const projectionMode = params.projectionMode ?? "inspect";
  const rawEvents =
    projectionMode === "live"
      ? selectLiveProjectionRawEvents(
          params.rawEvents,
          Math.max(1, params.liveWindowSize ?? DEFAULT_LIVE_PROJECTION_WINDOW_SIZE),
        )
      : params.rawEvents;
  const normalizedEvents = normalizeEventsForTimelineUi(rawEvents);
  const statusProjectionEvents =
    projectionMode === "live" && rawEvents !== params.rawEvents
      ? normalizeEventsForTimelineUi(selectTaskStatusProjectionRawEvents(params.rawEvents))
      : normalizedEvents;
  const botConversationEvents =
    params.task?.agentConfig?.botConversation === true
      ? filterBotConversationTranscriptEvents(normalizedEvents)
      : normalizedEvents;
  const candidateEvents = params.verboseSteps
    ? filterVerboseTimelineNoise(botConversationEvents)
    : filterAdjacentDuplicateTimelineFailures(
        filterResolvedApprovalNarration(botConversationEvents, params.rawEvents),
      );

  const liveEvents: TaskEvent[] = [];
  const inspectOnlyEvents: TaskEvent[] = [];
  const debugOnlyEvents: TaskEvent[] = [];

  const projectedEvents =
    projectionMode === "live" && !params.verboseSteps
      ? filterLiveProjectionEvents(candidateEvents)
      : candidateEvents;

  // Only the turn under way shows its failures as they happen. An earlier turn keeps the rows it
  // had when it ended, or a follow-up would add rows to it and its end remove them again.
  let currentTurnIndex = projectedEvents.length - 1;
  while (
    currentTurnIndex > 0 &&
    getEffectiveTaskEventType(projectedEvents[currentTurnIndex]) !== "user_message"
  ) {
    currentTurnIndex -= 1;
  }

  const runStops = deriveRunStops(params.rawEvents);
  const runStopsByEventId = new Map(
    runStops.flatMap((stop) =>
      [stop.stopEventId, stop.resumeEventId].flatMap((id) => (id ? [[id, stop] as const] : [])),
    ),
  );

  for (const [index, event] of projectedEvents.entries()) {
    if (isRunStopOrResumeEvent(event)) {
      const stop = runStopsByEventId.get(event.id);
      if (!stop) debugOnlyEvents.push(event);
      else if (event.id !== stop.resumeEventId) liveEvents.push(event);
      else {
        const stoppedForMs = event.timestamp - stop.stoppedAt;
        liveEvents.push({ ...event, payload: { ...asObject(event.payload), stoppedForMs } });
      }
      continue;
    }
    if (params.task?.status === "cancelled" && isLlmRequestCancelledEvent(event)) {
      debugOnlyEvents.push(event);
      continue;
    }

    const effectiveType = getEffectiveTaskEventType(event);
    const forceLive =
      projectionMode === "live" &&
      index >= currentTurnIndex &&
      LIVE_PROJECTION_FORCE_VISIBLE_TYPES.has(effectiveType) &&
      !(effectiveType === "assistant_message" && asObject(event.payload).internal === true);
    const visibility = forceLive
      ? "live"
      : classifyTaskEventForRenderer(event, {
          taskStatus: params.task?.status,
          verboseSteps: params.verboseSteps,
        });
    if (visibility === "live") {
      liveEvents.push(event);
    } else if (visibility === "inspect-only") {
      inspectOnlyEvents.push(event);
    } else {
      debugOnlyEvents.push(event);
    }
  }

  const dedupedLiveEvents = filterAdjacentDuplicateTimelineFailures(liveEvents);
  const parallelGroupProjection = buildParallelGroupProjection(botConversationEvents);
  const suppressedParallelEventIds = parallelGroupProjection.suppressedEventIds;
  const toolCallPairing = deriveToolCallPairing(dedupedLiveEvents, suppressedParallelEventIds);
  const baseTimelineItems = deriveBaseTimelineItems(dedupedLiveEvents);
  const commandOutputSessions = deriveCommandOutputSessions(normalizedEvents, runStops);
  const planSteps = deriveRevisionAwarePlanSteps(statusProjectionEvents);
  const checklistState = deriveChecklistState(normalizedEvents);
  const outputSummary = deriveOutputSummary(params.task, statusProjectionEvents);
  const files = deriveFiles(
    normalizedEvents,
    params.workspace,
    outputSummary,
    Boolean(
      params.task?.agentConfig?.executionEnvironment ||
      params.task?.agentConfig?.executionEnvironmentBinding,
    ),
  );
  const toolUsage = deriveToolUsage(normalizedEvents);
  const referencedFiles = deriveReferencedFiles(normalizedEvents);
  const usedToolNames = deriveUsedToolNames(normalizedEvents);
  const latestVisibleTaskEvent = getLatestVisibleTaskEvent(baseTimelineItems, dedupedLiveEvents);
  const activityGroups = deriveActivityGroups({
    timelineItems: baseTimelineItems,
    fallbackEvents: statusProjectionEvents,
    planSteps,
    task: params.task,
    isReplayMode: params.isReplayMode,
  });
  const outcomeMetrics = deriveTaskImpactMetrics({
    events: statusProjectionEvents,
    outputSummary,
    taskStatus: params.task?.status,
  });
  const taskStatusStrip = deriveTaskStatusStrip({
    task: params.task,
    events: statusProjectionEvents,
    planSteps,
    activityGroups,
    outcomeMetrics,
    outputSummary,
    retryEvents: params.rawEvents,
  });

  return {
    projectionMode,
    rawEventCount: params.rawEvents.length,
    // Keep the normalized event stream complete for collaboration chrome and
    // diagnostics. Bot-only transcript filtering belongs to filteredEvents;
    // otherwise the header would lose its handoff receipts altogether.
    normalizedEvents,
    filteredEvents: dedupedLiveEvents,
    liveEvents: dedupedLiveEvents,
    inspectOnlyEvents,
    debugOnlyEvents,
    parallelGroupProjection,
    parallelGroupsByAnchorEventId: parallelGroupProjection.groupsByAnchorEventId,
    suppressedParallelEventIds,
    toolCallPairing,
    baseTimelineItems,
    commandOutputSessions,
    planSteps,
    checklistState,
    files,
    outputSummary,
    toolUsage,
    referencedFiles,
    usedToolNames,
    latestVisibleTaskEvent,
    activityGroups,
    taskStatusStrip,
    outcomeMetrics,
  };
}

/**
 * Reconcile a shared projection after the selected task has been hydrated.
 *
 * The app-level projection can be created from a lightweight task-list row
 * before the selected Bot conversation's full agent configuration arrives.
 * Re-projecting the normalized stream at the Bot surface keeps the shared
 * activity model intact while ensuring Bot-only transcript filtering (notably
 * duplicate assistant coordination messages) is applied to the rendered feed.
 */
export function reconcileBotConversationSharedTaskEventUi(
  shared: SharedTaskEventUiState | null | undefined,
  params: {
    task: Task | null | undefined;
    workspace?: Workspace | null;
    isReplayMode?: boolean;
  },
): SharedTaskEventUiState | null {
  if (!shared || params.task?.agentConfig?.botConversation !== true) {
    return shared ?? null;
  }

  return deriveSharedTaskEventUiState({
    rawEvents: shared.normalizedEvents,
    task: params.task,
    workspace: params.workspace,
    verboseSteps: false,
    projectionMode: shared.projectionMode,
    isReplayMode: params.isReplayMode,
  });
}
