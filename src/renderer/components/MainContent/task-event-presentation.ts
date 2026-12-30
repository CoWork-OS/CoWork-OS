import { runtimeNoticeDisplayText } from "../../../shared/runtime-notice-message";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import { stripBuildInstructions } from "../calm/build-task";
import type { Task, TaskEvent, ExecutionMode } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { isVerificationStepDescription } from "../../../shared/plan-utils";
import { hasAssistantMediaDirective } from "../../utils/assistant-media-directives";
import {
  extractAttachmentNames,
  stripPptxBubbleContent,
  stripStrategyContextBlock,
} from "../utils/attachment-content";
import { deriveSlashCommandTaskTitle } from "../../utils/slash-command-title";
import { formatTimelineActivityLabel } from "../../../shared/timeline-v2";
import { formatUserFacingCompletionSummary } from "../../../shared/task-completion";
import { plainTitle, sessionTitle, titleFromRequest } from "../../../shared/session-title";
import { TITLE_ELLIPSIS_REGEX } from "./main-content-constants";

type Payload = Record<string, unknown>;

// Rows rendered together share one formatter. Release it before the next batch
// so the next update picks up changes to the system locale or time zone.
let transcriptClock: Intl.DateTimeFormat | undefined;
export function formatTranscriptTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return date.toLocaleTimeString();
  if (!transcriptClock) {
    transcriptClock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
    queueMicrotask(() => {
      transcriptClock = undefined;
    });
  }
  return transcriptClock.format(date);
}

// In non-verbose mode, hide verification noise (verification steps are still executed by the agent).
export const isVerificationNoiseEvent = (event: TaskEvent): boolean => {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "assistant_message") {
    const message = typeof event.payload?.message === "string" ? event.payload.message : "";
    return event.payload?.internal === true && !hasAssistantMediaDirective(message);
  }

  if (
    event.type === "timeline_step_started" ||
    event.type === "timeline_step_finished" ||
    effectiveType === "step_started" ||
    effectiveType === "step_completed"
  ) {
    return isVerificationStepDescription(event.payload?.step?.description);
  }

  // Verification events are shown on failure; success is kept quiet.
  if (effectiveType === "verification_started" || effectiveType === "verification_passed") {
    return true;
  }

  return false;
};

export const getAssistantStepDescription = (event: TaskEvent): string => {
  if (typeof event.payload?.stepDescription === "string") return event.payload.stepDescription;
  const step = event.payload?.step;
  if (
    step &&
    typeof step === "object" &&
    typeof (step as Record<string, unknown>).description === "string"
  ) {
    return (step as Record<string, string>).description;
  }
  return "";
};

export const shouldRevealInternalAssistantMessageInVerbose = (event: TaskEvent): boolean => {
  if (
    getEffectiveTaskEventType(event) !== "assistant_message" ||
    event.payload?.internal !== true
  ) {
    return false;
  }
  const message = typeof event.payload?.message === "string" ? event.payload.message.trim() : "";
  const stepDescription = getAssistantStepDescription(event);
  if (!message) return false;
  if (hasAssistantMediaDirective(message)) return true;
  if (isVerificationStepDescription(stepDescription)) return false;
  if (/^ok[\s.!?]*$/i.test(message) || message.length <= 12) return false;
  return true;
};

export const getCompletionSummaryText = (event: TaskEvent): string => {
  if (getEffectiveTaskEventType(event) !== "task_completed") return "";
  const resultSummary =
    typeof event.payload?.resultSummary === "string" ? event.payload.resultSummary.trim() : "";
  return formatUserFacingCompletionSummary({
    resultSummary,
    verificationVerdict: event.payload?.verificationVerdict,
    verificationReport: event.payload?.verificationReport,
  });
};

export const getAssistantBubbleStatusLabel = (
  task: Pick<
    Task,
    | "status"
    | "terminalStatus"
    | "awaitingUserInputReasonCode"
    | "outcomeReason"
    | "verificationVerdict"
    | "failureClass"
  >,
  blockedApprovalLabel = "Needs approval",
  context?: { event: TaskEvent; events: TaskEvent[] },
): string => {
  // A follow-up can be cancelled or paused before it produces any answer.
  // Its status must not relabel the last successful answer from an older turn.
  if (context && !isAssistantMessageInLatestTurn(context.event, context.events)) return "";
  const outcome = classifyRunOutcome(task);
  if (outcome.exitCode !== null) {
    // A successful answer should stand on its own. Decorating it with persona
    // copy such as "All set." breaks exact-output requests and makes the label
    // look like part of the assistant response.
    return outcome.successful ? "" : outcome.label;
  }
  if (task.terminalStatus === "awaiting_verification") return outcome.label;
  if (task.status === "paused" && task.awaitingUserInputReasonCode === "skill_parameters") {
    return "Waiting for your skill answer";
  }
  if (task.status === "blocked") {
    if (task.terminalStatus === "awaiting_approval") {
      return blockedApprovalLabel || "Needs approval";
    }
    return "Waiting for your input";
  }
  return "";
};

