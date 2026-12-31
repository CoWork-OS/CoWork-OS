import {
  AWAITING_EVENT_REASON,
  classifyRunOutcome,
  isSubAgentStillRunning,
} from "../../shared/run-outcome";
import {
  canRespondToTaskRequest,
  describeOutcomeFollowUp,
  SUB_AGENT_STILL_RUNNING_LABEL,
} from "../../shared/run-outcome-presentation";
import type {
  ActivityGroupViewModel,
  PlanStep,
  Task,
  TaskEvent,
  TaskImpactMetric,
  TaskOutputSummary,
  TaskStatusStripState,
  TaskStatusStripViewModel,
} from "../../shared/types";
import {
  formatTimelineActivityLabel,
  inferTimelineSubStageLabel,
  isToolBatchLabel,
} from "../../shared/timeline-v2";
import { isVerificationStepDescription } from "../../shared/plan-utils";
import { getEffectiveTaskEventType } from "./task-event-compat";
import { findLatestActivityEvent } from "./task-event-visibility";
import { friendlyToolLaneCompletedLabel, friendlyToolRunningLabel } from "./timeline-tool-labels";
import { selectTaskStatusMetricSlots } from "./task-impact-metrics";
import { deriveApprovalEventState } from "./approval-event-state";
import { isTaskActivelyWorking } from "./task-working-state";
import { isActivityBlockInLatestTurn } from "./task-turn-timing";

interface ActivityBlockSource {
  kind: "action_block";
  blockId: string;
  events: TaskEvent[];
  timestamp: number;
}

interface EventSource {
  kind: "event";
  event: TaskEvent;
}

/** What the files line at the end of a turn already tells, with names instead of a count. */
const FILE_METRICS: ReadonlySet<TaskImpactMetric["kind"]> = new Set([
  "artifacts_created",
  "files_changed",
  "lines_added",
  "lines_removed",
]);

type ActivityProjectionSource = ActivityBlockSource | EventSource;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numericRevision(event: TaskEvent): number | null {
  const payload = asObject(event.payload);
  const plan = asObject(payload.plan);
  for (const value of [payload.revision, payload.revisionNumber, plan.revision]) {
    if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  }
  return null;
}

function compareEventOrder(
  a: { event: TaskEvent; index: number },
  b: { event: TaskEvent; index: number },
): number {
  const aSeq = typeof a.event.seq === "number" ? a.event.seq : null;
  const bSeq = typeof b.event.seq === "number" ? b.event.seq : null;
  if (aSeq !== null && bSeq !== null && aSeq !== bSeq) return aSeq - bSeq;
  if (aSeq !== null && bSeq === null) return -1;
  if (aSeq === null && bSeq !== null) return 1;
  if (a.event.timestamp !== b.event.timestamp) return a.event.timestamp - b.event.timestamp;
  return a.index - b.index;
}

function normalizePlanStep(value: unknown, fallbackId: string): PlanStep | null {
  const step = asObject(value);
  const description =
    typeof step.description === "string"
      ? step.description.trim()
      : typeof step.title === "string"
        ? step.title.trim()
        : "";
  if (!description) return null;
  const status: PlanStep["status"] =
    step.status === "in_progress" ||
    step.status === "completed" ||
    step.status === "failed" ||
    step.status === "skipped"
      ? step.status
      : "pending";
  return {
    ...(step as unknown as PlanStep),
    id: typeof step.id === "string" && step.id.trim() ? step.id.trim() : fallbackId,
    description,
    status,
  };
}

function applyPlanDelta(current: PlanStep[], event: TaskEvent, eventIndex: number): PlanStep[] {
  const payload = asObject(event.payload);
  let next = current.map((step) => ({ ...step }));
  const removedIds = Array.isArray(payload.removedStepIds)
    ? new Set(payload.removedStepIds.filter((id): id is string => typeof id === "string"))
    : new Set<string>();
  if (removedIds.size > 0) next = next.filter((step) => !removedIds.has(step.id));

  if (payload.clearRemaining === true) {
    const activeIndex = next.findIndex((step) => step.status === "in_progress");
    next = next.filter(
      (step, index) => step.status !== "pending" || (activeIndex >= 0 && index <= activeIndex),
    );
  }

  const renamedSteps = asObject(payload.renamedSteps);
  next = next.map((step) => {
    const renamed = renamedSteps[step.id];
    return typeof renamed === "string" && renamed.trim()
      ? { ...step, description: renamed.trim() }
      : step;
  });

  const rawNewSteps = Array.isArray(payload.newSteps) ? payload.newSteps : [];
  const additions = rawNewSteps
    .map((value, index) =>
      normalizePlanStep(
        typeof value === "string" ? { description: value } : value,
        `revision:${event.id || eventIndex}:${index}`,
      ),
    )
    .filter((step): step is PlanStep => Boolean(step));
  if (additions.length > 0) {
    const activeIndex = next.findIndex((step) => step.status === "in_progress");
    if (activeIndex >= 0) next.splice(activeIndex + 1, 0, ...additions);
    else next.push(...additions);
  }
  return next;
}

