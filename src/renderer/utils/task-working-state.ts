import { getTaskEventStatus } from "../../shared/task-event-status-map";
import { isIdleFork } from "../../shared/task-status";
import { checkoutHold } from "../../shared/checkout-continuation";
import type { EventType, Task, TaskEvent } from "../../shared/types";
import {
  deriveApprovalEventState,
  isApprovalRequestResolvedAtEmission,
} from "./approval-event-state";
import { getEffectiveTaskEventType } from "./task-event-compat";

const ACTIVE_WORK_SIGNAL_WINDOW_MS = 30_000;

/**
 * Explain the holds enforced by assertFollowUpAdmission before the composer attempts
 * delivery. A normal pause accepts a reply, and Stop permits a fresh user message.
 * The host still checks the current run identity and revision at delivery time.
 */
export function getFollowUpHold(
  task:
    | Pick<Task, "status" | "outcomeReason" | "terminalStatus" | "worktreeStatus">
    | null
    | undefined,
): string | null {
  if (!task) return null;
  const checkout = checkoutHold(task);
  // The host serializes an explicit follow-up behind its live auto-commit.
  // Checks and all other holds still require a new action by the user.
  if (
    checkout &&
    (task.worktreeStatus !== "committing" || task.outcomeReason === "worktree_check_pending")
  )
    return checkout;
  if (task.outcomeReason === "cancelling") return "Wait for the task to stop before sending.";
  if (
    task.outcomeReason === "tool_outcome_unknown" ||
    task.outcomeReason === "ledger_unavailable"
  ) {
    return "Review the outstanding changes before sending.";
  }
  if (task.status === "interrupted")
    return "Resume or discard the interrupted turn before sending.";
  if (task.terminalStatus === "awaiting_verification")
    return "Wait for verification to finish before sending.";
  return null;
}

/** Once a live turn takes over or stops, the optimistic fullscreen indicator is finished. */
export function hasArtifactFollowUpSettled(
  events: readonly TaskEvent[],
  taskId: string | undefined,
  startedAt: number,
): boolean {
  return events.some((event) => {
    if (event.taskId !== taskId || event.timestamp < startedAt) return false;
    const type = getEffectiveTaskEventType(event);
    const status = getTaskEventStatus(type, event.payload);
    return (
      TERMINAL_WORK_EVENT_TYPES.has(type) ||
      type === "task_interrupted" ||
      type === "input_request_created" ||
      type === "error" ||
      status === "paused" ||
      status === "blocked" ||
      status === "failed" ||
      status === "interrupted" ||
      status === "cancelled" ||
      status === "completed"
    );
  });
}

const ACTIVE_WORK_EVENT_TYPES: EventType[] = [
  "executing",
  "step_started",
  "step_completed",
  "progress_update",
  "tool_call",
  "tool_result",
  "verification_started",
  "retry_started",
  "llm_streaming",
];

const TERMINAL_WORK_EVENT_TYPES: ReadonlySet<string> = new Set([
  "task_paused",
  "approval_requested",
  "task_completed",
  "task_cancelled",
  "follow_up_completed",
  "follow_up_failed",
]);

function isBotChatConversation(task: Task): boolean {
  return task.agentConfig?.botConversation === true;
}

/**
 * Bot conversations intentionally return their persistent task row to
 * `pending` after each turn so the next message can reuse it. A live event
 * stream can still miss the synthetic `follow_up_completed` marker during a
 * renderer refresh, while the assistant reply is already visible. Treat the
 * reply as the end of that chat turn when it follows the latest user message;
 * a newer user message or active signal keeps the composer working.
 */
function hasCompletedBotChatTurn(task: Task, events: TaskEvent[]): boolean {
  if (!isBotChatConversation(task)) return false;

  let latestUserTimestamp = -Infinity;
  let latestAssistantTimestamp = -Infinity;
  let latestActiveTimestamp = -Infinity;

  for (const event of events) {
    if (event.taskId !== task.id) continue;
    const effectiveType = getEffectiveTaskEventType(event);
    if (effectiveType === "user_message") {
      latestUserTimestamp = Math.max(latestUserTimestamp, event.timestamp);
    } else if (
      effectiveType === "assistant_message" &&
      event.payload?.internal !== true &&
      (typeof event.payload?.message === "string" || typeof event.payload?.content === "string")
    ) {
      latestAssistantTimestamp = Math.max(latestAssistantTimestamp, event.timestamp);
    } else if (isBotChatActiveWorkSignal(event, effectiveType)) {
      latestActiveTimestamp = Math.max(latestActiveTimestamp, event.timestamp);
    }
  }

  return (
    latestAssistantTimestamp > -Infinity &&
    latestAssistantTimestamp >= latestUserTimestamp &&
    latestAssistantTimestamp >= latestActiveTimestamp
  );
}