export function isAssistantMessageInLatestTurn(event: TaskEvent, events: TaskEvent[]): boolean {
  return !events.some(
    (candidate) =>
      candidate.taskId === event.taskId &&
      candidate.timestamp > event.timestamp &&
      getEffectiveTaskEventType(candidate) === "user_message",
  );
}

export const isLowSignalPauseMessage = (
  message: string | null | undefined,
  reasonCode?: string | null,
): boolean => {
  const trimmed = String(message || "").trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (reasonCode && lower === String(reasonCode).trim().toLowerCase()) return true;
  if (
    String(reasonCode || "")
      .trim()
      .toLowerCase()
      .startsWith("required_decision") &&
    /\b(best next task|recommend(?:ed|ation)?.{0,80}next task)\b/.test(lower)
  ) {
    return true;
  }
  return (
    lower === "required_decision" ||
    lower === "required_decision_followup" ||
    lower === "input_request" ||
    lower === "skill_parameters" ||
    lower === "user_action_required_failure" ||
    lower === "user_action_required_tool" ||
    lower === "user_action_required_disabled" ||
    lower === "shell_permission_required" ||
    lower === "shell_permission_still_disabled" ||
    lower === "missing_required_workspace_artifact" ||
    lower === "paused - awaiting user input" ||
    lower === "waiting for structured user input."
  );
};

export const getPayloadString = (payload: Payload, key: string): string => {
  const value = payload?.[key];
  return typeof value === "string" ? value.trim() : "";
};

export const getFailureEventText = (event: TaskEvent): string => {
  const payload = event.payload || {};
  const direct = [
    getPayloadString(payload, "message"),
    getPayloadString(payload, "error"),
    getPayloadString(payload, "reason"),
    getPayloadString(payload, "summary"),
    getPayloadString(payload, "title"),
    getPayloadString(payload, "stepDescription"),
  ].find((value) => value.length > 0);
  if (direct) return direct;

  const record = (value: unknown): Payload =>
    value && typeof value === "object" ? (value as Payload) : {};
  const resultError = getPayloadString(record(payload.result), "error");
  if (resultError) return resultError;
  const input = record(payload.input);
  const url = getPayloadString(input, "url");
  const path = getPayloadString(input, "path");
  const tool = getPayloadString(payload, "tool");
  if (tool && (url || path)) return `${tool} failed for ${url || path}`;
  if (url || path) return url || path;
  return getPayloadString(record(payload.step), "description");
};

export const eventLooksFailed = (event: TaskEvent): boolean => {
  const effectiveType = getEffectiveTaskEventType(event);
  const payload = event.payload || {};
  if (
    /^(failed|error|blocked)$/i.test(String(event.status || "")) ||
    /^(failed|error|blocked)$/i.test(String(payload.status || "")) ||
    payload.success === false
  ) {
    return true;
  }
  if (payload.error || payload.isError === true || payload.is_error === true) return true;
  if (typeof effectiveType === "string" && /(?:failed|error)$/i.test(effectiveType)) return true;
  if (event.type === "timeline_step_finished" && event.status === "failed") return true;
  return false;
};

export const cleanFailureTextForPause = (text: string): string => {
  const cleaned = text
    .replace(/^Fetched\s+/i, "")
    .replace(/^Tool\s+["']?([^"']+)["']?\s+failed:\s*/i, "$1 failed: ")
    .trim();
  return cleaned.length > 180 ? `${cleaned.slice(0, 177).trimEnd()}...` : cleaned;
};

export const buildPauseDecisionFallbackFromRecentEvents = (
  events: TaskEvent[],
  latestPauseEvent?: TaskEvent,
): string => {
  if (events.length === 0) return "";
  const pauseIndex = latestPauseEvent
    ? events.findIndex((event) => event.id === latestPauseEvent.id)
    : events.length;
  const endIndex = pauseIndex >= 0 ? pauseIndex : events.length;

  for (let i = Math.min(endIndex - 1, events.length - 1); i >= Math.max(0, endIndex - 30); i -= 1) {
    const event = events[i];
    if (latestPauseEvent && event.taskId !== latestPauseEvent.taskId) continue;
    if (getEffectiveTaskEventType(event) === "user_message") break;
    if (!eventLooksFailed(event)) continue;
    const failureText = cleanFailureTextForPause(getFailureEventText(event));
    if (!failureText) continue;
    return (
      `I paused because the last step hit a blocker: ${failureText}. ` +
      "Reply with whether I should continue using the information already gathered, try another source/approach, or stop the task."
    );
  }

  return "";
};