/**
 * The plan step a step event is about. Tool calls log step events of their own, with the
 * provider's call id as the step id, so those never name a plan step.
 */
export function eventPlanStepId(event: TaskEvent): string {
  if (typeof event.stepId === "string" && event.stepId.startsWith("tool_lane:")) return "";
  const stepId = asObject(asObject(event.payload).step).id;
  if (typeof stepId === "string") return stepId;
  return typeof event.stepId === "string" ? event.stepId : "";
}

/**
 * An event's type for following the plan. While a task runs, the app turns a step's failure into
 * a `timeline_error`; loaded from history, the same event is a `step_failed`. A step that timed
 * out arrives as a `timeline_error` as well.
 */
export function planEventType(event: TaskEvent): string {
  const type = getEffectiveTaskEventType(event);
  if (type !== "timeline_error") return type;
  const original = event.legacyType ?? event.payload?.legacyType;
  // The run goes on with the next step after one that took too long.
  return original === "step_failed" || original === "step_timeout" ? "step_failed" : type;
}

/** The step running now: the one started last, if an earlier one never logged its end. */
export function findRunningPlanStepIndex(steps: PlanStep[]): number {
  let running = -1;
  for (let index = 0; index < steps.length; index += 1) {
    if (steps[index].status !== "in_progress") continue;
    if (running < 0 || (steps[index].startedAt ?? 0) > (steps[running].startedAt ?? 0)) {
      running = index;
    }
  }
  return running;
}

/** Select the newest valid plan definition, then fold only causally newer step state. */
export function deriveRevisionAwarePlanSteps(events: TaskEvent[]): PlanStep[] {
  // Keep the original index for tie breaking and generated step IDs. The bulk of
  // a transcript (messages, tool output, progress) cannot affect the plan.
  const ordered: Array<{ event: TaskEvent; index: number; type: string }> = [];
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const type = planEventType(event);
    if (
      type === "plan_created" ||
      type === "plan_updated" ||
      type === "plan_revised" ||
      type === "step_started" ||
      type === "step_completed" ||
      type === "step_failed" ||
      type === "step_skipped" ||
      (type === "task_resumed" && event.payload?.newRunStarted === true)
    ) {
      ordered.push({ event, index, type });
    }
  }
  ordered.sort(compareEventOrder);
  // A terminal task's follow-up starts a new run. Checkpoint resumes retain the plan.
  let runStart = ordered.length;
  while (runStart > 0 && ordered[runStart - 1].type !== "task_resumed") runStart--;
  let steps: PlanStep[] = [];
  let selectedRevision = -1;
  let selectedOrderIndex = -1;
  let selectedAt = -Infinity;

  for (let orderIndex = runStart; orderIndex < ordered.length; orderIndex += 1) {
    const { event, index, type } = ordered[orderIndex];
    if (type !== "plan_created" && type !== "plan_updated" && type !== "plan_revised") continue;
    const revision = numericRevision(event) ?? (type === "plan_created" ? 0 : selectedRevision + 1);
    // A retry or a restart of the app counts revisions from one again, so a lower number is
    // only stale when the event isn't newer.
    if (revision < selectedRevision && event.timestamp <= selectedAt) continue;
    const payload = asObject(event.payload);
    const plan = asObject(payload.plan);
    const rawSteps = Array.isArray(plan.steps) ? plan.steps : null;
    if (rawSteps) {
      const normalized = rawSteps
        .map((step, stepIndex) => normalizePlanStep(step, `plan:${event.id}:${stepIndex}`))
        .filter((step): step is PlanStep => Boolean(step));
      if (normalized.length > 0 || rawSteps.length === 0) {
        steps = normalized;
        selectedRevision = revision;
        selectedOrderIndex = orderIndex;
        selectedAt = event.timestamp;
      }
    } else if (steps.length > 0) {
      steps = applyPlanDelta(steps, event, index);
      selectedRevision = revision;
      selectedOrderIndex = orderIndex;
      selectedAt = event.timestamp;
    }
  }

  if (selectedOrderIndex < 0) return [];
  const stepIndexById = new Map(steps.map((step, index) => [step.id, index]));
  for (let orderIndex = selectedOrderIndex + 1; orderIndex < ordered.length; orderIndex += 1) {
    const { event, type } = ordered[orderIndex];
    if (
      type !== "step_started" &&
      type !== "step_completed" &&
      type !== "step_failed" &&
      type !== "step_skipped"
    ) {
      continue;
    }
    const payload = asObject(event.payload);
    const index = stepIndexById.get(eventPlanStepId(event));
    if (index === undefined) continue;
    const current = steps[index];
    if (type === "step_started") {
      steps[index] = { ...current, status: "in_progress", startedAt: event.timestamp };
    } else if (type === "step_completed") {
      steps[index] = { ...current, status: "completed", completedAt: event.timestamp };
    } else if (type === "step_failed") {
      steps[index] = {
        ...current,
        status: "failed",
        completedAt: event.timestamp,
        error: typeof payload.reason === "string" ? payload.reason : current.error,
      };
    } else {
      steps[index] = { ...current, status: "skipped", completedAt: event.timestamp };
    }
  }

  return steps.filter(
    (step) =>
      step.kind !== "verification" &&
      (!isVerificationStepDescription(step.description) || step.status === "failed"),
  );
}