/**
 * Timeline wrappers are also used for bookkeeping events such as
 * `task_status`, `conversation_snapshot`, and `llm_usage`. Those events are
 * not evidence that a newer bot turn is running, even though the generic
 * working-state policy treats a timeline update as potentially active.
 */
function isBotChatActiveWorkSignal(event: TaskEvent, effectiveType: string): boolean {
  if (
    effectiveType === "user_message" ||
    effectiveType === "assistant_message" ||
    effectiveType === "conversation_snapshot" ||
    effectiveType === "task_status" ||
    effectiveType === "llm_usage" ||
    effectiveType === "log" ||
    TERMINAL_WORK_EVENT_TYPES.has(effectiveType)
  ) {
    return false;
  }
  return isActiveWorkSignal(event, effectiveType);
}

function isActiveWorkSignal(event: TaskEvent, effectiveType: string): boolean {
  const isActiveProgressSignal =
    effectiveType === "progress_update" &&
    (event.payload?.phase === "tool_execution" ||
      event.payload?.state === "active" ||
      event.payload?.heartbeat === true);
  const isTimelineActiveLifecycle =
    event.type === "timeline_group_started" ||
    event.type === "timeline_step_started" ||
    event.type === "timeline_step_updated";
  return (
    isTimelineActiveLifecycle ||
    ACTIVE_WORK_EVENT_TYPES.includes(effectiveType as EventType) ||
    isActiveProgressSignal
  );
}

export function isTaskActivelyWorking(
  task: Task | null | undefined,
  events: TaskEvent[],
  hasActiveChildren: boolean,
  now = Date.now(),
): boolean {
  if (!task) return false;

  if (isIdleFork(task)) {
    return false;
  }

  if (
    (task.status === "pending" || task.status === "queued") &&
    hasCompletedBotChatTurn(task, events)
  ) {
    return false;
  }

  if (task.status === "executing" || task.status === "planning") {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i];
      if (event.taskId !== task.id) continue;
      const effectiveType = getEffectiveTaskEventType(event);
      // The answer ends the wait before the approved work reports anything, and an approval
      // the app gives by itself never waits.
      if (effectiveType === "approval_granted" || effectiveType === "input_request_resolved") {
        return true;
      }
      if (effectiveType === "approval_requested" && isApprovalRequestResolvedAtEmission(event)) {
        continue;
      }
      if (TERMINAL_WORK_EVENT_TYPES.has(effectiveType)) {
        return false;
      }
      if (isActiveWorkSignal(event, effectiveType)) {
        return true;
      }
    }
    return true;
  }

  if (task.status === "completed" && hasActiveChildren) {
    return true;
  }
  if (
    task.status === "interrupted" ||
    task.status === "completed" ||
    task.status === "paused" ||
    task.status === "blocked" ||
    task.status === "failed" ||
    task.status === "cancelled"
  ) {
    return false;
  }

  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.taskId !== task.id) continue;
    const effectiveType = getEffectiveTaskEventType(event);

    if (TERMINAL_WORK_EVENT_TYPES.has(effectiveType)) {
      return false;
    }
    if (isActiveWorkSignal(event, effectiveType)) {
      return now - event.timestamp <= ACTIVE_WORK_SIGNAL_WINDOW_MS;
    }
  }

  return false;
}

/**
 * Whether the latest turn waits for the person's answer to a question or an approval. The
 * answer lets the same turn go on, unlike a reply that ends in a question.
 */
export function isTurnAwaitingAnswer(
  task: Pick<Task, "id" | "status"> | null | undefined,
  events: TaskEvent[],
): boolean {
  if (!task || (task.status !== "paused" && task.status !== "blocked")) return false;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.taskId !== task.id) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "input_request_created") return true;
    if (type === "input_request_resolved" || type === "input_request_dismissed") break;
  }
  return deriveApprovalEventState(events).pendingRequests.some(
    (request) => request.taskId === task.id,
  );
}

export interface LiveProjectionEvents {
  events: TaskEvent[];
  taskId: string | undefined;
  status: Task["status"] | undefined;
}

/** The deferred events, unless they belong to another task or to an earlier status. */
export function selectLiveProjectionEvents(
  current: LiveProjectionEvents,
  deferred: LiveProjectionEvents,
): TaskEvent[] {
  return deferred.taskId === current.taskId && deferred.status === current.status
    ? deferred.events
    : current.events;
}
