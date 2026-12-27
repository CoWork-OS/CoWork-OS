import { classifyRunOutcome, type RunSnapshot } from "./run-outcome";
import { canRespondToTaskRequest, describeOutcomeFollowUp } from "./run-outcome-presentation";
import type { Task, TaskEvent } from "./types";
import {
  compareBotHandoffEventOrder,
  getCurrentBotHandoffScope,
  getPendingBotHandoff,
  isBotHandoffMessageDelivered,
  isBotHandoffEventInScope,
} from "./bot-handoff";

/**
 * Read-side lifecycle projection for persistent Bot conversations.
 *
 * Task/TaskEvent remain the compatibility source of truth. This projection is
 * deliberately pure so the renderer, CLI, and future control-plane surfaces
 * can agree on the same human-facing vocabulary without parsing prose.
 */
export type BotConversationState =
  | "ready"
  | "working"
  | "waiting"
  | "needs_input"
  | "completed"
  | "partial"
  | "failed";

export type BotHandoffState =
  | "accepted"
  | "queued"
  | "started"
  | "delivered"
  | "failed"
  | "quarantined";

export interface BotHandoffProjection {
  id: string;
  state: BotHandoffState;
  senderLabel: string;
  recipientLabel: string;
  targetTaskId?: string;
  preview: string;
  timestamp: number;
  messageId?: string;
  correlationId?: string;
  replyState?: "pending" | "received" | "timed_out";
  replyMessageId?: string;
  isReply?: boolean;
  error?: string;
}

export type BotAttentionDetailSource = "system" | "external";

export interface BotAttentionProjection {
  kind: "input" | "blocked" | "failed" | "delivery";
  title: string;
  detail: string;
  handoffId?: string;
  /** Where detail came from: system fallback copy or an external message. */
  detailSource?: BotAttentionDetailSource;
}

export interface BotOutcomeProjection {
  state: "completed" | "partial" | "failed";
  summary: string;
}

export type BotTeammateState = "working" | "waiting" | "needs_input" | "completed" | "failed";

export interface BotTeammateProjection {
  id: string;
  label: string;
  state: BotTeammateState;
  detail: string;
}

export interface BotConversationProjection {
  state: BotConversationState;
  stateLabel: string;
  stateDetail: string;
  activityLabel: string;
  lastActivityAt: number;
  collaborators: string[];
  teammates: BotTeammateProjection[];
  collaborationSummary: string;
  handoffs: BotHandoffProjection[];
  attention: BotAttentionProjection | null;
  outcome: BotOutcomeProjection | null;
}

/** Minimal durable projection retained for bot roster rows. */
export type BotConversationRosterProjection = Pick<
  BotConversationProjection,
  "state" | "activityLabel" | "lastActivityAt"
>;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(payload: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return "";
}

function readTimestamp(event: TaskEvent): number {
  const payload = asRecord(event.payload);
  const candidates = [
    payload.timestamp,
    payload.acceptedAt,
    payload.queuedAt,
    payload.startedAt,
    payload.deliveredAt,
    payload.failedAt,
    payload.quarantinedAt,
    payload.repliedAt,
    payload.replyTimedOutAt,
  ].filter(
    (candidate): candidate is number => typeof candidate === "number" && Number.isFinite(candidate),
  );
  return Math.max(event.timestamp || event.ts || 0, ...candidates);
}

function compareEventOrder(left: TaskEvent, right: TaskEvent): number {
  const timestampDifference = readTimestamp(left) - readTimestamp(right);
  if (timestampDifference !== 0) return timestampDifference;
  if (left.taskId !== right.taskId) return 0;
  if (typeof left.seq === "number" && typeof right.seq === "number") {
    return left.seq - right.seq;
  }
  return 0;
}

function getEventType(event: TaskEvent): string {
  return typeof event.legacyType === "string" ? event.legacyType : event.type;
}