/**
 * Plan step descriptions are model-authored and can carry markdown emphasis; headers render
 * plain text, so normalize them the same way activity labels are normalized.
 */
/**
 * A plan step as plain text: markdown emphasis and code marks go, while underscores inside
 * names (run_command, my_file.py) stay.
 */
export function plainStepDescription(description: string): string {
  return description
    .replace(/[*`]/g, "")
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
    .trim();
}

function planStepLabel(description: string | undefined): string {
  const trimmed = (description || "").trim();
  if (!trimmed) return "";
  return formatTimelineActivityLabel(trimmed) || trimmed;
}

/** Two labels that read the same add no information when stacked in one header. */
export function labelsAreEquivalent(a: string | undefined, b: string | undefined): boolean {
  const normalize = (value: string | undefined) =>
    (value || "")
      .trim()
      .replace(/[.\u2026\s]+$/, "")
      .toLowerCase();
  const left = normalize(a);
  return left.length > 0 && left === normalize(b);
}

/** What a finished group is called when nothing in it says what was done. */
const UNNAMED_ACTIVITY = "Activity complete";

/** A group's label, or undefined when it says nothing and the reader is better off without it. */
export function namedActivityLabel(label: string | undefined): string | undefined {
  return label && label !== UNNAMED_ACTIVITY ? label : undefined;
}

/** The newest thing a finished group did that has a name. */
function finishedActivityLabel(latest: TaskEvent, events: TaskEvent[]): string {
  const label = activityLabel(latest, false);
  if (label !== UNNAMED_ACTIVITY) return label;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const earlier = findLatestActivityEvent([events[index]]);
    const name = earlier && namedActivityLabel(activityLabel(earlier, false));
    if (name) return name;
  }
  return label;
}

export function activityLabel(event: TaskEvent, running: boolean): string {
  const payload = asObject(event.payload);
  const step = asObject(payload.step);
  const type = getEffectiveTaskEventType(event);
  const candidates = [payload.activityLabel, payload.message, step.description];
  if (type === "progress_update" || type === "step_started" || type === "step_completed") {
    for (const candidate of candidates) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      if (isToolBatchLabel(candidate)) continue;
      const label = formatTimelineActivityLabel(candidate);
      if (label) return label;
    }
  }
  if (type === "tool_call" || type === "tool_result" || type === "tool_error") {
    const tool = typeof payload.tool === "string" ? payload.tool : undefined;
    if (type === "tool_call") return friendlyToolRunningLabel(tool, asObject(payload.input));
    if (isSubAgentStillRunning(tool, payload.result)) return SUB_AGENT_STILL_RUNNING_LABEL;
    return friendlyToolLaneCompletedLabel(tool, type === "tool_error" || eventIsFailure(event));
  }
  if (type === "approval_requested") return "Waiting for approval";
  if (type === "approval_denied") return "Approval denied";
  if (type === "approval_granted") return "Approval granted";
  if (type === "input_request_created") return "Waiting for input";
  if (type === "verification_started") return "Checking results";
  if (type === "verification_passed") return "Verification passed";
  if (type === "verification_failed") return "Verification failed";
  if (type === "error" || type === "step_failed" || event.type === "timeline_error") {
    return "An activity failed";
  }
  return (
    inferTimelineSubStageLabel(type as TaskEvent["type"]) ||
    (running ? "Working" : UNNAMED_ACTIVITY)
  );
}

/** What the model does when nothing else runs. */
const THINKING_LABEL = "Thinking";

/** Where the model takes its next turn or a run ends; a call from before it no longer runs. */
const TURN_BOUNDARY_EVENT_TYPES = new Set([
  "user_message",
  "assistant_message",
  "task_queued",
  "task_resumed",
  "task_interrupted",
  "task_completed",
  "task_cancelled",
]);

// What the executor says about any slow tool, which its name says better (executor.ts).
const TOOL_HEARTBEAT_RE = /^(?:still )?running \S+(?: \(\d+s elapsed\))?$/i;

/** The newest tool that was called and has not finished, or what it last said about its progress. */
function openToolCallLabel(events: TaskEvent[]): string | undefined {
  const callId = (event: TaskEvent) => {
    const { toolUseId, callId: id } = asObject(event.payload);
    return typeof toolUseId === "string" ? toolUseId : typeof id === "string" ? id : "";
  };
  const finished = new Set<string>();
  // A refused call is logged by its name alone.
  const refused: unknown[] = [];
  const progress = new Map<unknown, string>();
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const type = getEffectiveTaskEventType(event);
    if (TURN_BOUNDARY_EVENT_TYPES.has(type)) break;
    const id = callId(event);
    const { tool, action, message } = asObject(event.payload);
    if (type === "progress_update" && typeof message === "string") {
      const source = tool ?? action;
      if (source && !progress.has(source) && !TOOL_HEARTBEAT_RE.test(message.trim())) {
        progress.set(source, activityLabel(event, true));
      }
      continue;
    }
    const isRefused = type === "tool_blocked" || type === "tool_error" || type === "timeline_error";
    if (id && (isRefused || type === "tool_result")) finished.add(id);
    else if (isRefused && tool) refused.push(tool);
    else if (id && type === "tool_call" && !finished.has(id)) {
      const refusal = refused.indexOf(tool);
      if (refusal < 0) return progress.get(tool) ?? activityLabel(event, true);
      refused.splice(refusal, 1);
    }
  }
  return undefined;
}

/**
 * What happens now, while the task works. After a finished or failed tool that is not the tool
 * any more: another one that still runs, or else the model, which has the turn. The start or end
 * of a step is not something that happens either; the plan names the step.
 */
function currentActivityLabel(latest: TaskEvent, events: TaskEvent[]): string {
  const type = getEffectiveTaskEventType(latest);
  const isOver =
    type === "tool_result" ||
    type === "step_completed" ||
    (type === "step_started" && latest.type !== "timeline_group_started") ||
    eventIsFailure(latest);
  return isOver ? (openToolCallLabel(events) ?? THINKING_LABEL) : activityLabel(latest, true);
}

/** The one line for what a working task does now, for the conversation and the status strip. */
function deriveNowLabel(
  task: Task | null | undefined,
  events: TaskEvent[],
  currentGroup: ActivityGroupViewModel | undefined,
): string {
  const openCall = openToolCallLabel(events);
  if (openCall) return openCall;
  // A group that ended says what was done, not what goes on.
  const groupLabel =
    currentGroup?.status === "running"
      ? namedActivityLabel(currentGroup.latestActivityLabel)
      : undefined;
  if (groupLabel && groupLabel !== "Working") return groupLabel;
  return task?.status === "planning" ? "Planning the approach" : THINKING_LABEL;
}

function eventIsFailure(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  return (
    type === "error" ||
    type === "tool_error" ||
    type === "step_failed" ||
    type === "verification_failed" ||
    event.status === "failed" ||
    event.type === "timeline_error"
  );
}

function eventIsBlocked(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  return (
    type === "approval_requested" || type === "input_request_created" || event.status === "blocked"
  );
}

function resolveGroupPlanStepId(
  events: TaskEvent[],
  known: ReadonlyMap<string, { description: string }>,
  activeId: string | undefined,
): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const payload = asObject(event.payload);
    const step = asObject(payload.step);
    const stepId =
      typeof event.stepId === "string" ? event.stepId : typeof step.id === "string" ? step.id : "";
    if (known.has(stepId)) return stepId;
  }
  return activeId;
}

export function deriveActivityGroups(args: {
  timelineItems: ActivityProjectionSource[];
  fallbackEvents?: TaskEvent[];
  planSteps: PlanStep[];
  task?: Task | null;
  isReplayMode?: boolean;
}): ActivityGroupViewModel[] {
  const blocks = args.timelineItems.filter(
    (item): item is ActivityBlockSource => item.kind === "action_block",
  );
  const statusIndicatesWorking =
    args.task?.status === "planning" || args.task?.status === "executing";
  const waitingForUser =
    args.task?.status === "paused" ||
    args.task?.status === "blocked" ||
    args.task?.status === "interrupted";
  const activityEvents =
    args.fallbackEvents && args.fallbackEvents.length > 0
      ? args.fallbackEvents
      : blocks.flatMap((block) => block.events);
  // Keep this projection in sync with the header's working state. In
  // particular, a task can remain `pending`/`queued` for a short period after
  // its first start/tool event has arrived.
  const taskWorking =
    statusIndicatesWorking ||
    isTaskActivelyWorking(args.task, activityEvents, false) ||
    args.isReplayMode === true;

  // Many blocks share one step. Match the first step with each ID, as find() does.
  const descriptions = new Map<string, { description: string; label?: string }>();
  let activeId: string | undefined;
  for (const step of args.planSteps) {
    if (step.status === "in_progress") activeId ??= step.id;
    if (!descriptions.has(step.id)) descriptions.set(step.id, { description: step.description });
  }
  const groups = blocks.map((block, index) => {
    const isLatest = index === blocks.length - 1;
    const failed = block.events.some(eventIsFailure);
    const hasExplicitFinish = block.events.some(
      (event) => event.type === "timeline_group_finished",
    );
    const blocked =
      isLatest &&
      (block.events.some(eventIsBlocked) ||
        (waitingForUser &&
          !hasExplicitFinish &&
          !failed &&
          isActivityBlockInLatestTurn(block.events, activityEvents)));
    const running =
      isLatest &&
      !hasExplicitFinish &&
      !failed &&
      !blocked &&
      taskWorking &&
      isActivityBlockInLatestTurn(block.events, activityEvents);
    const status: ActivityGroupViewModel["status"] = blocked
      ? "blocked"
      : failed
        ? "failed"
        : running
          ? "running"
          : "completed";
    const namedEvent = findLatestActivityEvent(block.events);
    const latestEvent = namedEvent ?? block.events[block.events.length - 1];
    const planStepId = resolveGroupPlanStepId(block.events, descriptions, activeId);
    let stepLabel = "";
    const step = planStepId !== undefined ? descriptions.get(planStepId) : undefined;
    if (step && (status === "completed" || !latestEvent)) {
      step.label ??= planStepLabel(step.description);
      stepLabel = step.label;
    }
    const summary =
      status === "running"
        ? "Working"
        : status === "failed"
          ? "Activity failed"
          : status === "blocked"
            ? "Waiting"
            : stepLabel || UNNAMED_ACTIVITY;
    return {
      id: block.blockId,
      status,
      summary,
      latestActivityLabel: latestEvent
        ? status === "running"
          ? namedEvent
            ? currentActivityLabel(namedEvent, block.events)
            : THINKING_LABEL
          : finishedActivityLabel(latestEvent, block.events)
        : stepLabel || summary,
      activityIds: block.events.map((event) => event.id).filter(Boolean),
      startedAt: block.events[0]?.timestamp ?? block.timestamp,
      ...(status === "running" ? {} : { finishedAt: latestEvent?.timestamp ?? block.timestamp }),
      ...(planStepId ? { planStepId } : {}),
    };
  });

  const lastUserTimestamp = (args.fallbackEvents || []).reduce(
    (latest, event) =>
      getEffectiveTaskEventType(event) === "user_message"
        ? Math.max(latest, event.timestamp)
        : latest,
    0,
  );
  let fallbackEvent: TaskEvent | undefined;
  const fallbackEvents = args.fallbackEvents ?? [];
  for (let i = fallbackEvents.length - 1; i >= 0; i--) {
    const event = fallbackEvents[i];
    if (event.timestamp < lastUserTimestamp) continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "tool_call" || type === "tool_result" || type === "tool_error") {
      fallbackEvent = event;
      break;
    }
  }
  if (!fallbackEvent) return groups;

  const latestGroup = groups[groups.length - 1];
  const latestGroupTimestamp = latestGroup?.finishedAt ?? latestGroup?.startedAt ?? 0;
  if (latestGroup && !(fallbackEvent.timestamp >= latestGroupTimestamp)) return groups;
  const fallbackLabel =
    // Without a group the finished step shows nowhere else, so it keeps its name.
    latestGroup && taskWorking && !args.isReplayMode
      ? currentActivityLabel(fallbackEvent, fallbackEvents)
      : activityLabel(fallbackEvent, taskWorking);
  if (latestGroup) {
    latestGroup.latestActivityLabel = fallbackLabel;
    latestGroup.activityIds = Array.from(new Set([...latestGroup.activityIds, fallbackEvent.id]));
    return groups;
  }

  const failed = eventIsFailure(fallbackEvent);
  const status: ActivityGroupViewModel["status"] = failed
    ? "failed"
    : taskWorking
      ? "running"
      : "completed";
  return [
    {
      id: `activity-fallback:${fallbackEvent.taskId}`,
      status,
      summary: failed ? "Activity failed" : status === "running" ? "Working" : fallbackLabel,
      latestActivityLabel: fallbackLabel,
      activityIds: [fallbackEvent.id],
      startedAt: fallbackEvent.timestamp,
      ...(status === "running" ? {} : { finishedAt: fallbackEvent.timestamp }),
    },
  ];
}

function humanizeIdentifier(value: string): string {
  const normalized = value.replace(/[_-]+/g, " ").trim();
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : "";
}

function deriveBlockingState(
  approval: TaskEvent | undefined,
  input: TaskEvent | undefined,
): {
  state: "approval" | "input";
  label: string;
  eventId: string;
} | null {
  if (approval) {
    const payload = asObject(approval.payload);
    const approvalPayload = asObject(payload.approval);
    const kind =
      typeof approvalPayload.type === "string"
        ? approvalPayload.type
        : typeof payload.type === "string"
          ? payload.type
          : typeof payload.tool === "string"
            ? payload.tool
            : "Approval required";
    return { state: "approval", label: humanizeIdentifier(kind), eventId: approval.id };
  }
  if (input) {
    const payload = asObject(input.payload);
    const request = asObject(payload.request);
    const question =
      typeof request.question === "string"
        ? request.question
        : typeof payload.question === "string"
          ? payload.question
          : "Your response is required";
    return {
      state: "input",
      label: formatTimelineActivityLabel(question, 64) || "Your response is required",
      eventId: input.id,
    };
  }
  return null;
}

function stripState(task: Task | null | undefined): TaskStatusStripState {
  if (!task) return "idle";
  if (task.status === "completed") return "completed";
  if (task.status === "failed") return "failed";
  if (task.status === "cancelled") return "cancelled";
  if (task.status === "paused" || task.status === "interrupted") return "paused";
  if (task.status === "blocked") return "blocked";
  if (task.status === "planning" || task.status === "executing") return "working";
  return "idle";
}

function toneForState(state: TaskStatusStripState): TaskStatusStripViewModel["tone"] {
  if (state === "completed") return "success";
  if (state === "failed" || state === "cancelled") return "danger";
  if (state === "blocked" || state === "waiting_for_approval" || state === "waiting_for_input") {
    return "warning";
  }
  if (state === "working") return "active";
  return "neutral";
}

// Stage labels that describe work in progress. Next to "Paused" or "Cancelled" they
// read as if the task were still running ("Paused · Applying fixes").
const IN_PROGRESS_STAGE_LABELS = new Set([
  "Working",
  "Planning the approach",
  "Working on your request",
  "Checking results",
  "Applying fixes",
  "Preparing final response",
]);

/**
 * Activity labels are written for a running task: stage names and step starts turned into
 * "-ing" verbs ("Writing a short summary"). Next to Completed or Paused they read as still
 * running.
 */
function readsAsInProgress(label: string): boolean {
  return IN_PROGRESS_STAGE_LABELS.has(label) || /^[A-Za-z]+ing\b/.test(label);
}

// Anything after a retry that shows the model answered or the run moved on.
const MODEL_PROGRESS_EVENT_TYPES = new Set([
  "llm_usage",
  "llm_streaming",
  "assistant_message",
  "tool_call",
  "tool_result",
  "tool_error",
  "plan_created",
  "step_completed",
  "step_failed",
  "task_completed",
  "task_cancelled",
  "error",
  "user_message",
]);

/**
 * What the live line in the conversation says, when that is CoWork's own ("Waiting for a command
 * to finish"), without its running time. The strip then says the same thing.
 */
function liveActivityLabel(events: TaskEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const type = getEffectiveTaskEventType(events[index]);
    if (type === "log" || type === "llm_usage" || type === "command_output") continue;
    const payload = asObject(events[index].payload);
    if (type !== "llm_streaming" || payload.activity !== true) return undefined;
    // Sorted by time, a tool call of the same millisecond can come first. It ended this line.
    const previous = events[index - 1];
    if (
      previous?.timestamp === events[index].timestamp &&
      getEffectiveTaskEventType(previous) === "tool_call"
    ) {
      return undefined;
    }
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    return text.replace(/ (?:\([^()]*\)|for (?:\d+ min )?\d+ s)$/, "") || undefined;
  }
  return undefined;
}

/**
 * While the latest model call is being retried and nothing has answered since, say so:
 * otherwise a failing provider shows only "Thinking" for minutes.
 */
export function deriveModelRetryLabel(events: TaskEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const type = getEffectiveTaskEventType(events[index]);
    if (MODEL_PROGRESS_EVENT_TYPES.has(type)) return undefined;
    if (type !== "llm_retry") continue;
    const payload = asObject(events[index].payload);
    const attempt = Number(payload.attempt);
    const max = Number(payload.maxRetries);
    // A rate limit or an overloaded provider is answering, just not yet with a result.
    const problem =
      payload.providerReason === "rate_limited"
        ? "Model provider is rate-limiting requests"
        : payload.providerReason === "overloaded"
          ? "Model provider is overloaded"
          : "Model provider isn't responding";
    return attempt > 0 && max > 0
      ? `${problem}. Retrying (${attempt} of ${max})`
      : `${problem}. Retrying`;
  }
  return undefined;
}

// The daemon's wording for a task waiting to rerun after a provider error (daemon.ts).
const TASK_PROVIDER_RETRY_RE =
  /^Transient provider error\.\s*Retry\s+(\d+)\/(\d+)\s+in\s+(\d+)s\./i;

// The notice the daemon logs for the same wait. A live task only gets `task_queued`, not the
// row's new `error`, and still holds the provider error that came just before it.
const TASK_PROVIDER_RETRY_NOTICE_RE =
  /Temporary provider error\.\s*Retrying\s+(\d+)\/(\d+)\s+in\s+(\d+)s\./i;

function latestProviderRetryNotice(events: TaskEvent[]): RegExpExecArray | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const type = getEffectiveTaskEventType(events[index]);
    if (type === "task_dequeued") return null;
    if (type !== "task_queued") continue;
    const message = asObject(events[index].payload).message;
    return typeof message === "string" ? TASK_PROVIDER_RETRY_NOTICE_RE.exec(message) : null;
  }
  return null;
}

function taskProviderRetryLabel(
  task: Task | null | undefined,
  events: TaskEvent[],
): string | undefined {
  if (task?.status !== "queued") return undefined;
  const match =
    (typeof task.error === "string" ? TASK_PROVIDER_RETRY_RE.exec(task.error.trim()) : null) ??
    latestProviderRetryNotice(events);
  if (!match) return undefined;
  return `Model provider error. Trying again in ${match[3]}s (retry ${match[1]} of ${match[2]})`;
}

/** What a task that paused until an event arrives is waiting for. */
function eventWaitLabel(events: TaskEvent[]): string | undefined {
  const parked = events
    .filter((event) => getEffectiveTaskEventType(event) === "event_wait_parked")
    .at(-1);
  const waits = asObject(parked?.payload).waits;
  if (!Array.isArray(waits)) return undefined;
  const reasons = waits
    .map((wait) => asObject(wait).reason)
    .filter((reason): reason is string => typeof reason === "string" && reason.trim().length > 0);
  if (reasons.length === 0) return undefined;
  return reasons.length === 1 ? reasons[0] : `${reasons[0]} and ${reasons.length - 1} more`;
}

export function deriveTaskStatusStrip(args: {
  task?: Task | null;
  events: TaskEvent[];
  planSteps: PlanStep[];
  activityGroups: ActivityGroupViewModel[];
  outcomeMetrics: TaskImpactMetric[];
  outputSummary: TaskOutputSummary | null;
  /** Full event history, for a pending model retry and the tool that runs; defaults to `events`. */
  retryEvents?: TaskEvent[];
}): TaskStatusStripViewModel {
  const outcome = args.task ? classifyRunOutcome(args.task) : undefined;
  const stopped = !!outcome && outcome.exitCode !== null;
  const automaticWait =
    !!args.task && outcome?.kind === "waiting" && !canRespondToTaskRequest(args.task);
  // Inspect the event stream once. Timestamps can arrive out of order, while
  // verification and input state follow the last matching event in array order.
  const live = !stopped && !automaticWait;
  let updatedAt = args.task?.updatedAt ?? 0;
  let lastUserAt = 0;
  let lastTerminalAt = 0;
  let lastReplyAt = 0;
  let hasApprovalRequest = false;
  let input: TaskEvent | undefined;
  let verificationLabel: string | undefined;
  for (const event of args.events) {
    updatedAt = Math.max(updatedAt, event.timestamp || 0);
    if (!live && args.task?.status !== "completed") continue;
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") lastUserAt = Math.max(lastUserAt, event.timestamp);
    else if (type === "assistant_message") lastReplyAt = Math.max(lastReplyAt, event.timestamp);
    else if (type === "task_completed" || type === "task_cancelled" || type === "error")
      lastTerminalAt = Math.max(lastTerminalAt, event.timestamp);
    if (!live) continue;
    if (type === "approval_requested") hasApprovalRequest = true;
    if (type === "input_request_created") input = event;
    if (type === "input_request_resolved" || type === "input_request_dismissed") input = undefined;
    if (type === "verification_passed") verificationLabel = "Verification passed";
    if (type === "verification_failed") verificationLabel = "Verification failed";
    if (type === "verification_started") verificationLabel = "Verification in progress";
    if (type === "verification_pending_user_action") verificationLabel = "Verification needs input";
  }
  const approval = hasApprovalRequest
    ? deriveApprovalEventState(args.events).pendingRequests.at(-1)
    : undefined;
  const blocking = deriveBlockingState(approval, input);
  let state = automaticWait ? ("working" as const) : stripState(args.task);
  if (outcome?.kind === "failed" || outcome?.kind === "verification_failed") state = "failed";
  const guidance =
    outcome && stopped && args.task ? describeOutcomeFollowUp(args.task, outcome) : "";
  // A task queued to rerun after a provider error is still the user's running work.
  const taskRetryLabel = taskProviderRetryLabel(args.task, args.retryEvents ?? args.events);
  if (taskRetryLabel) state = "working";
  if (blocking?.state === "approval") state = "waiting_for_approval";
  if (blocking?.state === "input") state = "waiting_for_input";
  const waitedFor =
    automaticWait && args.task?.outcomeReason === AWAITING_EVENT_REASON
      ? eventWaitLabel(args.retryEvents ?? args.events)
      : undefined;
  const failureLabel =
    state === "failed" && typeof args.task?.error === "string"
      ? args.task.error.trim().slice(0, 2_000)
      : "";
  const activeIndex = findRunningPlanStepIndex(args.planSteps);
  const failedIndex = args.planSteps.findIndex((step) => step.status === "failed");
  const pendingIndex = args.planSteps.findIndex((step) => step.status === "pending");
  // A task goes on after a failed step, so the failure only names the current step once the
  // task has ended. Between steps, and while a step the plan leaves out runs, the next one does.
  const ended = state === "failed" || state === "cancelled" || state === "completed";
  const ordinalIndex =
    activeIndex >= 0 ? activeIndex : ended && failedIndex >= 0 ? failedIndex : pendingIndex;
  const activeStep = ordinalIndex >= 0 ? args.planSteps[ordinalIndex] : undefined;
  const totalPlanSteps = args.planSteps.length;
  const currentGroup = args.activityGroups[args.activityGroups.length - 1];
  // A follow-up is recorded a moment before its run starts. Until there is a reply to it, the
  // result stays, or the strip would leave and come back above the message box.
  const recentlyCompleted =
    state !== "completed" ||
    Math.max(lastTerminalAt, args.task?.completedAt ?? 0) >= lastUserAt ||
    lastReplyAt < lastUserAt;
  const visible =
    state === "working" ||
    state === "paused" ||
    state === "blocked" ||
    state === "failed" ||
    state === "cancelled" ||
    state === "waiting_for_approval" ||
    state === "waiting_for_input" ||
    (state === "completed" && recentlyCompleted);

  let primaryLabel = "Working";
  if (outcome && (stopped || automaticWait)) primaryLabel = outcome.label;
  else if (state === "waiting_for_approval") primaryLabel = "Needs approval";
  else if (state === "waiting_for_input") primaryLabel = "Needs your input";
  else if (state === "failed") primaryLabel = "Failed";
  else if (state === "cancelled") primaryLabel = "Cancelled";
  else if (state === "paused") primaryLabel = "Paused";
  else if (state === "blocked") primaryLabel = "Blocked";
  else if (state === "completed") primaryLabel = "Completed";
  // "Step 1 / 1" counts nothing.
  else if (totalPlanSteps > 1 && ordinalIndex >= 0) {
    primaryLabel = `Step ${ordinalIndex + 1} / ${totalPlanSteps}`;
  }

  const retryLabel =
    taskRetryLabel ??
    (state === "working" ? deriveModelRetryLabel(args.retryEvents ?? args.events) : undefined);
  const nowLabel =
    state === "working" && !automaticWait
      ? (retryLabel ??
        liveActivityLabel(args.retryEvents ?? args.events) ??
        // `events` can be cut down to the newest tool event, without how the call ended.
        deriveNowLabel(args.task, args.retryEvents ?? args.events, currentGroup))
      : undefined;
  let phaseLabel = guidance || waitedFor || undefined;
  if (!phaseLabel && !failureLabel && !automaticWait) {
    const groupLabel = namedActivityLabel(currentGroup?.latestActivityLabel);
    if (nowLabel) phaseLabel = nowLabel;
    // The strip already shows `primaryLabel`; a label that reads the same would print it twice.
    else if (
      groupLabel &&
      !labelsAreEquivalent(groupLabel, primaryLabel) &&
      !readsAsInProgress(groupLabel)
    ) {
      phaseLabel = groupLabel;
    } else if (
      activeStep?.description &&
      !labelsAreEquivalent(activeStep.description, primaryLabel)
    ) {
      // "Running …" would read as still running next to "Paused".
      phaseLabel = plainStepDescription(activeStep.description);
    }
  }
  const succeeded = state === "completed" && Boolean(outcome?.successful);
  // The files of the turn end the conversation, with their names. A count adds nothing to that.
  const outcomeMetrics = succeeded
    ? args.outcomeMetrics.filter((metric) => !FILE_METRICS.has(metric.kind))
    : args.outcomeMetrics;
  const compactMetricSlots = selectTaskStatusMetricSlots(
    outcomeMetrics,
    guidance || waitedFor ? 1 : 2,
  );
  const saidByConversation =
    succeeded &&
    !guidance &&
    !verificationLabel &&
    totalPlanSteps === 0 &&
    compactMetricSlots.length === 0;
  return {
    visible,
    ...(saidByConversation ? { saidByConversation } : {}),
    state,
    tone: state === "completed" && !succeeded ? "warning" : toneForState(state),
    primaryLabel,
    ...(failureLabel ? { failureLabel } : {}),
    ...(phaseLabel ? { phaseLabel } : {}),
    ...(nowLabel ? { nowLabel } : {}),
    compactMetricSlots,
    planSteps: args.planSteps,
    ...(activeStep ? { activeStepId: activeStep.id } : {}),
    ...(ordinalIndex >= 0 ? { activeStepOrdinal: ordinalIndex + 1 } : {}),
    totalPlanSteps,
    ...(currentGroup ? { currentActivityGroupId: currentGroup.id } : {}),
    outputs: args.outputSummary,
    ...(verificationLabel ? { verificationLabel } : {}),
    ...(blocking ? { blockingLabel: blocking.label, blockingEventId: blocking.eventId } : {}),
    updatedAt,
  };
}