export const getAssistantOrCompletionText = (event: TaskEvent | null | undefined): string => {
  if (!event) return "";
  if (getEffectiveTaskEventType(event) === "assistant_message") {
    return typeof event.payload?.message === "string" ? event.payload.message.trim() : "";
  }
  return getCompletionSummaryText(event);
};

export const buildTaskTitle = (text: string): string => {
  return titleFromRequest(deriveSlashCommandTaskTitle(text) || text);
};

export function normalizeInitialPromptText(text: string): string {
  return stripBuildInstructions(stripStrategyContextBlock(stripPptxBubbleContent(text)))
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function getUserEventDisplayMessage(event: TaskEvent): string {
  if (typeof event.payload?.message !== "string") return "";
  const text = normalizeInitialPromptText(event.payload.message);
  return event.payload.messageSource === "agent" ? runtimeNoticeDisplayText(text) : text;
}

export function getBotTranscriptSpeaker(event: TaskEvent): string {
  if (event.payload?.messageSource !== "agent") return "You";
  const senderLabel =
    typeof event.payload?.senderLabel === "string"
      ? event.payload.senderLabel.replace(/\s+/g, " ").trim()
      : "";
  return senderLabel || "Teammate";
}

/** The session was already open when this message was sent to it, so it cannot be its opening one. */
function wasSentToOpenSession(event: TaskEvent): boolean {
  return Boolean(event.payload?.deliveryMode || event.payload?.messageId);
}

/** The stored message that opened the session. Its text can go on after the prompt shown for it. */
export function findInitialPromptEventId(
  events: TaskEvent[],
  trimmedPrompt: string,
): string | null {
  if (!trimmedPrompt) return null;
  for (const event of events) {
    if (getEffectiveTaskEventType(event) !== "user_message" || wasSentToOpenSession(event))
      continue;
    if (getUserEventDisplayMessage(event).startsWith(trimmedPrompt)) return event.id || null;
  }
  return null;
}

export function shouldSuppressInitialPromptUserEvent(params: {
  event: TaskEvent;
  initialPromptEventId: string | null;
  trimmedPrompt: string;
  taskCreatedAt?: number | null;
}): boolean {
  const { event, initialPromptEventId, trimmedPrompt, taskCreatedAt } = params;
  if (getEffectiveTaskEventType(event) !== "user_message") return false;
  // The app wrote it to wake the task, such as "the event you were waiting for arrived".
  if (event.payload?.hidden === true) return true;
  if (initialPromptEventId && event.id === initialPromptEventId) return true;
  if (wasSentToOpenSession(event)) return false;

  // Starting the same task again stores its opening message again, word for word.
  const promptText = normalizeInitialPromptText(trimmedPrompt);
  if (!promptText) return false;

  if (getUserEventDisplayMessage(event) !== promptText) return false;

  if (typeof taskCreatedAt !== "number" || !Number.isFinite(taskCreatedAt) || taskCreatedAt <= 0) {
    return true;
  }

  const eventTimestamp =
    typeof event.timestamp === "number" && Number.isFinite(event.timestamp)
      ? event.timestamp
      : taskCreatedAt;
  return eventTimestamp >= taskCreatedAt - 5_000 && eventTimestamp <= taskCreatedAt + 60_000;
}

export function deriveTaskHeaderPresentation(
  task?: {
    title?: string | null;
    prompt?: string | null;
    rawPrompt?: string | null;
    userPrompt?: string | null;
  } | null,
): {
  cleanedDisplayPrompt: string;
  trimmedPrompt: string;
  promptAttachmentNames: string[];
  headerTitle: string;
  headerTooltip: string;
  showHeaderTitle: boolean;
} {
  const displayPromptValue =
    typeof task?.rawPrompt === "string" && task.rawPrompt.trim().length > 0
      ? task.rawPrompt
      : typeof task?.userPrompt === "string" && task.userPrompt.trim().length > 0
        ? task.userPrompt
        : typeof task?.prompt === "string"
          ? task.prompt
          : "";
  const cleanedDisplayPromptValue = displayPromptValue
    ? normalizeInitialPromptText(displayPromptValue)
    : "";
  const trimmedPromptValue = cleanedDisplayPromptValue.trim();
  const promptAttachmentNamesValue = displayPromptValue
    ? extractAttachmentNames(displayPromptValue)
    : [];
  const baseTitleValue = (task && sessionTitle(task)) || buildTaskTitle(trimmedPromptValue);
  // A title is one line without link addresses, so compare it with the request in the same form.
  const normalizedTitle = plainTitle(baseTitleValue.replace(TITLE_ELLIPSIS_REGEX, ""));
  const plainPrompt = plainTitle(trimmedPromptValue);
  const titleMatchesPrompt = normalizedTitle.length > 0 && plainPrompt.startsWith(normalizedTitle);
  const isTitleTruncated = titleMatchesPrompt && plainPrompt.length > normalizedTitle.length;
  const headerTitleValue =
    isTitleTruncated && !TITLE_ELLIPSIS_REGEX.test(baseTitleValue)
      ? `${baseTitleValue}...`
      : baseTitleValue;
  const showHeaderTitle = headerTitleValue.trim().length > 0 && !titleMatchesPrompt;

  return {
    cleanedDisplayPrompt: cleanedDisplayPromptValue,
    trimmedPrompt: trimmedPromptValue,
    promptAttachmentNames: promptAttachmentNamesValue,
    headerTitle: headerTitleValue,
    headerTooltip: trimmedPromptValue || baseTitleValue,
    showHeaderTitle,
  };
}

export function shouldCreateFreshTaskForSend(params: {
  executionMode: ExecutionMode;
  selectedTaskId: string | null;
  selectedTaskExecutionMode?: ExecutionMode | null;
  forceFreshTask?: boolean;
}): boolean {
  if (params.forceFreshTask) return true;
  if (!params.selectedTaskId) return true;
  if (params.executionMode === "chat") return false;
  return false;
}

export function isChatExecutionTask(executionMode?: ExecutionMode | null): boolean {
  return executionMode === "chat";
}

/**
 * Condense a verbose step description (often a direct echo of the user's prompt)
 * into a short, action-oriented fragment suitable for a timeline row header.
 */
export function condenseStepText(raw: string, maxLength: number = 72): string {
  if (!raw) return raw;
  let text = raw.trim();
  // Strip leading/trailing surrounding quotes that signal a prompt echo.
  text = text.replace(/^["""'`]+/, "").replace(/["""'`]+$/, "");
  // If the text looks like a quoted phrase + meta commentary ("X" means Y…), keep only the quoted phrase.
  const quotedLead = text.match(/^["""'`]([^"""'`]{3,})["""'`]/);
  if (quotedLead?.[1]) {
    text = quotedLead[1].trim();
  }
  // Cut at the first sentence boundary or separator.
  const sentenceCut = text.split(/(?<=[.!?])\s+|\s+[—–-]\s+/)[0] || text;
  text = sentenceCut.trim();
  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  }
  return text;
}

/** Maps technical timeline/log messages to user-friendly text for verbose mode */
export function humanizeTimelineMessage(message: string): string {
  if (!message || typeof message !== "string") return message;
  const m = message.trim();

  if (m === "Analyzing task requirements...") return "Understanding the request";
  if (/^\[planning\]/i.test(m)) return "Choosing the best planning approach";
  if (/^\[skill-routing\]/i.test(m)) return "Selecting relevant skills";
  if (/^Creating execution plan \(model:[^)]+\)\.\.\.$/i.test(m)) return "Creating execution plan";
  if (/^Starting execution of \d+ steps$/i.test(m)) return "Starting the work";
  const executingStepMatch = /^Executing step \d+\/\d+:\s*(.+)$/i.exec(m);
  if (executingStepMatch?.[1]) {
    return formatTimelineActivityLabel(executingStepMatch[1]);
  }
  const completedStepMatch = /^Completed step [^:]+:\s*(.+)$/i.exec(m);
  if (completedStepMatch?.[1]) {
    return `Finished: ${condenseStepText(completedStepMatch[1])}`;
  }
  if (m === "All steps completed") return "Completed all planned steps";
  if (m === "timeline_step_finished") return "Step finished";

  // Raw JSON progress payloads (web search / fetch metadata)
  if (m.startsWith("{") && m.endsWith("}")) {
    try {
      const parsed = JSON.parse(m) as Record<string, unknown>;
      if (typeof parsed.query === "string" && parsed.query.trim()) {
        const q = parsed.query.trim();
        const prov = typeof parsed.provider === "string" ? ` (${parsed.provider})` : "";
        return `Web search: ${q.length > 90 ? `${q.slice(0, 89)}…` : q}${prov}`;
      }
      if (typeof parsed.url === "string" && parsed.url.trim()) {
        const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
        const head = title || parsed.url;
        return `Fetched page: ${head.length > 90 ? `${head.slice(0, 89)}…` : head}`;
      }
    } catch {
      /* keep message */
    }
  }

  // Prompt budget / context optimization
  if (/prompt budget applied$/i.test(m)) return "Optimized context to fit limits";

  // Auto-waive completion gate messages
  if (m.includes("Auto-waived verification-only failed steps") && m.includes("partial_success")) {
    return "Completed with some verification steps skipped (results were good enough)";
  }
  if (m.includes("Auto-waived budget-constrained failed steps") && m.includes("partial_success")) {
    return "Completed with some steps skipped (reached context limit)";
  }
  if (
    m.includes("Auto-waived failed steps because the task already produced substantive outputs") &&
    m.includes("partial_success")
  ) {
    return "Completed with some steps skipped (task already had useful results)";
  }

  // Raw event type names that may appear as messages
  if (m === "timeline_step_updated" || m === "progress_update") return "Progress update";
  if (m === "executing") return "Working";

  // Execution outcome messages
  if (m === "Execution completed with partial results.") return "Completed with partial results";
  if (m.startsWith("Execution failed:") && m.includes("step(s) failed")) {
    const n = m.match(/(\d+)\s+step\(s\)\s+failed/)?.[1];
    return n ? `Failed: ${n} step(s) didn't complete` : "Execution failed";
  }
  if (m.includes("Completed with warnings:") && m.includes("optional step(s) failed")) {
    return "Completed with some steps skipped (main work done)";
  }
  if (m.includes("Completed with warnings:") && m.includes("final deliverable was produced")) {
    return "Completed with some steps skipped (output was produced)";
  }
  if (m.includes("Completed with warnings:") && m.includes("majority of work succeeded")) {
    return "Completed with some steps skipped (most work done)";
  }
  if (m.includes("mutation-required steps failed unrecovered")) {
    return "Failed: required file changes didn't complete";
  }
  if (m.includes("high-risk verification gate did not pass")) {
    return "Failed: verification did not pass";
  }

  // Completion guard / contract messages
  if (m.includes("Completion guard blocked finalization") && m.includes("artifact contract")) {
    return "Paused: output didn't match requirements";
  }
  if (m.includes("Completion blocked:") && m.includes("unresolved")) {
    return m.replace(/^Completion blocked:\s*unresolved\s+/, "Blocked: ");
  }

  // Other technical patterns
  if (m.startsWith("execution_run_summary")) return "Execution summary";
  if (/^\[verified-mode\]/i.test(m))
    return m.replace(/^\[verified-mode\]\s*/i, "").trim() || "Verification";
  if (m.includes("Suppressed raw tool-call markup")) return "Cleaned up model output";
  if (m.includes("Security:") && m.includes("Suspicious output")) return "Security check applied";
  if (m.includes("Security:") && m.includes("Potential injection")) return "Security check applied";
  if (m.includes("Pre-compaction memory flush saved")) return "Freed up context space";
  if (m.includes("LLM route selected:")) return "Selected model";
  if (m.includes("Creating execution plan")) return m; // Already friendly
  if (m.includes("Step timeout detected")) return "Step took too long; finishing with best effort";
  if (m.includes("Wrap-up requested")) return "Finishing up";
  if (m.includes("Answer-first short-circuit")) return "Answered directly (simple prompt)";
  if (m.includes("Answer-first non-execute short-circuit"))
    return "Answered directly (no execution needed)";
  if (m.includes("Pre-flight framing failed")) return "Continuing with execution";
  if (m.includes("Answer-first pre-response failed")) return "Continuing with full execution";
  if (m.includes("Applied /batch external=none policy"))
    return "Running in batch mode (no external tools)";
  if (m.includes("User granted explicit external side-effect approval"))
    return "Approved to use external tools";
  if (m.includes("External side-effect approval request failed"))
    return "Could not get approval for external tools";
  if (m.includes("Normalized /") && m.includes("to deterministic skill")) return "Running skill";
  if (m.includes("Detected inline /") && m.includes("chain")) return "Running skill chain";
  if (m.includes("Step soft deadline reached")) return "Step time limit approached";
  if (m.includes("Key factual claims are missing evidence links")) {
    return "Some claims need evidence links";
  }

  return message;
}