function isDeliveredAgentInbound(event: TaskEvent, payload: Record<string, unknown>): boolean {
  return (
    getEventType(event) === "user_message" &&
    payload.messageSource === "agent" &&
    payload.deliveryMode === "message" &&
    isBotHandoffMessageDelivered(payload)
  );
}

function isCorrelatedReplyMessage(payload: Record<string, unknown>): boolean {
  const inReplyToMessageId = readString(payload, "inReplyToMessageId", "in_reply_to_message_id");
  const inReplyToTaskId = readString(payload, "inReplyToTaskId", "in_reply_to_task_id");
  const targetTaskId = readString(payload, "targetTaskId", "target_task_id");
  return Boolean(inReplyToMessageId && inReplyToTaskId && inReplyToTaskId === targetTaskId);
}

function cleanPreview(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= 160) return normalized;
  return `${normalized.slice(0, 157).trimEnd()}…`;
}

function stripMarkdownForOutcome(value: string): string {
  return value
    .replace(/\\([\\`*_[\]{}()#+.!~-])/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)\n]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/```[ \t]*[A-Za-z0-9_+-]*[ \t]*(?:\r?\n|$)/g, "")
    .replace(/```/g, "")
    .replace(/(^|\n)\s{0,3}(?:[-+*]|\d+[.)])\s+/gm, "$1")
    .replace(/(^|\n)\s{0,3}>\s?/gm, "$1")
    .replace(/(^|\n)\s{0,3}(?:([-*_])\s*){3,}(?=\n|$)/gm, "$1")
    .replace(/(^|[\s])#{1,6}(?=[\s]|$)/g, "$1")
    .replace(/(\*\*|__)([\s\S]*?)\1/g, "$2")
    .replace(/~~([\s\S]*?)~~/g, "$1")
    .replace(/(^|[^\p{L}\p{N}])([*_])(?=\S)([\s\S]*?\S)\2(?=$|[^\p{L}\p{N}])/gu, "$1$3")
    .replace(/(^|[\s([{])[*_~`]+(?=\S)/g, "$1")
    .replace(/[*_~`]+(?=$|[\s)\]}.,!?;:])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanOutcomeSummary(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  try {
    const parsed = JSON.parse(normalized) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return cleanPreview(stripMarkdownForOutcome(value));
    }
    const status = parsed.deliveryStatus ?? parsed.delivery_status ?? parsed.status;
    const messageId = parsed.messageId ?? parsed.message_id;
    if (typeof status !== "string" || (typeof messageId !== "string" && parsed.success !== true)) {
      return cleanPreview(stripMarkdownForOutcome(value));
    }
    if (status === "failed" || parsed.success === false) {
      return cleanPreview(
        stripMarkdownForOutcome(
          typeof parsed.error === "string" ? parsed.error : "Message delivery failed",
        ),
      );
    }
    if (status === "queued") return "Message queued for the next turn";
    if (status === "started") return "Message started on the next turn";
    if (status === "delivered") return "Message delivered";
    if (status === "quarantined") return "Message quarantined for recovery";
    return "Message accepted";
  } catch {
    return cleanPreview(stripMarkdownForOutcome(value));
  }
}

function normalizeHandoffState(value: unknown): BotHandoffState {
  if (
    value === "accepted" ||
    value === "queued" ||
    value === "started" ||
    value === "delivered" ||
    value === "failed" ||
    value === "quarantined"
  ) {
    return value;
  }
  return "accepted";
}

function stateFromTask(task: RunSnapshot): BotConversationState {
  switch (classifyRunOutcome(task).kind) {
    case "verified":
      return "completed";
    case "needs_action":
    case "partial":
    case "legacy":
      return "partial";
    case "waiting":
      return canRespondToTaskRequest(task) ? "needs_input" : "working";
    case "interrupted":
      return "needs_input";
    case "active":
      return "working";
    default:
      return "failed";
  }
}

const WAITING_FOR_REPLY_RE =
  /^waiting for .+? to reply(?: before finishing this conversation)?\.?$/i;

/** A bot conversation stopped to wait for a teammate's reply, as its error records it. */
export function hasWaitingForReplyError(error: unknown): boolean {
  return typeof error === "string" && WAITING_FOR_REPLY_RE.test(error.replace(/\s+/g, " ").trim());
}

function teammateStateFromTask(task: RunSnapshot & Pick<Task, "error">): BotTeammateState {
  const state = stateFromTask(task);
  if (state === "completed" || state === "failed") return state;
  if (state === "partial") return "needs_input";
  if (state === "needs_input") return hasWaitingForReplyError(task.error) ? "waiting" : state;
  return "working";
}

function getTeammateDetail(state: BotTeammateState): string {
  switch (state) {
    case "working":
      return "Working";
    case "waiting":
      return "Waiting for a reply";
    case "needs_input":
      return "Needs attention";
    case "completed":
      return "Finished";
    case "failed":
      return "Needs recovery";
  }
}

function buildCollaborationSummary(teammates: BotTeammateProjection[]): string {
  if (teammates.length === 0) return "No teammates involved";
  const counts = new Map<BotTeammateState, number>();
  for (const teammate of teammates) {
    counts.set(teammate.state, (counts.get(teammate.state) || 0) + 1);
  }
  const parts = [`${teammates.length} teammate${teammates.length === 1 ? "" : "s"}`];
  const labels: Array<[BotTeammateState, string]> = [
    ["working", "working"],
    ["waiting", "waiting"],
    ["needs_input", "needs attention"],
    ["completed", "finished"],
    ["failed", "failed"],
  ];
  for (const [state, label] of labels) {
    const count = counts.get(state) || 0;
    if (count > 0) parts.push(`${count} ${label}`);
  }
  return parts.join(" · ");
}

function getStateLabel(state: BotConversationState): string {
  switch (state) {
    case "working":
      return "Working with the team";
    case "waiting":
      return "Waiting on a teammate";
    case "needs_input":
      return "Needs your input";
    case "completed":
      return "Finished";
    case "partial":
      return "Partial result";
    case "failed":
      return "Couldn’t finish";
    default:
      return "Ready for another message";
  }
}

function getStateToneDetail(state: BotConversationState): string {
  switch (state) {
    case "working":
      return "The team is working on the latest request.";
    case "waiting":
      return "A teammate has the next turn.";
    case "needs_input":
      return "Review the blocker before the team continues.";
    case "completed":
      return "The latest request has a result ready to review.";
    case "partial":
      return "Progress was preserved, but the request did not reach verified success.";
    case "failed":
      return "Open the activity details to see what needs recovery.";
    default:
      return "Send another request whenever you’re ready.";
  }
}

function getActivityLabel(
  event: TaskEvent,
  fallbackBotName: string,
  childTasks: readonly (RunSnapshot & { id: string })[],
): string {
  const payload = asRecord(event.payload);
  const type = getEventType(event);
  const recipient =
    readString(payload, "recipientLabel", "recipient", "targetLabel") || "a teammate";
  const agent =
    readString(payload, "childAgentLabel", "childTaskTitle", "agentLabel", "senderLabel") ||
    fallbackBotName;

  if (type === "agent_message") {
    if (payload.replyStatus === "received") return `Reply received from ${recipient}`;
    const state = normalizeHandoffState(
      payload.deliveryStatus ?? payload.delivery_status ?? payload.status,
    );
    if (isCorrelatedReplyMessage(payload)) {
      if (state === "failed" || state === "quarantined") return `Couldn’t reply to ${recipient}`;
      if (state === "queued") return `Reply queued for ${recipient}`;
      if (state === "started") return `Reply started for ${recipient}`;
      if (state === "delivered") return `Reply delivered to ${recipient}`;
      return `Reply accepted for ${recipient}`;
    }
    if (payload.replyStatus === "timed_out") {
      return `No reply from ${recipient}; partial result available`;
    }
    if (state === "failed" || state === "quarantined") return `Couldn’t message ${recipient}`;
    if (state === "queued") return `Message queued for ${recipient}`;
    if (state === "started") return `Message started for ${recipient}`;
    if (state === "delivered") {
      if (payload.replyStatus === "pending") {
        return `Message delivered to ${recipient}; waiting for a reply`;
      }
      return `Message delivered to ${recipient}`;
    }
    return `Messaging ${recipient}`;
  }
  if (type === "agent_spawn_requested") return `Asking ${agent}`;
  if (type === "agent_spawned") return `${agent} is starting`;
  if (type === "agent_completed") {
    const childId = readString(payload, "childTaskId", "child_task_id") || event.taskId;
    const child = childTasks.find((row) => row.id === childId);
    if (!child) return `${agent} reported back`;
    const outcome = classifyRunOutcome(child);
    return outcome.successful ? `${agent} finished` : `${agent} · ${outcome.label}`;
  }
  if (type === "agent_failed") return `${agent} needs recovery`;
  if (type === "agent_follow_up_scheduled") return `Follow-up queued for ${recipient}`;
  if (type === "agent_follow_up_started") return `Follow-up started for ${recipient}`;
  return "Team activity updated";
}

function getAttention(
  task: Pick<Task, "status" | "error">,
  handoffs: BotHandoffProjection[],
  latestAgentEvent?: TaskEvent,
  scopeStart?: number,
): { attention: BotAttentionProjection | null; detailSource?: BotAttentionDetailSource } {
  const scopedHandoffs = handoffs.filter(
    (handoff) => scopeStart === undefined || handoff.timestamp >= scopeStart,
  );
  // Handoffs are normally projected in event order, but keeping the newest
  // actionable receipt first prevents an older pending message from masking a
  // later delivery failure or reply timeout.
  const recentHandoffs = [...scopedHandoffs]
    .reverse()
    .sort((left, right) => right.timestamp - left.timestamp);
  const taskError = typeof task.error === "string" ? cleanPreview(task.error) : "";
  const waitingHandoff = recentHandoffs.find(
    (handoff) =>
      !handoff.isReply &&
      (handoff.state === "accepted" ||
        handoff.state === "queued" ||
        handoff.state === "started" ||
        handoff.state === "delivered") &&
      (handoff.replyState === undefined || handoff.replyState === "pending"),
  );
  const failedHandoff = recentHandoffs.find(
    (handoff) =>
      handoff.state === "failed" &&
      handoff.replyState !== "received" &&
      handoff.replyState !== "timed_out",
  );
  const timedOutHandoff = recentHandoffs.find(
    (handoff) => !handoff.isReply && handoff.replyState === "timed_out",
  );
  const latestActionableHandoff = recentHandoffs.find(
    (handoff) =>
      (handoff.state === "failed" &&
        handoff.replyState !== "received" &&
        handoff.replyState !== "timed_out") ||
      (!handoff.isReply && handoff.replyState === "timed_out") ||
      handoff === waitingHandoff,
  );
  if (latestActionableHandoff?.state === "failed") {
    return {
      attention: {
        kind: "delivery",
        title: `Message to ${latestActionableHandoff.recipientLabel} failed`,
        detail: latestActionableHandoff.error || "Retry the handoff or choose another teammate.",
        handoffId: latestActionableHandoff.id,
      },
      detailSource: latestActionableHandoff.error ? "external" : "system",
    };
  }
  if (latestActionableHandoff?.replyState === "timed_out") {
    return {
      attention: {
        kind: "delivery",
        title: `No reply from ${latestActionableHandoff.recipientLabel}`,
        detail: "The team kept the partial result so you can review it or retry the handoff.",
        handoffId: latestActionableHandoff.id,
      },
      detailSource: "system",
    };
  }
  if (
    waitingHandoff &&
    (task.status === "blocked" || task.status === "paused" || task.status === "interrupted")
  ) {
    return {
      attention: {
        kind: "blocked",
        title: `Waiting on ${waitingHandoff.recipientLabel}`,
        detail: "The teammate has the task. The conversation will continue when its reply arrives.",
        handoffId: waitingHandoff.id,
      },
      detailSource: "system",
    };
  }
  if (failedHandoff) {
    return {
      attention: {
        kind: "delivery",
        title: `Message to ${failedHandoff.recipientLabel} failed`,
        detail: failedHandoff.error || "Retry the handoff or choose another teammate.",
        handoffId: failedHandoff.id,
      },
      detailSource: failedHandoff.error ? "external" : "system",
    };
  }
  if (task.status === "failed" || taskError) {
    return {
      attention: {
        kind: "failed",
        title: "The bot could not finish",
        detail: taskError || "Review the activity details and retry the request.",
      },
      detailSource: taskError ? "external" : "system",
    };
  }
  if (task.status === "blocked" || task.status === "paused" || task.status === "interrupted") {
    return {
      attention: {
        kind: "input",
        title: "The team is waiting for you",
        detail: "Provide the missing decision or resume the conversation to continue.",
      },
      detailSource: "system",
    };
  }
  if (timedOutHandoff) {
    return {
      attention: {
        kind: "delivery",
        title: `No reply from ${timedOutHandoff.recipientLabel}`,
        detail: "The team kept the partial result so you can review it or retry the handoff.",
        handoffId: timedOutHandoff.id,
      },
      detailSource: "system",
    };
  }
  if (latestAgentEvent && getEventType(latestAgentEvent) === "agent_failed") {
    const payload = asRecord(latestAgentEvent.payload);
    const eventDetail = cleanPreview(readString(payload, "error", "message"));
    return {
      attention: {
        kind: "failed",
        title: "A teammate needs recovery",
        detail: eventDetail || "Review the teammate result.",
      },
      detailSource: eventDetail ? "external" : "system",
    };
  }
  return { attention: null };
}

/** Derive a compact, human-facing collaboration state from durable events. */
/**
 * A bot chat goes back to "pending" after each reply while it waits for the next
 * message. Once the latest message has its answer the bot is idle, not working.
 */
function latestMessageAnswered(events: TaskEvent[]): boolean {
  const ordered = [...events].sort(compareEventOrder);
  let latestUserMessage = -1;
  ordered.forEach((event, index) => {
    if (getEventType(event) === "user_message") latestUserMessage = index;
  });
  if (latestUserMessage < 0) return false;
  return ordered
    .slice(latestUserMessage + 1)
    .some((event) =>
      ["assistant_message", "follow_up_completed", "task_completed"].includes(getEventType(event)),
    );
}

export function deriveBotConversationProjection(input: {
  task: RunSnapshot & Pick<Task, "status" | "error" | "resultSummary"> & { id?: string };
  botName?: string;
  events?: TaskEvent[];
  childTasks?: Array<
    RunSnapshot &
      Pick<Task, "id" | "title" | "status" | "assignedAgentRoleId"> &
      Partial<Pick<Task, "createdAt">> &
      Partial<Pick<Task, "error" | "resultSummary">>
  >;
  childEvents?: TaskEvent[];
}): BotConversationProjection {
  const botName = cleanPreview(input.botName || "Bot") || "Bot";
  const eventTypes = [
    "user_message",
    "agent_message",
    "agent_spawn_requested",
    "agent_spawned",
    "agent_completed",
    "agent_failed",
    "agent_follow_up_scheduled",
    "agent_follow_up_started",
  ];
  const parentEvents = [...(input.events || [])]
    .filter((event) => eventTypes.includes(getEventType(event)))
    .sort(compareEventOrder);
  const childEvents = [...(input.childEvents || [])]
    .filter((event) => eventTypes.includes(getEventType(event)))
    .sort(compareEventOrder);
  const allEvents = [...parentEvents, ...childEvents].sort(compareEventOrder);
  const handoffScope = getCurrentBotHandoffScope(input.events || []);
  const handoffScopeStart = handoffScope?.sinceTimestamp;
  const scopedChildTasks = (input.childTasks || []).filter((childTask) => {
    if (handoffScopeStart === undefined) return true;
    if (typeof childTask.createdAt === "number") {
      return childTask.createdAt >= handoffScopeStart;
    }
    return childEvents.some(
      (event) => event.taskId === childTask.id && isBotHandoffEventInScope(event, handoffScope),
    );
  });
  const scopedChildTaskIds = new Set(scopedChildTasks.map((childTask) => childTask.id));
  const scopedChildEvents = childEvents.filter(
    (event) =>
      scopedChildTaskIds.has(event.taskId) && isBotHandoffEventInScope(event, handoffScope),
  );

  const handoffByKey = new Map<string, BotHandoffProjection>();
  const collaboratorSet = new Set<string>();
  const latestCollaborationEvent = [...parentEvents, ...scopedChildEvents]
    .sort(compareEventOrder)
    .reverse()
    .find(
      (event) =>
        getEventType(event) !== "user_message" && isBotHandoffEventInScope(event, handoffScope),
    );
  const repliesByMessageId = new Map<string, { messageId: string; replyTaskId?: string }>();
  const receiverReplies = parentEvents
    .filter((event) => getEventType(event) === "user_message")
    .map((event) => {
      const payload = asRecord(event.payload);
      if (!isDeliveredAgentInbound(event, payload)) return null;
      const senderTaskId = readString(payload, "senderTaskId", "sender_task_id");
      if (!senderTaskId) return null;
      return {
        messageId: readString(payload, "messageId", "message_id") || event.id,
        senderTaskId,
        event,
      };
    })
    .filter(
      (reply): reply is { messageId: string; senderTaskId: string; event: TaskEvent } =>
        reply !== null,
    );
  const claimedReceiverReplyIds = new Set<string>();
  const inferredRepliesByHandoffKey = new Map<
    string,
    { messageId: string; replyTaskId?: string }
  >();

  for (const event of childEvents) {
    if (getEventType(event) !== "agent_message") continue;
    const payload = asRecord(event.payload);
    if (payload.deliveryMode !== "message") continue;
    if (!isBotHandoffMessageDelivered(payload)) continue;
    const originalMessageId = readString(payload, "inReplyToMessageId");
    if (!originalMessageId) continue;
    const targetTaskId = readString(payload, "targetTaskId");
    if (input.task.id && targetTaskId && targetTaskId !== input.task.id) continue;
    const replyMessageId = readString(payload, "messageId", "message_id");
    if (replyMessageId) {
      repliesByMessageId.set(originalMessageId, {
        messageId: replyMessageId,
        ...(event.taskId ? { replyTaskId: event.taskId } : {}),
      });
    }
  }

  for (const childTask of scopedChildTasks) {
    const label = cleanPreview(childTask.title);
    if (label) collaboratorSet.add(label);
  }

  for (const event of allEvents) {
    const payload = asRecord(event.payload);
    const senderLabel = readString(payload, "senderLabel", "sender") || botName;
    const recipientLabel = readString(payload, "recipientLabel", "recipient", "targetLabel");
    const childLabel = readString(payload, "childAgentLabel", "childTaskTitle", "agentLabel");
    const isCurrentTurnEvent = isBotHandoffEventInScope(event, handoffScope);
    if (isCurrentTurnEvent) {
      if (
        senderLabel !== botName &&
        (getEventType(event) !== "user_message" ||
          payload.messageSource !== "agent" ||
          isDeliveredAgentInbound(event, payload))
      ) {
        collaboratorSet.add(senderLabel);
      }
      if (recipientLabel) collaboratorSet.add(recipientLabel);
      if (childLabel) collaboratorSet.add(childLabel);
    }

    // A child message addressed to the current conversation is the reply to
    // an existing handoff, not a second outbound request for this header.
    if (getEventType(event) !== "agent_message") {
      continue;
    }
    const messageId = readString(payload, "messageId", "message_id");
    const correlationId = readString(payload, "correlationId", "correlation_id") || messageId;
    const handoffKey = messageId || correlationId || event.id;
    const directReply = messageId ? repliesByMessageId.get(messageId) : undefined;
    const targetTaskId = readString(payload, "targetTaskId", "target_task_id");
    const isReply = isCorrelatedReplyMessage(payload);
    const inferredReply =
      inferredRepliesByHandoffKey.get(handoffKey) ||
      (targetTaskId
        ? receiverReplies.find(
            (reply) =>
              reply.senderTaskId === targetTaskId &&
              !claimedReceiverReplyIds.has(reply.messageId) &&
              compareBotHandoffEventOrder(reply.event, event) >= 0,
          )
        : undefined);
    if (inferredReply && !inferredRepliesByHandoffKey.has(handoffKey)) {
      claimedReceiverReplyIds.add(inferredReply.messageId);
      inferredRepliesByHandoffKey.set(handoffKey, {
        messageId: inferredReply.messageId,
      });
    }
    const correlatedReply = directReply || inferredReply;

    // The collaboration header represents the active turn. Older handoffs
    // remain in the durable transcript, but may stay visible when their
    // correlated reply is part of the active turn so the exchange remains
    // understandable. Stale unresolved handoffs must not reappear or inflate
    // the current turn's handoff count.
    if (!isCurrentTurnEvent && !correlatedReply) continue;

    // A child message addressed to the current conversation is the reply to
    // an existing handoff, not a second outbound request for this header.
    if (
      childEvents.includes(event) &&
      input.task.id &&
      readString(payload, "targetTaskId") === input.task.id
    ) {
      continue;
    }
    const replyState: BotHandoffProjection["replyState"] = correlatedReply
      ? "received"
      : payload.replyStatus === "pending" || payload.replyStatus === "received"
        ? payload.replyStatus
        : payload.replyStatus === "timed_out"
          ? "timed_out"
          : undefined;
    const handoff: BotHandoffProjection = {
      id: handoffKey,
      state: normalizeHandoffState(
        payload.deliveryStatus ?? payload.delivery_status ?? payload.status,
      ),
      senderLabel,
      recipientLabel: recipientLabel || "teammate",
      ...(targetTaskId ? { targetTaskId } : {}),
      preview: cleanPreview(readString(payload, "message")),
      timestamp: readTimestamp(event),
      ...(messageId ? { messageId } : {}),
      ...(correlationId ? { correlationId } : {}),
      ...(replyState ? { replyState } : {}),
      ...(isReply ? { isReply: true } : {}),
      ...(readString(payload, "replyMessageId") || correlatedReply?.messageId
        ? {
            replyMessageId: readString(payload, "replyMessageId") || correlatedReply?.messageId,
          }
        : {}),
      ...(readString(payload, "error")
        ? { error: cleanPreview(readString(payload, "error")) }
        : {}),
    };
    handoffByKey.set(handoffKey, handoff);
  }

  const handoffs = [...handoffByKey.values()];

  const hasActivity = parentEvents.length > 0 || childEvents.length > 0 || handoffs.length > 0;
  const baseState =
    (!hasActivity && (input.task.status === "pending" || input.task.status === "queued")) ||
    (input.task.status === "pending" && latestMessageAnswered(input.events || []))
      ? "ready"
      : stateFromTask(input.task);
  const pendingBotHandoff = getPendingBotHandoff(input.events || [], handoffScope);
  const hasScopedPendingHandoff = handoffs.some(
    (handoff) =>
      !handoff.isReply &&
      (handoffScopeStart === undefined || handoff.timestamp >= handoffScopeStart) &&
      (handoff.state === "accepted" ||
        handoff.state === "queued" ||
        handoff.state === "started" ||
        handoff.state === "delivered") &&
      (handoff.replyState === undefined || handoff.replyState === "pending"),
  );
  const result = classifyRunOutcome(input.task);
  const guidance = describeOutcomeFollowUp(input.task, result);
  const automaticWait = result.kind === "waiting" && !canRespondToTaskRequest(input.task);
  const isWaitingOnHandoff = Boolean(pendingBotHandoff) || hasScopedPendingHandoff;
  const state: BotConversationState =
    result.exitCode === null && !automaticWait && isWaitingOnHandoff ? "waiting" : baseState;
  const latestParentEvent = parentEvents[parentEvents.length - 1];
  // `handoffs` already excludes stale messages unless they have a correlated
  // reply. Keep a replied handoff visible even when its receiver receipt is
  // newer than the handoff and therefore defines the active scope boundary.
  const latestHandoff = [...handoffs].reverse()[0];
  const latestActivityAt = Math.max(
    latestParentEvent ? readTimestamp(latestParentEvent) : 0,
    latestCollaborationEvent ? readTimestamp(latestCollaborationEvent) : 0,
    latestHandoff?.timestamp || 0,
  );
  const attentionResult =
    result.nextAction === "reconcile"
      ? {
          attention: { kind: "blocked" as const, title: "Check the result", detail: guidance },
          detailSource: "system" as const,
        }
      : automaticWait || result.kind === "cancelled"
        ? { attention: null }
        : getAttention(input.task, handoffs, latestCollaborationEvent, handoffScopeStart);
  const attention = attentionResult.attention
    ? Object.defineProperty(attentionResult.attention, "detailSource", {
        value: attentionResult.detailSource,
        enumerable: false,
        configurable: true,
      })
    : null;
  const teammates = scopedChildTasks.map((childTask) => {
    const childState = teammateStateFromTask(childTask);
    const childResult = classifyRunOutcome(childTask);
    const detail =
      (childResult.exitCode !== null && !childResult.successful) ||
      (childResult.kind === "waiting" && !canRespondToTaskRequest(childTask))
        ? childResult.label
        : getTeammateDetail(childState);
    return {
      id: childTask.id,
      label: cleanPreview(childTask.title) || "Teammate",
      state: childState,
      detail,
    } satisfies BotTeammateProjection;
  });
  const resultSummary = cleanOutcomeSummary(input.task.resultSummary || "");
  const outcome =
    state === "partial"
      ? {
          state: "partial" as const,
          summary: resultSummary || guidance || result.label,
        }
      : state === "completed" && resultSummary
        ? { state: "completed" as const, summary: resultSummary }
        : state === "failed"
          ? {
              state: "failed" as const,
              summary: resultSummary || guidance || attention?.detail || result.label,
            }
          : null;

  return {
    state,
    stateLabel: result.exitCode !== null || automaticWait ? result.label : getStateLabel(state),
    stateDetail: automaticWait
      ? input.task.outcomeReason === "cancelling"
        ? "Waiting for work to stop."
        : "Checking the available work."
      : result.kind === "cancelled" && !guidance
        ? "This run was cancelled."
        : guidance || getStateToneDetail(state),
    activityLabel:
      automaticWait || (result.exitCode !== null && !result.successful)
        ? guidance || result.label
        : latestHandoff?.replyState === "received"
          ? `Reply received from ${latestHandoff.recipientLabel}`
          : latestHandoff?.replyState === "timed_out"
            ? `No reply from ${latestHandoff.recipientLabel}; partial result available`
            : latestCollaborationEvent
              ? getActivityLabel(latestCollaborationEvent, botName, scopedChildTasks)
              : state === "waiting"
                ? "Waiting for a teammate"
                : stateDetailForState(state),
    lastActivityAt: latestActivityAt,
    collaborators: [...collaboratorSet].filter((label) => label !== botName).slice(0, 6),
    teammates,
    collaborationSummary: buildCollaborationSummary(teammates),
    handoffs: handoffs.slice(-8).reverse(),
    attention,
    outcome,
  };
}

function stateDetailForState(state: BotConversationState): string {
  switch (state) {
    case "working":
      return "Working on the latest request";
    case "waiting":
      return "Waiting for a teammate reply";
    case "completed":
      return "Your latest result is ready";
    case "failed":
      return "Review the recovery details";
    case "needs_input":
      return "Waiting for your decision";
    default:
      return "Ready when you are";
  }
}
